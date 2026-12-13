import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 700, height: 460 } });
p.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0, 200)));
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 40000 });

// 1. the human must KEEP the ball while bots ask for it
const keep = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
  S.teleportPlayer(0, -10, 0, Math.PI / 2); S.giveBall(0);
  const seq = [];
  for (let i = 0; i < 60; i++) { S.simulate(0.05); seq.push(S.stats().ball.owner); }
  const owned = seq.filter(o => o === 0).length;
  return { framesWithBall: owned, ofFrames: seq.length, stillHasBall: seq[seq.length - 1] === 0, lastOwner: seq[seq.length - 1] };
});
console.log('HUMAN KEEPS BALL', JSON.stringify(keep));

// 2. a fast ball hitting a player must be gathered, not bounce away
const stick = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (speed, label) => {
    S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
    S.teleportPlayer(2, 0, 0, Math.PI / 2);      // stationary target
    S.teleportPlayer(0, -40, 30, 0); S.teleportPlayer(1, -60, 0, 0);
    S.teleportPlayer(3, -40, -30, 0);
    S.teleportPlayer(4, 50, 20, 0); S.teleportPlayer(5, 50, -20, 0); S.teleportPlayer(6, 40, 30, 0); S.teleportPlayer(7, 40, -30, 0);
    S.teleportBall(-6, 0.9, 0, speed, 1.0, 0);   // fired straight at player 2
    let owned = -1, bounced = false;
    for (let i = 0; i < 24; i++) {
      S.simulate(0.05);
      const st = S.stats();
      if (st.ball.owner >= 0) { owned = st.ball.owner; break; }
      if (st.ball.vx > 1) bounced = true;        // ball travelling back at us = bounce
    }
    return { label, speed, owner: owned, bouncedBack: bounced };
  };
  return [trial(12, 'soft'), trial(22, 'hard'), trial(30, 'very hard')];
});
console.log('BALL STICK', JSON.stringify(stick));

// 3. volley: jump + pass-button must be a shot, and faster than a ground shot
const volley = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const shot = (jump, usePassButton) => {
    S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
    S.teleportPlayer(0, -20, 0, Math.PI / 2); S.giveBall(0);
    S.teleportPlayer(1, -60, 0, 0); S.teleportPlayer(2, -30, 20, 0); S.teleportPlayer(3, -30, -20, 0);
    S.teleportPlayer(4, 50, 20, 0); S.teleportPlayer(5, 50, -20, 0); S.teleportPlayer(6, 40, 30, 0); S.teleportPlayer(7, 40, -30, 0);
    if (jump) { S.setControls({ jump: true }); S.simulate(0.06); S.setControls({}); S.simulate(0.10); }
    const before = S.stats();
    if (usePassButton) { S.setControls({ pass: true }); } else { S.setControls({ kickHeld: true }); S.simulate(0.25); S.setControls({ kickHeld: false, kickReleased: true }); }
    S.simulate(0.05); S.setControls({});
    S.simulate(0.20);
    const st = S.stats();
    return { jump, usePassButton, jumpT: +(before.players[0].jumpT ?? 0).toFixed(2),
             speed: +Math.hypot(st.ball.vx, st.ball.vy, st.ball.vz).toFixed(1),
             vy: st.ball.vy, owner: st.ball.owner };
  };
  return [shot(false, false), shot(false, true), shot(true, true), shot(true, false)];
});
console.log('VOLLEY', JSON.stringify(volley));
await b.close();
