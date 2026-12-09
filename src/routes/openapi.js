'use strict';
/**
 * 开放 API：供小龙虾（OpenClaw / PicoClaw）、Hermes Agent、快捷指令等外部工具调用。
 * 鉴权：Authorization: Bearer <令牌>（在「设置 → 开放 API」中创建）。
 * 本路由挂在全局 CSRF 中间件之前，不走会话；令牌只存 SHA-256 摘要。
 *
 * 权限模型（令牌效力跟随成员关系，被移出账本/禁用即失效）：
 *   · 读取   —— 任何账本成员（含只读）
 *   · 写入   —— 账本可写成员（member 及以上）：交易/账户/分类/标签/借贷/预算/目标/订阅/周期账单
 *   · 站点设置 —— 仅站点管理员：站点与 AI 配置
 *   · 永不开放 —— 令牌管理、跨账本访问、读取任何密钥明文
 * 所有写入动作都进审计日志。
 */
const crypto = require('node:crypto');
const express = require('express');
const { all, get, run, nowStr, todayStr, TXN_TYPES, TXN_TYPE_MAP, ACCOUNT_TYPE_MAP, setSetting } = require('../db');
const auth = require('../lib/auth');
const ai = require('../lib/ai');
const txn = require('../lib/txn');
const fd = require('../lib/formdata');
const att = require('../lib/attachments');
const subs = require('../lib/subscriptions');
const sch = require('../lib/scheduler');
const u = require('../lib/util');
const aiInputs = require('../lib/ai-inputs');

const router = express.Router();

/* ------------------------------- 令牌工具 -------------------------------- */

function hashToken(plain) {
  return crypto.createHash('sha256').update(String(plain)).digest('hex');
}

/* ------------------------------- 鉴权中间件 ------------------------------- */

/* 未认证/无效令牌的按 IP 失败限流：防止公网持续爆破 Bearer 令牌打穿 SQLite */
const AUTH_FAIL_MAX = Math.max(3, Number(process.env.OPENAPI_AUTH_FAIL_MAX) || 30);
const AUTH_FAIL_WINDOW_MS = 5 * 60 * 1000;
const AUTH_FAIL_LOCK_MS = 10 * 60 * 1000;
const authFailBuckets = new Map(); // ip -> { count, firstAt, lockedUntil }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of authFailBuckets) {
    if ((v.lockedUntil || 0) < now && now - v.firstAt > AUTH_FAIL_WINDOW_MS * 2) authFailBuckets.delete(k);
  }
}, 5 * 60 * 1000).unref?.();

function clientIp(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 80);
}
function checkAuthFailLock(ip) {
  const rec = authFailBuckets.get(ip);
  if (!rec || !rec.lockedUntil) return 0;
  const remain = rec.lockedUntil - Date.now();
  return remain > 0 ? Math.ceil(remain / 1000) : 0;
}
function recordAuthFail(ip) {
  const now = Date.now();
  const rec = authFailBuckets.get(ip) || { count: 0, firstAt: now, lockedUntil: 0 };
  if (now - rec.firstAt > AUTH_FAIL_WINDOW_MS) { rec.count = 0; rec.firstAt = now; rec.lockedUntil = 0; }
  rec.count += 1;
  if (rec.count >= AUTH_FAIL_MAX) rec.lockedUntil = now + AUTH_FAIL_LOCK_MS;
  authFailBuckets.set(ip, rec);
}

/* ------------------------ 移动端账号密码登录（免鉴权入口） ------------------------ */

router.post('/auth/login', (req, res) => {
  const ip = clientIp(req);
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const deviceName = String(body.device_name || 'Android 客户端').trim().slice(0, 50) || 'Android 客户端';
  const deviceInfo = String(body.device_info || '').trim().slice(0, 120) || null;
  if (!username || !password) return res.status(400).json({ ok: false, error: '请输入用户名和密码' });

  const remain = auth.tooManyAttempts(req, username);
  if (remain > 0) {
    res.set('Retry-After', String(remain));
    return res.status(429).json({ ok: false, error: `登录失败次数过多，请 ${remain} 秒后再试` });
  }
  const user = get('SELECT * FROM users WHERE username = ?', username);
  if (!user || !auth.verifyPassword(password, user.password_hash)) {
    auth.recordFailure(req, username);
    return res.status(401).json({ ok: false, error: '用户名或密码错误' });
  }
  if (user.status !== 'active') {
    return res.status(403).json({ ok: false, error: '账号已被禁用，请联系管理员' });
  }
  auth.clearFailures(req, username);

  const ledgers = all(
    `SELECT l.id, l.name, l.icon, l.kind, l.currency, lm.role
     FROM ledger_members lm JOIN ledgers l ON l.id = lm.ledger_id
     WHERE lm.user_id = ? ORDER BY l.id`,
    user.id
  ).map((l) => ({
    id: Number(l.id), name: l.name, icon: l.icon, kind: l.kind, currency: l.currency,
    role: l.role, can_write: auth.canWrite(l.role), can_manage: auth.canManage(l.role),
  }));
  if (!ledgers.length) return res.status(403).json({ ok: false, error: '当前账号名下没有可用账本' });

  const plain = 'hlm_' + crypto.randomBytes(28).toString('base64url');
  const tail = plain.slice(-6);
  const now = nowStr();
  const info = run(
    `INSERT INTO api_tokens (user_id, ledger_id, name, token_hash, token_tail, token_scope, device_info, last_used_at, created_at)
     VALUES (?, NULL, ?, ?, ?, 'mobile', ?, ?, ?)`,
    user.id, deviceName, hashToken(plain), tail, deviceInfo, now, now
  );
  run('UPDATE users SET last_login_at = ? WHERE id = ?', now, user.id);
  auth.audit(req, 'api.mobile.login', {
    userId: Number(user.id), ledgerId: ledgers[0].id,
    detail: `移动端登录签发设备令牌（${deviceName}）`,
  });

  res.json({
    ok: true,
    token: plain,
    token_id: Number(info.lastInsertRowid),
    token_scope: 'mobile',
    user: {
      id: Number(user.id),
      username: user.username,
      display_name: user.display_name,
      avatar_color: user.avatar_color,
      theme: user.theme || 'light',
      is_admin: !!user.is_admin,
    },
    ledgers,
    default_ledger_id: ledgers[0].id,
  });
});

function requireToken(req, res, next) {
  const ip = clientIp(req);
  const lockSec = checkAuthFailLock(ip);
  if (lockSec > 0) {
    res.set('Retry-After', String(lockSec));
    return res.status(429).json({ ok: false, error: `鉴权失败次数过多，请 ${lockSec} 秒后再试` });
  }

  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
  const plain = m ? m[1].trim() : '';
  if (!plain) {
    recordAuthFail(ip);
    return res.status(401).json({ ok: false, error: '缺少 Bearer 令牌（Authorization: Bearer <令牌>）' });
  }

  const row = get(
    `SELECT t.*, u.username, u.status AS user_status, u.is_admin AS user_is_admin
     FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND t.revoked_at IS NULL`,
    hashToken(plain)
  );
  if (!row) {
    recordAuthFail(ip);
    return res.status(401).json({ ok: false, error: '令牌无效或已吊销' });
  }
  if (row.user_status !== 'active') {
    recordAuthFail(ip);
    return res.status(401).json({ ok: false, error: '令牌所属用户已被禁用' });
  }

  const isMobileToken = row.token_scope === 'mobile' && !row.ledger_id;
  const reqLedgerHdr = req.headers['x-ledger-id'];
  let ledgerId = Number(row.ledger_id) || 0;
  if (isMobileToken && reqLedgerHdr !== undefined && String(reqLedgerHdr).trim() !== '') {
    const parsed = Number(reqLedgerHdr);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      return res.status(400).json({ ok: false, error: '请求头 X-Ledger-Id 格式无效' });
    }
    ledgerId = parsed;
  } else if (!ledgerId) {
    ledgerId = Number(get('SELECT ledger_id FROM ledger_members WHERE user_id = ? ORDER BY ledger_id LIMIT 1', row.user_id)?.ledger_id) || 0;
  }
  if (!ledgerId) return res.status(403).json({ ok: false, error: '该令牌未绑定账本，且用户名下没有可用账本' });

  // 令牌效力跟随成员关系：被移出账本后令牌立即失效（多账本设备令牌切换时同样强制校验）
  const member = get('SELECT role FROM ledger_members WHERE user_id = ? AND ledger_id = ?', row.user_id, ledgerId);
  if (!member) return res.status(403).json({ ok: false, error: '令牌所属用户无权访问该账本，或已被移出账本' });

  authFailBuckets.delete(ip);
  req.openAuth = {
    userId: Number(row.user_id), username: row.username, ledgerId,
    tokenId: Number(row.id), tokenName: row.name,
    tokenScope: isMobileToken ? 'mobile' : 'ledger',
    role: member.role, isSiteAdmin: !!row.user_is_admin,
  };
  run('UPDATE api_tokens SET last_used_at = ? WHERE id = ?', nowStr(), row.id);
  next();
}

router.use(requireToken);

/* ------------------------------ 每令牌频控 ------------------------------ */
/* Hermes / OpenClaw 是会自主循环调工具的 agent，失控时会无限刷接口；
   /ai/bill 还会消耗已配置的视觉模型额度，单独收紧。 */
const RATE_RULES = [
  { match: (p) => p === '/ai/bill' || p === '/ai/bill/', max: 10, windowMs: 60 * 1000 },
  { match: () => true, max: 60, windowMs: 60 * 1000 },
];
const rateBuckets = new Map(); // `${tokenId}:${ruleIndex}` -> [timestamps]
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of rateBuckets) {
    const alive = arr.filter((t) => now - t < 5 * 60 * 1000);
    if (alive.length) rateBuckets.set(k, alive);
    else rateBuckets.delete(k);
  }
}, 5 * 60 * 1000).unref?.();

router.use((req, res, next) => {
  const now = Date.now();
  const ruleIdx = RATE_RULES.findIndex((r) => r.match(req.path));
  const rule = RATE_RULES[ruleIdx];
  const key = `${req.openAuth.tokenId}:${ruleIdx}`;
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < rule.windowMs);
  if (arr.length >= rule.max) {
    const retry = Math.ceil((rule.windowMs - (now - arr[0])) / 1000);
    return res.status(429).json({ ok: false, error: `请求过于频繁（${rule.max} 次/分钟），请 ${retry} 秒后重试` });
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  next();
});

/* ------------------------------ 角色分层 ------------------------------ */

/** 读取：任何账本成员（requireToken 已确保成员关系） */
/** 写入：账本可写成员 */
function requireWrite(req, res, next) {
  if (!auth.canWrite(req.openAuth.role)) {
    return res.status(403).json({ ok: false, error: '该令牌所属用户在此账本中只有只读权限，无法执行写操作' });
  }
  next();
}
/** 站点设置：仅站点管理员 */
function requireSiteAdmin(req, res, next) {
  if (!req.openAuth.isSiteAdmin) {
    return res.status(403).json({ ok: false, error: '该操作需要站点管理员令牌' });
  }
  next();
}

/* ------------------------------- 通用工具 -------------------------------- */

/** 中文/英文别名 → 标准 type key（null 原型防 prototype 键绕过白名单） */
const TYPE_ALIASES = (() => {
  const map = Object.assign(Object.create(null), {
    支出: 'expense', 收入: 'income', 转账: 'transfer', 借出: 'lend', 借入: 'borrow', 收回借款: 'repay_receive', 偿还借款: 'repay_pay',
  });
  for (const t of TXN_TYPES) map[t.key] = t.key;
  return map;
})();

/** 外键归属校验：账户/分类必须属于本账本（或系统分类），防止把他账本 id 挂进本账本 */
function validAccountId(ledgerId, id) {
  if (!id) return null;
  const a = get('SELECT id FROM accounts WHERE id = ? AND ledger_id = ?', Number(id), ledgerId);
  return a ? Number(a.id) : null;
}
function validCategoryId(ledgerId, id) {
  if (!id) return null;
  const c = require('../lib/categories').find(ledgerId, id, true);
  return c ? Number(c.id) : null;
}

/** 批量 ids：去重 + 数量上限（超限抛 400，由路由错误中间件统一返回 JSON） */
function readBulkIds(body) {
  const raw = [...new Set([].concat((body || {}).ids || []).map(Number).filter(Boolean))];
  if (raw.length > 1000) {
    const e = new Error('ids 一次最多 1000 个');
    e.status = 400;
    throw e;
  }
  return raw;
}

function resolveCategory(ledgerId, name, kind) {
  const s = String(name || '').trim();
  if (!s) return null;
  const cats = fd.flatCategories(ledgerId);
  const lower = s.toLowerCase();
  return (
    cats.find((c) => c.path.toLowerCase() === lower) ||
    cats.find((c) => c.name.toLowerCase() === lower && (!kind || c.kind === kind)) ||
    cats.find((c) => c.name.toLowerCase() === lower) ||
    null
  );
}

function resolveAccount(ledgerId, name, { autoCreate = true, created = null } = {}) {
  const s = String(name || '').trim();
  if (!s) return null;
  const acc = fd.accounts(ledgerId).find((a) => a.name === s);
  if (acc) return Number(acc.id);
  if (!autoCreate) return null;
  const info = run(
    `INSERT INTO accounts (ledger_id, name, type, icon, currency, created_at) VALUES (?,?,?,?,?,?)`,
    ledgerId, s.slice(0, 30), 'debit', '🏦', 'CNY', nowStr()
  );
  if (created) created.push(s.slice(0, 30));
  return Number(info.lastInsertRowid);
}

function parseAmount(body) {
  if (body.amount_cents != null) return Math.abs(Math.round(Number(body.amount_cents) || 0));
  const yuan = Number(body.amount);
  if (!Number.isFinite(yuan) || yuan <= 0) return 0;
  return Math.abs(Math.round(yuan * 100));
}

const txnTime = require('../lib/transaction-time');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ok = (res, data) => res.json({ ok: true, ...data });
const bad = (res, status, error) => res.status(status).json({ ok: false, error });

/** 表单体 / JSON 统一取金额（分） */
const cents = (v) => u.parseAmountToCents(v);

/** 交易请求体 → createTransaction/updateTransaction 的 d（支持账户/分类按名称解析） */
function readTxnBody(ledgerId, body, { createdAccounts = [], existingCategoryId = null } = {}) {
  const occurrenceDate=txnTime.normalizeDate(body.date ?? body.txn_date, todayStr());
  const occurrenceTime=txnTime.normalizeTime(Object.prototype.hasOwnProperty.call(body,'time') ? body.time : body.txn_time);
  const type = TYPE_ALIASES[String(body.type || 'expense').trim()] || 'expense';
  let amountCents;
  if (body.amount_cents != null) amountCents = Math.round(Number(body.amount_cents) || 0);
  else if (body.amount != null) amountCents = Math.round(Number(body.amount) * 100) || 0;
  const isTransfer = ['transfer', 'invest_buy', 'invest_sell'].includes(type);
  const categoryAllowed=!['transfer','adjust','invest_buy','invest_sell','lend','borrow','repay_receive','repay_pay'].includes(type);
  const kind = type === 'income' || ['refund', 'interest', 'repay_receive', 'reimburse'].includes(type) ? 'income' : 'expense';
  let category = null;
  if (categoryAllowed && body.category_id != null && body.category_id !== '') {
    category = require('../lib/categories').find(ledgerId, body.category_id, true);
    if (!category && existingCategoryId && require('../lib/categories').resolveId(ledgerId,body.category_id) === Number(existingCategoryId)) {
      category = require('../lib/categories').find(ledgerId,body.category_id);
    }
  } else if (categoryAllowed && body.category != null) {
    category = resolveCategory(ledgerId, body.category, kind);
  }
  const splits = Array.isArray(body.splits)
    ? body.splits.map((s) => ({ member_name: String(s.member_name || s.name || '').slice(0, 30), share_cents: Math.round(Number(s.share_cents ?? s.share ?? 0) || 0) })).filter((s) => s.member_name && s.share_cents)
    : undefined;
  const accountId = body.account_id != null && body.account_id !== '' ? Number(body.account_id) : resolveAccount(ledgerId, body.account || body.account_name, { created: createdAccounts });
  const toAccountId = isTransfer
    ? (body.to_account_id != null && body.to_account_id !== '' ? Number(body.to_account_id) : resolveAccount(ledgerId, body.to_account || body.to_account_name, { created: createdAccounts }))
    : null;
  return {
    type,
    amount_cents: amountCents,
    currency: String(body.currency || 'CNY').toUpperCase().slice(0, 8),
    rate: body.rate,
    settlement_amount_cents: body.settlement_amount_cents,
    account_id: accountId,
    to_account_id: toAccountId,
    category_id: category ? Number(category.id) : null,
    debt_id: body.debt_id === undefined ? undefined : (body.debt_id || null),
    txn_date: occurrenceDate,
    txn_time: occurrenceTime,
    note: body.note || '',
    merchant: body.merchant || '',
    tags: body.tags || '',
    owner_label: body.owner_label ?? body.for_member ?? null,
    // P7 修订：一次性大额人工标记（预测节奏外推必剔）；undefined 透传（局部更新时沿用原值）
    no_rhythm: body.no_rhythm === undefined ? undefined : (body.no_rhythm ? 1 : 0),
    status: body.status === 'pending' ? 'pending' : 'cleared',
    is_reimbursable: body.is_reimbursable ? 1 : 0,
    splits,
    client_dedup_key: body.client_dedup_key ? String(body.client_dedup_key).trim().slice(0, 120) : null,
    source: ['android_auto', 'android_manual', 'api_open'].includes(body.source) ? body.source : 'api_open',
  };
}

/* --------------------------------- 连通性与移动端元数据 -------------------------------- */

router.get('/ping', (req, res) => {
  res.json({
    ok: true,
    app: 'homeledger',
    ledger_id: req.openAuth.ledgerId,
    user: req.openAuth.username,
    token: req.openAuth.tokenName,
    token_scope: req.openAuth.tokenScope,
    role: req.openAuth.role,
    site_admin: req.openAuth.isSiteAdmin,
    today: todayStr(),
    server_time: require('../db').nowStr(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
});

router.post('/auth/logout', (req, res) => {
  if (req.openAuth.tokenScope !== 'mobile') {
    return bad(res, 403, '仅移动端设备令牌支持通过接口自行注销；静态 API 令牌请在网页端设置中吊销');
  }
  run('UPDATE api_tokens SET revoked_at = ? WHERE id = ?', nowStr(), req.openAuth.tokenId);
  auth.audit(req, 'api.mobile.logout', {
    ledgerId: req.openAuth.ledgerId, detail: `移动端主动注销设备令牌（${req.openAuth.tokenName}）`,
  });
  ok(res, { revoked: true });
});

router.get('/ledgers', (req, res) => {
  const rows = req.openAuth.tokenScope === 'mobile'
    ? all(
      `SELECT l.id, l.name, l.icon, l.kind, l.currency, lm.role
       FROM ledger_members lm JOIN ledgers l ON l.id = lm.ledger_id
       WHERE lm.user_id = ? ORDER BY l.id`,
      req.openAuth.userId
    )
    : all(
      `SELECT l.id, l.name, l.icon, l.kind, l.currency, lm.role
       FROM ledger_members lm JOIN ledgers l ON l.id = lm.ledger_id
       WHERE lm.user_id = ? AND l.id = ?`,
      req.openAuth.userId, req.openAuth.ledgerId
    );
  ok(res, {
    current_ledger_id: req.openAuth.ledgerId,
    token_scope: req.openAuth.tokenScope,
    ledgers: rows.map((l) => ({
      id: Number(l.id), name: l.name, icon: l.icon, kind: l.kind, currency: l.currency,
      role: l.role, can_write: auth.canWrite(l.role), can_manage: auth.canManage(l.role),
    })),
  });
});

router.get('/calendar', (req, res) => {
  const { ledgerId } = req.openAuth;
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month || '')) ? String(req.query.month) : todayStr().slice(0, 7);
  const start = `${month}-01`;
  const end = u.monthEnd(month);
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) && String(req.query.date).startsWith(month)
    ? String(req.query.date)
    : (todayStr().startsWith(month) ? todayStr() : start);
  const monthSummary = txn.summary(ledgerId, start, end);
  const days = txn.dailyBreakdown(ledgerId, start, end);
  const selectedRows = txn.listTransactions(ledgerId, { from: selected, to: selected, pageSize: 200 }).rows;
  ok(res, { month, start, end, selected, summary: monthSummary, days, selected_rows: selectedRows });
});

router.get('/annual', (req, res) => {
  const { ledgerId } = req.openAuth;
  const year = /^\d{4}$/.test(String(req.query.year || '')) ? Number(req.query.year) : Number(todayStr().slice(0, 4));
  const stats = require('../lib/annual').yearStats(ledgerId, year);
  ok(res, { year, stats });
});

router.get('/meta/icons', (req, res) => {
  const bankLogos = require('../lib/bank-logos');
  const catIcons = require('../lib/category-icons');
  ok(res, {
    bank_logos: bankLogos.LOGOS.map((l) => ({
      key: l.key, name: l.name, group: l.group, short: l.short, bg: l.bg, fg: l.fg, mode: l.mode,
      url: l.file ? `/static/img/banks/${l.file}` : null,
    })),
    category_svg_icons: catIcons.choices.filter((c) => c.isSvg).map((c) => ({ key: c.icon, label: c.label })),
  });
});

/* ------------------------------- 查询：交易 ------------------------------- */

/** 最近记账（含关联的账单截图），便于外部工具在聊天里回执「记好了 + 原图」
 *  注意：必须定义在 /transactions/:id 之前，否则 "recent" 会被当成 id 吞掉 */
router.get('/transactions/recent', (req, res) => {
  const { ledgerId } = req.openAuth;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
  const rows = txn.listTransactions(ledgerId,{pageSize:limit,sort:'created_desc'}).rows;
  const imgMap = att.listByTxnIds(rows.map((r) => r.id));
  ok(res, {
    count: rows.length,
    transactions: rows.map((r) => ({
      ...r,
      account_type_label: r.account_type ? ACCOUNT_TYPE_MAP[r.account_type]?.label || '其他' : null,
      to_account_type_label: r.to_account_type ? ACCOUNT_TYPE_MAP[r.to_account_type]?.label || '其他' : null,
      // 与 GET /transactions 序列化同型：no_rhythm 统一为布尔，不给对接方两种类型
      no_rhythm: !!Number(r.no_rhythm),
      images: (imgMap.get(Number(r.id)) || []).map((i) => ({ id: i.id, path: `/api/open/attachments/${i.id}`, size: i.size })),
    })),
  });
});

router.get('/transactions', (req, res) => {
  const { ledgerId } = req.openAuth;
  const q = req.query;
  const f = {
    type: TYPE_ALIASES[String(q.type || '').trim()] || q.type || '',
    kind: q.kind || '',
    categoryId: q.category_id ? Number(q.category_id) : null,
    accountId: q.account_id ? Number(q.account_id) : null,
    memberId: q.member_id ? Number(q.member_id) : null,
    tagId: q.tag_id ? Number(q.tag_id) : null,
    source: q.source || '',
    advanceRelated: q.advance_related === '1',
    month: /^\d{4}-\d{2}$/.test(String(q.month || '')) ? q.month : '',
    from: DATE_RE.test(String(q.from || '')) ? q.from : '',
    to: DATE_RE.test(String(q.to || '')) ? q.to : '',
    minCents: q.min_cents != null && q.min_cents !== '' ? Math.abs(Math.round(Number(q.min_cents) || 0)) || null : (q.min ? Math.abs(cents(q.min)) || null : null),
    maxCents: q.max_cents != null && q.max_cents !== '' ? Math.abs(Math.round(Number(q.max_cents) || 0)) || null : (q.max ? Math.abs(cents(q.max)) || null : null),
    keyword: q.q || q.keyword || '',
    reimbursable: q.reimbursable || '',
    sort: ['date_desc', 'date_asc', 'created_desc', 'created_asc', 'amount_desc', 'amount_asc'].includes(q.sort) ? q.sort : 'date_desc',
    page: Math.max(1, Number(q.page) || 1),
    pageSize: Math.min(200, Math.max(1, Number(q.page_size) || 30)),
  };
  const result = txn.listTransactions(ledgerId, f);
  // 一次性取附件数与图片，避免逐行查询
  const imgMap = att.listByTxnIds(result.rows.map((t) => t.id));
  ok(res, {
    total: result.total, page: result.page, page_size: result.pageSize, pages: result.pages,
    sum: { income: result.sum.income, expense: result.sum.expense },
    transactions: result.rows.map((t) => ({
      id: t.id, type: t.type, type_label: t.type_label,
      amount_cents: t.amount_cents, amount_base_cents: t.amount_base_cents, currency: t.currency,
      rate: t.rate, rate_source: t.rate_source, rate_date: t.rate_date,
      advance: t.advance || null,
      advance_collection:t.advance_collection||null,
      component_view:!!t.component_view,
      txn_date: t.txn_date, txn_time: t.txn_time, created_at: t.created_at, merchant: t.merchant, note: t.note,
      category: t.category_path, category_id: t.category_id,
      account: t.account_name, to_account: t.to_account_name,
      account_type: t.account_type, account_type_label: t.account_type_label,
      to_account_type: t.to_account_type, to_account_type_label: t.to_account_type_label,
      member: t.member_name, tags: t.tag_names, status: t.status,
      owner_label: t.owner_label || null,
      no_rhythm: !!Number(t.no_rhythm),
      is_reimbursable: !!t.is_reimbursable, reimbursed_at: t.reimbursed_at,
      refund_of_id: t.refund_of_id || null,
      refunded_cents: Number(t.refunded_cents || 0),
      refund_count: Number(t.refund_count || 0),
      source: t.source, attachment_count: t.attachment_count || 0,
      images: (imgMap.get(Number(t.id)) || []).map((i) => ({ id: i.id, path: `/api/open/attachments/${i.id}`, size: i.size })),
    })),
  });
});

router.get('/transactions/:id', (req, res) => {
  const { ledgerId } = req.openAuth;
  const t = txn.getTransaction(Number(req.params.id), ledgerId);
  if (!t) return bad(res, 404, '记录不存在');
  ok(res, {
    transaction: { ...t, images: att.listByTxn(t.id).map((i) => ({ id: i.id, path: `/api/open/attachments/${i.id}`, size: i.size })), splits: txn.splitsOf(t.id) },
  });
});

/* ------------------------------- 查询：统计 ------------------------------- */

router.get('/summary', (req, res) => {
  const { ledgerId } = req.openAuth;
  const from = DATE_RE.test(String(req.query.from || '')) ? req.query.from : todayStr().slice(0, 7) + '-01';
  const to = DATE_RE.test(String(req.query.to || '')) ? req.query.to : todayStr();
  const consumption=txn.summary(ledgerId,from,to),cashflow=require('../lib/cashflow').summary(ledgerId,from,to),basis=req.query.basis==='cashflow'?'cashflow':'consumption';
  ok(res, { from,to,basis,...(basis==='cashflow'?cashflow:consumption),consumption,cashflow });
});

router.get('/cashflow',(req,res)=>{try{const lid=req.openAuth.ledgerId,from=DATE_RE.test(String(req.query.from||''))?req.query.from:todayStr().slice(0,7)+'-01',to=DATE_RE.test(String(req.query.to||''))?req.query.to:todayStr(),flow=require('../lib/cashflow');ok(res,{from,to,basis:'cashflow',...flow.summary(lid,from,to),daily:flow.daily(lid,from,to),trend:flow.monthly(lid,req.query.months,req.query.month||undefined),analysis:flow.analysis(lid,from,to),outflow_groups:flow.breakdown(lid,from,to,'expense'),inflow_groups:flow.breakdown(lid,from,to,'income'),entries:req.query.group?flow.entries(lid,from,to,{kind:req.query.kind,group:req.query.group,page:req.query.page,pageSize:req.query.page_size}):null});}catch(e){bad(res,400,e.message);}});

router.get('/reports/categories', (req, res) => {
  const { ledgerId } = req.openAuth;
  const from = DATE_RE.test(String(req.query.from || '')) ? req.query.from : todayStr().slice(0, 7) + '-01';
  const to = DATE_RE.test(String(req.query.to || '')) ? req.query.to : todayStr();
  const kind = req.query.kind === 'income' ? 'income' : 'expense';
  const top = req.query.top || null;
  ok(res, {
    from, to, kind,basis:req.query.basis==='cashflow'?'cashflow':'consumption',
    categories:req.query.basis==='cashflow'?require('../lib/cashflow').breakdown(ledgerId,from,to,kind):(top ? txn.subcategoryBreakdown(ledgerId, from, to, kind, top) : txn.categoryBreakdown(ledgerId, from, to, kind)),
  });
});

router.get('/reports/trend', (req, res) => {
  const { ledgerId } = req.openAuth;
  const months=Math.floor(Math.min(24,Math.max(2,Number(req.query.months)||6))),basis=req.query.basis==='cashflow'?'cashflow':'consumption';
  const month=req.query.month||undefined;
  if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month)))return bad(res,400,'月份无效');
  ok(res,{months,basis,trend:basis==='cashflow'?require('../lib/cashflow').monthly(ledgerId,months,month):txn.monthlyTrend(ledgerId,months,month?new Date(month+'-01T12:00:00'):undefined)});
});

/* ------------------------------- 查询：账户 ------------------------------- */

router.get('/accounts', (req, res) => {
  const { ledgerId } = req.openAuth;
  const overview = txn.accountOverview(ledgerId);
  ok(res, {
    net: overview.net, assets: overview.assets, liabilities: overview.liabilities,
    currency: overview.currency, unvalued_currencies: overview.unvaluedCurrencies,
    credit_summary: overview.creditSummary,
    accounts: overview.accounts.map((a) => {
      const logo = require('../lib/bank-logos').detectLogo(a);
      return {
      id: a.id, name: a.name, type: a.type, type_label: ACCOUNT_TYPE_MAP[a.type]?.label || '其他', icon: a.icon,
      logo_key: a.logo_key || null, logo_name: logo ? logo.name : null, currency: a.currency,
      transaction_types:require('../lib/account-policy').decorate([a])[0].transaction_types.split(',').filter(Boolean),
      balance_cents: Number(a.balance_cents), initial_cents: Number(a.initial_cents),
      credit_limit: a.credit_limit ? Number(a.credit_limit) : null,
      used_cents: a.is_credit ? a.used_cents : null,
      available_cents: a.is_credit ? a.available_cents : null,
      utilization_pct: a.is_credit ? a.utilization_pct : null,
      billing_mode: a.is_credit ? a.billing_mode : null,
      due_month_offset: a.is_credit ? a.due_month_offset : null,
      next_due_date: a.is_credit ? a.next_due_date : null,
      bill_day: a.bill_day, due_day: a.due_day, is_archived: !!a.is_archived,
    }; }),
  });
});

router.get('/categories', (req, res) => {
  const { ledgerId } = req.openAuth;
  ok(res, { categories: (req.query.show === 'deleted' ? require('../lib/categories').list(ledgerId,null,true).filter(c=>c.is_archived) : fd.flatCategories(ledgerId)).map((c) => ({ id: c.id, name: c.name, path: c.path, kind: c.kind, icon: c.icon, color: c.color, parent_id: c.parent_id, sort_order: c.sort_order, is_system: !!c.is_system })) });
});

router.get('/tags', (req, res) => {
  const { ledgerId } = req.openAuth;
  ok(res, { tags: fd.tags(ledgerId) });
});

/* ------------------------------- 查询：计划 ------------------------------- */

router.use('/debts', require('./borrowing').routerFactory(true,{requireWrite,ok,bad}));
router.use('/finance', require('./finance-api')({requireWrite,ok,bad}));
router.use('/notifications', require('./notification-api')({ ok, bad }));

router.get('/budgets', (req, res) => {
  const { ledgerId } = req.openAuth;
  const budgets = all(
    `SELECT b.*, c.name AS category_name, a.name AS account_name
     FROM budgets b LEFT JOIN categories c ON c.id = b.category_id LEFT JOIN accounts a ON a.id = b.account_id
     WHERE b.ledger_id = ? ORDER BY b.is_active DESC, b.id`,
    ledgerId
  ).map((b) => {
    const range = sch.budgetPeriodRange(b, new Date());
    const used = sch.budgetUsedInRange(b, range.start, range.end);
    const amount = Number(b.amount_cents);
    return { ...b, used, range_label: range.label, ratio: amount > 0 ? (used / amount) * 100 : 0, remain: amount - used };
  });
  ok(res, { budgets });
});

router.get('/goals', (req, res) => {
  const { ledgerId } = req.openAuth;
  ok(res, { goals: all('SELECT * FROM goals WHERE ledger_id = ? ORDER BY CASE status WHEN \'active\' THEN 0 ELSE 1 END, id', ledgerId) });
});

router.get('/subscriptions', (req, res) => {
  const { ledgerId } = req.openAuth;
  const sums = subs.overview(ledgerId);
  ok(res, {
    monthly_total: sums.monthlyTotal, annual_total: sums.annualTotal,
    due_this_month: sums.dueThisMonth, this_month_charged: sums.thisMonthCharged,
    subscriptions: sums.items,
  });
});

router.get('/recurring', (req, res) => {
  const { ledgerId } = req.openAuth;
  const rules = all('SELECT * FROM recurring_rules WHERE ledger_id = ? ORDER BY is_active DESC, next_run_at', ledgerId).map((r) => ({
    ...r, payload: undefined, items: sch.ruleItems(r.payload),
  }));
  ok(res, { rules });
});

/* -------------------------------- 查询：设置 ------------------------------ */

router.get('/settings', (req, res) => {
  const cfg = ai.getAiConfig();
  ok(res, {
    site: { name: require('../db').getSetting('site.name', '家账簿'), currency: require('../db').getSetting('site.currency', 'CNY') },
    ai: {
      enabled: cfg.enabled, base_url: cfg.baseUrl, model: cfg.model,
      vision: cfg.vision, timeout_ms: cfg.timeoutMs, auto_save: cfg.autoSave,
      api_key_set: !!cfg.apiKey,
    },
  });
});

router.get('/ai/models', requireSiteAdmin, async (req, res) => {
  // 站点管理员专属：不带自定义 Key 时会回退到站点已保存的 Key 去请求 base_url，
  // 若对普通成员开放，等于可让服务器把站点 AI Key 发到任意 URL（SSRF + 密钥外发）
  try {
    const r = await ai.listModels({ baseUrl: req.query.base_url, apiKey: req.headers['x-ai-api-key'] || undefined });
    ok(res, { base_url: r.baseUrl, count: r.count, models: r.models });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

/* -------------------------------- 记一笔 --------------------------------- */

router.post('/transactions', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const body = req.body || {};
  try {
    const createdAccounts = [];
    const d = readTxnBody(ledgerId, body, { createdAccounts });
    const created = txn.createTransaction(ledgerId, userId, d, { returnMeta: true });
    const txnId = Number(created.id);
    if (!created.deduplicated) {
      auth.audit(req, 'api.txn.create', {
        ledgerId, entity: 'transaction', entityId: txnId,
        detail: `开放API·${req.openAuth.tokenName} 记 ${d.type} ¥${(Math.abs(d.amount_cents || 0) / 100).toFixed(2)}`,
      });
    }
    ok(res, {
      id: txnId, deduplicated: !!created.deduplicated,
      category_id: d.category_id, account_id: d.account_id,
      accounts_created: createdAccounts,
      transaction: txn.getTransaction(txnId, ledgerId),
    });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

/* 批量操作：必须定义在 /transactions/:id 之前，否则 "bulk-*" 会被当成 id */
router.post('/transactions/bulk-delete', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const ids = readBulkIds(req.body);
  if (!ids.length) return bad(res, 400, '请提供 ids 数组');
  const n = txn.bulkDelete(ids, ledgerId);
  auth.audit(req, 'api.txn.bulkDelete', { ledgerId, detail: `开放API·${req.openAuth.tokenName} 批量删除 ${n} 笔` });
  ok(res, { deleted: n });
});

router.post('/transactions/bulk-category', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const ids = readBulkIds(req.body);
  const cid = validCategoryId(ledgerId, Number((req.body || {}).category_id));
  if (!ids.length || !cid) return bad(res, 400, '请提供 ids 与 category_id');
  try { for (const id of ids) require('../lib/advances').guardTransaction(ledgerId, id); }
  catch (e) { return bad(res, 400, e.message); }
  const ph = ids.map(() => '?').join(',');
  const info = run(`UPDATE transactions SET category_id = ?, updated_at = ? WHERE ledger_id = ? AND id IN (${ph}) AND type NOT IN ('transfer','adjust','lend','borrow','repay_receive','repay_pay','invest_buy','invest_sell')`, cid, nowStr(), ledgerId, ...ids);
  auth.audit(req, 'api.txn.bulkCategory', { ledgerId, detail: `开放API·${req.openAuth.tokenName} 批量改分类 ${info.changes} 笔` });
  ok(res, { updated: info.changes });
});

router.post('/transactions/bulk-tag', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const ids = readBulkIds(req.body);
  const tag = String((req.body || {}).tag || '').trim();
  if (!ids.length || !tag) return bad(res, 400, '请提供 ids 与 tag');
  // 只给本账本存在且未删除的交易挂标签
  const ph = ids.map(() => '?').join(',');
  const owned = all(`SELECT id FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND id IN (${ph})`, ledgerId, ...ids).map((r) => Number(r.id));
  try { for (const id of owned) require('../lib/advances').guardTransaction(ledgerId, id); }
  catch (e) { return bad(res, 400, e.message); }
  for (const id of owned) txn.applyTags(id, ledgerId, tag, false);
  auth.audit(req, 'api.txn.bulkTag', { ledgerId, detail: `开放API·${req.openAuth.tokenName} 批量加标签「${tag}」${owned.length} 笔` });
  ok(res, { tagged: owned.length });
});

router.post('/transactions/bulk-reimburse', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const ids = readBulkIds(req.body);
  if (!ids.length) return bad(res, 400, '请提供 ids 数组');
  // 未指定入账账户时回落到账本第一个可用账户，避免报销收入悬空
  const accountId = (req.body || {}).account_id
    ? validAccountId(ledgerId, Number(req.body.account_id))
    : Number(get('SELECT id FROM accounts WHERE ledger_id = ? AND is_archived = 0 ORDER BY sort_order, id LIMIT 1', ledgerId)?.id) || null;
  try {
    const r = txn.markReimbursed(ids, ledgerId, userId, accountId,req.body||{});
    auth.audit(req, 'api.txn.bulkReimburse', { ledgerId, detail: `开放API·${req.openAuth.tokenName} 报销 ${r.count} 笔` });
    ok(res, { txn_id: r.txnId, count: r.count, total_cents: r.total });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

/** 修改一笔：只覆盖请求里给出的字段，其余沿用原值 */
router.post('/transactions/:id', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const id = Number(req.params.id);
  const old = txn.getTransaction(id, ledgerId);
  if (!old) return bad(res, 404, '记录不存在');
  const body = req.body || {};
  try {
    const createdAccounts = [];
    // 显式给出的字段优先；未给出的沿用原值；按名称给账户/分类时才做名称解析
    // 金额沿用原值时不取绝对值：adjust 交易是带符号的（调减为负），abs 会把调减翻成调增
    const hasDate=Object.prototype.hasOwnProperty.call(body,'date')||Object.prototype.hasOwnProperty.call(body,'txn_date');
    const rawDate=Object.prototype.hasOwnProperty.call(body,'date')?body.date:body.txn_date;
    if(hasDate&&(rawDate===null||String(rawDate).trim()===''))throw Error('交易日期不能为空');
    const merged = {
      type: body.type ?? old.type,
      amount: body.amount_cents != null ? undefined : (body.amount ?? (Number(old.amount_cents) / 100)),
      amount_cents: body.amount_cents ?? undefined,
      currency: body.currency ?? old.currency,
      rate: body.rate,
      settlement_amount_cents: body.settlement_amount_cents,
      account_id: body.account_id ?? (body.account != null ? undefined : old.account_id),
      account: body.account,
      to_account_id: body.to_account_id ?? (body.to_account != null ? undefined : old.to_account_id),
      to_account: body.to_account,
      category_id: body.category_id ?? (body.category != null ? undefined : old.category_id),
      category: body.category,
      debt_id: body.debt_id ?? old.debt_id,
      date: rawDate !== undefined ? rawDate : old.txn_date,
      time: Object.prototype.hasOwnProperty.call(body,'time') ? body.time : (Object.prototype.hasOwnProperty.call(body,'txn_time') ? body.txn_time : old.txn_time),
      note: body.note ?? old.note ?? '',
      merchant: body.merchant ?? old.merchant ?? '',
      tags: body.tags ?? old.tag_names ?? '',
      status: body.status ?? old.status,
      is_reimbursable: body.is_reimbursable ?? !!old.is_reimbursable,
      owner_label: body.owner_label ?? body.for_member ?? old.owner_label ?? null,
      // 局部更新保全：未显式给出时保持 undefined，readTxnBody 透传，updateTransaction 沿用原值
      no_rhythm: body.no_rhythm != null ? (body.no_rhythm ? 1 : 0) : undefined,
      splits: body.splits,
    };
    const txnId = txn.updateTransaction(id, ledgerId, userId, readTxnBody(ledgerId, merged, { createdAccounts, existingCategoryId: old.category_id }));
    auth.audit(req, 'api.txn.update', { ledgerId, entity: 'transaction', entityId: txnId, detail: `开放API·${req.openAuth.tokenName} 修改` });
    ok(res, { id: txnId, accounts_created: createdAccounts, transaction: txn.getTransaction(txnId,ledgerId) });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

function softDeleteHandler(req, res) {
  const { ledgerId } = req.openAuth;
  let done;try { done=txn.softDelete(Number(req.params.id),ledgerId); } catch(e){return bad(res,400,e.message);}
  if (!done) return bad(res, 404, '记录不存在');
  auth.audit(req, 'api.txn.delete', { ledgerId, entity: 'transaction', entityId: Number(req.params.id), detail: `开放API·${req.openAuth.tokenName} 删除` });
  ok(res, { deleted: Number(req.params.id) });
}
router.post('/transactions/:id/delete', requireWrite, softDeleteHandler);
router.delete('/transactions/:id', requireWrite, softDeleteHandler);

router.post('/transactions/:id/refund', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const id = Number(req.params.id);
  const body = req.body || {};
  try {
    let amountCents;
    if (body.amount_cents !== undefined && body.amount_cents !== null && body.amount_cents !== '') {
      amountCents = Math.round(Number(body.amount_cents));
    } else if (body.amount !== undefined && body.amount !== null && String(body.amount).trim() !== '') {
      amountCents = cents(body.amount);
    }
    let accountId;
    if (body.account_id !== undefined && body.account_id !== null && body.account_id !== '') {
      accountId = Number(body.account_id);
    } else if (body.account || body.account_name) {
      accountId = ai.resolveAccountId(ledgerId, String(body.account || body.account_name));
      if (!accountId) throw Error('指定的退款入账账户不存在，请先查询 GET /api/open/accounts');
    }
    const hasDate = Object.prototype.hasOwnProperty.call(body, 'date') || Object.prototype.hasOwnProperty.call(body, 'txn_date');
    const rawDate = Object.prototype.hasOwnProperty.call(body, 'date') ? body.date : body.txn_date;
    if (hasDate && (rawDate === null || String(rawDate).trim() === '')) throw Error('退款日期不能为空');
    const payload = {
      amount_cents: amountCents,
      account_id: accountId,
      txn_date: hasDate ? rawDate : todayStr(),
      note: body.note,
      rate: body.rate,
      source: 'api_open',
    };
    if (Object.prototype.hasOwnProperty.call(body, 'time') || Object.prototype.hasOwnProperty.call(body, 'txn_time')) {
      payload.txn_time = Object.prototype.hasOwnProperty.call(body, 'time') ? body.time : body.txn_time;
    }
    if (body.settlement_amount_cents !== undefined && body.settlement_amount_cents !== null && body.settlement_amount_cents !== '') {
      payload.settlement_amount_cents = Math.round(Number(body.settlement_amount_cents));
    } else if (body.settlement_amount !== undefined && body.settlement_amount !== null && String(body.settlement_amount).trim() !== '') {
      payload.settlement_amount_cents = cents(body.settlement_amount);
    }
    const r = txn.refundTransaction(id, ledgerId, userId, payload);
    auth.audit(req, 'api.txn.refund', {
      ledgerId,
      entity: 'transaction',
      entityId: r.id,
      detail: `开放API·${req.openAuth.tokenName} 原支出 #${id} 退款 ${(r.amount_cents / 100).toFixed(2)} ${r.currency}`,
    });
    ok(res, { id: r.id, refund: r, transaction: txn.getTransaction(r.id, ledgerId) });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/transactions/:id/restore', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const id = Number(req.params.id);
  const r = get('SELECT id FROM transactions WHERE id = ? AND ledger_id = ? AND deleted_at IS NOT NULL', id, ledgerId);
  if (!r) return bad(res, 404, '没有可恢复的已删除记录');
  try { txn.restore(id,ledgerId); } catch(e){return bad(res,400,e.message);}
  auth.audit(req, 'api.txn.restore', { ledgerId, entity: 'transaction', entityId: id });
  ok(res, { restored: id });
});

/* ----------------------------- 截图 / 文本识别 ----------------------------- */

const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

router.post('/ai/bill', requireWrite, async (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const body = req.body || {};
  try {
    const rawImages = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
    const text = String(body.text || '').slice(0, 4000);
    if (!rawImages.length && !text) {
      return bad(res, 400, '请提供 images（dataURL 数组）或 text 账单文字');
    }
    const images = [];
    for (const img of rawImages) {
      const url = String((img && (img.dataUrl || img.url)) || img || '');
      const m = /^data:([^;]+);base64,(.+)$/.exec(url);
      if (!m) return bad(res, 400, 'images 元素必须是 dataURL（data:image/...;base64,xxx）');
      if (Buffer.byteLength(m[2], 'base64') > MAX_IMAGE_BYTES) return bad(res, 400, '单张图片请小于 8MB');
      images.push({ dataUrl: url });
    }

    const confirm = body.confirm === true || body.confirm === 'true' || body.confirm === 1;
    const wantSave = confirm || body.save_images === true || body.save_images === 'true' || body.save_images === 1;
    const savedImages = [];
    const saveWarnings = [];
    if (wantSave) {
      for (const img of images) {
        try {
          savedImages.push(att.saveDataUrlImage({ dataUrl: img.dataUrl, ledgerId, userId }));
        } catch (e) {
          saveWarnings.push(`有图片保存失败（${e.message}），识别继续。`);
        }
      }
    }

    const result = await ai.analyzeBill({ images, text, ledgerId });
    const warnings = [...(result.warnings || []), ...saveWarnings];

    if (!confirm) {
      // P15 识别原文落库：预览分支（confirm=false 不入库，无 txn 可挂）
      aiInputs.record({
        ledgerId, userId, source: 'api',
        engine: result.engine, model: result.model || null,
        inputText: text, imageCount: images.length, itemCount: result.items.length,
        attachmentId: savedImages[0]?.id || null,
      });
      return ok(res, {
        engine: result.engine, model: result.model || null,
        warnings, drafts: result.items, confirmed: false,
        images: savedImages.map((s) => ({ id: s.id, path: `/api/open/attachments/${s.id}`, size: s.size, txn_id: null })),
        hint: '检查 drafts 无误后，用 confirm=true 重新调用即可直接入库（图片会随记录一起保存并关联）',
      });
    }

    const defaultAccName = body.default_account || body.default_account_name;
    const firstAccount = () =>
      Number(get('SELECT id FROM accounts WHERE ledger_id = ? AND is_archived = 0 ORDER BY sort_order, id LIMIT 1', ledgerId)?.id) || null;
    const createdAccounts = [];
    const created = [];
    const errors = [];
    for (const it of result.items) {
      try {
        const accountId = Number(it.account_id) ||
          resolveAccount(ledgerId, it.account_name || defaultAccName, { created: createdAccounts }) ||
          firstAccount();
        require('../lib/financial-intent').assertOrdinary(it);
        const id = txn.createTransaction(ledgerId, userId, {
          type: it.type || 'expense',
          amount_cents: Number(it.amount_cents) || 0,
          currency: it.currency || 'CNY',
          account_id: accountId,
          category_id: it.category_id || null,
          txn_date: it.txn_date || todayStr(),
          txn_time: it.txn_time,
          note: it.note || '',
          merchant: it.merchant || '',
          tags: it.tags || '',
          is_reimbursable: it.is_reimbursable ? 1 : 0,
          owner_label: it.owner_label || null,
          source: 'api_open_ai',
          ai_json: JSON.stringify(it.raw || it).slice(0, 4000),
        });
        created.push(id);
      } catch (e) {
        errors.push(`${it.merchant || it.note || '一笔'}：${e.message}`);
      }
    }
    const linked = att.linkImagesToTxns({ ledgerId, imageIds: savedImages.map((s) => s.id), txnIds: created });

    auth.audit(req, 'api.ai.bill', {
      ledgerId, detail: `开放API·${req.openAuth.tokenName} ${result.engine} 识别并入库 ${created.length} 笔，图片 ${savedImages.length} 张`,
    });
    // P15 识别原文落库：confirm 入库分支（first_txn_id 供撤销后回溯原文）
    aiInputs.record({
      ledgerId, userId, source: 'api',
      engine: result.engine, model: result.model || null,
      inputText: text, imageCount: images.length, itemCount: result.items.length,
      attachmentId: savedImages[0]?.id || null, firstTxnId: created[0] || null,
    });
    res.json({
      ok: created.length > 0,
      engine: result.engine, model: result.model || null,
      warnings, accounts_created: createdAccounts,
      confirmed: true, created: created.length, ids: created, errors,
      images: savedImages.map((s) => ({
        id: s.id, path: `/api/open/attachments/${s.id}`, size: s.size,
        txn_id: (linked.find((l) => l.image_id === s.id) || {}).txn_id ?? null,
      })),
    });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

/* ---------------------------- 记录 / 截图回查 ----------------------------- */

/** 取回绑定账本的截图。网页端图片走会话和账本成员权限。 */
router.get('/attachments/:id', (req, res) => {
  const { ledgerId } = req.openAuth;
  const found = att.resolveFile(ledgerId, req.params.id);
  if (!found) return bad(res, 404, '截图不存在');
  res.type(att.safeMime(found.row.mime));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(found.abs, { cacheControl: false });
});

/* --------------------------------- 账户管理 -------------------------------- */

router.post('/accounts', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const body = req.body || {};
  const name = String(body.name || '').trim();
  if (!name) return bad(res, 400, '请填写账户名称');
  const dbMod = require('../db');
  const type = dbMod.ACCOUNT_TYPE_MAP[body.type] ? body.type : 'cash';
  const isCredit = dbMod.isCreditAccountType(type);
  const billingMode = isCredit && body.billing_mode === 'revolving' ? 'revolving' : 'statement';
  let initial = body.initial_balance != null ? cents(body.initial_balance) : (body.initial_cents != null ? Math.round(Number(body.initial_cents) || 0) : 0);
  if (isCredit && (body.initial_debt != null || body.initial_debt_cents != null)) {
    const debt = body.initial_debt_cents != null ? Math.round(Number(body.initial_debt_cents) || 0) : cents(body.initial_debt);
    initial = -Math.abs(debt);
  }
  const billDay = isCredit && billingMode === 'statement' && body.bill_day ? Number(body.bill_day) : null;
  const dueDay = isCredit && billingMode === 'statement' && body.due_day ? Number(body.due_day) : null;
  const dueOffset = isCredit && body.due_month_offset != null ? Number(body.due_month_offset) : 1;
  const logoKey = require('../lib/bank-logos').normalizeLogoKey(body.logo_key);
  const info = run(
    `INSERT INTO accounts (ledger_id, name, type, icon, logo_key, currency, initial_cents, balance_cents, credit_limit,
      bill_day, due_day, billing_mode, due_month_offset, institution, note, include_in_net, sort_order, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ledgerId, name.slice(0, 30), type, String(body.icon || dbMod.ACCOUNT_TYPE_MAP[type].icon).slice(0, 8), logoKey, body.currency || 'CNY',
    initial, initial,
    body.credit_limit ? cents(body.credit_limit) : (body.credit_limit_cents != null ? Math.round(Number(body.credit_limit_cents)) : null),
    billDay, dueDay, billingMode, Number.isInteger(dueOffset) && dueOffset >= 0 && dueOffset <= 2 ? dueOffset : 1,
    body.institution ? String(body.institution).slice(0, 40) : null,
    body.note ? String(body.note).slice(0, 200) : null,
    body.include_in_net === false ? 0 : 1,
    Number(body.sort_order) || 50, nowStr()
  );
  if (isCredit && billingMode === 'statement' && billDay && dueDay && body.auto_enable_billing) {
    try { require('../lib/finance/cards').configure(ledgerId, info.lastInsertRowid, { bill_day: billDay, due_day: dueDay, due_month_offset: dueOffset, remind_enabled: 1 }); } catch (_) {}
  }
  auth.audit(req, 'api.account.create', { ledgerId, entity: 'account', entityId: info.lastInsertRowid, detail: name });
  ok(res, { id: Number(info.lastInsertRowid), type, logo_key: logoKey, billing_mode: isCredit ? billingMode : null });
});

function findAccount(req, res) {
  const a = get('SELECT * FROM accounts WHERE id = ? AND ledger_id = ?', Number(req.params.id), req.openAuth.ledgerId);
  if (!a) { bad(res, 404, '账户不存在'); return null; }
  return a;
}

router.post('/accounts/:id', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const acc = findAccount(req, res);
  if (!acc) return;
  const body = req.body || {};
  try { require('../lib/finance/account-guard').update(ledgerId,acc,body); } catch(e) { return bad(res,400,e.message); }
  const dbMod = require('../db');
  const nextType = dbMod.ACCOUNT_TYPE_MAP[body.type] ? body.type : acc.type;
  const isCredit = dbMod.isCreditAccountType(nextType);
  const billingMode = isCredit ? (body.billing_mode === 'revolving' ? 'revolving' : (body.billing_mode === 'statement' ? 'statement' : (acc.billing_mode || 'statement'))) : 'statement';
  const dueOffset = body.due_month_offset != null ? Number(body.due_month_offset) : (acc.due_month_offset ?? 1);
  const nextLogoKey = body.logo_key !== undefined
    ? require('../lib/bank-logos').normalizeLogoKey(body.logo_key)
    : (acc.logo_key || null);
  run(
    `UPDATE accounts SET name=?, type=?, icon=?, logo_key=?, currency=?, initial_cents=?, credit_limit=?, bill_day=?, due_day=?,
      billing_mode=?, due_month_offset=?, institution=?, note=?, include_in_net=? WHERE id=?`,
    String(body.name || acc.name).slice(0, 30),
    nextType,
    body.icon ? String(body.icon).slice(0, 8) : acc.icon,
    nextLogoKey,
    body.currency || acc.currency,
    body.initial_balance != null ? cents(body.initial_balance) : (body.initial_cents != null ? Math.round(Number(body.initial_cents) || 0) : Number(acc.initial_cents)),
    body.credit_limit != null ? (body.credit_limit === '' || body.credit_limit === null ? null : cents(body.credit_limit)) : acc.credit_limit,
    billingMode === 'revolving' ? null : (body.bill_day != null ? (body.bill_day ? Number(body.bill_day) : null) : acc.bill_day),
    billingMode === 'revolving' ? null : (body.due_day != null ? (body.due_day ? Number(body.due_day) : null) : acc.due_day),
    billingMode,
    Number.isInteger(dueOffset) && dueOffset >= 0 && dueOffset <= 2 ? dueOffset : 1,
    body.institution != null ? (body.institution ? String(body.institution).slice(0, 40) : null) : acc.institution,
    body.note != null ? String(body.note).slice(0, 200) : acc.note,
    body.include_in_net != null ? (body.include_in_net ? 1 : 0) : acc.include_in_net,
    acc.id
  );
  require('../db').recalcBalances(ledgerId);
  auth.audit(req, 'api.account.update', { ledgerId, entity: 'account', entityId: acc.id });
  ok(res, { id: acc.id });
});

router.post('/accounts/:id/archive', requireWrite, (req, res) => {
  const acc = findAccount(req, res);
  if (!acc) return;
  try { require('../lib/finance/account-guard').archive(req.openAuth.ledgerId,acc.id); } catch(e) { return bad(res,400,e.message); }
  run('UPDATE accounts SET is_archived = ? WHERE id = ?', acc.is_archived ? 0 : 1, acc.id);
  auth.audit(req, 'api.account.archive', { ledgerId: req.openAuth.ledgerId, entity: 'account', entityId: acc.id, detail: acc.is_archived ? '恢复' : '停用' });
  ok(res, { id: acc.id, is_archived: !acc.is_archived });
});

router.post('/accounts/:id/delete', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const acc = findAccount(req, res);
  if (!acc) return;
  try { require('../lib/finance/account-guard').remove(ledgerId,acc.id); } catch(e) { return bad(res,400,e.message); }
  const used = Number(get('SELECT COUNT(*) AS c FROM transactions WHERE ledger_id = ? AND (account_id = ? OR to_account_id = ?)', ledgerId, acc.id, acc.id)?.c || 0);
  if (used > 0) return bad(res, 400, `该账户下有 ${used} 笔记录，无法删除。可改为「停用」。`);
  run('DELETE FROM accounts WHERE id = ? AND ledger_id = ?', acc.id, ledgerId);
  auth.audit(req, 'api.account.delete', { ledgerId, entity: 'account', entityId: acc.id, detail: acc.name });
  ok(res, { deleted: acc.id });
});

/** 余额调整：把账面余额拉平到实际值，差额记一笔 adjust（调减为负，不影响收支统计） */
router.post('/accounts/:id/adjust', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const acc = findAccount(req, res);
  if (!acc) return;
  const body = req.body || {};
  const actual = body.actual_cents != null ? Math.round(Number(body.actual_cents) || 0) : cents(body.actual_balance);
  const delta = actual - Number(acc.balance_cents);
  if (!delta) return bad(res, 400, '余额一致，无需调整');
  try {
    const id = txn.createTransaction(ledgerId, userId, {
      type: 'adjust', amount_cents: delta, currency: acc.currency, account_id: acc.id,
      txn_date: txnTime.normalizeDate(body.date ?? body.txn_date ?? body.adjust_date, todayStr()),
      txn_time: txnTime.normalizeTime(Object.prototype.hasOwnProperty.call(body,'time') ? body.time : body.txn_time),
      note: `余额调整：${u.fmtAmount(acc.balance_cents)} → ${u.fmtAmount(actual)}${body.note ? ' · ' + body.note : ''}`,
      source: 'manual',
    });
    auth.audit(req, 'api.account.adjust', { ledgerId, entity: 'account', entityId: acc.id, detail: String(delta) });
    ok(res, { txn_id: id, delta_cents: delta, balance_cents: actual });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

/* ------------------------------ 分类 / 标签 ------------------------------ */

function apiCategoryAction(action,label) {
  return (req,res) => {
    const {ledgerId}=req.openAuth;
    try {
      const id=action(ledgerId,req);
      auth.audit(req,'api.category.'+label,{ledgerId,entity:'category',entityId:id});
      ok(res,{id,...(label==='delete'?{deleted:true,archived:true}:{}),...(label==='restore'?{restored:true}:{})});
    } catch(e) { bad(res,400,e.message); }
  };
}
router.post('/categories',requireWrite,apiCategoryAction((lid,req)=>require('../lib/categories').create(lid,req.body||{}),'create'));
router.post('/categories/reorder',requireWrite,(req,res)=>{
  try {
    const ids=require('../lib/categories').reorder(req.openAuth.ledgerId,req.body||{});
    auth.audit(req,'api.category.reorder',{ledgerId:req.openAuth.ledgerId,entity:'category',detail:JSON.stringify(ids)});
    ok(res,{ids});
  } catch(e) { bad(res,400,e.message); }
});
router.post('/categories/:id',requireWrite,apiCategoryAction((lid,req)=>require('../lib/categories').update(lid,req.params.id,req.body||{}),'update'));
router.post('/categories/:id/delete',requireWrite,apiCategoryAction((lid,req)=>require('../lib/categories').archive(lid,req.params.id),'delete'));
router.post('/categories/:id/restore',requireWrite,apiCategoryAction((lid,req)=>require('../lib/categories').restore(lid,req.params.id),'restore'));

router.post('/tags', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const name = String((req.body || {}).name || '').trim();
  if (!name) return bad(res, 400, '请填写标签名');
  if (get('SELECT id FROM tags WHERE ledger_id = ? AND name = ?', ledgerId, name)) return bad(res, 400, '标签已存在');
  const info = run('INSERT INTO tags (ledger_id, name, color) VALUES (?,?,?)', ledgerId, name.slice(0, 20), u.safeColor((req.body || {}).color, u.colorFor(name)));
  auth.audit(req, 'api.tag.create', { ledgerId, entity: 'tag', entityId: info.lastInsertRowid, detail: name });
  ok(res, { id: Number(info.lastInsertRowid) });
});

router.post('/tags/:id/delete', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const id = Number(req.params.id);
  if (!get('SELECT id FROM tags WHERE id = ? AND ledger_id = ?', id, ledgerId)) return bad(res, 404, '标签不存在');
  run('DELETE FROM transaction_tags WHERE tag_id = ?', id);
  run('DELETE FROM tags WHERE id = ? AND ledger_id = ?', id, ledgerId);
  auth.audit(req, 'api.tag.delete', { ledgerId, entity: 'tag', entityId: id });
  ok(res, { deleted: id });
});

/* --------------------------------- 借钱台账 -------------------------------- */

/* --------------------------------- 预算 ---------------------------------- */

router.post('/budgets', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const amount = body.amount_cents != null ? Math.abs(Math.round(Number(body.amount_cents) || 0)) : Math.abs(cents(body.amount));
  if (!name || !amount) return bad(res, 400, '请填写预算名称与金额');
  const scope = ['overall', 'category', 'account'].includes(body.scope) ? body.scope : 'overall';
  const categoryId = scope === 'category' ? validCategoryId(ledgerId,body.category_id) : null;
  if(scope === 'category' && !categoryId)return bad(res,400,'请选择有效分类');
  const info = run(
    `INSERT INTO budgets (ledger_id, name, scope, category_id, account_id, period, amount_cents, currency,
      trigger_type, rollover, alert_pct, start_date, end_date, is_active, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,
    ledgerId, name.slice(0, 30), scope,
    categoryId,
    scope === 'account' ? validAccountId(ledgerId, body.account_id) : null,
    ['monthly', 'yearly', 'weekly', 'custom'].includes(body.period) ? body.period : 'monthly',
    amount, body.currency || 'CNY',
    body.trigger_type === 'income' ? 'income' : 'expense',
    body.rollover ? 1 : 0,
    Number(body.alert_pct) || 80,
    DATE_RE.test(String(body.start_date || '')) ? body.start_date : null,
    DATE_RE.test(String(body.end_date || '')) ? body.end_date : null,
    nowStr()
  );
  auth.audit(req, 'api.budget.create', { ledgerId, entity: 'budget', entityId: info.lastInsertRowid, detail: name });
  ok(res, { id: Number(info.lastInsertRowid) });
});

function findBudget(req, res) {
  const b = get('SELECT * FROM budgets WHERE id = ? AND ledger_id = ?', Number(req.params.id), req.openAuth.ledgerId);
  if (!b) { bad(res, 404, '预算不存在'); return null; }
  return b;
}

router.post('/budgets/:id', requireWrite, (req, res) => {
  const ledgerId = req.openAuth.ledgerId;
  const b = findBudget(req, res);
  if (!b) return;
  const body = req.body || {};
  const scope=['overall','category','account'].includes(body.scope)?body.scope:b.scope;
  const categoryId=scope==='category'?(require('../lib/categories').forUpdate(ledgerId,body.category_id===undefined?b.category_id:body.category_id,b.scope==='category'?b.category_id:null)?.id||null):null;
  if(scope==='category'&&!categoryId)return bad(res,400,'请选择有效分类，预算未修改');
  run(
    `UPDATE budgets SET name=?, scope=?, category_id=?, account_id=?, period=?, amount_cents=?, trigger_type=?,
      rollover=?, alert_pct=?, start_date=?, end_date=?, is_active=? WHERE id=?`,
    String(body.name || b.name).slice(0, 30),
    scope,
    categoryId,
    body.account_id != null ? validAccountId(ledgerId, body.account_id) : b.account_id,
    ['monthly', 'yearly', 'weekly', 'custom'].includes(body.period) ? body.period : b.period,
    body.amount != null ? Math.abs(cents(body.amount)) : (body.amount_cents != null ? Math.abs(Math.round(Number(body.amount_cents) || 0)) : Number(b.amount_cents)),
    body.trigger_type === 'income' ? 'income' : body.trigger_type === 'expense' ? 'expense' : b.trigger_type,
    body.rollover != null ? (body.rollover ? 1 : 0) : b.rollover,
    body.alert_pct != null ? Number(body.alert_pct) || Number(b.alert_pct) : b.alert_pct,
    body.start_date != null ? (DATE_RE.test(String(body.start_date)) ? body.start_date : null) : b.start_date,
    body.end_date != null ? (DATE_RE.test(String(body.end_date)) ? body.end_date : null) : b.end_date,
    body.is_active != null ? (body.is_active ? 1 : 0) : b.is_active,
    b.id
  );
  auth.audit(req, 'api.budget.update', { ledgerId: req.openAuth.ledgerId, entity: 'budget', entityId: b.id });
  ok(res, { id: b.id });
});

router.post('/budgets/:id/toggle', requireWrite, (req, res) => {
  const b = findBudget(req, res);
  if (!b) return;
  run('UPDATE budgets SET is_active = ? WHERE id = ?', b.is_active ? 0 : 1, b.id);
  auth.audit(req, 'api.budget.toggle', { ledgerId: req.openAuth.ledgerId, entity: 'budget', entityId: b.id, detail: b.is_active ? '停用' : '启用' });
  ok(res, { id: b.id, is_active: !b.is_active });
});

router.post('/budgets/:id/delete', requireWrite, (req, res) => {
  const b = findBudget(req, res);
  if (!b) return;
  run('DELETE FROM budgets WHERE id = ? AND ledger_id = ?', b.id, req.openAuth.ledgerId);
  auth.audit(req, 'api.budget.delete', { ledgerId: req.openAuth.ledgerId, entity: 'budget', entityId: b.id, detail: b.name });
  ok(res, { deleted: b.id });
});

/* -------------------------------- 储蓄目标 -------------------------------- */

router.post('/goals', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const target = body.target_cents != null ? Math.abs(Math.round(Number(body.target_cents) || 0)) : Math.abs(cents(body.target_amount || body.target));
  if (!name || !target) return bad(res, 400, '请填写目标名称与目标金额');
  let goalAccId = null;
  if (body.account_id != null && body.account_id !== '') {
    goalAccId = validAccountId(ledgerId, body.account_id);
    if (!goalAccId) return bad(res, 400, '请选择当前账本的有效自有资产账户');
    try { require('../lib/account-policy').validate(ledgerId, 'transfer', goalAccId, goalAccId); }
    catch (e) { return bad(res, 400, e.message); }
  }
  const info = run(
    'INSERT INTO goals (ledger_id, name, icon, target_cents, saved_cents, account_id, target_date, status, note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ledgerId, name.slice(0, 30), String(body.icon || '🎯').slice(0, 8), target,
    body.saved_cents != null ? Math.round(Number(body.saved_cents) || 0) : (body.saved_amount ? cents(body.saved_amount) : 0),
    goalAccId,
    DATE_RE.test(String(body.target_date || '')) ? body.target_date : null, 'active',
    body.note ? String(body.note).slice(0, 200) : null, nowStr()
  );
  auth.audit(req, 'api.goal.create', { ledgerId, entity: 'goal', entityId: info.lastInsertRowid, detail: name });
  ok(res, { id: Number(info.lastInsertRowid) });
});

/** 存入 / 取出（amount 为负即取出）；create_txn=true 时同步记一笔双账户转账流水（计资金流出/流入，不计消费） */
router.post('/goals/:id/deposit', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const g = get('SELECT * FROM goals WHERE id = ? AND ledger_id = ?', Number(req.params.id), ledgerId);
  if (!g) return bad(res, 404, '目标不存在');
  const body = req.body || {};
  const delta = body.amount_cents != null ? Math.round(Number(body.amount_cents) || 0) : cents(body.amount);
  if (!delta) return bad(res, 400, '请填写金额（取出请填负数）');
  const saved = Math.max(0, Number(g.saved_cents) + delta);
  const status = saved >= Number(g.target_cents) ? 'done' : 'active';
  const toAccountId = validAccountId(ledgerId, body.to_account_id) || validAccountId(ledgerId, g.account_id);
  const fromAccountId = validAccountId(ledgerId, body.from_account_id ?? body.account_id);
  const { tx } = require('../db');
  let txnId = null;
  try { tx(() => {
    if (body.create_txn) {
      if (!fromAccountId || !toAccountId) throw new Error('同步生成转账流水需指定资金转出账户（from_account_id）与储存目标账户（to_account_id 或目标已绑定 account_id）');
      if (fromAccountId === toAccountId) throw new Error('资金转出账户与储存目标账户不能相同');
    }
    const nextAccId = g.account_id || toAccountId || null;
    run('UPDATE goals SET saved_cents = ?, status = ?, account_id = ? WHERE id = ?', saved, status, nextAccId, g.id);
    if (body.create_txn) {
      const isDeposit = delta > 0;
      txnId = txn.createTransaction(ledgerId, userId, {
        type: 'transfer',
        amount_cents: Math.abs(delta),
        account_id: isDeposit ? fromAccountId : toAccountId,
        to_account_id: isDeposit ? toAccountId : fromAccountId,
        txn_date: txnTime.normalizeDate(body.date ?? body.txn_date, todayStr()),
        txn_time: txnTime.normalizeTime(Object.prototype.hasOwnProperty.call(body,'time') ? body.time : body.txn_time),
        note: `储蓄目标「${g.name}」${isDeposit ? '存入' : '取出'}`,
        source: isDeposit ? 'goal' : 'goal_withdraw',
      });
    }
  }); } catch(e) { return bad(res,400,e.message); }
  if (status === 'done') {
    for (const uid of auth.ledgerWriterIds(ledgerId)) {
      auth.notify(uid, { kind: 'success', ledgerId, eventType: 'goal_reached', title: `🎉 储蓄目标达成：${g.name}`, link: '/goals' });
    }
  }
  auth.audit(req, 'api.goal.deposit', { ledgerId, entity: 'goal', entityId: g.id, detail: String(delta) });
  ok(res, { goal_id: g.id, saved_cents: saved, done: status === 'done', txn_id: txnId });
});

router.post('/goals/:id/delete', requireWrite, (req, res) => {
  const g = get('SELECT * FROM goals WHERE id = ? AND ledger_id = ?', Number(req.params.id), req.openAuth.ledgerId);
  if (!g) return bad(res, 404, '目标不存在');
  run('DELETE FROM goals WHERE id = ? AND ledger_id = ?', g.id, req.openAuth.ledgerId);
  auth.audit(req, 'api.goal.delete', { ledgerId: req.openAuth.ledgerId, entity: 'goal', entityId: g.id, detail: g.name });
  ok(res, { deleted: g.id });
});

/* -------------------------------- 订阅扣费 -------------------------------- */

/** 订阅请求体（与网页表单同语义；amount 单位：元） */
const SUB_CYCLES = new Set(['monthly', 'quarterly', 'half_yearly', 'yearly', 'weekly']);
function readSubBody(body) {
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const cycle = SUB_CYCLES.has(body.cycle) ? body.cycle : 'monthly';
  const cycleN = Math.max(1, Math.min(12, Number(body.cycle_n) || 1));
  const anchorDay = Math.max(1, Math.min(31, Number(body.anchor_day) || Number(todayStr().slice(8, 10))));
  const anchorMonth = body.anchor_month ? Math.max(1, Math.min(12, Number(body.anchor_month))) : null;
  const trialEnds = DAY.test(String(body.trial_ends_on || '')) ? body.trial_ends_on : null;
  const status = ['trial', 'active', 'paused', 'canceled'].includes(body.status) ? body.status : 'active';
  let next = DAY.test(String(body.next_charge_at || '')) ? body.next_charge_at : '';
  if (!next && trialEnds) next = trialEnds;
  if (!next) next = todayStr();
  let guard = 0;
  while (next < todayStr() && guard++ < 500) next = subs.advance(next, { cycle, cycle_n: cycleN, anchor_day: anchorDay });
  return {
    name: String(body.name || '').trim().slice(0, 40),
    icon: String(body.icon || '🧾').slice(0, 8) || '🧾',
    plan: body.plan ? String(body.plan).slice(0, 40) : null,
    vendor_url: u.safeExternalUrl(body.vendor_url),
    amount_cents: Math.abs(body.amount_cents != null ? Math.round(Number(body.amount_cents) || 0) : cents(body.amount)),
    currency: body.currency || 'CNY',
    cycle, cycle_n: cycleN, anchor_month: anchorMonth, anchor_day: anchorDay,
    account_id: body.account_id ? Number(body.account_id) : null,
    category_id: body.category_id ? Number(body.category_id) : null,
    auto_renew: body.auto_renew === undefined ? 1 : (body.auto_renew ? 1 : 0),
    trial_ends_on: trialEnds,
    next_charge_at: next,
    reminder_days: Math.max(0, Math.min(60, Number(body.reminder_days ?? 3) || 0)),
    status,
    note: body.note ? String(body.note).slice(0, 200) : null,
  };
}

router.post('/subscriptions', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const d = readSubBody(req.body || {});
  if (!d.name) return bad(res, 400, '请填写订阅名称');
  if (!d.amount_cents) return bad(res, 400, '请填写每期扣费金额');
  require('../lib/account-policy').validate(ledgerId,'expense',d.account_id,null);
  d.account_id = validAccountId(ledgerId, d.account_id);
  d.category_id = validCategoryId(ledgerId, d.category_id);
  const info = run(
    `INSERT INTO subscriptions (ledger_id, name, icon, plan, vendor_url, amount_cents, currency, cycle, cycle_n,
      anchor_month, anchor_day, account_id, category_id, auto_renew, trial_ends_on, next_charge_at,
      reminder_days, status, note, created_by_user_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ledgerId, d.name, d.icon, d.plan, d.vendor_url, d.amount_cents, d.currency, d.cycle, d.cycle_n,
    d.anchor_month, d.anchor_day, d.account_id, d.category_id, d.auto_renew, d.trial_ends_on, d.next_charge_at,
    d.reminder_days, d.status, d.note, userId, nowStr()
  );
  auth.audit(req, 'api.subscription.create', { ledgerId, entity: 'subscription', entityId: info.lastInsertRowid, detail: d.name });
  ok(res, { id: Number(info.lastInsertRowid), next_charge_at: d.next_charge_at });
});

function findSub(req, res) {
  const s = get('SELECT * FROM subscriptions WHERE id = ? AND ledger_id = ?', Number(req.params.id), req.openAuth.ledgerId);
  if (!s) { bad(res, 404, '订阅不存在'); return null; }
  return s;
}

router.post('/subscriptions/:id', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const old = findSub(req, res);
  if (!old) return;
  const body = req.body || {};
  // 关键：显式抹掉 spread 带进来的 old.amount_cents，否则它恒非空、用户传的 amount 永远被忽略；
  // status 沿用 old（含 canceled——编辑已取消订阅不应把它复活成生效中）
  const d = readSubBody({
    ...old,
    ...body,
    amount_cents: body.amount_cents ?? undefined,
    amount: body.amount ?? (body.amount_cents != null ? undefined : (Number(old.amount_cents) / 100)),
    status: body.status ?? (['trial', 'active', 'paused', 'canceled'].includes(old.status) ? old.status : 'active'),
    next_charge_at: body.next_charge_at ?? old.next_charge_at,
  });
  if (!d.name || !d.amount_cents) return bad(res, 400, '名称与金额不能为空');
  require('../lib/account-policy').validate(ledgerId,'expense',d.account_id,null);
  d.account_id = validAccountId(ledgerId, d.account_id);
  d.category_id = require('../lib/categories').forUpdate(ledgerId,d.category_id,old.category_id)?.id || null;
  run(
    `UPDATE subscriptions SET name=?, icon=?, plan=?, vendor_url=?, amount_cents=?, currency=?, cycle=?, cycle_n=?,
      anchor_month=?, anchor_day=?, account_id=?, category_id=?, auto_renew=?, trial_ends_on=?, next_charge_at=?,
      reminder_days=?, status=?, note=? WHERE id=? AND ledger_id=?`,
    d.name, d.icon, d.plan, d.vendor_url, d.amount_cents, d.currency, d.cycle, d.cycle_n,
    d.anchor_month, d.anchor_day, d.account_id, d.category_id, d.auto_renew, d.trial_ends_on, d.next_charge_at,
    d.reminder_days, d.status, d.note, old.id, ledgerId
  );
  auth.audit(req, 'api.subscription.update', { ledgerId, entity: 'subscription', entityId: old.id, detail: d.name });
  ok(res, { id: old.id });
});

router.post('/subscriptions/:id/charge', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const sub = findSub(req, res);
  if (!sub) return;
  const body = req.body || {};
  const txnId = subs.charge(sub, userId, { date: DATE_RE.test(String(body.date || '')) ? body.date : todayStr() });
  if (!txnId) return bad(res, 400, '订阅金额为 0，无法记账');
  // subs.charge 内部（非 silent）已 recalcBalances，无需重复
  auth.audit(req, 'api.subscription.charge', { ledgerId, entity: 'subscription', entityId: sub.id, detail: String(sub.amount_cents) });
  ok(res, { txn_id: txnId, amount_cents: Number(sub.amount_cents) });
});

router.post('/subscriptions/:id/skip', requireWrite, (req, res) => {
  const sub = findSub(req, res);
  if (!sub) return;
  const next = subs.advance(sub.next_charge_at, sub);
  run('UPDATE subscriptions SET next_charge_at = ? WHERE id = ?', next, sub.id);
  auth.audit(req, 'api.subscription.skip', { ledgerId: req.openAuth.ledgerId, entity: 'subscription', entityId: sub.id, detail: `顺延至 ${next}` });
  ok(res, { id: sub.id, next_charge_at: next });
});

router.post('/subscriptions/:id/toggle', requireWrite, (req, res) => {
  const sub = findSub(req, res);
  if (!sub) return;
  const back = sub.status === 'paused' || sub.status === 'canceled';
  run('UPDATE subscriptions SET status = ?, canceled_at = ? WHERE id = ?', back ? 'active' : 'paused', back ? null : sub.canceled_at, sub.id);
  auth.audit(req, 'api.subscription.toggle', { ledgerId: req.openAuth.ledgerId, entity: 'subscription', entityId: sub.id, detail: back ? '恢复' : '暂停' });
  ok(res, { id: sub.id, status: back ? 'active' : 'paused' });
});

router.post('/subscriptions/:id/cancel', requireWrite, (req, res) => {
  const sub = findSub(req, res);
  if (!sub) return;
  run("UPDATE subscriptions SET status = 'canceled', canceled_at = ? WHERE id = ?", nowStr(), sub.id);
  auth.audit(req, 'api.subscription.cancel', { ledgerId: req.openAuth.ledgerId, entity: 'subscription', entityId: sub.id, detail: sub.name });
  ok(res, { id: sub.id, status: 'canceled' });
});

router.post('/subscriptions/:id/delete', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  const sub = findSub(req, res);
  if (!sub) return;
  run('DELETE FROM subscriptions WHERE id = ? AND ledger_id = ?', sub.id, ledgerId);
  auth.audit(req, 'api.subscription.delete', { ledgerId, entity: 'subscription', entityId: sub.id, detail: sub.name });
  ok(res, { deleted: sub.id });
});

/* -------------------------------- 周期账单 -------------------------------- */

router.post('/recurring', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const body = req.body || {};
  const name = String(body.name || '').trim();
  if (!name) return bad(res, 400, '请填写账单名称');
  const rawItems = Array.isArray(body.items) ? body.items : [body];
  const items = [];
  for (const it of rawItems) {
    const amt = it.amount_cents != null ? Math.abs(Math.round(Number(it.amount_cents) || 0)) : Math.abs(cents(it.amount));
    if (!amt) continue;
    items.push({
      type: TYPE_ALIASES[String(it.type || 'expense').trim()] || 'expense',
      amount_cents: amt,
      category_id: validCategoryId(ledgerId, it.category_id),
      account_id: validAccountId(ledgerId, it.account_id),
      to_account_id:validAccountId(ledgerId,it.to_account_id),
      note: it.note || name,
      currency: 'CNY',
    });
  }
  if (!items.length) return bad(res, 400, '请至少填写一项金额');
  const frequency = ['daily', 'weekly', 'monthly', 'yearly'].includes(body.frequency) ? body.frequency : 'monthly';
  const intervalN = Math.max(1, Number(body.interval_n) || 1);
  const dayOfMonth = body.day_of_month ? Number(body.day_of_month) : null;
  let next;try {next=require('../lib/finance/common').date(body.next_run_at||todayStr());require('../lib/recurring').validateItems(ledgerId,items);}catch(e){return bad(res,400,e.message);}
  let guard = 0;
  while (next < todayStr() && guard++ < 400) next = sch.advanceDate(next, { frequency, interval_n: intervalN, day_of_month: dayOfMonth });
  const info = run(
    `INSERT INTO recurring_rules (ledger_id, name, payload, frequency, interval_n, day_of_month, next_run_at,
      auto_post, is_active, created_at) VALUES (?,?,?,?,?,?,?,?,1,?)`,
    ledgerId, name.slice(0, 40), JSON.stringify({ items, user_id: userId }),
    frequency, intervalN, dayOfMonth || Number(next.slice(8, 10)),
    next, body.auto_post === undefined ? 1 : (body.auto_post ? 1 : 0), nowStr()
  );
  auth.audit(req, 'api.recurring.create', { ledgerId, entity: 'recurring', entityId: info.lastInsertRowid, detail: name });
  ok(res, { id: Number(info.lastInsertRowid), next_run_at: next });
});

function findRule(req, res) {
  const r = get('SELECT * FROM recurring_rules WHERE id = ? AND ledger_id = ?', Number(req.params.id), req.openAuth.ledgerId);
  if (!r) { bad(res, 404, '周期账单不存在'); return null; }
  return r;
}

/** 更新定期记账规则（保留历史执行记录） */
router.post('/recurring/:id', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const old = findRule(req, res);
  if (!old) return;
  const body = req.body || {};
  const name = body.name !== undefined ? String(body.name || '').trim() : old.name;
  if (!name) return bad(res, 400, '请填写账单名称');
  let oldPayload = {};
  try { oldPayload = JSON.parse(old.payload || '{}'); } catch { oldPayload = {}; }
  let items = sch.ruleItems(old.payload);
  if (Array.isArray(body.items) || body.amount != null || body.amount_cents != null) {
    const rawItems = Array.isArray(body.items) ? body.items : [body];
    items = [];
    for (const it of rawItems) {
      const amt = it.amount_cents != null ? Math.abs(Math.round(Number(it.amount_cents) || 0)) : Math.abs(cents(it.amount));
      if (!amt) continue;
      items.push({
        type: TYPE_ALIASES[String(it.type || 'expense').trim()] || 'expense',
        amount_cents: amt,
        category_id: validCategoryId(ledgerId, it.category_id),
        account_id: validAccountId(ledgerId, it.account_id),
        to_account_id: validAccountId(ledgerId, it.to_account_id),
        note: it.note || name,
        currency: 'CNY',
      });
    }
  }
  if (!items.length) return bad(res, 400, '请至少填写一项金额');
  const frequency = ['daily', 'weekly', 'monthly', 'yearly'].includes(body.frequency) ? body.frequency : old.frequency;
  const intervalN = body.interval_n != null ? Math.max(1, Number(body.interval_n) || 1) : Number(old.interval_n || 1);
  let next;
  try {
    next = require('../lib/finance/common').date(body.next_run_at || old.next_run_at || todayStr());
    require('../lib/recurring').validateItems(ledgerId, items);
  } catch (e) {
    return bad(res, 400, e.message);
  }
  const dayOfMonth = body.day_of_month != null ? Number(body.day_of_month) : (old.day_of_month || Number(next.slice(8, 10)));
  const autoPost = body.auto_post !== undefined ? (body.auto_post ? 1 : 0) : Number(old.auto_post || 0);
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(old.is_active || 0);
  run(
    `UPDATE recurring_rules SET name=?, payload=?, frequency=?, interval_n=?, day_of_month=?, next_run_at=?, auto_post=?, is_active=?
     WHERE id=? AND ledger_id=?`,
    name.slice(0, 40), JSON.stringify({ items, user_id: Number(oldPayload.user_id) || userId }),
    frequency, intervalN, dayOfMonth, next, autoPost, isActive, old.id, ledgerId
  );
  auth.audit(req, 'api.recurring.update', { ledgerId, entity: 'recurring', entityId: old.id, detail: name });
  ok(res, { id: old.id, next_run_at: next });
});

/** 立即按规则记一期并顺延 */
router.post('/recurring/:id/run', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  const r = findRule(req, res);
  if (!r) return;
  try { const result=require('../lib/recurring').execute(ledgerId,r.id,userId,req.body);auth.audit(req,'api.recurring.run',{ledgerId,entity:'recurring',entityId:r.id});return ok(res,result); } catch(e) {return bad(res,400,e.message);}

});

router.get('/recurring/overlaps',(req,res)=>ok(res,{overlaps:require('../lib/recurring').overlaps(req.openAuth.ledgerId)}));
router.get('/recurring/:id/runs',(req,res)=>{if(!findRule(req,res))return;ok(res,{runs:all('SELECT * FROM recurring_runs WHERE ledger_id=? AND rule_id=? ORDER BY id DESC',req.openAuth.ledgerId,Number(req.params.id))});});
router.post('/recurring/:id/pause',requireWrite,(req,res)=>{try{const result=require('../lib/recurring').pause(req.openAuth.ledgerId,req.params.id,req.body.confirm);auth.audit(req,'api.recurring.pause',{ledgerId:req.openAuth.ledgerId,entity:'recurring',entityId:Number(req.params.id)});ok(res,result);}catch(e){bad(res,400,e.message);}});
router.post('/recurring/:id/toggle', requireWrite, (req, res) => {
  const r = findRule(req, res);
  if (!r) return;
  run('UPDATE recurring_rules SET is_active = ? WHERE id = ?', r.is_active ? 0 : 1, r.id);
  auth.audit(req, 'api.recurring.toggle', { ledgerId: req.openAuth.ledgerId, entity: 'recurring', entityId: r.id, detail: r.is_active ? '停用' : '启用' });
  ok(res, { id: r.id, is_active: !r.is_active });
});

router.post('/recurring/:id/delete', requireWrite, (req, res) => {
  const r = findRule(req, res);
  if (!r) return;
  run('DELETE FROM recurring_rules WHERE id = ? AND ledger_id = ?', r.id, req.openAuth.ledgerId);
  auth.audit(req, 'api.recurring.delete', { ledgerId: req.openAuth.ledgerId, entity: 'recurring', entityId: r.id, detail: r.name });
  ok(res, { deleted: r.id });
});

/* --------------------------------- 设置 ---------------------------------- */
/* 站点管理员令牌可读写；api_key 永不回显，只能设置/清除 */

router.post('/settings/site', requireWrite, requireSiteAdmin, (req, res) => {
  const body = req.body || {};
  if (body.site_name != null) setSetting('site.name', String(body.site_name).slice(0, 20));
  if (body.currency != null) setSetting('site.currency', String(body.currency).slice(0, 8));
  if (body.allow_register != null) setSetting('site.allow_register', body.allow_register ? 'true' : 'false');
  if (body.login_max_fail != null) setSetting('security.login_max_fail', String(Number(body.login_max_fail) || 10));
  auth.audit(req, 'api.settings.site', { detail: Object.keys(body).join(',') });
  ok(res, { updated: Object.keys(body) });
});

router.post('/settings/ai', requireWrite, requireSiteAdmin, (req, res) => {
  const body = req.body || {};
  const cfg = ai.getAiConfig();
  if (body.clear_api_key) setSetting('ai.api_key', '');
  else if (body.api_key != null && String(body.api_key).trim() !== '') {
    const rawKey = String(body.api_key).trim();
    if (ai.isMaskedSecret(rawKey)) return bad(res, 400, 'API Key 不能是掩码串');
    if (!ai.isHeaderSafe(rawKey)) return bad(res, 400, 'API Key 含有非法字符（可能带入了全角符号）');
    setSetting('ai.api_key', rawKey);
  }
  if (body.base_url != null) setSetting('ai.base_url', String(body.base_url).trim());
  if (body.model != null) setSetting('ai.model', String(body.model).trim());
  if (body.enabled != null) setSetting('ai.enabled', body.enabled ? 'true' : 'false');
  if (body.vision != null) setSetting('ai.vision', body.vision ? 'true' : 'false');
  if (body.auto_save != null) setSetting('ai.auto_save', body.auto_save ? 'true' : 'false');
  if (body.timeout_ms != null) setSetting('ai.timeout_ms', String(Number(body.timeout_ms) || cfg.timeoutMs));
  auth.audit(req, 'api.settings.ai', { detail: Object.keys(body).filter((k) => k !== 'api_key').join(',') });
  const after = ai.getAiConfig();
  ok(res, { ready: ai.isAiReady(), usable: ai.isAiUsable(), model: after.model, base_url: after.baseUrl, api_key_set: !!after.apiKey });
});

router.post('/settings/ai/test', requireWrite, requireSiteAdmin, async (req, res) => {
  const r = await ai.testConnection();
  if (!r.ok) return bad(res, 400, r.error);
  ok(res, { message: '连接成功，模型响应正常', raw: r.raw });
});

/* 部分代垫：页面和 Agent 共用同一资金服务，不使用普通报销收入模拟回款。 */
const advances=require('../lib/advances');
router.get('/advances',(req,res)=>ok(res,{advances:advances.list(req.openAuth.ledgerId,{includeDeleted:req.query.include_deleted==='1'})}));
router.get('/advances/:id',(req,res)=>{
  try{ok(res,advances.detail(req.openAuth.ledgerId,Number(req.params.id)));}catch(e){bad(res,404,e.message);}
});
function advanceWrite(action,fn){return (req,res)=>{
  const {ledgerId,userId}=req.openAuth;
  try{const result=fn(ledgerId,userId,req);auth.audit(req,'api.advance.'+action,{ledgerId,entity:'advance',entityId:Number(result.advance_id||result.id),detail:'开放API·'+req.openAuth.tokenName});ok(res,result);}catch(e){bad(res,400,e.message);}
};}
router.post('/advances',requireWrite,advanceWrite('create',(lid,uid,req)=>advances.create(lid,uid,req.body)));
router.post('/advances/:id/collect',requireWrite,advanceWrite('collect',(lid,uid,req)=>advances.collect(lid,uid,Number(req.params.id),req.body)));
router.post('/advances/:id/amend',requireWrite,advanceWrite('amend',(lid,uid,req)=>advances.amend(lid,uid,Number(req.params.id),req.body)));
router.post('/advances/:id/details',requireWrite,advanceWrite('edit_details',(lid,uid,req)=>{
  const fields=req.body;
  if (!fields || !Object.keys(fields).length || Object.keys(fields).some(key=>!['person','merchant','note','category_id','owner_label','tags','no_rhythm','amount_cents','personal_cents','account_id','txn_date','txn_time','type','operation_key'].includes(key))) {
    throw Error('请提供支持编辑的代垫账单字段');
  }
  return advances.edit(lid,uid,Number(req.params.id),fields);
}));
for(const action of ['reverse','restore']){
  router.post('/advances/:id/'+action,requireWrite,advanceWrite(action,(lid,uid,req)=>advances[action](lid,Number(req.params.id))));
  router.post('/advance-collections/:id/'+action,requireWrite,advanceWrite('collection.'+action,(lid,uid,req)=>advances[action==='reverse'?'reverseCollection':'restoreCollection'](lid,Number(req.params.id))));
}

/* ---------------------------- 投资账户与持仓 ---------------------------- */
const investments = require('../lib/investments');
const marketQuotes = require('../lib/market-quotes');

router.get('/investments', (req, res) => {
  const accountId = req.query.account_id ? Number(req.query.account_id) : null;
  ok(res, investments.portfolio(req.openAuth.ledgerId, { accountId }));
});

router.get('/investments/lookup', async (req, res) => {
  try {
    const market = String(req.query.market || 'cn_fund').trim();
    const code = String(req.query.code || '').trim();
    if (!code) return bad(res, 400, '请提供证券或基金代码');
    const q = await marketQuotes.fetchQuote(market, code);
    if (!q) return bad(res, 404, '手工净值标的请直接填写当前价格');
    ok(res, { quote: q });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/investments/holdings', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  try {
    const r = investments.createHolding(ledgerId, userId, req.body || {});
    auth.audit(req, 'api.investment.holding.create', { ledgerId, entity: 'investment_holding', entityId: r.holding.id, detail: `${r.holding.code} ${r.holding.name}` });
    ok(res, r);
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/investments/holdings/:id', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  try {
    const holding = investments.updateHolding(ledgerId, Number(req.params.id), req.body || {});
    auth.audit(req, 'api.investment.holding.update', { ledgerId, entity: 'investment_holding', entityId: holding.id, detail: `${holding.code} ${holding.name}` });
    ok(res, { holding });
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/investments/holdings/:id/trade', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  try {
    const r = investments.tradeHolding(ledgerId, userId, Number(req.params.id), req.body || {});
    auth.audit(req, 'api.investment.holding.trade', { ledgerId, entity: 'investment_holding', entityId: r.holding.id, detail: `${req.body?.side === 'sell' ? '卖出' : '买入'} ${r.holding.code}` });
    ok(res, r);
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/investments/holdings/:id/quote', requireWrite, (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  try {
    const b = req.body || {};
    const r = investments.applyQuote(ledgerId, userId, Number(req.params.id), {
      quote_date: b.quote_date || b.date || todayStr(),
      price: Number(b.price),
      valuation_mode: b.valuation_mode,
      change_pct: b.change_pct != null ? Number(b.change_pct) : null,
    }, { source: 'manual' });
    auth.audit(req, 'api.investment.holding.quote', { ledgerId, entity: 'investment_holding', entityId: Number(req.params.id), detail: `${r.quote_date} 净值 ${r.price}` });
    ok(res, r);
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/investments/sync', requireWrite, async (req, res) => {
  const { ledgerId, userId } = req.openAuth;
  try {
    const b = req.body || {};
    const r = await investments.syncLedger(ledgerId, userId, {
      accountId: b.account_id ? Number(b.account_id) : null,
      holdingId: b.holding_id ? Number(b.holding_id) : null,
    });
    auth.audit(req, 'api.investment.sync', { ledgerId, detail: `同步 ${r.updated}/${r.total}（失败 ${r.failed}）` });
    ok(res, r);
  } catch (e) {
    bad(res, 400, e.message);
  }
});

router.post('/investments/holdings/:id/delete', requireWrite, (req, res) => {
  const { ledgerId } = req.openAuth;
  try {
    const r = investments.deleteHolding(ledgerId, Number(req.params.id));
    auth.audit(req, 'api.investment.holding.delete', { ledgerId, entity: 'investment_holding', entityId: Number(req.params.id), detail: r.name });
    ok(res, r);
  } catch (e) {
    bad(res, 400, e.message);
  }
});

/* ------------------------------- API 兜底 -------------------------------- */

/** 路由内未捕获异常统一 JSON 500（不带会话上下文，落到网页错误页会渲染失败） */
router.use((err, req, res, _next) => {
  console.error('[openapi]', err);
  res.status(err.status || err.statusCode || 500).json({ ok: false, error: err.message || '服务器内部错误' });
});

router.use((req, res) => {
  res.status(404).json({ ok: false, error: `接口不存在：${req.method} ${req.path}` });
});

module.exports = router;
