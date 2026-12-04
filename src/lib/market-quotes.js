'use strict';
/**
 * 多市场行情抓取引擎（零外部依赖，支持离线注入 fetcher 供单测）
 * - cn_fund  ：中国公募基金（6 位代码，东方财富官方历史净值 + 货币基金万份收益自动识别）
 * - cn_stock ：A 股与场内 ETF（6 位代码，腾讯行情接口）
 * - hk_stock ：港股（4–5 位数字，腾讯行情接口，HKD）
 * - us_stock ：美股（字母代码，腾讯行情接口，USD）
 * - manual   ：手工自定义标的（理财/黄金等，不走公网）
 */

const MARKETS = [
  { key: 'cn_fund', label: '公募基金', currency: 'CNY', placeholder: '如 005827 / 110011' },
  { key: 'cn_stock', label: 'A股 / ETF', currency: 'CNY', placeholder: '如 600519 / 510300 / 159915' },
  { key: 'hk_stock', label: '港股', currency: 'HKD', placeholder: '如 00700 / 09988' },
  { key: 'us_stock', label: '美股', currency: 'USD', placeholder: '如 AAPL / NVDA / QQQ' },
  { key: 'manual', label: '手工理财 / 黄金', currency: 'CNY', placeholder: '如 AU9999 / LC001' },
];
const MARKET_MAP = Object.fromEntries(MARKETS.map((m) => [m.key, m]));
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeCode(market, rawCode) {
  const s = String(rawCode || '').trim().toUpperCase();
  if (!s) throw new Error('请填写证券或基金代码');
  if (market === 'cn_fund') {
    const digits = s.replace(/\D/g, '');
    if (!/^\d{6}$/.test(digits)) throw new Error('公募基金代码应为 6 位数字（例如 005827）');
    return digits;
  }
  if (market === 'cn_stock') {
    const m = s.match(/^(SH|SZ|BJ)?(\d{6})$/);
    if (!m) throw new Error('A 股 / ETF 代码应为 6 位数字（例如 600519 或 510300）');
    return m[2];
  }
  if (market === 'hk_stock') {
    const digits = s.replace(/^HK/i, '').replace(/\D/g, '');
    if (!/^\d{1,5}$/.test(digits)) throw new Error('港股代码应为 1–5 位数字（例如 00700）');
    return digits.padStart(5, '0');
  }
  if (market === 'us_stock') {
    const sym = s.replace(/^US/i, '').replace(/[^A-Z0-9.\-]/g, '');
    if (!/^[A-Z][A-Z0-9.\-]{0,11}$/.test(sym)) throw new Error('美股代码应为字母代码（例如 AAPL 或 BRK.B）');
    return sym;
  }
  const clean = s.replace(/[^A-Z0-9._\-]/g, '').slice(0, 24);
  if (!clean) throw new Error('自定义标的代码格式无效');
  return clean;
}

function cnStockSymbol(code) {
  const first = code[0];
  if (first === '5' || first === '6' || first === '9') return 'sh' + code;
  if (first === '4' || first === '8') return 'bj' + code;
  return 'sz' + code;
}

function parseQuoteDate(raw) {
  const s = String(raw || '').trim();
  const iso = s.match(/(\d{4})[\/\-](\d{2})[\/\-](\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return null;
}

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function fetchCnFund(code, fetcher) {
  let name = '';
  let isMoneyFund = false;
  try {
    const searchRes = await fetcher(
      `https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key=${encodeURIComponent(code)}`,
      { headers: { Referer: 'https://fund.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) }
    );
    if (searchRes.ok) {
      const sj = await searchRes.json();
      const match = (sj?.Datas || []).find((d) => String(d.CODE) === code) || sj?.Datas?.[0];
      if (match) {
        name = String(match.NAME || match.FundBaseInfo?.SHORTNAME || '').trim();
        const ftype = String(match.FundBaseInfo?.FTYPE || '');
        if (/货币|理财型/.test(ftype)) isMoneyFund = true;
      }
    }
  } catch { /* 名称查询失败不阻断净值拉取 */ }

  const navRes = await fetcher(
    `https://api.fund.eastmoney.com/f10/lsjz?fundCode=${encodeURIComponent(code)}&pageIndex=1&pageSize=2`,
    { headers: { Referer: 'https://fundf10.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) }
  );
  if (!navRes.ok) throw new Error(`基金净值接口返回 HTTP ${navRes.status}`);
  const navJson = await navRes.json();
  const list = navJson?.Data?.LSJZList;
  if (!Array.isArray(list) || !list.length) throw new Error(`未查询到基金 ${code} 的官方净值数据`);
  const latest = list[0];
  const prev = list[1] || null;
  const quoteDate = parseQuoteDate(latest.FSRQ);
  const price = numOrNull(latest.DWJZ);
  const prevPrice = prev ? numOrNull(prev.DWJZ) : null;
  const changePct = numOrNull(latest.JZZZL);
  if (!quoteDate || !DATE_RE.test(quoteDate) || price === null || price < 0) {
    throw new Error(`基金 ${code} 净值数据格式异常`);
  }
  // 货币基金兜底特征：JZZZL 恒为 0 且 DWJZ 与 LJJZ 差异显著（DWJZ 为万份收益，通常 < 3 且远小于 LJJZ 年化）
  const ljjz = numOrNull(latest.LJJZ);
  if (!isMoneyFund && latest.JZZZL === '0.00' && prev && prev.JZZZL === '0.00' && price < 5 && ljjz !== null && Math.abs(ljjz - price) > 0.05 && price < 2) {
    isMoneyFund = true;
  }
  return {
    market: 'cn_fund',
    code,
    name: name || `基金 ${code}`,
    currency: 'CNY',
    valuation_mode: isMoneyFund ? 'mmf' : 'nav',
    quote_date: quoteDate,
    price,
    prev_price: isMoneyFund ? null : prevPrice,
    change_pct: isMoneyFund ? null : changePct,
  };
}

async function fetchTencentStock(market, code, fetcher) {
  const symbol = market === 'cn_stock'
    ? cnStockSymbol(code)
    : market === 'hk_stock'
      ? 'hk' + code
      : 'us' + code;
  const res = await fetcher(`https://qt.gtimg.cn/q=${encodeURIComponent(symbol)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`证券行情接口返回 HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const text = new TextDecoder('gbk').decode(buf);
  const m = text.match(/="([^"]*)"/);
  if (!m || !m[1]) throw new Error(`未找到证券代码 ${code} 的行情数据`);
  const p = m[1].split('~');
  const name = String(p[1] || '').trim();
  const price = numOrNull(p[3]);
  const prevClose = numOrNull(p[4]);
  const quoteDate = parseQuoteDate(p[30]);
  const changePct = numOrNull(p[32]);
  if (!name || price === null || price <= 0 || !quoteDate) {
    throw new Error(`证券 ${code} 行情数据不完整或已退市`);
  }
  const currency = market === 'hk_stock' ? 'HKD' : market === 'us_stock' ? 'USD' : 'CNY';
  return {
    market,
    code,
    name,
    currency,
    valuation_mode: 'nav',
    quote_date: quoteDate,
    price,
    prev_price: prevClose && prevClose > 0 ? prevClose : null,
    change_pct: changePct,
  };
}

async function fetchQuote(market, rawCode, { fetcher = fetch } = {}) {
  if (!MARKET_MAP[market]) throw new Error('不支持的市场类型');
  const code = normalizeCode(market, rawCode);
  if (market === 'manual') return null;
  if (market === 'cn_fund') return fetchCnFund(code, fetcher);
  return fetchTencentStock(market, code, fetcher);
}

module.exports = {
  MARKETS,
  MARKET_MAP,
  normalizeCode,
  fetchQuote,
};
