// Keeper rig regression (character task-1): the GK ready stance is a procedural
// delta on top of the Idle clip. three's AnimationMixer skips writing a
// binding when the blended clip value is unchanged, so a constant clip time
// (harness simulate() / paused frame) used to let the READY_DROP hip offset
// stack every setPose and sink the keeper through the pitch.
//
// This steps keeper mode for 3 s and asserts the keeper's pelvis stays at
// standing height the whole way (standing ~0.77 m, on the floor < 0.45 m).
// Run: node harness/keeper-pelvis-check.mjs [--url=http://127.0.0.1:5173]
import { chromium } from 'playwright';

const url = process.argv.find((a) => a.startsWith('--url='))?.slice(6) ?? 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await p.goto(url + '/?role=keeper&phase=play&seed=2247', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.waitForTimeout(500);

const series = [];
let weights = null;
let xform = null;
for (let i = 0; i < 15; i++) {
  const r = await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.simulate(0.2);
    return { pel: S.pelvisY()[1], w: S.rigWeights(1), x: S.rigXform()[1] };
  });
  series.push(r.pel);
  weights = r.w;
  xform = r.x;
}
// one more read after a further render frame, to catch a drift that only shows
// after a setPose with the same idle time
const tail = await p.evaluate(() => { const S = window.__STRIKER__; S.simulate(0.2); return { pel: S.pelvisY()[1], bot: Math.min(...S.pelvisY()) }; });

const min = Math.min(...series, tail.pel);
const max = Math.max(...series, tail.pel);
const idleOnly = weights && Math.abs((weights.idle ?? 0) - 1) < 1e-3 && (weights.jog ?? 0) < 1e-3 && (weights.run ?? 0) < 1e-3;
const ok = min > 0.5 && max < 1.2 && tail.bot > 0.35 && idleOnly && xform && Math.abs(xform.gy) < 1e-3 && Math.abs(xform.s - 1) < 1e-3;

console.log(JSON.stringify({
  check: 'keeper-pelvis-stable',
  ok,
  keeperPelvisSeries: series.map((y) => +y.toFixed(3)),
  tail: +tail.pel.toFixed(3),
  min: +min.toFixed(3),
  max: +max.toFixed(3),
  lowestAnyPlayer: +tail.bot.toFixed(3),
  idleOnly,
  rigXform: xform,
  pageErrors: errors,
}));
console.log((ok ? 'PASS' : 'FAIL') + ' keeper-pelvis-stable (3 s keeper mode, pelvis must stay > 0.5 m)');
await b.close();
process.exitCode = ok ? 0 : 1;
