'use strict';
/**
 * 回归：账户管理银行/平台品牌 Logo 图标（新增与已有）+ 清晰账户类型与模板分组
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

if (!process.env.DATA_DIR || path.resolve(process.env.DATA_DIR) === path.resolve('data')) {
  throw Error('仅允许隔离 DATA_DIR 运行');
}

const db = require('../src/db');
const bankLogos = require('../src/lib/bank-logos');
const catIcons = require('../src/lib/category-icons');
const categories = require('../src/lib/categories');
const u = require('../src/lib/util');

db.init();

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

const uid = db.get("SELECT id FROM users WHERE username='admin'").id;
const lid = Number(db.createDefaultLedger(uid, '银行图标回归账本'));

async function main() {
  // 1. 图标注册表、本地真实 SVG 文件完整性与自动/显式解析
  const svgLogos = bankLogos.LOGOS.filter((l) => l.img);
  const allSvgValid = svgLogos.every((l) => {
    const rel = l.img.replace(/^\/static\//, '');
    const fp = path.join(__dirname, '..', 'public', rel);
    if (!fs.existsSync(fp)) return false;
    const raw = fs.readFileSync(fp, 'utf8');
    return raw.includes('<svg') && !/<script|\bon[a-z]+\s*=|javascript:|<foreignObject/i.test(raw);
  });
  check('内置 42 个银行与平台品牌 Logo（含 40 个离线真实矢量 SVG，含京东白条/Joy/汇丰/卡组织且均存在安全）',
    bankLogos.LOGOS.length >= 40 && svgLogos.length >= 38 && allSvgValid &&
    bankLogos.LOGO_MAP.baitiao?.img === '/static/img/banks/baitiao.svg' &&
    bankLogos.LOGO_MAP.jd_joy?.img === '/static/img/banks/jd_joy.svg');
  check('已有账户按名称自动识别银行/平台 Logo',
    bankLogos.detectLogo({ name: '招商银行工资卡' })?.key === 'cmb' &&
    bankLogos.detectLogo({ name: '工商银行信用卡' })?.key === 'icbc' &&
    bankLogos.detectLogo({ name: '微信零钱' })?.key === 'wechat' &&
    bankLogos.detectLogo({ name: '支付宝花呗' })?.key === 'huabei' &&
    bankLogos.detectLogo({ name: '现金钱包' }) === null);
  check('显式 logo_key 优先级高于名称自动识别',
    u.accountBrand({ name: '家庭储蓄卡', type: 'debit', logo_key: 'ccb' }).logo?.key === 'ccb' &&
    u.accountBrand({ name: '招商银行联名卡', type: 'credit', logo_key: 'icbc' }).logo?.key === 'icbc');
  check('非法 logo_key 规范化为 null 防止脏值入库',
    bankLogos.normalizeLogoKey('invalid_bank_xxx') === null && bankLogos.normalizeLogoKey('CMB') === 'cmb');

  // 2. Open API 账户 logo_key 读写
  const token = 'hl_logo_' + crypto.randomBytes(8).toString('hex');
  db.run('INSERT INTO api_tokens(user_id,ledger_id,name,token_hash,token_tail,created_at) VALUES(?,?,?,?,?,?)',
    uid, lid, '银行Logo测试令牌', crypto.createHash('sha256').update(token).digest('hex'), 'logo', db.nowStr());

  async function api(p, body) {
    const res = await fetch('http://127.0.0.1:8099/api/open' + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  }

  const c1 = await api('/accounts', { name: '家庭主卡', type: 'debit', logo_key: 'cmb', institution: '招商银行' });
  const accId = c1.data?.id;
  check('Open API POST /accounts 支持保存 logo_key', c1.status === 200 && c1.data.logo_key === 'cmb' && accId > 0);

  const g1 = await api('/accounts');
  const found1 = (g1.data?.accounts || []).find((a) => Number(a.id) === Number(accId));
  check('Open API GET /accounts 返回 logo_key 与 logo_name', found1?.logo_key === 'cmb' && found1?.logo_name === '招商银行');

  const u1 = await api(`/accounts/${accId}`, { logo_key: 'ccb' });
  const g2 = await api('/accounts');
  const found2 = (g2.data?.accounts || []).find((a) => Number(a.id) === Number(accId));
  check('Open API POST /accounts/:id 支持更换已有账户 logo_key', u1.status === 200 && found2?.logo_key === 'ccb' && found2?.logo_name === '建设银行');

  const uClear = await api(`/accounts/${accId}`, { logo_key: '' });
  const g3 = await api('/accounts');
  const found3 = (g3.data?.accounts || []).find((a) => Number(a.id) === Number(accId));
  check('Open API POST /accounts/:id 传空串可清除显式 logo_key', uClear.status === 200 && found3?.logo_key === null);

  // 3. Web 端新增/编辑银行 Logo + 清晰账户类型与模板展示
  const jar = [];
  async function web(p, body) {
    const res = await fetch('http://127.0.0.1:8099' + p, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
        ...(jar.length ? { cookie: jar.join('; ') } : {}),
      },
      body: body ? new URLSearchParams(body).toString() : undefined,
    });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const s of sc) {
      const kv = s.split(';')[0];
      const k = kv.split('=')[0];
      const idx = jar.findIndex((x) => x.startsWith(k + '='));
      if (idx >= 0) jar[idx] = kv; else jar.push(kv);
    }
    return { status: res.status, text: await res.text() };
  }
  const csrfOf = (html) => /name="_csrf"\s+value="([^"]+)"/.exec(html)?.[1] || '';

  const lp = await web('/login');
  const lr = await web('/login', { _csrf: csrfOf(lp.text), username: 'admin', password: 'admin888' });
  check('Web 管理员登录成功', lr.status === 302);

  const dash = await web('/');
  await web('/ledgers/switch', { _csrf: csrfOf(dash.text), ledger_id: String(lid) });

  const accPage1 = await web('/accounts');
  const csrf = csrfOf(accPage1.text);
  check('Web /accounts 渲染清晰的资产/信用模板分组与账户类型说明条',
    accPage1.status === 200 &&
    accPage1.text.includes('快捷模板（资产账户）') &&
    accPage1.text.includes('快捷模板（信用与消费信贷）') &&
    accPage1.text.includes('快速切换账户类型') &&
    accPage1.text.includes('new-acc-type-banner') &&
    accPage1.text.includes('data-logo-picker'));

  const createWeb = await web('/accounts', {
    _csrf: csrf, name: '工资卡A', type: 'debit', icon: '🏦', logo_key: 'icbc', institution: '工商银行', initial_balance: '1000', currency: 'CNY', include_in_net: '1',
  });
  const createdRow = db.get("SELECT * FROM accounts WHERE ledger_id=? AND name='工资卡A'", lid);
  check('Web POST /accounts 保存银行 logo_key 成功', createWeb.status === 302 && createdRow?.logo_key === 'icbc');

  const editWeb = await web(`/accounts/${createdRow.id}`, {
    _csrf: csrf, name: '工资卡A', type: 'debit', icon: '🏦', logo_key: 'cmb', institution: '招商银行', initial_balance: '1000', currency: 'CNY', include_in_net: '1',
  });
  const editedRow = db.get('SELECT * FROM accounts WHERE id=?', createdRow.id);
  check('Web POST /accounts/:id 更新已有账户 logo_key 成功', editWeb.status === 302 && editedRow?.logo_key === 'cmb');

  const accPage2 = await web('/accounts');
  const svgRes = await fetch('http://127.0.0.1:8099/static/img/banks/cmb.svg');
  const jdRes = await fetch('http://127.0.0.1:8099/static/img/banks/baitiao.svg');
  const svgBody = await svgRes.text();
  const jdBody = await jdRes.text();
  check('Web /accounts 页面列表卡片与检视卡面已渲染真实静态银行 SVG Logo 且静态路径返回 200',
    accPage2.status === 200 && accPage2.text.includes('acc-squircle has-logo') &&
    accPage2.text.includes('/static/img/banks/cmb.svg') &&
    svgRes.status === 200 && svgBody.includes('<svg') &&
    jdRes.status === 200 && jdBody.includes('<svg'));

  // 4. 分类矢量 SVG 图标库（保留 Emoji + 48 个 Lucide SVG）
  const catSpriteRaw = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'partials', 'cat-icons.ejs'), 'utf8');
  const svgCatChoices = catIcons.groups.find((g) => g.key === 'svg')?.choices || [];
  check('分类图标库包含 48 个矢量 SVG 图标且全部在 cat-icons.ejs 存在对应 symbol',
    svgCatChoices.length === 48 && svgCatChoices.every((c) => catSpriteRaw.includes(`id="c-${c.svgKey}"`)));
  check('分类图标规范化支持 svg:graduation-cap 且拦截非法 svg:<script>',
    catIcons.normalizeIcon('svg:graduation-cap') === 'svg:graduation-cap' &&
    catIcons.normalizeIcon('svg:<script>') === '🏷️' &&
    u.catIconHtml('svg:coffee').includes('href="#c-coffee"') &&
    u.catIconText('svg:coffee') === '');

  const svgCatId = Number(categories.create(lid, { name: '矢量咖啡', kind: 'expense', icon: 'svg:coffee', color: '#0071e3' }));
  const svgCatRow = db.get('SELECT * FROM categories WHERE id=?', svgCatId);
  check('分类服务创建与保存 svg:coffee 图标不截断', svgCatRow?.icon === 'svg:coffee');

  const apiCat = await api('/categories', { name: '矢量出行', kind: 'expense', icon: 'svg:train-front', color: '#1677ff' });
  const apiCatRow = db.get('SELECT * FROM categories WHERE id=?', apiCat.data?.id);
  check('Open API 创建分类支持矢量 SVG 图标 svg:train-front', apiCat.status === 200 && apiCatRow?.icon === 'svg:train-front');

  const catPage = await web('/categories?kind=expense');
  check('Web /categories 页面渲染矢量 SVG 图标与矢量图标选择器分组，且下拉选项不透出 svg: 原文',
    catPage.status === 200 &&
    catPage.text.includes('href="#c-coffee"') &&
    catPage.text.includes('矢量 SVG 图标') &&
    !catPage.text.includes('>svg:coffee 矢量咖啡<'));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
