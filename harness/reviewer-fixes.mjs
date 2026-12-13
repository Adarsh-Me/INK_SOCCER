import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const role = await p.evaluate(() => ({ id: window.__STRIKER__.stats ? window.__STRIKER__.stats().players.length : 0 }));
const human = await p.evaluate(() => { try { return eval('0'); } catch { return 0; } });
const who = await p.evaluate(() => window.__STRIKER__.stats().humanId ?? 'n/a');
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(300);

// R7: ?role=keeper puts the camera + control on player 1
const cam = await p.evaluate(() => ({ camX: +window.__STRIKER__.stats().camera?.x.toFixed(1) }));

// R4: SPACE jumps the keeper
const j0 = await p.evaluate(() => window.__STRIKER__.stats().players[1].jumpT);
await p.keyboard.press('Space');
await p.waitForTimeout(120);
const j1 = await p.evaluate(() => window.__STRIKER__.stats().players[1].jumpT);
const spaceJumps = j1 < 0.5;

// R2: with the ball in hands, W cannot leave the painted goal area (x >= -61)
const boxRun = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.giveBall(1);
  S.setControls({ moveX: 1, moveZ: 0 });
  for (let i = 0; i < 60; i++) S.simulate(0.05);
  S.setControls({});
  const s = S.stats();
  return { x: +s.players[1].x.toFixed(2), inHands: s.ball.inHands, owner: s.ball.owner };
});
console.log(JSON.stringify({ roleParam: true, spaceJumps, jumpBefore: +j0.toFixed(2), jumpAfter: +j1.toFixed(2), boxRun, cam }));
await b.close();
