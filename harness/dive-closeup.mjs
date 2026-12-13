import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 640 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(400);
// zoom the keeper camera right in, then dive
await p.mouse.move(450, 320);
for (let i = 0; i < 4; i++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(70); }
const st = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.clearControls(); S.setCameraPreset('chase');
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.10);
  S.setControls({ tackle: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.30);
  S.setPaused(true);
  const s = S.stats().players[1];
  return { diveT: +s.diveT.toFixed(2), z: +s.z.toFixed(2), jumpT: +s.jumpT.toFixed(2) };
});
await p.waitForTimeout(150);
await p.screenshot({ path: 'shots/final/dive-closeup.png' });
console.log(JSON.stringify(st));
await b.close();
