#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const BASE = (process.env.WB_BASE || 'http://127.0.0.1:4173').replace(/\/$/, '');
const root = dirname(dirname(fileURLToPath(import.meta.url)));

async function request(path, method = 'GET', payload) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-agent-name': 'smoke-test' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function requestRaw(path, method, rawBody) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-agent-name': 'smoke-test' },
    body: rawBody,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equalState(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function runProcess(command, args) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.once('error', error => resolve({ code: null, stdout, stderr: `${stderr}${error.message}` }));
    child.once('close', code => resolve({ code, stdout, stderr }));
  });
}

const baselineResult = await request('/api/state');
assert(baselineResult.status === 200, '无法读取基线状态');
const baseline = baselineResult.body;
const marker = `smoke-${Date.now()}`;

try {
  assert(Array.isArray(baseline.flows), 'state 缺少 flows 数组');

  const initialHealth = await request('/api/health');
  assert(initialHealth.status === 200 && initialHealth.body.ok === true && Array.isArray(initialHealth.body.recentEvents) && Array.isArray(initialHealth.body.recentTestEvents), 'GET /api/health 失败');
  const testHealthEvent = await request('/api/health', 'POST', {
    event: 'reconnect',
    reason: `${marker} isolated health probe`,
    source: 'smoke-test',
    testRunId: marker,
  });
  assert(testHealthEvent.status === 200 && testHealthEvent.body.recentTestEvents.some(item => item.testRunId === marker), '测试健康事件没有单独保存');
  assert(!testHealthEvent.body.recentEvents.some(item => item.testRunId === marker), '测试健康事件污染了生产健康历史');
  const healthEvent = await request('/api/health', 'POST', {
    event: 'sync_failure',
    reason: `${marker} health probe`,
    source: 'smoke-test',
    testRunId: marker,
  });
  assert(healthEvent.status === 200 && healthEvent.body.recentTestEvents.some(item => item.event === 'sync_failure' && item.reason.includes(marker)), 'POST /api/health 测试事件隔离失败');
  assert(!healthEvent.body.recentEvents.some(item => item.reason.includes(marker)), '测试同步失败污染了生产健康历史');
  assert(healthEvent.body.recentEvents.length <= 50, '最近健康事件超过 50 条上限');
  for (let index = 0; index < 52; index += 1) {
    const cappedEvent = await request('/api/health', 'POST', { event: 'reconnect', reason: `${marker}-history-${index}`, source: 'smoke-test', testRunId: marker });
    assert(cappedEvent.status === 200, '健康事件历史写入失败');
  }
  const cappedHealth = await request('/api/health');
  assert(cappedHealth.body.recentTestEvents.length === 50 && cappedHealth.body.recentTestEvents[0].reason.endsWith('-history-51'), '测试健康事件历史没有保留最近 50 条');
  const invalidHealth = await request('/api/health', 'POST', { event: 'unknown' });
  assert(invalidHealth.status === 400 && invalidHealth.body.error === 'invalid_health_event', '非法健康事件没有返回 400');

  const report = await request('/api/report', 'POST', {
    task: { title: `${marker}-task`, project: '冒烟测试', due: '待验证', done: false, priority: 'normal' },
    activity: { agent: 'smoke-test', action: `${marker} 活动`, type: 'task' },
    event: { time: '23:59', title: `${marker}-event`, detail: '冒烟日程', tone: 'green' },
    agent: { name: `${marker}-agent`, status: '在线', detail: '冒烟 Agent' },
  });
  assert(report.status === 200 && report.body.task.title === `${marker}-task`, '/api/report 成功场景失败');
  assert(report.body.activity.action === `${marker} 活动` && report.body.event && report.body.agent, '/api/report 返回字段不完整');

  const postedAgent = await request('/api/agents', 'POST', { name: `${marker}-post-agent`, status: '在线', detail: '冒烟 Agent' });
  assert(postedAgent.status === 201 && postedAgent.body.name === `${marker}-post-agent`, 'POST /api/agents 失败');
  const postedNote = await request('/api/notes', 'POST', { title: `${marker}-post-note`, body: '冒烟笔记', color: 'sage', updated: '刚刚' });
  assert(postedNote.status === 201 && postedNote.body.title === `${marker}-post-note`, 'POST /api/notes 失败');
  const postedEvent = await request('/api/events', 'POST', { time: '23:59', title: `${marker}-post-event`, detail: '冒烟日程', tone: 'green' });
  assert(postedEvent.status === 201 && postedEvent.body.title === `${marker}-post-event`, 'POST /api/events 失败');

  const invalidCreates = [
    ['/api/tasks', 'title_required'],
    ['/api/notes', 'title_required'],
    ['/api/events', 'time_required'],
    ['/api/agents', 'name_required'],
  ];
  for (const [path, error] of invalidCreates) {
    const invalidCreate = await request(path, 'POST', {});
    assert(invalidCreate.status === 400 && invalidCreate.body.error === error, `${path} 空请求体没有返回 ${error}`);
  }
  const existingTask = baseline.tasks?.[0];
  if (existingTask) {
    const invalidPatch = await request(`/api/tasks/${encodeURIComponent(existingTask.id)}`, 'PATCH', { title: '' });
    assert(invalidPatch.status === 400 && invalidPatch.body.error === 'title_required', 'PATCH task 空标题没有返回 400');
  }
  const malformedJson = await requestRaw('/api/tasks', 'POST', '{"title":');
  assert(malformedJson.status === 400 && malformedJson.body.error === 'invalid_json', '畸形 JSON 没有返回 invalid_json');

  const missingAction = await request('/api/report', 'POST', { task: { title: `${marker}-missing` }, activity: {} });
  assert(missingAction.status === 400 && missingAction.body.error === 'activity_action_required', '/api/report 缺 action 没有返回 400');
  const missingTask = await request('/api/report', 'POST', { task: { id: `${marker}-missing-id` }, activity: { action: '不存在任务' } });
  assert(missingTask.status === 404 && missingTask.body.error === 'resource_not_found', '/api/report 不存在 task.id 没有返回 404');

  const singleFlow = await request('/api/flows/report', 'POST', { name: `${marker}-single`, status: 'warn', summary: '冒烟需处理' });
  assert(singleFlow.status === 200 && singleFlow.body.flow.lastRunTs > 0, 'flows/report 新建失败');
  const updatedFlow = await request('/api/flows/report', 'POST', { name: `${marker}-single`, status: 'ok' });
  assert(updatedFlow.status === 200 && updatedFlow.body.flow.summary === '已完成' && updatedFlow.body.resolvedActivityCount === 1, 'flows/report 默认摘要或异常自动恢复失败');
  const resolvedState = (await request('/api/state')).body;
  const resolvedActivity = resolvedState.activity.find(item => item.flowName === `${marker}-single` && item.flowStatus === 'warn');
  assert(resolvedActivity?.resolvedAt && resolvedActivity.resolution, '流程成功后异常活动没有写入 resolvedAt');
  const stoppedFlow = await request(`/api/flows/${encodeURIComponent(singleFlow.body.flow.id)}/stop`, 'POST');
  assert(stoppedFlow.status === 200 && stoppedFlow.body.stop.stoppedToday === true, '流程停止失败');
  const resumedFlow = await request(`/api/flows/${encodeURIComponent(singleFlow.body.flow.id)}/resume`, 'POST');
  assert(resumedFlow.status === 200 && resumedFlow.body.stop.stoppedToday === false, '流程恢复失败');
  const invalid = await request('/api/flows/report', 'POST', { name: `${marker}-invalid`, status: 'broken' });
  assert(invalid.status === 400 && invalid.body.error === 'invalid_status', '非法 flow status 没有返回 400');

  const manualFlow = await request('/api/flows/report', 'POST', { name: `${marker}-manual-resolve`, status: 'fail', summary: '等待人工确认' });
  assert(manualFlow.status === 200 && manualFlow.body.activity?.id, '人工确认测试流程创建失败');
  const manualResolved = await request(`/api/activity/${encodeURIComponent(manualFlow.body.activity.id)}`, 'PATCH', { resolvedBy: 'smoke-test', resolution: '冒烟测试确认' });
  assert(manualResolved.status === 200 && manualResolved.body.resolvedAt && manualResolved.body.resolution === '冒烟测试确认', '活动 PATCH 确认状态失败');

  const concurrentName = `${marker}-concurrent`;
  const mixed = await Promise.all([
    ...Array.from({ length: 3 }, (_, index) => request('/api/flows/report', 'POST', { name: `${concurrentName}-${index}`, status: 'ok', summary: `并发流程 ${index}` })),
    ...Array.from({ length: 3 }, (_, index) => request('/api/tasks', 'POST', { title: `${marker}-task-${index}`, project: '冒烟测试', due: '待验证', done: false, priority: 'normal' })),
    request('/api/state', 'PATCH', { events: baseline.events }),
  ]);
  assert(mixed.every(result => result.status === 200 || result.status === 201), '混合并发写入存在失败');
  const afterMixed = (await request('/api/state')).body;
  assert(afterMixed.flows.filter(flow => flow.name.startsWith(concurrentName)).length === 3, '并发流程写入丢失');
  assert(afterMixed.tasks.filter(task => task.title.startsWith(`${marker}-task-`)).length === 3, '并发任务写入丢失');
  assert(afterMixed.activity.some(item => item.action === `${marker} 活动`), '并发写入覆盖了 report 活动');

  const runnerSuccess = await runProcess(process.execPath, ['tools/flow-runner.mjs', '--name', `${marker}-runner-ok`, '--', process.execPath, '-e', "console.log('ok')"]);
  assert(runnerSuccess.code === 0, `flow-runner 成功场景退出码 ${runnerSuccess.code}`);
  const runnerFail = await runProcess(process.execPath, ['tools/flow-runner.mjs', '--name', `${marker}-runner-fail`, '--', process.execPath, '-e', 'process.exit(3)']);
  assert(runnerFail.code === 3, `flow-runner 失败场景退出码 ${runnerFail.code}`);
  const afterRunner = (await request('/api/state')).body;
  const failedRunner = afterRunner.flows.find(flow => flow.name === `${marker}-runner-fail`);
  assert(failedRunner?.status === 'fail' && failedRunner.summary.includes('退出码 3'), 'flow-runner 失败摘要错误');
  const successfulRunner = afterRunner.flows.find(flow => flow.name === `${marker}-runner-ok`);
  assert(successfulRunner?.status === 'ok', 'flow-runner 成功状态错误');

  const activityToDelete = singleFlow.body.activity.id;
  const flowToDelete = singleFlow.body.flow.id;
  const deletedFlow = await request(`/api/flows/${encodeURIComponent(flowToDelete)}`, 'DELETE');
  const deletedActivity = await request(`/api/activity/${encodeURIComponent(activityToDelete)}`, 'DELETE');
  assert(deletedFlow.status === 200 && deletedFlow.body.deleted === true, '删除流程失败');
  assert(deletedActivity.status === 200 && deletedActivity.body.deleted === true, '删除活动失败');

  console.log('smoke-test 通过：原子 report、混合并发、flow-runner、删除和状态校验均正常');
} finally {
  const restore = await request('/api/state', 'PATCH', baseline);
  const current = await request('/api/state');
  if (restore.status !== 200 || !equalState(current.body, baseline)) throw new Error('冒烟测试后无法恢复基线数据');
  console.log('smoke-test 已恢复基线数据');
}
