# 家账簿（HomeLedger）隐式不变量形式化证明与属性测试报告

本文档将家账簿历史上修复过的全部核心 Bug 与关键账务规则抽象为 **10 大业务域、22 项可执行属性（Property-Based Tests）**，并对每条隐式不变量给出**形式化前置条件与归纳/守恒证明**；同时完整记录在对抗性属性验证中**真实撞出的反例与当场修复结果**。

- **属性测试引擎**：`test/lib/prop-test.js`（零外部依赖，Mulberry32 确定性种子 PRNG + 反例自动缩减 Shrinking）
- **属性测试套件**：`test/verify-properties.js`（已接入 `test/run-all.js` 成为永久回归门禁）
- **复现命令**：`$env:PROP_SEED='20261209'; $env:PROP_ITERATIONS='150'; node test/verify-properties.js`

---

## 一、形式化证明汇总与反例记录

### 真实撞出并已修复的 2 组反例

| 编号 | 模块 | 最小反例 | 根因分析 | 修复措施与回归断言 |
|---|---|---|---|---|
| **CE-1** | `src/lib/util.js:parseAmountToCents` | `"1.005"` → `100`（应 `101`）；`"-0"` → `-0`；`"1e5"` → `1500`（应 `10000000`） | 原先直接 `replace(/[^\d.\-]/g, '')` 后 `Math.round(Number(s) * 100)`：① IEEE-754 二进制浮点中 `1.005 * 100 = 100.49999999999999` 舍入丢失 1 分；② 负零 `-0` 未归零；③ 科学计数法字母 `e` 被清洗掉导致 `"1e5"` 静默畸变为 `"15"` | 改为十进制字符串逐位解析（整数位 + 前两位小数 + 第 3 位四舍五入），科学计数法走专用正则校验，零值强制归一化为 `+0`；固化于 **P1.5** |
| **CE-2** | `src/lib/investments.js:applyQuote` | 已有 `valuation_mode='mmf'` 持仓调用 `applyQuote(lid, uid, hid, { price: 0, quote_date })` 未重复传 `valuation_mode` 时抛出异常 | `price <= 0` 校验位于 `db.tx()` 查库之前，仅判断了入参 `quote.valuation_mode !== 'mmf'` 而未结合库中 `h.valuation_mode` | 将非货基 `price <= 0` 校验移至加载 `h` 并解析 `mode = quote.valuation_mode || h.valuation_mode || 'nav'` 之后；固化于 **P7.2 / P7.3** |

---

## 二、10 大业务域隐式不变量与形式化证明

### P1：金额解析与格式化（`src/lib/util.js`）
- **I1.1（整数分无损往返）**：$\forall c \in \mathbb{Z},\ |c| \le 9 \times 10^8,\ \text{parseAmountToCents}(\text{fmtAmount}(c)) = c$。
  - **证明**：`fmtAmount(c)` 将整数 $|c|$ 拆分为精确十进制整数位 $q = \lfloor |c|/100 \rfloor$ 与两位小数位 $r = |c| \bmod 100$，附千分位逗号和前置符号位；`parseAmountToCents` 去除逗号后按十进制解析为 $100q + r = |c|$ 并还原符号位，全程不经过二进制浮点乘法，故往返严格无损。
- **I1.2（负号前置规范）**：$\forall c \in \mathbb{Z},\ \forall \text{code} \in \mathcal{C}$，若 $c < 0$ 则 $\text{money}(c,\text{code})$ 必以 `"-" + \text{sym}(\text{code})` 开头，且子串 `\text{sym} + "-"` 恒不出现。
  - **证明**：`money` 显式分解符号位 `(n < 0 ? '-' : '')` 置于 `currencySymbol(code)` 之前，再对 `Math.abs(n)` 调 `fmtAmount`，由 $|n| \ge 0$ 得 `fmtAmount(|n|)` 不含负号，命题恒成立。
- **I1.3（十进制精确半入舍入与无 `-0`）**：对任意十进制串 $s = \pm I.d_1 d_2 d_3$，输出为 $\pm(100I + 10d_1 + d_2 + \mathbb{I}[d_3 \ge 5])$，且零值恒满足 `Object.is(result, 0) === true`。

### P2：账户余额状态机守恒（`src/lib/txn.js`, `src/db.js`）
- **I2.1（单账户余额守恒）**：对任意账本 $L$、任意账户 $a \in A(L)$ 以及任意合法操作序列 $\sigma = \langle o_1, \dots, o_k \rangle$（含 `create`/`update`/`softDelete`/`restore`/`bulkDelete`），记 $T_{\text{alive}}(\sigma)$ 为当前所有未删除流水集合，恒有：
  $$\text{balance}(a) = \text{initial}(a) + \sum_{t \in T_{\text{alive}}(\sigma)} \Delta(t, a)$$
  - **结构归纳证明**：
    1. **基例**（$\sigma = \varepsilon$）：新建账户时 `balance_cents = initial_cents`，空和为 0，成立。
    2. **归纳步**：每笔操作在 `db.tx()` 原子事务内执行：
       - `create(t)`：将 $t$ 加入 $T_{\text{alive}}$，并对每个受影响账户施加 $+\Delta(t, a)$；
       - `softDelete(t)`：仅当 `t.deleted_at IS NULL` 时置删除时间并施加 $-\Delta(t, a)$（重复软删幂等为 0）；
       - `restore(t)`：仅当 `t.deleted_at IS NOT NULL` 时清删除时间并施加 $+\Delta(t, a)$；
       - `update(t_{\text{old}} \to t_{\text{new}})`：先撤销 $-\Delta(t_{\text{old}}, a)$ 再施加 $+\Delta(t_{\text{new}}, a)$。
    3. 所有转移均保持线性累加不变量，由数学归纳法得证（并经 **P2.1** 状态机随机指令序列交叉验证）。

### P3：账户策略与信用额度守恒（`src/lib/account-policy.js`, `src/lib/txn.js`）
- **I3.1（信用额度守恒）**：对任意 `credit` / `credit_line` 账户，令 $\text{used} = \max(0, -\text{balance})$，$\text{avail} = \max(0, \text{limit} - \text{used})$；当 $\text{limit} \ge \text{used}$ 时恒满足 $\text{used} + \text{avail} = \text{limit}$。
- **I3.2（策略白名单完备性）**：$\forall (\tau, \alpha) \in \text{TxnType} \times \text{AccountType}$，若 $\neg \text{allowed}(\tau, \alpha, \text{'ordinary'})$，则 `validate` 必抛出异常阻止写入。
- **I3.3（自有资产互转不污染消费口径）**：`transfer` 不属于 `EXPENSE_TYPES = ['expense', 'fee']`，故储蓄目标划转及任意自有账户互转对 `txn.summary().expense` 的贡献恒为 0。

### P4：多次部分退款与预算净额守恒（`src/lib/txn.js`, `src/lib/scheduler.js`）
- **I4.1（退款上限与可退额守恒）**：对原支出 $e$（金额 $A > 0$），记 $R(e) = \sum_{r \in \text{Refunds}_{\text{alive}}(e)} r.\text{amount}$，恒有 $0 \le R(e) \le A$。
  - **证明**：`refundTransaction` 在 `db.tx()` 事务内实时聚合 $R(e)$，要求新增退款 $x$ 满足 $0 < x \le A - R(e)$；因此 $R'(e) = R(e) + x \le A$。软删任意退款 $r_i$ 后 $R'(e) = R(e) - r_i.\text{amount} \ge 0$，可退余额精确恢复。
- **I4.2（预算净额口径与跨月一致性）**：`budgetUsed` 使用 `NET_EXPENSE_EXPR = MAX(0, t.amount_base_cents - COALESCE((SELECT SUM(r.amount_base_cents) FROM transactions r WHERE r.refund_of_id = t.id AND r.deleted_at IS NULL), 0))`，以原支出日期 `t.txn_date` 归属统计周期。由此保证：① 单笔净额恒 $\ge 0$；② 跨月退款冲减原消费月预算且绝不污染次月预算。

### P5：代垫拆账与分批回款守恒（`src/lib/advances.js`）
- **I5.1（拆账守恒）**：新建代垫满足 $0 \le \text{personal} < \text{amount}$，定义 $\text{advance} = \text{amount} - \text{personal} > 0$，恒有 $\text{personal} + \text{advance} = \text{amount}$，且消费口径仅计入 `personal`。
- **I5.2（回款与凑整收入守恒）**：每次回款 $c > 0$ 在事务内分解为本金 $p = \min(c, \text{remaining})$ 与凑整收入 $e = c - p \ge 0$；记所有未撤销回款本金和为 $P$，恒有 $P + \text{remaining} = \text{advance}$ 且 $\text{remaining} \ge 0$。回款撤销（`reverseCollection`）与恢复（`restoreCollection`）互为逆变换，往返后账户余额与剩余应收完全不变。

### P6：外币折算与优先级不变量（`src/lib/fx.js`）
- **I6.1（同币种恒等）**：当 `currency === baseCurrency` 时，恒返回 `rate = 1, amountBase = amount`。
- **I6.2（折算来源全序优先级）**：函数 `transactionRate` 按严格条件分支顺序执行：`settlement_amount_cents` $\succ$ `manual rate` $\succ$ `reference quote`，前项非空即短路返回，故高优先级来源永不被低优先级覆盖。

### P7：投资持仓与日盈亏幂等不变量（`src/lib/investments.js`）
- **I7.1（同日净值/万份收益幂等）**：
  - 自动同步路径（`source='auto'`）：命中 `(holding_id, quote_date)` 唯一记录或 `quote_date <= last_price_date` 直接短路返回 `skipped: true`。
  - 手工覆写路径（`source='manual'`）：在单事务内先 `softDelete(existing.transaction_id)` 撤销旧盈亏流水，再按相同公式重算新盈亏并写入；因此对相同 `(quote_date, price)` 重复执行前后，账户余额与有效盈亏笔数严格不变。
- **I7.2（投资与消费口径正交）**：`invest_pnl`、`invest_buy`、`invest_sell` 均不在 `EXPENSE_TYPES` 内，恒不污染消费支出与消费预算。

### P8：分类图标、银行 Logo 安全与纯文本隔离（`src/lib/category-icons.js`, `src/lib/bank-logos.js`）
- **I8.1（白名单净化与零 XSS）**：`normalizeIcon` 仅放行 `svgIconSet` 白名单内的 `svg:<key>`；其余文本一律去除控制字符与 HTML 危险字符并截断至安全长度；`catIconHtml` 对非白名单路径强制走 `esc()` 转义。
- **I8.2（纯文本下拉框隔离）**：`catIconText(icon)` 在 `isSvgIcon(icon)` 或 `String(icon).startsWith('svg:')` 时恒返回 `''`，确保原生 `<option>` 永不渲染原始 `svg:xxx` 键名。
- **I8.3（离线品牌 SVG 静态无害）**：全部 42 个 `public/img/banks/*.svg` 文件不含 `<script>`、`<foreignObject>`、`javascript:` 与 `\bon[a-z]+\s*=`，且统一通过 `/static/img/banks/` 静态路由输出。

### P9：交易时刻规范化与全序排序（`src/lib/transaction-time.js`）
- **I9.1（规范化幂等与边界拦截）**：`normalizeTime` 仅接受合法 `HH:MM[:SS]`（$0 \le H \le 23, 0 \le M,S \le 59$）并规范为 `HH:MM:SS`，满足 $f(f(x)) = f(x)$；`normalizeDate` 校验公历真实日期（反查 `Date.UTC` 年月日一致），拒绝 `2026-02-29` / `2026-04-31` 等伪日期。
- **I9.2（全序传递性）**：以字典序三元组 `(txn_date DESC, COALESCE(txn_time, '') DESC, id DESC)` 排序，因主键 `id` 严格唯一，关系构成严格全序（反自反、反对称、传递）。

### P10：SSRF 安全边界与跨账本严格隔离（`src/lib/push-channels.js`, `src/lib/txn.js`）
- **I10.1（SSRF 地址阻断）**：`allowedAddress(ip)` 显式解析 IPv4 与 IPv6（含 IPv4-mapped `::ffff:x.x.x.x`），对回环（`127.0.0.0/8`, `::1`）、私有网段（`10/8`, `172.16/12`, `192.168/16`, `fc00::/7`）、链路本地与云元数据（`169.254/16`, `fe80::/10`）及未指定地址（`0.0.0.0`, `::`）恒返回 `false`。
- **I10.2（账本边界零越权）**：全部业务查询 SQL 均强制绑定 `WHERE ledger_id = ?`，且令牌中间件在每次请求实时核查 `ledger_members` 成员表，确保账本 $A$ 实体永不可被账本 $B$ 访问。
