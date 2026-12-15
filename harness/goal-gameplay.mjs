// Real-camera goal review (goal-artist): the in-game cameras (broadcast, chase,
// behindgoal) at the goals, HUD on. No camera override — the shots show how the
// dressing reads in the actual game framing. The staged attack is re-applied
// every sim step so the AI doesn't kick the ball away while the camera settles
// (the HUD pause overlay is avoided by leaving the sim unpaused).
// Usage: node harness/goal-gameplay.mjs [--prefix=game]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const prefix = process.argv.find(a => a.startsWith('--prefix='))?.split('=')[1] ?? 'game';
const onlyArg = process.argv.find(a => a.startsWith('--only='))?.split('=')[1] ?? null;
const want = (k) => !onlyArg || onlyArg.split(',').includes(k);
const base = process.argv.find(a => a.startsWith('--url='))?.split('=').slice(1).join('=') ?? 'http://127.0.0.1:5173';
mkdirSync('shots/game', { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(120000);
page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 400)));
await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });

async function initScene() {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close();
    S.setPhase('play');
    S.setTime(280);
    S.setPaused(false);
    for (let i = 0; i < 8; i++) S.teleportPlayer(i, 20 + i * 2.2, -36 - (i % 2) * 1.5, 0);
    S.teleportBall(20, 0.22, -34, 0, 0, 0);
    window.__GAME_INIT__ = true;
  });
}

/** Wait for the app; if another agent's edit reloaded the page, re-enter play. */
async function ensureReady() {
  await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  if (!(await page.evaluate(() => !!window.__GAME_INIT__))) await initScene();
}

await ensureReady();

/** Stage a plausible attack and remember the coordinates so they can be re-applied. */
async function stageAttack(sign = 1, humanAt = [62.2, 0.2], ballAt = null, keeperAt = null) {
  await page.evaluate(({ sg, humanAt, ballAt, keeperAt }) => {
    const S = window.__STRIKER__;
    const pl = S.stats().players;
    const gk = (team) => pl.find(p => p.team === team && p.role === 'gk');
    const out = (team) => pl.filter(p => p.team === team && p.role !== 'gk');
    const bg = gk(0), rg = gk(1);
    if (bg) S.teleportPlayer(bg.id, sg * (keeperAt ? keeperAt[0] : 69.1), keeperAt ? keeperAt[1] : 0.7, -sg * Math.PI / 2);
    if (rg) S.teleportPlayer(rg.id, -sg * 69.1, 0.7, sg * Math.PI / 2);
    const bo = out(0), ro = out(1);
    if (bo[0]) S.teleportPlayer(bo[0].id, sg * humanAt[0], humanAt[1], sg * 1.5);
    if (bo[1]) S.teleportPlayer(bo[1].id, sg * 57.6, -5.4, sg * 1.3);
    if (bo[2]) S.teleportPlayer(bo[2].id, sg * 64.4, -3.6, sg * 1.3);
    if (ro[0]) S.teleportPlayer(ro[0].id, sg * 67.6, 2.8, -sg * Math.PI / 2);
    if (ro[1]) S.teleportPlayer(ro[1].id, sg * 66.9, -2.6, -sg * Math.PI / 2);
    if (ro[2]) S.teleportPlayer(ro[2].id, sg * 50.0, 1.2, -sg * Math.PI / 2);
    const b = ballAt ?? [sg * 63.6, 0.22, 1.4];
    S.teleportBall(b[0], b[1], b[2], 0, 0, 0);
    // remember
    const st = S.stats();
    window.__STAGED__ = {
      players: st.players.map(p => [p.id, p.x, p.z, p.heading]),
      ball: [st.ball.x, st.ball.y, st.ball.z],
    };
  }, { sg: sign, humanAt, ballAt, keeperAt });
}

async function settle(steps, preset) {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.waitForTimeout(150);
  await page.evaluate(({ steps, preset }) => {
    const S = window.__STRIKER__;
    const apply = () => {
      const st = window.__STAGED__;
      for (const [id, x, z, h] of st.players) S.teleportPlayer(id, x, z, h);
      S.teleportBall(st.ball[0], st.ball[1], st.ball[2], 0, 0, 0);
    };
    S.setCameraPreset(preset);
    S.setPaused(false);
    S.clearControls();
    for (let i = 0; i < steps; i++) { apply(); S.simulate(1 / 60); }
  }, { steps, preset });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    const st = window.__STAGED__;
    for (const [id, x, z, h] of st.players) S.teleportPlayer(id, x, z, h);
    S.teleportBall(st.ball[0], st.ball[1], st.ball[2], 0, 0, 0);
    S.clearControls();
    S.simulate(1 / 60);
  });
  await page.waitForTimeout(300);
}

async function snap(name) {
  const out = `shots/game/${prefix}-${name}.png`;
  await page.screenshot({ path: out, timeout: 90000 });
  const st = await page.evaluate(() => { const s = window.__STRIKER__.stats(); return { draws: s.draws, tris: s.tris, cam: s.camera, mode: s.cameraMode, ball: s.ball }; });
  console.log('shot', out, JSON.stringify(st));
}

async function capture(label, sign, humanAt, ballAt, preset, steps, keeperAt = null) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await ensureReady();
      await stageAttack(sign, humanAt, ballAt, keeperAt);
      await settle(steps, preset);
      await snap(label);
      return;
    } catch (err) {
      console.log(`[retry ${attempt + 1}] ${label}: ${String(err).split('\n')[0].slice(0, 160)}`);
      await page.waitForTimeout(1500);
    }
  }
  throw new Error(`goal-gameplay: ${label} failed after retries`);
}

// 1) TV broadcast framing, staged attack at the red goal
if (want('broadcast')) await capture('broadcast', 1, [62.2, 0.2], null, 'broadcast', 85);
// 2) over-the-shoulder chase (default yaw is behind a +X-facing player)
if (want('chase')) await capture('chase', 1, [62.6, 1.1], [64.4, 0.22, 2.0], 'chase', 70);
// 3) the built-in 'behindgoal' preset (camera outside the back net, ball on the line)
if (want('behindgoal')) await capture('behindgoal', 1, [62.2, 0.2], [69.6, 0.22, 0.8], 'behindgoal', 25, [67.2, 2.8]);
// 4) broadcast view of the blue goal (mirrored team accents)
if (want('broadcast-blue')) await capture('broadcast-blue', -1, [62.2, 0.2], null, 'broadcast', 85);

await browser.close();
console.log('goal-gameplay done');
