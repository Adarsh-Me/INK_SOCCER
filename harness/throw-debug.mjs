import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const caught = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.teleportPlayer(2, -40, 10, 0); S.teleportPlayer(3, -40, -10, 0);
  S.teleportPlayer(4, 40, 10, 0); S.teleportPlayer(5, 40, -10, 0); S.teleportPlayer(6, 30, 20, 0); S.teleportPlayer(7, 30, -20, 0);
  S.teleportBall(-64, 1.2, 0, -8, 0, 0);
  for (let i = 0; i < 30; i++) { S.simulate(0.05); const s = S.stats(); if (s.ball.inHands) return { inHands: true, owner: s.ball.owner, x: +s.players[1].x.toFixed(1) }; }
  const s = S.stats(); return { inHands: s.ball.inHands, owner: s.ball.owner };
});
await p.evaluate(() => { window.__STRIKER__.setPaused(true); window.__STRIKER__.release(); });
await p.waitForTimeout(200);
await p.mouse.move(640, 360);
await p.mouse.down({ button: 'right' });
await p.waitForTimeout(60);
const duringRmb = await p.evaluate(() => ({ pass: window.__STRIKER__.humanIntentState().pass, inHands: window.__STRIKER__.stats().ball.inHands }));
await p.mouse.up({ button: 'right' });
await p.evaluate(() => { const S = window.__STRIKER__; S.setPaused(false); S.simulate(1.2); S.setPaused(true); });
const after = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { owner: s.ball.owner, inHands: s.ball.inHands, speed: +(s.ball.vx ?? 0).toFixed(1) }; });
console.log(JSON.stringify({ caught, duringRmb, after }));
await b.close();
