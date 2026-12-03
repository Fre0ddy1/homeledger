'use strict';
/** 代码层安全加固回归：安全响应头、敏感点文件/扫洞路径快速拒扫、.dockerignore 隔离、Open API 未认证失败 IP 限流 */
const fs = require('node:fs');
const path = require('node:path');

const BASE = 'http://127.0.0.1:8099';
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ', name); }
  else { fail++; console.error('  FAIL ', name, detail || ''); }
}

(async () => {
  const ignoreText = fs.readFileSync(path.join(__dirname, '..', '.dockerignore'), 'utf8');
  const ignoreLines = ignoreText.split(/\r?\n/).map((s) => s.trim());
  check('.dockerignore 排除 .env 与 .env.*', ignoreLines.includes('.env') && ignoreLines.includes('.env.*'));

  for (const p of ['/healthz', '/login']) {
    const res = await fetch(BASE + p);
    check(`安全响应头存在 (${p})`,
      res.status === 200 &&
      res.headers.get('x-content-type-options') === 'nosniff' &&
      res.headers.get('x-frame-options') === 'DENY' &&
      res.headers.get('referrer-policy') === 'same-origin' &&
      res.headers.get('x-powered-by') === null,
      { status: res.status, cto: res.headers.get('x-content-type-options'), xfo: res.headers.get('x-frame-options'), rp: res.headers.get('referrer-policy'), xpb: res.headers.get('x-powered-by') }
    );
  }

  const probes = ['/.env', '/.env.staging', '/.git/config', '/.svn/entries', '/.DS_Store', '/wp-login.php', '/wp-admin/', '/xmlrpc.php', '/phpmyadmin'];
  for (const p of probes) {
    const res = await fetch(BASE + p);
    const text = await res.text();
    check(`扫描探针快速 404 纯文本拦截 (${p})`,
      res.status === 404 &&
      String(res.headers.get('content-type') || '').startsWith('text/plain') &&
      res.headers.get('cache-control') === 'no-store' &&
      text === 'Not Found',
      { status: res.status, ct: res.headers.get('content-type'), text: text.slice(0, 40) }
    );
  }

  const wellKnown = await fetch(BASE + '/.well-known/security.txt');
  check('/.well-known 不被误当作隐藏文件扫描拦截',
    wellKnown.status === 404 && String(wellKnown.headers.get('content-type') || '').includes('text/html'),
    { status: wellKnown.status, ct: wellKnown.headers.get('content-type') }
  );

  const attackerIp = '198.51.100.77';
  const otherIp = '198.51.100.88';
  let all401 = true;
  for (let i = 0; i < 30; i++) {
    const r = await fetch(BASE + '/api/open/ping', {
      headers: { Authorization: 'Bearer invalid-token-' + i, 'X-Forwarded-For': attackerIp },
    });
    if (r.status !== 401) { all401 = false; break; }
  }
  check('Open API 前 30 次无效令牌返回 401', all401);

  const locked = await fetch(BASE + '/api/open/ping', {
    headers: { Authorization: 'Bearer invalid-token-31', 'X-Forwarded-For': attackerIp },
  });
  const lockedBody = await locked.json();
  check('Open API 同一 IP 连续鉴权失败达阈值后触发 429 锁定',
    locked.status === 429 && Number(locked.headers.get('retry-after')) > 0 && lockedBody.ok === false && /鉴权失败次数过多/.test(lockedBody.error || ''),
    { status: locked.status, retryAfter: locked.headers.get('retry-after'), body: lockedBody }
  );

  const other = await fetch(BASE + '/api/open/ping', {
    headers: { Authorization: 'Bearer invalid-token-other', 'X-Forwarded-For': otherIp },
  });
  check('Open API 失败锁定按 IP 隔离，不误伤其他 IP', other.status === 401, { status: other.status });

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
