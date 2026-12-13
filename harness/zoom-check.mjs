import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(500);
const dist = () => p.evaluate(() => {
  const s = window.__STRIKER__.stats();
  const c = s.camera, pl = s.players[1];
  return c && pl ? +Math.hypot(c.x - pl.x, c.y - (pl.y ?? 0), c.z - pl.z).toFixed(2) : null;
});
const d0 = await dist();
// real wheel events through the page
await p.mouse.move(640, 400);
for (let i = 0; i < 5; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(90); }
const dIn = await dist();
for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 120); await p.waitForTimeout(90); }
const dOut = await dist();
console.log(JSON.stringify({ defaultDist: d0, afterZoomIn: dIn, afterZoomOut: dOut }));
await b.close();
