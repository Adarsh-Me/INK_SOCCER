import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded' });
await p.evaluate(() => localStorage.setItem('ink.progress.v1', JSON.stringify({
  seasonMatch: 4, results: ['W','W','L','D'], wins: 2, equipped: 'frost',
  history: [
    { r:'W', a:3, b:1, d:'2026-12-10' }, { r:'W', a:2, b:0, d:'2026-12-11' },
    { r:'L', a:1, b:2, d:'2026-12-12' }, { r:'D', a:2, b:2, d:'2026-12-13' },
    { r:'W', a:4, b:2, d:'2026-12-14' },
  ],
})));
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
await p.evaluate(() => window.__STRIKER__.menu.open('stats'));
await p.waitForTimeout(600);
const fit = await p.evaluate(() => {
  const c = document.querySelector('.im-screen.active .im-card');
  return { scroll: c.scrollHeight, client: c.clientHeight, over: c.scrollHeight - c.clientHeight };
});
await p.screenshot({ path: 'shots/menu/stats-populated.png' });
console.log(JSON.stringify(fit));
await b.close();
