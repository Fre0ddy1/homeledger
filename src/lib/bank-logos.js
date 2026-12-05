'use strict';
/**
 * 银行与主流金融平台品牌 Logo 图标库（42 个 · 离线静态 SVG 资源，零外链依赖）
 * - 主流与地方银行（21 家）+ VISA / Mastercard / PayPal：cellier/bank-icon-cn（标准 24×24 方形行标）
 * - 京东 / 京东金融（Joy）：log-z/logos（官方矢量标）
 * - 银联：Wikimedia Commons（官方三色银联标）
 * - 支付宝 / 微信 / 美团 / 抖音 / 淘宝 / 汇丰 / Apple Pay / Google Pay / Wise / Revolut：simple-icons
 * - Amex / JCB / AlipayHK：elestyle/elepay-payment-logos
 * - 花呗 / 微信分付：高对比度 Apple 风格单字品牌徽标（无手绘失真）
 */

const LOGOS = [
  // ===================== 主流与地方银行（22 家） =====================
  {
    key: 'cmb', name: '招商银行', short: '招', group: 'bank',
    img: '/static/img/banks/cmb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#D4002A',
    grad: 'linear-gradient(145deg, #D91438 0%, #9E001F 100%)', passFg: '#FFFFFF',
    pattern: /招商|招行|招银|\bcmb\b/i,
  },
  {
    key: 'icbc', name: '工商银行', short: '工', group: 'bank',
    img: '/static/img/banks/icbc.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#C8161D',
    grad: 'linear-gradient(145deg, #D11F26 0%, #8E0C12 100%)', passFg: '#FFFFFF',
    pattern: /工商|工行|\bicbc\b/i,
  },
  {
    key: 'ccb', name: '建设银行', short: '建', group: 'bank',
    img: '/static/img/banks/ccb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#0066B3',
    grad: 'linear-gradient(145deg, #0074CC 0%, #004785 100%)', passFg: '#FFFFFF',
    pattern: /建设|建行|\bccb\b/i,
  },
  {
    key: 'abc', name: '农业银行', short: '农', group: 'bank',
    img: '/static/img/banks/abc.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#009966',
    grad: 'linear-gradient(145deg, #00A870 0%, #006B47 100%)', passFg: '#FFFFFF',
    pattern: /农业|农行|\babc\b/i,
  },
  {
    key: 'boc', name: '中国银行', short: '中', group: 'bank',
    img: '/static/img/banks/boc.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#A71E32',
    grad: 'linear-gradient(145deg, #B9243B 0%, #781222 100%)', passFg: '#FFFFFF',
    pattern: /中国银行|中行|\bboc\b(?!om)/i,
  },
  {
    key: 'bocom', name: '交通银行', short: '交', group: 'bank',
    img: '/static/img/banks/bocom.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#003B79',
    grad: 'linear-gradient(145deg, #004E9E 0%, #002752 100%)', passFg: '#FFFFFF',
    pattern: /交通|交行|\bbocom\b/i,
  },
  {
    key: 'psbc', name: '邮储银行', short: '邮', group: 'bank',
    img: '/static/img/banks/psbc.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#007A3D',
    grad: 'linear-gradient(145deg, #00914A 0%, #00572B 100%)', passFg: '#FFFFFF',
    pattern: /邮储|邮政|\bpsbc\b/i,
  },
  {
    key: 'citic', name: '中信银行', short: '信', group: 'bank',
    img: '/static/img/banks/citic.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#D7000F',
    grad: 'linear-gradient(145deg, #E21B28 0%, #99000A 100%)', passFg: '#FFFFFF',
    pattern: /中信|\bcitic\b/i,
  },
  {
    key: 'ceb', name: '光大银行', short: '光', group: 'bank',
    img: '/static/img/banks/ceb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#6A1B9A',
    grad: 'linear-gradient(145deg, #7E22CE 0%, #4C1D95 100%)', passFg: '#FFFFFF',
    pattern: /光大|\bceb\b/i,
  },
  {
    key: 'cib', name: '兴业银行', short: '兴', group: 'bank',
    img: '/static/img/banks/cib.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#004B97',
    grad: 'linear-gradient(145deg, #005EC0 0%, #003166 100%)', passFg: '#FFFFFF',
    pattern: /兴业|兴银|\bcib\b/i,
  },
  {
    key: 'spdb', name: '浦发银行', short: '浦', group: 'bank',
    img: '/static/img/banks/spdb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#00338D',
    grad: 'linear-gradient(145deg, #0B46B0 0%, #00215E 100%)', passFg: '#FFFFFF',
    pattern: /浦发|浦银|\bspdb\b/i,
  },
  {
    key: 'cmbc', name: '民生银行', short: '民', group: 'bank',
    img: '/static/img/banks/cmbc.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#007D65',
    grad: 'linear-gradient(145deg, #009477 0%, #005443 100%)', passFg: '#FFFFFF',
    pattern: /民生|\bcmbc\b/i,
  },
  {
    key: 'pingan', name: '平安银行', short: '平', group: 'bank',
    img: '/static/img/banks/pingan.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#EC5E24',
    grad: 'linear-gradient(145deg, #F46C32 0%, #C2410C 100%)', passFg: '#FFFFFF',
    pattern: /平安|\bpingan\b/i,
  },
  {
    key: 'cgb', name: '广发银行', short: '广', group: 'bank',
    img: '/static/img/banks/cgb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#C8102E',
    grad: 'linear-gradient(145deg, #D91B3A 0%, #8C081E 100%)', passFg: '#FFFFFF',
    pattern: /广发|\bcgb\b/i,
  },
  {
    key: 'hxb', name: '华夏银行', short: '华', group: 'bank',
    img: '/static/img/banks/hxb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#C4161C',
    grad: 'linear-gradient(145deg, #D62027 0%, #8A0D11 100%)', passFg: '#FFFFFF',
    pattern: /华夏|\bhxb\b/i,
  },
  {
    key: 'bjb', name: '北京银行', short: '京', group: 'bank',
    img: '/static/img/banks/bjb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#C8161D',
    grad: 'linear-gradient(145deg, #D9262D 0%, #8A0E13 100%)', passFg: '#FFFFFF',
    pattern: /北京银行|\bbjb\b/i,
  },
  {
    key: 'shb', name: '上海银行', short: '沪', group: 'bank',
    img: '/static/img/banks/shb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#004A98',
    grad: 'linear-gradient(145deg, #0D5EB5 0%, #002E61 100%)', passFg: '#FFFFFF',
    pattern: /上海银行|\bshb\b/i,
  },
  {
    key: 'czb', name: '浙商银行', short: '浙', group: 'bank',
    img: '/static/img/banks/czb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#B8860B',
    grad: 'linear-gradient(145deg, #C8962E 0%, #8A6114 100%)', passFg: '#FFFFFF',
    pattern: /浙商|\bczb\b/i,
  },
  {
    key: 'dalian', name: '大连银行', short: '连', group: 'bank',
    img: '/static/img/banks/dalian.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#B91C1C',
    grad: 'linear-gradient(145deg, #C82333 0%, #85121D 100%)', passFg: '#FFFFFF',
    pattern: /大连银行/i,
  },
  {
    key: 'jilin', name: '吉林银行', short: '吉', group: 'bank',
    img: '/static/img/banks/jilin.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#C8102E',
    grad: 'linear-gradient(145deg, #D61F3C 0%, #8F0E22 100%)', passFg: '#FFFFFF',
    pattern: /吉林银行/i,
  },
  {
    key: 'gzrcb', name: '广州农商银行', short: '农', group: 'bank',
    img: '/static/img/banks/gzrcb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#006837',
    grad: 'linear-gradient(145deg, #0E804A 0%, #004A27 100%)', passFg: '#FFFFFF',
    pattern: /广州农商|农商行|农村信用/i,
  },
  {
    key: 'hsbc', name: '汇丰银行 HSBC', short: '汇', group: 'bank',
    img: '/static/img/banks/hsbc.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#DB0011',
    grad: 'linear-gradient(145deg, #DB0011 0%, #8F000B 100%)', passFg: '#FFFFFF',
    pattern: /汇丰|\bhsbc\b/i,
  },

  // ===================== 支付与消费信用（10 个） =====================
  {
    key: 'alipay', name: '支付宝', short: '支', group: 'pay',
    img: '/static/img/banks/alipay.svg', mode: 'mono',
    bg: '#1677FF', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #1677FF 0%, #0958D9 100%)', passFg: '#FFFFFF',
    pattern: /支付宝|余额宝|蚂蚁|\balipay\b/i,
  },
  {
    key: 'wechat', name: '微信支付', short: '微', group: 'pay',
    img: '/static/img/banks/wechat.svg', mode: 'mono',
    bg: '#07C160', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #07C160 0%, #048F46 100%)', passFg: '#FFFFFF',
    pattern: /微信|零钱通|\bwechat\b/i,
  },
  {
    key: 'baitiao', name: '京东白条', short: '京', group: 'pay',
    img: '/static/img/banks/baitiao.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#E1251B',
    grad: 'linear-gradient(145deg, #E1251B 0%, #A3140D 100%)', passFg: '#FFFFFF',
    pattern: /白条|京东白条/i,
  },
  {
    key: 'jd_joy', name: '京东金融（Joy）', short: '京', group: 'pay',
    img: '/static/img/banks/jd_joy.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#E1251B',
    grad: 'linear-gradient(145deg, #DC2626 0%, #991B1B 100%)', passFg: '#FFFFFF',
    pattern: /京东金融|京东小金库|京东/i,
  },
  {
    key: 'huabei', name: '支付宝花呗', short: '花', group: 'pay',
    img: null, mode: 'char',
    bg: '#007AFF', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #007AFF 0%, #0055CC 100%)', passFg: '#FFFFFF',
    pattern: /花呗/i,
  },
  {
    key: 'fenfu', name: '微信分付', short: '分', group: 'pay',
    img: null, mode: 'char',
    bg: '#1B6B4C', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #1F7D59 0%, #114732 100%)', passFg: '#FFFFFF',
    pattern: /分付/i,
  },
  {
    key: 'meituan', name: '美团月付', short: '美', group: 'pay',
    img: '/static/img/banks/meituan.svg', mode: 'mono',
    bg: '#FFD100', fg: '#111113',
    grad: 'linear-gradient(145deg, #FBBF24 0%, #D97706 100%)', passFg: '#111113',
    pattern: /美团月付|美团金融|美团/i,
  },
  {
    key: 'douyin', name: '抖音月付', short: '抖', group: 'pay',
    img: '/static/img/banks/douyin.svg', mode: 'mono',
    bg: '#16161A', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #2A2A32 0%, #101014 100%)', passFg: '#FFFFFF',
    pattern: /抖音月付|抖音支付|抖音/i,
  },
  {
    key: 'taobao', name: '淘宝', short: '淘', group: 'pay',
    img: '/static/img/banks/taobao.svg', mode: 'mono',
    bg: '#FF5000', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #FF5B0F 0%, #CC3D00 100%)', passFg: '#FFFFFF',
    pattern: /淘宝|天猫|\btaobao\b/i,
  },
  {
    key: 'alipayhk', name: 'AlipayHK', short: '港', group: 'pay',
    img: '/static/img/banks/alipayhk.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#007AFF',
    grad: 'linear-gradient(145deg, #0088FF 0%, #0055CC 100%)', passFg: '#FFFFFF',
    pattern: /alipayhk|香港支付宝/i,
  },

  // ===================== 卡组织与国际钱包（10 个） =====================
  {
    key: 'unionpay', name: '银联 / 云闪付', short: '银', group: 'card',
    img: '/static/img/banks/unionpay.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#00447C',
    grad: 'linear-gradient(145deg, #0B5CA1 0%, #002C52 100%)', passFg: '#FFFFFF',
    pattern: /云闪付|银联|\bunionpay\b/i,
  },
  {
    key: 'visa', name: 'VISA', short: 'V', group: 'card',
    img: '/static/img/banks/visa.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#1A1F71',
    grad: 'linear-gradient(145deg, #1E3A8A 0%, #111C44 100%)', passFg: '#FFFFFF',
    pattern: /\bvisa\b/i,
  },
  {
    key: 'mastercard', name: 'Mastercard', short: 'M', group: 'card',
    img: '/static/img/banks/mastercard.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#EB001B',
    grad: 'linear-gradient(145deg, #27272A 0%, #121215 100%)', passFg: '#FFFFFF',
    pattern: /万事达|\bmastercard\b/i,
  },
  {
    key: 'amex', name: 'American Express', short: 'A', group: 'card',
    img: '/static/img/banks/amex.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#006FCF',
    grad: 'linear-gradient(145deg, #0077D9 0%, #004E94 100%)', passFg: '#FFFFFF',
    pattern: /运通|\bamex\b|american express/i,
  },
  {
    key: 'jcb', name: 'JCB', short: 'J', group: 'card',
    img: '/static/img/banks/jcb.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#0E4C96',
    grad: 'linear-gradient(145deg, #0E4C96 0%, #082F5E 100%)', passFg: '#FFFFFF',
    pattern: /\bjcb\b/i,
  },
  {
    key: 'applepay', name: 'Apple Pay', short: '', group: 'card',
    img: '/static/img/banks/applepay.svg', mode: 'mono',
    bg: '#111113', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #27272A 0%, #09090B 100%)', passFg: '#FFFFFF',
    pattern: /apple\s*pay/i,
  },
  {
    key: 'googlepay', name: 'Google Pay', short: 'G', group: 'card',
    img: '/static/img/banks/googlepay.svg', mode: 'mono',
    bg: '#1A73E8', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #1A73E8 0%, #124FA3 100%)', passFg: '#FFFFFF',
    pattern: /google\s*pay|gpay/i,
  },
  {
    key: 'paypal', name: 'PayPal', short: 'P', group: 'card',
    img: '/static/img/banks/paypal.svg', mode: 'color',
    bg: '#FFFFFF', fg: '#003087',
    grad: 'linear-gradient(145deg, #0070BA 0%, #003087 100%)', passFg: '#FFFFFF',
    pattern: /\bpaypal\b/i,
  },
  {
    key: 'wise', name: 'Wise', short: 'W', group: 'card',
    img: '/static/img/banks/wise.svg', mode: 'mono',
    bg: '#9FE870', fg: '#163300',
    grad: 'linear-gradient(145deg, #2E6F20 0%, #163300 100%)', passFg: '#FFFFFF',
    pattern: /\bwise\b|transferwise/i,
  },
  {
    key: 'revolut', name: 'Revolut', short: 'R', group: 'card',
    img: '/static/img/banks/revolut.svg', mode: 'mono',
    bg: '#191C1F', fg: '#FFFFFF',
    grad: 'linear-gradient(145deg, #2B3036 0%, #111316 100%)', passFg: '#FFFFFF',
    pattern: /\brevolut\b/i,
  },
];

const LOGO_MAP = Object.fromEntries(LOGOS.map((l) => [l.key, l]));

const LOGO_GROUPS = [
  { key: 'bank', label: '主流与地方银行（22 家）', items: LOGOS.filter((l) => l.group === 'bank') },
  { key: 'pay', label: '支付与消费信用（10 个）', items: LOGOS.filter((l) => l.group === 'pay') },
  { key: 'card', label: '卡组织与国际钱包（10 个）', items: LOGOS.filter((l) => l.group === 'card') },
];

const POPULAR_LOGO_KEYS = ['cmb', 'icbc', 'ccb', 'abc', 'boc', 'bocom', 'alipay', 'wechat', 'baitiao', 'unionpay'];

function getLogo(key) {
  if (!key) return null;
  return LOGO_MAP[String(key).trim().toLowerCase()] || null;
}

function normalizeLogoKey(key) {
  const found = getLogo(key);
  return found ? found.key : null;
}

/** 渲染单个 Logo 内部 HTML（仅来自静态白名单资源，无用户输入拼接） */
function renderInnerHtml(logo) {
  if (!logo) return '';
  if (logo.img) {
    return `<img class="bank-logo-img mode-${logo.mode}" src="${logo.img}" alt="" loading="lazy" decoding="async">`;
  }
  return `<span class="bank-logo-char">${logo.short}</span>`;
}

/** 根据账户显式 logo_key 或名称/机构关键词解析品牌 Logo */
function detectLogo(acc) {
  if (!acc) return null;
  if (typeof acc === 'object' && acc.logo_key) {
    const explicit = getLogo(acc.logo_key);
    if (explicit) return explicit;
  }
  const text = typeof acc === 'string'
    ? acc
    : `${acc.name || ''} ${acc.institution || ''}`;
  if (!text.trim()) return null;
  // 优先匹配更具体的子品牌（花呗/分付/白条/月付/AlipayHK），再匹配大平台与银行
  const priorityOrder = ['huabei', 'baitiao', 'jd_joy', 'fenfu', 'meituan', 'douyin', 'alipayhk'];
  for (const k of priorityOrder) {
    if (LOGO_MAP[k].pattern.test(text)) return LOGO_MAP[k];
  }
  for (const item of LOGOS) {
    if (priorityOrder.includes(item.key)) continue;
    if (item.pattern.test(text)) return item;
  }
  return null;
}

module.exports = {
  LOGOS,
  LOGO_MAP,
  LOGO_GROUPS,
  POPULAR_LOGO_KEYS,
  getLogo,
  normalizeLogoKey,
  renderInnerHtml,
  detectLogo,
};
