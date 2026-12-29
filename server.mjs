import http from 'node:http';
import { readFile, writeFile, mkdir, copyFile, readdir, unlink, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const dataDir = join(root, '.data');
const dataFile = join(dataDir, 'workspace.json');
const healthFile = join(dataDir, 'health.json');
const backupDir = join(dataDir, 'backups');
const port = Number(process.env.PORT || 4173);
const HEALTH_EVENT_LIMIT = 50;
const clients = new Set();
const sseClientMeta = new Map();
const seenSseClientIds = new Set();
const health = {
  startedAt: new Date().toISOString(),
  lastSseConnectAt: null,
  lastSseDisconnectAt: null,
  lastReconnectAt: null,
  lastSyncFailureAt: null,
  lastSyncFailureReason: '',
  recentEvents: [],
  recentTestEvents: [],
};
const healthEvents = new Set(['sse_disconnect', 'reconnect', 'sync_failure']);
let healthWriteQueue = Promise.resolve();
let flowActions = {};
for (const actionFile of ['flow-actions.json', 'flow-actions.example.json']) {
  try {
    flowActions = JSON.parse(await readFile(join(root, 'tools', actionFile), 'utf8'));
    break;
  } catch (error) {
    if (actionFile === 'flow-actions.example.json') {
      console.warn(`流程执行器配置读取失败：${error.message}`);
    }
  }
}
const runningFlows = new Map();
const seed = {
  tasks: [
    { id: 't1', title: '整理产品体验文档', project: '个人工作台 · 设计研究', due: '今天 10:30', done: false, priority: 'high' },
    { id: 't2', title: '给新版本写一份简短说明', project: '小茗的工作台', due: '今天 14:00', done: false, priority: 'medium' },
    { id: 't3', title: '回复两封重要邮件', project: '个人事务', due: '今天 16:30', done: true, priority: 'normal' },
    { id: 't4', title: '整理本周灵感卡片', project: '灵感库', due: '今天 18:00', done: true, priority: 'normal' },
  ],
  notes: [
    { id: 'n1', title: '关于工作台', body: '让工具退后一步，让重要的事情自然浮现。', color: 'sage', updated: '刚刚' },
    { id: 'n2', title: '设计观察', body: '好的界面会让人愿意停留，也愿意继续。', color: 'sand', updated: '昨天' },
    { id: 'n3', title: '下周想做', body: '把最近的研究整理成一篇可以分享的文章。', color: 'mist', updated: '12月19日' },
    { id: 'n4', title: '一句话', body: '保持清醒，也保持温柔。', color: 'sage', updated: '12月18日' },
  ],
  events: [
    { id: 'e1', time: '09:30', title: '晨间整理', detail: '规划今天的三个重点', tone: 'green' },
    { id: 'e2', time: '13:30', title: '产品评审', detail: '和小组同步体验文档', tone: 'yellow' },
  ],
  agents: [
    { id: 'a1', name: '研究助手', detail: '正在整理设计参考', status: '工作中', avatar: '研', tone: '' },
    { id: 'a2', name: '代码伙伴', detail: '等待新的任务指派', status: '在线', avatar: '码', tone: 'blue' },
    { id: 'a3', name: '内容编辑', detail: '刚刚完成一条笔记', status: '在线', avatar: '文', tone: 'gold' },
  ],
  activity: [
    { id: 'ac1', agent: '研究助手', action: '更新了笔记「关于工作台」', at: '3 分钟前', type: 'note' },
    { id: 'ac2', agent: '代码伙伴', action: '完成了任务「检查构建脚本」', at: '28 分钟前', type: 'task' },
    { id: 'ac3', agent: '内容编辑', action: '新增了一条灵感笔记', at: '1 小时前', type: 'note' },
  ],
  flows: [],
};

function dateLabel(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

function todayKey(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function atomicWrite(file, value) {
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2));
  await rename(temporary, file);
}

function normalizeWorkspaceRecord(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const activity = Array.isArray(source.activity)
    ? source.activity.map(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
      const next = { ...item };
      if (next.resolvedAt !== undefined && typeof next.resolvedAt !== 'string') delete next.resolvedAt;
      if (next.resolvedBy !== undefined) next.resolvedBy = String(next.resolvedBy || '').slice(0, 120);
      if (next.resolution !== undefined) next.resolution = String(next.resolution || '').slice(0, 240);
      return next;
    })
    : [];
  return { ...source, activity, flows: Array.isArray(source.flows) ? source.flows : [] };
}

async function load() {
  try {
    const raw = await readFile(dataFile, 'utf8');
    const parsed = JSON.parse(raw);
    return normalizeWorkspaceRecord(parsed);
  } catch (error) {
    await mkdir(dataDir, { recursive: true });
    if (error.code === 'ENOENT') {
      const initial = structuredClone(seed);
      await atomicWrite(dataFile, initial);
      return initial;
    }
    console.warn(`工作台数据读取或解析失败，将尝试恢复：${error.message}`);
    const corrupt = join(dataDir, `workspace.corrupt-${Date.now()}.json`);
    try {
      await rename(dataFile, corrupt);
      console.warn(`损坏数据已留证：${corrupt}`);
    } catch (renameError) {
      console.warn(`损坏数据留证失败：${renameError.message}`);
    }
    let backups = [];
    try {
      backups = (await readdir(backupDir)).filter(name => /^workspace-\d{8}\.json$/.test(name)).sort().reverse();
    } catch (backupError) {
      console.warn(`备份目录读取失败：${backupError.message}`);
    }
    for (const name of backups) {
      try {
        const recovered = JSON.parse(await readFile(join(backupDir, name), 'utf8'));
        const normalized = normalizeWorkspaceRecord(recovered);
        await atomicWrite(dataFile, normalized);
        console.warn(`已从备份恢复工作台：${name}`);
        return normalized;
      } catch (backupError) {
        console.warn(`跳过不可用备份 ${name}：${backupError.message}`);
      }
    }
    const fallback = structuredClone(seed);
    await atomicWrite(dataFile, fallback);
    console.warn('没有可用备份，已回退到初始数据');
    return fallback;
  }
}

let state = await load();
await loadHealth();
let backupDate = '';
let backupPromise = null;
let writeQueue = Promise.resolve();

function normalizeHealthRecord(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const normalizeEventList = (list, fallbackSource) => Array.isArray(list)
    ? list
      .filter(item => item && typeof item === 'object' && typeof item.event === 'string' && typeof item.at === 'string')
      .map(item => ({
        event: item.event,
        at: item.at,
        reason: String(item.reason || '').slice(0, 240),
        actor: String(item.actor || '').slice(0, 120),
        clientId: String(item.clientId || '').slice(0, 160),
        source: String(item.source || fallbackSource).slice(0, 120),
        testRunId: String(item.testRunId || '').slice(0, 160),
      }))
      .slice(-HEALTH_EVENT_LIMIT)
    : [];
  return {
    lastSseConnectAt: typeof source.lastSseConnectAt === 'string' ? source.lastSseConnectAt : null,
    lastSseDisconnectAt: typeof source.lastSseDisconnectAt === 'string' ? source.lastSseDisconnectAt : null,
    lastReconnectAt: typeof source.lastReconnectAt === 'string' ? source.lastReconnectAt : null,
    lastSyncFailureAt: typeof source.lastSyncFailureAt === 'string' ? source.lastSyncFailureAt : null,
    lastSyncFailureReason: String(source.lastSyncFailureReason || '').slice(0, 240),
    recentEvents: normalizeEventList(source.recentEvents, 'legacy'),
    recentTestEvents: normalizeEventList(source.recentTestEvents, 'test'),
  };
}

async function loadHealth() {
  try {
    const parsed = JSON.parse(await readFile(healthFile, 'utf8'));
    Object.assign(health, normalizeHealthRecord(parsed));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`健康记录读取失败，将从空记录开始：${error.message}`);
  }
}

async function persistHealth() {
  await mkdir(dataDir, { recursive: true });
  await atomicWrite(healthFile, {
    lastSseConnectAt: health.lastSseConnectAt,
    lastSseDisconnectAt: health.lastSseDisconnectAt,
    lastReconnectAt: health.lastReconnectAt,
    lastSyncFailureAt: health.lastSyncFailureAt,
    lastSyncFailureReason: health.lastSyncFailureReason,
    recentEvents: health.recentEvents.slice(-HEALTH_EVENT_LIMIT),
    recentTestEvents: health.recentTestEvents.slice(-HEALTH_EVENT_LIMIT),
  });
}

function queueHealthPersist() {
  healthWriteQueue = healthWriteQueue
    .catch(() => {})
    .then(() => persistHealth())
    .catch(error => console.warn(`健康记录写入失败：${error.message}`));
  return healthWriteQueue;
}

function expireFlowStops() {
  const today = todayKey();
  let changed = false;
  for (const flow of state.flows || []) {
    if (flow.stoppedDate && flow.stoppedDate !== today) {
      delete flow.stoppedDate;
      delete flow.stoppedAt;
      changed = true;
    }
  }
  return changed;
}
expireFlowStops();

function flowStopState(flow) {
  const stoppedToday = Boolean(flow?.stoppedDate) && flow.stoppedDate === todayKey();
  return {
    flowId: flow?.id || '',
    name: flow?.name || '',
    schedule: flow?.schedule || '',
    stoppedToday,
    stoppedDate: stoppedToday ? flow.stoppedDate : '',
    stoppedAt: stoppedToday ? (flow.stoppedAt || null) : null,
  };
}

async function pruneBackups() {
  const names = (await readdir(backupDir)).filter(name => /^workspace-\d{8}\.json$/.test(name)).sort().reverse();
  await Promise.all(names.slice(7).map(name => unlink(join(backupDir, name))));
}

async function ensureDailyBackup() {
  const today = dateLabel();
  if (backupDate === today) return;
  if (backupPromise) return backupPromise;
  backupPromise = (async () => {
    try {
      await mkdir(backupDir, { recursive: true });
      const target = join(backupDir, `workspace-${today}.json`);
      try {
        await readFile(target);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await copyFile(dataFile, target);
      }
      await pruneBackups();
      backupDate = today;
    } catch (error) {
      console.warn('工作台每日备份失败', error);
    } finally {
      backupPromise = null;
    }
  })();
  return backupPromise;
}

await ensureDailyBackup();

async function save(reason, actor = 'agent', clientId = '') {
  expireFlowStops();
  await ensureDailyBackup();
  await atomicWrite(dataFile, state);
  const payload = JSON.stringify({ type: 'state:update', reason, actor, clientId: clientId || '', state });
  for (const response of clients) response.write(`event: state\ndata: ${payload}\n\n`);
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error('invalid_json');
    error.code = 'invalid_json';
    throw error;
  }
}

function requestActor(request, fallback = 'agent') {
  return request.headers['x-agent-name'] || fallback;
}

function requestClientId(request) {
  return request.headers['x-client-id'] || '';
}

function healthSnapshot() {
  const activeTestSseConnections = [...sseClientMeta.values()].filter(item => item.source === 'visual-regression' || item.testRunId).length;
  return {
    ok: true,
    serverTime: new Date().toISOString(),
    startedAt: health.startedAt,
    activeSseConnections: clients.size,
    activeTestSseConnections,
    activeProductionSseConnections: Math.max(0, clients.size - activeTestSseConnections),
    lastSseConnectAt: health.lastSseConnectAt,
    lastSseDisconnectAt: health.lastSseDisconnectAt,
    lastReconnectAt: health.lastReconnectAt,
    lastSyncFailureAt: health.lastSyncFailureAt,
    lastSyncFailureReason: health.lastSyncFailureReason,
    recentEvents: health.recentEvents.slice(-HEALTH_EVENT_LIMIT).reverse(),
    recentTestEvents: health.recentTestEvents.slice(-HEALTH_EVENT_LIMIT).reverse(),
  };
}

function recordHealthEvent(event, reason = '', metadata = {}) {
  const timestamp = new Date().toISOString();
  const source = String(metadata.source || 'browser').slice(0, 120);
  const testRunId = String(metadata.testRunId || '').slice(0, 160);
  const testEvent = source === 'visual-regression' || Boolean(testRunId);
  const eventRecord = {
    event,
    at: timestamp,
    reason: String(reason || '').slice(0, 240),
    actor: String(metadata.actor || '').slice(0, 120),
    clientId: String(metadata.clientId || '').slice(0, 160),
    source,
    testRunId,
  };
  if (testEvent) {
    health.recentTestEvents.push(eventRecord);
    health.recentTestEvents = health.recentTestEvents.slice(-HEALTH_EVENT_LIMIT);
  } else {
    if (event === 'sse_connect' || event === 'reconnect') health.lastSseConnectAt = timestamp;
    if (event === 'sse_disconnect') health.lastSseDisconnectAt = timestamp;
    if (event === 'reconnect') health.lastReconnectAt = timestamp;
    if (event === 'sync_failure') {
      health.lastSyncFailureAt = timestamp;
      health.lastSyncFailureReason = String(reason || '').slice(0, 240);
    }
    health.recentEvents.push(eventRecord);
    health.recentEvents = health.recentEvents.slice(-HEALTH_EVENT_LIMIT);
  }
  return queueHealthPersist().then(() => healthSnapshot());
}

function validateCollectionPayload(collection, input, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'invalid_payload', message: '请求体必须是 JSON 对象' };
  }
  const required = {
    tasks: [['title', '任务标题']],
    notes: [['title', '笔记标题'], ['body', '笔记内容']],
    events: [['time', '日程时间'], ['title', '日程标题']],
    agents: [['name', 'Agent 名称']],
  }[collection] || [];
  for (const [field, label] of required) {
    if (partial && !Object.prototype.hasOwnProperty.call(input, field)) continue;
    if (typeof input[field] !== 'string' || !input[field].trim()) {
      return { error: `${field}_required`, message: `${label}不能为空` };
    }
  }
  if (collection === 'tasks' && input.done !== undefined && typeof input.done !== 'boolean') {
    return { error: 'done_invalid', message: 'done 必须是布尔值' };
  }
  return null;
}

function collectionFor(pathname) {
  const match = pathname.match(/^\/api\/(tasks|notes|events|agents|flows)\/([^/]+)$/);
  return match ? { collection: match[1], id: decodeURIComponent(match[2]) } : null;
}

function newId(prefix) {
  return `${prefix}-${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

const flowStatuses = new Set(['ok', 'running', 'warn', 'fail', 'idle']);
const flowVerbs = { ok: '完成流程', running: '开始流程', warn: '流程需处理', fail: '流程失败', idle: '流程未运行' };
const flowSummaries = { ok: '已完成', running: '运行中', warn: '需处理', fail: '执行失败', idle: '待首次运行' };

function flowActivityNeeded(status) {
  return status === 'warn' || status === 'fail';
}

function isRoutineFlowReportAction(action) {
  return /^(完成流程|开始执行流程)「/.test(String(action || '').trim());
}

function flowRunFields(status) {
  return status === 'idle' ? { lastRun: '', lastRunTs: 0 } : (() => {
    const now = Date.now();
    const date = new Date(now);
    const pad = value => String(value).padStart(2, '0');
    const fields = { lastRun: `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`, lastRunTs: now };
    if (status === 'ok') fields.lastSuccessTs = now;
    return fields;
  })();
}

function activityFlowStatus(item) {
  if (item?.flowStatus) return String(item.flowStatus);
  const action = String(item?.action || '').trim();
  if (/^流程需处理「/.test(action)) return 'warn';
  if (/^(流程失败|执行失败流程)「/.test(action)) return 'fail';
  if (/^完成流程「/.test(action)) return 'ok';
  return '';
}

function resolveFlowActivities(flow, resolvedBy = 'flow-success') {
  const resolvedAt = new Date().toISOString();
  let count = 0;
  for (const item of state.activity || []) {
    const sameFlow = item && (item.flowId === flow.id || (!item.flowId && item.flowName === flow.name));
    if (!sameFlow || item.resolvedAt || !['warn', 'fail'].includes(activityFlowStatus(item))) continue;
    item.resolvedAt = resolvedAt;
    item.resolvedBy = String(resolvedBy || 'flow-success').slice(0, 120);
    item.resolution = '后续运行成功，自动恢复';
    count += 1;
  }
  return count;
}


// 合并后的卡片：旧名称的汇报落到保留卡片，不再按旧名称新建。
const MERGED_AGENT_ALIASES = new Map([
  ['客服自动化', 'a-1797845800347239'],
  ['doubao', 'a-1797845800347239'],
  ['doubao-agent', 'a-1797845800347239'],
  ['Doubao', 'a-1797845800347239'],
  ['weixiu-flow', 'a-1797845800347239'],
  ['豆包agent', 'a-1797845800347239'],
  ['工作助手', 'agent-1798292518335'],
]);
const MERGED_AGENT_PROTECTED_FIELDS = ['id', 'name', 'avatar', 'avatarOriginal', 'ownerLabel', 'handles'];

function reportedAgentName(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return typeof value.name === 'string' ? value.name.trim() : '';
  }
  if (value === undefined || value === null || value === '') return '';
  return String(value).trim();
}

function findAgentByReportedName(agents, name) {
  const reported = reportedAgentName(name);
  const list = Array.isArray(agents) ? agents : [];
  const aliasId = MERGED_AGENT_ALIASES.get(reported);
  if (aliasId) {
    const merged = list.find(item => item && item.id === aliasId);
    if (merged) return { agent: merged, aliased: true };
  }
  const exact = list.find(item => item && item.name === reported) || null;
  return { agent: exact, aliased: false };
}

function applyAliasSafeAgentFields(agent, incoming) {
  if (!incoming || typeof incoming !== 'object') return;
  for (const [key, value] of Object.entries(incoming)) {
    if (MERGED_AGENT_PROTECTED_FIELDS.includes(key)) continue;
    agent[key] = value;
  }
}

function collapseAliasedAgents(list) {
  if (!Array.isArray(list)) return list;
  const next = list.map(item => (item && typeof item === 'object' ? { ...item } : item));
  for (let i = next.length - 1; i >= 0; i -= 1) {
    const agent = next[i];
    if (!agent || typeof agent !== 'object') continue;
    const aliasId = MERGED_AGENT_ALIASES.get(String(agent.name || '').trim());
    if (!aliasId || agent.id === aliasId) continue;
    const target = next.find(item => item && item.id === aliasId);
    if (!target) continue;
    if (agent.status) target.status = agent.status;
    if (agent.detail) target.detail = agent.detail;
    next.splice(i, 1);
  }
  return next;
}

function reportFlow(input) {
  if (!input || typeof input.name !== 'string' || !input.name.trim()) return { error: 'name_required' };
  const status = input.status || 'idle';
  if (!flowStatuses.has(status)) return { error: 'invalid_status' };
  const name = input.name;
  const flows = state.flows || (state.flows = []);
  let flow = flows.find(item => item.name === name);
  const requestedAgent = input.agent !== undefined ? reportedAgentName(input.agent) : '';
  const agentName = requestedAgent || reportedAgentName(flow?.agent) || '客服自动化';
  if (!flow) {
    flow = { id: newId('flow'), name, schedule: '', description: '', agent: agentName, status: 'idle', lastRun: '', lastRunTs: 0, summary: '' };
    flows.unshift(flow);
  }
  flow.status = status;
  flow.summary = input.summary || flowSummaries[status];
  Object.assign(flow, flowRunFields(status));
  if (input.schedule !== undefined) flow.schedule = input.schedule === true ? '' : String(input.schedule);
  if (input.description !== undefined) flow.description = String(input.description);
  if (input.agent !== undefined && requestedAgent) flow.agent = requestedAgent;
  const resolvedActivityCount = status === 'ok' ? resolveFlowActivities(flow, agentName) : 0;
  const activity = flowActivityNeeded(status) ? {
    id: newId('ac'),
    agent: agentName,
    action: `${flowVerbs[status]}「${name}」：${flow.summary}`,
    type: 'flow',
    at: '刚刚',
    ts: Date.now(),
    flowId: flow.id,
    flowName: flow.name,
    flowStatus: status,
  } : null;
  const activityList = activity ? [activity, ...(state.activity || [])].slice(0, 60) : (state.activity || []);
  const agents = [...(state.agents || [])];
  let agent = findAgentByReportedName(agents, agentName).agent;
  const detail = `${name} · ${flow.summary}`;
  if (agent) {
    agent.status = status === 'running' ? '工作中' : '在线';
    agent.detail = detail;
  } else {
    agent = { id: newId('a'), name: agentName, avatar: agentName.slice(0, 1), status: status === 'running' ? '工作中' : '在线', detail, tone: 'blue' };
    agents.push(agent);
  }
  state.agents = agents;
  state.activity = activityList;
  return { flow, activity, resolvedActivityCount };
}

async function readLogDelta(logFile, before) {
  if (!logFile) return '';
  try {
    const text = await readFile(logFile, 'utf8');
    if (before && text.startsWith(before)) return text.slice(before.length);
    return before ? text.split(/\r?\n/).slice(-40).join('\n') : text;
  } catch {
    return '';
  }
}

function cleanupOutcome(delta, elapsedSeconds) {
  const deleted = (delta.match(/\bDELETED\b/g) || []).length;
  const recycleLine = delta.split(/\r?\n/).filter(line => line.includes('RECYCLE')).pop() || '';
  let status = 'ok';
  let recycle = '回收站未记录变化';
  if (/RECYCLE\s+empty/i.test(recycleLine)) recycle = '回收站本已为空';
  else if (/RECYCLE\s+emptied/i.test(recycleLine)) recycle = '回收站已清空';
  else if (/RECYCLE\s+FAILED/i.test(recycleLine)) {
    status = 'warn';
    const detail = (recycleLine.split(/FAILED/i)[1] || '').trim();
    recycle = `回收站清空失败${detail ? `（${detail.slice(0, 60)}）` : ''}`;
  }
  return { status, summary: `已删除 ${deleted} 个文件；${recycle}（耗时 ${elapsedSeconds} 秒）` };
}

function auditOutcome(delta, elapsedSeconds) {
  const lines = delta.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (/未能进入订单审核页|本轮中止|EnsureWin failed|未找到店铺下拉弹窗/.test(delta)) {
    const bad = lines.filter(line => /未能进入订单审核页|本轮中止|EnsureWin failed|未找到店铺下拉弹窗/.test(line)).pop() || '未进入订单审核页';
    return { status: 'fail', summary: `手动审核未完成：${bad.replace(/^\d{4}[-/]\d{2}[-/]\d{2}[^ ]* /, '').slice(0, 80)}` };
  }
  if (/失败弹窗已关闭/.test(delta)) return { status: 'warn', summary: `本轮出现审核失败弹窗，已自动关闭（未强制审核，耗时 ${elapsedSeconds} 秒）` };
  if (/已进入订单审核页/.test(delta)) return { status: 'ok', summary: `已进入订单审核页并完成本轮提交（耗时 ${elapsedSeconds} 秒）` };
  return { status: 'ok', summary: `手动审核执行完成（耗时 ${elapsedSeconds} 秒）` };
}

async function finishFlowRun(flowId, status, summary, clientId = '') {
  const finalSummary = String(summary || flowSummaries[status] || '').slice(0, 120);
  await serializeWrite(async () => {
    const flow = (state.flows || []).find(item => item.id === flowId);
    if (!flow) return;
    flow.status = status;
    flow.summary = finalSummary;
    Object.assign(flow, flowRunFields(status));
    const agentName = flow.agent || '客服自动化';
    if (status === 'ok') resolveFlowActivities(flow, agentName);
    if (flowActivityNeeded(status)) {
      const activity = {
        id: newId('ac'),
        agent: agentName,
        action: `${flowVerbs[status]}「${flow.name}」：${finalSummary}`,
        type: 'flow',
        at: '刚刚',
        ts: Date.now(),
        flowId: flow.id,
        flowName: flow.name,
        flowStatus: status,
      };
      state.activity = [activity, ...(state.activity || [])].slice(0, 60);
    }
    const agents = [...(state.agents || [])];
    let agent = findAgentByReportedName(agents, agentName).agent;
    const detail = `${flow.name} · ${finalSummary}`;
    if (agent) {
      agent.status = '在线';
      agent.detail = detail;
    } else {
      agents.push({ id: newId('a'), name: agentName, avatar: agentName.slice(0, 1), status: '在线', detail, tone: 'blue' });
    }
    state.agents = agents;
    await save('run-flow-finish', 'workbench-runner', clientId);
  });
}

function buildActionProcess(action) {
  if (action.type === 'powershell') {
    return {
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', action.script, ...(action.args || [])],
    };
  }
  if (action.type === 'exe') {
    return { command: action.command, args: action.args || [] };
  }
  return null;
}

async function executeFlowAction(flow, action, clientId = '') {
  const startedAt = Date.now();
  const elapsed = () => Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  try {
    if (action.type === 'health') {
      const t0 = Date.now();
      const response = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`状态码 ${response.status}`);
      const data = await response.json();
      await finishFlowRun(flow.id, 'ok', `API 自检通过（${Date.now() - t0} ms）· ${Object.keys(data || {}).length} 项数据正常`, clientId);
      return;
    }
    const spec = buildActionProcess(action);
    if (!spec) {
      await finishFlowRun(flow.id, 'fail', `未配置可执行命令（${action.type || 'unknown'}）`, clientId);
      return;
    }
    let logBefore = '';
    if (action.logFile) {
      try { logBefore = await readFile(action.logFile, 'utf8'); } catch {}
    }
    let child;
    try {
      child = spawn(spec.command, spec.args, {
        cwd: action.cwd || root,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      await finishFlowRun(flow.id, 'fail', `启动失败：${error.message}`.slice(0, 100), clientId);
      return;
    }
    runningFlows.set(flow.id, { child, startedAt });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-8000); });
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8000); });
    let timedOut = false;
    const timeoutMs = Number(action.timeoutMs) > 0 ? Number(action.timeoutMs) : 300000;
    const timeout = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
    }, timeoutMs);
    const result = await new Promise(resolve => {
      child.once('error', error => resolve({ error }));
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    clearTimeout(timeout);
    const seconds = elapsed();
    if (timedOut) {
      await finishFlowRun(flow.id, 'fail', `手动执行超时（${Math.max(1, Math.round(timeoutMs / 60000))} 分钟）`, clientId);
      return;
    }
    if (result.error) {
      await finishFlowRun(flow.id, 'fail', `启动失败：${result.error.message}`.slice(0, 100), clientId);
      return;
    }
    if (result.code !== 0) {
      const tail = (stderr.trim() || stdout.trim()).split(/\r?\n/).filter(Boolean).pop() || '无输出';
      await finishFlowRun(flow.id, 'fail', `退出码 ${result.code ?? 'null'}：${tail}`.slice(0, 110), clientId);
      return;
    }
    const delta = await readLogDelta(action.logFile, logBefore);
    let outcome;
    if (action.summaryMode === 'cleanup') outcome = cleanupOutcome(delta, seconds);
    else if (action.summaryMode === 'audit') outcome = auditOutcome(delta, seconds);
    else {
      const tail = (stdout.trim() || stderr.trim()).split(/\r?\n/).filter(Boolean).pop();
      outcome = { status: 'ok', summary: tail ? tail.slice(0, 100) : `手动执行完成（耗时 ${seconds} 秒）` };
    }
    await finishFlowRun(flow.id, outcome.status, outcome.summary, clientId);
  } catch (error) {
    await finishFlowRun(flow.id, 'fail', `执行异常：${error.message}`.slice(0, 100), clientId);
  } finally {
    runningFlows.delete(flow.id);
  }
}

function reportTask(input) {
  const activityInput = input?.activity;
  if (!activityInput || typeof activityInput.action !== 'string' || !activityInput.action.trim()) return { status: 400, error: 'activity_action_required' };
  if (input.agent && !input.agent.name) return { status: 400, error: 'agent_name_required' };
  const taskInput = { ...(input.task || {}) };
  const tasks = state.tasks || (state.tasks = []);
  let task;
  if (taskInput.id) {
    task = tasks.find(item => item.id === taskInput.id);
    if (!task) return { status: 404, error: 'resource_not_found' };
    Object.assign(task, taskInput);
  } else {
    task = { id: newId('task'), done: false, priority: 'normal', ...taskInput };
    tasks.unshift(task);
  }
  const routineActivity = activityInput.routine === true || isRoutineFlowReportAction(activityInput.action);
  let activity = null;
  if (!routineActivity) {
    activity = { ...activityInput, id: newId('ac'), at: activityInput.at || '刚刚', ts: activityInput.ts || Date.now(), type: activityInput.type || 'task' };
    state.activity = [activity, ...(state.activity || [])].slice(0, 60);
  }
  let event;
  if (input.event) {
    event = { id: newId('event'), ...input.event };
    (state.events || (state.events = [])).unshift(event);
  }
  let agent;
  if (input.agent) {
    const agentInput = { ...input.agent };
    const agents = state.agents || (state.agents = []);
    const found = findAgentByReportedName(agents, agentInput.name);
    agent = found.agent;
    if (agent && found.aliased) applyAliasSafeAgentFields(agent, agentInput);
    else if (agent) Object.assign(agent, agentInput);
    else {
      agent = { id: newId('agent'), avatar: agentInput.name.slice(0, 1), status: '在线', detail: '已接入工作台', tone: 'blue', ...agentInput };
      agents.push(agent);
    }
  }
  return { task, activity, ...(event ? { event } : {}), ...(agent ? { agent } : {}) };
}

function stopAuditResident() {
  return new Promise(resolve => {
    const script = "$targets = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'AutoHotkey64.exe' -and $_.CommandLine -match 'audit_formal\\.ahk' -and $_.SessionId -ne 1 }; $count = @($targets).Count; $targets | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Write-Output $count";
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      resolve({ killed: 0 });
      return;
    }
    let out = '';
    let settled = false;
    const done = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      done({ killed: 0, timedOut: true });
    }, 10000);
    child.stdout?.on('data', chunk => { out += chunk.toString(); });
    child.once('error', () => done({ killed: 0 }));
    child.once('exit', () => {
      const count = Number.parseInt(out.trim(), 10);
      done({ killed: Number.isFinite(count) ? count : 0 });
    });
  });
}

function serializeWrite(operation) {
  const result = writeQueue.then(operation, operation);
  writeQueue = result.catch(() => {});
  return result;
}

async function handleApi(request, response, url) {
  if (request.method === 'OPTIONS') { response.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, x-agent-name, x-client-id' }); response.end(); return true; }
  if (url.pathname === '/api/health' && request.method === 'GET') { json(response, 200, healthSnapshot()); return true; }
  if (url.pathname === '/api/health' && request.method === 'POST') {
    const input = await body(request);
    if (!input || !healthEvents.has(input.event)) {
      json(response, 400, { error: 'invalid_health_event', message: '健康事件必须是 sse_disconnect、reconnect 或 sync_failure' });
      return true;
    }
    const snapshot = await recordHealthEvent(input.event, input.reason, {
      actor: requestActor(request),
      clientId: requestClientId(request),
      source: input.source || request.headers['x-health-source'] || 'browser',
      testRunId: input.testRunId || request.headers['x-test-run-id'] || '',
    });
    json(response, 200, snapshot);
    return true;
  }
  if (url.pathname === '/api/state' && request.method === 'GET') { json(response, 200, state); return true; }
  if (url.pathname === '/api/events' && request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    response.write(`event: ready\ndata: ${JSON.stringify({ connected: true })}\n\n`);
    clients.add(response);
    const clientId = url.searchParams.get('clientId') || requestClientId(request);
    const source = String(url.searchParams.get('source') || 'browser').slice(0, 120);
    const testRunId = String(url.searchParams.get('testRunId') || '').slice(0, 160);
    const wasSeen = Boolean(clientId && seenSseClientIds.has(clientId));
    if (clientId) seenSseClientIds.add(clientId);
    sseClientMeta.set(response, { clientId, source, testRunId });
    void recordHealthEvent(wasSeen ? 'reconnect' : 'sse_connect', '', { clientId, source, testRunId, actor: requestActor(request, 'browser') });
    request.on('close', () => {
      clients.delete(response);
      const metadata = sseClientMeta.get(response) || {};
      sseClientMeta.delete(response);
      void recordHealthEvent('sse_disconnect', '', { clientId: metadata.clientId || '', source: metadata.source || 'browser', testRunId: metadata.testRunId || '', actor: requestActor(request, 'browser') });
    });
    return true;
  }
  if (url.pathname === '/api/state' && request.method === 'PATCH') {
    let patch = await body(request);
    const result = await serializeWrite(async () => {
      if (patch && Array.isArray(patch.agents)) patch = { ...patch, agents: collapseAliasedAgents(patch.agents) };
      state = { ...state, ...patch };
      await save('patch-state', requestActor(request), requestClientId(request));
      return state;
    });
    json(response, 200, result);
    return true;
  }
  const stopStatusMatch = url.pathname.match(/^\/api\/flows\/([^/]+)\/stop-status$/);
  if (stopStatusMatch && request.method === 'GET') {
    expireFlowStops();
    const id = decodeURIComponent(stopStatusMatch[1]);
    const flow = (state.flows || []).find(item => item.id === id);
    if (!flow) {
      json(response, 404, { error: 'resource_not_found', message: '流程不存在' });
      return true;
    }
    json(response, 200, flowStopState(flow));
    return true;
  }
  const stopMatch = url.pathname.match(/^\/api\/flows\/([^/]+)\/stop$/);
  if (stopMatch && request.method === 'POST') {
    const id = decodeURIComponent(stopMatch[1]);
    const result = await serializeWrite(async () => {
      expireFlowStops();
      const flow = (state.flows || []).find(item => item.id === id);
      if (!flow) return { status: 404, error: 'resource_not_found', message: '流程不存在' };
      const today = todayKey();
      const already = flow.stoppedDate === today;
      if (!already) {
        flow.stoppedDate = today;
        flow.stoppedAt = Date.now();
        const activity = {
          id: newId('ac'),
          agent: flow.agent || '客服自动化',
          action: `手动停止流程「${flow.name}」：今日剩余定时任务不再执行，明日自动恢复`,
          type: 'flow',
          at: '刚刚',
          ts: Date.now(),
          flowId: flow.id,
          flowName: flow.name,
          manual: true,
        };
        state.activity = [activity, ...(state.activity || [])].slice(0, 60);
        await save('stop-flow', requestActor(request, 'user'), requestClientId(request));
      }
      return { stopped: true, already, flow, stop: flowStopState(flow) };
    });
    if (result.error) { json(response, result.status || 400, result); return true; }
    let residentStopped = 0;
    if (result.flow.name === '旺店通ERP自动审核') {
      const kill = await stopAuditResident();
      residentStopped = kill.killed || 0;
    }
    json(response, 200, { ...result, residentStopped, message: '已停止今日定时任务，明日自动恢复' });
    return true;
  }
  const resumeMatch = url.pathname.match(/^\/api\/flows\/([^/]+)\/resume$/);
  if (resumeMatch && request.method === 'POST') {
    const id = decodeURIComponent(resumeMatch[1]);
    const result = await serializeWrite(async () => {
      expireFlowStops();
      const flow = (state.flows || []).find(item => item.id === id);
      if (!flow) return { status: 404, error: 'resource_not_found', message: '流程不存在' };
      const resumed = Boolean(flow.stoppedDate);
      if (resumed) {
        delete flow.stoppedDate;
        delete flow.stoppedAt;
        const activity = {
          id: newId('ac'),
          agent: flow.agent || '客服自动化',
          action: `恢复流程「${flow.name}」今日执行：后续定时任务按原计划继续`,
          type: 'flow',
          at: '刚刚',
          ts: Date.now(),
          flowId: flow.id,
          flowName: flow.name,
          manual: true,
        };
        state.activity = [activity, ...(state.activity || [])].slice(0, 60);
        await save('resume-flow', requestActor(request, 'user'), requestClientId(request));
      }
      return { stopped: false, resumed, flow, stop: flowStopState(flow) };
    });
    if (result.error) { json(response, result.status || 400, result); return true; }
    json(response, 200, result);
    return true;
  }
  if (url.pathname === '/api/report' && request.method === 'POST') {
    const input = await body(request);
    const result = await serializeWrite(async () => {
      const report = reportTask(input);
      if (report.error) return report;
      await save('report', requestActor(request), requestClientId(request));
      return report;
    });
    if (result.error) { json(response, result.status || 400, { error: result.error }); return true; }
    json(response, 200, result);
    return true;
  }
  if (url.pathname === '/api/flows/report' && request.method === 'POST') {
    const input = await body(request);
    const result = await serializeWrite(async () => {
      const report = reportFlow(input);
      if (report.error) return report;
      await save('report-flow', requestActor(request), requestClientId(request));
      return report;
    });
    if (result.error) { json(response, result.error === 'invalid_status' ? 400 : 400, { error: result.error }); return true; }
    json(response, 200, { flow: result.flow, activity: result.activity, resolvedActivityCount: result.resolvedActivityCount || 0 });
    return true;
  }
  const runMatch = url.pathname.match(/^\/api\/flows\/([^/]+)\/run$/);
  if (runMatch && request.method === 'POST') {
    const id = decodeURIComponent(runMatch[1]);
    const flow = (state.flows || []).find(item => item.id === id);
    if (!flow) {
      json(response, 404, { error: 'resource_not_found', message: '流程不存在' });
      return true;
    }
    if (runningFlows.has(id) || flow.status === 'running') {
      json(response, 409, { error: 'already_running', message: '该流程正在执行中，请等待本轮结束' });
      return true;
    }
    const action = flowActions[flow.name];
    if (!action || action.type === 'agent' || !['health', 'powershell', 'exe'].includes(action.type)) {
      json(response, 409, { error: 'no_runner', message: action?.reason || '该流程由豆包定时任务执行，本地暂不能直接启动' });
      return true;
    }
    const startedAt = Date.now();
    const runningFlow = await serializeWrite(async () => {
      flow.status = 'running';
      flow.summary = '手动启动：正在执行…';
      Object.assign(flow, flowRunFields('running'));
      const activity = {
        id: newId('ac'),
        agent: flow.agent || '客服自动化',
        action: `开始流程「${flow.name}」：手动启动，正在执行`,
        type: 'flow',
        at: '刚刚',
        ts: startedAt,
        flowId: flow.id,
        flowName: flow.name,
        manual: true,
      };
      state.activity = [activity, ...(state.activity || [])].slice(0, 60);
      await save('run-flow-start', 'workbench-runner', requestClientId(request));
      return { ...flow };
    });
    json(response, 202, { started: true, flow: runningFlow, message: `已启动「${flow.name}」` });
    void executeFlowAction(flow, action, requestClientId(request));
    return true;
  }
  const resource = collectionFor(url.pathname);
  if (resource && request.method === 'DELETE') {
    const result = await serializeWrite(async () => {
      const collection = state[resource.collection] || [];
      const index = collection.findIndex(entry => entry.id === resource.id);
      if (index < 0) return { status: 404, error: 'resource_not_found' };
      collection.splice(index, 1);
      await save(`delete-${resource.collection}`, requestActor(request), requestClientId(request));
      return { deleted: true };
    });
    if (result.error) { json(response, result.status, { error: result.error }); return true; }
    json(response, 200, result);
    return true;
  }
  const activityMatch = url.pathname.match(/^\/api\/activity\/([^/]+)$/);
  if (activityMatch && request.method === 'PATCH') {
    const id = decodeURIComponent(activityMatch[1]);
    const input = await body(request);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      json(response, 400, { error: 'invalid_payload', message: '请求体必须是 JSON 对象' });
      return true;
    }
    const result = await serializeWrite(async () => {
      const item = (state.activity || []).find(entry => entry.id === id);
      if (!item) return { status: 404, error: 'resource_not_found' };
      if (input.resolved === false) {
        delete item.resolvedAt;
        delete item.resolvedBy;
        delete item.resolution;
      } else {
        const timestamp = typeof input.resolvedAt === 'string' && !Number.isNaN(Date.parse(input.resolvedAt))
          ? input.resolvedAt
          : new Date().toISOString();
        item.resolvedAt = timestamp;
        item.resolvedBy = String(input.resolvedBy || requestActor(request, 'user')).slice(0, 120);
        item.resolution = String(input.resolution || '人工确认已处理').slice(0, 240);
      }
      await save('resolve-activity', requestActor(request), requestClientId(request));
      return { item };
    });
    if (result.error) { json(response, result.status, { error: result.error }); return true; }
    json(response, 200, result.item);
    return true;
  }
  if (activityMatch && request.method === 'DELETE') {
    const id = decodeURIComponent(activityMatch[1]);
    const result = await serializeWrite(async () => {
      const index = (state.activity || []).findIndex(entry => entry.id === id);
      if (index < 0) return { status: 404, error: 'resource_not_found' };
      state.activity.splice(index, 1);
      await save('delete-activity', requestActor(request), requestClientId(request));
      return { deleted: true };
    });
    if (result.error) { json(response, result.status, { error: result.error }); return true; }
    json(response, 200, result);
    return true;
  }
  if (resource && request.method === 'PATCH') {
    const patch = await body(request);
    const validation = validateCollectionPayload(resource.collection, patch, { partial: true });
    if (validation) { json(response, 400, validation); return true; }
    const result = await serializeWrite(async () => {
      const item = state[resource.collection].find(entry => entry.id === resource.id);
      if (!item) return { status: 404, error: 'resource_not_found' };
      Object.assign(item, patch);
      await save(`patch-${resource.collection}`, requestActor(request), requestClientId(request));
      return { item };
    });
    if (result.error) { json(response, result.status, { error: result.error }); return true; }
    json(response, 200, result.item);
    return true;
  }
  if (resource && request.method === 'GET') {
    const item = state[resource.collection].find(entry => entry.id === resource.id);
    json(response, item ? 200 : 404, item || { error: 'resource_not_found' });
    return true;
  }
  const collectionMatch = url.pathname.match(/^\/api\/(tasks|notes|events|agents|flows)$/);
  if (collectionMatch && request.method === 'POST') {
    const collection = collectionMatch[1];
    const incoming = await body(request);
    const validation = validateCollectionPayload(collection, incoming);
    if (validation) { json(response, 400, validation); return true; }
    const item = await serializeWrite(async () => {
      if (collection === 'agents') {
        const found = findAgentByReportedName(state.agents || [], incoming.name);
        if (found.aliased && found.agent) {
          applyAliasSafeAgentFields(found.agent, incoming);
          await save('alias-agent', requestActor(request), requestClientId(request));
          return found.agent;
        }
      }
      const created = { id: `${collection.slice(0, -1)}-${Date.now()}`, ...incoming };
      state[collection].unshift(created);
      await save(`create-${collection}`, requestActor(request), requestClientId(request));
      return created;
    });
    json(response, 201, item);
    return true;
  }
  if (url.pathname === '/api' || url.pathname === '/api/') { json(response, 200, { name: '小茗的工作台 API', version: '1.3', resources: ['/api/state', '/api/health', '/api/tasks/:id', '/api/notes/:id', '/api/events', '/api/agents', '/api/flows', '/api/flows/:id', '/api/flows/:id/run', '/api/flows/:id/stop', '/api/flows/:id/resume', '/api/flows/:id/stop-status', '/api/flows/report', '/api/report', '/api/activity/:id'] }); return true; }
  return false;
}

function contentType(pathname) {
  return { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' }[extname(pathname)] || 'application/octet-stream';
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      if (await handleApi(request, response, url)) return;
      json(response, 404, { error: 'route_not_found' });
      return;
    }
    const relative = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = normalize(join(root, relative));
    if (!file.startsWith(root)) { response.writeHead(403); response.end('Forbidden'); return; }
    let contents;
    try {
      contents = await readFile(file);
    } catch (error) {
      if (error.code === 'ENOENT') { response.writeHead(404); response.end('Not found'); return; }
      throw error;
    }
    response.writeHead(200, { 'Content-Type': contentType(file), 'Cache-Control': 'no-store' });
    response.end(contents);
  } catch (error) {
    if (error?.code === 'invalid_json') {
      if (url.pathname === '/api/state' && request.method === 'PATCH') recordHealthEvent('sync_failure', 'invalid_json');
      json(response, 400, { error: 'invalid_json', message: '请求体不是有效的 JSON' });
      return;
    }
    console.error(error);
    if (url.pathname === '/api/state' && request.method === 'PATCH') recordHealthEvent('sync_failure', error?.message || 'server_error');
    if (!response.headersSent) json(response, 500, { error: 'server_error' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`小茗的工作台已启动 http://localhost:${port}`));
