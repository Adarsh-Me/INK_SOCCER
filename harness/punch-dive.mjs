import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (withAttacker) => {
    S.reset(); S.setPhase('play'); S.clearControls();
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
    S.teleportPlayer(6, withAttacker ? -66.1 : 40, withAttacker ? 0 : 30, -Math.PI / 2);
    S.setControls({ strafe: 1, kickReleased: true, kickHeld: true });   // D + LMB
    S.simulate(0.02);
    S.setControls({ strafe: 0, kickReleased: false, kickHeld: false });
    S.simulate(0.25);
    const s = S.stats();
    return { withAttacker, stun6: +(s.players[6].stun ?? 0).toFixed(2), diveT: +s.players[1].diveT.toFixed(2), z: +s.players[1].z.toFixed(2) };
  };
  return [trial(true), trial(false)];
});
console.log('PUNCH vs DIVE:', JSON.stringify(r));
await b.close();
