# 小茗的工作台

一个本地优先的个人工作台，包含今日概览、任务、笔记、日程、自动化流程和 Agent 中心。界面以白色和绿色为主，数据默认保存在浏览器本地，也可以用内置 Node 服务暴露本地 API。

## 启动

```powershell
cd <repo-path>\personal-workbench
npm start
```

然后打开 <http://localhost:4173>。

## 守护进程

需要服务崩溃后自动拉起时使用：

```powershell
npm run daemon
```

守护进程会启动 `server.mjs`，每 15 秒检查一次 `/api` 健康状态。服务异常退出或连续三次健康检查失败时会自动重启，重启间隔从 1 秒逐步增加到 30 秒，服务稳定运行 60 秒后重置等待时间。按 `Ctrl+C` 会同时停止守护进程和工作台服务。

守护进程和 `npm start` 只运行一个即可，两个进程不能同时占用 4173 端口。

直接双击 `index.html` 也能使用浏览器本地模式。此模式没有 HTTP API，仍然支持 `localStorage`、导入导出和同浏览器标签页之间的 `BroadcastChannel` 同步。

## Agent 接入

服务只绑定 `127.0.0.1`，适合本机 agent 使用。数据文件位于 `.data/workspace.json`。

```powershell
# 读取完整工作台
Invoke-RestMethod http://localhost:4173/api/state

# 修改任务
Invoke-RestMethod -Method Patch `
  -Uri http://localhost:4173/api/tasks/t1 `
  -Headers @{ 'x-agent-name' = '研究助手' } `
  -ContentType 'application/json' `
  -Body '{"done":true}'

# 新建笔记
Invoke-RestMethod -Method Post `
  -Uri http://localhost:4173/api/notes `
  -Headers @{ 'x-agent-name' = '内容编辑' } `
  -ContentType 'application/json' `
  -Body '{"title":"新的观察","body":"记录一条来自 agent 的想法","color":"sage","updated":"刚刚"}'
```

可用端点包括 `GET /api/state`、`PATCH /api/state`、`GET /api/health`、`POST /api/health`、`GET/PATCH /api/tasks/:id`、`POST /api/tasks`、`GET/PATCH /api/notes/:id`、`POST /api/notes`、`POST /api/events`、`POST /api/agents`、`GET/PATCH /api/flows/:id`、`POST /api/flows`、`POST /api/flows/report`、`DELETE /api/flows/:id`、`PATCH/DELETE /api/activity/:id` 和 `GET /api/events`。`/api/events` 是 SSE，会在状态变更后推送 `state` 事件。`GET /api/health` 返回服务启动时间、当前 SSE 连接数，以及最近一次 SSE 连接、断线、重连和同步失败时间，还会返回最近 50 条生产健康事件和单独保存的测试事件。健康事件单独持久化在 `.data/health.json`，服务重启后仍可查看上一轮异常的时间、类型和原因。`POST /api/health` 接收 `sse_disconnect`、`reconnect` 或 `sync_failure` 事件，可带 `source` 和 `testRunId`，用于把视觉回归、冒烟测试等事件隔离出生产诊断历史。

写入接口会校验必要字段。任务需要 `title`，笔记需要 `title` 和 `body`，日程需要 `time` 和 `title`，Agent 需要 `name`。请求体不是有效 JSON 时返回 `400 invalid_json`，字段不符合要求时返回 `400` 和对应错误码。

`POST /api/report` 可以在一次原子请求中完成任务新增或更新、活动写入、可选日程新增和 Agent 更新。活动对象必须包含 `action`。所有修改接口共用串行写入队列，避免并发请求覆盖彼此的数据。

流程异常活动支持 `resolvedAt`、`resolvedBy` 和 `resolution`。同一流程后续以 `ok` 状态汇报时，未处理的 `warn` / `fail` 活动会自动标记为「后续运行成功，自动恢复」。也可以通过 `PATCH /api/activity/:id` 进行人工确认，活动中心的「待处理」计数只包含尚未确认的异常。

页面也会暴露 `window.SenyuWorkbench`，供同一页面上下文的 agent 使用。它提供 `getState()`、`getHealth()`、`setState(next)`、`toggleTask(id)` 和 `createTask(task)`。Agent 中心卡片默认显示三行详情摘要，使用「展开详情」可以查看完整说明。Agent 中心的连接诊断区域只读展示最近重连、断线、同步失败和最近健康事件。

浏览器页面启动后会先读取 `GET /api/state`，然后通过 `EventSource('/api/events')` 接收实时状态，页面修改通过 `PATCH /api/state` 写回。请求会带上 `x-agent-name` 和 `x-client-id`，用于审计来源并避免当前页面重复处理自己的 SSE 更新。侧栏连接状态会显示 API 已连接、连接中或离线缓存，断线后按退避间隔自动重试。直接打开 `index.html` 时会保持本地模式，不会反复请求不存在的 API。

## 自动化流程接入

自动化流程单独保存在 `flows` 集合中，不占用今日任务和 Agent 协作卡片。每条流程以流程名作为主键，页面只读展示，脚本通过汇报客户端写入状态。

```powershell
node tools/workbench.mjs flow --name "客服小茗筛选补发会话数据" --status ok --summary "扫 126 个会话 → 需登记 3 条" --schedule "每日 09:30" --agent 客服自动化
```

日常约定如下。

- 每条流程脚本结束时调用一次 `flow` 命令。`status` 只使用 `ok`、`running`、`warn`、`fail`、`idle`。
- `ok` 表示正常，`running` 表示运行中，`warn` 表示需处理，`fail` 表示失败，`idle` 表示未运行。只有 `warn` 和 `fail` 需要人接手。
- `summary` 写一行结果，尽量带数字。流程名是主键，保持固定，不在工作台中改名。
- 不为流程新建 task 卡。流程结果会写入活动记录，并同步到负责 Agent 卡片。
- `flow` 汇报由服务端串行处理，多个流程同时收尾也不会互相覆盖。使用旧的整体状态 PATCH 时仍应避免并发改同一数组。

`flow` 命令现在通过 `POST /api/flows/report` 写入。服务端会串行处理流程汇报，避免并发收尾时互相覆盖。流程字段中的 `lastRunTs` 是毫秒时间戳，用于计算真正最近的一次运行。

流程启动器配置属于本机环境，不会提交到仓库。首次在本机启用可执行流程时，复制 `tools/flow-actions.example.json` 为 `tools/flow-actions.json`，再把其中的 `script`、`command`、`cwd` 和 `logFile` 改成当前电脑的路径。默认示例只保留 Agent 类型，不会启动本机程序。

工作台会在 `.data/backups/` 保存每日快照，最多保留最近 7 份。备份失败只记录警告，不会阻断正常写入。

流程页面在当天停止流程后提供「恢复」操作。恢复后会清除当天的停止标记，后续定时任务按原计划继续执行。

工作区写入采用临时文件再替换的原子写法。启动时如果 `workspace.json` 损坏，会先改名为 `workspace.corrupt-<时间戳>.json`，再从最近可解析的每日备份恢复。没有可用备份时才使用初始数据。

## 统一流程运行入口

以后可以用 `flow-runner` 包住任意流程脚本。它会先上报运行中，结束后按退出码上报正常或失败，并把子进程输出透传到当前终端。

```powershell
node tools/flow-runner.mjs --name "客服小茗筛选补发会话数据" --agent "客服自动化" -- node tools/check-sessions.mjs
```

可用 `--summary` 覆盖成功摘要，`--timeout-ms` 修改默认 10 分钟超时。工作台不可用时只输出上报警告，仍会执行并返回子进程退出码。

## 守护与开机自启

计划任务名称为「小茗工作台守护」，登录当前用户时启动 `daemon.mjs`。查看状态：

```powershell
schtasks /Query /TN "小茗工作台守护" /V /FO LIST
```

重启任务：

```powershell
schtasks /End /TN "小茗工作台守护"
schtasks /Run /TN "小茗工作台守护"
```

如果当前终端没有管理员权限，使用“以管理员身份运行”的 PowerShell 执行 `powershell -ExecutionPolicy Bypass -File tools/register-daemon-task.ps1`。脚本可重复执行，会更新同名任务后立即启动。

`npm test` 会整体 PATCH 回测试前基线。不要和真实流程上报同时运行。

`tools/shift-workflows.json` 是从本机排班表生成的工作内容，也属于本机数据。需要使用排班联动时，在本机生成该文件后再运行 `node tools/sync-shift-workflows.mjs`。这两个文件已加入 `.gitignore`，避免把本机路径和业务数据推送到公开仓库。

## 视觉回归

服务启动后运行下面的命令，可以用 ego lite 检查 795px、1280px 和桌面宽度的首页与 Agent 中心布局，并捕获长文本造成的横向溢出。回归还会确认 Agent 详情默认收起、摘要使用三行限制，以及连接诊断区域存在。视觉回归会携带独立的 `healthSource=visual-regression` 和 `testRunId`，不会污染生产健康事件。

```powershell
npm run test:visual
```

截图会保存到 `.data/visual-regression/`，脚本输出中的 `VISUAL_RESULT` 会列出每个宽度的页面宽度、网格列数、Agent 中心状态和溢出元素。

## 冒烟测试

服务启动后运行：

```powershell
npm test
```

测试会验证流程上报、非法状态、并发写入、删除接口和 `lastRunTs`，结束后自动恢复运行前的完整状态。

7 条已接入流程为：工作台接入、产品维修表格反馈、客户产品需求建议反馈、飞书云共享文档补发表格、客服小茗筛选补发会话数据、定时清理桌面下载文件、旺店通ERP自动审核。

任何测试或演示不得覆盖真实 state，备份只存放在 `.data/backups/` 且仅供灾难恢复。操作前后用 `GET /api/state` 核对数据条目不减少。

## 设计参考

信息架构参考了开源项目 [Tasker](https://github.com/Dalvelac/Tasker) 的个人任务、日程和快速记录组合，以及 [Leafdesk](https://github.com/esmworks/leafdesk) 对本地工作区和 agent 访问的思路。代码和视觉实现均为本项目自有实现。

## 排班表联动（日程安排）

日程安排页的日历来自飞书「抖音客服排班表（售前售后）-2026」，数据存在 `state.roster`，今日概览「接下来」会置顶今天的班次。

- 同步命令：`node tools/sync-roster.mjs`（`--dry-run` 只解析不写入；换月份用 `--sheet-id <id> --month YYYY-MM`）
- 页面右上角「打开排班表 ↗」可直接跳到飞书原表；日历里每格显示班次、岗位和时段，休息日显示「休」
- 排班表更新后重跑一次同步命令即可，页面通过 SSE 实时刷新
