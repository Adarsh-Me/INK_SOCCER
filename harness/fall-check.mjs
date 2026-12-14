import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0,140)));
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(450, 300);
await p.waitForTimeout(500);
await p.evaluate(() => { window.__STRIKER__.setPhase('play'); });
// real-time sample of every rig's pelvis height for ~75 s
const samples = [];
const t0 = Date.now();
while (Date.now() - t0 < 75000) {
  const s = await p.evaluate(() => ({
    ys: window.__STRIKER__.pelvisY(),
    phase: window.__STRIKER__.stats().phase,
    paused: window.__STRIKER__.stats().paused,
  }));
  samples.push(s);
  await p.waitForTimeout(250);
}
const low = samples.filter(s => s.ys && s.ys.filter(y => y !== null && y < 0.5).length >= 3);
const all = samples.filter(s => s.ys && s.ys.every(y => y === null || y < 0.5));
const stats = {
  samples: samples.length,
  framesWith3PlusLow: low.length,
  framesWithAllLow: all.length,
  firstLow: low[0] || null,
  minY: Math.min(...samples.flatMap(s => s.ys.filter(y => y !== null))),
  errs: errs.slice(0,3),
};
console.log(JSON.stringify(stats));
await b.close();
