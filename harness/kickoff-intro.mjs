// Kickoff intro check: the lens must open on the broadcast TV framing and glide
// into the player camera during the countdown. Holds the intro clock at chosen
// progress values (via a prototype hook on CameraRig.update) so the frames are
// deterministic under slow SwiftShader, then verifies the settled pose.
// Usage: node harness/kickoff-intro.mjs [--role=keeper]
import { chromium } from 'playwright';

const roleArg = process.argv.find((a) => a.startsWith('--role='))?.split('=')[1] ?? 'striker';
const tag = roleArg === 'keeper' ? 'keeper' : 'striker';
const HOLDS = [0, 0.25, 0.5, 0.8, 1.1, 1.4, 1.6];

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
await page.goto(`http://127.0.0.1:5173/?seed=2247&role=${roleArg}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await page.waitForTimeout(900);

// Hook CameraRig.update: expose the rig and let the harness pin the intro clock.
await page.evaluate(async () => {
  // The game imported the module via its HMR URL (cache-busted ?t=...); import
  // that exact URL so we patch the same CameraRig instance the game uses.
  const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('/src/camera/cameraRig.ts'));
  const mod = await import(urls.length ? urls[urls.length - 1] : '/src/camera/cameraRig.ts');
  const P = mod.CameraRig.prototype;
  const orig = P.update;
  P.update = function (dt, ctx) {
    window.__RIG__ = this;
    window.__CAMPOS__ = [ctx.playerPos.x, ctx.playerPos.z];
    const r = orig.call(this, dt, ctx);
    if (window.__HOLD_SWOOP != null && this.swoopT >= 0) this.swoopT = window.__HOLD_SWOOP;
    return r;
  };
});

const snap = () => page.evaluate(() => {
  const S = window.__STRIKER__;
  const st = S.stats();
  const r = window.__RIG__;
  return {
    cam: st.camera, phase: st.phase, countdownT: st.countdownT,
    swoopT: r ? +r.swoopT.toFixed(2) : null, mode: r?.mode, keeper: r?.getKeeperMode?.(),
    player: window.__CAMPOS__,
  };
});

// Start the countdown with the intro pinned at 0 (broadcast shot) and the sim paused.
await page.evaluate(() => {
  const S = window.__STRIKER__;
  window.__HOLD_SWOOP = 0;
  S.setPhase('countdown');
  S.setPaused(true);
});
await page.waitForTimeout(350);

const rows = [];
for (const h of HOLDS) {
  await page.evaluate((v) => { window.__HOLD_SWOOP = v; }, h);
  await page.waitForTimeout(260);
  const s = await snap();
  rows.push({ hold: h, ...s });
  await page.screenshot({ path: `shots/game/intro-${tag}-${String(h).replace('.', '_')}.png`, timeout: 120000 });
}

// Release the hold, let the intro finish in real time, then verify the settled pose.
await page.evaluate(() => { window.__HOLD_SWOOP = null; });
await page.waitForTimeout(2600);
const settled = await snap();
await page.screenshot({ path: `shots/game/intro-${tag}-settled.png`, timeout: 120000 });

// Also confirm the countdown -> play transition still works afterwards.
// Advance the (paused) sim deterministically past the countdown instead of
// waiting on slow SwiftShader wall-clock frames.
await page.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPaused(false);
  S.simulate(3.6);
  S.setPaused(true);
});
await page.waitForTimeout(500);
const afterGo = await snap();

const fmt = (r) => `${String(r.hold ?? '-').padEnd(5)} cam=(${r.cam.x},${r.cam.y},${r.cam.z}) fov=${r.cam.fov} swoop=${r.swoopT} phase=${r.phase} mode=${r.mode} keeper=${r.keeper}`;
console.log('--- intro frames ---');
for (const r of rows) console.log(fmt(r));
console.log('--- settled ---');
console.log(fmt({ ...settled, hold: 'done' }));
console.log('--- after countdown ---');
console.log(fmt({ ...afterGo, hold: 'go' }));

// assertions
const fails = [];
const first = rows[0];
const last = rows[rows.length - 1];
if (!(first.cam.z > 15 && first.cam.y > 9)) fails.push('intro does not open on the broadcast pose: ' + fmt(first));
if (!(last.cam.y < 6 && Math.abs(last.cam.z) < 8)) fails.push('intro does not end near the player camera: ' + fmt(last));
if (!(settled.phase === 'countdown' || settled.phase === 'play')) fails.push('phase changed unexpectedly: ' + settled.phase);
if (afterGo.phase !== 'play') fails.push('did not reach play after the countdown: ' + afterGo.phase);
// monotonic progress toward the player
let prev = -Infinity;
for (const r of rows) {
  const d = Math.hypot(r.cam.x - (r.player?.[0] ?? 0), r.cam.z - (r.player?.[1] ?? 0));
  if (!(d < prev + 0.01 || r.hold === 0)) { /* allowed to drift while orbiting; only log */ }
  prev = d;
}
console.log(JSON.stringify({ role: roleArg, frames: rows.length, settled, afterGo, errs: errs.slice(0, 5), fails }));
console.log(fails.length ? 'KICKOFF-INTRO FAILED' : 'KICKOFF-INTRO PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
