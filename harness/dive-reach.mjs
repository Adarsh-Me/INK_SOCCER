import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (side, holdDir) => {
    S.reset(); S.setPhase('play'); S.clearControls();
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);           // centre of the goal
    if (holdDir) S.setControls({ moveZ: holdDir });
    S.setControls({ jump: true }); S.simulate(0.05); S.setControls({ moveZ: holdDir });
    S.simulate(0.10);
    S.setControls({ [side]: true, moveZ: holdDir }); S.simulate(0.05);
    S.setControls({ moveZ: holdDir });
    for (let i = 0; i < 20; i++) S.simulate(0.05);        // ride the dive out
    S.setControls({});
    const s = S.stats().players[1];
    return { side, holdDir, z: +s.z.toFixed(2), dz: +Math.abs(s.z).toFixed(2) };
  };
  return [trial('flick', 0), trial('tackle', 0), trial('flick', -1), trial('tackle', 1)];
});
console.log('DIVE REACH (goal half-width = 6.0 m):', JSON.stringify(r));
await b.close();
