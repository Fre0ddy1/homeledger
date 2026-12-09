'use strict';
/**
 * 移动端原生客户端 Open API 专项验证：
 * - POST /api/open/auth/login（账号密码签发多账本设备令牌 hlm_）
 * - GET /api/open/ledgers 与 X-Ledger-Id 多账本安全切换（非成员账本严格 403）
 * - 传统单账本 API Key 严格忽略 X-Ledger-Id（不破坏原有单账本隔离）
 * - POST /api/open/transactions 支持 client_dedup_key 离线重试幂等防重
 * - GET /api/open/calendar、/api/open/annual、/api/open/meta/icons
 * - POST /api/open/auth/logout 吊销当前设备令牌（吊销后立即 401）
 */
const http = require('node:http');
const crypto = require('node:crypto');

const BASE = 'http://127.0.0.1:8099';
let pass = 0;
let fail = 0;

function check(cond, label) {
  if (cond) { pass++; console.log(`PASS ${label}`); }
  else { fail++; console.error(`FAIL ${label}`); }
}

function req(method, urlPath, { body, headers = {}, token } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const hdrs = { ...headers };
    if (token) hdrs.Authorization = `Bearer ${token}`;
    if (payload !== null && !hdrs['Content-Type']) {
      hdrs['Content-Type'] = 'application/json';
      hdrs['Content-Length'] = Buffer.byteLength(payload);
    }
    const u = new URL(urlPath, BASE);
    const r = http.request(u, { method, headers: hdrs }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text: data, json });
      });
    });
    r.on('error', reject);
    if (payload !== null) r.write(payload);
    r.end();
  });
}

(async () => {
  // 1. 初始化首用户 + 账本（兼容已有用户场景）
  const setupPage = await req('GET', '/setup');
  const csrfMatch = setupPage.text.match(/name="_csrf"\s+value="([^"]+)"/);
  if (setupPage.status === 200 && csrfMatch) {
    const cookie = (setupPage.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');
    const form = new URLSearchParams({
      _csrf: csrfMatch[1], username: 'admin', password: 'admin888', password2: 'admin888',
      display_name: '测试管理员', ledger_name: '家庭主账本',
    }).toString();
    await req('POST', '/setup', {
      body: form,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    });
  }

  // 直接在隔离测试库里补建第二账本 + 隔离第三账本 + 传统单账本 API Key
  const db = require('../src/db');
  db.init();
  const auth = require('../src/lib/auth');
  const admin = db.get("SELECT * FROM users WHERE username = 'admin'");
  check(!!admin, '初始化管理员账号存在');
  const ledger2 = Number(db.createDefaultLedger(admin.id, '旅行副账本'));
  const otherUid = Number(db.run(
    'INSERT INTO users (username, password_hash, display_name, is_admin, created_at) VALUES (?,?,?,?,?)',
    'other_member', auth.hashPassword('Other123456!'), '外人', 0, db.nowStr()
  ).lastInsertRowid);
  const foreignLedger = Number(db.createDefaultLedger(otherUid, '他人私密账本'));
  const firstLedger = Number(db.get('SELECT ledger_id FROM ledger_members WHERE user_id = ? ORDER BY ledger_id LIMIT 1', admin.id).ledger_id);

  // 2. 错误密码拒绝登录
  const badLogin = await req('POST', '/api/open/auth/login', { body: { username: 'admin', password: 'wrong' } });
  check(badLogin.status === 401 && badLogin.json?.ok === false, '错误密码返回 401');

  // 3. 正确账号密码签发 hlm_ 多账本设备令牌
  const login = await req('POST', '/api/open/auth/login', {
    body: { username: 'admin', password: 'admin888', device_name: 'Pixel 9 Pro', device_info: 'Android 15' },
  });
  check(login.status === 200 && login.json?.ok === true, '移动端登录成功 200');
  const mobileToken = login.json?.token || '';
  check(mobileToken.startsWith('hlm_') && login.json?.token_scope === 'mobile', '签发 hlm_ 移动端设备令牌');
  check(Array.isArray(login.json?.ledgers) && login.json.ledgers.length >= 2, '登录响应包含名下多账本列表');

  // 4. GET /api/open/ledgers 与 X-Ledger-Id 切换
  const ledgersRes = await req('GET', '/api/open/ledgers', { token: mobileToken });
  check(ledgersRes.status === 200 && ledgersRes.json?.ledgers?.length >= 2, 'GET /api/open/ledgers 返回全部所属账本');

  const pingL2 = await req('GET', '/api/open/ping', { token: mobileToken, headers: { 'X-Ledger-Id': String(ledger2) } });
  check(pingL2.status === 200 && Number(pingL2.json?.ledger_id) === ledger2, '设备令牌可通过 X-Ledger-Id 切换到副账本');

  const pingForeign = await req('GET', '/api/open/ping', { token: mobileToken, headers: { 'X-Ledger-Id': String(foreignLedger) } });
  check(pingForeign.status === 403, '设备令牌尝试切换至非成员账本严格返回 403');

  // 5. 传统单账本 API Key 严格忽略 X-Ledger-Id（不破坏原有安全隔离）
  const legacyPlain = 'hl_legacy_' + crypto.randomBytes(16).toString('hex');
  db.run(
    `INSERT INTO api_tokens (user_id, ledger_id, name, token_hash, token_tail, token_scope, created_at)
     VALUES (?,?,?,?,?,'ledger',?)`,
    admin.id, firstLedger, '传统单账本Key',
    crypto.createHash('sha256').update(legacyPlain).digest('hex'),
    legacyPlain.slice(-6), db.nowStr()
  );
  const legacyPing = await req('GET', '/api/open/ping', { token: legacyPlain, headers: { 'X-Ledger-Id': String(ledger2) } });
  check(legacyPing.status === 200 && Number(legacyPing.json?.ledger_id) === firstLedger, '传统单账本 Key 忽略 X-Ledger-Id 仍锁定原账本');
  const legacyLogout = await req('POST', '/api/open/auth/logout', { token: legacyPlain });
  check(legacyLogout.status === 403, '传统单账本 Key 不可通过移动端 logout 自注销');

  // 6. client_dedup_key 离线重试幂等防重
  const accRes = await req('GET', '/api/open/accounts', { token: mobileToken });
  const firstAccId = accRes.json?.accounts?.[0]?.id;
  check(!!firstAccId, '获取主账本账户列表成功');
  const dedupKey = 'android-noti-20261209-wx-3550-001';
  const tx1 = await req('POST', '/api/open/transactions', {
    token: mobileToken,
    body: {
      type: 'expense', amount: '35.50', account_id: firstAccId,
      merchant: '麦当劳', note: '微信支付自动记账', source: 'android_auto',
      client_dedup_key: dedupKey,
    },
  });
  check(tx1.status === 200 && tx1.json?.ok === true && tx1.json?.deduplicated === false, '首次带 client_dedup_key 记账成功');
  const tx2 = await req('POST', '/api/open/transactions', {
    token: mobileToken,
    body: {
      type: 'expense', amount: '35.50', account_id: firstAccId,
      merchant: '麦当劳', note: '微信支付自动记账', source: 'android_auto',
      client_dedup_key: dedupKey,
    },
  });
  check(tx2.status === 200 && tx2.json?.ok === true && tx2.json?.deduplicated === true && tx2.json?.id === tx1.json?.id,
    '重复提交同一 client_dedup_key 严格幂等返回原交易 ID 且不重复入账');

  // 7. GET /api/open/calendar、/annual、/meta/icons
  const calRes = await req('GET', '/api/open/calendar', { token: mobileToken });
  check(calRes.status === 200 && calRes.json?.ok === true && Array.isArray(calRes.json?.days) && Array.isArray(calRes.json?.selected_rows),
    'GET /api/open/calendar 返回月度汇总、每日明细与选中日流水');
  const annRes = await req('GET', '/api/open/annual', { token: mobileToken });
  check(annRes.status === 200 && annRes.json?.ok === true && annRes.json?.stats, 'GET /api/open/annual 返回年度账单汇总');
  const icoRes = await req('GET', '/api/open/meta/icons', { token: mobileToken });
  check(icoRes.status === 200 && icoRes.json?.bank_logos?.length === 42 && icoRes.json?.category_svg_icons?.length >= 48,
    'GET /api/open/meta/icons 返回 42 个银行 Logo 与 48+ 分类 SVG 图标元数据');

  // 8. POST /api/open/auth/logout 吊销令牌后立即失效
  const logoutRes = await req('POST', '/api/open/auth/logout', { token: mobileToken });
  check(logoutRes.status === 200 && logoutRes.json?.revoked === true, '移动端注销吊销设备令牌成功');
  const afterLogout = await req('GET', '/api/open/ping', { token: mobileToken });
  check(afterLogout.status === 401, '吊销后的设备令牌立即返回 401');

  console.log(`\n=== 移动端 Open API 专项验收：${pass} 通过 / ${fail} 失败 ===`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
