#!/usr/bin/env node

const BASE = (process.env.WB_BASE || 'http://127.0.0.1:4173').replace(/\/$/, '');
const argv = process.argv.slice(2);
const separator = argv.indexOf('--');
const options = separator < 0 ? argv : argv.slice(0, separator);
const command = separator < 0 ? [] : argv.slice(separator + 1);

function option(name, fallback) {
  const index = options.indexOf(name);
  return index >= 0 && options[index + 1] !== undefined ? options[index + 1] : fallback;
}

const name = option('--name');
const agent = option('--agent');
const successSummary = option('--summary');
const timeoutMs = Number(option('--timeout-ms', '600000'));

async function report(status, summary) {
  try {
    const response = await fetch(`${BASE}/api/flows/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-agent-name': encodeURIComponent(agent || '客服自动化') },
      body: JSON.stringify({ name, status, summary, ...(agent ? { agent } : {}) }),
    });
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  } catch (error) {
    console.error(`[flow-runner] 流程状态上报失败：${error.message}`);
  }
}

function tailOutput(stderr, stdout) {
  const source = stderr.trim() || stdout.trim();
  const lines = source.split(/\r?\n/).filter(Boolean).slice(-2);
  return lines.join(' ').slice(0, 100) || '无输出';
}

async function main() {
  if (!name || !command.length || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    console.error('用法：node tools/flow-runner.mjs --name "流程名" [--agent "客服自动化"] [--summary "成功摘要"] [--timeout-ms 600000] -- <命令及参数>');
    process.exitCode = 2;
    return;
  }
  await report('running', '开始执行');
  const startedAt = Date.now();
  const [executable, ...args] = command;
  let stdout = '';
  let stderr = '';
  let terminalReported = false;
  const reportTerminal = async (status, summary) => {
    if (terminalReported) return;
    terminalReported = true;
    await report(status, summary);
  };

  let child;
  try {
    const { spawn } = await import('node:child_process');
    child = spawn(executable, args, { cwd: process.cwd(), env: process.env, shell: process.platform === 'win32', windowsHide: true, stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { stdout += chunk.toString(); process.stdout.write(chunk); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); process.stderr.write(chunk); });
  } catch (error) {
    await reportTerminal('fail', `启动子进程失败：${error.message}`.slice(0, 100));
    process.exitCode = 1;
    return;
  }

  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    if (!child.killed) child.kill();
  }, timeoutMs);

  const result = await new Promise(resolve => {
    child.once('error', error => resolve({ error }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timeout);
  const elapsedSeconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  if (timedOut) {
    const minutes = Math.max(1, Math.round(timeoutMs / 60000));
    await reportTerminal('fail', `执行超时（${minutes} 分钟）`);
    process.exitCode = 1;
    return;
  }
  if (result.error) {
    await reportTerminal('fail', `启动子进程失败：${result.error.message}`.slice(0, 100));
    process.exitCode = 1;
    return;
  }
  if (result.code === 0) {
    await reportTerminal('ok', successSummary || `执行成功，耗时 ${elapsedSeconds} 秒`);
    process.exitCode = 0;
    return;
  }
  await reportTerminal('fail', `退出码 ${result.code ?? 'null'}：${tailOutput(stderr, stdout)}`.slice(0, 100));
  process.exitCode = typeof result.code === 'number' ? result.code : 1;
}

main().catch(async error => {
  console.error(`[flow-runner] 运行失败：${error.message}`);
  process.exitCode = 1;
});
