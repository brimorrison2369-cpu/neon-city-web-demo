// 扩地图验证（无头 SwiftShader，非真机）：出生点性能 / 全景俯瞰 / 新区街景 / 小地图
// 用法：先 npm run build && npm run preview，再 node scripts/fix-map-expand.mjs
import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';
const PAGE_URL = process.env.SMOKE_URL || 'http://localhost:4173/';
function findShell() {
  for (const root of [new URL('../chrome-headless-shell/', import.meta.url).pathname, `${process.env.HOME}/.cache/puppeteer/chrome-headless-shell/`]) {
    try { for (const ver of readdirSync(root)) { const p = `${root}${ver}/chrome-headless-shell-linux64/chrome-headless-shell`; if (existsSync(p)) return p; } } catch { /* ignore */ }
  }
  return '/usr/bin/chromium';
}
mkdirSync(new URL('../screenshots/', import.meta.url), { recursive: true });
const browser = await puppeteer.launch({ protocolTimeout: 300000, executablePath: findShell(), headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'] });
const page = await browser.newPage();
const errors = [], bad = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
await page.emulate({ viewport: { width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36' });
await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 90000 });
const ev = (fn) => page.evaluate(fn);
const results = {};
async function shot(name) {
  await ev(() => document.getElementById('toast')?.classList.add('hidden'));
  await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  results[name] = await ev(() => window.__NEON__.info());
  await page.screenshot({ path: new URL(`../screenshots/${name}.png`, import.meta.url).pathname });
  console.log('shot', name, JSON.stringify(results[name]));
}
// 出生点（样板街）白天
await ev(() => { window.__NEON__.setTime(10.5); window.__NEON__.setRain(false); window.__NEON__.teleport(9, -26); window.__NEON__.setView(0.35, 0.3, 9); window.__NEON__.simulate(0.8); window.__NEON__.setView(0.35, 0.3, 9); window.__NEON__.simulate(0.3); });
await shot('fix-map-spawn');
// 全景俯瞰：高空看新旧城区范围
await ev(() => { window.__NEON__.teleport(0, 0); window.__NEON__.setView(0.7, 0.92, 350); window.__NEON__.simulate(0.8); window.__NEON__.setView(0.7, 0.92, 350); window.__NEON__.simulate(0.3); });
await shot('fix-map-expand');
// 新区街景（东北新区路口 240,240 附近人行道）
await ev(() => { window.__NEON__.teleport(243.6, 196); window.__NEON__.setView(0.15, 0.22, 12); window.__NEON__.simulate(0.8); window.__NEON__.setView(2.6, 0.24, 11); window.__NEON__.simulate(0.3); });
await shot('fix-map-newarea');
// 边界：传送到世界边缘外应被钳制在 ±316 内（simulate 后读 player）
results.boundary = await ev(() => {
  window.__NEON__.teleport(400, -400);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
  window.__NEON__.simulate(1);
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
  return window.__NEON__.state().player;
});
// 交通/NPC 分布数值
results.distribution = await ev(() => {
  const ai = window.__NEON__.aiDebug();
  return {
    npcs: ai.npcs.length,
    npcOuter: ai.npcs.filter((n) => Math.max(Math.abs(n.x), Math.abs(n.z)) > 180).length,
    traffic: ai.traffic.length,
    trafficOuter: ai.traffic.filter((t) => Math.max(Math.abs(t.x), Math.abs(t.z)) > 180).length,
  };
});
console.log(JSON.stringify({ results, errors, bad }, null, 1));
await browser.close();
if (errors.length || bad.length) process.exit(1);
