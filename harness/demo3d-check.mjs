import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1100, height: 700 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR: ' + String(e).slice(0, 200)));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 200)); });
p.on('requestfailed', r => errs.push('REQFAIL: ' + r.url().slice(0, 90)));
await p.goto('http://127.0.0.1:5173/demo-3d/index.html', { waitUntil: 'networkidle', timeout: 45000 });
await p.waitForTimeout(3500);
const st = await p.evaluate(() => ({
  three: typeof window.THREE,
  canvas: !!document.querySelector('canvas'),
  w: document.querySelector('canvas')?.width,
  h: document.querySelector('canvas')?.height,
  banner: document.getElementById('banner')?.textContent?.trim().slice(0, 40),
}));
await p.screenshot({ path: 'shots/demo3d.png' });
console.log(JSON.stringify({ st, errs: errs.slice(0, 5) }));
await b.close();
