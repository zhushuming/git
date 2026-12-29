# 小茗的工作台 · 接入说明

服务：`server.mjs`（Node 原生 http，无依赖），监听 `127.0.0.1:4173`，数据落盘在 `../.data/workspace.json`。
前端 `app.js` 走同一套 API，所以通过 API 写入的内容会直接出现在页面上（SSE 实时推给已打开的页面）。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/state` | 读全量状态：tasks / notes / events / agents / activity / flows |
| PATCH | `/api/state` | **浅合并**：传哪个顶层键就整体替换哪个数组 |
| POST | `/api/tasks` `/api/notes` `/api/events` `/api/agents` `/api/flows` | 新建，`unshift` 到数组头部，id 自动生成 `${collection}-${Date.now()}` |
| POST | `/api/flows/report` | 原子汇报流程状态、活动记录和 Agent 卡片；`ok` / `running` / `idle` 的例行运行只更新流程卡片，不再写入全局活动流，`warn` / `fail` 才记录 |
| POST | `/api/flows/:id/run` | 手动提前执行一轮流程：本地可执行的流程立即启动并上报；无本地执行器返回 409 `no_runner` |
| POST | `/api/flows/:id/stop` | 停止该流程今天的剩余定时任务：写入 `stoppedDate`（当天日期），次日自动失效；旺店通流程会同时结束 PIP 会话里的自动审核常驻进程 |
| POST | `/api/flows/:id/resume` | 恢复该流程今天的定时任务（清除 `stoppedDate`） |
| GET | `/api/flows/:id/stop-status` | 供定时任务触发时检查 `stoppedToday`；`stoppedToday: true` 时本轮跳过 |
| POST | `/api/report` | 原子完成任务、活动、可选日程和 Agent 更新 |
| PATCH | `/api/{tasks,notes,events,agents,flows}/:id` | 按 id 合并单条字段 |
| DELETE | `/api/{tasks,notes,events,agents,flows}/:id` `/api/activity/:id` | 删除指定资源（含笔记）或活动记录 |
| GET | `/api/events` | SSE，事件名 `state`；需长连接 |

`x-agent-name` 请求头会作为 actor 记入 SSE 广播（只允许 ASCII，中文要 `encodeURIComponent`）。

## 数据结构

- task：`{id, title, project, due, done, priority: high|medium|normal}`
- note：`{id, title, body, color: sage|sand|mist, updated}`
- event：`{id, time: "09:30", title, detail, tone: green|yellow|blue}`
- agent：`{id, name, avatar, status: 在线|工作中, detail, tone}`
- flow：`{id, name, schedule, description, agent, status: ok|running|warn|fail|idle, lastRun, lastRunTs, summary, stoppedDate?, stoppedAt?}`
- activity：`{id, agent, action, at, ts?, type: task|note|event|flow, flowId?, flowName?, flowStatus?, manual?}`（活动表把 type 渲染成「任务 / 笔记 / 日程 / 流程」四类）

### 活动记录降噪

- 例行成功的流程运行（`ok` / `running` / `idle`，含 `workbench.mjs report --status done|running`）只更新对应流程卡片和 Agent 卡片，不再写入 `activity`；`warn` / `fail` 与人工操作（启动、停止、恢复、任务、笔记、日程等）照常记录。
- 活动记录页分为「待处理 / 今日变化 / 全部记录」三个分页，默认打开「待处理」。异常活动可以人工标记已处理，同一流程后续成功时会自动把旧异常标记为恢复，已处理项目不会继续占用「待处理」。
- 同一流程 1 小时内的同类结果自动合并为一条，显示 `×N` 和最新摘要，点开可看每次明细；历史已写入的例行成功记录仍保留在「全部记录」中。

注意：`activity` 没有单条 POST 接口。新增 Agent 可以使用 `POST /api/agents`，活动仍通过 `/api/report`、`/api/flows/report` 或整体 PATCH 写入。

## 汇报客户端

```powershell
node tools/workbench.mjs state
node tools/workbench.mjs report --flow "补发会话核查" --status done --summary "登记 3 条待补发"
```

- `report` 一条命令 = 建（或更新）一条任务 + 追加一条活动记录；`--status done|running` 属于例行运行，只更新任务和 Agent，不再追加活动记录；`failed` 仍会记录活动。可加 `--event 09:30`（日程）与 `--agent 豆包`（同步 Agent 卡片状态）
- `--status running` 用于流程开始时打点，`failed` 会把日程点标黄
- 同一条流程多次汇报时传 `--task <taskId>` 复用原任务，不再新增
- 环境变量 `WB_BASE` / `WB_AGENT` 可覆盖服务地址与操作者名

## 统一流程运行入口

```powershell
node tools/flow-runner.mjs --name "客服小茗筛选补发会话数据" --agent "客服自动化" -- node tools/check-sessions.mjs
```

`flow-runner.mjs` 会先上报 `running`，再执行 `--` 后的命令。退出码为 0 时上报 `ok`，其他退出码和超时上报 `fail`。默认超时 10 分钟，可用 `--timeout-ms` 修改，成功摘要可用 `--summary` 指定。子进程的标准输出和错误输出会原样透传。

## 流程启动按钮

前端「自动化流程」每条流程右侧的「启动」按钮调用 `POST /api/flows/:id/run`。本地可执行动作配置在 `tools/flow-actions.json`：

- `定时清理桌面下载文件`：`powershell` 类型，调用 `clean-desktop-media.ps1`。
- `旺店通ERP自动审核`：`exe` 类型，调用 `AutoHotkey64.exe audit_formal.ahk once`。
- 其余流程标记为 `agent`，点击时不会伪造执行，而是复制「请立即执行一轮『流程名』自动化任务，完成后汇报到小茗的工作台。」到剪贴板并提示。

## 流程停止按钮与客服流程同步

「自动化流程」每条流程右侧有「启动」和「停止」按钮。点击「停止」调用 `POST /api/flows/:id/stop`，只停止当天的剩余定时任务，第二天自动恢复；页面显示「今日已停止 · 明日自动恢复」，概览与流程页会统计今日已停止数量。

豆包定时任务的 `query` 已追加「工作台当日停止检查」：每轮触发先请求 `GET /api/flows/<流程ID>/stop-status`，`stoppedToday` 为 true 时直接跳过本轮，不再查询、发送、清理或拉起；旺店通流程还会结束 PIP 会话里的 `audit_formal.ahk` 常驻进程，次日 08:20 守护触发时重新拉起。

`tools/sync-cs-flows.mjs` 用于同步「客服自动化流程」项目的流程元数据（运行时间、用途简介），并移除不属于该项目的流程（`工作台接入`、`有为大学刷课检测`）：

```powershell
node tools/sync-cs-flows.mjs
```

## 注册守护任务

需要管理员 PowerShell 权限时执行 `powershell -ExecutionPolicy Bypass -File tools/register-daemon-task.ps1`。脚本会幂等更新「小茗工作台守护」计划任务，并立即启动它。计划任务通过 `wscript.exe //B //Nologo tools/run-daemon-hidden.vbs` 后台隐藏启动 `daemon.mjs`，不会再弹出 Node.js 命令行窗口。

## 排班表同步（日程安排）

`tools/sync-roster.mjs` 支持按月份同步飞书「抖音客服排班表（售前售后）」：

- 2026 年：`https://ulanzichina.feishu.cn/wiki/V0ETw3cTbiPeHhkOTNZcgHchnJd`（访问凭据由本机 `lark-cli` 管理）
- 2027 年：`https://ulanzichina.feishu.cn/wiki/SD8iwY7hvikOlvkd8r1cOambnmb`（访问凭据由本机 `lark-cli` 管理，1 月 sheet `g0kItr`）

```powershell
# 同步 2027 年 1 月排班（会保留已同步的 2026-12，同时写入 state.rosters）
node tools/sync-roster.mjs --url "https://ulanzichina.feishu.cn/wiki/SD8iwY7hvikOlvkd8r1cOambnmb?sheet=g0kItr" --month 2027-01

# 仅解析不写入
node tools/sync-roster.mjs --url "https://ulanzichina.feishu.cn/wiki/SD8iwY7hvikOlvkd8r1cOambnmb?sheet=g0kItr" --month 2027-01 --dry-run
```

- 依赖本机 `lark-cli`（`--as user` 身份读表）；脚本按 `--month` 自动在对应年份工作簿中查找「1月」「2月…」子表，也可用 `--sheet-id` 显式指定
- 班次时段：早 08:00–16:00、中 13:00–21:00、晚 15:00–23:00，`休` 不排时段
- 数据：`state.rosters` 按 `YYYY-MM` 保存各月排班，`state.roster` 保留为当前月/默认展示月；前端日程安排页顶部可在已同步月份间切换
- `roster` 结构：`{name, title, month, sourceUrl, spreadsheetToken, sheetId, sheetName, revision, syncedAt, shifts, days:[{date, weekday, shift, post, start, end}]}`

## 班次工作流程（今日任务）

来源：本机工作流程表格，解析结果保存为 `tools/shift-workflows.json`，同步到 `state.shiftWorkflows`。今日概览的「今日任务」会按当天排班班次（早/中/晚）自动展示对应工作内容；并按排班岗位（`post`）筛选：`售前` 不展示「售后」模块任务，`售后` 不展示「售前」模块任务，`售前售后` 展示全部；`休` 显示休息卡片。

```powershell
node tools/sync-shift-workflows.mjs
```

- 数据结构：`shiftWorkflows = {source, syncedAt, shifts: {early|mid|late: {label, shiftName, tasks: [{id, module, seq, stage, title, note}]}}}`
- 打勾进度按日期存于 `state.shiftChecks = {"YYYY-MM-DD": ["mid-01", ...]}`，跨天保留最近 45 天
- 今日任务面板与「今日完成」统计均按当日班次任务进度显示；个人待办保留在面板底部（仅展示未完成项）
- 准点下班弹窗：按排班 `end` 时间触发（早 16:00 / 中 21:00 / 晚 23:00），到达后 2 小时内且页面打开时弹窗一次，可「10 分钟后提醒」或「准时下班」；休班不触发，关闭状态存 `localStorage`（按日期+班次+结束时间）
- 喝水提醒：原「专注时刻」板块改为每小时喝水提醒，只在上班日的排班时段内（如中班 13:00–21:00）每到整点弹窗；上班前、下班后和休息日自动静默，不弹窗；每日杯数、当前小时是否已喝、暂停状态存 `localStorage`（`workbench:water:*`）
