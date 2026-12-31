// 前轮/穿模/UI 修复验证截图（无头 SwiftShader，非真机）
// 用法：OUTDIR=screenshots node scripts/fix-shots.mjs [场景...]
// 场景：wheel wheel-steer collision ui-mobile ui-drive spawn
import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync, mkdirSync } from 'node:fs';

const OUTDIR = process.env.OUTDIR || 'screenshots';
const wanted = process.argv.slice(2);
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
  protocolTimeout: 300000,
  executablePath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
});
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

async function open(w, h) {
  await page.emulate({
    viewport: { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36',
  });
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 90000 });
  await page.evaluate(() => { window.__NEON__.setTime(10.5); window.__NEON__.setRain(false); window.__NEON__.simulate(2); });
}
async function shot(name) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const info = await page.evaluate(() => window.__NEON__.info());
  const state = await page.evaluate(() => window.__NEON__.state());
  const out = new URL(`../${OUTDIR}/${name}.png`, import.meta.url).pathname;
  await page.screenshot({ path: out });
  console.log('shot', out, JSON.stringify(info), JSON.stringify(state));
}
const key = (k, down) => page.evaluate((kk, d) => window.dispatchEvent(new KeyboardEvent(d ? 'keydown' : 'keyup', { key: kk })), k, down);

// 玩家车停在 (5.6,-30)，heading=π，车头朝 +Z
async function carView() {
  await page.evaluate(() => {
    window.__NEON__.teleport(4.1, -27.6); // 站车头左前方，不站在车身上
    window.__NEON__.setView(-0.75, 0.16, 6.2); // 相机在车头右前方
    window.__NEON__.simulate(1.0);
    window.__NEON__.setView(-0.75, 0.16, 6.2);
    window.__NEON__.simulate(0.4);
  });
}

const run = (n) => !wanted.length || wanted.includes(n);

if (run('wheel') || run('wheel-steer') || run('collision') || run('spawn')) {
  await open(960, 540);
  if (run('spawn')) { // 出生点机位（性能复测）
    await page.evaluate(() => { window.__NEON__.simulate(0.5); });
    await shot('fix-spawn');
  }
  if (run('wheel')) { await carView(); await shot('fix-front-wheel'); }
  if (run('wheel-steer')) {
    await page.evaluate(() => { window.__NEON__.teleport(7.2, -30); window.__NEON__.toggleCar(); });
    await key('d', true); // 全打右方向（静止，只看前轮转角）
    await page.evaluate(() => window.__NEON__.simulate(1.2));
    await page.evaluate(() => { window.__NEON__.setView(-0.75, 0.16, 6.2); window.__NEON__.simulate(0.4); });
    await shot('fix-front-wheel-steer');
    await key('d', false);
    await page.evaluate(() => window.__NEON__.toggleCar());
  }
  if (run('collision')) {
    // 人物贴着样板街道具/停放车站立：路灯 (8.75,-24)、停放车 (6.1,-16)
    await page.evaluate(() => {
      window.__NEON__.teleport(8.05, -24);
      window.__NEON__.setView(-1.35, 0.24, 6.5);
      window.__NEON__.simulate(0.8);
      window.__NEON__.setView(-1.35, 0.24, 6.5);
      window.__NEON__.simulate(0.3);
    });
    await shot('fix-collision');
  }
}
if (run('check')) {
  await open(960, 540);
  const res = await page.evaluate(() => {
    const N = window.__NEON__;
    const out = {};
    const hold = (k, sec) => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k })); N.simulate(sec); window.dispatchEvent(new KeyboardEvent('keyup', { key: k })); };
    // 1) 向东走撞样板街路灯 (8.75,-24)：应停在灯杆西侧
    N.teleport(7.4, -24); N.setView(-Math.PI / 2, 0.3, 7); hold('w', 2);
    out.lamp = N.state().player;
    // 2) 向东走撞停放车侧面 (6.1,-16)：不应进入车身（x<5.3）
    N.teleport(3.6, -16); N.setView(-Math.PI / 2, 0.3, 7); hold('w', 2.5);
    out.parkedCar = N.state().player;
    // 3) 向东走撞样板街建筑立面 (x≈11.25)：应停在墙外
    N.teleport(9.8, -30); N.setView(-Math.PI / 2, 0.3, 7); hold('w', 2);
    out.building = N.state().player;
    // 4) 驾驶向东撞停放车：上玩家车后转向东开（heading 初始朝+Z，a 左转朝东）
    N.teleport(7.2, -30); N.toggleCar();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
    N.simulate(4);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
    out.drive = { ...N.state().player, speed: N.state().carSpeed, mode: N.state().mode };
    N.toggleCar();
    return out;
  });
  console.log('collision-check', JSON.stringify(res));
}
if (run('ui-mobile')) {
  await open(390, 844); // 手机竖屏
  await page.evaluate(() => window.__NEON__.simulate(0.6));
  await shot('fix-ui-mobile');
}
if (run('ui-drive')) {
  await open(844, 390); // 手机横屏驾驶
  await page.evaluate(() => { window.__NEON__.teleport(7.2, -30); window.__NEON__.toggleCar(); window.__NEON__.simulate(0.6); });
  await shot('fix-ui-drive');
}
if (errors.length) { console.error('console errors:', errors.join(' | ')); process.exitCode = 1; }
await browser.close();
