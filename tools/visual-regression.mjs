#!/usr/bin/env node

import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = (process.env.WB_BASE || 'http://localhost:4173').replace(/\/$/, '');
const outputDir = resolve(root, '.data', 'visual-regression');
const widths = [795, 1280, 1920];

await mkdir(outputDir, { recursive: true });

const browserScript = `
const taskName = "workbench-visual-regression-${Date.now()}";
const widths = ${JSON.stringify(widths)};
const base = ${JSON.stringify(base)};
const outputDir = ${JSON.stringify(outputDir.replaceAll('\\', '/'))};
const testRunId = taskName;
const task = await createTaskSpace(taskName);
const page = task.page("p1");
const results = [];
try {
  await page.goto(base + "/?healthSource=visual-regression&testRunId=" + encodeURIComponent(testRunId));
  // 视觉回归只检查布局，避免排班时段内的喝水/下班提醒遮挡导航点击。
  await page.evaluate(() => localStorage.setItem("workbench:water:enabled", "0"));
  for (const width of widths) {
    await page.cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#sync-status")?.dataset.status === "online", undefined, { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => window.scrollTo(0, 0));
    const metrics = await page.evaluate(({ width }) => {
      const viewportWidth = document.documentElement.clientWidth;
      const tracked = [...document.querySelectorAll("#dashboard-grid, #dashboard-grid .panel, #notes-grid, #agent-list, #agent-list .agent-item")];
      const overflow = tracked.map(element => {
        const rect = element.getBoundingClientRect();
        return { selector: element.id || element.className || element.tagName, right: Math.round(rect.right), clientWidth: element.clientWidth, scrollWidth: element.scrollWidth };
      }).filter(item => item.right > viewportWidth + 1 || item.scrollWidth > item.clientWidth + 1);
      return {
        width,
        viewportWidth,
        documentWidth: document.documentElement.scrollWidth,
        hasHorizontalOverflow: document.documentElement.scrollWidth > viewportWidth + 1,
        trackedOverflow: overflow,
        agentRows: document.querySelectorAll("#agent-list .agent-item").length,
        notesColumns: getComputedStyle(document.querySelector("#notes-grid")).gridTemplateColumns,
      };
    }, { width });
    await page.screenshot({ path: outputDir + "/latest-" + width + ".png" });
    await page.evaluate(() => {
      const backdrop = document.querySelector("#modal-backdrop");
      if (backdrop && !backdrop.hidden) backdrop.hidden = true;
    });
    await page.click('button[data-view="agents"]');
    await page.waitForFunction(() => document.querySelectorAll("#secondary-view .agent-detail").length === 3, undefined, { timeout: 5000 });
    const agentCenter = await page.evaluate(({ width }) => {
      const viewportWidth = document.documentElement.clientWidth;
      const cards = [...document.querySelectorAll("#secondary-view .agent-detail")];
      const tracked = [...cards, document.querySelector("#secondary-view [data-health-diagnostic]")].filter(Boolean);
      const overflow = tracked.map(element => {
        const rect = element.getBoundingClientRect();
        return { selector: element.className || element.tagName, right: Math.round(rect.right), clientWidth: element.clientWidth, scrollWidth: element.scrollWidth };
      }).filter(item => item.right > viewportWidth + 1 || item.scrollWidth > item.clientWidth + 1);
      return {
        width,
        cardCount: cards.length,
        detailsClosedByDefault: cards.every(card => !card.querySelector(".agent-detail-expand")?.open),
        summaryLineClamp: cards.map(card => getComputedStyle(card.querySelector(".agent-detail-summary")).webkitLineClamp),
        healthDiagnostic: Boolean(document.querySelector("#secondary-view [data-health-diagnostic]")),
        hasHorizontalOverflow: document.documentElement.scrollWidth > viewportWidth + 1,
        trackedOverflow: overflow,
      };
    }, { width });
    await page.screenshot({ path: outputDir + "/latest-agents-" + width + ".png" });
    metrics.agentCenter = agentCenter;
    results.push(metrics);
  }
  console.log("VISUAL_RESULT:" + JSON.stringify(results));
} finally {
  await task.finish({ keep: [] });
}
if (results.some(item => item.hasHorizontalOverflow || item.trackedOverflow.length || item.agentCenter?.hasHorizontalOverflow || item.agentCenter?.trackedOverflow?.length)) process.exitCode = 1;
`;

const child = spawn('ego-browser', ['nodejs', '-e', browserScript], {
  cwd: root,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let stdout = '';
let stderr = '';
let combinedOutput = '';
child.stdout.on('data', chunk => { const text = chunk.toString(); stdout += text; combinedOutput += text; process.stdout.write(chunk); });
child.stderr.on('data', chunk => { const text = chunk.toString(); stderr += text; combinedOutput += text; process.stderr.write(chunk); });
const exitCode = await new Promise(resolveExit => child.once('close', resolveExit));
if (exitCode !== 0) process.exitCode = exitCode || 1;
if (!combinedOutput.includes('VISUAL_RESULT:')) {
  if (stderr) console.error(stderr.trim());
  throw new Error('视觉回归没有返回布局结果');
}
