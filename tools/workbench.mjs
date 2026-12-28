#!/usr/bin/env node
// 小茗的工作台 · 汇报客户端
// 用法: node tools/workbench.mjs <命令> [参数]
// 环境: WB_BASE 覆盖服务地址，默认 http://127.0.0.1:4173
//      WB_AGENT 覆盖操作者名，默认 "豆包"

const BASE = (process.env.WB_BASE || 'http://127.0.0.1:4173').replace(/\/$/, '');
const AGENT = process.env.WB_AGENT || '豆包';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i += 1; }
    } else out._.push(token);
  }
  return out;
}

async function api(path, method = 'GET', body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    // 头部只允许 ASCII，中文操作者名做一次 UTF-8 百分号编码，服务端仅用于 SSE 的 actor 标记
    headers: { 'Content-Type': 'application/json', 'x-agent-name': encodeURIComponent(AGENT) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 200)}`);
  return payload;
}

const getState = () => api('/api/state');
const patchState = patch => api('/api/state', 'PATCH', patch);

function nowLabel() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function newId(prefix) {
  return `${prefix}-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

async function pushActivity(entries, agent = AGENT) {
  const state = await getState();
  const activity = [...entries.map(e => ({ id: newId('ac'), type: 'task', at: '刚刚', ...e, ts: e.ts ?? Date.now(), agent: e.agent || agent })), ...(state.activity || [])];
  await patchState({ activity: activity.slice(0, 60) });
}

async function upsertAgent({ name, status, detail }) {
  const state = await getState();
  const agents = [...(state.agents || [])];
  const existing = agents.find(a => a.name === name);
  if (existing) {
    if (status) existing.status = status;
    if (detail) existing.detail = detail;
  } else {
    agents.push({ id: newId('a'), name, avatar: name.slice(0, 1), status: status || '在线', detail: detail || '已接入工作台', tone: 'blue' });
  }
  await patchState({ agents });
  return agents.find(a => a.name === name);
}

const commands = {
  // 概览
  async state() {
    const s = await getState();
    const open = (s.tasks || []).filter(t => !t.done).length;
    console.log(`任务 ${(s.tasks || []).length} 条（未完成 ${open}）｜笔记 ${(s.notes || []).length}｜日程 ${(s.events || []).length}｜Agent ${(s.agents || []).length}｜活动 ${(s.activity || []).length}`);
    console.log('最近活动:');
    const recent = (s.activity || []).filter(item => !/^(完成流程|开始执行流程)「/.test(item.action || ''));
    for (const item of recent.slice(0, 5)) console.log(`  - ${item.agent} ${item.action}（${item.at}）`);
    const junk = [...(s.tasks || []), ...(s.events || []), ...(s.notes || [])].filter(x => !x.title);
    if (junk.length) console.log(`提示: 有 ${junk.length} 条缺标题的脏数据: ${junk.map(x => x.id).join(', ')}`);
  },

  async tasks() {
    const s = await getState();
    for (const t of s.tasks || []) {
      console.log(`${t.done ? '[✓]' : '[ ]'} ${t.id}  ${t.title}  ·  ${t.project || '-'}  ·  ${t.due || '-'}  ·  ${t.priority || 'normal'}`);
    }
  },

  // 自动化流程汇报：一条任务 + 一条活动记录（可选日程）
  async report(a) {
    const flow = a.flow || a.title;
    if (!flow) throw new Error('缺少 --flow（流程名称）');
    const status = a.status || 'done';
    const summary = a.summary || (status === 'running' ? '已开始执行' : status === 'failed' ? '执行失败' : '执行完成');
    const project = a.project || '自动化流程';
    const priority = a.priority || 'normal';
    const done = status !== 'running';
    const stamp = nowLabel();

    const verb = status === 'running' ? '开始执行' : status === 'failed' ? '执行失败' : '完成';
    const result = await api('/api/report', 'POST', {
      task: a.task
        ? { id: a.task, done, due: `${done ? '完成' : '进行中'} ${stamp}` }
        : { title: flow, project, due: `${done ? '完成' : '进行中'} ${stamp}`, done, priority },
      activity: { agent: AGENT, action: `${verb}流程「${flow}」：${summary}`, type: 'task', routine: status !== 'failed' },
      ...(a.event ? { event: { time: a.event === true ? stamp : a.event, title: flow, detail: summary, tone: status === 'failed' ? 'yellow' : 'green' } } : {}),
      ...(a.agent ? { agent: { name: a.agent, status: done ? '在线' : '工作中', detail: status === 'running' ? `正在跑：${flow}` : `${flow} · ${summary}` } } : {}),
    });
    const task = result.task;

    console.log(`已汇报: [${status}] ${flow} -> task ${task.id}`);
    console.log(`  摘要: ${summary}`);
  },

  async flow(a) {
    if (!a.name) throw new Error('需要 --name');
    const allowed = new Set(['ok', 'running', 'warn', 'fail', 'idle']);
    const status = a.status || 'idle';
    if (!allowed.has(status)) throw new Error(`--status 只接受 ${[...allowed].join('|')}`);
    const summaries = { ok: '已完成', running: '运行中', warn: '需处理', fail: '执行失败', idle: '待首次运行' };
    const summary = typeof a.summary === 'string' && a.summary ? a.summary : summaries[status];
    const payload = {
      name: a.name,
      status,
      summary,
      ...(a.schedule !== undefined ? { schedule: a.schedule } : {}),
      ...(a.agent !== undefined ? { agent: typeof a.agent === 'string' && a.agent ? a.agent : '客服自动化' } : {}),
    };
    const result = await api('/api/flows/report', 'POST', payload);
    const flow = result.flow;
    console.log(`已上报流程: [${status}] ${a.name}`);
    console.log(`  摘要: ${summary}`);
    console.log(`  最近运行: ${flow.lastRun}`);
  },

  async note(a) {
    if (!a.title || !a.body) throw new Error('需要 --title 与 --body');
    const note = await api('/api/notes', 'POST', { title: a.title, body: a.body, color: a.color || 'sage', updated: '刚刚' });
    await pushActivity([{ action: `新增了笔记「${a.title}」`, type: 'note' }]);
    console.log(`已新增笔记 ${note.id}`);
  },

  async event(a) {
    if (!a.title) throw new Error('需要 --title');
    const event = await api('/api/events', 'POST', { time: a.time && a.time !== true ? a.time : nowLabel(), title: a.title, detail: a.detail || '自动汇报', tone: a.tone || 'green' });
    console.log(`已新增日程 ${event.id} ${event.time} ${event.title}`);
  },

  async agent(a) {
    if (!a.name) throw new Error('需要 --name');
    const agent = await upsertAgent({ name: a.name, status: a.status, detail: a.detail });
    console.log(`Agent 卡片已更新: ${agent.name} / ${agent.status} / ${agent.detail}`);
  },

  async log(a) {
    if (!a.action) throw new Error('需要 --action');
    await pushActivity([{ action: a.action, type: a.type || 'task' }]);
    console.log('已追加活动记录');
  },
};

const argv = process.argv.slice(2);
const name = argv[0];
const args = parseArgs(argv.slice(1));

if (!name || name === 'help' || !commands[name]) {
  console.log(`小茗的工作台 汇报客户端

  node tools/workbench.mjs state
  node tools/workbench.mjs tasks
  node tools/workbench.mjs report --flow "补发会话核查" [--status running|done|failed]
                                 [--summary "文字结论"] [--project 自动化流程]
                                 [--priority high|medium|normal] [--task <taskId>]
                                 [--event 09:30] [--agent 豆包]
  node tools/workbench.mjs flow --name "客服小茗筛选补发会话数据" [--status ok|running|warn|fail|idle]
                                [--summary "数字结果"] [--schedule "每日 09:30"] [--agent 客服自动化]
  node tools/workbench.mjs note --title "标题" --body "内容"
  node tools/workbench.mjs event --title "日程名" [--time 19:30] [--detail "备注"]
  node tools/workbench.mjs agent --name 豆包 [--status 在线|工作中] [--detail "状态说明"]
  node tools/workbench.mjs log --action "自定义一条活动记录"

环境变量: WB_BASE=${BASE}  WB_AGENT=${AGENT}`);
  process.exit(name ? 1 : 0);
}

try {
  await commands[name](args);
} catch (error) {
  console.error(`失败: ${error.message}`);
  process.exit(1);
}
