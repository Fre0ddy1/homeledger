# 家账簿 HomeLedger · 原生 Android 客户端

基于 **Kotlin + Jetpack Compose + Room + WorkManager + Retrofit** 构建的纯原生安卓客户端（**零 WebView**），内置低功耗后台支付通知实时自动记账管线。

## 核心能力

1. **全功能原生财务客户端**：
   - 总览（净资产 + 现金流/消费双口径 + 预算进度 + 最近流水）
   - 明细（搜索、类型筛选、部分/全额退款、删除、离线快速记账）
   - 账单日历（7 列月历收支热力网格 + 当日流水穿透）
   - 统计报表（消费口径 vs 现金流口径、原生 Canvas 6 个月收支趋势柱状图与分类占比）
   - 账户管理（资产/负债清晰分组、信用卡额度进度条、带类型徽章的新增模板）
   - 投资理财（实时估值、累计/日盈亏、一键同步净值）
   - 信贷与分期、预算/目标/订阅、人情借贷与代付报销
2. **后台实时支付通知自动记账（四关管线）**：
   - **第一关（隐私与噪声过滤器）**：本机拦截验证码、登录提醒、促销广告、快递与微信普通好友聊天，绝不上传服务端。
   - **第二关（多渠道本地解析 + 可选后端 AI）**：覆盖微信支付、支付宝、花呗、京东白条、云闪付及 18+ 主流银行 App 与银行动账短信；需要补充分类时限时 3 秒调服务端 `/api/open/ai/bill`（`confirm=false`），超时自动降级本地结果。
   - **第三关（60 秒跨通道滑动窗口去重）**：自动识别「微信支付 + 银行 App + 银行短信」同笔消费多通道提醒，避免重复记账；同步携带 `client_dedup_key` 由服务端兜底幂等。
   - **第四关（智能置信度分流）**：高置信常规收支自动入账并弹出「一键撤销」通知；转账/还款/退款/未知账户/低置信度/疑似重复统一进「待确认收件箱」一键核对或编辑。
3. **双地址网络切换与离线排队**：
   - 支持同时配置局域网内网地址与公网 HTTPS 地址，在家直连、外出无感切换。
   - 断网自动写入 Room `sync_queue`，联网后由 `WorkManager` 自动按序幂等提交。
4. **国产 ROM 后台保活向导**：
   - 覆盖小米 HyperOS / MIUI、华为 HarmonyOS / 荣耀 MagicOS、OPPO ColorOS、vivo OriginOS、三星 OneUI 及原生 Android，一键直达通知使用权、忽略电池优化与自启动管理页。

## 云端编译 APK（无需本机安装 Android SDK）

本项目已配置 `.github/workflows/android-build.yml`：
1. 推送 `android/**` 到 `main` 分支，或在 GitHub 仓库的 **Actions → Build HomeLedger Android APK** 点击 **Run workflow**；
2. 工作流会自动运行单元测试（`testDebugUnitTest`）、Lint 检查（`lintDebug`）并打包 Debug 与 Release APK；
3. 在构建详情页的 **Artifacts** 中直接下载 `HomeLedger-Android-APKs`（内含 `HomeLedger-Android-debug.apk` 可直接安装到安卓手机）。

如需对正式 Release APK 签名，可在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中配置：
- `ANDROID_KEYSTORE_BASE64`（keystore 文件的 Base64 编码）
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
