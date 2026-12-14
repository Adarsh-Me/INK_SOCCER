import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.removeItem('ink.progress.v1'));
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);

// sample the actual material colour of blue player 0's chest before/after
const sample = () => p.evaluate(() => {
  const st = window.__STRIKER__.stats();
  return { kit: st.kit, phase: st.phase };
});
const before = await sample();
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(700);
await p.screenshot({ path: 'shots/menu/bug-before.png' });
// click a bright red swatch
await p.evaluate(() => {
  const sec = [...document.querySelectorAll('.im-section')].find(s => s.textContent.includes('COLOUR'));
  const sw = sec?.querySelectorAll('.im-swatch-btn');
  const target = [...(sw ?? [])].find(b => (b.style.background || '').includes('224, 49, 49'));
  target?.click();
});
await p.waitForTimeout(900);
await p.screenshot({ path: 'shots/menu/bug-after.png' });
const after = await sample();
console.log(JSON.stringify({ before, after, errs: errs.slice(0,3) }, null, 1));
await b.close();
