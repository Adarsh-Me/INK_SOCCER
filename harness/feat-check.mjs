import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const base = 'http://127.0.0.1:5173';
const out = 'shots/v4-feat';
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('ERR', String(e).slice(0, 300)));
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });

const setup = `
  S.setPaused(false); S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
  S.setCameraPreset('chase');
  S.teleportPlayer(0,-10,0,Math.PI/2); S.giveBall(0);
  S.teleportPlayer(4,2,3,0); S.teleportPlayer(5,6,-4,0); S.teleportPlayer(6,10,6,0); S.teleportPlayer(7,14,-6,0);
  S.teleportPlayer(2,-18,9,0); S.teleportPlayer(3,-18,-9,0);`;

// 1. DODGE: hold space -> shield 1.2 s, stamina -25
const dodge = await p.evaluate((setup) => {
  const S = window.__STRIKER__;
  eval(setup);
  const a = S.stats().players[0];
  S.setControls({ moveX:0.6, moveZ:0, dribble:true });
  S.simulate(0.08);
  const during = S.stats().players[0];
  S.setControls({ moveX:0, moveZ:0, dribble:false });
  S.simulate(0.5);
  const mid = S.stats().players[0];
  S.simulate(0.8);
  const after = S.stats().players[0];
  return { stamBefore:a.stamina, shieldDuring:+during.shieldT.toFixed(2), stamAfterPress:during.stamina,
           shieldMid:+mid.shieldT.toFixed(2), shieldAfter:+after.shieldT.toFixed(2), stamAfter:after.stamina,
           boosted:+after.boostT.toFixed(2) };
}, setup);
console.log('DODGE', JSON.stringify(dodge));

// 2. DODGE freeze: press again during cooldown -> must not re-fire
const freeze = await p.evaluate((setup) => {
  const S = window.__STRIKER__;
  eval(setup);
  S.setControls({ dribble:true }); S.simulate(0.08);
  S.setControls({ dribble:false }); S.simulate(1.4);
  const before = S.stats().players[0];
  S.setControls({ dribble:true }); S.simulate(0.08);
  const after = S.stats().players[0];
  return { shieldBeforeRefire:+before.shieldT.toFixed(2), shieldAfterRefire:+after.shieldT.toFixed(2),
           stam:after.stamina, cd:+after.shieldT.toFixed(2) };
}, setup);
console.log('FREEZE', JSON.stringify(freeze));

// 3. JUMP: every player can hop
const jump = await p.evaluate((setup) => {
  const S = window.__STRIKER__;
  eval(setup);
  S.setControls({ jump:true });
  S.simulate(0.06);
  const j1 = S.stats().players[0];
  S.simulate(0.3);
  const j2 = S.stats().players[0];
  return { jumpT_0_06:+j1.jumpT.toFixed(2), jumpT_0_36:+j2.jumpT.toFixed(2) };
}, setup);
console.log('JUMP', JSON.stringify(jump));

// screenshot of the dodge pose
await p.evaluate((setup) => { const S = window.__STRIKER__; eval(setup);
  S.setControls({ moveX:0.5, moveZ:0, dribble:true }); S.simulate(0.12); S.setPaused(true); }, setup);
await p.waitForTimeout(120);
await p.screenshot({ path: out + '/dodge.png' });

// 4. BOT kick -> trail must appear (bots included)
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
  S.setCameraPreset('broadcast');
  S.teleportPlayer(5, 12, 0, -Math.PI/2); S.giveBall(5);      // red striker on the ball
  S.teleportPlayer(6, 26, 9, -Math.PI/2); S.teleportPlayer(7, 26, -9, -Math.PI/2);
  S.teleportPlayer(0, -14, 4, Math.PI/2); S.teleportPlayer(2, -20, 10, Math.PI/2); S.teleportPlayer(3, -20, -10, Math.PI/2);
  S.teleportPlayer(1, -68.4, 0, Math.PI/2); S.teleportPlayer(4, 68.4, 0, -Math.PI/2);
  S.simulate(1.6);
  S.setPaused(true);
});
await p.waitForTimeout(120);
await p.screenshot({ path: out + '/bot-flight.png' });
console.log('OUT', out);
await b.close();
