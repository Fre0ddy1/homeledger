'use strict';
/**
 * 投资账户与证券/基金持仓服务：
 * - 多只标的挂在同一 type='investment' 账户下（也兼容单账户单标的）
 * - 每日 0 点后自动拉取官方净值/收盘价，按 (holding_id, quote_date) 幂等计算日盈亏
 * - 生成独立 type='invest_pnl' 账单记录：更新账户余额与净资产，不污染消费支出/预算与日常现金流
 */
const db = require('../db');
const txn = require('./txn');
const fx = require('./fx');
const quotes = require('./market-quotes');
const time = require('./transaction-time');
const u = require('./util');

function roundShares(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 10000) / 10000;
}

function roundPrice(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1000000) / 1000000;
}

function marketValueCents(h) {
  const shares = Number(h.shares || 0);
  if (shares <= 0) return 0;
  if (h.valuation_mode === 'mmf') return Math.round(shares * 100);
  const price = h.last_price != null ? Number(h.last_price) : null;
  if (price !== null && price > 0) return Math.round(shares * price * 100);
  return Number(h.cost_cents || 0);
}

function decorateHolding(h, baseCurrency, rates) {
  const mvCents = marketValueCents(h);
  const costCents = Number(h.cost_cents || 0);
  const totalPnlCents = mvCents - costCents;
  const totalPnlPct = costCents > 0 ? Math.round((totalPnlCents / costCents) * 10000) / 100 : null;
  const q = fx.quote(h.currency || 'CNY', baseCurrency, rates);
  const rate = q ? q.rate : 1;
  return {
    ...h,
    market_label: quotes.MARKET_MAP[h.market]?.label || h.market,
    shares: Number(h.shares || 0),
    cost_cents: costCents,
    last_price: h.last_price != null ? Number(h.last_price) : null,
    last_pnl_cents: Number(h.last_pnl_cents || 0),
    market_value_cents: mvCents,
    total_pnl_cents: totalPnlCents,
    total_pnl_pct: totalPnlPct,
    market_value_base_cents: Math.round(mvCents * rate),
    cost_base_cents: Math.round(costCents * rate),
    total_pnl_base_cents: Math.round(totalPnlCents * rate),
    last_pnl_base_cents: Math.round(Number(h.last_pnl_cents || 0) * rate),
    fx_rate: rate,
  };
}

function getInvestmentAccount(ledgerId, accountId) {
  const a = db.get('SELECT * FROM accounts WHERE id = ? AND ledger_id = ? AND is_archived = 0', Number(accountId), Number(ledgerId));
  if (!a) throw new Error('请选择有效的投资账户');
  if (a.type !== 'investment') throw new Error('证券与基金持仓只能绑定在「投资账户」下');
  return a;
}

function portfolio(ledgerId, { accountId = null } = {}) {
  const lid = Number(ledgerId);
  const baseCurrency = db.get('SELECT currency FROM ledgers WHERE id = ?', lid)?.currency || 'CNY';
  const rates = fx.quotes();
  const accounts = db.all(
    "SELECT * FROM accounts WHERE ledger_id = ? AND type = 'investment' AND is_archived = 0 ORDER BY sort_order, id",
    lid
  );
  const params = [lid];
  let sql = `SELECT h.*, a.name AS account_name, a.currency AS account_currency
             FROM investment_holdings h
             JOIN accounts a ON a.id = h.account_id AND a.ledger_id = h.ledger_id
             WHERE h.ledger_id = ? AND h.is_archived = 0 AND a.is_archived = 0`;
  if (accountId) { sql += ' AND h.account_id = ?'; params.push(Number(accountId)); }
  sql += ' ORDER BY h.account_id, h.id';
  const holdings = db.all(sql, ...params).map((h) => decorateHolding(h, baseCurrency, rates));

  const byAccount = accounts.map((a) => {
    const items = holdings.filter((h) => Number(h.account_id) === Number(a.id));
    const mvBase = items.reduce((s, h) => s + h.market_value_base_cents, 0);
    const costBase = items.reduce((s, h) => s + h.cost_base_cents, 0);
    const dayPnlBase = items.reduce((s, h) => s + h.last_pnl_base_cents, 0);
    return {
      ...a,
      holdings: items,
      market_value_base_cents: mvBase,
      cost_base_cents: costBase,
      total_pnl_base_cents: mvBase - costBase,
      day_pnl_base_cents: dayPnlBase,
    };
  });

  const totalMvBase = holdings.reduce((s, h) => s + h.market_value_base_cents, 0);
  const totalCostBase = holdings.reduce((s, h) => s + h.cost_base_cents, 0);
  const totalPnlBase = totalMvBase - totalCostBase;
  const totalPnlPct = totalCostBase > 0 ? Math.round((totalPnlBase / totalCostBase) * 10000) / 100 : null;
  const dayPnlBase = holdings.reduce((s, h) => s + h.last_pnl_base_cents, 0);

  const qParams = [lid];
  let qSql = `SELECT q.*, h.code, h.name AS holding_name, h.market, h.currency, h.valuation_mode, a.name AS account_name
              FROM investment_quotes q
              JOIN investment_holdings h ON h.id = q.holding_id AND h.ledger_id = q.ledger_id
              JOIN accounts a ON a.id = h.account_id AND a.ledger_id = h.ledger_id
              WHERE q.ledger_id = ?`;
  if (accountId) { qSql += ' AND h.account_id = ?'; qParams.push(Number(accountId)); }
  qSql += ' ORDER BY q.quote_date DESC, q.id DESC LIMIT 20';
  const recentQuotes = db.all(qSql, ...qParams);

  return {
    baseCurrency,
    accounts,
    byAccount,
    holdings,
    recentQuotes,
    summary: {
      holding_count: holdings.length,
      account_count: accounts.length,
      market_value_base_cents: totalMvBase,
      cost_base_cents: totalCostBase,
      total_pnl_base_cents: totalPnlBase,
      total_pnl_pct: totalPnlPct,
      day_pnl_base_cents: dayPnlBase,
    },
  };
}

function createHolding(ledgerId, userId, body) {
  const lid = Number(ledgerId);
  const market = quotes.MARKET_MAP[body.market] ? body.market : 'cn_fund';
  const code = quotes.normalizeCode(market, body.code);
  const name = String(body.name || '').trim().slice(0, 50) || `${quotes.MARKET_MAP[market].label} ${code}`;
  const currency = String(body.currency || quotes.MARKET_MAP[market].currency || 'CNY').toUpperCase().slice(0, 8);
  const valuationMode = body.valuation_mode === 'mmf' ? 'mmf' : 'nav';
  const shares = roundShares(body.shares);
  const costCents = body.cost_cents != null
    ? Math.max(0, Math.round(Number(body.cost_cents) || 0))
    : Math.max(0, u.parseAmountToCents(body.cost_amount ?? body.cost));
  const lastPrice = roundPrice(body.last_price);
  const lastPriceDate = body.last_price_date && /^\d{4}-\d{2}-\d{2}$/.test(String(body.last_price_date))
    ? String(body.last_price_date)
    : (lastPrice != null ? db.todayStr() : null);
  const autoSync = market === 'manual' ? 0 : (body.auto_sync === undefined ? 1 : (body.auto_sync ? 1 : 0));
  const note = body.note ? String(body.note).trim().slice(0, 200) : null;

  return db.tx(() => {
    let accountId = body.account_id ? Number(body.account_id) : null;
    if (!accountId && body.new_account_name && String(body.new_account_name).trim()) {
      const accName = String(body.new_account_name).trim().slice(0, 30);
      accountId = Number(db.run(
        `INSERT INTO accounts (ledger_id, name, type, icon, currency, initial_cents, balance_cents, include_in_net, sort_order, created_at)
         VALUES (?, ?, 'investment', '📈', ?, 0, 0, 1, 50, ?)`,
        lid, accName, currency, db.nowStr()
      ).lastInsertRowid);
    }
    const acc = getInvestmentAccount(lid, accountId);

    const dup = db.get(
      'SELECT id FROM investment_holdings WHERE ledger_id = ? AND account_id = ? AND market = ? AND code = ? AND is_archived = 0',
      lid, acc.id, market, code
    );
    if (dup) throw new Error(`账户「${acc.name}」下已存在标的 ${code}，请直接加仓或编辑`);

    const now = db.nowStr();
    const info = db.run(
      `INSERT INTO investment_holdings
       (ledger_id, account_id, market, code, name, currency, valuation_mode, shares, cost_cents,
        last_price, last_price_date, last_pnl_cents, auto_sync, is_archived, note, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,0,?,?,?)`,
      lid, acc.id, market, code, name, currency, valuationMode, shares, costCents,
      lastPrice, lastPriceDate, autoSync, note, now, now
    );
    const holdingId = Number(info.lastInsertRowid);

    if (lastPrice != null && lastPriceDate) {
      db.run(
        `INSERT OR IGNORE INTO investment_quotes
         (ledger_id, holding_id, quote_date, price, prev_price, change_pct, shares_snapshot, pnl_cents, transaction_id, source, created_at)
         VALUES (?,?,?,?,NULL,NULL,?,0,NULL,'init',?)`,
        lid, holdingId, lastPriceDate, lastPrice, shares, now
      );
    }

    let txnId = null;
    if (body.create_buy_txn && costCents > 0) {
      const fundingId = Number(body.funding_account_id || 0);
      if (!fundingId) throw new Error('勾选「同步生成买入流水」时请选择出资账户');
      txnId = txn.createTransaction(lid, userId, {
        type: 'invest_buy',
        amount_cents: costCents,
        currency,
        account_id: fundingId,
        to_account_id: acc.id,
        txn_date: time.normalizeDate(body.date ?? body.txn_date, db.todayStr()),
        txn_time: time.normalizeTime(body.time ?? body.txn_time),
        merchant: `${name} (${code})`,
        note: `买入 ${name}（${shares} 份）`,
        source: 'investment',
      }, { channel: 'investment' });
    } else if (body.sync_opening_adjust && shares > 0) {
      const mv = marketValueCents({ shares, valuation_mode: valuationMode, last_price: lastPrice, cost_cents: costCents });
      if (mv > 0) {
        txnId = txn.createTransaction(lid, userId, {
          type: 'adjust',
          amount_cents: mv,
          currency,
          account_id: acc.id,
          txn_date: lastPriceDate || db.todayStr(),
          merchant: `${name} (${code})`,
          note: `登记期初持仓：${name}（${shares} 份）`,
          source: 'investment',
        }, { channel: 'investment' });
      }
    }

    return {
      holding: db.get('SELECT * FROM investment_holdings WHERE id = ?', holdingId),
      txn_id: txnId,
    };
  });
}

function updateHolding(ledgerId, holdingId, body) {
  const lid = Number(ledgerId);
  const h = db.get('SELECT * FROM investment_holdings WHERE id = ? AND ledger_id = ? AND is_archived = 0', Number(holdingId), lid);
  if (!h) throw new Error('持仓不存在');
  const market = body.market && quotes.MARKET_MAP[body.market] ? body.market : h.market;
  const code = body.code !== undefined ? quotes.normalizeCode(market, body.code) : h.code;
  const name = body.name !== undefined ? (String(body.name || '').trim().slice(0, 50) || h.name) : h.name;
  const shares = body.shares !== undefined && body.shares !== '' ? roundShares(body.shares) : Number(h.shares);
  const costCents = body.cost_cents != null
    ? Math.max(0, Math.round(Number(body.cost_cents) || 0))
    : (body.cost_amount !== undefined && body.cost_amount !== '' ? Math.max(0, u.parseAmountToCents(body.cost_amount)) : Number(h.cost_cents));
  const valuationMode = body.valuation_mode ? (body.valuation_mode === 'mmf' ? 'mmf' : 'nav') : h.valuation_mode;
  const autoSync = market === 'manual' ? 0 : (body.auto_sync !== undefined ? (body.auto_sync ? 1 : 0) : Number(h.auto_sync));
  const note = body.note !== undefined ? (String(body.note || '').trim().slice(0, 200) || null) : h.note;

  db.run(
    `UPDATE investment_holdings SET market=?, code=?, name=?, shares=?, cost_cents=?, valuation_mode=?, auto_sync=?, note=?, updated_at=?
     WHERE id=? AND ledger_id=?`,
    market, code, name, shares, costCents, valuationMode, autoSync, note, db.nowStr(), h.id, lid
  );
  return db.get('SELECT * FROM investment_holdings WHERE id = ?', h.id);
}

function tradeHolding(ledgerId, userId, holdingId, body) {
  const lid = Number(ledgerId);
  const side = body.side === 'sell' ? 'sell' : 'buy';
  const sharesDelta = roundShares(body.shares);
  const amountCents = body.amount_cents != null
    ? Math.abs(Math.round(Number(body.amount_cents) || 0))
    : Math.abs(u.parseAmountToCents(body.amount));
  if (sharesDelta <= 0) throw new Error('请填写大于 0 的交易份额');
  if (amountCents <= 0) throw new Error('请填写大于 0 的交易金额');

  return db.tx(() => {
    const h = db.get('SELECT * FROM investment_holdings WHERE id = ? AND ledger_id = ? AND is_archived = 0', Number(holdingId), lid);
    if (!h) throw new Error('持仓不存在');
    const oldShares = Number(h.shares || 0);
    const oldCost = Number(h.cost_cents || 0);
    let newShares;
    let newCost;
    if (side === 'buy') {
      newShares = roundShares(oldShares + sharesDelta);
      newCost = oldCost + amountCents;
    } else {
      if (sharesDelta > oldShares + 0.0001) throw new Error(`卖出份额不能超过当前持仓（${oldShares} 份）`);
      newShares = roundShares(Math.max(0, oldShares - sharesDelta));
      newCost = newShares === 0 ? 0 : Math.max(0, Math.round(oldCost * (newShares / oldShares)));
    }
    const impliedPrice = h.valuation_mode === 'mmf' ? h.last_price : roundPrice((amountCents / 100) / sharesDelta);
    db.run(
      'UPDATE investment_holdings SET shares=?, cost_cents=?, last_price=COALESCE(last_price, ?), updated_at=? WHERE id=?',
      newShares, newCost, impliedPrice, db.nowStr(), h.id
    );

    let txnId = null;
    const fundingId = body.funding_account_id ? Number(body.funding_account_id) : null;
    if (fundingId) {
      const txnDate = time.normalizeDate(body.date ?? body.txn_date, db.todayStr());
      const txnTime = time.normalizeTime(body.time ?? body.txn_time);
      const label = side === 'buy' ? '买入' : '卖出';
      const extraNote = body.note ? ` · ${String(body.note).trim()}` : '';
      if (side === 'buy') {
        txnId = txn.createTransaction(lid, userId, {
          type: 'invest_buy',
          amount_cents: amountCents,
          currency: h.currency,
          account_id: fundingId,
          to_account_id: h.account_id,
          txn_date: txnDate,
          txn_time: txnTime,
          merchant: `${h.name} (${h.code})`,
          note: `${label} ${h.name} ${sharesDelta} 份${extraNote}`,
          source: 'investment',
        }, { channel: 'investment' });
      } else {
        // 卖出回款使用 transfer(investment -> funding)：资金流自动归类为「投资转回」且两端余额准确一减一增
        txnId = txn.createTransaction(lid, userId, {
          type: 'transfer',
          amount_cents: amountCents,
          currency: h.currency,
          account_id: h.account_id,
          to_account_id: fundingId,
          txn_date: txnDate,
          txn_time: txnTime,
          merchant: `${h.name} (${h.code})`,
          note: `${label} ${h.name} ${sharesDelta} 份${extraNote}`,
          source: 'investment',
        }, { channel: 'investment' });
      }
    }

    return {
      holding: db.get('SELECT * FROM investment_holdings WHERE id = ?', h.id),
      txn_id: txnId,
    };
  });
}

function applyQuote(ledgerId, userId, holdingId, quote, { source = 'auto' } = {}) {
  const lid = Number(ledgerId);
  const quoteDate = time.normalizeDate(quote.quote_date, null);
  const price = roundPrice(quote.price);
  if (price === null || price < 0) {
    throw new Error('净值 / 现价必须大于 0');
  }

  return db.tx(() => {
    const h = db.get('SELECT * FROM investment_holdings WHERE id = ? AND ledger_id = ? AND is_archived = 0', Number(holdingId), lid);
    if (!h) throw new Error('持仓不存在');
    const mode = quote.valuation_mode || h.valuation_mode || 'nav';
    if (mode !== 'mmf' && price <= 0) {
      throw new Error('净值 / 现价必须大于 0');
    }
    const existing = db.get('SELECT * FROM investment_quotes WHERE holding_id = ? AND quote_date = ?', h.id, quoteDate);
    if (existing && source === 'auto') {
      db.run('UPDATE investment_holdings SET last_sync_at=?, last_sync_error=NULL WHERE id=?', db.nowStr(), h.id);
      return { skipped: true, reason: 'already_synced', quote_date: quoteDate, pnl_cents: Number(existing.pnl_cents || 0), txn_id: existing.transaction_id };
    }
    if (source === 'auto' && h.last_price_date && quoteDate <= h.last_price_date) {
      db.run('UPDATE investment_holdings SET last_sync_at=?, last_sync_error=NULL WHERE id=?', db.nowStr(), h.id);
      return { skipped: true, reason: 'no_newer_quote', quote_date: quoteDate, pnl_cents: 0, txn_id: null };
    }

    // 手工覆盖同日净值时，先软删该日旧盈亏流水，避免重复累计余额
    if (existing && source === 'manual' && existing.transaction_id) {
      txn.softDelete(existing.transaction_id, lid);
    }

    const prevQuoteRow = db.get(
      'SELECT price FROM investment_quotes WHERE holding_id = ? AND quote_date < ? ORDER BY quote_date DESC LIMIT 1',
      h.id, quoteDate
    );
    const prevPrice = prevQuoteRow
      ? Number(prevQuoteRow.price)
      : (h.last_price != null && (!h.last_price_date || h.last_price_date < quoteDate)
        ? Number(h.last_price)
        : (quote.prev_price != null ? Number(quote.prev_price) : null));

    const shares = Number(h.shares || 0);
    let pnlCents = 0;
    if (shares > 0) {
      if (mode === 'mmf') {
        pnlCents = Math.round((shares / 10000) * price * 100);
      } else if (prevPrice !== null && prevPrice > 0) {
        pnlCents = Math.round(shares * (price - prevPrice) * 100);
      }
    }

    const changePct = quote.change_pct != null
      ? Number(quote.change_pct)
      : (mode === 'nav' && prevPrice > 0 ? Math.round(((price - prevPrice) / prevPrice) * 10000) / 100 : null);

    let txnId = null;
    if (pnlCents !== 0 && shares > 0) {
      const pctText = changePct != null ? `（${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%）` : '';
      const priceText = mode === 'mmf'
        ? `万份收益 ${price.toFixed(4)}`
        : `净值 ${prevPrice != null ? prevPrice.toFixed(4) + ' → ' : ''}${price.toFixed(4)}${pctText}`;
      txnId = txn.createTransaction(lid, userId, {
        type: 'invest_pnl',
        amount_cents: pnlCents,
        currency: h.currency,
        account_id: h.account_id,
        txn_date: quoteDate,
        merchant: `${h.name} (${h.code})`,
        note: `${priceText} · 持仓 ${shares} 份`,
        source: 'investment_pnl',
      }, { channel: 'investment' });
    }

    const now = db.nowStr();
    if (existing) {
      db.run(
        `UPDATE investment_quotes SET price=?, prev_price=?, change_pct=?, shares_snapshot=?, pnl_cents=?, transaction_id=?, source=?, created_at=?
         WHERE id=?`,
        price, prevPrice, changePct, shares, pnlCents, txnId, source, now, existing.id
      );
    } else {
      db.run(
        `INSERT INTO investment_quotes
         (ledger_id, holding_id, quote_date, price, prev_price, change_pct, shares_snapshot, pnl_cents, transaction_id, source, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        lid, h.id, quoteDate, price, prevPrice, changePct, shares, pnlCents, txnId, source, now
      );
    }

    const latestAfter = db.get(
      'SELECT quote_date, price, pnl_cents FROM investment_quotes WHERE holding_id = ? ORDER BY quote_date DESC LIMIT 1',
      h.id
    );
    const nextName = quote.name && h.name === `${quotes.MARKET_MAP[h.market]?.label || h.market} ${h.code}` ? quote.name.slice(0, 50) : h.name;
    db.run(
      `UPDATE investment_holdings SET name=?, valuation_mode=?, last_price=?, last_price_date=?, last_pnl_cents=?, last_sync_at=?, last_sync_error=NULL, updated_at=?
       WHERE id=?`,
      nextName, mode, latestAfter ? Number(latestAfter.price) : price,
      latestAfter ? latestAfter.quote_date : quoteDate,
      latestAfter ? Number(latestAfter.pnl_cents || 0) : pnlCents,
      now, now, h.id
    );

    return {
      skipped: false,
      quote_date: quoteDate,
      price,
      prev_price: prevPrice,
      change_pct: changePct,
      pnl_cents: pnlCents,
      txn_id: txnId,
    };
  });
}

async function syncHolding(ledgerId, userId, holdingId, { fetcher = fetch } = {}) {
  const lid = Number(ledgerId);
  const h = db.get('SELECT * FROM investment_holdings WHERE id = ? AND ledger_id = ? AND is_archived = 0', Number(holdingId), lid);
  if (!h) throw new Error('持仓不存在');
  if (h.market === 'manual') return { holding_id: h.id, code: h.code, skipped: true, reason: 'manual_holding' };
  try {
    const q = await quotes.fetchQuote(h.market, h.code, { fetcher });
    if (!q) return { holding_id: h.id, code: h.code, skipped: true, reason: 'no_quote' };
    const res = applyQuote(lid, userId, h.id, q, { source: 'auto' });
    return { holding_id: h.id, code: h.code, name: h.name, ...res };
  } catch (e) {
    db.run('UPDATE investment_holdings SET last_sync_at=?, last_sync_error=? WHERE id=?', db.nowStr(), String(e.message || e).slice(0, 180), h.id);
    return { holding_id: h.id, code: h.code, name: h.name, error: e.message || String(e) };
  }
}

async function syncLedger(ledgerId, userId, { accountId = null, holdingId = null, fetcher = fetch } = {}) {
  const lid = Number(ledgerId);
  if (holdingId) {
    const one = await syncHolding(lid, userId, holdingId, { fetcher });
    return { total: 1, updated: !one.skipped && !one.error ? 1 : 0, skipped: one.skipped ? 1 : 0, failed: one.error ? 1 : 0, results: [one] };
  }
  const params = [lid];
  let sql = `SELECT h.id FROM investment_holdings h
             JOIN accounts a ON a.id = h.account_id AND a.ledger_id = h.ledger_id
             WHERE h.ledger_id = ? AND h.is_archived = 0 AND a.is_archived = 0 AND h.market <> 'manual'`;
  if (accountId) { sql += ' AND h.account_id = ?'; params.push(Number(accountId)); }
  const rows = db.all(sql + ' ORDER BY h.id', ...params);
  const results = [];
  let updated = 0, skipped = 0, failed = 0;
  for (const row of rows) {
    const r = await syncHolding(lid, userId, row.id, { fetcher });
    results.push(r);
    if (r.error) failed++;
    else if (r.skipped) skipped++;
    else updated++;
  }
  return { total: rows.length, updated, skipped, failed, results };
}

/**
 * 定时任务：每天 00:15 之后自动拉取所有启用 auto_sync 的持仓净值并幂等生成日盈亏账单。
 * - 按 (holding_id, quote_date) 幂等去重，周末/节假日/未出净值自动跳过；
 * - 间隔 4 小时防高频重抓（00:15 覆盖公募基金/A股/港股，05:30+ 覆盖美股收盘，午后覆盖 QDII 延迟净值）。
 */
async function runScheduledSync({ now = new Date(), fetcher = fetch, forceWindow = false } = {}) {
  const mins = now.getHours() * 60 + now.getMinutes();
  if (!forceWindow && mins < 15) return { checked: 0, updated: 0, failed: 0, skippedWindow: true };

  const auth = require('./auth');
  const today = db.todayStr();
  const rows = db.all(
    `SELECT h.id, h.ledger_id, h.last_sync_at, h.last_price_date
     FROM investment_holdings h
     JOIN accounts a ON a.id = h.account_id AND a.ledger_id = h.ledger_id
     JOIN ledgers l ON l.id = h.ledger_id
     WHERE h.is_archived = 0 AND a.is_archived = 0 AND l.is_archived = 0
       AND h.auto_sync = 1 AND h.market <> 'manual' AND h.shares > 0`
  );
  let checked = 0, updated = 0, failed = 0;
  const byLedgerUpdated = new Map();
  const cutoffMs = now.getTime() - 4 * 3600 * 1000;

  for (const row of rows) {
    if (!forceWindow && row.last_sync_at) {
      const lastMs = Date.parse(String(row.last_sync_at).replace(' ', 'T'));
      if (Number.isFinite(lastMs) && lastMs > cutoffMs && String(row.last_sync_at).slice(0, 10) === today) continue;
    }
    const writers = auth.ledgerWriterIds(row.ledger_id);
    const uid = writers[0];
    if (!uid) continue;
    checked++;
    const res = await syncHolding(row.ledger_id, uid, row.id, { fetcher });
    if (res.error) failed++;
    else if (!res.skipped) {
      updated++;
      const list = byLedgerUpdated.get(row.ledger_id) || [];
      list.push(res);
      byLedgerUpdated.set(row.ledger_id, list);
    }
  }

  for (const [lid, list] of byLedgerUpdated.entries()) {
    const key = `invest-sync:${lid}:${today}:${list.map((x) => `${x.holding_id}@${x.quote_date}`).sort().join(',')}`;
    if (auth.alreadyNotified(key)) continue;
    const summaryText = list.slice(0, 4).map((x) => `${x.name} ${x.pnl_cents >= 0 ? '+' : ''}${(x.pnl_cents / 100).toFixed(2)}`).join('；');
    for (const uid of auth.ledgerWriterIds(lid)) {
      auth.notify(uid, {
        kind: 'info',
        ledgerId: lid,
        eventType: 'investment_pnl',
        title: `投资日盈亏已同步（${list.length} 只标的）`,
        body: `${summaryText}${list.length > 4 ? ' 等' : ''} |${key}`,
        link: '/investments',
      });
    }
  }
  return { checked, updated, failed };
}

function deleteHolding(ledgerId, holdingId) {
  const lid = Number(ledgerId);
  const h = db.get('SELECT * FROM investment_holdings WHERE id = ? AND ledger_id = ?', Number(holdingId), lid);
  if (!h) throw new Error('持仓不存在');
  db.tx(() => {
    db.run('DELETE FROM investment_quotes WHERE holding_id = ? AND ledger_id = ?', h.id, lid);
    db.run('DELETE FROM investment_holdings WHERE id = ? AND ledger_id = ?', h.id, lid);
  });
  return { deleted: h.id, name: h.name };
}

module.exports = {
  MARKETS: quotes.MARKETS,
  MARKET_MAP: quotes.MARKET_MAP,
  portfolio,
  createHolding,
  updateHolding,
  tradeHolding,
  applyQuote,
  syncHolding,
  syncLedger,
  runScheduledSync,
  deleteHolding,
};
