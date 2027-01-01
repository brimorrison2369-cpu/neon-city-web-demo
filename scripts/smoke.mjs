// 无头浏览器冒烟测试：打开构建产物，检查首帧、控制台报错、触屏控件、移动/上车/昼夜/雨天。
// 用法：先 `npm run build && npm run preview -- --port 4173`，再 `npm run smoke`
// 环境变量：SMOKE_URL（默认 http://localhost:4173/）、CHROME_PATH（默认自动探测）
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync } from 'node:fs';

const PAGE_URL = process.env.SMOKE_URL || 'http://localhost:4173/';
import { readdirSync } from 'node:fs';
function findHeadlessShell() {
  // `npx @puppeteer/browsers install chrome-headless-shell@stable` 的落点
  const roots = [new URL('../chrome-headless-shell/', import.meta.url).pathname, `${process.env.HOME}/.cache/puppeteer/chrome-headless-shell/`];
  for (const root of roots) {
    try {
      for (const ver of readdirSync(root)) {
        const p = `${root}${ver}/chrome-headless-shell-linux64/chrome-headless-shell`;
        if (existsSync(p)) return p;
      }
    } catch { /* not installed there */ }
  }
  return null;
}
const candidates = [process.env.CHROME_PATH, findHeadlessShell(), '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));
if (!executablePath) { console.error('SMOKE FAIL: no Chrome/Chromium found, set CHROME_PATH'); process.exit(2); }

mkdirSync(new URL('../screenshots/', import.meta.url), { recursive: true });
const shot = (name) => new URL(`../screenshots/${name}`, import.meta.url).pathname;

const browser = await puppeteer.launch({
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

const fail = (msg) => { console.error('SMOKE FAIL:', msg); process.exitCode = 1; };

await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 90000 });
await new Promise((r) => setTimeout(r, 3400)); // 等几帧稳定 + 欢迎提示淡出

const state0 = await page.evaluate(() => window.__NEON__.state());
const info = await page.evaluate(() => window.__NEON__.info());
console.log('state0', JSON.stringify(state0));
console.log('renderer.info', JSON.stringify(info));

// 触屏控件存在且可见
for (const id of ['joystick', 'btn-action', 'btn-jump', 'btn-run', 'btn-time', 'btn-rain', 'minimap']) {
  const visible = await page.evaluate((i) => {
    const el = document.getElementById(i);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
  }, id);
  if (!visible) fail(`touch control #${id} not visible`);
}
await page.screenshot({ path: shot('neon-city-01-dusk.png') });

// 触屏摇杆移动：向上推摇杆，人物位置应变化
await page.evaluate(() => {
  const joy = document.getElementById('joystick');
  const r = joy.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  joy.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, clientX: cx, clientY: cy - 40, bubbles: true }));
  joy.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: cx, clientY: cy - 46, bubbles: true }));
});
await page.evaluate(() => window.__NEON__.simulate(2));
await page.evaluate(() => {
  document.getElementById('joystick').dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true }));
});
const state1 = await page.evaluate(() => window.__NEON__.state());
const moved = Math.hypot(state1.player.x - state0.player.x, state1.player.z - state0.player.z);
console.log('moved meters', moved.toFixed(2));
if (moved < 1) fail('player did not move with touch joystick');
// 键盘 WASD（合成事件验证处理逻辑）
await page.evaluate(() => window.__NEON__.teleport(0, -26)); // 开阔路面，避免摇杆测试后贴墙导致 WASD 假失败
const kb0 = await page.evaluate(() => window.__NEON__.state());
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
  window.__NEON__.simulate(1.5);
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
});
const kb1 = await page.evaluate(() => window.__NEON__.state());
const kbMoved = Math.hypot(kb1.player.x - kb0.player.x, kb1.player.z - kb0.player.z);
console.log('keyboard W moved meters', kbMoved.toFixed(2), 'keys', JSON.stringify(kb1.keys));
if (kbMoved < 0.5) fail('player did not move with WASD');

// 走回车边上车（直接调用与按钮相同的入口，再验证驾驶 UI）
await page.evaluate(() => { window.__NEON__.toggleCar(); });
await new Promise((r) => setTimeout(r, 400));
let st = await page.evaluate(() => window.__NEON__.state());
if (st.mode !== 'drive') {
  // 移动测试后离车太远：传送回出生车边再上车
  await page.evaluate(() => { window.__NEON__.teleport(7.6, -30); window.__NEON__.toggleCar(); }); // 当前玩家车在 (5.6,-30)
  await new Promise((r) => setTimeout(r, 400));
  st = await page.evaluate(() => window.__NEON__.state());
}
console.log('after toggleCar', JSON.stringify(st));
if (st.mode !== 'drive') fail('could not enter car');
const pedalsVisible = await page.evaluate(() => {
  const g = document.getElementById('btn-gas').getBoundingClientRect();
  return g.width > 0;
});
if (!pedalsVisible) fail('gas pedal not visible while driving');

// 油门驾驶
await page.evaluate(() => document.getElementById('btn-gas').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true })));
await page.evaluate(() => window.__NEON__.simulate(3));
await page.evaluate(() => document.getElementById('btn-gas').dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, bubbles: true })));
st = await page.evaluate(() => window.__NEON__.state());
console.log('driving state', JSON.stringify(st));
if (Math.abs(st.carSpeed) < 2) fail('car did not accelerate');
await page.screenshot({ path: shot('neon-city-02-driving.png') });

// 昼夜切到夜晚 + 雨天
await page.evaluate(() => { window.__NEON__.cycleTime(); window.__NEON__.toggleRain(); });
await new Promise((r) => setTimeout(r, 1800));
st = await page.evaluate(() => window.__NEON__.state());
console.log('night+rain state', JSON.stringify(st));
if (!st.raining) fail('rain did not turn on');
await page.screenshot({ path: shot('neon-city-03-night-rain.png') });

// canvas 非空白：截图文件大小 + 页面像素采样（读 WebGL 画布需 preserveDrawingBuffer，改用截图字节数判断）
import { statSync } from 'node:fs';
for (const f of ['neon-city-01-dusk.png', 'neon-city-02-driving.png', 'neon-city-03-night-rain.png']) {
  const size = statSync(shot(f)).size;
  console.log('screenshot', f, size, 'bytes');
  if (size < 30000) fail(`screenshot ${f} suspiciously small (${size}B), canvas may be blank`);
}

const realErrors = errors.filter((e) => !/favicon/i.test(e));
if (realErrors.length) fail(`console/page errors: ${realErrors.join(' | ')}`);

await browser.close();
console.log(process.exitCode ? 'SMOKE FAILED' : 'SMOKE OK');
