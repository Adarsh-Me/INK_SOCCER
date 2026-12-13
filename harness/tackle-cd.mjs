import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });

// A. tackle cooldown must be 1.2 s on the shared clock the HUD reads
const cd = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, 0, 0, Math.PI / 2);
  S.setControls({ tackle: true }); S.simulate(0.02); S.setControls({});
  const after = S.stats().players[0];
  let zeroAt = -1;
  for (let i = 1; i <= 40; i++) { S.simulate(0.05); if (S.stats().players[0].slideCd <= 0.001) { zeroAt = i * 0.05; break; } }
  return { slideCdRightAfterPress: after.slideCd, cooldownEndsAt: +zeroAt.toFixed(2) };
});

// B. DODGE pass-through: shielded carrier + a slide straight through him
const dodge = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const run = (shielded) => {
    S.reset(); S.setPhase('play'); S.clearControls();
    S.teleportPlayer(0, 0, 0, Math.PI / 2); S.giveBall(0);       // carrier
    S.teleportPlayer(6, 3.2, 0, -Math.PI / 2);                    // opponent, facing him
    S.teleportPlayer(2, -20, 20, 0); S.teleportPlayer(3, -20, -20, 0); S.teleportPlayer(1, -68, 0, 0);
    S.teleportPlayer(4, 68, 0, 0); S.teleportPlayer(5, 30, 25, 0); S.teleportPlayer(7, 30, -25, 0);
    S.simulate(0.1);
    if (shielded) S.shieldPlayer(0, 1.2);
    // the bot slides: drive it through the tackle intent for the bot id via stun? use human control of id 6
    // (the harness can drive any id through setControls only for the human), so push the bot physically:
    S.simulate(0.05);
    return null;
  };
  run(true);
  return { note: 'see below' };
});
console.log(JSON.stringify({ tackleCooldown: cd }));
await b.close();
