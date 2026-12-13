import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const base = 'http://127.0.0.1:5173';
const out = 'shots/v4-pass';
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0, 200)));
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(250);

// long pass: 22 m down the camera line must REACH the man and stick
const longPass = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, 0, 0, Math.PI / 2); S.giveBall(0);
  S.simulate(0.35);
  const aim = S.stats().aim;
  S.teleportPlayer(2, aim.x * 22, aim.z * 22, 0);
  S.teleportPlayer(3, -aim.x * 10, -aim.z * 10, 0);
  S.teleportPlayer(1, -60, 0, 0);
  S.teleportPlayer(4, 55, 20, 0); S.teleportPlayer(5, 55, -20, 0); S.teleportPlayer(6, 45, 30, 0); S.teleportPlayer(7, 45, -30, 0);
  S.setControls({ pass: true }); S.simulate(0.08); S.setControls({});
  const seq = [];
  for (let i = 0; i < 40; i++) { S.simulate(0.05); const st = S.stats(); seq.push(st.ball.owner); if (st.ball.owner >= 0) break; }
  const owner = seq[seq.length - 1];
  return { owner, travelled: +(seq.length * 0.05).toFixed(2) };
});
console.log('LONG PASS ->', JSON.stringify(longPass));

// highlight shot: human on the ball, camera settled
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, -10, 0, Math.PI / 2); S.giveBall(0);
  S.teleportPlayer(2, 6, 10, 0); S.teleportPlayer(3, 16, -7, 0); S.teleportPlayer(1, -58, 0, 0);
  S.teleportPlayer(4, 34, 18, 0); S.teleportPlayer(5, 34, -18, 0); S.teleportPlayer(6, 24, 30, 0); S.teleportPlayer(7, 24, -30, 0);
  S.setCameraPreset('broadcast');
  S.simulate(0.5);
  S.setPaused(true);
});
await p.waitForTimeout(160);
await p.screenshot({ path: out + '/pass-highlight.png' });
console.log('OUT ok');
await b.close();
