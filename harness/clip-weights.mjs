import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1100, height: 700 } });
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(550, 350);
await p.waitForTimeout(300);
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
const rows = [];
const t0 = Date.now();
while (Date.now() - t0 < 8000) {
  const r = await p.evaluate(() => {
    const S = window.__STRIKER__;
    return { t: +S.stats().time.toFixed(1), y0: S.pelvisY()[0], w: S.rigWeights(0) };
  });
  rows.push(r);
  await p.waitForTimeout(120);
}
// print frames where pelvis is low, plus a normal frame for contrast
const low = rows.filter(r => r.y0 !== null && r.y0 < 0.5).slice(0, 5);
const norm = rows.filter(r => r.y0 !== null && r.y0 > 0.7).slice(0, 2);
console.log(JSON.stringify({ low, norm }, null, 1));
await b.close();
