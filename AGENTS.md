# AGENTS.md

ZCode 及其他编码代理在本仓库的工作指引（自动加载）。本文件是**规则层入口**：只放"必须/禁止"短句与指针，
完整知识按需 Read，不在此复制——细节下沉文档层、规则上浮规则层，两层靠引用链串联。

## 必读地图（按此顺序）

1. 本文件 —— 项目概述 / 常用命令 / 架构要点 / 必须禁止短句
2. `docs/BOARD.md` —— **看板（执行视图）**：做到哪、下一步、什么押后了——回答「下一步」先看这里
3. `docs/README.md` —— 导航层：按任务场景找规则与方案
4. `docs/collaboration.md` —— 协作规则全文（环境基线 / 发版 / 批次流程 / 操作纪律）
5. `docs/ai-roadmap.md` —— AI 能力路线图 P1–P10（含当前进度与开放问题）
6. `docs/solutions/` —— 踩坑根因与方案（新踩坑先查这里）

## 项目概述

**家账簿 HomeLedger** —— 自托管家庭记账系统（sucraft-hub/homeledger 的 fork，yibohub 维护）。
纯后端 SSR：Express + EJS + SQLite（**Node ≥ 22.5 内置 `node:sqlite`**），运行时依赖仅 3 个，
零前端框架（原生 JS 渐进增强）。核心能力：全类型记账、预算/订阅/借贷、AI 截图/文本自动记账
（双引擎：OpenAI 兼容模型 + 规则兜底，含习惯记忆）、开放 API（Bearer 令牌，对接 Hermes/OpenClaw）。

## 常用命令

```bash
npm start                            # 起服务 :5111（数据 ./data；plain node 无 --watch，改码需重启）
npm run dev                          # --watch 模式
node test/run-all.js                 # 全量回归：套件以 run-all.js 为准，各自起独立实例 :8099
node test/selfcheck-static.js        # 静态自检
npm run preview:ui                  # 独立演示 :5112，数据 .tmp/data-ui-preview，不碰真实账本
node test/verify-ui-browser.cjs      # 可选浏览器验收：独立 :5113，安装与配置见 docs/ui-development.md
DATA_DIR=./data-demo node scripts/seed-demo.js   # 演示数据（独立目录，不碰真实数据）
```

## 架构要点（改码前 30 秒版）

- `server.js` 入口：会话（SQLite store）/ CSRF / 零依赖布局机制（res.render 两段渲染）/ 路由挂载；
  **openapi 挂在 CSRF 之前**（Bearer 不走会话），改中间件顺序勿动这条
- `src/db.js` 数据层：表结构以初始化与迁移代码为准、预编译语句缓存、可重入事务 `tx()`、余额重算引擎、`reopenDatabase`（备份热切换）
- `src/lib/`：auth（scrypt/限流双键/RBAC/审计/通知）、ai（双引擎识别 + 习惯记忆 + 臆造核验，见 solutions）、
  txn（记账核心，软删除）、subscriptions（月末锚点/2-29 钳制，改前读注释）、scheduler（每日 + 30 分钟兜底）
- `src/routes/openapi.js`：Bearer 令牌只存摘要、权限分层、分令牌频控、全量审计——安全语义勿放松
- `public/js/`：原生 JS 渐进增强，服务端数据进 DOM 一律过 `esc()`；静态资源缓存戳 = 版本+mtime
- 静态资源路由挂载在 **`/static`**（映射 `public/`）；所有页面引用 `public/` 下新增图片/SVG（如 `/static/img/banks/*.svg`）均须带 `/static/` 前缀并在回归中校验 HTTP 200
- UI 任务必读 `docs/ui-development.md`：`app.css` 基础组件 → `workspace.css` 页面约束/材质；三种 layout 均须保持资源缓存戳
- 借钱/金融改动必读 `docs/finance-development.md`；本金无分类，资金事实只来自账户/流水，核销及撤销恢复通过公共服务，禁止UI/API/导入手写SQL绕过关联保护
- 定期执行必须走 `src/lib/recurring.js` 的规则ID+计划日期幂等记录；金融到期只提醒，不自动代记真实还款
- 分类写入必须走 `src/lib/categories.js`，保留当前账本副本映射、软删除/恢复与历史引用；不得以 `is_system` 判定只读
- **版本三件套**：发版必须同步 `package.json` + `src/lib/about.js` CHANGELOG + `README.md` 更新记录

## 必须 / 禁止（短句）

**Git 与发版**
- 标签 = 发版：**只在维护者明确要求时**打/推 tag（触发 CI 构建发布 GHCR 镜像）；发镜像、改包可见性、NAS 切镜像逐项确认
- git 网络操作一律走 SSH（HTTPS 直连常被重置）；已推送的 main 历史不重写
- 功能提交走 分支 → PR → 独立审查 → 修复 P1 → 合并；维护者2026-11-11已授权测试和独立审查通过后直接合并main，无需再次询问；纯文档小改可直推 main
- **审查不看改动体量**：未经维护者授权的PR自建自合禁止；直推 main 的补丁也须补审——2026-10-12 两次以「改动小」跳审，其中一次漏审产物（insertBefore 徽标回归）靠维护者实测才暴露
- 提交信息中文：发版 `vX.Y.Z: 要点`，过程提交 `docs:` / `fix:` / `feat:` / `test:` 前缀

**质量**
- 每个业务功能配 `test/verify-*.js` 套件并登记 `run-all.js`；**全量套件全绿才算完成，数量以 run-all.js 为准**（Windows 本地也要绿）；**任何最后一次代码/模板微调后、提交推送前，必须重新执行 `node test/selfcheck-static.js` 与 `node test/run-all.js`，严禁复用改动前的旧测试结果**
- 内容卡片必须自然高度、按任务约束宽度；分类与标签自动换行，禁止为保持紧凑给普通内容添加内部纵向限高滚动
- 修改公共 UI 必须主动复核所有受影响页面与设置/编辑变体、明暗主题及移动断点；不能仅凭无溢出断言宣称视觉验收完成
- 全站 UI/UX 保持设计统一：同操作栏按钮须统一 `.btn` / `.btn-primary` / `.btn-danger` 风格与层级（禁混用无边框 `btn-ghost` 与内联改色）；禁止用裸 `<details><summary>` 小箭头一行字折叠承载核心功能，独立业务模块应以统一 `.card` 卡片直接呈现
- 分类与账户支持 Emoji 与矢量 SVG 双轨图标（`svg:<key>` / `logo_key`）：写入必须过静态白名单规范化防 XSS 与截断；HTML 展示用图标渲染辅助函数（`helpers.catIconHtml` / `bankLogos.renderInnerHtml`），`<select><option>` 与纯文本导出用纯文本辅助函数（`helpers.catIconText`），严禁将 `svg:xxx` 内部标识透出到原生下拉框或导出文本
- 开放 API 任何新增或变更（路由、参数、返回字段、权限边界）必须同步更新 `skills/homeledger-bookkeeping/` 与 `openclaw-skill/homeledger-bookkeeping/` 双副本，并保持静态自检双副本一致性通过
- 数字靠统计（SQL）、语言靠模型：模型不做任何算术；AI 产出必须可溯源（原文依据或习惯统计），标注如实
- 出网内容仅限账单原文 + 分类/账户名称清单 + 聚合值，不发完整流水；无 AI Key 时功能必须有降级路径
- 过程中发现「应调/可调」的事项（UX 口径、小优化、观察到的瑕疵）**当场登记 BOARD 或提 issue**，不口头一提了之——口头观察随会话丢失；**已实现/已顺手修掉的不登记**，提交信息说明即可

**操作纪律**
- **严禁 taskkill 全部 node.exe**（会杀用户的 5111 实例）；按端口/PID 精确清理
- 不直接修改用户真实账目数据（`data/homeledger.db`）；只建议或经确认后代做
- 改完服务端代码须按实际端口/PID重启本任务实例（无 watch）并告知；默认开发 5111、独立演示 5112；不得误重启他人实例
- 测试调试只用隔离 `DATA_DIR` 实例；临时 8099/5113 实例用完即清，演示 5112 与真实 `data/` 分开
- Windows 下删除数据目录前先停持有它的进程（文件锁）
- 功能开发并验证通过后，自动以后台方式启动隔离本地演示预览（`npm run preview:ui`，`http://localhost:5112`，账号 `admin` / `admin123456`，不碰真实 `data/`）并给出访问地址；若一次性演示目录 `.tmp/data-ui-preview` 残留导致启动失败，先清理该临时目录再重启

---
指针：协作细则见 `docs/collaboration.md`；路线图与开放问题见 `docs/ai-roadmap.md`；版本登记台账与发版状态见 `docs/versions.md`；踩坑见 `docs/solutions/`
