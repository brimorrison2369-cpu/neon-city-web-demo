// 技术审计：Network 日志 + 控制台 + 场景统计 + 样板街区五张截图（单会话）
import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';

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
const shot = (n) => new URL(`../screenshots/${n}.png`, import.meta.url).pathname;

const browser = await puppeteer.launch({
  protocolTimeout: 300000,
  executablePath, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-vsync'],
});
const page = await browser.newPage();
await page.emulate({
  viewport: { width: 720, height: 360, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36',
});
const network = [];
const consoleLogs = [];
page.on('response', async (res) => {
  const url = res.url();
  if (!/\.(glb|webp|js|css)(\?|$)/.test(url)) return;
  let size = -1;
  try { size = (await res.buffer()).length; } catch { /* ignore */ }
  network.push({ url: url.replace(PAGE_URL, '/'), status: res.status(), bytes: size });
});
page.on('console', (m) => consoleLogs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => consoleLogs.push(`[pageerror] ${String(e)}`));

await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 120000 });

async function snap(name, setup) {
  await page.evaluate(() => window.__NEON__.simulate(3.2));
  await page.evaluate(setup);
  await page.evaluate(() => window.__NEON__.simulate(1.2));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: shot(name) });
  const info = await page.evaluate(() => window.__NEON__.info());
  const state = await page.evaluate(() => window.__NEON__.state());
  console.log('shot', name, JSON.stringify(info), 'fpsEma', state.fps.toFixed(1));
}

if (process.env.AUDIT_SHOTS !== '0') {
await snap('sample-day', () => { window.__NEON__.setTime(10.5); window.__NEON__.setRain(false); });
await snap('sample-character', () => {
  window.__NEON__.setTime(10.5); window.__NEON__.setRain(false);
  window.__NEON__.teleport(3.5, -22); window.__NEON__.setView(Math.PI + 0.5, 0.12, 3.6);
});
await snap('sample-car', () => {
  window.__NEON__.setTime(16.8); window.__NEON__.setRain(false);
  window.__NEON__.setView(Math.PI - 1.05, 0.16, 7.2);
});
await snap('sample-night', () => {
  window.__NEON__.setTime(21.8); window.__NEON__.setRain(false);
  window.__NEON__.setView(Math.PI + 0.35, 0.32, 8);
});
await snap('sample-rain', () => {
  window.__NEON__.setTime(15.5); window.__NEON__.setRain(true);
  window.__NEON__.setView(Math.PI + 0.35, 0.32, 8);
  window.__NEON__.simulate(4); // 让路面湿透
});

}
const audit = await page.evaluate(() => window.__NEON__.audit());
const report = { network, consoleLogs, audit };
writeFileSync(new URL('../screenshots/audit-network.json', import.meta.url), JSON.stringify(report, null, 2));
console.log('NETWORK');
for (const n of network) console.log(n.status, n.bytes, n.url);
console.log('CONSOLE');
for (const c of consoleLogs) console.log(c);
console.log('AUDIT', JSON.stringify(audit, null, 2));
await browser.close();
