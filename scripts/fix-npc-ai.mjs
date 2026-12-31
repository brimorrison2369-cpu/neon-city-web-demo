// 树冠/人物/NPC 行为树验证（无头 SwiftShader，非真机）
// 用法：先 npm run preview，再 node scripts/fix-npc-ai.mjs
import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';

const PAGE_URL = process.env.SMOKE_URL || 'http://localhost:4173/';
function findShell() {
  for (const root of [new URL('../chrome-headless-shell/', import.meta.url).pathname, `${process.env.HOME}/.cache/puppeteer/chrome-headless-shell/`]) {
    try {
      for (const ver of readdirSync(root)) {
        const p = `${root}${ver}/chrome-headless-shell-linux64/chrome-headless-shell`;
        if (existsSync(p)) return p;
      }
    } catch { /* ignore */ }
  }
  return '/usr/bin/chromium';
}
mkdirSync(new URL('../screenshots/', import.meta.url), { recursive: true });
const browser = await puppeteer.launch({
  protocolTimeout: 300000, executablePath: findShell(), headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
});
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.emulate({
  viewport: { width: 560, height: 315, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36',
});
await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 90000 });
const ev = (fn) => page.evaluate(fn);
const wanted = process.argv.slice(2);
async function shot(name) {
  if (wanted.length && !wanted.includes(name)) return;
  await ev(() => document.getElementById('toast')?.classList.add('hidden'));
  await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const info = await ev(() => window.__NEON__.info());
  await page.screenshot({ path: new URL(`../screenshots/${name}.png`, import.meta.url).pathname });
  console.log('shot', name, JSON.stringify(info));
}
const results = {};

// ---- 树冠白天/黄昏（样板街行道树 + 远景树） ----
await ev(() => { window.__NEON__.setTime(10.5); window.__NEON__.setRain(false); window.__NEON__.teleport(0, -34); window.__NEON__.setView(0.5, 0.22, 13); window.__NEON__.simulate(0.6); window.__NEON__.setView(0.5, 0.22, 13); window.__NEON__.simulate(0.3); });
await shot('fix-trees');
await ev(() => { window.__NEON__.setTime(17.6); window.__NEON__.simulate(0.5); window.__NEON__.setView(0.5, 0.22, 13); window.__NEON__.simulate(0.3); });
await shot('fix-trees-dusk');

// ---- 人物近景（玩家正面 + NPC） ----
await ev(() => {
  window.__NEON__.setTime(10.5);
  window.__NEON__.stageReact();
  window.__NEON__.simulate(0.4);
  window.__NEON__.setView(0, 0.12, 4.6);
  window.__NEON__.simulate(0.3);
  window.__NEON__.setView(0, 0.12, 4.6);
  window.__NEON__.simulate(0.2);
});
await shot('fix-character-v2');
results.react = await ev(() => window.__NEON__.aiDebug());
console.log('react', JSON.stringify({ npc1: results.react.npcs[1], bubbles: results.react.bubbles }));

// ---- 躲车摆场 ----
await ev(() => { window.__NEON__.setTime(10.5); window.__NEON__.stageFlee(); });
let fleeSeen = null;
for (let i = 0; i < 10; i++) {
  await ev(() => window.__NEON__.simulate(0.25));
  const d = await ev(() => window.__NEON__.aiDebug());
  if (d.npcs[0].state === 'flee') { fleeSeen = { afterSec: (i + 1) * 0.25, npc0: d.npcs[0], bubbles: d.bubbles }; break; }
}
results.flee = fleeSeen;
console.log('flee', JSON.stringify(fleeSeen));
await ev(() => { window.__NEON__.setView(-0.9, 0.2, 8); window.__NEON__.simulate(0.2); });
await shot('fix-npc-ai');

// ---- 红灯停车 + 跟车：页内模拟 30 秒采样（避免往返开销） ----
const sampled = await ev(() => {
  const red = [], follow = [], states = {};
  for (let i = 0; i < 30; i++) {
    window.__NEON__.simulate(1);
    const d = window.__NEON__.aiDebug();
    for (const t of d.traffic) {
      states[t.state] = (states[t.state] || 0) + 1;
      if (t.state === 'red-light' && t.speed < 0.6) red.push(t);
      if (t.state === 'follow') follow.push(t);
    }
  }
  return { red: red.slice(0, 4), redCount: red.length, followCount: follow.length, states };
});
results.redLightStops = sampled.red;
results.redLightStopCount = sampled.redCount;
results.followCount = sampled.followCount;
results.trafficStates = sampled.states;
results.finalAi = await ev(() => window.__NEON__.aiDebug());
// 跟车摆场验证
results.followStage = await ev(() => {
  window.__NEON__.stageFollow();
  const seen = [];
  for (let i = 0; i < 8; i++) {
    window.__NEON__.simulate(0.5);
    const d = window.__NEON__.aiDebug();
    seen.push({ lead: d.traffic[0], follower: d.traffic[1] });
  }
  return seen;
});
results.info = await ev(() => window.__NEON__.info());

console.log(JSON.stringify(results, null, 1));
if (errors.length) { console.error('console errors:', errors.join(' | ')); process.exitCode = 1; }
if (!results.flee) { console.error('FAIL: NPC 未躲车'); process.exitCode = 1; }
if (!results.react.bubbles.length && results.react.npcs[1].state !== 'react') { console.error('FAIL: NPC 未反应/气泡'); process.exitCode = 1; }
if (!results.redLightStopCount) { console.error('FAIL: 交通车未红灯停车'); process.exitCode = 1; }
await browser.close();
