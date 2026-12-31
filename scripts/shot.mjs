// 阶段截图：node scripts/shot.mjs <name> <timeH> <rain 0|1> [yaw pitch dist]
// 例：node scripts/shot.mjs phase2-stage1 17.6 0
import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';

const specs = process.argv.slice(2).map((a) => { const [name, timeH = '17.6', rain = '0', yaw, pitch, dist] = a.split(':'); return { name, timeH, rain, yaw, pitch, dist }; });
if (!specs.length) specs.push({ name: 'shot', timeH: '17.6', rain: '0' });
const PAGE_URL = process.env.SMOKE_URL || 'http://localhost:4173/';

function findHeadlessShell() {
  const roots = [new URL('../chrome-headless-shell/', import.meta.url).pathname, `${process.env.HOME}/.cache/puppeteer/chrome-headless-shell/`];
  for (const root of roots) {
    try {
      for (const ver of readdirSync(root)) {
        const p = `${root}${ver}/chrome-headless-shell-linux64/chrome-headless-shell`;
        if (existsSync(p)) return p;
      }
    } catch { /* ignore */ }
  }
  return null;
}
const executablePath = process.env.CHROME_PATH || findHeadlessShell() || '/usr/bin/chromium';
mkdirSync(new URL('../screenshots/', import.meta.url), { recursive: true });

const browser = await puppeteer.launch({
  protocolTimeout: 300000,
  executablePath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
});
const page = await browser.newPage();
await page.emulate({
  viewport: { width: 720, height: 360, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36',
});
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 90000 });
await page.evaluate(() => window.__NEON__.simulate(3.2));
for (const { name, timeH, rain, yaw, pitch, dist } of specs) {
await page.evaluate((h, r, y, p, d, nm) => {
  window.__NEON__.setTime(h);
  window.__NEON__.setRain(r);
  if (nm.includes('character')) { window.__NEON__.teleport(nm.includes('walking') ? -1 : 3.5, nm.includes('walking') ? -26 : -22); if (nm.includes('debug')) window.__NEON__.highlightPlayer(); window.__NEON__.setView(Math.PI + 0.5, 0.12, 3.6); }
  else if (nm.includes('car')) { window.__NEON__.teleport(9, -19); window.__NEON__.setView(Math.PI - 0.6, 0.16, 8.5); }
  else if (y !== null) window.__NEON__.setView(y, p, d);
}, parseFloat(timeH), rain === '1',
  yaw !== undefined ? parseFloat(yaw) : null,
  pitch !== undefined ? parseFloat(pitch) : 0.36,
  dist !== undefined ? parseFloat(dist) : 7, name);
await page.evaluate((nm) => {
  if (nm.includes('walking')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
  window.__NEON__.simulate(1.2);
  if (nm.includes('walking')) window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
}, name);
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // 等真实渲染帧呈现，避免截到旧帧
const info = await page.evaluate(() => window.__NEON__.info());
const state = await page.evaluate(() => window.__NEON__.state());
const out = new URL(`../screenshots/${name}.png`, import.meta.url).pathname;
await page.screenshot({ path: out });
console.log('shot', out, JSON.stringify(info), JSON.stringify(state));
}
if (errors.length) { console.error('console errors:', errors.join(' | ')); process.exitCode = 1; }
await browser.close();
