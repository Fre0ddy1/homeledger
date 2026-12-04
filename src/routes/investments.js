'use strict';
/** 投资与证券/基金持仓：行情查询、自动/手动同步日盈亏、加减仓与手工净值 */
const express = require('express');
const auth = require('../lib/auth');
const fd = require('../lib/formdata');
const inv = require('../lib/investments');
const marketQuotes = require('../lib/market-quotes');
const { todayStr } = require('../db');

const router = express.Router();

function backUrl(req) {
  const aid = req.body?.back_account_id || req.query?.account_id;
  return aid && /^\d+$/.test(String(aid)) ? `/investments?account_id=${aid}` : '/investments';
}

router.get('/investments', auth.requireLogin, (req, res) => {
  const ledger = res.locals.ledger;
  if (!ledger) return res.redirect('/');
  const ledgerId = Number(ledger.id);
  const accountId = req.query.account_id && /^\d+$/.test(String(req.query.account_id)) ? Number(req.query.account_id) : null;
  const data = inv.portfolio(ledgerId, { accountId });
  const form = fd.txFormData(ledgerId, req.session.userId);
  const fundingAccounts = form.accounts.filter((a) => !['credit', 'credit_line', 'loan', 'payable', 'receivable', 'investment'].includes(a.type));
  res.render('investments', {
    title: '投资与持仓',
    activeNav: 'investments',
    ...data,
    selectedAccountId: accountId,
    markets: inv.MARKETS,
    fundingAccounts,
    today: todayStr(),
  });
});

/** 标的实时代码查询（供新增持仓表单一键带出名称、币种、最新净值与日期） */
router.get('/api/investments/lookup', auth.requireLogin, async (req, res) => {
  try {
    const market = String(req.query.market || 'cn_fund');
    const code = String(req.query.code || '').trim();
    if (market === 'manual') return res.json({ ok: true, quote: null });
    const quote = await marketQuotes.fetchQuote(market, code);
    res.json({ ok: true, quote });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || '查询失败' });
  }
});

router.post('/investments/holdings', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  try {
    const out = inv.createHolding(ledgerId, req.session.userId, req.body);
    auth.audit(req, 'investment.holding.create', { ledgerId, entity: 'investment', entityId: out.holding.id, detail: `${out.holding.code} ${out.holding.name}` });
    res.flash('success', `持仓「${out.holding.name}（${out.holding.code}）」已添加${out.txn_id ? '，并同步生成账单流水' : ''}`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

router.post('/investments/holdings/:id', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  try {
    const h = inv.updateHolding(ledgerId, Number(req.params.id), {
      ...req.body,
      auto_sync: req.body.auto_sync === '1' || req.body.auto_sync === 'true',
    });
    auth.audit(req, 'investment.holding.update', { ledgerId, entity: 'investment', entityId: h.id, detail: h.name });
    res.flash('success', `持仓「${h.name}」已更新`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

router.post('/investments/holdings/:id/trade', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  try {
    const out = inv.tradeHolding(ledgerId, req.session.userId, Number(req.params.id), req.body);
    auth.audit(req, 'investment.holding.trade', { ledgerId, entity: 'investment', entityId: out.holding.id, detail: req.body.side || 'buy' });
    res.flash('success', `${req.body.side === 'sell' ? '减仓卖出' : '加仓买入'}已记录，当前持有 ${out.holding.shares} 份`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

router.post('/investments/holdings/:id/quote', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  try {
    const r = inv.applyQuote(ledgerId, req.session.userId, Number(req.params.id), {
      quote_date: req.body.quote_date || todayStr(),
      price: req.body.price,
      valuation_mode: req.body.valuation_mode || undefined,
    }, { source: 'manual' });
    auth.audit(req, 'investment.holding.quote', { ledgerId, entity: 'investment', entityId: Number(req.params.id), detail: `${r.quote_date}@${r.price}` });
    res.flash('success', `已更新 ${r.quote_date} 净值 ${r.price}${r.txn_id ? `，已生成日盈亏账单（${r.pnl_cents >= 0 ? '+' : ''}${(r.pnl_cents / 100).toFixed(2)}）` : ''}`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

router.post('/investments/holdings/:id/sync', auth.requireLogin, auth.requireLedgerWrite, async (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  try {
    const r = await inv.syncHolding(ledgerId, req.session.userId, Number(req.params.id));
    if (r.error) res.flash('error', `同步失败：${r.error}`);
    else if (r.skipped) res.flash('info', `${r.name || r.code}：最新净值日期 ${r.quote_date || '无新数据'}，暂无需重复入账`);
    else res.flash('success', `${r.name} 已同步（${r.quote_date} 净值 ${r.price}，当日盈亏 ${r.pnl_cents >= 0 ? '+' : ''}${(r.pnl_cents / 100).toFixed(2)}）`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

router.post('/investments/sync', auth.requireLogin, auth.requireLedgerWrite, async (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const accountId = req.body.account_id && /^\d+$/.test(String(req.body.account_id)) ? Number(req.body.account_id) : null;
  try {
    const r = await inv.syncLedger(ledgerId, req.session.userId, { accountId });
    if (!r.total) res.flash('info', '当前没有可自动同步行情的持仓标的');
    else if (r.failed && !r.updated) res.flash('error', `同步完成：${r.failed} 只标的获取行情失败，请检查代码或网络`);
    else res.flash('success', `行情同步完成：新入账 ${r.updated} 只，无更新跳过 ${r.skipped} 只${r.failed ? `，失败 ${r.failed} 只` : ''}`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

router.post('/investments/holdings/:id/delete', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  try {
    const out = inv.deleteHolding(ledgerId, Number(req.params.id));
    auth.audit(req, 'investment.holding.delete', { ledgerId, entity: 'investment', entityId: out.deleted, detail: out.name });
    res.flash('success', `持仓「${out.name}」已移除（已生成的历史账单保留）`);
  } catch (e) {
    res.flash('error', e.message);
  }
  res.redirect(backUrl(req));
});

module.exports = router;
