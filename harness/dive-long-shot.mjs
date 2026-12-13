import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1000, height: 660 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => { const S = window.__STRIKER__; S.setPhase('play'); S.setCameraPreset('chase'); });
await p.waitForTimeout(500);
// zoom out so the whole goal mouth is visible
await p.mouse.move(500, 330);
for (let i = 0; i < 4; i++) { await p.mouse.wheel(0, 120); await p.waitForTimeout(60); }
const st = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.clearControls();
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.10);
  S.setControls({ tackle: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.22);
  S.setPaused(true);
  const s = S.stats().players[1];
  return { z: +s.z.toFixed(2), diveT: +s.diveT.toFixed(2), goalHalf: 6.0 };
});
await p.waitForTimeout(150);
await p.screenshot({ path: 'shots/dive/long-dive.png' });
console.log(JSON.stringify(st));
await b.close();
