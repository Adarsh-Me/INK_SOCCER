import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const trial = (shielded) => {
    S.reset(); S.setPhase('play'); S.clearControls();
    // park everyone far away; only the slider and the target exist here
    for (const [id, x, z] of [[1,-68,20],[2,-68,-20],[3,-60,30],[4,68,20],[5,66,-20],[7,60,30]]) S.teleportPlayer(id, x, z, 0);
    S.teleportPlayer(0, 0, 0, Math.PI / 2);          // slider (human)
    S.teleportPlayer(6, 0.95, 0, -Math.PI / 2);      // target
    S.teleportBall(0.5, 0.22, 8, 0, 0, 0);           // ball far to the side, nothing to steal
    S.simulate(0.05);
    if (shielded) S.shieldPlayer(6, 1.2);
    S.setControls({ tackle: true }); S.simulate(1/120); S.setControls({});
    const started = S.stats().players[0].slide;
    let sliderStun = 0, victimStun = 0, slideSeen = 0;
    for (let i = 0; i < 14; i++) {
      S.simulate(0.03);
      const s = S.stats();
      sliderStun = Math.max(sliderStun, s.players[0].stun);
      victimStun = Math.max(victimStun, s.players[6].stun);
      slideSeen = Math.max(slideSeen, s.players[0].slide);
    }
    return { shielded, slideStarted: +started.toFixed(2), slideSeen: +slideSeen.toFixed(2),
             sliderStun: +sliderStun.toFixed(2), victimStun: +victimStun.toFixed(2),
             endX: +S.stats().players[0].x.toFixed(2) };
  };
  return { shielded: trial(true), plain: trial(false) };
});
console.log(JSON.stringify(r));
await b.close();
