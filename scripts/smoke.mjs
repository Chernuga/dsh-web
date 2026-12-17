#!/usr/bin/env node
/** Headless smoke test: boot the real DSH web shell from the official browser runtime. */
import { chromium } from 'playwright-core';
import { mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.BASE_URL ?? 'http://127.0.0.1:8090/dsh-web/';
const waitMs = Number(process.env.WAIT_MS ?? 60000);

function chromiumPath() {
  const dir = path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  for (const entry of readdirSync(dir).filter((n) => n.startsWith('chromium-')).sort().reverse()) {
    for (const sub of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
      const candidate = path.join(dir, entry, sub);
      try {
        if (readdirSync(path.dirname(candidate)).includes(path.basename(candidate))) return candidate;
      } catch {
        // next
      }
    }
  }
  throw new Error('no cached Chromium in ms-playwright');
}

mkdirSync(path.join(root, 'test-results'), { recursive: true });
const browser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const interesting = [];
page.on('console', (message) => {
  const text = message.text();
  if (message.type() === 'error' || message.type() === 'warning' || /dsh|vfs|tunnel|worker/i.test(text)) {
    interesting.push(`[${message.type()}] ${text.slice(0, 400)}`);
  }
});
page.on('pageerror', (error) => interesting.push(`[pageerror] ${String(error).slice(0, 600)}`));
page.on('requestfailed', (request) =>
  interesting.push(`[requestfailed] ${request.url()} ${request.failure()?.errorText ?? ''}`),
);

await page.goto(base, { waitUntil: 'load', timeout: 120000 });
const started = Date.now();
let outcome = 'timeout';
while (Date.now() - started < waitMs) {
  const state = await page.evaluate(() => ({
    rootChildren: document.getElementById('root')?.childElementCount ?? 0,
    bootScreen: Boolean(document.querySelector('[data-dsh-boot]')),
    status: document.getElementById('dsh-boot-message')?.textContent ?? null,
    statusClass: document.getElementById('dsh-boot-status')?.className ?? null,
  }));
  if (state.statusClass?.includes('error')) {
    outcome = `error: ${state.status}`;
    break;
  }
  if (state.rootChildren > 0 && !state.bootScreen) {
    outcome = 'mounted';
    break;
  }
  await page.waitForTimeout(500);
}
const snapshot = await page.evaluate(() => ({
  title: document.title,
  rootChildren: document.getElementById('root')?.childElementCount ?? 0,
  rootHtml: document.getElementById('root')?.innerHTML.slice(0, 1200) ?? '',
  bodyText: document.body.innerText.slice(0, 1500),
  statusPresent: Boolean(document.getElementById('dsh-boot-status')),
}));
await page.screenshot({ path: path.join(root, 'test-results', 'boot.png') });
console.log(JSON.stringify({ outcome, elapsedMs: Date.now() - started, snapshot }, null, 2));
console.log('--- console / errors ---');
console.log(interesting.slice(0, 60).join('\n') || '(none)');
if (outcome === 'mounted') {
  if (!snapshot.bodyText.includes('Default workspace')) {
    outcome = 'missing Default workspace';
  } else {
    const notice = page.getByRole('button', { name: 'Continue' });
    if (await notice.count()) {
      await notice.first().click();
      await page.waitForTimeout(700);
    }
    const addKey = await page.getByRole('button', { name: 'Add API Key' }).count();
    console.log('first-run "Add API Key" dialog:', addKey > 0 ? 'present' : 'MISSING');
    if (addKey === 0) outcome = 'missing first-run API key dialog';
    else await page.screenshot({ path: path.join(root, 'test-results', 'smoke.png') });
  }
}
await browser.close();
if (outcome !== 'mounted') process.exitCode = 1;
