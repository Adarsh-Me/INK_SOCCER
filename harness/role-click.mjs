import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0,120)));
await p.goto('http://127.0.0.1:5173/?seed=21', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.waitForTimeout(800);
const rects = await p.evaluate(() => {
  // recompute from the public hit test: probe a grid to find both chips
  const S = window.__STRIKER__;
  return null;
});
// click STRIKER chip (left chip) and read the resulting role
await p.mouse.click(478, 438);
await p.waitForTimeout(1500);
const afterStriker = await p.evaluate(() => ({ phase: window.__STRIKER__.stats().phase, role: window.__STRIKER__.stats().human?.role ?? window.__STRIKER__.humanRole?.() ?? null }));
console.log('after striker click:', JSON.stringify(afterStriker));
// back to menu, click GOALKEEPER chip (right chip)
await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
await p.waitForTimeout(900);
await p.mouse.click(742, 438);
await p.waitForTimeout(1500);
const afterKeeper = await p.evaluate(() => ({ phase: window.__STRIKER__.stats().phase }));
console.log('after keeper click:', JSON.stringify(afterKeeper), 'errs', JSON.stringify(errs.slice(0,3)));
await b.close();
