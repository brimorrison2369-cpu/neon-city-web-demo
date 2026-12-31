import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync } from 'node:fs';
function findShell() {
  for (const root of [new URL('../chrome-headless-shell/', import.meta.url).pathname]) {
    try { for (const v of readdirSync(root)) { const p = `${root}${v}/chrome-headless-shell-linux64/chrome-headless-shell`; if (existsSync(p)) return p; } } catch {}
  }
  return '/usr/bin/chromium';
}
const browser = await puppeteer.launch({ protocolTimeout: 300000, executablePath: findShell(), headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.emulate({ viewport: { width: 720, height: 360, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } });
await page.goto(process.env.SMOKE_URL || 'http://localhost:4173/', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__NEON__ && window.__NEON__.ready(), { timeout: 120000 });
await page.evaluate(() => window.__NEON__.simulate(3.2));
const views = [
  ['spawn', null],
  ['character', () => { window.__NEON__.teleport(3.5, -22); window.__NEON__.setView(Math.PI + 0.5, 0.12, 3.6); }],
  ['car', () => { window.__NEON__.teleport(9, -19); window.__NEON__.setView(Math.PI - 0.6, 0.16, 8.5); }],
  ['aerial', () => { window.__NEON__.teleport(0, -30); window.__NEON__.setView(Math.PI + 0.4, 0.95, 26); }],
];
for (const [name, setup] of views) {
  if (setup) await page.evaluate(setup);
  await page.evaluate(() => window.__NEON__.simulate(1.2));
  const before = await page.evaluate(() => window.__NEON__.state().frameCount);
  await page.waitForFunction((b) => window.__NEON__.state().frameCount >= b + 3, { timeout: 240000 }, before);
  const out = await page.evaluate(() => ({ info: window.__NEON__.info(), bd: window.__NEON__.breakdown(), state: window.__NEON__.state() }));
  console.log(name, JSON.stringify(out.info), 'meshes', out.bd.meshCount, 'bdTris', out.bd.totalTris, 'shadowMeshes', out.bd.shadowMeshes, 'shadowTris', out.bd.shadowTris, 'frame', out.state.frameCount);
  if (name === 'spawn') console.log('byMat', JSON.stringify(out.bd.byMat));
}
await browser.close();
