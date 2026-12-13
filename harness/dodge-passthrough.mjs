import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (shielded) => {
    S.reset(); S.setPhase('play'); S.clearControls();
    S.teleportPlayer(0, 0, 0, Math.PI / 2);
    S.teleportPlayer(6, 0.95, 0, -Math.PI / 2); S.giveBall(6);
    S.teleportPlayer(1, -68, 0, 0); S.teleportPlayer(4, 68, 0, 0);
    S.teleportPlayer(2, -25, 20, 0); S.teleportPlayer(3, -25, -20, 0);
    S.teleportPlayer(5, 35, 25, 0); S.teleportPlayer(7, 35, -25, 0);
    S.simulate(0.08);
    if (shielded) S.shieldPlayer(6, 1.2);
    S.setControls({ tackle: true }); S.simulate(0.02); S.setControls({});
    const started = S.stats().players[0].slide;
    let minSlide = 9, stun = 0, ownerChanges = [];
    for (let i = 0; i < 14; i++) {
      S.simulate(0.03);
      const s = S.stats();
      minSlide = Math.min(minSlide, s.players[0].slide);
      stun = Math.max(stun, s.players[0].stun);
      ownerChanges.push(s.ball.owner);
    }
    const end = S.stats();
    return { shielded, slideStarted: +started.toFixed(2), sliderStunnedMax: +stun.toFixed(2),
             victimStun: +end.players[6].stun.toFixed(2), ballOwnerEnd: end.ball.owner,
             slidPastVictim: Math.abs(end.players[0].z - end.players[6].z) > 0.3 || end.players[0].x > end.players[6].x };
  };
  return { shielded: trial(true), plain: trial(false) };
});
console.log(JSON.stringify(r));
await b.close();
