# 简递 · 投递流程重构 任务清单（TASK）

- 对应设计：`DESIGN.md`（draft-1）
- 基线：1.2.21（commit 6211988）
- 约定：每完成一项勾选；每阶段结束做一次静态检查 + 回归；不擅自扩大范围

---

## 阶段 0 · 准备（0.5h）

- [x] T0.1 开分支 `feat/collect-pool-redesign`
- [x] T0.2 确认基线：`npm run bundle`、`node --check`、现有离屏自检脚本可跑
- [ ] T0.3 博查 Key 落位方案落地：`secret.json` 增加 `bochaApiKey`（先手工写入用于调试，不提交）

## 阶段 1 · 数据层 `lib/pool.mjs`（3h）

- [x] T1.1 `loadPool/savePool`（原子写：临时文件 + rename；损坏时备份并重建空池）
- [x] T1.2 `ingestBatch(jobs, batchInfo)`：按 id 去重入库、保留已有 eval/rep/greeting/status、更新非空字段、写批次、返回 `{added, updated, skipped}`
- [x] T1.3 `listPool(filter)` / `getJob(id)` / `setStatus(id, status, extra)` / `saveEval` / `saveRep` / `saveGreeting`
- [x] T1.4 上限 2000 清理（先清已投/失效的最旧）；`loadPool` 时用 `applied_history.boss` 对齐已投
- [x] T1.5 单测脚本 `tools/pool-selftest.mjs`：去重/状态流转/清理/对齐历史/损坏恢复 全过

## 阶段 2 · 采集拆分 `auto-apply.mjs`（3h）

- [ ] T2.0 登录后实测 BOSS JSON 接口：`/wapi/zpgeek/search/joblist.json` 列表 + `/wapi/zpgeek/job/detail.json?securityId=` 详情，确认字段与返回码；不通则走 DOM 兜底
- [ ] T2.1 抽出 `collectBoss(cdp, cities, cfg)`：逐城市逐关键词搜索 → **接口采集优先，失败回退 DOM** → 解析卡片 → 抓 JD（接口或 `captureJds` 后台标签）→ `pool.ingestBatch` → 批次记录；**不进入投递**；不做 AI 过滤（`aiFilter` 仅海投生效）
- [ ] T2.2 保留登录失效/验证码等待、补采、相关度日志、多城市串行等现有行为
- [x] T2.3 CLI `--collect`（与 `--dry` 并存：`--collect` 真入池不投；`--dry` 保留只打印）
- [x] T2.4 采集结束输出：新入库/已在池/已投 各多少；任务存档记 mode=collect
- [x] T2.5 回归：`--collect --city=广州 --kw=前端开发` 跑通（实测 30 条 / JD 30 条全入池）
- [ ] T2.6 **海投模式**：原 `runBoss/runBossCities` 组合改为复用 `collectBoss + applyOne`，对外行为与 1.2.21 等价；任务存档 `mode='sea'`；**海投采集的岗位同样入池**，投出去的标 `applied`（已投递）；`aiFilter` 只在此模式生效；CLI 加 `--sea`（可选）
- [ ] T2.7 海投模式等价回归：过滤/上限/多城市/开场白/报告与旧版逐项对照

## 阶段 3 · 评估能力 `lib/agent.mjs`（2h）

- [x] T3.1 常量 `EVAL_SKILL`（两 skill 精简口径：JD 拆解四类 + 简历证据规则；**写明不输出分数/总分/规划基准**）
- [x] T3.2 `evalJob(job)`：组装 prompt（档案 + 简历原文 + JD）→ `llmChat` JSON 模式 → 解析 `{verdict, points, risks, advice}`；≤160 字；`noThink`；失败重试 1 次 + 容错抽 JSON
- [x] T3.3 `evalJobs(ids, onProgress)`：顺序/并发 ≤3，逐条回写池
- [x] T3.4 测试 `tools/eval-selftest.mjs`：拿 3 条真实池 JD 跑，校验 JSON 结构、无分数、耗时 1-2s/条

## 阶段 4 · 舆情能力（4h）

- [x] T4.1 `bochaSearch(query, {freshness, count, summary})`：POST `https://api.bocha.cn/v1/web-search`，Bearer 取 secret；超时 15s；错误映射（无 Key/401/429/网络）
- [x] T4.2 `companyQueries(name, city)`：6 组模板（单独公司名 / 投诉 / 拖欠工资 欠薪 / 裁员 / 怎么样 值得去吗 / 避雷 坑）
- [x] T4.2b `buildFreshnessRange()`：按北京时间（`Intl.DateTimeFormat` / UTC+8 换算）取今天，返回 `今天−2年..今天`（`YYYY-MM-DD..YYYY-MM-DD`），每次查询实时算；自测跨天/跨年用例（如 2026-12-22 → `2024-12-22..2026-12-22`，2024-02-29 → `2022-02-28..2024-02-29` 或按实现统一取 28 日）
- [x] T4.3 过滤管线：URL 去重 → 名称命中（标题+摘要+summary）→ 平台映射（域名→小红书/知乎/脉脉/看准网/黑猫投诉/微博…，兜底 siteName）  
  |  |  |  
  | --- | --- |
- [x] T4.4 `checkCompanyReputation(name, city)`：汇总候选 → 一次 `llmChat` JSON 判读（同一主体？负面？类型？时间）→ 只留负面条目（platform/date/dateKnown/title/snippet/url/reason）→ verdict `negative|none`
- [x] T4.5 `checkReputation(ids, onProgress)`：**批量**（勾选多少查多少）、按公司去重、只查勾选、24h 缓存复用、并发 ≤2、可停止；写 `reputation.json` 与各岗位 `job.rep`
- [x] T4.6 实测：拿真实公司名各跑 1 家（知名+小公司），核对噪声过滤与“未检索到”文案

## 阶段 5 · 开场白落库（1.5h）

- [x] T5.1 `composeGreeting` 入池：`generateGreetingForJob(id)` 读取池内 JD → 生成 → 写入 `job.greeting`
- [x] T5.2 `saveGreeting(id, text)`：长度上限校验 + 标记 `edited`
- [x] T5.3 批量 `generateGreetings(ids, onProgress)`

## 阶段 6 · 投递 `applySelected`（3h）

- [x] T6.1 从 `runBoss` 投递段抽出公共 `applyOne(cdp, job, cfg, greetAi)`：详情页校验按钮/额度弹窗/登录等待/点沟通/发开场白
- [x] T6.2 `applySelected(ids, cfg)`：读池 → 确认 → 逐条执行 → 状态回写（applied/expired/failed/new）→ 写 `applied_history` → 任务 sent/failed/skipped + 报告
- [x] T6.3 开场白优先取 `job.greeting.text`（编辑版），无则按配置现生成；`greetAi=false` 沿用平台默认招呼
- [x] T6.4 中止条件沿用：手动停止 / 额度用完 / 连续 3 失败；剩余保持 `new`
- [x] T6.5 回归：单城市原有投递逻辑等价（用 dry/测试岗位验证）

## 阶段 7 · IPC 与设置（2h）

- [x] T7.1 `app/main.js`：`pool:list/eval/rep/greet/greetSave/apply` + `pool:collect`（mode=collect 走现有任务通道）；事件推送复用；`pool:list` 支持 `showContacted`
- [x] T7.2 `app/preload.js` 暴露 `api.pool*`
- [x] T7.3 设置页/智能体页加「博查 API Key」输入（存 secret，显示是否已配置），`agentState` 增 `hasBocha`

## 阶段 8 · 界面（6h）

- [x] T8.1 标签栏加「岗位池」（默认第一页）；采集按钮文案改「开始采集」；采完自动切页
- [x] T8.1b 采集区加「海投模式」次要入口 + 说明与二次确认弹窗（提示会直接消耗沟通额度），点击走原海投任务流
- [x] T8.2 工具栏：搜索、城市筛选、只看有 JD、全选、**「显示已投递」开关（默认关）**；按钮：AI 评估(N) / 查舆情(N) / 生成开场白(N) / 投递选中(N)
- [x] T8.3 列表：行内勾选、岗位信息、建议徽标、舆情徽标、JD 字数、状态（未投 / **已投递** / 失效）；已投递置灰不可勾，默认不显示
- [x] T8.4 详情抽屉：JD 全文 / AI 评估卡 / 公司舆情卡（平台标签+日期+标题+摘要+外链）/ 开场白编辑框（生成、保存、字数）
- [x] T8.5 投递确认弹窗与进度、停止按钮；气泡提示（成功/失败/无 Key）
- [x] T8.6 离屏自检 `tools/pool-ui-selftest.cjs`：空态、列表渲染、勾选、详情、编辑保存、确认弹窗
- [ ] T8.7 截图核对明亮/暗色主题

## 阶段 9 · 验证与发布（2h）

- [x] T9.1 全量回归：智能体页（知识库/试回复）、历史任务页、更新检查、**海投模式入口与流程**
- [x] T9.2 `npm run bundle` + `check-asar`（新功能入包）
- [ ] T9.3 真实环境端到端：采集→看 JD→评估→舆情（批量勾 2 家）→改开场白→勾 2 个投递→核对聊天/报告/池状态（消耗 2 次沟通额度，需用户在场确认）
- [x] T9.3b 海投模式冒烟：确认入口存在、弹窗提示正确、点取消不产生额度消耗（真实投递另议）
- [x] T9.4 版本 1.2.22，打包、分片发布、线上清单校验；提交推送
- [ ] T9.5 更新 `docs/` 使用说明与记忆日志

---

## 依赖关系

- T1 → T2 / T3 / T4 / T5 / T6 全部依赖数据层
- T7 依赖 T1–T6 的导出函数
- T8 依赖 T7
- T9 依赖全部

## 预估

- 阶段 1–9 合计约 25–27 小时编码 + 测试（含海投模式入口与等价回归），建议分 3 个可验证增量交付：
  - 增量 A（T1+T2+T7+T8 基础列表）：采集 → 池 → 看 JD（先可用）
  - 增量 B（T3+T5）：评估 + 开场白可编辑
  - 增量 C（T4+T6+T9）：舆情 + 勾选投递 + 发布
