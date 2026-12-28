#!/usr/bin/env node
// 同步飞书「抖音客服排班表（售前售后）」到工作台 state.rosters（按月份保存，兼容 state.roster）
// 用法：node tools/sync-roster.mjs [--url https://.../wiki/xxx] [--month 2027-01] [--sheet-id g0kItr] [--base http://127.0.0.1:4173] [--dry-run]

import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}
const flag = name => args.includes(`--${name}`);

const WORKBOOKS = [
  { year: '2026', url: 'https://ulanzichina.feishu.cn/wiki/V0ETw3cTbiPeHhkOTNZcgHchnJd' },
  { year: '2027', url: 'https://ulanzichina.feishu.cn/wiki/SD8iwY7hvikOlvkd8r1cOambnmb' },
];
const DEFAULT_TITLE = '抖音客服排班表（售前售后）';
const NAME = '祝舒茗';
const SHEET_ID_ARG = arg('sheet-id', '');
const MONTH_ARG = arg('month', '');
const BASE = arg('base', 'http://127.0.0.1:4173').replace(/\/$/, '');
const AGENT = arg('agent', '排班同步');
const RANGE = arg('range', 'A1:AZ200');
const DRY = flag('dry-run');
const defaultYear = MONTH_ARG ? MONTH_ARG.slice(0, 4) : String(new Date().getFullYear());
const SOURCE_URL = arg('url', (WORKBOOKS.find(item => item.year === defaultYear) || WORKBOOKS[0]).url);

const SHIFT_HOURS = {
  早: { start: '08:00', end: '16:00' },
  中: { start: '13:00', end: '21:00' },
  晚: { start: '15:00', end: '23:00' },
};

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some(value => value.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(value => value.trim() !== '')) rows.push(row);
  return rows;
}

function larkJson(cliArgs) {
  const result = spawnSync('lark-cli', cliArgs, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, timeout: 60000 });
  if (result.error) throw new Error(`无法运行 lark-cli：${result.error.message}`);
  if (result.status !== 0) throw new Error(`lark-cli 退出码 ${result.status}：${(result.stderr || result.stdout || '').slice(0, 300)}`);
  let payload;
  try {
    payload = JSON.parse(result.stdout);
  } catch {
    throw new Error(`lark-cli 返回不是 JSON：${result.stdout.slice(0, 200)}`);
  }
  if (!payload.ok) throw new Error(`读取表格失败：${JSON.stringify(payload).slice(0, 300)}`);
  return payload;
}

function getWorkbookInfo(url) {
  const payload = larkJson(['sheets', '+workbook-info', '--url', url, '--as', 'user']);
  if (!payload.data) throw new Error('读取工作簿信息失败');
  return payload.data;
}

function chooseSheet(info, monthArg, sheetArg) {
  const sheets = (info.sheets || []).filter(item => !item.is_hidden);
  if (sheetArg) {
    const found = sheets.find(item => item.sheet_id === sheetArg);
    return found || { sheet_id: sheetArg, sheet_name: '' };
  }
  if (monthArg) {
    const targetName = `${Number(monthArg.slice(5, 7))}月`;
    const byName = sheets.find(item => String(item.sheet_name || '').replace(/\s+/g, '') === targetName);
    if (byName) return byName;
  }
  const fromUrl = new URL(SOURCE_URL).searchParams.get('sheet');
  if (fromUrl) {
    const found = sheets.find(item => item.sheet_id === fromUrl);
    if (found) return found;
  }
  if (sheets.length === 1) return sheets[0];
  if (!sheets.length) throw new Error('工作簿里没有可见子表');
  throw new Error(`工作簿有多个子表，请用 --sheet-id 指定：${sheets.map(item => `${item.sheet_name}=${item.sheet_id}`).join('、')}`);
}

function normalizeWeekday(raw) {
  const text = String(raw || '').trim().replace(/^星期/, '周').replace(/^礼拜/, '周');
  return text === '周天' ? '周日' : text;
}

function normalizeDate(raw) {
  const match = String(raw || '').trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!match) return '';
  const pad = value => String(value).padStart(2, '0');
  return `${match[1]}-${pad(match[2])}-${pad(match[3])}`;
}

function sourceUrlWithSheet(sheetId) {
  const clean = SOURCE_URL.split('#')[0].replace(/\?.*$/, '');
  return `${clean}?sheet=${sheetId}`;
}

function buildRoster(info, sheet) {
  const payload = larkJson([
    'sheets', '+csv-get',
    '--url', SOURCE_URL,
    '--sheet-id', sheet.sheet_id,
    '--range', RANGE,
    '--as', 'user',
  ]);
  const data = payload.data;
  if (!data || typeof data.csv !== 'string') throw new Error('表格没有返回 CSV 内容');
  const rows = parseCsv(data.csv);
  const headerIndex = rows.findIndex(row => String(row[0] || '').trim() === '日期');
  if (headerIndex < 0) throw new Error('表里找不到「日期」表头行');
  const header = rows[headerIndex];
  const shiftCol = header.findIndex(cell => String(cell).includes(NAME));
  if (shiftCol < 0) throw new Error(`表头里找不到 ${NAME} 的列`);
  const postCol = shiftCol + 1;

  const days = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const date = normalizeDate(row[0]);
    if (!date) continue;
    const rawShift = String(row[shiftCol] || '').trim();
    const post = String(row[postCol] || '').trim();
    if (!rawShift) continue;
    const key = Object.keys(SHIFT_HOURS).find(name => rawShift.startsWith(name));
    const shift = key || (rawShift.startsWith('休') ? '休' : rawShift);
    const hours = SHIFT_HOURS[key] || { start: '', end: '' };
    days.push({
      date,
      weekday: normalizeWeekday(row[1]),
      shift,
      post: shift === '休' ? '' : post,
      start: hours.start,
      end: hours.end,
    });
  }
  if (!days.length) throw new Error('没有解析到任何排班日期');

  const months = [...new Set(days.map(day => day.date.slice(0, 7)))];
  const month = MONTH_ARG || months[0];
  const filtered = days.filter(day => day.date.startsWith(month));
  if (!filtered.length) throw new Error(`表里没有 ${month} 的排班`);

  return {
    name: NAME,
    title: info.title || DEFAULT_TITLE,
    month,
    sourceUrl: sourceUrlWithSheet(sheet.sheet_id),
    spreadsheetToken: info.token || '',
    sheetId: sheet.sheet_id,
    sheetName: sheet.sheet_name || '',
    revision: data.revision ?? null,
    syncedAt: new Date().toISOString(),
    shifts: SHIFT_HOURS,
    days: filtered,
  };
}

const info = getWorkbookInfo(SOURCE_URL);
const sheet = chooseSheet(info, MONTH_ARG, SHEET_ID_ARG);
const roster = buildRoster(info, sheet);
const counts = { 早: 0, 中: 0, 晚: 0, 休: 0, 其他: 0 };
for (const day of roster.days) {
  if (counts[day.shift] === undefined) counts.其他 += 1; else counts[day.shift] += 1;
}
const now = new Date();
const pad = value => String(value).padStart(2, '0');
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const todayMonth = today.slice(0, 7);

console.log(`排班表 ${roster.month}（${roster.title} · ${roster.sheetName || roster.sheetId}）：共 ${roster.days.length} 天 · 早 ${counts.早} · 中 ${counts.中} · 晚 ${counts.晚} · 休 ${counts.休}${counts.其他 ? ` · 其他 ${counts.其他}` : ''}`);
const todayRow = roster.days.find(day => day.date === today);
if (todayRow) console.log(`今天 ${today}（${todayRow.weekday}）：${todayRow.shift === '休' ? '休息' : `${todayRow.shift}班 ${todayRow.start}–${todayRow.end} · ${todayRow.post}`}`);
for (const day of roster.days.filter(item => item.date > today).slice(0, 5)) {
  console.log(`  ${day.date} ${day.weekday}  ${day.shift === '休' ? '休' : `${day.shift}班 ${day.start}–${day.end} · ${day.post}`}`);
}

if (DRY) {
  console.log('dry-run：未写入工作台');
} else {
  const stateResponse = await fetch(`${BASE}/api/state`);
  if (!stateResponse.ok) throw new Error(`读取工作台状态失败：${stateResponse.status}`);
  const current = await stateResponse.json();
  const rosters = {};
  if (current.rosters && typeof current.rosters === 'object' && !Array.isArray(current.rosters)) {
    Object.assign(rosters, current.rosters);
  }
  if (current.roster?.month && !rosters[current.roster.month]) rosters[current.roster.month] = current.roster;
  rosters[roster.month] = roster;
  const months = Object.keys(rosters).sort();
  const activeMonth = rosters[todayMonth] ? todayMonth : months[months.length - 1];
  const body = { roster: rosters[activeMonth], rosters };
  const response = await fetch(`${BASE}/api/state`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-agent-name': encodeURIComponent(AGENT) },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`写入工作台失败：${response.status} ${text.slice(0, 200)}`);
  console.log(`已同步到工作台（${BASE}）· 已保存月份：${months.join(' / ')} · 默认展示 ${activeMonth} · 来源：${roster.sourceUrl}`);
}