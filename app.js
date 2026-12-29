const STORAGE_KEY = 'senyu-workbench-state-v1';
const HEALTH_STORAGE_KEY = 'senyu-workbench-health-v1';
const CHANNEL_NAME = 'senyu-workbench';
const CLIENT_ID = window.crypto?.randomUUID?.() || `workbench-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const PAGE_AGENT = encodeURIComponent('小茗工作台页面');
const HEALTH_CONTEXT = (() => {
  const params = new URLSearchParams(window.location.search);
  return {
    source: String(params.get('healthSource') || 'browser').slice(0, 120),
    testRunId: String(params.get('testRunId') || '').slice(0, 160),
  };
})();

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
    { id: 'e3', time: '17:00', title: '散步与阅读', detail: '给自己留一点空白', tone: 'blue' },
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
  shiftWorkflows: null,
  shiftChecks: {},
};

const state = loadState();
const channel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL_NAME) : null;
let serverMode = false;
let hadServerConnection = false;
let eventsSource = null;
let reconnectTimer = null;
let reconnectDelay = 5000;
let connectingPromise = null;
let lastFocusedElement = null;
const MAX_RECONNECT_DELAY = 30000;
const els = {
  nav: [...document.querySelectorAll('.nav-item')],
  grid: document.querySelector('#dashboard-grid'),
  secondary: document.querySelector('#secondary-view'),
  breadcrumb: document.querySelector('#breadcrumb-title'),
  taskList: document.querySelector('#task-list'),
  shiftTaskHead: document.querySelector('#shift-task-head'),
  shiftTaskList: document.querySelector('#shift-task-list'),
  personalTaskBlock: document.querySelector('#personal-task-block'),
  personalTaskCount: document.querySelector('#personal-task-count'),
  taskEmpty: document.querySelector('#task-empty'),
  notesGrid: document.querySelector('#notes-grid'),
  agendaList: document.querySelector('#agenda-list'),
  todayShift: document.querySelector('#today-shift'),
  agentList: document.querySelector('#agent-list'),
  onlineAgentCount: document.querySelector('#online-agent-count'),
  taskCount: document.querySelector('#task-count-chip'),
  taskNavCount: document.querySelector('#task-nav-count'),
  flowNavCount: document.querySelector('#flow-nav-count'),
  flowSummaryLine: document.querySelector('#flow-summary-line'),
  flowMiniList: document.querySelector('#flow-mini-list'),
  flowEmptyMini: document.querySelector('#flow-empty-mini'),
  completedStat: document.querySelector('#completed-stat'),
  completedUnit: document.querySelector('#completed-unit'),
  completedCaption: document.querySelector('#completed-caption'),
  completedProgress: document.querySelector('#completed-progress'),
  flowStat: document.querySelector('#flow-stat'),
  flowStatCaption: document.querySelector('#flow-stat-caption'),
  projectStat: document.querySelector('#project-stat'),
  projectUnit: document.querySelector('#project-unit'),
  projectCaption: document.querySelector('#project-caption'),
  activityStat: document.querySelector('#activity-stat'),
  activityUnit: document.querySelector('#activity-unit'),
  activityCaption: document.querySelector('#activity-caption'),
  focusTime: document.querySelector('#focus-time'),
  focusToggle: document.querySelector('#focus-toggle'),
  focusRing: document.querySelector('#focus-ring'),
  focusRingLabel: document.querySelector('#focus-ring-label'),
  focusLabel: document.querySelector('#focus-label'),
  focusTitle: document.querySelector('#focus-task-title'),
  focusSubtitle: document.querySelector('#focus-subtitle'),
  focusReset: document.querySelector('#focus-reset'),
  waterTodayCount: document.querySelector('#water-today-count'),
  waterNextLabel: document.querySelector('#water-next-label'),
  syncStatus: document.querySelector('#sync-status'),
  syncStatusText: document.querySelector('#sync-status-text'),
  modalBackdrop: document.querySelector('#modal-backdrop'),
  modal: document.querySelector('#modal-content'),
  toast: document.querySelector('#toast'),
  greeting: document.querySelector('#greeting-text'),
};

const viewNames = { today: '今日概览', tasks: '我的任务', notes: '灵感笔记', calendar: '日程安排', flows: '自动化流程', agents: 'Agent 中心', activity: '活动记录' };
const flowStatusMeta = {
  fail: { label: '失败', order: 0 },
  warn: { label: '需处理', order: 1 },
  running: { label: '运行中', order: 2 },
  ok: { label: '正常', order: 3 },
  idle: { label: '未运行', order: 4 },
};
const flowStatus = value => flowStatusMeta[value] || flowStatusMeta.idle;
const flowsOf = () => Array.isArray(state.flows) ? state.flows : [];
const sortedFlows = () => flowsOf().slice().sort((a, b) => {
  const order = flowStatus(a.status).order - flowStatus(b.status).order;
  return order || String(a.name).localeCompare(String(b.name), 'zh-CN');
});

function latestFlow(flows = flowsOf()) {
  const withTimestamp = flows.filter(flow => Number.isFinite(Number(flow.lastRunTs)) && Number(flow.lastRunTs) > 0);
  if (withTimestamp.length) return withTimestamp.reduce((latest, flow) => Number(flow.lastRunTs) > Number(latest.lastRunTs) ? flow : latest);
  return flows.filter(flow => flow.lastRun).slice().sort((a, b) => String(b.lastRun).localeCompare(String(a.lastRun), 'zh-CN'))[0] || null;
}

function latestFlowTime(flow) {
  if (!flow?.lastRun) return '暂无';
  const match = String(flow.lastRun).match(/(\d{2}:\d{2})$/);
  return match ? match[1] : flow.lastRun;
}

function flowAgeLabel(ageMs) {
  const minutes = Math.max(0, Math.floor(ageMs / 60000));
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

function flowFreshnessMeta(flow, now = Date.now()) {
  const timestamp = Number(flow?.lastRunTs);
  if (flow?.status === 'running') return { label: '本轮运行中', stale: false };
  if (!Number.isFinite(timestamp) || timestamp <= 0) return { label: '尚未运行', stale: false };
  const ageMs = Math.max(0, now - timestamp);
  const schedule = String(flow.schedule || '');
  let threshold = 0;
  if (/每小时|整点/.test(schedule)) threshold = 2.5 * 60 * 60 * 1000;
  else if (/每日|每天/.test(schedule)) threshold = 36 * 60 * 60 * 1000;
  else if (/每周/.test(schedule)) threshold = 8 * 24 * 60 * 60 * 1000;
  else if (/每月/.test(schedule)) threshold = 35 * 24 * 60 * 60 * 1000;
  return { label: `最近运行 ${flowAgeLabel(ageMs)}`, stale: Boolean(threshold && ageMs > threshold) };
}

function flowLoginWarning(flow) {
  const text = `${flow?.summary || ''} ${flow?.description || ''}`;
  return /登录(?:态)?(?:失效|已过期|过期)|重新登录|登录失败|无法登录/.test(text);
}

function flowFreshnessMarkup(flow) {
  const freshness = flowFreshnessMeta(flow);
  return `<span class="flow-freshness${freshness.stale ? ' is-stale' : ''}">${escapeText(freshness.label)}</span>`;
}

function flowLoginWarningMarkup(flow) {
  return flowLoginWarning(flow) ? '<span class="flow-login-warning">需要重新登录</span>' : '';
}

function flowStatusMarkup(flow) {
  const status = flowStatus(flow.status);
  const key = flowStatusMeta[flow.status] ? flow.status : 'idle';
  return `<span class="flow-status ${key}"><span class="flow-status-dot"></span>${status.label}</span>`;
}

function activityTypeLabel(item) {
  return item.type === 'flow' ? '流程' : item.type === 'note' ? '笔记' : item.type === 'event' ? '日程' : '任务';
}

function activityTimeLabel(item) {
  if (item.ts === undefined || item.ts === null || item.ts === '') return item.at || '';
  const timestamp = typeof item.ts === 'number' ? item.ts : Date.parse(item.ts);
  if (!Number.isFinite(timestamp)) return item.at || '';
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return '刚刚';
  if (seconds < 60 * 60) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 24 * 60 * 60) return `${Math.floor(seconds / (60 * 60))} 小时前`;
  if (seconds < 48 * 60 * 60) return '昨天';
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

let activeActivityTab = 'pending';
const openActivityGroups = new Set();
const ACTIVITY_GROUP_WINDOW_MS = 60 * 60 * 1000;

function activityFlowMeta(item) {
  const action = String(item?.action || '').trim();
  const match = action.match(/^(完成流程|开始流程|开始执行流程|流程需处理|流程失败|执行失败流程|流程未运行|手动停止流程|恢复流程)「([^」]+)」/);
  const verb = match ? match[1] : '';
  const flowName = item?.flowName || (match ? match[2] : '');
  const manual = Boolean(item?.manual) || verb === '手动停止流程' || verb === '恢复流程' || (verb === '开始流程' && action.includes('手动启动'));
  let flowStatus = item?.flowStatus || '';
  if (!flowStatus) {
    if (verb === '流程需处理') flowStatus = 'warn';
    else if (verb === '流程失败' || verb === '执行失败流程') flowStatus = 'fail';
    else if (verb === '完成流程') flowStatus = 'ok';
    else if (verb === '开始流程' || verb === '开始执行流程') flowStatus = 'running';
    else if (verb === '流程未运行') flowStatus = 'idle';
    else if (verb === '手动停止流程') flowStatus = 'stop';
    else if (verb === '恢复流程') flowStatus = 'resume';
  }
  return { flowName, flowStatus, manual, verb };
}

function isAttentionFlowActivity(item) {
  const meta = activityFlowMeta(item);
  return Boolean(meta.flowName) && !meta.manual && (meta.flowStatus === 'warn' || meta.flowStatus === 'fail');
}

function isPendingFlowActivity(item) {
  return isAttentionFlowActivity(item) && !item?.resolvedAt;
}

function activityResolutionLabel(item) {
  if (!item?.resolvedAt) return '';
  return item.resolution || (item.resolvedBy === 'flow-success' ? '后续成功，已自动恢复' : '已确认处理');
}

function activityResolveButton(item) {
  if (!isPendingFlowActivity(item)) return '';
  return `<button type="button" class="activity-resolve-button" data-action="resolve-activity" data-activity-id="${escapeText(item.id)}">标记已处理</button>`;
}

function isRoutineFlowActivity(item) {
  const meta = activityFlowMeta(item);
  if (!meta.flowName || meta.manual) return false;
  return meta.flowStatus === 'ok' || meta.flowStatus === 'running' || meta.flowStatus === 'idle';
}

function activityTimestamp(item) {
  const num = Number(item?.ts);
  if (Number.isFinite(num) && num > 0) return num;
  const parsed = Date.parse(item?.ts || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function activityDayKey(item) {
  const ts = activityTimestamp(item);
  return ts ? localDateKey(new Date(ts)) : '';
}

function activityFullTime(item) {
  const ts = activityTimestamp(item);
  if (!ts) return item.at || '';
  const date = new Date(ts);
  const pad = value => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function activitySummaryText(item) {
  const action = String(item?.action || '');
  const end = action.indexOf('」');
  return end >= 0 ? action.slice(end + 1).replace(/^：/, '') : action;
}

function activityFlowStatusLabel(flowStatus) {
  return { warn: '需处理', fail: '失败', ok: '完成', running: '运行中', idle: '未运行', stop: '手动停止', resume: '恢复执行' }[flowStatus] || '流程';
}

function activityItemsForTab(tab) {
  const agent = activityAgentFilter ? agentById(activityAgentFilter) : null;
  const agentActivityIds = agent ? new Set(activitiesOfAgent(agent).map(item => item.id)) : null;
  const items = [...(state.activity || [])]
    .filter(item => !agentActivityIds || agentActivityIds.has(item.id))
    .sort((a, b) => activityTimestamp(b) - activityTimestamp(a));
  if (tab === 'pending') return items.filter(isPendingFlowActivity);
  if (tab === 'today') {
    const today = localDateKey();
    return items.filter(item => activityDayKey(item) === today && !isRoutineFlowActivity(item));
  }
  return items;
}

function activityGroupKey(item) {
  const meta = activityFlowMeta(item);
  if (!meta.flowName || meta.manual) return '';
  return `${meta.flowName}::${meta.flowStatus || 'flow'}`;
}

function groupActivities(items) {
  const groups = [];
  const openByKey = new Map();
  for (const item of items) {
    const key = activityGroupKey(item);
    const ts = activityTimestamp(item);
    if (!key) { groups.push({ key: '', items: [item], latestTs: ts }); continue; }
    const current = openByKey.get(key);
    if (current && current.latestTs - ts <= ACTIVITY_GROUP_WINDOW_MS) {
      current.items.push(item);
      continue;
    }
    const group = { key, items: [item], latestTs: ts };
    groups.push(group);
    openByKey.set(key, group);
  }
  return groups;
}

function activityItemMarkup(item, groupKey = '') {
  const meta = activityFlowMeta(item);
  if (!groupKey) {
    const resolution = activityResolutionLabel(item);
    const isAttention = isAttentionFlowActivity(item);
    const status = isAttention ? (resolution || activityFlowStatusLabel(meta.flowStatus)) : '已同步';
    const statusClass = item.resolvedAt ? 'resolved' : meta.flowStatus === 'fail' ? 'failed' : meta.flowStatus === 'warn' ? 'pending' : '';
    return `<div class="table-row"><div><strong>${escapeText(item.agent)}</strong><br><span>${escapeText(item.action)}</span>${resolution ? `<small class="activity-resolution">${escapeText(resolution)} · ${escapeText(activityTimeLabel({ ts: Date.parse(item.resolvedAt) }))}</small>` : ''}</div><span>${escapeText(activityTypeLabel(item))}</span><span>${escapeText(activityTimeLabel(item))}</span><span class="table-status ${statusClass}">${escapeText(status)}${activityResolveButton(item)}</span></div>`;
  }
  const statusLabel = activityFlowStatusLabel(meta.flowStatus);
  const resolved = Boolean(item.resolvedAt);
  const statusClass = resolved ? 'resolved' : meta.flowStatus === 'fail' ? 'failed' : meta.flowStatus === 'warn' ? 'pending' : '';
  const groupStatusLabel = resolved ? activityResolutionLabel(item) : statusLabel;
  return `<details class="activity-group" data-activity-group="${escapeText(groupKey)}"${openActivityGroups.has(groupKey) ? ' open' : ''}>
    <summary class="table-row activity-group-summary">
      <span class="activity-group-main"><span class="activity-group-title"><strong>${escapeText(meta.flowName)} · ${escapeText(groupStatusLabel)}</strong><span class="activity-count">×${item.__count}</span></span><span class="activity-group-summary-text">${escapeText(activitySummaryText(item))}</span></span>
      <span>流程</span>
      <span>${escapeText(activityTimeLabel(item))}</span>
      <span class="table-status ${statusClass}">${escapeText(groupStatusLabel)}${activityResolveButton(item)}</span>
    </summary>
    <div class="activity-group-detail">${item.__items.map(entry => `<div class="activity-detail-row"><span>${escapeText(activityFullTime(entry))}</span><div><strong>${escapeText(entry.agent)}</strong><p>${escapeText(entry.action)}</p>${entry.resolvedAt ? `<small class="activity-resolution">${escapeText(activityResolutionLabel(entry))}</small>` : activityResolveButton(entry)}</div></div>`).join('')}</div>
  </details>`;
}

function renderActivityRows(items) {
  if (!items.length) return '<div class="activity-empty"><strong>暂无记录</strong><span>切换到其他分页看看，或等待新的变化。</span></div>';
  return groupActivities(items).map(group => {
    if (group.items.length === 1) return activityItemMarkup(group.items[0]);
    const latest = { ...group.items[0], __count: group.items.length, __items: group.items };
    return activityItemMarkup(latest, `${group.key}::${group.items[group.items.length - 1].id}`);
  }).join('');
}
let activeView = 'today';
let selectedRosterMonth = '';
let toastTimer = null;
let activeOffWorkKey = '';
let activeWaterHourKey = '';
const SHIFT_CODE_BY_NAME = { '早': 'early', '中': 'mid', '晚': 'late' };
const WATER_ENABLED_KEY = 'workbench:water:enabled';
const WATER_SNOOZE_KEY = 'workbench:water:snooze';
const WATER_LOG_PREFIX = 'workbench:water:log:';
const WATER_HANDLED_PREFIX = 'workbench:water:handled:';

function loadState() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return structuredClone(seed);
  try {
    const parsed = JSON.parse(raw);
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : structuredClone(seed.tasks),
      notes: Array.isArray(parsed.notes) ? parsed.notes : structuredClone(seed.notes),
      events: Array.isArray(parsed.events) ? parsed.events : structuredClone(seed.events),
      agents: Array.isArray(parsed.agents) ? parsed.agents : structuredClone(seed.agents),
      activity: Array.isArray(parsed.activity) ? parsed.activity : structuredClone(seed.activity),
      flows: Array.isArray(parsed.flows) ? parsed.flows : [],
      roster: parsed.roster || null,
      rosters: parsed.rosters && typeof parsed.rosters === 'object' && !Array.isArray(parsed.rosters) ? parsed.rosters : null,
      shiftWorkflows: parsed.shiftWorkflows && typeof parsed.shiftWorkflows === 'object' ? parsed.shiftWorkflows : null,
      shiftChecks: parsed.shiftChecks && typeof parsed.shiftChecks === 'object' && !Array.isArray(parsed.shiftChecks) ? parsed.shiftChecks : {},
    };
  } catch (error) {
    console.warn('工作台数据读取失败，使用初始数据', error);
    return structuredClone(seed);
  }
}

function apiContextAvailable() {
  return window.location.protocol === 'http:' || window.location.protocol === 'https:';
}

function loadClientHealth() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HEALTH_STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

let clientHealth = loadClientHealth();
let serverHealth = null;
let healthFetchPromise = null;

const healthEventLabels = {
  sse_connect: 'SSE 连接',
  sse_disconnect: 'SSE 断线',
  reconnect: 'SSE 重连',
  sync_failure: '同步失败',
};

function healthTimeLabel(value) {
  if (!value) return '暂无';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function healthDiagnosticMarkup(snapshot) {
  const health = snapshot && snapshot.ok ? snapshot : null;
  const recentEvents = Array.isArray(health?.recentEvents) ? health.recentEvents.slice(0, 5) : [];
  const eventRows = recentEvents.length
    ? `<ul class="health-event-list">${recentEvents.map(item => `<li><div><strong>${escapeText(healthEventLabels[item.event] || item.event)}</strong><time datetime="${escapeText(item.at || '')}">${escapeText(healthTimeLabel(item.at))}</time></div>${item.reason ? `<small>${escapeText(item.reason)}</small>` : ''}</li>`).join('')}</ul>`
    : '<p class="health-empty">暂无健康事件</p>';
  const connectionLabel = health
    ? `正常 · ${Number(health.activeSseConnections || 0)} 个 SSE 连接`
    : '等待 API 健康数据';
  const connectionClass = health ? 'is-ok' : 'is-muted';
  return `<section class="health-diagnostic" data-health-diagnostic aria-labelledby="health-diagnostic-title"><div class="health-diagnostic-head"><div><p class="panel-kicker">HEALTH</p><h3 id="health-diagnostic-title">连接诊断</h3></div><span class="health-diagnostic-state ${connectionClass}">${escapeText(connectionLabel)}</span></div><div class="health-metrics"><div><span>最近重连</span><strong>${escapeText(healthTimeLabel(health?.lastReconnectAt))}</strong></div><div><span>最近断线</span><strong>${escapeText(healthTimeLabel(health?.lastSseDisconnectAt))}</strong></div><div><span>最近同步失败</span><strong>${escapeText(healthTimeLabel(health?.lastSyncFailureAt))}</strong></div></div><div class="health-events"><div class="health-events-head"><strong>最近事件</strong><span>保留 ${recentEvents.length || 0} 条</span></div>${eventRows}</div></section>`;
}

function updateHealthDiagnostic() {
  const current = document.querySelector('[data-health-diagnostic]');
  if (current) current.outerHTML = healthDiagnosticMarkup(serverHealth);
}

function refreshServerHealth() {
  if (!apiContextAvailable()) return Promise.resolve(null);
  if (healthFetchPromise) return healthFetchPromise;
  healthFetchPromise = fetch('/api/health', { cache: 'no-store' })
    .then(response => response.ok ? response.json() : null)
    .then(next => {
      if (next) {
        serverHealth = next;
        if (activeView === 'agents') updateHealthDiagnostic();
      }
      return next;
    })
    .catch(error => {
      console.warn('工作台健康状态读取失败', error);
      return null;
    })
    .finally(() => { healthFetchPromise = null; });
  return healthFetchPromise;
}

function reportHealthEvent(event, reason = '') {
  const timestamp = new Date().toISOString();
  if (event === 'sse_disconnect') clientHealth.lastSseDisconnectAt = timestamp;
  if (event === 'reconnect') clientHealth.lastReconnectAt = timestamp;
  if (event === 'sync_failure') {
    clientHealth.lastSyncFailureAt = timestamp;
    clientHealth.lastSyncFailureReason = String(reason || '').slice(0, 240);
  }
  localStorage.setItem(HEALTH_STORAGE_KEY, JSON.stringify(clientHealth));
  if (!apiContextAvailable()) return Promise.resolve(false);
  return fetch('/api/health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-agent-name': PAGE_AGENT, 'x-client-id': CLIENT_ID },
    body: JSON.stringify({ event, reason: String(reason || '').slice(0, 240), source: HEALTH_CONTEXT.source, testRunId: HEALTH_CONTEXT.testRunId }),
  }).then(response => response.ok).catch(() => false);
}

function setConnectionStatus(status, text) {
  if (!els.syncStatus) return;
  els.syncStatus.dataset.status = status;
  if (els.syncStatusText) els.syncStatusText.textContent = text;
}

function closeEventsSource() {
  if (!eventsSource) return;
  eventsSource.close();
  eventsSource = null;
}

function scheduleReconnect() {
  if (!apiContextAvailable() || reconnectTimer || serverMode) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    void connectServer();
  }, delay);
}

function markServerOffline(message = '本地 API 未连接，已使用本地缓存') {
  const shouldReportDisconnect = hadServerConnection && serverMode;
  serverMode = false;
  closeEventsSource();
  setConnectionStatus('offline', message);
  if (shouldReportDisconnect) void reportHealthEvent('sse_disconnect', message);
  scheduleReconnect();
}

function markServerOnline() {
  const reconnecting = hadServerConnection && !serverMode;
  serverMode = true;
  hadServerConnection = true;
  reconnectDelay = 5000;
  if (reconnectTimer) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  setConnectionStatus('online', '本地 API 已连接');
  void refreshServerHealth();
  if (reconnecting) void reportHealthEvent('reconnect');
}

function persist(reason = 'local-update') {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  channel?.postMessage({ type: 'state:update', reason, state });
  if (serverMode) void syncServer().catch(error => {
    console.warn('工作台 API 同步失败', error);
    void reportHealthEvent('sync_failure', error.message);
    markServerOffline('本地 API 连接中断，已使用本地缓存');
  });
  renderAll();
}

async function syncServer() {
  const response = await fetch('/api/state', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-agent-name': PAGE_AGENT, 'x-client-id': CLIENT_ID },
    body: JSON.stringify(state),
  });
  if (!response.ok) throw new Error(`API 同步失败: ${response.status}`);
  markServerOnline();
}

function applyIncoming(next, message = '') {
  Object.assign(state, next);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  renderAll();
  if (message) showToast(message);
}

async function connectServer() {
  if (!apiContextAvailable()) {
    setConnectionStatus('offline', '本地模式，未连接 API');
    return false;
  }
  if (connectingPromise) return connectingPromise;
  connectingPromise = (async () => {
    setConnectionStatus('connecting', '正在连接本地 API…');
    try {
      const response = await fetch('/api/state', { cache: 'no-store' });
      if (!response.ok) throw new Error(`API 连接失败: ${response.status}`);
      const remote = await response.json();
      markServerOnline();
      applyIncoming(remote);
      closeEventsSource();
      const eventQuery = new URLSearchParams({ clientId: CLIENT_ID, source: HEALTH_CONTEXT.source });
      if (HEALTH_CONTEXT.testRunId) eventQuery.set('testRunId', HEALTH_CONTEXT.testRunId);
      const events = new EventSource(`/api/events?${eventQuery.toString()}`);
      eventsSource = events;
      events.addEventListener('ready', () => {
        if (events !== eventsSource) return;
        markServerOnline();
      });
      events.addEventListener('state', event => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.clientId && payload.clientId === CLIENT_ID) return;
          if (payload.state) applyIncoming(payload.state, '已同步其他 agent 的更新');
        } catch (error) {
          console.warn('工作台 SSE 数据无效', error);
        }
      });
      events.onerror = () => {
        if (events !== eventsSource) return;
        markServerOffline('实时同步中断，正在重连…');
      };
      return true;
    } catch (error) {
      console.warn('工作台 API 连接失败', error);
      markServerOffline('本地 API 未连接，已使用本地缓存');
      return false;
    }
  })();
  try {
    return await connectingPromise;
  } finally {
    connectingPromise = null;
  }
}

function ownerTagMarkup(label, agentId = '') {
  const text = String(label || '').trim();
  if (!text) return '';
  const unknown = text === '未标明' || text.includes('未确认');
  const agentAttr = agentId ? ' data-agent-id="' + escapeText(agentId) + '"' : '';
  const hint = agentId ? '在 Agent 中心定位这张卡片；在其他位置查看「' + text + '」的任务' : '查看「' + text + '」的任务';
  return '<button type="button" class="owner-tag is-clickable' + (unknown ? ' is-unknown' : '') + '" data-action="owner-tag" data-owner-label="' + escapeText(text) + '"' + agentAttr + ' title="' + escapeText(hint) + '">' + escapeText(text) + '</button>';
}

// ---- 板块联动：任务 ↔ 流程 ↔ SOP 笔记 ↔ Agent 卡片 ----
let taskOwnerFilter = '';
let taskFlowFilter = '';
let taskAgentFilter = '';
let activityAgentFilter = '';

function flowById(id) {
  return id ? flowsOf().find(flow => flow.id === id) || null : null;
}

function agentById(id) {
  return id ? (state.agents || []).find(agent => agent.id === id) || null : null;
}

function tasksOfFlow(flowId) {
  return state.tasks.filter(task => task.flowId && task.flowId === flowId);
}

function notesOfFlow(flowId) {
  return state.notes.filter(note => note.flowId && note.flowId === flowId);
}

function flowsOfAgentCard(agentId) {
  return flowsOf().filter(flow => flow.ownerCard && flow.ownerCard === agentId);
}

function tasksOfAgentCard(agentId) {
  const flowIds = new Set(flowsOfAgentCard(agentId).map(flow => flow.id));
  return state.tasks.filter(task => task.ownerCard === agentId || (!task.ownerCard && task.flowId && flowIds.has(task.flowId)));
}

function activitiesOfAgent(agentOrId) {
  const agent = typeof agentOrId === 'string' ? agentById(agentOrId) : agentOrId;
  if (!agent) return [];
  const names = [agent.name, agent.agentName].filter(Boolean).map(value => String(value).trim());
  return (state.activity || []).filter(item => names.includes(String(item.agent || '').trim()));
}

function agentQuickActionsMarkup(agent) {
  const taskCount = tasksOfAgentCard(agent.id).length;
  const activityCount = activitiesOfAgent(agent).length;
  return `<div class="agent-actions" aria-label="${escapeText(agent.name)}快捷操作"><button type="button" class="agent-action" data-action="open-agent-tasks" data-agent-id="${escapeText(agent.id)}" title="查看该 Agent 负责的任务">任务 <span>${taskCount}</span></button><button type="button" class="agent-action" data-action="open-agent-activity" data-agent-id="${escapeText(agent.id)}" title="查看该 Agent 最近活动">活动 <span>${activityCount}</span></button></div>`;
}

function agentExpandMarkup(agent, { full = false } = {}) {
  const detail = full
    ? `${agent.detail || '暂无详情'}。它可以读取任务、笔记和日程，也能在你允许时写入变更。`
    : (agent.detail || '暂无详情');
  return `<details class="agent-detail-expand"><summary><span class="agent-detail-expand-open">展开详情</span><span class="agent-detail-expand-close">收起详情</span></summary><div>${escapeText(detail)}</div></details>`;
}

function activityFilterBarMarkup() {
  if (!activityAgentFilter) return '';
  const agent = agentById(activityAgentFilter);
  return `<div class="activity-filter-bar" role="status"><span>当前 Agent</span><strong>${escapeText(agent?.name || activityAgentFilter)}</strong><button type="button" data-action="clear-activity-filter">清除筛选</button></div>`;
}

function groupTasksByTitle(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    if (!groups.has(task.title)) groups.set(task.title, []);
    groups.get(task.title).push(task);
  }
  return [...groups.entries()];
}

function taskFlowLinkMarkup(task) {
  const flow = flowById(task.flowId);
  if (!flow) return '';
  return '<button type="button" class="link-chip link-flow" data-action="open-flow" data-flow-id="' + escapeText(flow.id) + '" title="打开对应的自动化流程">流程 · ' + escapeText(flow.name) + ' ↗</button>';
}

function flowLinksMarkup(flow) {
  const card = agentById(flow.ownerCard);
  const tasks = tasksOfFlow(flow.id);
  const notes = notesOfFlow(flow.id);
  const cardBit = card
    ? '<button type="button" class="link-chip" data-action="open-agent" data-agent-id="' + escapeText(card.id) + '" title="在 Agent 中心定位这张卡片">负责卡片 · ' + escapeText(card.name) + ' ↗</button>'
    : '<span class="link-empty">未关联 Agent 卡片</span>';
  const taskBits = tasks.length
    ? groupTasksByTitle(tasks).map(([title, items]) => '<button type="button" class="link-chip" data-action="open-flow-tasks" data-flow-id="' + escapeText(flow.id) + '" title="在我的任务中查看这些任务">' + escapeText(title) + ' · ' + items.length + ' 条 ↗</button>').join('')
    : '<span class="link-empty">暂无对应任务</span>';
  const noteBits = notes.length
    ? notes.map(note => '<button type="button" class="link-chip" data-action="open-note" data-note-id="' + escapeText(note.id) + '" title="打开这篇 SOP 笔记">' + escapeText(note.title) + ' ↗</button>').join('')
    : '<span class="link-empty">暂无对应 SOP</span>';
  return '<div class="flow-links"><div class="flow-link-row"><span class="flow-meta-key">关联卡片</span>' + cardBit + '</div><div class="flow-link-row"><span class="flow-meta-key">关联任务</span>' + taskBits + '</div><div class="flow-link-row"><span class="flow-meta-key">SOP</span>' + noteBits + '</div></div>';
}

function agentLinksMarkup(agent) {
  const flows = flowsOfAgentCard(agent.id);
  const tasks = tasksOfAgentCard(agent.id);
  const activities = activitiesOfAgent(agent);
  const flowBits = flows.length
    ? flows.map(flow => '<button type="button" class="link-chip" data-action="open-flow" data-flow-id="' + escapeText(flow.id) + '" title="打开这条自动化流程">' + escapeText(flow.name) + ' ↗</button>').join('')
    : '<span class="link-empty">暂无关联流程</span>';
  const taskBits = tasks.length
    ? groupTasksByTitle(tasks).map(([title, items]) => {
        const flow = flowById(items[0].flowId);
        const attrs = flow
          ? ' data-action="open-flow-tasks" data-flow-id="' + escapeText(flow.id) + '"'
          : ' data-action="open-agent-tasks" data-agent-id="' + escapeText(agent.id) + '"';
        return '<button type="button" class="link-chip"' + attrs + ' title="在我的任务中查看这些任务">' + escapeText(title) + ' · ' + items.length + ' 条 ↗</button>';
      }).join('')
    : '<span class="link-empty">暂无关联任务</span>';
  const activityBit = activities.length
    ? '<button type="button" class="link-chip" data-action="open-agent-activity" data-agent-id="' + escapeText(agent.id) + '" title="查看该 Agent 最近活动">查看最近活动 · ' + activities.length + ' 条 ↗</button>'
    : '<span class="link-empty">暂无活动记录</span>';
  return '<div class="agent-links"><div class="flow-link-row"><span class="flow-meta-key">负责的流程</span>' + flowBits + '</div><div class="flow-link-row"><span class="flow-meta-key">负责的任务</span>' + taskBits + '<span class="link-count">共 ' + tasks.length + ' 条</span></div><div class="flow-link-row"><span class="flow-meta-key">最近活动</span>' + activityBit + '</div></div>';
}

function noteFlowLinkMarkup(note) {
  const flow = flowById(note.flowId);
  if (!flow) return '';
  return '<button type="button" class="link-chip note-flow-link" data-action="open-flow" data-flow-id="' + escapeText(flow.id) + '" title="打开对应的自动化流程">流程 · ' + escapeText(flow.name) + ' ↗</button>';
}

function highlightElement(element) {
  if (!element) return;
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  element.classList.remove('is-linked-focus');
  void element.offsetWidth;
  element.classList.add('is-linked-focus');
  window.setTimeout(() => element.classList.remove('is-linked-focus'), 3200);
}

function findByData(selector, key, value) {
  return Array.from(document.querySelectorAll(selector)).find(element => element.dataset[key] === value) || null;
}

function openFlowItem(flowId) {
  setView('flows', { keepScroll: true });
  window.setTimeout(() => highlightElement(findByData('.flow-row[data-flow-id]', 'flowId', flowId)), 60);
}

function openAgentCard(agentId) {
  setView('agents', { keepScroll: true });
  window.setTimeout(() => highlightElement(findByData('.agent-detail[data-agent-id]', 'agentId', agentId)), 60);
}

function openNoteItem(noteId) {
  setView('notes', { keepScroll: true });
  const card = findByData('.note-card[data-note-id]', 'noteId', noteId);
  window.setTimeout(() => highlightElement(card), 60);
  const note = state.notes.find(item => item.id === noteId);
  if (note) openModal('note', note);
}

function openTaskList(filters = {}) {
  taskOwnerFilter = filters.owner || '';
  taskFlowFilter = filters.flow || '';
  taskAgentFilter = filters.agent || '';
  setView('tasks');
}

function clearTaskFilters() {
  taskOwnerFilter = '';
  taskFlowFilter = '';
  taskAgentFilter = '';
}

function taskFilterBarMarkup() {
  const chips = [];
  if (taskOwnerFilter) chips.push('负责标签：' + taskOwnerFilter);
  if (taskFlowFilter) chips.push('流程：' + (flowById(taskFlowFilter)?.name || taskFlowFilter));
  if (taskAgentFilter) chips.push('Agent 卡片：' + (agentById(taskAgentFilter)?.name || taskAgentFilter));
  if (!chips.length) return '';
  return '<div class="task-filter-bar" role="status"><span class="task-filter-label">当前筛选</span>' + chips.map(text => '<span class="task-filter-chip">' + escapeText(text) + '</span>').join('') + '<button type="button" class="task-filter-clear" data-action="clear-task-filter">清除筛选</button></div>';
}

function filteredTasks() {
  const agentTaskIds = taskAgentFilter ? new Set(tasksOfAgentCard(taskAgentFilter).map(task => task.id)) : null;
  return state.tasks.filter(task => {
    if (taskOwnerFilter && String(task.ownerLabel || '').trim() !== taskOwnerFilter) return false;
    if (taskFlowFilter && task.flowId !== taskFlowFilter) return false;
    if (agentTaskIds && !agentTaskIds.has(task.id)) return false;
    return true;
  });
}

function handleLinkAction(event) {
  const target = event.target.closest('[data-action="owner-tag"], [data-action="open-flow"], [data-action="open-agent"], [data-action="open-note"], [data-action="open-flow-tasks"], [data-action="open-agent-tasks"], [data-action="open-agent-activity"], [data-action="clear-task-filter"], [data-action="clear-activity-filter"]');
  if (!target) return false;
  event.preventDefault();
  event.stopPropagation();
  const action = target.dataset.action;
  if (action === 'owner-tag') {
    const card = target.closest('.agent-detail[data-agent-id]');
    if (activeView === 'agents' && card && target.dataset.agentId) {
      highlightElement(card);
    } else {
      openTaskList({ owner: target.dataset.ownerLabel });
    }
  } else if (action === 'open-flow') {
    openFlowItem(target.dataset.flowId);
  } else if (action === 'open-agent') {
    openAgentCard(target.dataset.agentId);
  } else if (action === 'open-note') {
    openNoteItem(target.dataset.noteId);
  } else if (action === 'open-flow-tasks') {
    openTaskList({ flow: target.dataset.flowId });
  } else if (action === 'open-agent-tasks') {
    openTaskList({ agent: target.dataset.agentId });
  } else if (action === 'open-agent-activity') {
    activityAgentFilter = target.dataset.agentId || '';
    activeActivityTab = 'all';
    setView('activity');
  } else if (action === 'clear-task-filter') {
    clearTaskFilters();
    renderSecondary('tasks');
  } else if (action === 'clear-activity-filter') {
    activityAgentFilter = '';
    renderSecondary('activity');
  }
  return true;
}


const GROK_ICON_SRC = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHNoYXBlLXJlbmRlcmluZz0iZ2VvbWV0cmljUHJlY2lzaW9uIiB0ZXh0LXJlbmRlcmluZz0iZ2VvbWV0cmljUHJlY2lzaW9uIiBpbWFnZS1yZW5kZXJpbmc9Im9wdGltaXplUXVhbGl0eSIgZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIHZpZXdCb3g9IjAgMCA1MTIgNTA5LjY0MSI+PHBhdGggZD0iTTExNS42MTIgMGgyODAuNzc2QzQ1OS45NzUgMCA1MTIgNTIuMDI2IDUxMiAxMTUuNjEydjI3OC40MTZjMCA2My41ODctNTIuMDI1IDExNS42MTMtMTE1LjYxMiAxMTUuNjEzSDExNS42MTJDNTIuMDI2IDUwOS42NDEgMCA0NTcuNjE1IDAgMzk0LjAyOFYxMTUuNjEyQzAgNTIuMDI2IDUyLjAyNiAwIDExNS42MTIgMHoiLz48cGF0aCBmaWxsPSIjZmZmIiBkPSJNMjEzLjIzNSAzMDYuMDE5bDE3OC45NzYtMTgwLjAwMnYuMTY5bDUxLjY5NS01MS43NjNjLS45MjQgMS4zMi0xLjg2IDIuNjA1LTIuNzg1IDMuODktMzkuMjgxIDU0LjE2NC01OC40NiA4MC42NDktNDMuMDcgMTQ2LjkyMmwtLjA5LS4xMDFjMTAuNjEgNDUuMTEtLjc0NCA5NS4xMzctMzcuMzk4IDEzMS44MzYtNDYuMjE2IDQ2LjMwNi0xMjAuMTY3IDU2LjYxMS0xODEuMDYzIDE0LjkyOGw0Mi40NjItMTkuNjc1YzM4Ljg2MyAxNS4yNzggODEuMzkyIDguNTcgMTExLjk0Ny0yMi4wMyAzMC41NjYtMzAuNiAzNy40MzItNzUuMTU5IDIyLjA2NS0xMTIuMjUyLTIuOTItNy4wMjUtMTEuNjctOC43OTUtMTcuNzkyLTQuMjYzbC0xMjQuOTQ3IDkyLjM0MXptLTI1Ljc4NiAyMi40MzdsLS4wMzMuMDM0TDY4LjA5NCA0MzUuMjE3YzcuNTY1LTEwLjQyOSAxNi45NTctMjAuMjk0IDI2LjMyNy0zMC4xNDkgMjYuNDI4LTI3LjgwMyA1Mi42NTMtNTUuMzU5IDM2LjY1NC05NC4zMDItMjEuNDIyLTUyLjExMi04Ljk1Mi0xMTMuMTc3IDMwLjcyNC0xNTIuODk4IDQxLjI0My00MS4yNTQgMTAxLjk4LTUxLjY2MSAxNTIuNzA2LTMwLjc1OCAxMS4yMyA0LjE3MiAyMS4wMTYgMTAuMTE0IDI4LjYzOCAxNS42MzlsLTQyLjM1OSAxOS41ODRjLTM5LjQ0LTE2LjU2My04NC42MjktNS4yOTktMTEyLjIwNyAyMi4zMTMtMzcuMjk4IDM3LjMwOC00NC44NCAxMDIuMDAzLTEuMTI4IDE0My44MXoiLz48L3N2Zz4=';

const DOUBAO_ICON_SRC = 'data:image/svg+xml;base64,PHN2ZyBoZWlnaHQ9IjFlbSIgc3R5bGU9ImZsZXg6bm9uZTtsaW5lLWhlaWdodDoxIiB2aWV3Qm94PSIwIDAgMjQgMjQiIHdpZHRoPSIxZW0iIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHRpdGxlPkRvdWJhbzwvdGl0bGU+PHBhdGggZD0iTTUuMzEgMTUuNzU2Yy4xNzItMy43NSAxLjg4My01Ljk5OSAyLjU0OS02LjczOS0zLjI2IDIuMDU4LTUuNDI1IDUuNjU4LTYuMzU4IDguMzA4djEuMTJDMS41MDEgMjEuNTEzIDQuMjI2IDI0IDcuNTkgMjRhNi41OSA2LjU5IDAgMDAyLjItLjM3NWMuMzUzLS4xMi43LS4yNDggMS4wMzktLjM3OC45MTMtLjg5OSAxLjY1LTEuOTEgMi4yNDMtMi45OTItNC44NzcgMi40MzEtNy45NzQuMDcyLTcuNzYzLTQuNWwuMDAyLjAwMXoiIGZpbGw9IiMxRTM3RkMiPjwvcGF0aD48cGF0aCBkPSJNMjIuNTcgMTAuMjgzYy0xLjIxMi0uOTAxLTQuMTA5LTIuNDA0LTcuMzk3LTIuOC4yOTUgMy43OTIuMDkzIDguNzY2LTIuMSAxMi43NzNhMTIuNzgyIDEyLjc4MiAwIDAxLTIuMjQ0IDIuOTkyYzMuNzY0LTEuNDQ4IDYuNzQ2LTMuNDU3IDguNTk2LTUuMjE5IDIuODItMi42ODMgMy4zNTMtNS4xNzggMy4zNjEtNi42NmEyLjczNyAyLjczNyAwIDAwLS4yMTYtMS4wODR2LS4wMDJ6IiBmaWxsPSIjMzdFMUJFIj48L3BhdGg+PHBhdGggZD0iTTE0LjMwMyAxLjg2N0MxMi45NTUuNyAxMS4yNDggMCA5LjM5IDAgNy41MzIgMCA1Ljg4My42NzcgNC41NDUgMS44MDcgMi43OTEgMy4yOSAxLjYyNyA1LjU1NyAxLjUgOC4xMjV2OS4yMDFjLjkzMi0yLjY1IDMuMDk3LTYuMjUgNi4zNTctOC4zMDcuNS0uMzE4IDEuMDI1LS41OTUgMS41NjktLjgyOSAxLjg4My0uODAxIDMuODc4LS45MzIgNS43NDYtLjcwNi0uMjIyLTIuODMtLjcxOC01LjAwMi0uODctNS42MTdoLjAwMXoiIGZpbGw9IiNBNTY5RkYiPjwvcGF0aD48cGF0aCBkPSJNMTcuMzA1IDQuOTYxYTE5OS40NyAxOTkuNDcgMCAwMS0xLjA4LTEuMDk0Yy0uMjAyLS4yMTMtLjM5OC0uNDE5LS41ODYtLjYyMmwtMS4zMzMtMS4zNzhjLjE1MS42MTUuNjQ4IDIuNzg2Ljg2OSA1LjYxNyAzLjI4OC4zOTUgNi4xODUgMS44OTggNy4zOTYgMi44LTEuMzA2LTEuMjc1LTMuNDc1LTMuNDg3LTUuMjY2LTUuMzIzeiIgZmlsbD0iIzFFMzdGQyI+PC9wYXRoPjwvc3ZnPg==';

const WORKBUDDY_ICON_SRC = 'data:image/svg+xml;base64,PHN2ZyBoZWlnaHQ9IjFlbSIgc3R5bGU9ImZsZXg6bm9uZTtsaW5lLWhlaWdodDoxIiB2aWV3Qm94PSIwIDAgMjQgMjQiIHdpZHRoPSIxZW0iIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHRpdGxlPldvcmtCdWRkeTwvdGl0bGU+PGcgY2xpcC1wYXRoPSJ1cmwoI2xvYmUtaWNvbnMtd29yay1idWRkeS0wLV9SXzBfKSI+PG1hc2sgaGVpZ2h0PSIyNCIgaWQ9ImxvYmUtaWNvbnMtd29yay1idWRkeS0xLV9SXzBfIiBtYXNrVW5pdHM9InVzZXJTcGFjZU9uVXNlIiBzdHlsZT0ibWFzay10eXBlOmx1bWluYW5jZSIgd2lkdGg9IjI0IiB4PSIwIiB5PSIwIj48cGF0aCBkPSJNMTguODIxIDBINS4xNzlBNS4xOCA1LjE4IDAgMCAwIDAgNS4xNzl2MTMuNjQyQTUuMTggNS4xOCAwIDAgMCA1LjE3OSAyNGgxMy42NDJBNS4xOCA1LjE4IDAgMCAwIDI0IDE4LjgyMVY1LjE3OUE1LjE4IDUuMTggMCAwIDAgMTguODIxIDAiIGZpbGw9IiNmZmYiPjwvcGF0aD48L21hc2s+PGcgbWFzaz0idXJsKCNsb2JlLWljb25zLXdvcmstYnVkZHktMS1fUl8wXykiPjxwYXRoIGQ9Ik0xOC44MjEgMEg1LjE3OUE1LjE4IDUuMTggMCAwIDAgMCA1LjE3OXYxMy42NDJBNS4xOCA1LjE4IDAgMCAwIDUuMTc5IDI0aDEzLjY0MkE1LjE4IDUuMTggMCAwIDAgMjQgMTguODIxVjUuMTc5QTUuMTggNS4xOCAwIDAgMCAxOC44MjEgMCIgZmlsbD0idXJsKCNsb2JlLWljb25zLXdvcmstYnVkZHktMi1fUl8wXykiPjwvcGF0aD48ZyBmaWx0ZXI9InVybCgjbG9iZS1pY29ucy13b3JrLWJ1ZGR5LTMtX1JfMF8pIj48cGF0aCBkPSJNMTguODA0IDMzLjg5NGE3LjcyMiA3LjcyMiAwIDEgMCAwLTE1LjQ0NSA3LjcyMiA3LjcyMiAwIDAgMCAwIDE1LjQ0NSIgZmlsbD0iI2ZmZTM1NSIgZmlsbC1vcGFjaXR5PSIuNDkiPjwvcGF0aD48L2c+PHBhdGggZD0iTTE4LjQ1NiAyLjAzMWMuMjM1LS4yMS4yNS0uMjE5LjQyMi0uMjMuMjgtLjAyLjUzNS4xMTUuOTcxLjUxMiAxLjAxOS45MjUgMi40MzcgMi44MjcgMy4zMTggNC40NTJsLjM0LjYzLjQ4Mi4yNGMuNDY0LjIzNSAxLjIyNi43MTUgMS41NDQuOTczLjE0NC4xMi4xNjUuMTIyLjMxNS4wNjQuNjc1LS4yNjMgMS42NDIuMDg2IDIuNDk1LjkwNC43NjguNzM2IDEuNTA0IDEuOTk0IDEuNzg2IDMuMDQ0LjA0MS4xNy4wOTYuNTMzLjExNi44MDMuMDY0Ljk1LS4yNCAxLjcwOC0uODI3IDIuMDUyLS4xMi4wNjktLjEyOC4wODgtLjEyNS4zODYuMDI3IDEuNDIzLS4zNTYgMi44NDItMS4xMjYgNC4yMjctLjg3IDEuNTU1LTIuNDE4IDMuMTYzLTQuNTEzIDQuNjc5LTEuMTI2LjgxOS0zLjc4OCAyLjM3LTQuOTkxIDIuOTE1LTIuODg0IDEuMjk4LTUuMTk2IDEuNzk1LTcuMjA0IDEuNTUtMS4xOTctLjE0Ni0yLjU1My0uNjEzLTMuMzU1LTEuMTU2LS4yMTEtLjE0Ni0uMjQ1LS4xNTUtLjQwNi0uMTA5LS44NTkuMjQ3LTEuOTgzLS4yNi0yLjkzOC0xLjMyLS4zODEtLjQyNC0uOTk2LTEuNDY1LTEuMTk2LTIuMDIyLS40NjEtMS4zMDMtLjM3LTIuNDguMjQ1LTMuMTgyLjE1OS0uMTgxLjE2NC0uMTg5LjEyOS0uNDkzYTEyIDEyIDAgMCAxLS4wNTctMS43MWwuMDItLjQ0NS0uNjY2LTEuMThjLTEuMDMzLTEuODM4LTEuNjktMy4zODEtMS45NDMtNC41Ni0uMTMzLS42NDctLjEyNS0uOTM0LjAzOS0xLjE0Ni4xLS4xMjguNDI4LS4yNjEuODIzLS4zMzUuOTk0LS4xNzQgMy4xNjItLjAxNiA1LjU3NS40MWwuMjUuMDQ0LjU1MS0uNDg4Yy45MTQtLjgxIDEuNTIyLTEuMjYzIDIuNjQyLTEuOTYyIDEuMTY2LS43MyAyLjQ4My0xLjMzIDMuOTY3LTEuODA2bC40NzUtLjE1Mi4yNjItLjY4N2MuOTM3LTIuNDczIDEuODk2LTQuMjk1IDIuNTgtNC45MDJtLTcuODQ1IDEyLjY3Yy0xLjA1OS42MS0xLjU4OC45MTYtMS45NzcgMS4yNTlhNS4yMSA1LjIxIDAgMCAwLTEuNDk0IDUuNTdjLjE2NS40OTEuNDcgMS4wMiAxLjA4MiAyLjA4LjYxIDEuMDU4LjkxNyAxLjU4NyAxLjI2IDEuOTc2YTUuMjEgNS4yMSAwIDAgMCA1LjU3MSAxLjQ5M2MuNDkxLS4xNjUgMS4wMi0uNDcxIDIuMDc5LTEuMDgybDYuMDktMy41MTZjMS4wNTgtLjYxMSAxLjU4Ny0uOTE2IDEuOTc2LTEuMjU5YTUuMjEgNS4yMSAwIDAgMCAxLjQ5Mi01LjU3MmMtLjE2NS0uNDkxLS40Ny0xLjAyLTEuMDgyLTIuMDc5LS42MTEtMS4wNTgtLjkxNi0xLjU4OC0xLjI1OS0xLjk3NmE1LjIxIDUuMjEgMCAwIDAtNS41NzEtMS40OTNjLS40OTEuMTY1LTEuMDIuNDctMi4wOCAxLjA4MnoiIGZpbGw9InVybCgjbG9iZS1pY29ucy13b3JrLWJ1ZGR5LTQtX1JfMF8pIj48L3BhdGg+PHBhdGggZD0iTTEzLjg4MiAxOC43OTVhMS4yMDMgMS4yMDMgMCAwIDAtMi4wODMgMS4yMDNsMS4yOTUgMi4yNDNhMS4yMDMgMS4yMDMgMCAxIDAgMi4wODMtMS4yMDN6bTYuNDktMy43NDdhMS4yMDMgMS4yMDMgMCAxIDAtMi4wODMgMS4yMDNsMS4yOTUgMi4yNDNhMS4yMDMgMS4yMDMgMCAwIDAgMi4wODMtMS4yMDN6IiBmaWxsPSIjZmZmIj48L3BhdGg+PC9nPjwvZz48ZGVmcz48bGluZWFyR3JhZGllbnQgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGlkPSJsb2JlLWljb25zLXdvcmstYnVkZHktMi1fUl8wXyIgeDE9IjEyIiB4Mj0iMTIiIHkxPSIwIiB5Mj0iMjQiPjxzdG9wIHN0b3AtY29sb3I9IiMwZWM4YTkiPjwvc3RvcD48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMwMWM4ODYiPjwvc3RvcD48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgaWQ9ImxvYmUtaWNvbnMtd29yay1idWRkeS00LV9SXzBfIiB4MT0iMTAuMDk4IiB4Mj0iMjEuMzI1IiB5MT0iNi44MDIiIHkyPSIyNi4yNDgiPjxzdG9wIHN0b3AtY29sb3I9IiNmZmYiIHN0b3Atb3BhY2l0eT0iLjgiPjwvc3RvcD48c3RvcCBvZmZzZXQ9Ii40MzgiIHN0b3AtY29sb3I9IiNmZmYiPjwvc3RvcD48L2xpbmVhckdyYWRpZW50PjxjbGlwUGF0aCBpZD0ibG9iZS1pY29ucy13b3JrLWJ1ZGR5LTAtX1JfMF8iPjxwYXRoIGQ9Ik0wIDBoMjR2MjRIMHoiIGZpbGw9IiNmZmYiPjwvcGF0aD48L2NsaXBQYXRoPjxmaWx0ZXIgY29sb3ItaW50ZXJwb2xhdGlvbi1maWx0ZXJzPSJzUkdCIiBmaWx0ZXJVbml0cz0idXNlclNwYWNlT25Vc2UiIGhlaWdodD0iMzcuNDQ1IiBpZD0ibG9iZS1pY29ucy13b3JrLWJ1ZGR5LTMtX1JfMF8iIHdpZHRoPSIzNy40NDYiIHg9Ii4wODIiIHk9IjcuNDQ5Ij48ZmVGbG9vZCBmbG9vZC1vcGFjaXR5PSIwIiByZXN1bHQ9IkJhY2tncm91bmRJbWFnZUZpeCI+PC9mZUZsb29kPjxmZUJsZW5kIGluPSJTb3VyY2VHcmFwaGljIiBpbjI9IkJhY2tncm91bmRJbWFnZUZpeCIgcmVzdWx0PSJzaGFwZSI+PC9mZUJsZW5kPjxmZUdhdXNzaWFuQmx1ciByZXN1bHQ9ImVmZmVjdDFfZm9yZWdyb3VuZEJsdXJfNzI2XzI0IiBzdGREZXZpYXRpb249IjUuNSI+PC9mZUdhdXNzaWFuQmx1cj48L2ZpbHRlcj48L2RlZnM+PC9zdmc+';

function agentAvatarMarkup(agent) {
  const text = String(agent.avatar || agent.name || '?');
  if (text === 'grok-icon.svg' || text === 'grok-icon') {
    return '<div class="agent-avatar avatar-image"><img src="' + GROK_ICON_SRC + '" alt="grok"></div>';
  }
  if (text === 'doubao-icon.svg' || text === 'doubao-icon') {
    return '<div class="agent-avatar avatar-image"><img src="' + DOUBAO_ICON_SRC + '" alt="豆包"></div>';
  }
  if (text === 'workbuddy-icon.svg' || text === 'workbuddy-icon') {
    return '<div class="agent-avatar avatar-image"><img src="' + WORKBUDDY_ICON_SRC + '" alt="WorkBuddy"></div>';
  }
  const wide = [...text].length > 1 ? ' avatar-label' : '';
  return '<div class="agent-avatar ' + escapeText(agent.tone) + wide + '">' + escapeText(text) + '</div>';
}

function agentRoleMarkup(agent) {
  const bits = [];
  if (agent.ownerLabel) bits.push(ownerTagMarkup(agent.ownerLabel, agent.id));
  if (agent.handles) bits.push('<span class="agent-handles">对应：' + escapeText(agent.handles) + '</span>');
  return bits.length ? '<div class="agent-role">' + bits.join('') + '</div>' : '';
}

function escapeText(value) {
  return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function formatDate() {
  const formatter = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  document.querySelector('#date-line').textContent = formatter.format(new Date()).replace('星期', '· 星期');
  if (els.greeting) {
    const hour = new Date().getHours();
    const greeting = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    els.greeting.textContent = `${greeting}，小茗`;
  }
}

function todayShiftDay(dateKey = localDateKey()) {
  return shiftOfDate(dateKey);
}

function shiftWorkflowFor(day) {
  if (!day || day.shift === '休') return null;
  const code = SHIFT_CODE_BY_NAME[day.shift];
  const bucket = state.shiftWorkflows?.shifts?.[code];
  if (!bucket || !Array.isArray(bucket.tasks)) return null;
  const post = String(day.post || '').trim();
  const excludedModule = post === '售前' ? '售后' : post === '售后' ? '售前' : '';
  const tasks = excludedModule ? bucket.tasks.filter(task => task.module !== excludedModule) : bucket.tasks;
  return { ...bucket, tasks };
}

function shiftCheckList(dateKey = localDateKey()) {
  const list = state.shiftChecks?.[dateKey];
  return Array.isArray(list) ? list : [];
}

function shiftProgress(day = todayShiftDay()) {
  const tasks = shiftWorkflowFor(day)?.tasks || [];
  const dateKey = day?.date || localDateKey();
  const doneSet = new Set(shiftCheckList(dateKey));
  const done = tasks.filter(task => doneSet.has(task.id)).length;
  return { tasks, done, total: tasks.length };
}

function pruneShiftChecks() {
  if (!state.shiftChecks || typeof state.shiftChecks !== 'object') return;
  const cutoff = localDateKey(new Date(Date.now() - 45 * 24 * 60 * 60 * 1000));
  for (const key of Object.keys(state.shiftChecks)) {
    if (key < cutoff) delete state.shiftChecks[key];
  }
}

function toggleShiftTask(taskId) {
  const day = todayShiftDay();
  const tasks = shiftWorkflowFor(day)?.tasks || [];
  const task = tasks.find(item => item.id === taskId);
  if (!day || !task) return;
  const dateKey = day.date || localDateKey();
  const current = new Set(shiftCheckList(dateKey));
  const wasDone = current.has(taskId);
  if (wasDone) current.delete(taskId); else current.add(taskId);
  if (!state.shiftChecks || typeof state.shiftChecks !== 'object') state.shiftChecks = {};
  state.shiftChecks[dateKey] = [...current];
  pruneShiftChecks();
  persist('toggle-shift-task');
  const allDone = tasks.every(item => current.has(item.id));
  if (!wasDone && allDone) showToast('今日班次任务全部完成，可以准备收尾了');
  else showToast(wasDone ? '已取消完成' : `已完成：${task.title}`);
}

function shiftTaskItemMarkup(task, done) {
  const aria = done ? '标记为未完成' : '标记为已完成';
  return `<div class="task-item shift-task-item ${done ? 'is-done' : ''}" data-shift-task-id="${escapeText(task.id)}">
    <button class="task-check" type="button" data-action="toggle-shift-task" aria-label="${aria}" aria-pressed="${done}">${done ? '✓' : ''}</button>
    <div class="task-text"><strong><span class="shift-stage-tag">${escapeText(task.stage || task.module || '工作')}</span>${escapeText(task.title)}</strong>${task.note ? `<span class="shift-task-note">备注 · ${escapeText(task.note)}</span>` : ''}</div>
  </div>`;
}

function shiftColumnMarkup(tasks, doneSet) {
  const groups = new Map();
  for (const task of tasks) {
    const module = task.module || '工作';
    if (!groups.has(module)) groups.set(module, []);
    groups.get(module).push(task);
  }
  return [...groups.entries()].map(([module, items]) => `
    <div class="shift-task-group">
      <div class="shift-task-group-head"><span>${escapeText(module)}</span><small>${items.length} 项</small></div>
      ${items.map(task => shiftTaskItemMarkup(task, doneSet.has(task.id))).join('')}
    </div>`).join('');
}

function renderShiftTasks() {
  const day = todayShiftDay();
  const head = els.shiftTaskHead;
  const list = els.shiftTaskList;
  if (!head || !list) return [];
  if (!day) {
    head.hidden = true;
    head.innerHTML = '';
    list.innerHTML = '<div class="shift-empty-card"><strong>今日暂无排班</strong>排班表中还没有今天的数据，暂时无法加载班次工作内容。</div>';
    return [];
  }
  if (day.shift === '休') {
    head.hidden = true;
    head.innerHTML = '';
    list.innerHTML = '<div class="shift-rest-card"><strong>今日休息</strong>排班表：今日休息 · 没有班次工作内容，好好充充电。</div>';
    return [];
  }
  const workflow = shiftWorkflowFor(day);
  const tasks = workflow?.tasks || [];
  const doneSet = new Set(shiftCheckList(day.date));
  const done = tasks.filter(task => doneSet.has(task.id)).length;
  const percent = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  head.hidden = false;
  head.innerHTML = `<div class="shift-task-meta"><span class="shift-pill">${escapeText(day.shift)}班</span><span class="shift-task-time">${escapeText(day.start)}–${escapeText(day.end)}</span>${day.post ? `<span class="shift-task-post">${escapeText(day.post)}</span>` : ''}</div>${tasks.length ? `<div class="shift-task-progress"><span>${done} / ${tasks.length} 已完成</span><div class="shift-mini-progress"><i style="width:${percent}%"></i></div></div>` : ''}`;
  if (!tasks.length) {
    list.innerHTML = `<div class="shift-empty-card"><strong>${escapeText(day.shift)}班工作流程待配置</strong>今天排班为${escapeText(day.shift)}班（${escapeText(day.start)}–${escapeText(day.end)}），还没有对应的班次工作内容清单。</div>`;
    return [];
  }
  const split = tasks.length <= 6 ? tasks.length : Math.ceil(tasks.length / 2);
  const left = tasks.slice(0, split);
  const right = tasks.slice(split);
  list.innerHTML = `<div class="shift-task-columns${right.length ? '' : ' is-single'}"><div class="shift-task-column">${shiftColumnMarkup(left, doneSet)}</div>${right.length ? `<div class="shift-task-column">${shiftColumnMarkup(right, doneSet)}</div>` : ''}</div>`;
  return tasks;
}

function renderTasks() {
  const day = todayShiftDay();
  const shiftTasks = renderShiftTasks();
  const shiftDoneSet = new Set(shiftCheckList(day?.date || localDateKey()));
  const shiftDone = shiftTasks.filter(task => shiftDoneSet.has(task.id)).length;
  const shiftRemaining = Math.max(0, shiftTasks.length - shiftDone);
  const openPersonal = state.tasks.filter(task => !task.done);
  els.taskList.innerHTML = openPersonal.slice(0, 4).map(task => `
    <div class="task-item ${task.done ? 'is-done' : ''}" data-task-id="${escapeText(task.id)}">
      <button class="task-check" data-action="toggle-task" aria-label="${task.done ? '标记为未完成' : '标记为已完成'}">${task.done ? '✓' : ''}</button>
      <div class="task-text"><strong>${escapeText(task.title)}</strong><span>${escapeText(task.project || '未分类')} · ${escapeText(task.due || '未设时间')}</span>${ownerTagMarkup(task.ownerLabel)}${taskFlowLinkMarkup(task)}</div>
      <span class="priority ${escapeText(task.priority)}" title="优先级"></span>
    </div>`).join('');
  if (els.personalTaskBlock) els.personalTaskBlock.hidden = openPersonal.length === 0;
  if (els.personalTaskCount) els.personalTaskCount.textContent = `${openPersonal.length} 项待完成`;
  const openCount = openPersonal.length;
  els.taskCount.textContent = shiftRemaining + openCount;
  els.taskNavCount.textContent = openCount;
  const hasShiftWorkload = Boolean(day && day.shift !== '休' && shiftTasks.length);
  if (hasShiftWorkload) {
    const total = shiftTasks.length;
    const done = shiftDone;
    els.completedStat.textContent = done;
    els.completedUnit.textContent = `/ ${total} 项`;
    els.completedCaption.textContent = done >= total ? `今日${day.shift}班任务已全部完成` : `今日${day.shift}班任务 · 还剩 ${total - done} 项`;
    els.completedProgress.style.width = `${Math.round(done / total * 100)}%`;
  } else {
    const done = state.tasks.filter(task => task.done).length;
    const total = state.tasks.length;
    els.completedStat.textContent = done;
    els.completedUnit.textContent = `/ ${total} 项`;
    els.completedCaption.textContent = total ? `已完成 ${done} 项` : '暂无任务';
    els.completedProgress.style.width = `${total ? Math.round(done / total * 100) : 0}%`;
  }
}

function noteDeleteButton(note) {
  return `<button class="note-delete" type="button" data-action="delete-note" data-note-id="${escapeText(note.id)}" aria-label="删除笔记「${escapeText(note.title)}」" title="删除笔记">删除</button>`;
}

function noteCardMarkup(note) {
  return `<article class="note-card" role="button" tabindex="0" aria-label="打开笔记「${escapeText(note.title)}」" data-color="${escapeText(note.color)}" data-note-id="${escapeText(note.id)}">
      <h3>${escapeText(note.title)}</h3>${noteFlowLinkMarkup(note)}<p>${escapeText(note.body)}</p><div class="note-meta"><span>${escapeText(note.updated || '刚刚')}</span><span class="note-actions"><span class="note-open" aria-hidden="true">↗</span>${noteDeleteButton(note)}</span></div>
    </article>`;
}

function renderNotes() {
  els.notesGrid.innerHTML = state.notes.slice(0, 4).map(noteCardMarkup).join('');
}

function rostersOf() {
  const map = {};
  if (state.rosters && typeof state.rosters === 'object' && !Array.isArray(state.rosters)) {
    for (const value of Object.values(state.rosters)) {
      if (value && typeof value === 'object' && value.month) map[value.month] = value;
    }
  }
  if (state.roster?.month && !map[state.roster.month]) map[state.roster.month] = state.roster;
  return map;
}

function rosterDays() {
  const all = [];
  for (const roster of Object.values(rostersOf())) {
    if (Array.isArray(roster.days)) all.push(...roster.days);
  }
  if (!all.length) return Array.isArray(state.roster?.days) ? state.roster.days : [];
  const byDate = new Map(all.map(day => [day.date, day]));
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function activeRoster() {
  const map = rostersOf();
  const months = Object.keys(map).sort();
  if (!months.length) return null;
  if (selectedRosterMonth && map[selectedRosterMonth]) return map[selectedRosterMonth];
  const todayMonth = localDateKey().slice(0, 7);
  if (map[todayMonth]) { selectedRosterMonth = todayMonth; return map[todayMonth]; }
  if (state.roster?.month && map[state.roster.month]) { selectedRosterMonth = state.roster.month; return map[state.roster.month]; }
  selectedRosterMonth = months[months.length - 1];
  return map[selectedRosterMonth];
}

function localDateKey(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shiftOfDate(dateKey) {
  return rosterDays().find(day => day.date === dateKey) || null;
}

function shiftTone(shift) {
  return shift === '晚' ? 'blue' : shift === '中' ? 'yellow' : shift === '休' ? '' : '';
}

function shiftCountdown(day) {
  if (!day || day.shift === '休' || !day.start || !day.end) return '';
  const [startHour, startMinute] = day.start.split(':').map(Number);
  const [endHour, endMinute] = day.end.split(':').map(Number);
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  const format = value => {
    const hours = Math.floor(value / 60);
    const rest = value % 60;
    return hours ? (rest ? `${hours} 小时 ${rest} 分` : `${hours} 小时`) : `${rest} 分钟`;
  };
  if (minutes < start) return `距离上班 ${format(start - minutes)}`;
  if (minutes < end) return `上班中 · 距离下班 ${format(end - minutes)}`;
  return '今日班次已结束';
}

function renderTodayShift() {
  if (!els.todayShift) return;
  const today = shiftOfDate(localDateKey());
  if (!today) { els.todayShift.hidden = true; els.todayShift.innerHTML = ''; return; }
  const tomorrow = shiftOfDate(localDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000)));
  const off = today.shift === '休';
  const title = off ? '今日休息' : `${today.shift}班 · ${today.post || '排班'}`;
  const hours = off ? '排班表：今日休息' : `${today.start}–${today.end}`;
  const status = off ? '好好休息，充充电' : shiftCountdown(today);
  const nextText = tomorrow ? (tomorrow.shift === '休' ? '明日：休息' : `明日：${tomorrow.shift}班 · ${tomorrow.post || '排班'} ${tomorrow.start}–${tomorrow.end}`) : '';
  els.todayShift.hidden = false;
  els.todayShift.className = `today-shift-card ${off ? 'tone-off' : `tone-${today.shift}`}`;
  els.todayShift.innerHTML = `<div class="today-shift-main"><span class="today-shift-badge">${escapeText(off ? '休' : today.shift)}</span><div class="today-shift-text"><p class="today-shift-kicker">今日班次</p><strong>${escapeText(title)}</strong><span class="today-shift-hours">${escapeText(hours)}</span></div></div><div class="today-shift-side">${status ? `<span class="today-shift-status">${escapeText(status)}</span>` : ''}${nextText ? `<span class="today-shift-next">${escapeText(nextText)}</span>` : ''}</div>`;
}

function renderAgenda() {
  const shift = shiftOfDate(localDateKey());
  const shiftItem = shift ? `
    <div class="agenda-item"><span class="agenda-time">${escapeText(shift.shift === '休' ? '休' : shift.start)}</span><div class="agenda-event"><strong>${escapeText(shift.shift === '休' ? '今天休息' : `${shift.shift}班 · ${shift.post || '排班'}`)}</strong><span>${escapeText(shift.shift === '休' ? '排班表：今日休息' : `${shift.start}–${shift.end} · 排班表`)}</span></div><span class="agenda-dot ${shiftTone(shift.shift)}"></span></div>` : '';
  const events = state.events.slice(0, shift ? 2 : 3).map(event => `
    <div class="agenda-item"><span class="agenda-time">${escapeText(event.time || '全天')}</span><div class="agenda-event"><strong>${escapeText(event.title)}</strong><span>${escapeText(event.detail || '')}</span></div><span class="agenda-dot ${escapeText(event.tone || '')}"></span></div>`).join('');
  els.agendaList.innerHTML = shiftItem + events;
}

function renderAgents() {
  els.agentList.innerHTML = state.agents.slice(0, 3).map(agent => `
    <div class="agent-item">${agentAvatarMarkup(agent)}<div class="agent-info"><strong>${escapeText(agent.name)}</strong>${agentRoleMarkup(agent)}<span class="agent-summary">${escapeText(agent.detail)}</span>${agentExpandMarkup(agent)}</div><div class="agent-side"><span class="agent-state ${agent.status === '工作中' ? 'busy' : ''}">${escapeText(agent.status)}</span>${agentQuickActionsMarkup(agent)}</div></div>`).join('');
  els.onlineAgentCount.textContent = `${state.agents.filter(agent => agent.status === '在线').length} 在线`;
}

function renderFlowSummary() {
  const flows = flowsOf();
  const normal = flows.filter(flow => flow.status === 'ok').length;
  const needs = flows.filter(flow => flow.status === 'fail' || flow.status === 'warn').length;
  const stopped = flows.filter(flowStoppedToday).length;
  const latest = latestFlow(flows)?.lastRun || '暂无';
  els.flowNavCount.textContent = flows.length;
  els.flowSummaryLine.textContent = flows.length ? `共 ${flows.length} 条 · 正常 ${normal} · 需处理 ${needs}${stopped ? ` · 今日已停止 ${stopped}` : ''} · 最近运行 ${latest}` : '还没有流程上报';
  const attention = sortedFlows().filter(flow => ['fail', 'warn', 'running'].includes(flow.status)).slice(0, 3);
  els.flowMiniList.innerHTML = attention.length
    ? attention.map(flow => `<div class="flow-mini-row"><div>${flowStatusMarkup(flow)}<strong>${escapeText(flow.name)}</strong>${flowLoginWarningMarkup(flow)}</div><span>${escapeText(flow.summary || '暂无运行摘要')} · ${flowFreshnessMarkup(flow)}</span></div>`).join('')
    : flows.length ? `<div class="flow-all-clear">暂无异常 · 最近运行 ${escapeText(latest)}</div>` : '';
  els.flowEmptyMini.hidden = flows.length > 0;
}

function renderOverviewStats() {
  const flows = flowsOf();
  const normal = flows.filter(flow => flow.status === 'ok').length;
  const latest = latestFlow(flows);
  const openProjects = new Set(state.tasks.filter(task => !task.done && task.project).map(task => task.project));
  els.flowStat.textContent = `${normal}/${flows.length}`;
  els.flowStatCaption.textContent = latest ? `最近运行 ${latestFlowTime(latest)}` : '尚未运行';
  els.projectStat.textContent = openProjects.size;
  els.projectUnit.textContent = ' 个项目';
  els.projectCaption.textContent = openProjects.size ? '未完成任务中的项目' : '暂无进行中的项目';
  els.activityStat.textContent = (state.activity || []).length;
  els.activityUnit.textContent = ' 次操作';
  els.activityCaption.textContent = '活动记录已同步';
}

function flowHistoryMarkup(flow) {
  const history = (state.activity || []).filter(item => item.flowId === flow.id).slice(0, 10);
  const rows = history.length
    ? history.map(item => `<div class="flow-history-item"><span>${escapeText(activityTimeLabel(item))}</span><p>${escapeText(item.action)}</p></div>`).join('')
    : '<p class="flow-history-empty">暂无异常或人工操作记录</p>';
  return `<details class="flow-history"><summary>最近运行记录</summary><div class="flow-history-list">${rows}</div></details>`;
}

function flowRunButton(flow) {
  const running = flow.status === 'running';
  return `<button class="flow-run-button${running ? ' is-running' : ''}" type="button" data-action="run-flow" data-flow-id="${escapeText(flow.id)}" ${running ? 'disabled' : ''} title="${running ? '本轮正在执行中' : '提前执行一轮'}"><span class="flow-run-icon">${running ? '◌' : '▶'}</span>${running ? '执行中' : '启动'}</button>`;
}

function flowStoppedToday(flow) {
  return Boolean(flow?.stoppedDate) && flow.stoppedDate === localDateKey();
}

function flowStopButton(flow) {
  const stopped = flowStoppedToday(flow);
  if (stopped) {
    return `<button class="flow-resume-button" type="button" data-action="resume-flow" data-flow-id="${escapeText(flow.id)}" title="恢复今天的定时任务" aria-label="恢复今天的定时任务"><span class="flow-resume-icon">↻</span>恢复</button>`;
  }
  return `<button class="flow-stop-button" type="button" data-action="stop-flow" data-flow-id="${escapeText(flow.id)}" title="停止今天的定时任务，明日自动恢复" aria-label="停止今天的定时任务"><span class="flow-stop-icon">■</span>停止</button>`;
}

function renderFlowsView() {
  const flows = sortedFlows();
  const normal = flows.filter(flow => flow.status === 'ok').length;
  const running = flows.filter(flow => flow.status === 'running').length;
  const needs = flows.filter(flow => flow.status === 'fail' || flow.status === 'warn').length;
  const stopped = flows.filter(flowStoppedToday).length;
  const latest = latestFlow(flows)?.lastRun || '暂无';
  if (!flows.length) return `<div class="view-toolbar"><div><p class="panel-kicker">AUTOMATION</p><h2>自动化流程</h2><p>客服自动化流程的运行状态会在这里集中汇报。</p></div></div><div class="flow-empty-state"><span class="callout-icon">▧</span><h3>还没有流程上报</h3><p>运行 <code>node tools/workbench.mjs flow --name "流程名" --status idle</code> 后，流程会显示在这里。</p></div>`;
  const cards = flows.map(flow => {
    const stoppedToday = flowStoppedToday(flow);
    return `<article class="flow-row${stoppedToday ? ' is-stopped' : ''}" data-flow-id="${escapeText(flow.id)}"><div class="flow-row-main"><div>${flowStatusMarkup(flow)}<h3>${escapeText(flow.name)}</h3>${flowLoginWarningMarkup(flow)}</div><div class="flow-row-side"><span class="flow-agent">负责 Agent · ${escapeText(flow.agent || '未指定')}</span>${flowRunButton(flow)}${flowStopButton(flow)}</div></div><div class="flow-row-meta"><span><em class="flow-meta-key">运行时间</em>${escapeText(flow.schedule || '未设置时间')}</span><span><em class="flow-meta-key">最近运行</em>${escapeText(flow.lastRun || '尚未运行')} ${flowFreshnessMarkup(flow)}</span>${stoppedToday ? '<span class="flow-stopped-note"><em class="flow-meta-key">今日状态</em>已停止 · 明日自动恢复</span>' : ''}</div><p class="flow-desc"><span class="flow-desc-tag">用途</span>${escapeText(flow.description || '暂无用途简介')}</p><p class="flow-summary"><span class="flow-meta-key">最近摘要</span>${escapeText(flow.summary || '暂无运行摘要')}</p>${flowLinksMarkup(flow)}${flowHistoryMarkup(flow)}</article>`;
  }).join('');
  return `<div class="view-toolbar"><div><p class="panel-kicker">AUTOMATION</p><h2>自动化流程</h2><p>共 ${flows.length} 条 · 正常 ${normal} · 运行中 ${running} · 需处理 ${needs}${stopped ? ` · 今日已停止 ${stopped}` : ''} · 最近运行 ${escapeText(latest)}</p></div></div><div class="flow-table">${cards}</div>`;
}

function renderAll() {
  formatDate();
  renderTasks();
  renderNotes();
  renderAgenda();
  renderTodayShift();
  renderAgents();
  renderFlowSummary();
  renderOverviewStats();
  renderHydrationPanel();
  if (activeView !== 'today') renderSecondary(activeView);
}

function renderSecondary(view) {
  const content = {
    tasks: renderTasksView,
    notes: renderNotesView,
    calendar: renderCalendarView,
    flows: renderFlowsView,
    agents: renderAgentsView,
    activity: renderActivityView,
  }[view];
  if (!content) return;
  els.secondary.innerHTML = content();
  bindSecondaryActions();
  if (view === 'agents') void refreshServerHealth();
}

function renderTasksView() {
  const open = state.tasks.filter(task => !task.done).length;
  const tasks = filteredTasks();
  const filtering = Boolean(taskOwnerFilter || taskFlowFilter || taskAgentFilter);
  const summary = filtering ? `筛选结果 ${tasks.length} 条 · 全部任务 ${state.tasks.length} 条。` : `${open} 项任务等待处理，按自己的节奏来。`;
  const rows = tasks.length ? tasks.map(task => `<div class="table-row" data-task-id="${escapeText(task.id)}"><strong>${escapeText(task.title)}${ownerTagMarkup(task.ownerLabel)}${taskFlowLinkMarkup(task)}</strong><span>${escapeText(task.project || '未分类')}</span><span>${escapeText(task.due || '未设时间')}</span><span class="table-status ${task.done ? '' : 'pending'}">${task.done ? '已完成' : '进行中'}</span></div>`).join('') : '<div class="table-row"><span class="link-empty">没有符合筛选条件的任务</span></div>';
  return `<div class="view-toolbar"><div><p class="panel-kicker">TASKS</p><h2>我的任务</h2><p>${summary}</p></div><button class="primary-button" data-modal="task"><span>＋</span> 新建任务</button></div>${taskFilterBarMarkup()}<div class="wide-table"><div class="table-row header"><span>任务</span><span>项目</span><span>截止时间</span><span>状态</span></div>${rows}</div>`;
}

function renderNotesView() {
  return `<div class="view-toolbar"><div><p class="panel-kicker">NOTES</p><h2>灵感笔记</h2><p>把一闪而过的想法，留在这里慢慢发酵。</p></div><button class="primary-button" data-modal="note"><span>＋</span> 写新笔记</button></div><div class="notes-grid">${state.notes.map(noteCardMarkup).join('')}</div>`;
}

function renderCalendarView() {
  const addButton = '<button class="primary-button" data-modal="event"><span>＋</span> 添加日程</button>';
  const rosterMap = rostersOf();
  const availableMonths = Object.keys(rosterMap).sort();
  const roster = activeRoster();
  const days = Array.isArray(roster?.days) ? roster.days : [];
  if (!roster || !days.length || !/^\d{4}-\d{2}$/.test(roster.month || '')) {
    return `<div class="view-toolbar"><div><p class="panel-kicker">CALENDAR</p><h2>日程安排</h2><p>还没有同步排班表。运行 <code>node tools/sync-roster.mjs</code> 后，这里会显示你的班次。</p></div>${addButton}</div>`;
  }
  const [year, month] = roster.month.split('-').map(Number);
  const byDate = new Map(days.map(day => [day.date, day]));
  const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const total = new Date(year, month, 0).getDate();
  const today = localDateKey();
  const head = ['一', '二', '三', '四', '五', '六', '日'].map(day => `<div class="calendar-cell calendar-head"><small>周${day}</small></div>`).join('');
  const blanks = Array.from({ length: offset }, () => '<div class="calendar-cell calendar-blank"></div>').join('');
  const cells = Array.from({ length: total }, (_, index) => {
    const date = `${roster.month}-${String(index + 1).padStart(2, '0')}`;
    const day = byDate.get(date);
    const off = !day || day.shift === '休';
    const badge = !day ? ''
      : off ? '<span class="calendar-shift off">休</span>'
      : `<span class="calendar-shift shift-${escapeText(day.shift)}">${escapeText(day.shift)}班 · ${escapeText(day.post)}</span><span class="calendar-shift-time">${escapeText(day.start)}–${escapeText(day.end)}</span>`;
    return `<div class="calendar-cell ${date === today ? 'today' : ''} ${off ? 'is-off' : ''}" data-date="${date}"><small>${index + 1}</small>${badge}</div>`;
  }).join('');

  const counts = { 早: 0, 中: 0, 晚: 0, 休: 0 };
  for (const day of days) { if (counts[day.shift] !== undefined) counts[day.shift] += 1; }
  const workDays = days.length - counts.休;
  const synced = roster.syncedAt ? new Date(roster.syncedAt) : null;
  const syncedLabel = synced && !Number.isNaN(synced.getTime())
    ? `${String(synced.getMonth() + 1).padStart(2, '0')}-${String(synced.getDate()).padStart(2, '0')} ${String(synced.getHours()).padStart(2, '0')}:${String(synced.getMinutes()).padStart(2, '0')}`
    : '';
  const sourceLink = roster.sourceUrl
    ? `<a class="link-button roster-link" href="${escapeText(roster.sourceUrl)}" target="_blank" rel="noopener">打开排班表 ↗</a>`
    : '';
  const monthLabel = key => {
    const [labelYear, labelMonth] = key.split('-');
    return `${labelYear} 年 ${Number(labelMonth)} 月`;
  };
  const monthSwitch = availableMonths.length > 1
    ? `<div class="roster-month-switch" role="tablist" aria-label="切换排班月份">${availableMonths.map(key => `<button type="button" class="roster-month-tab ${key === roster.month ? 'is-active' : ''}" role="tab" aria-selected="${key === roster.month}" data-action="roster-month" data-month="${escapeText(key)}">${escapeText(monthLabel(key))}</button>`).join('')}</div>`
    : '';
  const legend = `<div class="roster-legend"><span><i class="roster-swatch shift-早"></i>早班 08:00–16:00</span><span><i class="roster-swatch shift-中"></i>中班 13:00–21:00</span><span><i class="roster-swatch shift-晚"></i>晚班 15:00–23:00</span><span><i class="roster-swatch off"></i>休</span><span class="roster-credit">来源：${escapeText(roster.title || '排班表')}${syncedLabel ? ` · 同步于 ${syncedLabel}` : ''}</span></div>`;

  return `<div class="view-toolbar"><div><p class="panel-kicker">CALENDAR</p><h2>日程安排</h2><p>${year} 年 ${month} 月 · 出勤 ${workDays} 天（早 ${counts.早} · 中 ${counts.中} · 晚 ${counts.晚}）· 休 ${counts.休} 天</p></div><div class="roster-actions">${sourceLink}${addButton}</div></div>${monthSwitch}<div class="calendar-grid">${head}${blanks}${cells}</div>${legend}`;
}

function renderAgentsView() {
  const cards = state.agents.map(agent => `<article class="agent-detail" data-agent-id="${escapeText(agent.id)}"><div class="agent-detail-head">${agentAvatarMarkup(agent)}<div><strong>${escapeText(agent.name)}</strong><span class="agent-state ${agent.status === '工作中' ? 'busy' : ''}">${escapeText(agent.status)}</span>${agentRoleMarkup(agent)}</div></div><p class="agent-detail-summary">${escapeText(agent.detail || '暂无详情')}</p>${agentExpandMarkup(agent, { full: true })}${agentQuickActionsMarkup(agent)}${agentLinksMarkup(agent)}<div class="agent-api-list"><code>GET /api/state</code><code>PATCH /api/tasks/:id</code></div></article>`).join('');
  return `<div class="view-toolbar"><div><p class="panel-kicker">AGENTS</p><h2>Agent 中心</h2><p>允许其他 agent 在本地查看和编辑这套工作台。</p></div></div><div class="agent-grid">${cards}</div><div class="connection-card"><span class="callout-icon">◎</span><div><strong>本地连接已就绪</strong><p>HTTP API · BroadcastChannel · 零云端依赖</p></div><button class="copy-button" data-copy="http://localhost:4173/api">复制地址</button></div>${healthDiagnosticMarkup(serverHealth)}`;
}

function renderActivityView() {
  const all = activityAgentFilter ? activityItemsForTab('all') : (state.activity || []);
  const today = localDateKey();
  const tabs = [
    { key: 'pending', label: '待处理', count: all.filter(isPendingFlowActivity).length },
    { key: 'today', label: '今日变化', count: all.filter(item => activityDayKey(item) === today && !isRoutineFlowActivity(item)).length },
    { key: 'all', label: '全部记录', count: all.length },
  ];
  if (!tabs.some(tab => tab.key === activeActivityTab)) activeActivityTab = 'pending';
  const hints = {
    pending: '只显示需要接手的异常流程；同一流程 1 小时内同类结果自动合并，点开可看每次明细。',
    today: '今天产生的人工操作和流程异常/操作记录；例行成功运行不再计入。',
    all: '工作台留存的活动记录（含历史例行运行）；新产生的例行成功运行不再写入。',
  };
  const items = activityItemsForTab(activeActivityTab);
  return `<div class="view-toolbar"><div><p class="panel-kicker">ACTIVITY</p><h2>活动记录</h2><p>例行成功运行不再进活动流，只保留需要你关注的变化。</p></div></div>
    ${activityFilterBarMarkup()}
    <div class="activity-tabs" role="tablist" aria-label="活动记录分类">${tabs.map(tab => `<button type="button" role="tab" aria-selected="${tab.key === activeActivityTab}" class="activity-tab ${tab.key === activeActivityTab ? 'is-active' : ''}" data-action="activity-tab" data-tab="${tab.key}"><span>${escapeText(tab.label)}</span><span class="activity-tab-count">${tab.count}</span></button>`).join('')}</div>
    <p class="activity-tab-hint">${escapeText(hints[activeActivityTab])}</p>
    <div class="wide-table activity-table">${renderActivityRows(items)}</div>`;
}

function setView(view, options = {}) {
  activeView = view;
  els.nav.forEach(item => item.classList.toggle('is-active', item.dataset.view === view));
  els.breadcrumb.textContent = viewNames[view];
  const isToday = view === 'today';
  els.grid.hidden = !isToday;
  document.querySelector('#today-heading').hidden = !isToday;
  els.secondary.hidden = isToday;
  if (!isToday) renderSecondary(view);
  if (!options.keepScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showToast(message) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2600);
}

function showModalBackdrop() {
  if (els.modalBackdrop.hidden) {
    const active = document.activeElement;
    lastFocusedElement = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  els.modalBackdrop.hidden = false;
}

function focusFirstModalElement() {
  const first = els.modal.querySelector('input, textarea, select, button, [href], [tabindex]:not([tabindex="-1"])');
  (first || els.modal).focus();
}

function restoreModalFocus() {
  const target = lastFocusedElement;
  lastFocusedElement = null;
  if (target?.isConnected && typeof target.focus === 'function') target.focus();
}

function modalFocusableElements() {
  return [...els.modal.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')]
    .filter(element => !element.disabled && element.getClientRects().length > 0);
}

function openModal(type, existing = null) {
  const config = {
    task: { title: '新建任务', subtitle: '给今天的自己一个清晰的下一步。', fields: `<div class="form-field"><label for="modal-title-input">任务名称</label><input id="modal-title-input" required placeholder="例如：整理研究资料" /></div><div class="form-field"><label for="modal-project-input">所属项目</label><input id="modal-project-input" placeholder="例如：个人工作台" /></div><div class="form-field"><label for="modal-due-input">截止时间</label><input id="modal-due-input" placeholder="例如：今天 17:30" /></div>`, submit: '创建任务' },
    note: { title: '写下一个想法', subtitle: '先记下来，之后再决定它要去哪里。', fields: `<div class="form-field"><label for="modal-title-input">标题</label><input id="modal-title-input" required placeholder="例如：一个新的观察" /></div><div class="form-field"><label for="modal-body-input">内容</label><textarea id="modal-body-input" required placeholder="写下你的想法…"></textarea></div>`, submit: '保存笔记' },
    event: { title: '添加日程', subtitle: '留出一段时间，去做真正重要的事情。', fields: `<div class="form-field"><label for="modal-title-input">日程名称</label><input id="modal-title-input" required placeholder="例如：和朋友喝咖啡" /></div><div class="form-field"><label for="modal-time-input">时间</label><input id="modal-time-input" required placeholder="例如：19:30" /></div><div class="form-field"><label for="modal-detail-input">备注</label><input id="modal-detail-input" placeholder="例如：城南小馆" /></div>`, submit: '添加日程' },
  }[type];
  if (existing && type === 'note') {
    config.title = '编辑笔记';
    config.submit = '保存修改';
    config.fields = `<div class="form-field"><label for="modal-title-input">标题</label><input id="modal-title-input" required value="${escapeText(existing.title)}" /></div><div class="form-field"><label for="modal-body-input">内容</label><textarea id="modal-body-input" required>${escapeText(existing.body)}</textarea></div>`;
  }
  els.modal.innerHTML = `<h2 id="modal-title">${config.title}</h2><p class="modal-subtitle">${config.subtitle}</p><form id="modal-form">${config.fields}<div class="modal-actions"><button type="button" class="quiet-button" data-close-modal>取消</button><button type="submit" class="primary-button">${config.submit}</button></div></form>`;
  els.modalBackdrop.dataset.modalType = '';
  showModalBackdrop();
  document.querySelector('#modal-title-input')?.focus();
  document.querySelector('#modal-form').addEventListener('submit', event => { event.preventDefault(); submitModal(type, existing); });
}

function closeModal() {
  const wasOpen = !els.modalBackdrop.hidden;
  els.modalBackdrop.hidden = true;
  delete els.modalBackdrop.dataset.modalType;
  els.modal.replaceChildren();
  if (wasOpen) restoreModalFocus();
}

function openDeleteNoteModal(noteId) {
  const note = state.notes.find(item => item.id === noteId);
  if (!note) return;
  els.modal.innerHTML = `<h2 id="modal-title">删除这条笔记？</h2><p class="modal-subtitle">「${escapeText(note.title)}」删除后无法恢复。</p><div class="modal-actions"><button type="button" class="quiet-button" data-close-modal>取消</button><button type="button" class="danger-button" id="confirm-delete-note">删除笔记</button></div>`;
  els.modalBackdrop.dataset.modalType = '';
  showModalBackdrop();
  const confirm = document.querySelector('#confirm-delete-note');
  confirm?.focus();
  confirm?.addEventListener('click', () => deleteNote(note.id));
}

function deleteNote(id) {
  const note = state.notes.find(item => item.id === id);
  if (!note) { closeModal(); return; }
  state.notes = state.notes.filter(item => item.id !== id);
  state.activity.unshift({ id: `ac${Date.now()}`, agent: '你', action: `删除了笔记「${note.title}」`, at: '刚刚', type: 'note', ts: Date.now() });
  closeModal();
  persist('delete-note');
  showToast('笔记已删除');
}

function openUtilityModal(title, subtitle, body) {
  els.modal.innerHTML = `<h2 id="modal-title">${escapeText(title)}</h2>${subtitle ? `<p class="modal-subtitle">${escapeText(subtitle)}</p>` : ''}${body}<div class="modal-actions"><button type="button" class="quiet-button" data-close-modal>关闭</button></div>`;
  els.modalBackdrop.dataset.modalType = '';
  showModalBackdrop();
  focusFirstModalElement();
}

function openSearch() {
  openUtilityModal('搜索工作台', '搜索任务、笔记、日程和自动化流程。', '<div class="form-field"><label for="search-input">关键词</label><input id="search-input" placeholder="输入标题或内容" autocomplete="off" /></div><div class="modal-list" id="search-results"></div>');
  const input = document.querySelector('#search-input');
  const results = document.querySelector('#search-results');
  const renderResults = () => {
    const query = input.value.trim().toLowerCase();
    const matches = [
      ...state.tasks.map(item => ({ ...item, kind: '任务', view: 'tasks', text: `${item.title} ${item.project}` })),
      ...state.notes.map(item => ({ ...item, kind: '笔记', view: 'notes', text: `${item.title} ${item.body}` })),
      ...state.events.map(item => ({ ...item, kind: '日程', view: 'calendar', text: `${item.title} ${item.detail}` })),
      ...flowsOf().map(item => ({ ...item, kind: '流程', view: 'flows', text: `${item.name} ${item.schedule || ''} ${item.agent || ''} ${item.summary || ''}` })),
    ].filter(item => !query || item.text.toLowerCase().includes(query)).slice(0, 8);
    results.innerHTML = matches.length ? matches.map(item => `<button type="button" data-search-view="${item.view}"><span>${escapeText(item.kind)}</span><div><strong>${escapeText(item.title || item.name)}</strong><span>${escapeText(item.project || item.body || item.detail || item.summary || item.time || '')}</span></div></button>`).join('') : '<span class="empty-result">没有找到匹配内容</span>';
  };
  input.addEventListener('input', renderResults);
  results.addEventListener('click', event => {
    const button = event.target.closest('[data-search-view]');
    if (!button) return;
    closeModal();
    setView(button.dataset.searchView);
  });
  renderResults();
  input.focus();
}

function openNotifications() {
  const items = (state.activity || []).filter(item => !isRoutineFlowActivity(item)).slice(0, 6);
  const body = `<div class="modal-list">${items.length ? items.map(item => `<article><span>${escapeText(activityTypeLabel(item))}</span><div><strong>${escapeText(item.action)}</strong><span>${escapeText(item.agent)} · ${escapeText(activityTimeLabel(item))}</span></div></article>`).join('') : '<span class="empty-result">暂时没有新的活动</span>'}</div>`;
  openUtilityModal('通知', '最近的工作台变化会出现在这里。', body);
}

function openProfileMenu() {
  openUtilityModal('小茗', '个人工作台', '<div class="profile-menu-card"><div class="avatar">祝</div><div><strong>小茗</strong><span>本地工作区 · 数据已同步</span></div></div><div class="modal-menu-actions"><button type="button" class="secondary-button" data-profile-view="agents">打开 Agent 中心</button><button type="button" class="secondary-button" data-profile-action="export">导出工作台数据</button></div>');
  els.modal.querySelector('[data-profile-view]').addEventListener('click', () => { closeModal(); setView('agents'); });
  els.modal.querySelector('[data-profile-action]').addEventListener('click', exportState);
}

function localHourKey(date = new Date()) {
  return `${localDateKey(date)}T${String(date.getHours()).padStart(2, '0')}`;
}

function parseShiftMinutes(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function waterDutyState(now = new Date()) {
  const day = shiftOfDate(localDateKey(now));
  if (!day) return { active: true, reason: 'no-roster', day: null };
  if (day.shift === '休') return { active: false, reason: 'rest', day };
  const startMinutes = parseShiftMinutes(day.start);
  const endMinutes = parseShiftMinutes(day.end);
  if (startMinutes === null || endMinutes === null) {
    return { active: true, reason: 'work', day, startMinutes, endMinutes, startDate: null, endDate: null };
  }
  const minutes = now.getHours() * 60 + now.getMinutes();
  const startDate = new Date(now);
  startDate.setHours(Math.floor(startMinutes / 60), startMinutes % 60, 0, 0);
  const endDate = new Date(now);
  endDate.setHours(Math.floor(endMinutes / 60), endMinutes % 60, 0, 0);
  if (minutes < startMinutes) return { active: false, reason: 'before', day, startMinutes, endMinutes, startDate, endDate };
  if (minutes >= endMinutes) return { active: false, reason: 'after', day, startMinutes, endMinutes, startDate, endDate };
  return { active: true, reason: 'work', day, startMinutes, endMinutes, startDate, endDate };
}

function waterEnabled() {
  return localStorage.getItem(WATER_ENABLED_KEY) !== '0';
}

function setWaterEnabled(enabled) {
  localStorage.setItem(WATER_ENABLED_KEY, enabled ? '1' : '0');
  if (!enabled) localStorage.removeItem(WATER_SNOOZE_KEY);
  renderHydrationPanel();
}

function waterLogFor(dateKey) {
  try {
    const parsed = JSON.parse(localStorage.getItem(WATER_LOG_PREFIX + dateKey) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function waterTodayCount(now = new Date()) {
  return waterLogFor(localDateKey(now)).length;
}

function waterHandledForHour(hourKey) {
  return localStorage.getItem(WATER_HANDLED_PREFIX + hourKey) === '1';
}

function markWaterDrunk(now = new Date()) {
  const dateKey = localDateKey(now);
  const log = waterLogFor(dateKey);
  log.push(now.toISOString());
  localStorage.setItem(WATER_LOG_PREFIX + dateKey, JSON.stringify(log.slice(-40)));
  localStorage.setItem(WATER_HANDLED_PREFIX + localHourKey(now), '1');
  localStorage.removeItem(WATER_SNOOZE_KEY);
  renderHydrationPanel(now);
  return log.length;
}

function resetWaterToday() {
  const now = new Date();
  const dateKey = localDateKey(now);
  localStorage.removeItem(WATER_LOG_PREFIX + dateKey);
  for (let hour = 0; hour < 24; hour += 1) {
    localStorage.removeItem(WATER_HANDLED_PREFIX + `${dateKey}T${String(hour).padStart(2, '0')}`);
  }
  localStorage.removeItem(WATER_SNOOZE_KEY);
  activeWaterHourKey = '';
  renderHydrationPanel(now);
}

function renderHydrationPanel(now = new Date()) {
  if (!els.focusTime || !els.focusRing) return;
  const enabled = waterEnabled();
  const duty = waterDutyState(now);
  const hourKey = localHourKey(now);
  const handled = waterHandledForHour(hourKey);
  const cups = waterTodayCount(now);
  const next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 0, 0);
  const remaining = Math.max(0, Math.ceil((next.getTime() - now.getTime()) / 1000));
  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
  const seconds = String(remaining % 60).padStart(2, '0');
  const nextLabel = `${String(next.getHours()).padStart(2, '0')}:00`;
  const hasNextReminder = duty.active && (!duty.endDate || next.getTime() < duty.endDate.getTime());

  let ringText = '暂停';
  let ringLabelText = '提醒已暂停';
  let nextText = '提醒已暂停';
  let labelText = '每小时提醒 · 已暂停';
  let titleText = '喝水提醒已暂停';
  let subtitleText = '点击「开启提醒」恢复上班时段提醒';

  if (enabled && duty.active && !duty.day) {
    ringText = `${minutes}:${seconds}`;
    ringLabelText = '距下次喝水';
    nextText = `下次提醒 ${nextLabel}`;
    labelText = `下一次 ${nextLabel}`;
    titleText = handled ? '这一小时喝过了' : '记得喝一杯水';
    subtitleText = handled ? `下一次整点 ${nextLabel} 再提醒你` : '每到整点会弹窗提醒，忙碌中也别忘了补水';
  } else if (enabled && duty.active && hasNextReminder) {
    ringText = `${minutes}:${seconds}`;
    ringLabelText = '距下次喝水';
    nextText = `下次提醒 ${nextLabel}`;
    labelText = handled ? '这一小时已补水' : `下一次 ${nextLabel}`;
    titleText = handled ? '这一小时喝过了' : '记得喝一杯水';
    subtitleText = handled ? `下一次整点 ${nextLabel} 再提醒你` : '上班时段内每到整点弹窗提醒，忙碌中也别忘了补水';
  } else if (enabled && duty.active && !hasNextReminder) {
    const leftSeconds = Math.max(0, Math.ceil((duty.endDate.getTime() - now.getTime()) / 1000));
    ringText = `${String(Math.floor(leftSeconds / 60)).padStart(2, '0')}:${String(leftSeconds % 60).padStart(2, '0')}`;
    ringLabelText = '距下班';
    nextText = '下班后不提醒';
    labelText = '本班次提醒已结束';
    titleText = handled ? '这一小时喝过了' : '今天的水喝够了吗';
    subtitleText = `距离 ${duty.day.end} 下班，下班后不再提醒`;
  } else if (enabled && duty.reason === 'before') {
    const leftSeconds = Math.max(0, Math.ceil((duty.startDate.getTime() - now.getTime()) / 1000));
    ringText = `${String(Math.floor(leftSeconds / 3600)).padStart(2, '0')}:${String(Math.floor((leftSeconds % 3600) / 60)).padStart(2, '0')}`;
    ringLabelText = '距上班';
    nextText = '上班后开始提醒';
    labelText = `${duty.day.shift}班 ${duty.day.start} 上班`;
    titleText = '上班后开始提醒喝水';
    subtitleText = '上班时段内每到整点提醒，现在先好好休息';
  } else if (enabled && duty.reason === 'after') {
    ringText = '下班';
    ringLabelText = '已停止提醒';
    nextText = '下班后不提醒';
    labelText = `${duty.day.shift}班 ${duty.day.end} 已下班`;
    titleText = '下班后不再提醒喝水';
    subtitleText = '辛苦啦，下一个上班时段再提醒你';
  } else if (enabled && duty.reason === 'rest') {
    ringText = '休息';
    ringLabelText = '休息日不提醒';
    nextText = '休息日不提醒';
    labelText = '今日休息 · 自动静默';
    titleText = '今天休息，不提醒喝水';
    subtitleText = '好好休息，上班日会按整点提醒你';
  }

  els.focusTime.textContent = ringText;
  if (els.focusRingLabel) els.focusRingLabel.textContent = ringLabelText;
  const activeCountdown = enabled && duty.active && hasNextReminder;
  const progress = activeCountdown ? Math.min(100, Math.max(0, Math.round((3600 - remaining) / 3600 * 100))) : 0;
  els.focusRing.style.background = activeCountdown
    ? `conic-gradient(from 0deg, var(--pine) 0 ${progress}%, rgba(46, 90, 72, .18) ${progress}% 100%)`
    : 'conic-gradient(from 0deg, rgba(46, 90, 72, .15) 0 100%)';
  if (els.waterTodayCount) els.waterTodayCount.textContent = `今日已喝 ${cups} 杯`;
  if (els.waterNextLabel) els.waterNextLabel.textContent = nextText;
  if (els.focusLabel) els.focusLabel.textContent = labelText;
  if (els.focusTitle) els.focusTitle.textContent = titleText;
  if (els.focusSubtitle) els.focusSubtitle.textContent = subtitleText;
  if (els.focusToggle) els.focusToggle.textContent = handled ? '再记一杯' : '喝过了';
  if (els.focusReset) els.focusReset.textContent = enabled ? '暂停提醒' : '开启提醒';
}

function openWaterModal(now = new Date()) {
  activeWaterHourKey = localHourKey(now);
  const cups = waterTodayCount(now);
  const next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 0, 0);
  const nextLabel = `${String(next.getHours()).padStart(2, '0')}:00`;
  els.modalBackdrop.dataset.modalType = 'water';
  els.modal.innerHTML = `<div class="reminder-modal hydration-modal">
    <div class="reminder-heading"><span class="reminder-emblem water-emblem" aria-hidden="true">水</span><div><p class="panel-kicker">HYDRATE</p><h2 id="modal-title">该喝水啦</h2></div></div>
    <p class="modal-subtitle">每小时一次的小提醒，给身体补一杯水。</p>
    <div class="reminder-card hydration-card"><div><strong>现在喝一杯水吧</strong><span>今日已喝 ${cups} 杯 · 下次提醒 ${nextLabel}</span></div></div>
    <div class="modal-actions"><button type="button" class="quiet-button" id="water-snooze">10 分钟后提醒</button><button type="button" class="primary-button" id="water-drink">喝过了</button></div>
  </div>`;
  showModalBackdrop();
  document.querySelector('#water-drink')?.focus();
  document.querySelector('#water-drink')?.addEventListener('click', () => {
    const count = markWaterDrunk();
    closeModal();
    showToast(`已记录第 ${count} 杯水，辛苦了`);
  });
  document.querySelector('#water-snooze')?.addEventListener('click', snoozeWaterReminder);
}

function snoozeWaterReminder() {
  localStorage.setItem(WATER_SNOOZE_KEY, String(Date.now() + 10 * 60 * 1000));
  closeModal();
  showToast('10 分钟后再提醒你喝水');
}

function checkWaterReminder(now = new Date()) {
  if (!waterEnabled() || !els.modalBackdrop.hidden) return false;
  const duty = waterDutyState(now);
  if (!duty.active) return false;
  const hourKey = localHourKey(now);
  if (waterHandledForHour(hourKey)) return false;
  const snoozeUntil = Number(localStorage.getItem(WATER_SNOOZE_KEY) || 0);
  if (snoozeUntil > now.getTime()) return false;
  const snoozeDue = snoozeUntil > 0 && now.getTime() - snoozeUntil <= 30 * 60 * 1000;
  const nearTopOfHour = now.getMinutes() < 10;
  if (!nearTopOfHour && !snoozeDue) return false;
  openWaterModal(now);
  return true;
}

function openHydrationMenu() {
  const enabled = waterEnabled();
  openUtilityModal('喝水提醒', '只在上班日的排班时段内，每到整点提醒你补充水分。', `<div class="modal-menu-actions"><button type="button" class="secondary-button" data-water-action="toggle">${enabled ? '暂停喝水提醒' : '开启喝水提醒'}</button><button type="button" class="secondary-button" data-water-action="drink">记录一杯水</button><button type="button" class="secondary-button" data-water-action="reset">重置今日饮水记录</button></div>`);
  els.modal.querySelector('[data-water-action="toggle"]').addEventListener('click', () => {
    const nextEnabled = !waterEnabled();
    setWaterEnabled(nextEnabled);
    closeModal();
    showToast(nextEnabled ? '已开启喝水提醒，上班时段每到整点提醒你' : '已暂停喝水提醒');
  });
  els.modal.querySelector('[data-water-action="drink"]').addEventListener('click', () => {
    const count = markWaterDrunk();
    closeModal();
    showToast(`已记录第 ${count} 杯水`);
  });
  els.modal.querySelector('[data-water-action="reset"]').addEventListener('click', () => {
    resetWaterToday();
    closeModal();
    showToast('今日饮水记录已重置');
  });
}

function offWorkStorageKey(prefix, key) {
  return `workbench:offwork:${prefix}:${key}`;
}

function openOffWorkModal(day, key) {
  activeOffWorkKey = key;
  const progress = shiftProgress(day);
  const remaining = Math.max(0, progress.total - progress.done);
  const summary = progress.total
    ? (remaining > 0 ? `今日任务已完成 ${progress.done}/${progress.total} 项，还有 ${remaining} 项未勾选。` : `今日 ${progress.total} 项班次任务已全部完成。`)
    : '今天的工作辛苦了。';
  els.modalBackdrop.dataset.modalType = 'offwork';
  els.modal.innerHTML = `<div class="reminder-modal offwork-modal">
    <div class="reminder-heading"><span class="reminder-emblem offwork-emblem" aria-hidden="true">${escapeText(day.shift)}</span><div><p class="panel-kicker">OFF WORK</p><h2 id="modal-title">到点下班啦</h2></div></div>
    <p class="modal-subtitle">${escapeText(day.shift)}班 ${escapeText(day.start)}–${escapeText(day.end)} 的排班时间已到。</p>
    <div class="reminder-card offwork-card"><div><strong>${escapeText(day.end)} 已到下班时间</strong><span>${escapeText(summary)}</span></div></div>
    <div class="modal-actions"><button type="button" class="quiet-button" id="offwork-snooze">10 分钟后提醒</button><button type="button" class="primary-button" id="offwork-dismiss">准时下班</button></div>
  </div>`;
  showModalBackdrop();
  document.querySelector('#offwork-dismiss')?.focus();
  document.querySelector('#offwork-dismiss')?.addEventListener('click', dismissOffWork);
  document.querySelector('#offwork-snooze')?.addEventListener('click', snoozeOffWork);
}

function dismissOffWork() {
  if (activeOffWorkKey) localStorage.setItem(offWorkStorageKey('dismissed', activeOffWorkKey), '1');
  closeModal();
  showToast('辛苦啦，下班快乐');
}

function snoozeOffWork() {
  if (activeOffWorkKey) localStorage.setItem(offWorkStorageKey('snooze', activeOffWorkKey), String(Date.now() + 10 * 60 * 1000));
  closeModal();
  showToast('10 分钟后再提醒你下班');
}

function checkOffWorkReminder(now = new Date()) {
  if (!els.modalBackdrop.hidden) return false;
  const dateKey = localDateKey(now);
  const day = shiftOfDate(dateKey);
  if (!day || day.shift === '休') return false;
  const endMinutes = parseShiftMinutes(day.end);
  if (endMinutes === null) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (minutes < endMinutes || minutes >= endMinutes + 120) return false;
  const key = `${dateKey}:${day.shift}:${day.end}`;
  if (localStorage.getItem(offWorkStorageKey('dismissed', key)) === '1') return false;
  const snoozeUntil = Number(localStorage.getItem(offWorkStorageKey('snooze', key)) || 0);
  if (snoozeUntil > now.getTime()) return false;
  openOffWorkModal(day, key);
  return true;
}

function submitModal(type, existing = null) {
  const title = document.querySelector('#modal-title-input')?.value.trim();
  if (!title) return;
  if (type === 'task') state.tasks.unshift({ id: `t${Date.now()}`, title, project: document.querySelector('#modal-project-input').value.trim() || '个人工作台', due: document.querySelector('#modal-due-input').value.trim() || '待安排', done: false, priority: 'normal' });
  if (type === 'note' && existing) {
    existing.title = title;
    existing.body = document.querySelector('#modal-body-input').value.trim();
    existing.updated = '刚刚';
  } else if (type === 'note') state.notes.unshift({ id: `n${Date.now()}`, title, body: document.querySelector('#modal-body-input').value.trim(), color: 'sage', updated: '刚刚' });
  if (type === 'event') state.events.push({ id: `e${Date.now()}`, time: document.querySelector('#modal-time-input').value.trim(), title, detail: document.querySelector('#modal-detail-input').value.trim() || '待补充', tone: 'green' });
  state.activity.unshift({ id: `ac${Date.now()}`, agent: '你', action: type === 'task' ? `新增了任务「${title}」` : type === 'note' ? `新增了笔记「${title}」` : `新增了日程「${title}」`, at: '刚刚', type, ts: Date.now() });
  persist(`create-${type}`);
  closeModal();
  showToast(type === 'task' ? '任务已创建' : type === 'note' ? '笔记已保存' : '日程已添加');
}

function toggleTask(id) {
  const task = state.tasks.find(item => item.id === id);
  if (!task) return;
  task.done = !task.done;
  state.activity.unshift({ id: `ac${Date.now()}`, agent: '你', action: `${task.done ? '完成了' : '重新打开了'}任务「${task.title}」`, at: '刚刚', type: 'task', ts: Date.now() });
  persist('toggle-task');
  showToast(task.done ? '任务完成，做得不错' : '任务已重新打开');
}

async function runFlow(id) {
  const flow = state.flows.find(item => item.id === id);
  if (!flow) return;
  if (flow.status === 'running') { showToast('该流程正在执行中'); return; }
  const button = Array.from(document.querySelectorAll('[data-action="run-flow"]')).find(el => el.dataset.flowId === id);
  const restoreButton = () => {
    if (!button) return;
    button.disabled = false;
    button.classList.remove('is-running');
    button.innerHTML = '<span class="flow-run-icon">▶</span>启动';
  };
  if (button) {
    button.disabled = true;
    button.classList.add('is-running');
    button.innerHTML = '<span class="flow-run-icon">◌</span>启动中…';
  }
  try {
    const response = await fetch(`/api/flows/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-name': PAGE_AGENT, 'x-client-id': CLIENT_ID },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (payload.error === 'no_runner') {
        const prompt = `请立即执行一轮「${flow.name}」自动化任务，完成后汇报到小茗的工作台。`;
        try { await navigator.clipboard?.writeText(prompt); } catch {}
        restoreButton();
        showToast('该流程需豆包执行，已复制触发指令');
        return;
      }
      throw new Error(payload.message || payload.error || `启动失败：${response.status}`);
    }
    if (payload.flow) {
      Object.assign(flow, payload.flow);
      renderAll();
      showToast(`已启动「${flow.name}」`);
    }
  } catch (error) {
    restoreButton();
    showToast(error.message || '启动失败');
  }
}

async function stopFlow(id) {
  const flow = state.flows.find(item => item.id === id);
  if (!flow) return;
  if (flowStoppedToday(flow)) { showToast('今日已停止，明日自动恢复'); return; }
  const button = Array.from(document.querySelectorAll('[data-action="stop-flow"]')).find(el => el.dataset.flowId === id);
  const restore = () => {
    if (!button) return;
    button.disabled = false;
    button.classList.remove('is-stopping');
    button.innerHTML = '<span class="flow-stop-icon">■</span>停止';
  };
  if (button) {
    button.disabled = true;
    button.classList.add('is-stopping');
    button.innerHTML = '<span class="flow-stop-icon">◌</span>停止中…';
  }
  try {
    const response = await fetch(`/api/flows/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-name': PAGE_AGENT, 'x-client-id': CLIENT_ID },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `停止失败：${response.status}`);
    if (payload.flow) Object.assign(flow, payload.flow);
    renderAll();
    const extra = payload.residentStopped > 0 ? '，已同时停止自动审核常驻' : '';
    showToast(`已停止「${flow.name}」今日定时，明日自动恢复${extra}`);
  } catch (error) {
    restore();
    showToast(error.message || '停止失败');
  }
}

async function resumeFlow(id) {
  const flow = state.flows.find(item => item.id === id);
  if (!flow) return;
  if (!flowStoppedToday(flow)) { showToast('该流程今日未停止'); return; }
  const button = Array.from(document.querySelectorAll('[data-action="resume-flow"]')).find(el => el.dataset.flowId === id);
  const restore = () => {
    if (!button) return;
    button.disabled = false;
    button.classList.remove('is-resuming');
    button.innerHTML = '<span class="flow-resume-icon">↻</span>恢复';
  };
  if (button) {
    button.disabled = true;
    button.classList.add('is-resuming');
    button.innerHTML = '<span class="flow-resume-icon">◌</span>恢复中…';
  }
  try {
    const response = await fetch(`/api/flows/${encodeURIComponent(id)}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-name': PAGE_AGENT, 'x-client-id': CLIENT_ID },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `恢复失败：${response.status}`);
    if (payload.flow) {
      const index = state.flows.findIndex(item => item.id === flow.id);
      if (index >= 0) state.flows[index] = payload.flow;
    }
    renderAll();
    showToast(`已恢复「${payload.flow?.name || flow.name}」今日执行`);
  } catch (error) {
    restore();
    showToast(error.message || '恢复失败');
  }
}

async function resolveActivity(id) {
  const item = (state.activity || []).find(entry => entry.id === id);
  if (!item || !isPendingFlowActivity(item)) return;
  const previous = { resolvedAt: item.resolvedAt, resolvedBy: item.resolvedBy, resolution: item.resolution };
  item.resolvedAt = new Date().toISOString();
  item.resolvedBy = 'user';
  item.resolution = '人工确认已处理';
  renderAll();
  try {
    const response = await fetch(`/api/activity/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-agent-name': PAGE_AGENT, 'x-client-id': CLIENT_ID },
      body: JSON.stringify({ resolvedAt: item.resolvedAt, resolvedBy: item.resolvedBy, resolution: item.resolution }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `标记失败：${response.status}`);
    Object.assign(item, payload);
    renderAll();
    showToast('已标记为处理完成');
  } catch (error) {
    if (previous.resolvedAt === undefined) delete item.resolvedAt; else item.resolvedAt = previous.resolvedAt;
    if (previous.resolvedBy === undefined) delete item.resolvedBy; else item.resolvedBy = previous.resolvedBy;
    if (previous.resolution === undefined) delete item.resolution; else item.resolution = previous.resolution;
    renderAll();
    showToast(error.message || '标记失败');
  }
}

function openNoteCard(card) {
  const note = state.notes.find(item => item.id === card?.dataset.noteId);
  if (note) openModal('note', note);
}

function handleNoteCardActivation(event, card) {
  if (!card || event.target.closest('[data-action="delete-note"]') || event.target.closest('[data-action^="open-"]')) return;
  if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
  if (event.type === 'keydown') event.preventDefault();
  openNoteCard(card);
}

function bindSecondaryActions() {
  els.secondary.querySelectorAll('[data-modal]').forEach(button => button.addEventListener('click', () => openModal(button.dataset.modal)));
  els.secondary.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard) throw new Error('clipboard_unavailable');
      await navigator.clipboard.writeText(button.dataset.copy);
      showToast('API 地址已复制');
    } catch (error) {
      console.warn('API 地址复制失败', error);
      showToast('复制失败，请手动复制 API 地址');
    }
  }));
  els.secondary.querySelectorAll('[data-action="run-flow"]').forEach(button => button.addEventListener('click', () => runFlow(button.dataset.flowId)));
  els.secondary.querySelectorAll('[data-action="stop-flow"]').forEach(button => button.addEventListener('click', () => stopFlow(button.dataset.flowId)));
  els.secondary.querySelectorAll('[data-action="resume-flow"]').forEach(button => button.addEventListener('click', () => resumeFlow(button.dataset.flowId)));
  els.secondary.querySelectorAll('[data-action="resolve-activity"]').forEach(button => button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    resolveActivity(button.dataset.activityId);
  }));
  els.secondary.querySelectorAll('[data-action="roster-month"]').forEach(button => button.addEventListener('click', () => {
    selectedRosterMonth = button.dataset.month;
    renderSecondary('calendar');
  }));
  els.secondary.querySelectorAll('[data-action="activity-tab"]').forEach(button => button.addEventListener('click', () => {
    activeActivityTab = button.dataset.tab;
    renderSecondary('activity');
  }));
  els.secondary.querySelectorAll('details.activity-group').forEach(details => details.addEventListener('toggle', () => {
    const key = details.dataset.activityGroup;
    if (!key) return;
    if (details.open) openActivityGroups.add(key); else openActivityGroups.delete(key);
  }));
  els.secondary.querySelectorAll('[data-action="delete-note"]').forEach(button => button.addEventListener('click', event => {
    event.stopPropagation();
    openDeleteNoteModal(button.dataset.noteId);
  }));
  els.secondary.querySelectorAll('.note-card[data-note-id]').forEach(card => card.addEventListener('click', event => {
    handleNoteCardActivation(event, card);
  }));
  els.secondary.querySelectorAll('.note-card[data-note-id]').forEach(card => card.addEventListener('keydown', event => {
    handleNoteCardActivation(event, card);
  }));
}

function bindEvents() {
  document.addEventListener('click', event => { handleLinkAction(event); }, true);
  els.nav.forEach(button => button.addEventListener('click', () => { if (button.dataset.view === 'tasks') clearTaskFilters(); setView(button.dataset.view); }));
  document.querySelectorAll('[data-view-link]').forEach(button => {
    button.addEventListener('click', () => { if (button.dataset.viewLink === 'tasks') clearTaskFilters(); setView(button.dataset.viewLink); });
    if (button.getAttribute('role') === 'button') button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (button.dataset.viewLink === 'tasks') clearTaskFilters(); setView(button.dataset.viewLink); } });
  });
  document.querySelector('#add-task-button').addEventListener('click', () => openModal('task'));
  document.querySelector('#quick-note-button').addEventListener('click', () => openModal('note'));
  document.querySelector('#add-task-inline').addEventListener('click', () => openModal('task'));
  document.querySelector('#add-note-inline').addEventListener('click', () => openModal('note'));
  document.querySelector('#add-event-button').addEventListener('click', () => openModal('event'));
  document.querySelector('#search-button').addEventListener('click', openSearch);
  document.querySelector('.notification-button').addEventListener('click', openNotifications);
  document.querySelector('.top-actions .avatar').addEventListener('click', openProfileMenu);
  document.querySelector('#focus-more-button').addEventListener('click', openHydrationMenu);
  document.querySelector('#notes-grid').addEventListener('click', event => {
    const deleteButton = event.target.closest('[data-action="delete-note"]');
    if (deleteButton) {
      event.stopPropagation();
      openDeleteNoteModal(deleteButton.dataset.noteId);
      return;
    }
    const card = event.target.closest('[data-note-id]');
    handleNoteCardActivation(event, card);
  });
  document.querySelector('#notes-grid').addEventListener('keydown', event => {
    const card = event.target.closest('[data-note-id]');
    handleNoteCardActivation(event, card);
  });
  els.taskList.addEventListener('click', event => { const button = event.target.closest('[data-action="toggle-task"]'); if (button) toggleTask(button.closest('[data-task-id]').dataset.taskId); });
  els.shiftTaskList?.addEventListener('click', event => {
    const button = event.target.closest('[data-action="toggle-shift-task"]');
    if (!button) return;
    const item = button.closest('[data-shift-task-id]');
    if (item) toggleShiftTask(item.dataset.shiftTaskId);
  });
  document.querySelector('#focus-toggle').addEventListener('click', () => {
    const count = markWaterDrunk();
    showToast(waterEnabled() ? `已记录第 ${count} 杯水` : `已记录第 ${count} 杯水，提醒已暂停`);
  });
  document.querySelector('#focus-reset').addEventListener('click', () => {
    const nextEnabled = !waterEnabled();
    setWaterEnabled(nextEnabled);
    showToast(nextEnabled ? '已开启喝水提醒，每到整点提醒你' : '已暂停喝水提醒');
  });
  document.querySelector('#modal-backdrop').addEventListener('click', event => {
    if (!(event.target === els.modalBackdrop || event.target.closest('[data-close-modal]'))) return;
    const type = els.modalBackdrop.dataset.modalType;
    if (type === 'offwork') { snoozeOffWork(); return; }
    if (type === 'water') { snoozeWaterReminder(); return; }
    closeModal();
  });
  document.querySelector('#export-button').addEventListener('click', exportState);
  document.querySelector('#import-button').addEventListener('click', () => document.querySelector('#import-input').click());
  document.querySelector('#import-input').addEventListener('change', importState);
  window.addEventListener('keydown', event => {
    if (els.modalBackdrop.hidden) return;
    if (event.key === 'Tab') {
      const focusable = modalFocusableElements();
      if (!focusable.length) {
        event.preventDefault();
        els.modal.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    const type = els.modalBackdrop.dataset.modalType;
    if (type === 'offwork') { snoozeOffWork(); return; }
    if (type === 'water') { snoozeWaterReminder(); return; }
    closeModal();
  });
}

function startReminderLoops() {
  setInterval(() => renderHydrationPanel(), 1000);
  const checkReminders = () => {
    renderTodayShift();
    checkOffWorkReminder();
    checkWaterReminder();
  };
  setInterval(checkReminders, 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkReminders();
  });
  setTimeout(checkReminders, 500);
}

function exportState() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `senyu-workbench-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast('工作台数据已导出');
}

async function importState(event) {
  const input = event.target;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    let incoming;
    try {
      incoming = JSON.parse(text);
    } catch (error) {
      throw new Error('导入失败，请选择有效的工作台 JSON');
    }
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming) || !Array.isArray(incoming.tasks) || !Array.isArray(incoming.notes)) {
      throw new Error('导入文件缺少任务或笔记');
    }
    Object.assign(state, incoming);
    persist('import-state');
    showToast('工作台数据已导入');
  } catch (error) {
    console.warn('工作台数据导入失败', error);
    showToast(error instanceof Error ? error.message : '导入失败，请检查文件内容');
  } finally {
    input.value = '';
  }
}

channel?.addEventListener('message', event => {
  if (event.data?.type !== 'state:update' || !event.data.state) return;
  applyIncoming(event.data.state, '已同步其他 agent 的更新');
});

window.SenyuWorkbench = {
  getState: () => structuredClone(state),
  getHealth: () => ({ ...clientHealth, server: serverHealth ? structuredClone(serverHealth) : null, serverMode, connectionStatus: els.syncStatus?.dataset.status || 'unknown' }),
  setState: next => { Object.assign(state, next); persist('bridge-update'); },
  toggleTask,
  createTask: task => { state.tasks.unshift({ id: `t${Date.now()}`, done: false, priority: 'normal', ...task }); persist('bridge-create-task'); },
};

bindEvents();
renderAll();
startReminderLoops();
void connectServer();
