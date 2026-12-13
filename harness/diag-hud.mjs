import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1200, height: 700 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 400)));
p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE:', m.text().slice(0, 300)); });
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
try {
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 20000 });
  console.log('READY ok');
} catch (e) {
  console.log('ready TIMEOUT');
  const info = await p.evaluate(() => ({ has: !!window.__STRIKER__, ready: window.__STRIKER__?.ready, boot: document.getElementById('boot')?.className }));
  console.log('state', JSON.stringify(info));
}
await b.close();
