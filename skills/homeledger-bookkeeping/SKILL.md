---
name: homeledger-bookkeeping
description: 家账簿（HomeLedger）记账、亲友借钱、贷款与信用卡账单及还款管理。当用户发送账单截图、支付记录截图或口述消费（如"午饭花了 35"）时，调用家账簿开放 API 自动记账并汇报结果。适用于 Hermes Agent、OpenClaw / PicoClaw、Claude Code 等支持 SKILL.md（agentskills.io 标准）的 AI 助手。
---

# 家账簿自动记账技能

## 前置配置

需要两个环境变量（技能环境变量、助手配置文件或对话中告知均可）：

- `HOMELEDGER_URL`：家账簿地址，例如 `http://<NAS_IP>:5111`（NAS 局域网内可达）
- `HOMELEDGER_TOKEN`：API 令牌，在家账簿「设置 → 开放 API」中生成（`hl_` 开头）

两个变量缺一个时，先向用户询问，不要猜。

## 交易时间与账户辨识

- `date`（兼容`txn_date`）是交易发生日，格式`YYYY-MM-DD`，创建缺省为实例当天；`time`（兼容`txn_time`）是可选实际时刻，接受`HH:mm`或`HH:mm:ss`，保存后返回`txn_time`（`HH:mm:ss`或`null`）。建议使用`date/time`，不同时提交同义字段。
- 创建未提供时刻保留未知；普通交易局部更新省略`time/txn_time`保留原值，显式`null`或空串清除。非法日期或时刻会报错，不会自动改为今天。`created_at`是录入时间，不是交易发生时间，也不能由调用方改写。
- 遇到“今天/昨天”等相对日期，先用`GET /ping`返回的`today/server_time/timezone`核对实例日期与时区；`server_time`是实例本地时间字符串。不要拿机器人的本机日期或UTC日期替代。跨时区有歧义时先确认交易日期口径。
- 用户明确说“昨天18:35”时传对应`date`和`time:"18:35"`；只有“昨天午饭”“昨天下午”或截图没有钟点时，时刻留空，不猜12:00/15:00，不复制录入时刻。AI草稿中的`txn_time`也须有原文/截图依据。
- `GET /accounts`含`type/type_label/transaction_types`及信用账户汇总`credit_summary`；例如`debit/储蓄卡`、`credit/信用卡`、`credit_line/消费信用（花呗/白条）`。信用账户额外返回`used_cents/available_cents/utilization_pct/billing_mode/due_month_offset/next_due_date`。先辨别账户类型和可用交易类型，同名账户使用已核实的ID，不从名称或图标猜类型。
- 交易列表、recent和单笔详情返回`txn_date/txn_time/created_at`及`account_type/account_type_label`、`to_account_type/to_account_type_label`。转账分别说明两端类型；空账户不解释成现金。
- 创建/更新回执的`transaction`可直接核验交易时间和账户类型。AI批量回执只有IDs时按ID查询详情；未知时刻如实说未提供，不能用`created_at`替代。CSV导出含独立“时间”列，回导保留已知时刻，JSON导出保留`txn_time`。

## 部分代垫与回收

用 `POST /advances/:id/details` 编辑代垫账单。对象、商家、备注、自用消费分类、归属人、标签和预测标记在收齐后仍可改。更正金额、付款账户、日期、时刻或自用类型须传稳定的 `operation_key`，有有效回款时先撤销回款。全额代垫无消费分类。

查询账单列表、最近记录或单笔详情时，`advance.received_cents`为有效已收本金，`advance.remaining_cents=0`可直接报告“已收齐”；凑整收入不抵扣待收，撤销/恢复回款后重新查询进度。
只看代垫付款与回款可用 `GET /transactions?advance_related=1`，可叠加日期/账户等条件并分页，保持一次付款/实收的合并展示及真实收支汇总。

帮同事代买或同一付款包含个人消费时，先读 [代垫 API](references/finance-api.md#部分代垫与回收)。以付款总额和自用金额创建代垫组，不先把整笔记为消费再创建报销收入。回款使用 `/advances/:id/collect`；超额必须由用户明确确认是赠予凑整，才传 `excess_handling: "income"`，本金与差额自动拆分；普通 `reimburse` 是旧整笔报销，不能代替代垫核销。分摊 splits 仅备注，没有待收款或回收效果。查询消费与预算只计自用，资金流计实际扣款和回款，信用卡仍出完整付款账单。

网页即时手工新建默认成功保存时的实例当前时刻，可切换填写或未知；补记其他日期不自动填时刻。开放 API、AI 和导入仍保留未知：用户明确说“现在/刚发生”时可先读取 `/ping`，按实例时区传实际 date/time，并在重试中复用原参数；其他情况不复制处理时刻。未知时刻的历史流水按录入钟点辅助当日排序，该辅助值不是真实交易时刻。

## 借钱、贷款、信用卡与定期记账

用户提到借出、借入、收还款、车贷、房贷、信用卡账单、分期或还款时，先读 [金融与定期记账 API](references/finance-api.md)。这些场景不走普通消费自动入账：本金没有收支分类，金融付款须核对本金、费用、账户及已有流水。用户要求记录或核销不等于授权银行扣款，API只维护账本。

资金流分析API支持日均、笔均和可比期间，空基数为null；历史趋势可指定month，详见references/finance-api.md。

首页同屏展示资金进出与消费收支；报表默认资金流，可切换消费口径。询问可用资金变化时读cashflow，询问消费与预算时读consumption，回执说明口径；还款操作用金融API，不把还款标成第二份消费。

信用卡还款默认自动抵扣最早到期的已出账账单，余款后续出账自动抵扣；普通流程不需要confirm账单或传allocations。贷款正常还款可先读repayment-options的next_installment，再仅传实付总额；实付与计划不同须明确分项，不猜利息。手动指定账单仅用于用户明确要求的例外。

已有借款按稳定条目ID关联，不能按姓名自动合并。同一操作超时重试须复用同一个operation_key及相同参数；不能换key反复创建。付款有关联流水时，通过付款详情整体更正、撤销或恢复。

普通收支不得选 loan/receivable/payable 账户；信用卡（`credit`）与消费信用（`credit_line`，如花呗/京东白条/美团月付/抖音月付/微信分付）均可用于消费、退款等日常收支。普通转账两端不得选 credit/credit_line/loan/receivable/payable，信用卡、消费信用及贷款还款统一用金融还款 API（含随借随还 `billing_mode: "revolving"`）。先读 GET /accounts 的 transaction_types 选择账户；被拒绝时不换成普通支出或伪造来源重试。

余额调整、储蓄目标实际入账（`create_txn=true`，从 `from_account_id` 转入 `to_account_id`/目标储存账户 `type:"transfer"`，计入资金流「储蓄存入/取出」而不计消费支出）和批量报销等现有资金接口也可传`date/time`；只有计划/进度登记时不填实际时刻。返回交易时间是资金发生依据，关联已有来源时以公共服务的来源保护为准。

修改已有交易或金融付款时，日期不能清除：明确传空串或null日期会被拒绝，省略日期才保留原发生日。时刻可按上述规则独立清除。

## 工作流程

### 1. 用户发来账单/支付截图

把截图转为 dataURL（`data:image/png;base64,…`），调用：

```bash
curl -sS -X POST "$HOMELEDGER_URL/api/open/ai/bill" \
  -H "Authorization: Bearer $HOMELEDGER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"images":["<dataURL>"],"confirm":true}'
```

- `confirm: true` 表示识别后直接入库；若用户说"先给我看看"，改为 `confirm: false`，
  把返回的 `drafts`（每笔含 `type/txn_date/txn_time/amount_cents/merchant/note`）列给用户确认后再以 `confirm: true` 重发。
- 返回 `ok: true` 时，用 `created`（笔数）和 `warnings` 向用户汇报；`errors` 非空要如实转述。

**截图会自动存档**：`confirm: true` 入库时，家账簿会把本次图片一并保存到账本附件库，
并关联到这批记录上（一图一笔则一一对应，否则整组图挂在第一笔）。
响应里的 `images` 给出对应关系：

```json
{ "ok": true, "created": 1, "ids": [128],
  "images": [{ "id": 7, "path": "/api/open/attachments/7", "size": 42813, "txn_id": 128 }] }
```

- 想让 `confirm: false` 的草稿调用也留档，加 `"save_images": true`（默认不留档，避免试探性调用堆积无用图片）。
- 读取原图要用带令牌的 `GET $HOMELEDGER_URL/api/open/attachments/7`，其中接口路径取自 `images[].path`。凭证仅对所属账本成员可读。

### 2. 用户口述消费 / 粘贴账单文字

优先走 AI 识别（能自动归类）：

```bash
curl -sS -X POST "$HOMELEDGER_URL/api/open/ai/bill" \
  -H "Authorization: Bearer $HOMELEDGER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text":"昨天午饭 35 元，打车 26.5 元","confirm":true}'
```

一条明确简单的记录也可以直接记（更稳、更快）：

```bash
curl -sS -X POST "$HOMELEDGER_URL/api/open/transactions" \
  -H "Authorization: Bearer $HOMELEDGER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"type":"expense","amount":35,"category":"餐饮","account":"微信零钱","merchant":"面馆","note":"午饭","date":"2026-09-15"}'
```

**注意**：若家账簿尚未配置 AI 模型，`/ai/bill` 会退回内置规则引擎——应检查返回的草稿笔数与原文是否一致，不假设所有金额已被识别。此时应：
- 把多笔文本**拆成多条**，逐条走 `/transactions` 直记；或
- 在响应 `warnings` 提示下，引导用户到「设置 → AI 记账」配置视觉模型后再用截图/整段识别。

字段说明：
- `type`：`expense` 支出 / `income` 收入 / `transfer` 转账（也接受中文"支出/收入/转账"）
- `amount`：元（小数）；`category`：分类名，如"餐饮"、"交通/打车"（父/子分类）
- `account`：支付账户名，不存在会自动创建并在响应 `accounts_created` 里提示
- `date`：实际交易日期`YYYY-MM-DD`；可另传`time:"18:35"`，仅在用户确有明确时刻时填写，完整规则见上文“交易时间与账户辨识”。

### 3. 查询连通性与最近记录

```bash
# 连通性（含绑定账本、角色、today/server_time/timezone）
curl -sS "$HOMELEDGER_URL/api/open/ping" -H "Authorization: Bearer $HOMELEDGER_TOKEN"

# 按完整录入时间排序的最近 10 笔（含交易时刻、账户类型、images）
curl -sS "$HOMELEDGER_URL/api/open/transactions/recent?limit=10" -H "Authorization: Bearer $HOMELEDGER_TOKEN"
```

用户问「刚才那笔记上了吗」时，优先依据本次创建回执的`transaction`或返回ID查询详情。`/transactions/recent`按完整录入时间排序，包含刚补记的往日账；仍优先按本次返回ID核验，不能仅因前10条中没有就断言未入账，也不要凭记忆编造。

## 分类编辑、删除与恢复

内置分类与自建分类都可由当前账本的可写成员修改。先查询分类清单并按名称、收支类型及父级确认对象；不能把 `is_system: true` 当作只读标记。

- `GET /api/open/categories`：返回当前有效分类的扁平清单，含 `id/parent_id/path/kind/sort_order`；新记账从此清单选择。
- `GET /api/open/categories?show=deleted`：查询已删除分类；不要依赖此清单一定有 `path`，用名称、类型与父级 ID 识别。
- `POST /api/open/categories/:id`：修改名称、图标、颜色；已有二级分类可传 `parent_id` 调整到当前账本同类型、未删除的一级分类，例如 `{"parent_id":123}`。省略则保留父级；不支持升降层级，已删除分类或原一级须先恢复。保留分类身份与历史引用（首次内置修改按既有账本副本映射），历史一级汇总随之改变；返回的有效ID及父级可用GET分类清单核对。
- `POST /api/open/categories/reorder`：设置同一组的完整有效分类顺序。一级例如 `{"kind":"expense","ids":[12,11,13],"expected_ids":[11,12,13]}`（ID仅示意，必须来自GET）；二级再传 `parent_id`，ids为该父级下全部有效二级ID。先GET清单并按kind/parent_id分组，按期望顺序提交ids，同时传expected_ids（操作前的完整顺序）以避免覆盖其他页面更新；不能遗漏/重复/混入其他组或已删除ID。成员变化或提供的expected_ids过期返回400，重新获取；目标顺序已等于当前时重试仍成功。API省略expected_ids表示显式替换当前组顺序，界面始终携带该字段；只读返回403。相同顺序重复提交幂等。旧模板ID会映射当前账本副本，返回`ids`为有效ID；GET清单和记账选择顺序同步，报表排行仍按金额。
- `POST /api/open/categories/:id/delete`：软删除；历史账单与分类引用保留。删除一级分类会隐藏其子分类。
- `POST /api/open/categories/:id/restore`：恢复；子分类须先恢复父级。恢复父级不会撤销子分类各自的删除状态。

修改只影响令牌绑定的当前账本。服务会为共享内置分类建立当前账本副本，返回的 ID 可能变化；操作后重新查询清单，不跨账本复用缓存 ID。旧 ID 的对应由服务处理，不直接修改数据库。

仅在用户要求编辑、删除或恢复时执行对应操作；查到历史已删分类不代表可以自动恢复，也不要为绕过已删除状态另建同名分类。已有记录可以保留原已删分类，新建记录不能选用已删分类。依据响应结果汇报，不能仅凭 HTTP 请求已发送就称成功。

## 能力总览（v1.2.0+，除令牌管理与跨账本外全量开放）

权限随令牌走：**读取**=账本任意成员；**写入**=可写成员（member+）；**站点设置**=站点管理员。
被移出账本或账号禁用后令牌立即失效。频控：`/ai/bill` 10 次/分钟，其余 60 次/分钟。

### 查询（读）

| 接口 | 用途 |
| --- | --- |
| `GET /api/open/transactions?type=&kind=&category_id=&account_id=&month=&from=&to=&min=&max=&q=&sort=&page=&page_size=` | 明细筛选（支持关键词、时间区间、金额区间 `min/max` 或 `min_cents/max_cents`、分页，含每笔发生日期/时刻、录入时间、金额/分类/两端账户类型/标签/截图/退款进度 `refunded_cents`） |
| `GET /api/open/transactions/:id` | 单笔详情（含实际时间/录入时间、两端账户类型、分账、截图及退款元数据 `refunded_cents/refundable_cents/can_refund/refunds/refund_of`） |
| `GET /api/open/summary?from=&to=` | 区间收入/支出/结余 |
| `GET /api/open/reports/categories?kind=expense&from=&to=` | 分类构成（`top=分类名` 下钻二级） |
| `GET /api/open/reports/trend?months=6` | 近 N 月收支趋势；可选 month=YYYY-MM 指定截止月 |
| `GET /api/open/accounts` | 账户余额、净资产、信用额度汇总`credit_summary`及`type/type_label/transaction_types/used_cents/available_cents/utilization_pct/billing_mode/next_due_date` |
| `GET /api/open/categories` / `GET /api/open/tags` | 有效分类扁平清单、标签；分类可用 `show=deleted` 查询已删除项 |
| `GET /api/open/debts` / `GET /api/open/budgets` / `GET /api/open/goals` / `GET /api/open/subscriptions` / `GET /api/open/recurring` | 借钱台账 / 预算 / 目标 / 订阅 / 定期记账 |
| `GET /api/open/investments` / `GET /api/open/investments/lookup?market=&code=` | 投资账户持仓汇总（可按 `account_id` 筛选）与证券/基金代码实时行情查询（支持 `cn_fund`/`cn_stock`/`hk_stock`/`us_stock`/`manual`） |
| `GET /api/open/notifications` / `GET /api/open/notifications/rules` | 当前账号在绑定账本的通知 / 当天消费及信用卡提醒规则。订阅仍使用订阅自身的 `reminder_days` |
| `GET /api/open/settings` | 站点与 AI 配置（API Key 永不回显，只有 `api_key_set`） |

### 写入（可写成员）

| 接口 | 用途 |
| --- | --- |
| `POST /api/open/transactions` | 记一笔；`type` 支持 `transfer/lend/borrow/repay_receive/repay_pay`（转账、借出、借入、收还款，也接受中文）；`account`/`category` 按名称自动解析 |
| `POST /api/open/transactions/:id` | **修改一笔**——只传要改的字段，其余沿用（如 `{"amount":58,"note":"改备注"}`） |
| `POST /api/open/transactions/:id/delete` 或 `DELETE /api/open/transactions/:id` | **删除**（软删，可恢复） |
| `POST /api/open/transactions/:id/restore` | 恢复已删除记录 |
| `POST /api/open/transactions/:id/refund` | **支出退款（全额/部分）**——针对已确认普通支出/手续费生成关联 `refund` 流水（`refund_of_id`）；省略 `amount`/`amount_cents` 默认退还全部剩余可退金额，可自定义 `amount`/`amount_cents`、`date`/`time`、`account_id`/`account`（默认原账户）、外币 `settlement_amount`/`rate` 与 `note`；超额/重复/待确认/代垫与金融受控支出被拒，删除退款自动恢复可退额度 |
| `POST /api/open/transactions/bulk-delete` / `bulk-category` / `bulk-tag` / `bulk-reimburse` | 批量删除 / 改分类 / 加标签 / 报销入账（body: `ids` 数组；`bulk-reimburse`可传实际入账`date/time`） |
| `POST /api/open/accounts` / `:id` / `:id/archive` / `:id/delete` / `:id/adjust` | 账户增改停删；`type` 支持 `credit_line`（花呗/白条/月付/分付），可传 `logo_key`（42 个银行/平台品牌图标，如 `cmb`/`icbc`/`ccb`/`alipay`/`wechat`/`baitiao`/`jd_joy`/`hsbc`/`applepay`，空串清除自动匹配）/`credit_limit`/`initial_debt`（正数自动存为负债）/`billing_mode`（`statement`\|`revolving`）/`due_month_offset`（0同月/1次月）/`auto_enable_billing`；`adjust` 传 `actual_balance` 对齐余额 |
| `POST /api/open/categories` / `:id` / `:id/delete` / `:id/restore`；`POST /api/open/tags` / `:id/delete` | 内置/自建分类的增改、软删除与恢复（`icon` 同时支持 Emoji 与 48 个 Lucide 矢量图标 `svg:<key>` 如 `svg:coffee`/`svg:utensils`）；标签管理 |
| `POST /api/open/debts`（`create_txn:true` 同时记借出/借入流水）/ `:id/settle`（收还款，缺省金额=全部余额）/ `:id/delete` / `:id/restore` / `:id/link` | 借钱台账（完整参数见金融参考） |
| `POST /api/open/budgets` / `:id` / `:id/toggle` / `:id/delete` | 预算管理 |
| `POST /api/open/notifications/rules/daily` / `/rules/cards/:id` | 账本管理员保存当天消费预警（`budget_cents`、`alert_pct`、`enabled`、`scope`、`timezone`）或信用卡提醒（`closing_days`、`repayment_days`、`send_time`、`timezone`）。个人推送渠道及凭据在网页设置管理 |
| `POST /api/open/goals` / `:id/deposit`（`amount` 负数为取出；`create_txn:true` 须传不同 `from_account_id` 与 `to_account_id`/目标已绑定账户，生成双账户 `transfer` 流水计入资金流出/流入而不计消费）/ `:id/delete` | 储蓄目标 |
| `POST /api/open/subscriptions` / `:id` / `:id/charge` / `:id/skip` / `:id/toggle` / `:id/cancel` / `:id/delete` | 订阅扣费全生命周期 |
| `POST /api/open/recurring` / `:id`（编辑规则并保留历史执行记录）/ `:id/run` / `:id/toggle` / `:id/delete` | 定期记账（`auto_post:true` 到期自动记账；执行须传`scheduled_date=next_run_at`，重试复用同一期日期） |
| `POST /api/open/investments/holdings` / `:id` / `:id/trade` / `:id/quote` / `:id/delete`；`POST /api/open/investments/sync` | 投资持仓增改删、加仓/减仓交易、手工登记净值与立即同步行情；每日 00:15 后自动拉取净值并按 `(holding_id, quote_date)` 幂等生成 `type: "invest_pnl"` 日盈亏账单（更新投资账户余额与净资产，不计消费/预算与日常现金流） |
| `POST /api/open/auth/login`（免令牌，用户名+密码换发 `hlm_` 移动端设备令牌）/ `POST /api/open/auth/logout`（吊销当前设备令牌）/ `GET /api/open/ledgers` | 移动端多账本设备登录与切换；仅 `token_scope="mobile"` 设备令牌可通过请求头 `X-Ledger-Id` 在本人有成员权限的账本间切换，传统单账本 API Key 严格忽略 `X-Ledger-Id` |
| `GET /api/open/calendar`（`?month=YYYY-MM&date=YYYY-MM-DD`）/ `GET /api/open/annual`（`?year=YYYY`）/ `GET /api/open/meta/icons` | 记账日历月度汇总与每日明细、年度消费账单汇总、42 个银行 Logo 与分类 SVG 图标元数据；`POST /api/open/transactions` 另支持可选 `client_dedup_key` 幂等防重（弱网重试不重复入账，返回 `deduplicated:true`） |

### 站点设置（仅站点管理员令牌）

| 接口 | 用途 |
| --- | --- |
| `POST /api/open/settings/site` | 站点名称、本位币、注册开关、登录失败上限 |
| `POST /api/open/settings/ai` | AI 接口/模型/视觉开关/超时；`api_key` 只能设置或 `clear_api_key:true` 清除，**永远读不到明文** |
| `POST /api/open/settings/ai/test` | 测试模型连通 |
| `GET /api/open/ai/models`（可带 `?base_url=` 与 `X-AI-API-Key` 头） | 拉取模型清单（`vision` 标注能否读图） |

## 汇报格式

记账成功后向用户简要汇报，并在补记或用户指定钟点时注明返回的实际交易日期/时刻及账户类型；时刻未知就省略钟点或标明未提供。例如：

> ✅ 已记 2 笔：餐饮/午餐 ¥35.00（微信零钱）、交通/打车 ¥26.50（微信零钱），来自截图识别。

识别失败或 AI 未配置时，把接口返回的 `error` / `warnings` **原样**转述给用户，
不要自行下结论说「模型不支持图片」——先看 `warnings` 具体是哪一种：

| `warnings` 现象 | 原因 | 让用户做什么 |
| --- | --- | --- |
| `模型返回 429：该模型当前访问量过大` | 免费视觉模型高峰限流 | 「设置 → AI 记账」点**获取可用模型**，换成列表里带 ✅ 的另一个模型并保存 |
| `模型返回 400：… type 参数非法，取值范围 ['text']` | 当前配的是纯文本模型（如 `glm-4.7-flash`） | 同上：用「获取可用模型」换成标 ✅ 可读图的模型 |
| `当前模型未开启视觉能力，无法读取截图内容` | 设置页「模型支持图片（视觉）」没勾 | 勾选后保存 |
| `尚未配置 AI 模型…` | 没配模型 | 填接口地址与 API Key → 点「获取可用模型」选一个 → 点「测试连接」 |

**「获取可用模型」**在家账簿「设置 → AI 记账」的模型名称旁边：读取该接口的模型清单，
能读图的标 ✅，选中即自动填入并联动勾选视觉开关。模型名也可以手动填写，不限于清单。
