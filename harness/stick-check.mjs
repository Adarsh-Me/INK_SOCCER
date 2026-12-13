import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 700, height: 460 } });
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 40000 });

// A) no opponents within reach: the human must never lose the ball by itself
const keep = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
  S.teleportPlayer(0, -10, 0, Math.PI / 2); S.giveBall(0);
  // park the other team far outside the pitch centre, keep team-mates nearby so
  // they will be REQUESTING the ball the whole time (the old auto-pass trigger)
  S.teleportPlayer(2, -18, 12, 0); S.teleportPlayer(3, -18, -12, 0); S.teleportPlayer(1, -60, 0, 0);
  S.teleportPlayer(4, 60, 35, 0); S.teleportPlayer(5, 62, -35, 0); S.teleportPlayer(6, 58, 30, 0); S.teleportPlayer(7, 58, -30, 0);
  const seq = [];
  for (let i = 0; i < 60; i++) { S.simulate(0.05); seq.push(S.stats().ball.owner); }
  return { keptFor: seq.filter(o => o === 0).length, ofFrames: seq.length, finalOwner: seq[seq.length - 1] };
});
console.log('A) KEEPS BALL (no opponents)', JSON.stringify(keep));

// B) a hard ball into a player must settle at his feet, not rebound
const stick = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (speed) => {
    S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
    S.teleportPlayer(2, 0, 0, Math.PI / 2);
    S.teleportPlayer(0, -50, 30, 0); S.teleportPlayer(1, -60, 0, 0); S.teleportPlayer(3, -50, -30, 0);
    S.teleportPlayer(4, 55, 30, 0); S.teleportPlayer(5, 55, -30, 0); S.teleportPlayer(6, 45, 35, 0); S.teleportPlayer(7, 45, -35, 0);
    S.teleportBall(-6, 0.9, 0, speed, 1.0, 0);
    let owner = -1, minDistToTarget = 1e9, ballSpeedAtCatch = 0;
    for (let i = 0; i < 30; i++) {
      S.simulate(0.05);
      const st = S.stats();
      const t = st.players.find(q => q.id === 2);
      minDistToTarget = Math.min(minDistToTarget, Math.hypot(t.x - st.ball.x, t.z - st.ball.z));
      if (st.ball.owner >= 0) { owner = st.ball.owner; ballSpeedAtCatch = Math.hypot(st.ball.vx, st.ball.vz); break; }
    }
    // after the first touch, does the ball stay near the player?
    S.simulate(0.4);
    const st2 = S.stats();
    const t2 = st2.players.find(q => q.id === 2);
    return { speed, owner, ballSpeedAtCatch: +ballSpeedAtCatch.toFixed(1),
             distAfter: +Math.hypot(t2.x - st2.ball.x, t2.z - st2.ball.z).toFixed(2) };
  };
  return [trial(14), trial(24), trial(32)];
});
console.log('B) STICKS AT FEET', JSON.stringify(stick));
await b.close();
