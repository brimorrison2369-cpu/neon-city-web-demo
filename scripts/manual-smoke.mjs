import puppeteer from 'puppeteer-core';
import { existsSync, readdirSync } from 'node:fs';
function findShell(){for(const root of [new URL('../chrome-headless-shell/',import.meta.url).pathname]){try{for(const v of readdirSync(root)){const p=`${root}${v}/chrome-headless-shell-linux64/chrome-headless-shell`;if(existsSync(p))return p;}}catch{}}return '/usr/bin/chromium';}
const browser=await puppeteer.launch({protocolTimeout:300000,executablePath:findShell(),headless:'new',args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const page=await browser.newPage();
await page.emulate({viewport:{width:720,height:360,isMobile:true,hasTouch:true,deviceScaleFactor:1}});
const errors=[],bad=[];
page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
page.on('pageerror',e=>errors.push(String(e)));
page.on('response',r=>{if(r.status()>=400)bad.push(r.status()+' '+r.url());});
await page.goto('http://localhost:4173/',{waitUntil:'domcontentloaded',timeout:60000});
await page.waitForFunction(()=>window.__NEON__&&window.__NEON__.ready(),{timeout:120000});
const out=await page.evaluate(()=>{
  window.__NEON__.simulate(2);
  const before=window.__NEON__.state();
  window.dispatchEvent(new KeyboardEvent('keydown',{key:'w'}));
  window.__NEON__.simulate(1.5);
  window.dispatchEvent(new KeyboardEvent('keyup',{key:'w'}));
  const walked=window.__NEON__.state();
  window.__NEON__.teleport(7.5,-28);
  window.__NEON__.toggleCar();
  window.__NEON__.simulate(0.5);
  const inCar=window.__NEON__.state();
  return {before:{mode:before.mode,player:before.player},walked:{mode:walked.mode,player:walked.player},inCar:{mode:inCar.mode},info:window.__NEON__.info(),audit:window.__NEON__.audit()};
});
console.log(JSON.stringify({out,errors,bad},null,1));
await browser.close();
