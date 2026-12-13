import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const dt = 1 / 120;
  const trial = (withAttacker) => {
    S.reset(); S.setPhase('play'); S.clearControls();
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
    S.teleportPlayer(6, withAttacker ? -66.2 : 40, withAttacker ? 0 : 30, -Math.PI / 2);
    S.setControls({ strafe: 1, kickReleased: true, kickHeld: true });   // D + LMB
    S.simulate(dt);                       // exactly ONE physics step with the edge
    S.setControls({ strafe: 0, kickReleased: false, kickHeld: false });
    const a = S.stats();
    S.simulate(0.4);
    const b2 = S.stats();
    return { withAttacker, punchStun: +(a.players[6].stun ?? 0).toFixed(2),
             diveT: +a.players[1].diveT.toFixed(2), zAfter: +b2.players[1].z.toFixed(2) };
  };
  return [trial(true), trial(false)];
});
console.log(JSON.stringify(r));
await b.close();
