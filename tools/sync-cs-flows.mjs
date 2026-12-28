#!/usr/bin/env node
// 同步「客服自动化流程」项目的流程元数据（运行时间、用途简介），并移除不属于该项目的流程。
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.WB_BASE || 'http://127.0.0.1:4173').replace(/\/$/, '');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const catalog = [
  {
    name: '数大臣ERP寄修申请审核',
    schedule: '按需执行',
    description: '在数大臣 ERP 按「抖音 / 审核中 / 非作废」筛出寄修申请，结合飞鸽会话中的客服承诺与订单编码逐单核对；缺 SKU 先补录，确认可维修才审核通过并登记飞书台账，驳回单只汇报。',
  },
  {
    name: '星标用户补发核查',
    schedule: '每日 08:00',
    description: '打开飞鸽「会话 → 最近联系 → 星标用户」，逐个核对客服是否承诺过补发、订单是否有「我的备注」；有备注的订单号补录到「抖音旺店通补发自动化制单」，只读飞鸽，不发消息、不改星标。',
  },
  {
    name: '旺店通ERP自动审核',
    schedule: '每小时（08:00–22:59）',
    description: '在 PIP 隔离会话中常驻运行旺店通订单审核，每小时审核「抖音-优篮子官方旗舰店」「抖音-Ulanzi优篮子官方旗舰店」的待审核订单；失败弹窗自动关闭，不点强制审核，23:00 后自退。',
  },
  {
    name: '定时清理桌面下载文件',
    schedule: '每日 23:15',
    description: '清理桌面和下载文件夹顶层最近 30 小时内的图片、视频文件，并清空回收站；删除清单和回收站结果写入本地日志。',
  },
  {
    name: '客服小茗筛选补发会话数据',
    schedule: '按需执行',
    description: '拉取飞鸽客服「小茗」的历史会话，按关键词「补发」筛出相关记录；只登记客服确凿答应补发的会话，履约通知不登记，按确凿答应 → 条件式答应 → 未答应排序汇报。',
  },
  {
    name: '飞书云共享文档补发表格',
    schedule: '每日 12:40',
    description: '检查「抖音旺店通补发自动化制单」中已制单补发但物流单号空白的行，去旺店通查第一行快递单号并回填；有单号且未留言的行给客户发补发通知并取消红星，23:00–08:00 不留言，连续 3 天查不到单号会醒目标报。',
  },
  {
    name: '客户产品需求建议反馈',
    schedule: '每日 15:38',
    description: '读取「产品需求建议登记表 · 需求明细」中「处理状态=待反馈」的行，按模板逐条发到产品质量反馈群并 @鲁志强 @谢绮琳；图片随文、视频放话题回复，发送成功后把状态改为「已反馈」。',
  },
  {
    name: '产品维修表格反馈',
    schedule: '每日 15:00',
    description: '读取「产品维修登记表 · 维修明细」中待发送的维修单，发到「维修对接」群并 @晏兴；回收引用/话题回复，回填能否维修、费用和客户话术，符合条件且未留言的客户自动留言并标黄、取消红星，23:00–08:00 只记录不留言。',
  },
];

const removeNames = new Set(['工作台接入', '有为大学刷课检测']);

async function api(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'x-agent-name': 'flow-catalog-sync', ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${options.method || 'GET'} ${path} → ${response.status} ${payload.message || payload.error || ''}`);
  return payload;
}

const state = await api('/api/state');
const backupDir = join(root, '.data', 'backups');
await mkdir(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupFile = join(backupDir, `workspace-before-flow-catalog-${stamp}.json`);
await writeFile(backupFile, JSON.stringify(state, null, 2), 'utf8');
console.log(`已备份当前状态：${backupFile}`);

const flows = Array.isArray(state.flows) ? state.flows : [];
let updated = 0;
for (const item of catalog) {
  const flow = flows.find(entry => entry.name === item.name);
  if (!flow) {
    console.warn(`未找到流程「${item.name}」，跳过（不自动新建）`);
    continue;
  }
  await api(`/api/flows/${encodeURIComponent(flow.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ schedule: item.schedule, description: item.description, agent: flow.agent || '客服自动化' }),
  });
  updated += 1;
  console.log(`已更新：${item.name} · ${item.schedule}`);
}

let removed = 0;
const latest = await api('/api/state');
for (const flow of (latest.flows || [])) {
  if (removeNames.has(flow.name)) {
    await api(`/api/flows/${encodeURIComponent(flow.id)}`, { method: 'DELETE' });
    removed += 1;
    console.log(`已移除（非客服自动化项目）：${flow.name}`);
  }
}

const finalState = await api('/api/state');
console.log(`完成：更新 ${updated} 条客服自动化流程，移除 ${removed} 条非项目流程，当前共 ${(finalState.flows || []).length} 条。`);