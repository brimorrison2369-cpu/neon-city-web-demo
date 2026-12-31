// 前轮消失/招牌穿模/车模型修复验证（无头 SwiftShader，非真机）
// 用法：先 npm run preview，再 node scripts/fix-shots-v2.mjs
import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';

const OUTDIR = process.env.OUTDIR || 'screenshots';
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
mkdirSync(new URL(`../${OUTDIR}/`, import.meta.url), { recursive: true });
const browser = await puppeteer.launch({
  protocolTimeout: 300000, executablePath, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
});
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.emulate({
  viewport: { width: 720, height: 405, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36',
});
await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 90000 });
const ev = (fn) => page.evaluate(fn);
const key = (k, down) => page.evaluate((kk, d) => window.dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { key: kk })), k, down);
const wanted = process.argv.slice(2);
async function shot(name) {
  if (wanted.length && !wanted.includes(name)) return;
  await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const info = await ev(() => window.__NEON__.info());
  const audit = /steer|drive/.test(name) ? await ev(() => { const a = window.__NEON__.audit(); return { carBox: a.carBox, wheels: a.wheels, frontSteer: a.frontSteer }; }) : null;
  const out = new URL(`../${OUTDIR}/${name}.png`, import.meta.url).pathname;
  await page.screenshot({ path: out });
  console.log('shot', name, JSON.stringify(info), JSON.stringify(audit));
  if (wanted.length === 1 && name === wanted[0]) { await browser.close(); process.exit(errors.length ? 1 : 0); }
}
// 玩家车 (5.6,-30) heading=π 车头朝 +Z；前轴 z≈-28.5
await ev(() => { window.__NEON__.setTime(10.5); window.__NEON__.setRain(false); window.__NEON__.simulate(0.3); });
// 左侧前轮近景（车左 = 世界 +X 侧）
await ev(() => { window.__NEON__.teleport(7.8, -27.2); window.__NEON__.setView(1.05, 0.14, 6.4); window.__NEON__.simulate(0.5); window.__NEON__.setView(1.05, 0.14, 6.4); window.__NEON__.simulate(0.3); });
await shot('fix-front-wheel-v2');
// 右侧前轮近景（车右 = 世界 -X 侧）
await ev(() => { window.__NEON__.teleport(3.6, -27.4); window.__NEON__.setView(-1.15, 0.14, 4.6); window.__NEON__.simulate(0.5); window.__NEON__.setView(-1.15, 0.14, 4.6); window.__NEON__.simulate(0.3); });
await shot('fix-front-wheel-v2-right');
// 车模型白天车头 3/4
await ev(() => { window.__NEON__.teleport(4.1, -27.6); window.__NEON__.setView(-0.75, 0.16, 5.6); window.__NEON__.simulate(0.5); window.__NEON__.setView(-0.75, 0.16, 5.6); window.__NEON__.simulate(0.3); });
await shot('fix-car-model');
// 黄昏
await ev(() => { window.__NEON__.setTime(17.6); window.__NEON__.simulate(0.4); window.__NEON__.setView(-0.75, 0.16, 5.6); window.__NEON__.simulate(0.3); });
await shot('fix-car-model-dusk');
// 招牌近景：样板街东侧招牌 (11.1,4.75,-9) + 路口斜招牌
await ev(() => { window.__NEON__.setTime(17.6); window.__NEON__.teleport(2, -30); window.__NEON__.setView(-1.2, 0.18, 7); window.__NEON__.simulate(0.5); window.__NEON__.setView(-1.2, 0.18, 7); window.__NEON__.simulate(0.3); });
await shot('fix-sign');
// 全打右方向（静止）
await ev(() => { window.__NEON__.setTime(10.5); window.__NEON__.teleport(7.2, -30); window.__NEON__.toggleCar(); });
await key('d', true);
await ev(() => window.__NEON__.simulate(1.2));
await ev(() => { window.__NEON__.setView(-0.75, 0.16, 5.6); window.__NEON__.simulate(0.4); });
await shot('fix-front-wheel-v2-steer');
await key('d', false);
// 行驶滚动后前轮仍在（复现消失场景：油门开一段再刹停）
await key('w', true);
await ev(() => window.__NEON__.simulate(2.4));
await key('w', false);
await key('s', true);
await ev(() => window.__NEON__.simulate(1.6));
await key('s', false);
await ev(() => { window.__NEON__.setView(-1.25, 0.14, 5.2); window.__NEON__.simulate(0.4); });
await shot('fix-front-wheel-v2-drive');
const st = await ev(() => window.__NEON__.state());
console.log('drive-state', JSON.stringify(st));
if (errors.length) { console.error('console errors:', errors.join(' | ')); process.exitCode = 1; }
await browser.close();
