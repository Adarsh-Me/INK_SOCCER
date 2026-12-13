import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots/dive', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1000, height: 660 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(400);
// camera behind the goal so the full mouth (12 m) is in shot
await p.evaluate(() => window.__STRIKER__.setCameraPreset('behindgoal'));
await p.waitForTimeout(300);
const out = [];
for (const t of [0.12, 0.28, 0.45]) {
  const st = await p.evaluate((target) => {
    const S = window.__STRIKER__;
    S.setPaused(false); S.clearControls(); S.setPhase('play');
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
    S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
    S.simulate(0.10);
    S.setControls({ tackle: true }); S.simulate(0.05); S.setControls({});
    S.simulate(target);
    S.setPaused(true);
    const s = S.stats().players[1];
    return { t: target, z: +s.z.toFixed(2), diveT: +s.diveT.toFixed(2) };
  }, t);
  await p.waitForTimeout(120);
  await p.screenshot({ path: `shots/dive/reach_${t}.png` });
  out.push(st);
}
console.log(JSON.stringify(out));
await b.close();
