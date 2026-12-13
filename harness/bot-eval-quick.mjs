import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 640, height: 400 } });
p.on('pageerror', e => console.log('ERR', String(e).slice(0, 200)));
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 40000 });

const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.reset(); S.setPhase('play'); S.setTime(285); S.clearControls();
  // let the bots play with the human standing still (they must generate everything)
  S.teleportPlayer(0, -50, 38, 0);
  let passes = 0, received = 0, lastOwner = -1, prevOwner = -1;
  let minSep = 1e9, sumSep = 0, nSep = 0, fwdSum = 0, fwdN = 0;
  let lastX = {}, goals = 0;
  for (let i = 0; i < 1200; i++) {            // 60 s at 50 ms
    S.simulate(0.05);
    const st = S.stats();
    const owner = st.ball.owner;
    if (prevOwner >= 0 && owner < 0 && prevOwner !== 0) passes++;   // bot released the ball
    if (owner >= 0 && owner !== prevOwner && owner !== 0) received++;
    prevOwner = owner;
    // support spacing for team 1 outfielders
    const t1 = st.players.filter(q => q.team === 1 && q.role !== 'gk');
    if (t1.length >= 2) {
      const d = Math.hypot(t1[0].x - t1[1].x, t1[0].z - t1[1].z);
      minSep = Math.min(minSep, d); sumSep += d; nSep++;
    }
    if (st.score[1] > goals) goals = st.score[1];
  }
  const st = S.stats();
  return { botReleases: passes, receptions: received, meanSupportSep: +(sumSep / Math.max(1, nSep)).toFixed(2),
           minSupportSep: +minSep.toFixed(2), score: st.score, phase: st.phase };
});
console.log('BOTS', JSON.stringify(r));
await b.close();
