'use strict';
/** 记账服务层：交易查询、写入、统计聚合 */
const { all, get, run, tx, nowStr, todayStr, TXN_TYPE_MAP, ACCOUNT_TYPE_MAP, recalcBalances } = require('../db');
const { monthOf, pad, lastMonths } = require('./util');
const attach = require('./attachments');
const time = require('./transaction-time');
const { transactionValuation } = require('./fx');

/** 计入「收入」统计的类型 */
const INCOME_TYPES = ['income', 'interest', 'refund', 'reimburse'];
/** 计入「支出」统计的类型（转账、借贷、投资不计入，避免虚增） */
const EXPENSE_TYPES = ['expense', 'fee'];
const PRINCIPAL_TYPES = ['transfer','lend','borrow','repay_receive','repay_pay','adjust','invest_buy','invest_sell','invest_pnl'];

const TXN_SELECT = `
SELECT t.*,
  c.name AS category_name, c.icon AS category_icon, c.color AS category_color,
  pc.name AS category_parent,
  a.name AS account_name, a.icon AS account_icon, a.type AS account_type, a.logo_key AS account_logo_key, a.institution AS account_institution,
  ta.name AS to_account_name, ta.icon AS to_account_icon, ta.type AS to_account_type, ta.logo_key AS to_account_logo_key,
  u.display_name AS member_name, u.avatar_color AS member_color,
  adv.id AS advance_id, ax.role AS advance_role, adv.deleted_at AS advance_deleted_at,
  adv.amount_cents AS payment_total_cents, adv.personal_cents AS personal_cents,
  adv.advance_cents AS advance_cents, adv.person AS advance_person,
  CASE WHEN adv.id IS NULL THEN 0 ELSE COALESCE((SELECT SUM(progress.principal_cents) FROM advance_collections progress
    WHERE progress.ledger_id=t.ledger_id AND progress.advance_id=adv.id AND progress.deleted_at IS NULL),0) END AS advance_received_cents,
  adv.primary_transaction_id AS advance_primary_transaction_id,
  ac.id AS collection_id, ac.advance_id AS collection_advance_id, ac.amount_cents AS collection_total_cents,
  ac.principal_cents AS collection_principal_cents, ac.excess_cents AS collection_excess_cents,
  CASE WHEN ac.transaction_id=t.id THEN 'principal' ELSE 'excess' END AS collection_role, ca.person AS collection_person,
  (SELECT COALESCE(SUM(rf.amount_cents), 0) FROM transactions rf WHERE rf.ledger_id = t.ledger_id AND rf.refund_of_id = t.id AND rf.deleted_at IS NULL) AS refunded_cents,
  (SELECT COUNT(*) FROM transactions rf WHERE rf.ledger_id = t.ledger_id AND rf.refund_of_id = t.id AND rf.deleted_at IS NULL) AS refund_count,
  (SELECT GROUP_CONCAT(tg.name, ' ') FROM transaction_tags tt JOIN tags tg ON tg.id = tt.tag_id WHERE tt.transaction_id = t.id) AS tag_names
FROM transactions t
LEFT JOIN categories c ON c.id = t.category_id
LEFT JOIN categories pc ON pc.id = c.parent_id
LEFT JOIN accounts a ON a.id = t.account_id
LEFT JOIN accounts ta ON ta.id = t.to_account_id
LEFT JOIN users u ON u.id = t.user_id
LEFT JOIN advance_txns ax ON ax.transaction_id=t.id AND ax.advance_id=(SELECT MAX(l.advance_id) FROM advance_txns l WHERE l.transaction_id=t.id)
LEFT JOIN advances adv ON adv.id=ax.advance_id AND adv.ledger_id=t.ledger_id
LEFT JOIN advance_collections ac ON ac.ledger_id=t.ledger_id AND (ac.transaction_id=t.id OR ac.excess_transaction_id=t.id)
LEFT JOIN advances ca ON ca.id=ac.advance_id AND ca.ledger_id=t.ledger_id
`;

function decorate(t) {
  if (!t) return t;
  t.account_type_label = t.account_id ? (ACCOUNT_TYPE_MAP[t.account_type]?.label || '其他') : null;
  t.to_account_type_label = t.to_account_id ? (ACCOUNT_TYPE_MAP[t.to_account_type]?.label || '其他') : null;
  t.txn_time_label = time.formatTime(t.txn_time);
  if(t.advance_id&&t.advance_role!=='original'&&!t.advance_deleted_at)t.advance={id:t.advance_id,role:t.advance_role,total_cents:t.payment_total_cents,personal_cents:t.personal_cents,advance_cents:t.advance_cents,person:t.advance_person,primary_transaction_id:t.advance_primary_transaction_id,received_cents:t.advance_received_cents,remaining_cents:t.advance_cents-t.advance_received_cents};
  if(t.collection_advance_id)t.advance_collection={id:t.collection_id,advance_id:t.collection_advance_id,role:t.collection_role,total_cents:t.collection_total_cents,principal_cents:t.collection_principal_cents,excess_cents:t.collection_excess_cents,person:t.collection_person};
  t.type_label = TXN_TYPE_MAP[t.type]?.label || t.type;
  t.type_icon = TXN_TYPE_MAP[t.type]?.icon || '•';
  t.type_color = TXN_TYPE_MAP[t.type]?.color || '#8c8c8c';
  t.flow = TXN_TYPE_MAP[t.type]?.flow || 'out';
  t.category_path = PRINCIPAL_TYPES.includes(t.type) ? t.type_label : (t.category_parent ? `${t.category_parent}/${t.category_name}` : (t.category_name || '未分类'));
  t.has_category = !PRINCIPAL_TYPES.includes(t.type);
  // is_income/is_expense = 余额方向（供 UI 符号/配色用，含借入/收还款等入出账类型），
  // 统计口径仍以 INCOME_TYPES/EXPENSE_TYPES 为准（borrow 等不计收支）
  t.is_income = INCOME_TYPES.includes(t.type) || ['repay_receive', 'borrow'].includes(t.type);
  t.is_expense = EXPENSE_TYPES.includes(t.type) || ['lend', 'repay_pay'].includes(t.type);
  t.refunded_cents = Number(t.refunded_cents || 0);
  t.refund_count = Number(t.refund_count || 0);
  return t;
}

/* -------------------------------- 查询构建 -------------------------------- */

function listingAmount(f) {
  if (f.includeComponents || f.accountId) return 't.amount_base_cents';
  const groupedCollection = !f.kind && !f.type && !f.types?.length && !f.categoryId && !f.source;
  const collection = groupedCollection
    ? `(SELECT ac.amount_cents FROM advance_collections ac WHERE ac.ledger_id=t.ledger_id AND (ac.transaction_id=t.id${f.includeCollectionIncome ? ' OR ac.excess_transaction_id=t.id' : ''}) AND ac.deleted_at IS NULL)`
    : 'NULL';
  return `COALESCE((SELECT ad.amount_cents FROM advances ad WHERE ad.ledger_id=t.ledger_id AND ad.primary_transaction_id=t.id AND ad.deleted_at IS NULL LIMIT 1),${collection},t.amount_base_cents)`;
}

function buildWhere(ledgerId, f = {}) {
  const where = ['t.ledger_id = ?', 't.deleted_at IS NULL'];
  const params = [ledgerId];
  // One purchase in the ordinary ledger; cashflow and accounting retain every posting.
  if(!f.includeComponents&&!f.accountId)where.push("NOT EXISTS (SELECT 1 FROM advance_txns ax JOIN advances ad ON ad.id=ax.advance_id WHERE ax.transaction_id=t.id AND ax.role<>'original' AND t.id<>ad.primary_transaction_id)");

  if (!f.includeComponents && !f.accountId && !f.includeCollectionIncome && !f.kind && !f.type && !f.types?.length && !f.categoryId && !f.source)
    where.push("NOT EXISTS (SELECT 1 FROM advance_collections ac WHERE ac.ledger_id=t.ledger_id AND ac.excess_transaction_id=t.id)");

  if (f.types && f.types.length) {
    where.push(`t.type IN (${f.types.map(() => '?').join(',')})`);
    params.push(...f.types);
  } else if (f.type) {
    where.push('t.type = ?');
    params.push(f.type);
  } else if (f.kind === 'expense') {
    where.push(`t.type IN (${EXPENSE_TYPES.map(() => '?').join(',')})`);
    params.push(...EXPENSE_TYPES);
  } else if (f.kind === 'income') {
    where.push(`t.type IN (${INCOME_TYPES.map(() => '?').join(',')})`);
    params.push(...INCOME_TYPES);
  }

  if (f.categoryId) {
    where.push('(t.category_id = ? OR t.category_id IN (SELECT id FROM categories WHERE parent_id = ?))');
    const cid = require('./categories').resolveId(ledgerId, f.categoryId);
    params.push(cid, cid);
  }
  if (f.accountId) {
    where.push('(t.account_id = ? OR t.to_account_id = ?)');
    params.push(f.accountId, f.accountId);
  }
  if (f.memberId) { where.push('t.user_id = ?'); params.push(f.memberId); }
  if (f.owner) { where.push('t.owner_label = ?'); params.push(String(f.owner).replace(/[\s\u3000]+/g, '')); }
  if (f.source) { where.push('t.source = ?'); params.push(f.source); }
  if (f.hasRefund) where.push('EXISTS (SELECT 1 FROM transactions rf WHERE rf.ledger_id = t.ledger_id AND rf.refund_of_id = t.id AND rf.deleted_at IS NULL)');
  if (f.advanceRelated) where.push(`(EXISTS (SELECT 1 FROM advance_txns related
    JOIN advances parent ON parent.id=related.advance_id AND parent.ledger_id=t.ledger_id
    WHERE related.transaction_id=t.id AND related.role<>'original' AND parent.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM advance_collections collection JOIN advances parent ON parent.id=collection.advance_id AND parent.ledger_id=t.ledger_id
    WHERE collection.ledger_id=t.ledger_id AND (collection.transaction_id=t.id OR collection.excess_transaction_id=t.id) AND collection.deleted_at IS NULL AND parent.deleted_at IS NULL))`);
  if (f.tagId) {
    where.push('EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = t.id AND tt.tag_id = ?)');
    params.push(f.tagId);
  }
  if (f.month) {
    where.push("strftime('%Y-%m', t.txn_date) = ?");
    params.push(f.month);
  }
  if (f.from) { where.push('t.txn_date >= ?'); params.push(f.from); }
  if (f.to) { where.push('t.txn_date <= ?'); params.push(f.to); }
  if (f.minCents) { where.push(listingAmount(f)+' >= ?'); params.push(f.minCents); }
  if (f.maxCents) { where.push(listingAmount(f)+' <= ?'); params.push(f.maxCents); }
  if (f.keyword) {
    const grouped = !f.includeComponents && !f.accountId && !f.kind && !f.type && !f.types?.length && !f.categoryId && !f.source;
    const related = grouped ? ` OR EXISTS (SELECT 1 FROM advance_collections ac JOIN transactions other ON other.id IN (ac.transaction_id,ac.excess_transaction_id) LEFT JOIN categories oc ON oc.id=other.category_id LEFT JOIN categories opc ON opc.id=oc.parent_id WHERE ac.ledger_id=t.ledger_id AND (ac.transaction_id=t.id OR ac.excess_transaction_id=t.id) AND (other.note LIKE ? OR other.merchant LIKE ? OR oc.name LIKE ? OR opc.name LIKE ?))` : '';
    where.push('(t.note LIKE ? OR t.merchant LIKE ? OR c.name LIKE ? OR pc.name LIKE ? OR a.name LIKE ? OR EXISTS (SELECT 1 FROM advance_collections ac JOIN advances ad ON ad.id=ac.advance_id WHERE ac.ledger_id=t.ledger_id AND (ac.transaction_id=t.id OR ac.excess_transaction_id=t.id) AND ad.person LIKE ?) OR CAST('+listingAmount(f)+' AS TEXT) LIKE ?'+related+')');
    const kw = `%${f.keyword}%`;
    params.push(kw, kw, kw, kw, kw, kw, kw, ...(grouped ? [kw,kw,kw,kw] : []));
  }
  if (f.reimbursable === 'yes') where.push('t.is_reimbursable = 1 AND t.reimbursed_at IS NULL');
  if (f.reimbursable === 'done') where.push('t.is_reimbursable = 1 AND t.reimbursed_at IS NOT NULL');
  return { sql: where.join(' AND '), params };
}

function listTransactions(ledgerId, f = {}) {
  const { sql, params } = buildWhere(ledgerId, f);
  const pageSize = Math.min(Math.max(Number(f.pageSize) || 30, 1), 200);
  const page = Math.max(Number(f.page) || 1, 1);
  const total = Number(get(`SELECT COUNT(*) AS c FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN accounts a ON a.id = t.account_id LEFT JOIN categories pc ON pc.id = c.parent_id WHERE ${sql}`, ...params)?.c || 0);

  const sortMap = {
    date_desc: "t.txn_date DESC, COALESCE(t.txn_time, substr(t.created_at,12,8)) DESC, t.created_at DESC, t.id DESC",
    date_asc: "t.txn_date ASC, COALESCE(t.txn_time, substr(t.created_at,12,8)) ASC, t.created_at ASC, t.id ASC",
    created_desc: 't.created_at DESC, t.id DESC',
    created_asc: 't.created_at ASC, t.id ASC',
    amount_desc: listingAmount(f)+' DESC, t.id DESC',
    amount_asc: listingAmount(f)+' ASC, t.id ASC',
  };
  const order = sortMap[f.sort] || sortMap.date_desc;
  const rows = all(
    `${TXN_SELECT} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params, pageSize, (page - 1) * pageSize
  ).map(t=>{decorate(t);if(f.includeComponents||f.accountId||(t.advance_collection&&(f.kind||f.type||f.types?.length||f.categoryId||f.source)))t.component_view=true;return t;});

  const sumWhere = buildWhere(ledgerId, {...f, includeCollectionIncome:true});
  const sum = get(
    `SELECT
       COALESCE(SUM(CASE WHEN t.type IN (${INCOME_TYPES.map(() => '?').join(',')}) THEN t.amount_base_cents ELSE 0 END),0) AS income,
       COALESCE(SUM(CASE WHEN t.type IN (${EXPENSE_TYPES.map(() => '?').join(',')}) THEN t.amount_base_cents ELSE 0 END),0) AS expense
     FROM transactions t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN accounts a ON a.id = t.account_id LEFT JOIN categories pc ON pc.id = c.parent_id WHERE ${sumWhere.sql}`,
    ...INCOME_TYPES, ...EXPENSE_TYPES, ...sumWhere.params
  );
  return {
    rows, total, page, pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    sum: { income: Number(sum?.income || 0), expense: Number(sum?.expense || 0) },
  };
}

function groupByDate(rows, sort = 'date_desc') {
  const groups = [];
  const byCreated = sort === 'created_desc' || sort === 'created_asc';
  let cur = null;
  for (const r of rows) {
    const date = byCreated ? String(r.created_at).slice(0, 10) : r.txn_date;
    if (!cur || cur.date !== date) {
      cur = { date, basis: byCreated ? 'created' : 'transaction', items: [], income: 0, expense: 0 };
      groups.push(cur);
    }
    cur.items.push(r);
    if (INCOME_TYPES.includes(r.type)) cur.income += Number(r.amount_base_cents);
    if (!r.component_view && r.advance_collection?.role === 'principal') cur.income += Number(r.advance_collection.excess_cents || 0);
    if (EXPENSE_TYPES.includes(r.type)) cur.expense += Number(r.amount_base_cents);
  }
  // 给每笔带上「关联了几张账单截图」，列表页据此显示 📎 标记（一次查询，避免 N+1）
  attach.attachCounts(rows);
  return groups;
}

function getTransaction(id, ledgerId) {
  const t = get(`${TXN_SELECT} WHERE t.id = ? AND t.ledger_id = ? AND t.deleted_at IS NULL`, id, ledgerId);
  if (!t) return t;
  t.finance_payments = all('SELECT p.id,p.target_kind,p.target_id,p.deleted_at,p.replaced_by,l.role FROM finance_payment_txns l JOIN finance_payments p ON p.id=l.payment_id WHERE p.ledger_id=? AND l.transaction_id=? ORDER BY p.id DESC', ledgerId, t.id);
  t.credit_statements = require('./finance/cards').statementForTransaction(ledgerId, t.id);
  t.credit_plan = get('SELECT * FROM credit_plans WHERE ledger_id=? AND transaction_id=? AND deleted_at IS NULL', ledgerId, t.id) || null;
  decorate(t);
  t.refunds = all(
    `SELECT r.id, r.amount_cents, r.amount_base_cents, r.currency, r.txn_date, r.txn_time, r.account_id, a.name AS account_name, r.note
     FROM transactions r LEFT JOIN accounts a ON a.id = r.account_id
     WHERE r.ledger_id = ? AND r.refund_of_id = ? AND r.deleted_at IS NULL ORDER BY r.id`,
    ledgerId, t.id
  );
  t.refund_of = t.refund_of_id
    ? get('SELECT id, type, amount_cents, currency, txn_date, merchant, note, deleted_at FROM transactions WHERE ledger_id = ? AND id = ?', ledgerId, t.refund_of_id) || null
    : null;
  const hasProtectedLink = Boolean(t.advance || t.advance_collection || t.finance_payments.some((p) => !p.deleted_at));
  const refundable = Math.max(0, Number(t.amount_cents || 0) - t.refunded_cents);
  t.refundable_cents = EXPENSE_TYPES.includes(t.type) && t.status !== 'pending' && !hasProtectedLink ? refundable : 0;
  t.can_refund = t.refundable_cents > 0;
  return t;
}

/* -------------------------------- 写入逻辑 -------------------------------- */

function pickAccount(ledgerId, id) {
  if (!id) return null;
  const a = get('SELECT id FROM accounts WHERE id = ? AND ledger_id = ?', Number(id), ledgerId);
  return a ? Number(a.id) : null;
}
function pickCategory(ledgerId, id) {
  if (!id) return null;
  const c = require('./categories').find(ledgerId, id, true);
  return c ? Number(c.id) : null;
}

/**
 * 写入一笔交易
 * @param {object} d 表单数据
 */
function createTransaction(ledgerId,userId,d,options={}){return tx(()=>createTransactionUnchecked(ledgerId,userId,d,options));}
function createTransactionUnchecked(ledgerId, userId, d, options) {
  const dedupKey = d.client_dedup_key ? String(d.client_dedup_key).trim().slice(0, 120) : null;
  if (dedupKey) {
    const existingDedup = get(
      'SELECT id FROM transactions WHERE ledger_id = ? AND client_dedup_key = ? AND deleted_at IS NULL',
      ledgerId, dedupKey
    );
    if (existingDedup) {
      const existingId = Number(existingDedup.id);
      return options.returnMeta ? { id: existingId, deduplicated: true } : existingId;
    }
  }
  const type = TXN_TYPE_MAP[d.type] ? d.type : 'expense';
  // 余额调整（adjust）与投资盈亏（invest_pnl）的金额为带符号差额（亏损/调减为负），其余类型取绝对值
  const isAdjust = type === 'adjust';
  const isSigned = isAdjust || type === 'invest_pnl';
  const rawAmount = Math.round(Number(d.amount_cents) || 0);
  const amount = isSigned ? rawAmount : Math.abs(rawAmount);
  if (!amount) throw new Error('金额必须大于 0');
  const currency = String(d.currency || 'CNY').toUpperCase();
  const accountId = pickAccount(ledgerId, d.account_id);
  const toAccountId = ['transfer','invest_buy','invest_sell'].includes(type)?pickAccount(ledgerId,d.to_account_id):null;
  if (['expense', 'income', 'lend', 'borrow', 'repay_pay', 'repay_receive', 'fee', 'interest'].includes(type) && !accountId) {
    throw new Error('请选择账户');
  }
  if (isSigned && !accountId) throw new Error(isAdjust ? '余额调整需要指定账户' : '投资盈亏需要指定投资账户');
  if(isAdjust&&require('./finance/account-guard').bound(ledgerId,accountId))throw Error('金融账户余额由本金与实际流水维护，请在贷款与信用卡核对，不能直接调整余额');
  if (type === 'transfer' && (!accountId || !toAccountId)) throw new Error('转账需要选择转出与转入账户');
  if (type === 'transfer' && accountId === toAccountId) throw new Error('转出与转入账户不能相同');
  // 投资买卖同样是双边交易：缺转入/转出账户会导致资金凭空蒸发或净效果为 0
  if ((type === 'invest_buy' || type === 'invest_sell') && (!accountId || !toAccountId)) throw new Error('投资买入/卖出需要选择付款与入账账户');
  if ((type === 'invest_buy' || type === 'invest_sell') && accountId === toAccountId) throw new Error('投资交易的双方账户不能相同');

  require('./account-policy').validate(ledgerId,type,accountId,toAccountId,options.channel);
  const valuation = transactionValuation(ledgerId, currency, amount, d, accountId, toAccountId);
  const txnDate = time.normalizeDate(d.txn_date, todayStr());
  const txnTime = time.normalizeTime(d.txn_time);
  const info = run(
    `INSERT INTO transactions
     (ledger_id, type, amount_cents, currency, rate, amount_base_cents, account_id, to_account_id, category_id,
      user_id, txn_date, txn_time, note, merchant, status, is_reimbursable, group_id, source, ai_json, owner_label, no_rhythm, created_at, updated_at,
      rate_source, rate_date, account_amount_cents, to_account_amount_cents, refund_of_id, client_dedup_key)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ledgerId, type, amount, currency, valuation.rate, valuation.amountBase, accountId, toAccountId,
    PRINCIPAL_TYPES.includes(type)?null:(d.category_snapshot?require('./categories').find(ledgerId,d.category_id)?.id||null:pickCategory(ledgerId, d.category_id)), userId, txnDate, txnTime,
    d.note ? String(d.note).slice(0, 300) : null,
    d.merchant ? String(d.merchant).slice(0, 60) : null,
    d.status === 'pending' ? 'pending' : 'cleared',
    d.is_reimbursable ? 1 : 0,
    d.group_id || null,
    d.source || 'manual',
    d.ai_json || null,
    cleanOwner(d.owner_label),
    d.no_rhythm ? 1 : 0,
    nowStr(), nowStr(), valuation.source, valuation.date, valuation.accountAmount, valuation.toAccountAmount,
    d.refund_of_id ? Number(d.refund_of_id) : null,
    dedupKey
  );
  const id = info.lastInsertRowid;
  require('./borrowing').record(ledgerId,id,d.debt_id,true);
  applyTags(id, ledgerId, d.tags);
  if (d.splits && d.splits.length) saveSplits(ledgerId, id, d.group_id, d.splits);
  recalcBalances(ledgerId);
  syncDebts(ledgerId);
  // A trusted finance operation may write several postings atomically and
  // validate the complete card charge once, after the final posting exists.
  if(!(options.channel==='finance'&&options.deferCardRefresh===true))require('./finance/cards').afterTransactions(ledgerId,[id]);
  return options.returnMeta ? { id, deduplicated: false } : id;
}

function updateTransaction(id,ledgerId,userId,d){return tx(()=>updateTransactionUnchecked(id,ledgerId,userId,d));}
function updateTransactionUnchecked(id, ledgerId, userId, d) {
  const old = get('SELECT * FROM transactions WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL', id, ledgerId);
  if (!old) throw new Error('记录不存在');
  require('./finance/payments').guardTransaction(ledgerId,id);
  require('./finance/cards').guardTransaction(ledgerId,id,d);
  const existingCategory = require('./categories').find(ledgerId, d.category_id);
  const categoryId = existingCategory && Number(existingCategory.id) === Number(old.category_id)
    ? Number(existingCategory.id) : pickCategory(ledgerId, d.category_id);
  const type = TXN_TYPE_MAP[d.type] ? d.type : old.type;
  const rawAmount = Math.round(Number(d.amount_cents) || 0);
  const amount = (type === 'adjust' || type === 'invest_pnl') ? rawAmount : Math.abs(rawAmount);
  if (!amount) throw new Error('金额必须大于 0');
  const currency = String(d.currency || old.currency).toUpperCase();
  const accountId = pickAccount(ledgerId, d.account_id);
  const toAccountId = ['transfer','invest_buy','invest_sell'].includes(type)?pickAccount(ledgerId,d.to_account_id):null;
  // 与 createTransaction 同规则：编辑把必填账户清空会让该笔在重算中凭空消失
  if (['expense', 'income', 'lend', 'borrow', 'repay_pay', 'repay_receive', 'fee', 'interest'].includes(type) && !accountId) {
    throw new Error('请选择账户');
  }
  if ((type === 'adjust' || type === 'invest_pnl') && !accountId) throw new Error(type === 'adjust' ? '余额调整需要指定账户' : '投资盈亏需要指定投资账户');
  if(type==='adjust'&&require('./finance/account-guard').bound(ledgerId,accountId))throw Error('金融账户不能通过调整流水改写余额，请在对应台账核对');
  if (type === 'transfer' && (!accountId || !toAccountId)) throw new Error('转账需要选择转出与转入账户');
  if (type === 'transfer' && accountId === toAccountId) throw new Error('转出与转入账户不能相同');
  // 与 createTransaction 同规则：编辑改型成投资买卖时缺双账户/同账户会让资金凭空蒸发或净效果为 0
  if ((type === 'invest_buy' || type === 'invest_sell') && (!accountId || !toAccountId)) throw new Error('投资买入/卖出需要选择付款与入账账户');
  if ((type === 'invest_buy' || type === 'invest_sell') && accountId === toAccountId) throw new Error('投资交易的双方账户不能相同');
  require('./account-policy').validate(ledgerId,type,accountId,toAccountId);
  const valuation = transactionValuation(ledgerId, currency, amount, d, accountId, toAccountId, old);
  if (valuation.amountBase !== old.amount_base_cents)
    require('./finance/cards').guardTransaction(ledgerId, id, { amount_base_cents: valuation.amountBase });
  run(
    `UPDATE transactions SET type=?, amount_cents=?, currency=?, rate=?, amount_base_cents=?, account_id=?,
       to_account_id=?, category_id=?, txn_date=?, txn_time=?, note=?, merchant=?, status=?, is_reimbursable=?,
       owner_label=?, no_rhythm=?, updated_at=?, rate_source=?, rate_date=?, account_amount_cents=?, to_account_amount_cents=? WHERE id=?`,
    type, amount, currency, valuation.rate, valuation.amountBase,
    accountId, toAccountId,
    PRINCIPAL_TYPES.includes(type)?null:categoryId,
    time.normalizeDate(d.txn_date, old.txn_date),
    time.normalizeTime(d.txn_time, old.txn_time),
    d.note ? String(d.note).slice(0, 300) : null,
    d.merchant ? String(d.merchant).slice(0, 60) : null,
    d.status === 'pending' ? 'pending' : 'cleared',
    d.is_reimbursable ? 1 : 0,
    cleanOwner(d.owner_label),
    // 未提供时保全原值（openapi 局部更新路径不传该字段，不能把已标记的大额冲掉）
    d.no_rhythm === undefined ? (Number(old.no_rhythm) === 1 ? 1 : 0) : (d.no_rhythm ? 1 : 0),
    nowStr(), valuation.source, valuation.date, valuation.accountAmount, valuation.toAccountAmount, id
  );
  require('./borrowing').record(ledgerId,id,d.debt_id);
  applyTags(id, ledgerId, d.tags, true);
  if (d.splits && d.splits.length) saveSplits(ledgerId, id, old.group_id, d.splits);
  else if (Array.isArray(d.splits) && old.group_id) run('DELETE FROM splits WHERE transaction_id = ?', id);
  recalcBalances(ledgerId);
  syncDebts(ledgerId);
  require('./finance/cards').afterTransactions(ledgerId,[id],[old.account_id,old.to_account_id]);
  return id;
}

/** 归属人标签清洗（与 lib/ai.cleanOwnerLabel 同规则：去空白、截 20 字；空串存 null） */
function cleanOwner(raw) {
  const s = String(raw || '').replace(/[\s\u3000]+/g, '').trim();
  return s ? s.slice(0, 20) : null;
}

function softDelete(id,ledgerId){return tx(()=>softDeleteUnchecked(id,ledgerId));}
function softDeleteUnchecked(id, ledgerId) {  const t = get('SELECT * FROM transactions WHERE id = ? AND ledger_id = ?', id, ledgerId);
  if (!t) return false;
  require('./finance/payments').guardTransaction(ledgerId,id);
  require('./finance/cards').guardTransaction(ledgerId,id);
  run('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', nowStr(), nowStr(), id);
  // 分账数据保留（物理删除后「恢复」就找不回来了）；列表/统计均按 deleted_at 过滤，无副作用
  recalcBalances(ledgerId);
  syncDebts(ledgerId);
  require('./finance/cards').afterTransactions(ledgerId,[id]);
  return true;
}
function restoreMany(ids,ledgerId){return tx(()=>{for(const id of ids){require('./finance/payments').guardTransaction(ledgerId,id);const t=get('SELECT id FROM transactions WHERE id=? AND ledger_id=?',id,ledgerId);if(!t)throw Error('记录不存在');run('UPDATE transactions SET deleted_at=NULL WHERE id=?',id);}recalcBalances(ledgerId);syncDebts(ledgerId);require('./finance/cards').afterTransactions(ledgerId,ids);return ids.length;});}
function restore(id,ledgerId){restoreMany([id],ledgerId);return id;}

function bulkDelete(ids, ledgerId) {
  let n = 0;
  tx(() => {
    for (const id of ids) {
      require('./finance/payments').guardTransaction(ledgerId,Number(id));
      require('./finance/cards').guardTransaction(ledgerId,Number(id));
      const t = get('SELECT id FROM transactions WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL', Number(id), ledgerId);
      if (!t) continue;
      run('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', nowStr(), nowStr(), Number(id));
      n++;
    }
    // 整批只重算一次；软删不物理清分账，恢复后数据完整
    recalcBalances(ledgerId);
    syncDebts(ledgerId);
    require('./finance/cards').afterTransactions(ledgerId,ids);
  });
  return n;
}

/** 报销：把若干笔标记为已报销，并生成一笔报销入账 */
function markReimbursed(ids, ledgerId, userId, accountId, occurrence={}) {
  if (!ids || !ids.length) throw new Error('没有可报销的记录');
  const rows = all(
    `SELECT * FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL
       AND is_reimbursable = 1 AND reimbursed_at IS NULL
       AND type IN ('expense', 'fee')
       AND id IN (${ids.map(() => '?').join(',')})`,
    ledgerId, ...ids
  );
  const total = rows.reduce((a, b) => a + Number(b.amount_base_cents), 0);
  if (!rows.length || !total) throw new Error('没有可报销的记录');
  return tx(() => {
    for (const r of rows) require('./advances').guardTransaction(ledgerId,r.id);
    const txnId = createTransaction(ledgerId, userId, {
      type: 'reimburse',
      amount_cents: total,
      currency: get('SELECT currency FROM ledgers WHERE id=?', ledgerId)?.currency || 'CNY',
      account_id: accountId,
      category_id: null,
      txn_date: time.normalizeDate(occurrence.date ?? occurrence.txn_date,todayStr()),
      txn_time: time.normalizeTime(Object.prototype.hasOwnProperty.call(occurrence,'time')?occurrence.time:occurrence.txn_time),
      note: `报销 ${rows.length} 笔，合计 ${(total / 100).toFixed(2)}`,
      source: 'manual',
    });
    for (const r of rows) {
      run('UPDATE transactions SET reimbursed_at = ?, related_id = ? WHERE id = ?', nowStr(), txnId, r.id);
    }
    return { txnId, total, count: rows.length };
  });
}

/** 对一笔支出（expense/fee）执行一键退款（支持全额或部分退款，关联 refund_of_id） */
function refundTransaction(id, ledgerId, userId, d = {}) {
  return tx(() => {
    const origId = Number(id);
    const orig = getTransaction(origId, ledgerId);
    if (!orig) throw new Error('原支出记录不存在');
    if (!EXPENSE_TYPES.includes(orig.type)) throw new Error('只有支出或手续费记录支持一键退款');
    if (orig.status === 'pending') throw new Error('待确认记录请先确认或直接删除，暂不支持退款');
    require('./advances').guardTransaction(ledgerId, origId);
    require('./finance/payments').guardTransaction(ledgerId, origId);
    const alreadyRefunded = Number(get(
      'SELECT COALESCE(SUM(amount_cents), 0) AS total FROM transactions WHERE ledger_id = ? AND refund_of_id = ? AND deleted_at IS NULL',
      ledgerId, origId
    )?.total || 0);
    const refundable = Math.max(0, Number(orig.amount_cents) - alreadyRefunded);
    if (refundable <= 0) throw new Error('该笔支出已全额退款，不能重复退款');
    const hasExplicitAmount = d.amount_cents !== undefined && d.amount_cents !== null && d.amount_cents !== '';
    const requestedAmount = hasExplicitAmount ? Math.round(Number(d.amount_cents)) : refundable;
    if (!Number.isSafeInteger(requestedAmount) || requestedAmount <= 0) throw new Error('退款金额必须大于 0');
    if (requestedAmount > refundable) {
      throw new Error(`退款金额不能超过剩余可退金额（${(refundable / 100).toFixed(2)} ${orig.currency}）`);
    }
    const targetAccountId = d.account_id ? Number(d.account_id) : (orig.account_id ? Number(orig.account_id) : null);
    if (!targetAccountId) throw new Error('请指定退款入账账户');
    const acc = get('SELECT id, is_archived FROM accounts WHERE id = ? AND ledger_id = ?', targetAccountId, ledgerId);
    if (!acc || acc.is_archived) throw new Error(d.account_id ? '请选择当前账本的有效账户' : '原支付账户已归档，请指定退款入账账户');

    const ledgerBase = get('SELECT currency FROM ledgers WHERE id = ?', ledgerId)?.currency || 'CNY';
    const fxPayload = {};
    if (d.settlement_amount_cents !== undefined && d.settlement_amount_cents !== null && d.settlement_amount_cents !== '') {
      fxPayload.settlement_amount_cents = Math.round(Number(d.settlement_amount_cents));
    } else if (d.rate !== undefined && d.rate !== null && d.rate !== '') {
      fxPayload.rate = d.rate;
    } else if (orig.currency !== ledgerBase) {
      const fx = require('./fx');
      if (!fx.quote(orig.currency, ledgerBase) && Number(orig.rate) > 0) fxPayload.rate = orig.rate;
    }

    const txnDate = time.normalizeDate(d.txn_date ?? d.date, todayStr());
    const hasExplicitTime = (Object.prototype.hasOwnProperty.call(d, 'txn_time') && d.txn_time !== undefined)
      || (Object.prototype.hasOwnProperty.call(d, 'time') && d.time !== undefined);
    const rawTime = Object.prototype.hasOwnProperty.call(d, 'txn_time') ? d.txn_time : d.time;
    const txnTime = hasExplicitTime
      ? time.normalizeTime(rawTime)
      : (d.txn_time_mode ? time.manualTime({ txn_date: txnDate, txn_time: '', txn_time_mode: d.txn_time_mode }, nowStr()) : null);
    const defaultNote = orig.note ? `退款：${orig.note}` : (orig.merchant ? `退款：${orig.merchant}` : '退款');
    const note = d.note !== undefined && String(d.note).trim() ? String(d.note).trim() : defaultNote;

    const refundId = createTransactionUnchecked(ledgerId, userId, {
      type: 'refund',
      amount_cents: requestedAmount,
      currency: orig.currency,
      ...fxPayload,
      account_id: targetAccountId,
      category_id: orig.category_id,
      txn_date: txnDate,
      txn_time: txnTime,
      merchant: orig.merchant,
      note,
      owner_label: orig.owner_label,
      tags: orig.tag_names || '',
      status: 'cleared',
      source: d.source || 'manual',
      refund_of_id: origId,
    }, {});

    return {
      id: refundId,
      refund_of_id: origId,
      amount_cents: requestedAmount,
      currency: orig.currency,
      refunded_cents: alreadyRefunded + requestedAmount,
      remaining_cents: refundable - requestedAmount,
      fully_refunded: refundable - requestedAmount === 0,
    };
  });
}

/* ---------------------------------- 标签 ---------------------------------- */

function applyTags(txnId, ledgerId, tagsInput, replace = false) {
  const names = String(tagsInput || '')
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  if (replace) run('DELETE FROM transaction_tags WHERE transaction_id = ?', txnId);
  if (!names.length) return;
  for (const name of names) {
    let tag = get('SELECT * FROM tags WHERE ledger_id = ? AND name = ?', ledgerId, name);
    if (!tag) {
      const info = run('INSERT INTO tags (ledger_id, name, color) VALUES (?,?,?)', ledgerId, name, colorFromName(name));
      tag = { id: info.lastInsertRowid };
    }
    try { run('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?,?)', txnId, tag.id); } catch { /* ignore */ }
  }
}

function colorFromName(name) {
  const palette = ['#4f7cff', '#13c2c2', '#52c41a', '#fa8c16', '#eb2f96', '#722ed1', '#fa541c'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  return palette[h % palette.length];
}

/* ---------------------------------- 分账 ---------------------------------- */

function saveSplits(ledgerId, txnId, groupId, splits) {
  const gid = groupId || `sp_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  // 只替换本笔交易的分账：按 transaction_id 删，避免 group_id 被多笔共享时误删他人分账
  run('DELETE FROM splits WHERE transaction_id = ?', txnId);
  for (const s of splits) {
    const share = Math.round(Number(s.share_cents) || 0);
    if (!share) continue;
    run(
      `INSERT INTO splits (group_id, transaction_id, ledger_id, user_id, member_name, share_cents, created_at)
       VALUES (?,?,?,?,?,?,?)`,
      gid, txnId, ledgerId, s.user_id || null, String(s.member_name || '成员').slice(0, 30), share, nowStr()
    );
  }
  run('UPDATE transactions SET group_id = ? WHERE id = ?', gid, txnId);
  return gid;
}

function splitsOf(txnId) {
  return all('SELECT * FROM splits WHERE transaction_id = ? ORDER BY id', txnId);
}

/* ------------------------------- 借钱台账同步 ------------------------------ */

/**
 * 根据借贷类交易自动维护 debts 台账：
 * 借出 → 生成应收；借入 → 生成应付。同一 (方向, 对手方) 未结清的台账自动累加。
 */
function syncDebts(ledgerId) { require('./borrowing').recalculate(ledgerId); }

/* --------------------------------- 统计聚合 -------------------------------- */

function rangeOf(month) {
  return { start: `${month}-01`, end: `${month}-31`, month };
}

/** 区间收支合计 */
function summary(ledgerId, start, end) {
  const row = get(
    `SELECT
      COALESCE(SUM(CASE WHEN type IN (${INCOME_TYPES.map(() => '?').join(',')}) THEN amount_base_cents ELSE 0 END),0) AS income,
      COALESCE(SUM(CASE WHEN type IN (${EXPENSE_TYPES.map(() => '?').join(',')}) THEN amount_base_cents ELSE 0 END),0) AS expense,
      COUNT(*) AS count
     FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND txn_date BETWEEN ? AND ?`,
    ...INCOME_TYPES, ...EXPENSE_TYPES, ledgerId, start, end
  );
  const income = Number(row?.income || 0);
  const expense = Number(row?.expense || 0);
  return { income, expense, net: income - expense, count: Number(row?.count || 0) };
}

/** 按一级分类聚合 */
function categoryBreakdown(ledgerId, start, end, kind = 'expense') {
  const types = kind === 'income' ? INCOME_TYPES : EXPENSE_TYPES;
  const rows = all(
    `SELECT COALESCE(pc.name, c.name, '未分类') AS name,
            COALESCE(pc.icon, c.icon, '🏷️') AS icon,
            COALESCE(pc.color, c.color, '#8c8c8c') AS color,
            SUM(t.amount_base_cents) AS total, COUNT(*) AS cnt
     FROM transactions t
     LEFT JOIN categories c ON c.id = t.category_id
     LEFT JOIN categories pc ON pc.id = c.parent_id
     WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date BETWEEN ? AND ?
       AND t.type IN (${types.map(() => '?').join(',')})
     GROUP BY COALESCE(pc.name, c.name, '未分类')
     ORDER BY total DESC`,
    ledgerId, start, end, ...types
  );
  return rows.map((r) => ({ ...r, total: Number(r.total), cnt: Number(r.cnt) }));
}

/** 按二级分类聚合（用于下钻） */
function subcategoryBreakdown(ledgerId, start, end, kind = 'expense', topName = null) {
  const types = kind === 'income' ? INCOME_TYPES : EXPENSE_TYPES;
  let sql = `SELECT c.name AS name, c.icon AS icon, c.color AS color, COALESCE(pc.name,'未分类') AS parent, c.parent_id AS parent_id,
              SUM(t.amount_base_cents) AS total, COUNT(*) AS cnt
       FROM transactions t
       LEFT JOIN categories c ON c.id = t.category_id
       LEFT JOIN categories pc ON pc.id = c.parent_id
       WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date BETWEEN ? AND ?
         AND t.type IN (${types.map(() => '?').join(',')})`;
  const params = [ledgerId, start, end, ...types];
  if (topName) { sql += ' AND COALESCE(pc.name, c.name) = ?'; params.push(topName); }
  sql += ' GROUP BY c.id ORDER BY total DESC';
  return all(sql, ...params).map((r) => ({ ...r, total: Number(r.total), cnt: Number(r.cnt) }));
}

/** 最近 n 个月收支趋势 */
function monthlyTrend(ledgerId, months = 6, ref = new Date()) {
  const list = lastMonths(months, ref);
  const from = `${list[0]}-01`;
  const to = `${list[list.length - 1]}-31`;
  const rows = all(
    `SELECT strftime('%Y-%m', txn_date) AS m,
      COALESCE(SUM(CASE WHEN type IN (${INCOME_TYPES.map(() => '?').join(',')}) THEN amount_base_cents ELSE 0 END),0) AS income,
      COALESCE(SUM(CASE WHEN type IN (${EXPENSE_TYPES.map(() => '?').join(',')}) THEN amount_base_cents ELSE 0 END),0) AS expense
     FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND txn_date BETWEEN ? AND ?
     GROUP BY m`,
    ...INCOME_TYPES, ...EXPENSE_TYPES, ledgerId, from, to
  );
  const map = new Map(rows.map((r) => [r.m, r]));
  return list.map((m) => {
    const r = map.get(m) || { income: 0, expense: 0 };
    return { month: m, income: Number(r.income), expense: Number(r.expense) };
  });
}

/** 按成员聚合 */
function memberBreakdown(ledgerId, start, end) {
  return all(
    `SELECT u.id, u.display_name AS name, u.avatar_color AS color,
       COALESCE(SUM(CASE WHEN t.type IN (${EXPENSE_TYPES.map(() => '?').join(',')}) THEN t.amount_base_cents ELSE 0 END),0) AS expense,
       COALESCE(SUM(CASE WHEN t.type IN (${INCOME_TYPES.map(() => '?').join(',')}) THEN t.amount_base_cents ELSE 0 END),0) AS income,
       COUNT(*) AS cnt
     FROM transactions t JOIN users u ON u.id = t.user_id
     WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date BETWEEN ? AND ?
     GROUP BY u.id ORDER BY expense DESC`,
    ...EXPENSE_TYPES, ...INCOME_TYPES, ledgerId, start, end
  ).map((r) => ({ ...r, expense: Number(r.expense), income: Number(r.income), cnt: Number(r.cnt) }));
}

/** 按归属人聚合（P11：这笔钱为谁花），只统计带归属人标签的流水 */
function ownerBreakdown(ledgerId, start, end) {
  return all(
    `SELECT owner_label AS label,
       COALESCE(SUM(CASE WHEN t.type IN (${EXPENSE_TYPES.map(() => '?').join(',')}) THEN t.amount_base_cents ELSE 0 END),0) AS expense,
       COALESCE(SUM(CASE WHEN t.type IN (${INCOME_TYPES.map(() => '?').join(',')}) THEN t.amount_base_cents ELSE 0 END),0) AS income,
       COUNT(*) AS cnt
     FROM transactions t
     WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date BETWEEN ? AND ?
       AND t.owner_label IS NOT NULL AND t.owner_label != ''
     GROUP BY t.owner_label ORDER BY expense DESC`,
    ...EXPENSE_TYPES, ...INCOME_TYPES, ledgerId, start, end
  ).map((r) => ({ ...r, expense: Number(r.expense), income: Number(r.income), cnt: Number(r.cnt) }));
}

/** 每日聚合（日历/趋势） */
function dailyBreakdown(ledgerId, start, end) {
  return all(
    `SELECT txn_date AS date,
      COALESCE(SUM(CASE WHEN type IN (${EXPENSE_TYPES.map(() => '?').join(',')}) THEN amount_base_cents ELSE 0 END),0) AS expense,
      COALESCE(SUM(CASE WHEN type IN (${INCOME_TYPES.map(() => '?').join(',')}) THEN amount_base_cents ELSE 0 END),0) AS income,
      COUNT(*) AS count
     FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND txn_date BETWEEN ? AND ?
     GROUP BY txn_date ORDER BY txn_date`,
    ...EXPENSE_TYPES, ...INCOME_TYPES, ledgerId, start, end
  ).map((r) => ({ date: r.date, expense: Number(r.expense), income: Number(r.income), count: Number(r.count) }));
}

/** 账户概览 */
function accountOverview(ledgerId) {
  const rawAccounts = all('SELECT * FROM accounts WHERE ledger_id = ? AND is_archived = 0 ORDER BY sort_order, id', ledgerId);
  const fx = require('./fx');
  const cards = require('./finance/cards');
  const currency = get('SELECT currency FROM ledgers WHERE id=?', ledgerId)?.currency || 'CNY';
  const rates = fx.quotes();
  const profileMap = new Map(all('SELECT * FROM credit_profiles WHERE ledger_id = ?', ledgerId).map((p) => [Number(p.account_id), p]));
  const missing = new Set();
  let assets = 0, liabilities = 0, net = 0;
  let creditLimitBase = 0, creditUsedBase = 0, creditAvailableBase = 0, creditLineCount = 0, creditCardCount = 0;
  let nextDue = null;
  const accounts = rawAccounts.map((a) => {
    const prof = profileMap.get(Number(a.id)) || null;
    const cm = cards.creditMetrics(a, prof);
    const q = fx.quote(a.currency, currency, rates);
    if (!q) {
      if (a.balance_cents) missing.add(a.currency);
    } else {
      const b = Math.round(Number(a.balance_cents) * q.rate);
      if (b > 0) assets += b;
      else liabilities += -b;
      if (a.include_in_net) net += b;
      if (cm.is_credit) {
        if (a.type === 'credit_line') creditLineCount++;
        else creditCardCount++;
        creditUsedBase += Math.round(cm.used_cents * q.rate);
        if (cm.credit_limit != null) {
          creditLimitBase += Math.round(cm.credit_limit * q.rate);
          creditAvailableBase += Math.round(cm.available_cents * q.rate);
        }
        if (cm.next_due_date && (!nextDue || cm.next_due_date < nextDue.due_date)) {
          nextDue = {
            account_id: Number(a.id),
            name: a.name,
            type: a.type,
            due_date: cm.next_due_date,
            days_until_due: cm.days_until_due,
            used_cents: cm.used_cents,
            currency: a.currency,
          };
        }
      }
    }
    return { ...a, ...cm, has_credit_profile: !!prof };
  });
  const creditSummary = {
    limit_cents: creditLimitBase,
    used_cents: creditUsedBase,
    available_cents: creditAvailableBase,
    utilization_pct: creditLimitBase > 0 ? Math.min(100, Math.round((creditUsedBase / creditLimitBase) * 1000) / 10) : null,
    credit_line_count: creditLineCount,
    credit_card_count: creditCardCount,
    total_count: creditLineCount + creditCardCount,
    next_due: nextDue,
  };
  return { accounts, assets, liabilities, net, currency, unvaluedCurrencies: [...missing], creditSummary };
}

/** 用相同的净资产账户范围和当前参考汇率估算各月末余额。 */
function netWorthTrend(ledgerId, months = 6) {
  const list = lastMonths(months);
  const allTxns = all(
    `SELECT txn_date,type,amount_cents,amount_base_cents,currency,account_id,to_account_id,account_amount_cents,to_account_amount_cents FROM transactions
     WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY txn_date`,
    ledgerId
  );
  const accounts = all('SELECT id, initial_cents, currency FROM accounts WHERE ledger_id=? AND is_archived=0 AND include_in_net=1', ledgerId);
  const fx = require('./fx');
  const base = get('SELECT currency FROM ledgers WHERE id=?', ledgerId)?.currency || 'CNY';
  const rates = fx.quotes();
  const context = { base, rates, currencies: new Map(accounts.map(a => [a.id, a.currency])) };
  const balances = new Map(accounts.map(a => [a.id, Number(a.initial_cents)]));
  const { txnEffects } = require('../db');
  const out = [];
  let idx = 0;
  for (const m of list) {
    const end = `${m}-31`;
    while (idx < allTxns.length && allTxns[idx].txn_date <= end) {
      for (const e of txnEffects(allTxns[idx], context)) {
        if (balances.has(e.accountId)) balances.set(e.accountId, balances.get(e.accountId) + e.delta);
      }
      idx++;
    }
    const value = accounts.reduce((total, a) => {
      const q = fx.quote(a.currency, base, rates);
      return total + (q ? Math.round(balances.get(a.id) * q.rate) : 0);
    }, 0);
    out.push({ month: m, value });
  }
  return out;
}

module.exports = {
  INCOME_TYPES, EXPENSE_TYPES, PRINCIPAL_TYPES, TXN_SELECT, decorate,
  listTransactions, groupByDate, getTransaction,
  createTransaction, updateTransaction, softDelete, restore, restoreMany, bulkDelete, markReimbursed, refundTransaction,
  applyTags, saveSplits, splitsOf,
  summary, categoryBreakdown, subcategoryBreakdown, monthlyTrend, memberBreakdown, ownerBreakdown,
  dailyBreakdown, accountOverview, netWorthTrend, rangeOf, syncDebts,
};
