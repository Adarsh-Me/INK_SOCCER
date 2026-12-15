// Match-start intro check (the path the player actually takes: menu -> KICK OFF).
// Verifies that starting a match from the home hub opens on the broadcast TV
// shot and glides to the player camera — not just kickoffs after goals.
// Usage: node harness/start-intro.mjs
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await page.waitForTimeout(700);

await page.evaluate(async () => {
  const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('/src/camera/cameraRig.ts'));
  const mod = await import(urls.length ? urls[urls.length - 1] : '/src/camera/cameraRig.ts');
  const P = mod.CameraRig.prototype;
  const orig = P.update;
  P.update = function (dt, ctx) {
    window.__RIG__ = this;
    return orig.call(this, dt, ctx);
  };
});
await page.waitForTimeout(300);

const snap = () => page.evaluate(() => {
  const st = window.__STRIKER__.stats();
  const r = window.__RIG__;
  return {
    cam: st.camera, phase: st.phase, mode: r?.mode, keeper: r?.getKeeperMode?.(),
    swoopT: r ? +r.swoopT.toFixed(2) : null, armed: r?.countdownIntroArmed,
  };
});

const menuState = await snap();
console.log('menu before click:', JSON.stringify(menuState));
await page.click('.im-screen.active .im-cta');

const rows = [];
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(150);
  const s = await snap();
  rows.push(s);
  console.log(i, `cam=(${s.cam.x},${s.cam.y},${s.cam.z}) fov=${s.cam.fov} swoop=${s.swoopT} armed=${s.armed} phase=${s.phase}`);
  if (s.phase === 'play' && rows.length > 5) break;
}

const fails = [];
if (menuState.swoopT !== -1 || menuState.armed) fails.push('intro armed/playing during the menu: ' + JSON.stringify(menuState));
const cd = rows.filter((r) => r.phase === 'countdown');
if (cd.length === 0) fails.push('never saw countdown');
else {
  const first = cd[0], last = cd[cd.length - 1];
  if (!(first.cam.z > 15 && first.cam.y > 9)) fails.push('countdown did not open on the broadcast pose: ' + JSON.stringify(first.cam));
  if (!cd.some((r) => r.cam.x < -6)) fails.push('camera never moved off the broadcast pose during the countdown');
  if (cd.some((r) => r.swoopT === -1) && cd[cd.length - 1].cam.x > -10) fails.push('intro ended before reaching the player view');
  if (!(last.cam.x < -15 && last.cam.y < 5)) fails.push('countdown did not settle on the player camera: ' + JSON.stringify(last.cam));
}
const fin = rows[rows.length - 1];
if (fin.phase !== 'play') fails.push('did not reach play: ' + fin.phase);
if (!(fin.cam.y < 5 && Math.abs(fin.cam.z) < 3)) fails.push('final camera not the player view: ' + JSON.stringify(fin.cam));

console.log(JSON.stringify({ samples: rows.length, menuState, first: rows[0], last: fin, errs: errs.slice(0, 5), fails }));
console.log(fails.length ? 'START-INTRO FAILED' : 'START-INTRO PASS');
await browser.close();
process.exit(fails.length ? 1 : 0);
