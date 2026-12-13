import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 700, height: 460 } });
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 40000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (volley, aimZ) => {
    S.setPaused(false); S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
    S.setCameraPreset('chase');
    // striker 12 m out, offset in z so the shot can be aimed at a corner
    S.teleportPlayer(0, 58, aimZ * 0.4, Math.PI / 2); S.giveBall(0);
    S.teleportPlayer(4, 68.4, 0, -Math.PI / 2); S.teleportPlayer(1, -68.4, 0, Math.PI / 2);
    S.teleportPlayer(2, 20, 30, 0); S.teleportPlayer(3, 20, -30, 0);
    S.teleportPlayer(5, 20, 26, 0); S.teleportPlayer(6, 20, -26, 0); S.teleportPlayer(7, 44, 34, 0);
    S.simulate(0.6);
    if (volley) { S.setControls({ jump: true }); S.simulate(0.06); S.setControls({}); S.simulate(0.10); }
    S.setControls({ kickHeld: true }); S.simulate(0.45); S.setControls({ kickHeld: false, kickReleased: true });
    let defended = false, scored = false, maxSpeed = 0, gkMoved = false, gkOwn = false;
    let prevVx = 0;
    for (let i = 0; i < 40; i++) {
      S.simulate(0.04);
      const st = S.stats();
      const gk = st.players.find(q => q.id === 4);
      maxSpeed = Math.max(maxSpeed, Math.hypot(st.ball.vx, st.ball.vy, st.ball.vz));
      if (gk.jumpT < 2 || gk.diveT < 2) gkMoved = true;
      if (st.ball.owner === 4) gkOwn = true;
      if (prevVx > 8 && st.ball.vx < -3) defended = true;   // shot reversed by the keeper
      prevVx = st.ball.vx;
      if (st.phase === 'goal') { scored = true; break; }
    }
    return { volley, aimZ, maxSpeed: +maxSpeed.toFixed(1), gkMoved, gkOwn, defended, scored };
  };
  return { centre: trial(true, 0), corner: trial(true, 9), ground: trial(false, 0) };
});
console.log(JSON.stringify(r, null, 1));
await b.close();
