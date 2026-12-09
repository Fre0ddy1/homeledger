/**
 * 全量回归跑批：依次为每个 verify 套件起独立实例（干净数据目录），跑完即停。
 * 用法：node test/run-all.js
 * 约定：套件一律打 http://127.0.0.1:8099；本脚本负责实例生命周期，互不串数据。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const PORT = 8099;
const SUITE_TIMEOUT_MS = Math.max(1000, Number(process.env.RUN_ALL_TIMEOUT_MS) || 120000);
const SUITES = [
  'verify-about.js',
  'verify-startup.js',
  'verify-security-hardening.js',
  'verify-settings-admin.js',
  'verify-notification-push.js',
  'verify-ai-chat.js',
  'verify-ai-image.js',
  'verify-ai-attachments.js',
  'verify-ai-habit.js',
  'verify-model-list.js',
  'verify-subscriptions.js',
  'verify-budgets.js',
  'verify-forecast.js',
  'verify-annual.js',
  'verify-reports.js',
  'verify-dashboard.js',
  'verify-categories.js',
  'verify-borrowing.js',
  'verify-finance.js',
  'verify-finance-api.js',
  'verify-fx.js',
  'verify-advances.js',
  'verify-advance-rounding.js',
  'verify-advances-api.js',
  'verify-cashflow.js',
  'verify-account-policy.js',
  'verify-credit-line.js',
  'verify-simple-repayment.js',
  'verify-navigation.js',
  'verify-transactions.js',
  'verify-transaction-time.js',
  'verify-txn-detail.js',
  'verify-importers.js',
  'verify-ai-ask.js',
  'verify-ai-inputs.js',
  'verify-minimal.js',
  'verify-project-optimizations.js',
  'verify-investments.js',
  'verify-account-logos.js',
  'verify-properties.js',
  'verify-mobile-api.js',
];

function healthz(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    (function probe() {
      const req = http.get({ host: '127.0.0.1', port: PORT, path: '/healthz', timeout: 2000 }, (res) => {
        res.resume();
        res.statusCode === 200 ? resolve() : retry();
      });
      req.on('timeout', () => { req.destroy(); retry(); });
      req.on('error', retry);
      function retry() {
        if (Date.now() > deadline) return reject(new Error('healthz 超时'));
        setTimeout(probe, 300);
      }
    })();
  });
}

/** 等待端口真正空闲：旧实例的 SIGTERM 优雅关闭最多可耗时 3 秒，固定 sleep 会撞上 EADDRINUSE，
 *  新实例起不来时 healthz 会探到旧实例，套件就对着上一套件的数据跑了（表现为失败在套件间漂移）。 */
function waitPortFree(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    (function probe() {
      // timeout 必须设：半死实例（accept 后不响应）没有默认超时，promise 永不 settle 会卡死整个跑批
      const req = http.get({ host: '127.0.0.1', port: PORT, path: '/healthz', timeout: 2000 }, (res) => {
        res.resume();
        if (Date.now() > deadline) return reject(new Error(`端口 ${PORT} 始终被旧实例占用`));
        setTimeout(probe, 300);
      });
      req.on('timeout', () => {
        req.destroy();
        if (Date.now() > deadline) return reject(new Error(`端口 ${PORT} 始终被旧实例占用`));
        setTimeout(probe, 300);
      });
      req.on('error', () => resolve());
    })();
  });
}

function run(cmd, args, opts, timeoutMs = SUITE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let timedOut = false;
    let forceTimer = null;
    const timer = setTimeout(() => {
      timedOut = true;
      out += `\n[run-all] 套件执行超时（>${timeoutMs}ms），已终止子进程 PID=${p.pid}\n`;
      try { p.kill(); } catch {}
      forceTimer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 2000);
      forceTimer.unref();
    }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (err) => {
      clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      resolve({ code: 1, out: out + '\n' + err.message, timedOut });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      resolve({ code: timedOut ? 124 : code, out, timedOut });
    });
  });
}

(async () => {
  const results = [];
  // 上次跑批崩溃残留的实例同样会让第一个套件串数据，起跑前先确保端口空闲
  await waitPortFree();
  for (const suite of SUITES) {
    const dataDir = path.join(ROOT, 'data-verify-runall');
    fs.rmSync(dataDir, { recursive: true, force: true });
    let serverErr = '';
    const server = spawn(process.execPath, ['server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: dataDir, NODE_ENV: 'test' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    server.stderr.on('data', (d) => { if (serverErr.length < 2000) serverErr += d; });
    try {
      await healthz(15000);
      // DATA_DIR 必须同步传给套件进程：部分套件（如 ai-attachments）要读服务端的上传目录核对落盘文件
      const { code, out, timedOut } = await run(process.execPath, [path.join('test', suite)], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir } });
      if (code !== 0) console.error(`\n===== ${suite} ${timedOut ? '超时' : '失败'}（退出码 ${code}）完整输出 =====\n${out}`);
      const m = out.match(/(\d+)\s*通过\s*\/\s*(\d+)\s*失败/);
      results.push({ suite, ok: code === 0, pass: m ? Number(m[1]) : null, fail: m ? Number(m[2]) : null, tail: (timedOut ? 'TIMEOUT ' : '') + out.trim().split('\n').slice(-3).join(' | ') });
    } catch (e) {
      results.push({ suite, ok: false, pass: null, fail: null, tail: 'SERVER_FAIL ' + e.message + (serverErr ? ' | ' + serverErr.trim().split('\n').slice(-2).join(' ') : '') });
    } finally {
      const closed = new Promise((r) => server.exitCode !== null ? r() : server.once('close', r));
      server.kill();
      await Promise.race([closed, new Promise((r) => setTimeout(r, 5000))]);
      await waitPortFree();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }

  console.log('\n===== 全量回归汇总 =====');
  let totalPass = 0, totalFail = 0, bad = 0;
  for (const r of results) {
    const mark = r.ok ? 'GREEN' : 'RED  ';
    console.log(`${mark}  ${r.suite.padEnd(28)} ${r.pass ?? '-'} 通过 / ${r.fail ?? '-'} 失败${r.ok ? '' : '  << ' + r.tail}`);
    totalPass += r.pass || 0;
    totalFail += r.fail || 0;
    if (!r.ok) bad++;
  }
  console.log(`\n套件：${results.length - bad}/${results.length} 绿；断言合计：${totalPass} 通过 / ${totalFail} 失败`);
  process.exit(bad ? 1 : 0);
})();
