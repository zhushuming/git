#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fileArg = process.argv.slice(2).find(arg => !arg.startsWith('--'));
const sourceFile = fileArg ? path.resolve(fileArg) : path.join(__dirname, 'shift-workflows.json');
const baseUrl = process.env.WORKBENCH_URL || 'http://127.0.0.1:4173';

const payload = JSON.parse(await readFile(sourceFile, 'utf8'));
if (!payload?.shifts || typeof payload.shifts !== 'object') {
  throw new Error('shift-workflows.json 缺少 shifts 数据');
}
const counts = Object.fromEntries(Object.entries(payload.shifts).map(([key, value]) => [key, Array.isArray(value.tasks) ? value.tasks.length : 0]));
payload.syncedAt = new Date().toISOString();

const response = await fetch(`${baseUrl}/api/state`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', 'x-agent-name': 'shift-workflows-sync' },
  body: JSON.stringify({ shiftWorkflows: payload }),
});
if (!response.ok) throw new Error(`同步失败：HTTP ${response.status}`);
const state = await response.json();
console.log(`已同步班次工作流程：早班 ${counts.early || 0} 项 · 中班 ${counts.mid || 0} 项 · 晚班 ${counts.late || 0} 项`);
console.log(`来源：${sourceFile}`);
console.log(`服务端 shiftWorkflows 已更新（${state.shiftWorkflows?.source || payload.source}）`);