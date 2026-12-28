import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const childScript = join(root, 'server.mjs');
const healthUrl = `http://127.0.0.1:${port}/api`;
const healthIntervalMs = Number(process.env.WORKBENCH_HEALTH_INTERVAL_MS || 15000);
const stableWindowMs = 60000;
const maxBackoffMs = 30000;

let child = null;
let healthTimer = null;
let restartTimer = null;
let stopping = false;
let restartCount = 0;
let healthFailures = 0;
let startedAt = 0;

function log(message) {
  console.log(`[workbench-daemon] ${new Date().toISOString()} ${message}`);
}

function clearHealthTimer() {
  if (!healthTimer) return;
  clearInterval(healthTimer);
  healthTimer = null;
}

function scheduleRestart() {
  if (stopping || restartTimer) return;
  const delay = Math.min(maxBackoffMs, 1000 * (2 ** Math.min(restartCount - 1, 5)));
  log(`将在 ${delay}ms 后重新启动工作台服务`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startChild();
  }, delay);
}

function onChildExit(code, signal) {
  clearHealthTimer();
  child = null;
  if (stopping) return;
  const stable = Date.now() - startedAt >= stableWindowMs;
  if (stable) restartCount = 0;
  restartCount += 1;
  log(`服务进程已退出，code=${code ?? 'null'} signal=${signal ?? 'none'}`);
  scheduleRestart();
}

function startChild() {
  if (stopping || child) return;
  startedAt = Date.now();
  healthFailures = 0;
  child = spawn(process.execPath, [childScript], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: 'inherit',
    windowsHide: true,
  });
  log(`已启动服务进程 pid=${child.pid}`);
  child.once('error', error => log(`服务进程启动失败：${error.message}`));
  child.once('exit', onChildExit);
  healthTimer = setInterval(checkHealth, healthIntervalMs);
}

async function checkHealth() {
  if (!child || stopping) return;
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    healthFailures = 0;
  } catch (error) {
    healthFailures += 1;
    log(`健康检查失败 ${healthFailures}/3：${error.message}`);
    if (healthFailures >= 3 && child && !child.killed) {
      log('连续三次健康检查失败，重启服务进程');
      child.kill();
    }
  }
}

function stop() {
  if (stopping) return;
  stopping = true;
  clearHealthTimer();
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
  if (child && !child.killed) child.kill();
  log('守护进程已停止');
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);

log(`开始监护 http://127.0.0.1:${port}`);
startChild();
