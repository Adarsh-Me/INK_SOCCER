// Throwaway bot-eval harness: measures passing + support spacing over simulated
// open play through window.__STRIKER__ (the real fixed-step simulation).
//
//   node harness/bot-eval.mjs --url=http://127.0.0.1:5173 --sec=60 --trials=5 --label=after
//
// Each trial: 60 s of open play from a different deterministic loose-ball spot.
// The AI's RNG streams are seeded per player id, so a trial is fully
// reproducible; five trials average out the chaos of who wins the first ball.
//
// A "pass" is a release of the ball by a BOT (id >= 1) with a pass-like launch
// (horizontal speed >= 12 m/s and vy < 3.2 m/s). gameplay.ts launches passes at
// speed = clamp(19*(0.72+dist/30), 13.68, 27.55) with vy = 1.0+0.035*dist
// (<= 2.93), while shots have vy >= 3.3, lobs vy = 10.7 and keeper throws
// vy ~ 8-11, so the launch signature separates them. The ball must then have no
// owner for at least the next 1/60 s sample, which a direct tackle transfer
// (ball.ownerId = tackler inside one step) never produces.
//
// The "human" (id 0) cannot be removed from the simulation, so he is parked out
// wide and recycled with a human pass whenever he happens to own the ball; his
// own passes are NOT counted (only bots').
import { chromium } from 'playwright';

const arg = (k, d) => {
  const a = process.argv.find(s => s.startsWith('--' + k + '='));
  return a ? a.slice(k.length + 3) : d;
};
const base = arg('url', 'http://127.0.0.1:5173');
const seconds = Number(arg('sec', '60'));
const trials = Number(arg('trials', '5'));
const label = arg('label', 'run');

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 400)));
await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 20000 });

const raw = await page.evaluate(({ sec, nTrials }) => {
  const S = window.__STRIKER__;
  const DT = 1 / 60;
  const N = Math.round(sec / DT);
  const ATK = [1, -1];                    // ATTACK_SIGN: team 0 attacks +X, team 1 attacks -X
  const FLIGHT_TIMEOUT = Math.round(4 / DT);
  const STARTS = [[0, 0], [-16, -11], [8, 14], [26, -8], [-28, 13]];

  const out = { trials: [], passes: [], sepSum: 0, sepN: 0, sepMin: 1e9, sepOtherSum: 0, sepOtherN: 0,
    supBallSum: 0, supBallN: 0, fwdSum: 0, fwdN: 0, crowdSum: 0, crowdN: 0,
    playSamples: 0, samples: 0, humanHolds: 0, humanRecycles: 0, ownerless: 0, goals: 0 };

  for (let tr = 0; tr < nTrials; tr++) {
    const [sx, sz] = STARTS[tr % STARTS.length];
    S.reset(); S.setPhase('play'); S.setTime(290); S.clearControls();
    S.teleportPlayer(0, -24, 28, 0);      // park the human striker out of the contest
    S.teleportBall(sx, 0.22, sz, 0, 0, 0);// loose ball -> open play
    const passes = [];
    let pid = tr * 1000;
    let prev = S.stats();
    let prevOwner = prev.ball.owner;
    let held = 0;

    for (let i = 0; i < N; i++) {
      if (prevOwner === 0) { S.setControls({ pass: true }); out.humanRecycles++; }
      else S.clearControls();
      S.simulate(DT);
      const cur = S.stats();
      out.samples++;
      const owner = cur.ball.owner;
      if (owner < 0) out.ownerless++;

      // ---- pass release (bot only) -----------------------------------------
      if (prevOwner >= 1 && owner === -1 && held >= 1 && cur.phase === 'play') {
        const vh = Math.hypot(cur.ball.vx, cur.ball.vz);
        const vy = cur.ball.vy;
        if (vh >= 12 && vy < 3.2) {
          const p = prev.players[prevOwner];
          passes.push({ id: pid++, by: prevOwner, team: p.team, x0: p.x, z0: p.z, t: i, res: 'open', x1: 0, z1: 0 });
        }
      }
      // ---- resolve the open flights ----------------------------------------
      for (const ps of passes) {
        if (ps.res !== 'open') continue;
        if (i - ps.t > FLIGHT_TIMEOUT) { ps.res = 'lost'; continue; }
        if (owner < 0) continue;
        if (owner === ps.by) { ps.res = 'regained'; continue; }
        const r = cur.players[owner];
        ps.res = r.team === ps.team ? 'completed' : 'intercepted';
        ps.x1 = r.x; ps.z1 = r.z;
      }

      // ---- spacing metrics (live play only) --------------------------------
      if (cur.phase === 'play') {
        out.playSamples++;
        const sup = [[], []];
        for (const q of cur.players) if (q.role === 'support') sup[q.team].push(q);
        for (const g of sup) {
          if (g.length !== 2) continue;
          const d = Math.hypot(g[0].x - g[1].x, g[0].z - g[1].z);
          out.sepSum += d; out.sepN++; if (d < out.sepMin) out.sepMin = d;
        }
        for (const q of cur.players) {
          if (q.role !== 'support') continue;
          out.supBallSum += Math.hypot(q.x - cur.ball.x, q.z - cur.ball.z); out.supBallN++;
          let bd = 1e9;
          for (const o of cur.players) {
            if (o.id === q.id || o.team !== q.team || o.role === 'gk') continue;
            const d = Math.hypot(o.x - q.x, o.z - q.z);
            if (d < bd) bd = d;
          }
          if (bd < 1e8) { out.sepOtherSum += bd; out.sepOtherN++; }
        }
        for (const t of [0, 1]) {
          let f = -1e9;
          for (const q of cur.players) {
            if (q.team !== t || q.role === 'gk') continue;
            const v = (q.x - cur.ball.x) * ATK[t];
            if (v > f) f = v;
          }
          if (f > -1e8) { out.fwdSum += f; out.fwdN++; }
          let c = 0;
          for (const q of cur.players) {
            if (q.team !== t || q.role === 'gk' || q.id === owner) continue;
            if (Math.hypot(q.x - cur.ball.x, q.z - cur.ball.z) < 10) c++;
          }
          out.crowdSum += c; out.crowdN++;
        }
        if (owner === 0) out.humanHolds++;
        if (cur.score[0] + cur.score[1] > out.goals) out.goals = cur.score[0] + cur.score[1];
      }

      prev = cur;
      held = owner === prevOwner ? held + 1 : 1;
      prevOwner = owner;
    }
    const mine = passes.filter(p => p.id >= tr * 1000 && p.id < (tr + 1) * 1000);
    out.trials.push({
      start: [sx, sz],
      attempted: mine.length,
      completed: mine.filter(p => p.res === 'completed').length,
    });
    for (const p of passes) out.passes.push(p);
  }
  return out;
}, { sec: seconds, nTrials: trials });

const A = [1, -1];
const P = raw.passes;
const completed = P.filter(p => p.res === 'completed');
const fwd = completed.map(p => (p.x1 - p.x0) * A[p.team]);
const dist = completed.map(p => Math.hypot(p.x1 - p.x0, p.z1 - p.z0));
const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
const byTeam = t => P.filter(p => p.team === t);
const bucket = (p) => { const d = Math.hypot(p.x1 - p.x0, p.z1 - p.z0); return d < 12 ? 'short' : d < 24 ? 'mid' : 'long'; };
const buckets = { short: { n: 0, ok: 0 }, mid: { n: 0, ok: 0 }, long: { n: 0, ok: 0 } };
for (const p of P) if (p.res === 'completed') buckets[bucket(p)].ok++;
for (const p of P) { const d = Math.hypot(p.x1 - p.x0, p.z1 - p.z0); const k = d < 12 ? 'short' : d < 24 ? 'mid' : 'long'; buckets[k].n++; }

const out = {
  label,
  url: base,
  simSecondsPerTrial: seconds,
  trials: trials,
  passesAttempted: P.length,
  passesCompleted: completed.length,
  completionPct: P.length ? +(100 * completed.length / P.length).toFixed(1) : 0,
  intercepted: P.filter(p => p.res === 'intercepted').length,
  regainedByPasser: P.filter(p => p.res === 'regained').length,
  lostNoOwner: P.filter(p => p.res === 'lost').length,
  passesPerSimMinute: +(P.length * 60 / (seconds * trials)).toFixed(1),
  meanFwdProgressPerCompletedPass: +mean(fwd).toFixed(2),
  fwdProgressPerAttempt: +((fwd.reduce((s, v) => s + v, 0)) / Math.max(P.length, 1)).toFixed(2),
  meanPassDistCompleted: +mean(dist).toFixed(2),
  completionByDistance: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, { attempted: v.n, completed: v.ok }])),
  supportSeparationMean: +(raw.sepSum / Math.max(raw.sepN, 1)).toFixed(2),
  supportSeparationMin: raw.sepN ? +raw.sepMin.toFixed(2) : null,
  supportToNearestMateMean: +(raw.sepOtherSum / Math.max(raw.sepOtherN, 1)).toFixed(2),
  supportToBallMean: +(raw.supBallSum / Math.max(raw.supBallN, 1)).toFixed(2),
  forwardOptionMean: +(raw.fwdSum / Math.max(raw.fwdN, 1)).toFixed(2),
  crowdingMean: +(raw.crowdSum / Math.max(raw.crowdN, 1)).toFixed(2),
  humanHolds: raw.humanHolds,
  ownerlessSamples: raw.ownerless,
  goalsInPlay: raw.goals,
  perTrial: raw.trials,
  perTeam: {
    blue: { attempted: byTeam(0).length, completed: byTeam(0).filter(p => p.res === 'completed').length },
    red: { attempted: byTeam(1).length, completed: byTeam(1).filter(p => p.res === 'completed').length },
  },
};
console.log(JSON.stringify(out, null, 2));
await browser.close();
