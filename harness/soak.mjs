import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0,150)));
await p.goto('http://127.0.0.1:5173/?seed=77', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const res = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPhase('play'); S.clearControls();
  const issues = [];
  const seen = new Set();
  let prevBall = null, stuck = 0, lastOwner = -99;
  for (let i = 0; i < 1200; i++) {          // 1200 * 0.05 = 60 s
    S.simulate(0.05);
    const st = S.stats();
    const b = st.ball;
    // NaN / infinity anywhere
    for (const pl of st.players) {
      if (!Number.isFinite(pl.x) || !Number.isFinite(pl.z)) { issues.push('NaN player ' + pl.id); }
    }
    if (!Number.isFinite(b.x) || !Number.isFinite(b.z) || !Number.isFinite(b.y)) issues.push('NaN ball @' + i);
    // ball far outside the pitch
    if (Math.abs(b.x) > 70 || Math.abs(b.z) > 40) { if (!seen.has('ballout')) { seen.add('ballout'); issues.push(`ball out x=${b.x.toFixed(1)} z=${b.z.toFixed(1)} @${(i*0.05).toFixed(1)}s`); } }
    // players outside
    for (const pl of st.players) {
      if (Math.abs(pl.x) > 70 || Math.abs(pl.z) > 40) { if (!seen.has('pout'+pl.id)) { seen.add('pout'+pl.id); issues.push(`player ${pl.name} out x=${pl.x} z=${pl.z} @${(i*0.05).toFixed(1)}s`); } }
    }
    // ball stuck on the ground with nobody owning it for > 8 s
    if (b.owner === -1) {
      if (prevBall && Math.hypot(b.x-prevBall.x, b.z-prevBall.z) < 0.05) stuck += 1; else stuck = 0;
      if (stuck > 160) { if (!seen.has('stuck')) { seen.add('stuck'); issues.push(`ball idle ${(stuck*0.05).toFixed(1)}s @${(i*0.05).toFixed(1)}s at ${b.x.toFixed(1)},${b.z.toFixed(1)}`); } }
    } else stuck = 0;
    prevBall = { x: b.x, z: b.z };
    lastOwner = b.owner;
  }
  const end = S.stats();
  return { issues: issues.slice(0, 12), phase: end.phase, score: end.score, time: Math.round(end.time) };
});
console.log(JSON.stringify(res, null, 1));
await b.close();
