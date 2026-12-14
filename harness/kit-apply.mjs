import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1000);
const k0 = await p.evaluate(() => window.__STRIKER__.stats().kit);
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(500);
await p.evaluate(() => {
  const sec = [...document.querySelectorAll('.im-section')].find(s => s.textContent.includes('COLOUR'));
  const sw = sec?.querySelectorAll('.im-swatch-btn');
  sw?.[8]?.click();   // dark red
});
await p.waitForTimeout(500);
const k1 = await p.evaluate(() => window.__STRIKER__.stats().kit);
await p.evaluate(() => {
  const btn = [...document.querySelectorAll('.im-cta.ghost')].find(b => b.textContent.includes('RESET'));
  btn?.click();
});
await p.waitForTimeout(500);
const k2 = await p.evaluate(() => window.__STRIKER__.stats().kit);
console.log(JSON.stringify({ k0, k1, k2 }, null, 1));
await b.close();
