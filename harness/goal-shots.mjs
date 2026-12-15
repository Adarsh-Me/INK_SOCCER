// Goal / corner art review harness (goal-artist).
// Deterministic beauty shots of both goals, the net depth, the goal-mouth
// dressing and the corner flags. A dev-only hook on CameraRig.prototype lets
// this harness cut to arbitrary camera poses; the game itself is untouched.
// Re-hooks / re-inits automatically if another agent's edit triggers a Vite
// full reload mid-run.
// Usage: node harness/goal-shots.mjs [--prefix=goal] [--only=front,detail,rear,net,line,inside,base,corner,wide,top,left,leftwide,cornerlive]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const prefix = process.argv.find(a => a.startsWith('--prefix='))?.split('=')[1] ?? 'goal';
const onlyArg = process.argv.find(a => a.startsWith('--only='))?.split('=')[1] ?? null;
const only = onlyArg ? onlyArg.split(',') : null;
const want = (k) => !only || only.includes(k);
const base = process.argv.find(a => a.startsWith('--url='))?.split('=').slice(1).join('=') ?? 'http://127.0.0.1:5173';
mkdirSync('shots/game', { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(90000);
page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 400)));
page.on('console', m => { if (m.type() === 'error') console.log('[console.error]', m.text().slice(0, 300)); });

// Dev-only camera hook (same technique as harness/cam-check.mjs).
async function hookCamera() {
  await page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/src/camera/cameraRig.ts'));
    const mod = await import(urls.length ? urls[urls.length - 1] : '/src/camera/cameraRig.ts');
    const P = mod.CameraRig.prototype;
    if (P.__goalHook) return;
    const orig = P.update;
    P.update = function (dt, ctx) {
      window.__RIG__ = this;
      orig.call(this, dt, ctx);
      const o = window.__CAM_OVERRIDE__;
      if (o) {
        const c = this.camera;
        c.up.set(0, 1, 0);
        c.position.set(o.pos[0], o.pos[1], o.pos[2]);
        c.lookAt(o.look[0], o.look[1], o.look[2]);
        c.fov = o.fov ?? 45;
        c.updateProjectionMatrix();
      }
    };
    P.__goalHook = true;
  });
  await page.waitForFunction(() => !!window.__RIG__, null, { timeout: 20000 });
}

async function initScene() {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close();
    S.setPhase('play');
    S.setTime(280);
    S.setPaused(true);
    S.clearControls();
    for (let i = 0; i < 8; i++) S.teleportPlayer(i, 20 + i * 2.2, -36 - (i % 2) * 1.5, 0);
    S.teleportBall(20, 0.22, -34, 0, 0, 0);
  });
}

/** Wait for the app; if a Vite reload wiped the hook, install it and re-enter play. */
async function ensureReady() {
  await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  const hooked = await page.evaluate(() => !!window.__RIG__ && !!window.__GOAL_INIT__);
  if (!hooked) {
    await hookCamera();
    await initScene();
    await page.evaluate(() => { window.__GOAL_INIT__ = true; });
  }
}

/** Park the squad out of frame: all 8 players far to the -Z touchline. */
async function clearSquad() {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    for (let i = 0; i < 8; i++) S.teleportPlayer(i, 20 + i * 2.2, -36 - (i % 2) * 1.5, 0);
    window.__STRIKER__.teleportBall(20, 0.22, -34, 0, 0, 0);
  });
}

/** Plausible attack shape at the +X goal for the HUD-included gameplay shot. */
async function stageAttack(sign = 1) {
  await page.evaluate((sg) => {
    const S = window.__STRIKER__;
    const pl = S.stats().players;
    const gk = (team) => pl.find(p => p.team === team && p.role === 'gk');
    const out = (team) => pl.filter(p => p.team === team && p.role !== 'gk');
    const bg = gk(0), rg = gk(1);
    if (bg) S.teleportPlayer(bg.id, sg * 69.1, 0.7, -sg * Math.PI / 2);
    if (rg) S.teleportPlayer(rg.id, -sg * 69.1, 0.7, sg * Math.PI / 2);
    const bo = out(0), ro = out(1);
    if (bo[0]) S.teleportPlayer(bo[0].id, sg * 61.8, 2.6, sg * 1.45);
    if (bo[1]) S.teleportPlayer(bo[1].id, sg * 57.6, -5.4, sg * 1.3);
    if (bo[2]) S.teleportPlayer(bo[2].id, sg * 64.4, -3.6, sg * 1.3);
    if (ro[0]) S.teleportPlayer(ro[0].id, sg * 67.6, 2.4, -sg * Math.PI / 2);
    if (ro[1]) S.teleportPlayer(ro[1].id, sg * 66.9, -2.6, -sg * Math.PI / 2);
    if (ro[2]) S.teleportPlayer(ro[2].id, sg * 50.0, 1.2, -sg * Math.PI / 2);
    S.teleportBall(sg * 62.7, 0.22, 2.0, 0, 0, 0);
  }, sign);
}

async function view(name, cam) {
  // clean art-review shots hide the HUD canvas; gameplay shots keep it
  await page.evaluate((show) => {
    const h = document.getElementById('hud');
    if (h) h.style.display = show ? '' : 'none';
    const ob = document.getElementById('onboard');
    if (ob) ob.style.display = show ? '' : 'none';
  }, !!cam.hud);
  await page.evaluate((v) => {
    const S = window.__STRIKER__;
    window.__CAM_OVERRIDE__ = v.cam;
    if (v.ball) S.teleportBall(v.ball[0], v.ball[1], v.ball[2], 0, 0, 0);
    else S.teleportBall(20, 0.22, -34, 0, 0, 0);
    S.setPaused(!v.hud);
    S.simulate(1 / 60);
  }, { cam, ball: cam.ball ?? null, hud: !!cam.hud });
  await page.waitForTimeout(900);
  // render again so the latest override + state are guaranteed in the canvas
  await page.evaluate(() => { const S = window.__STRIKER__; S.simulate(1 / 60); });
  await page.waitForTimeout(250);
  const out = `shots/game/${prefix}-${name}.png`;
  await page.screenshot({ path: out, timeout: 90000 });
  const st = await page.evaluate(() => { const s = window.__STRIKER__.stats(); return { draws: s.draws, tris: s.tris, dpr: s.dpr, cam: s.camera }; });
  console.log('shot', out, JSON.stringify(st));
}

/** One shot with reload-resilient retry. */
async function shoot(name, cam) {
  if (!want(name)) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await ensureReady();
      if (cam.hud) await stageAttack(name.startsWith('left') ? -1 : 1);
      else await clearSquad();
      await view(name, cam);
      return;
    } catch (err) {
      console.log(`[retry ${attempt + 1}] ${name}: ${String(err).split('\n')[0].slice(0, 160)}`);
      await page.waitForTimeout(1200);
    }
  }
  throw new Error(`goal-shots: ${name} failed after retries`);
}

const shots = {
  // 3/4 front view of the +X (red) goal, ball rolling at the mouth
  front: { pos: [62.2, 3.3, 11.6], look: [70.7, 2.0, 0.2], fov: 42, ball: [63.4, 0.22, 1.6] },
  // tight detail on post top / crossbar / snow cap / wrap band
  detail: { pos: [67.0, 3.15, 9.2], look: [70.25, 3.35, 4.8], fov: 40, ball: [64.5, 0.22, 2.2] },
  // behind the goal: back net, cage, dark backdrop
  rear: { pos: [77.4, 3.5, 9.6], look: [70.4, 1.9, 0.0], fov: 44, ball: [65.0, 0.22, 0.4] },
  // straight into the net with the ball on the line / just over it
  net: { pos: [65.4, 2.15, 3.4], look: [72.5, 1.65, 0.4], fov: 40, ball: [70.6, 0.22, 0.8] },
  // ball straddling the goal line vs. fully inside the mouth
  line: { pos: [66.0, 2.35, 7.6], look: [70.5, 1.15, 0.4], fov: 40, ball: [69.85, 0.22, 0.8] },
  inside: { pos: [66.0, 2.35, 7.6], look: [70.5, 1.15, 0.4], fov: 40, ball: [71.5, 0.22, 0.8] },
  // lower corner: post base, snow pile, ground arc
  base: { pos: [65.8, 1.15, 10.4], look: [70.4, 0.75, 5.4], fov: 42, ball: [63.4, 0.22, 1.6] },
  // corner flag close-up (+X, +Z)
  corner: { pos: [63.2, 2.05, 42.4], look: [70.0, 1.95, 40.0], fov: 46, ball: [63.4, 0.22, 1.6] },
  // TV-style wide from the touchline side
  wide: { pos: [57.5, 10.5, 27.0], look: [67.5, 1.4, -0.5], fov: 38, ball: [62.6, 0.22, 2.0], hud: true },
  // elevated look at the goal zone glow / arc on the ground
  top: { pos: [64.5, 8.6, 5.0], look: [69.6, 0.4, 0.0], fov: 42, ball: [63.4, 0.22, 1.6] },
  // mirrored blue goal
  left: { pos: [-62.2, 3.3, 11.6], look: [-70.7, 2.0, 0.2], fov: 42, ball: [-63.4, 0.22, 1.6] },
  // gameplay-ish camera at the blue goal, kickoff swoop not involved
  leftwide: { pos: [-57.5, 10.5, 27.0], look: [-67.5, 1.4, -0.5], fov: 38, ball: [-62.6, 0.22, 2.0], hud: true },
};

await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await ensureReady();

for (const [name, cam] of Object.entries(shots)) await shoot(name, cam);

// live check: let the real rAF run (HUD hidden, sim frozen) so the corner
// pennant wave advances with elapsed time instead of holding at t=0.
if (want('cornerlive')) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await ensureReady();
      await clearSquad();
      await page.evaluate(() => {
        const S = window.__STRIKER__;
        for (const id of ['hud', 'onboard']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
        window.__CAM_OVERRIDE__ = { pos: [63.2, 2.05, 42.4], look: [70.0, 1.95, 40.0], fov: 46 };
        S.teleportBall(20, 0.22, -34, 0, 0, 0);
        S.setPaused(true);
        S.release();
      });
      await page.waitForTimeout(1800);
      await page.evaluate(() => { window.__STRIKER__.simulate(1 / 60); });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `shots/game/${prefix}-cornerlive.png`, timeout: 90000 });
      console.log('shot', `shots/game/${prefix}-cornerlive.png`);
      break;
    } catch (err) {
      console.log(`[retry cornerlive ${attempt + 1}]: ${String(err).split('\n')[0].slice(0, 160)}`);
      await page.waitForTimeout(1200);
    }
  }
}

await browser.close();
console.log('goal-shots done');
