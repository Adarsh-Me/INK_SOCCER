// Camera review harness (cam-artist): deterministic chase / broadcast /
// kickoff / keeper screenshots. The sim+camera advance in exact 1/60 s steps via
// __STRIKER__.simulate() (headless rAF is throttled; simulate does the render).
// Stepping runs at a tiny viewport (swiftshader is fragment-bound) and each
// screenshot is rendered once at 1280x720. Usage: node harness/cam-check.mjs [--only=kickoff,chase,broadcast,keeper]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv.find(a => a.startsWith('--url='))?.split('=').slice(1).join('=') ?? 'http://127.0.0.1:5173';
const only = process.argv.find(a => a.startsWith('--only='))?.split('=')[1]?.split(',') ?? null;
const want = (n) => !only || only.includes(n);
mkdirSync('shots/game', { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const log = (...a) => console.log(...a);
const FULL = { width: 1280, height: 720 };
const TINY = { width: 320, height: 180 };

async function hook(page) {
  await page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/src/camera/cameraRig.ts'));
    const mod = await import(urls.length ? urls[urls.length - 1] : '/src/camera/cameraRig.ts');
    const P = mod.CameraRig.prototype;
    if (P.__camcheckHooked) return;
    const orig = P.update;
    P.update = function (dt, ctx) {
      window.__RIG__ = this;
      window.__CAMPOS__ = [ctx.playerPos.x, ctx.playerPos.z];
      return orig.call(this, dt, ctx);
    };
    P.__camcheckHooked = true;
  });
  await page.waitForFunction(() => !!window.__RIG__, null, { timeout: 15000 });
}

async function open(suffix) {
  const p = await browser.newPage({ viewport: FULL });
  p.setDefaultTimeout(60000);
  p.on('pageerror', e => { errors.push(String(e).slice(0, 300)); log('[pageerror]', String(e).slice(0, 300)); });
  await p.goto(base + suffix, { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
  await hook(p);
  return p;
}

const step = async (p, n) => {
  await p.setViewportSize(TINY);
  await p.waitForTimeout(120);
  await p.evaluate((k) => {
    if (!window.__RIG__) throw new Error('reload');
    const S = window.__STRIKER__;
    S.setPaused(false);
    for (let i = 0; i < k; i++) S.simulate(1 / 60);
    S.setPaused(true);
  }, n);
};

const rig = (p) => p.evaluate(() => {
  const r = window.__RIG__, c = r.camera, S = window.__STRIKER__;
  const s = S.stats();
  const pos = window.__CAMPOS__ ?? [0, 0];
  const e = c.matrixWorld.elements; // column 1 = camera up in world
  return {
    mode: r.mode, keeper: r.getKeeperMode(),
    yaw: +r.yaw.toFixed(3), yawCur: +r.yawCur.toFixed(3), pitch: +r.pitch.toFixed(3), pitchCur: +r.pitchCur.toFixed(3),
    roll: +(r.roll ?? 0).toFixed(4), upX: +e[4].toFixed(4), upZ: +e[6].toFixed(4),
    speedBlend: +(r.speedBlend ?? 0).toFixed(2),
    swoopT: +(r.swoopT ?? -1).toFixed(2), dist: +r.dist.toFixed(2), zoom: +r.zoomFactor.toFixed(2),
    player: [+pos[0].toFixed(2), +pos[1].toFixed(2)], ball: [+s.ball.x.toFixed(2), +s.ball.y.toFixed(2), +s.ball.z.toFixed(2)],
    cam: [+c.position.x.toFixed(2), +c.position.y.toFixed(2), +c.position.z.toFixed(2)],
    camDist: +Math.hypot(c.position.x - pos[0], c.position.y, c.position.z - pos[1]).toFixed(2),
    fov: +c.fov.toFixed(1), phase: s.phase,
  };
});

/** Render one frame at 1280x720 and screenshot it. */
const snap = async (p, name) => {
  await p.setViewportSize(FULL);
  await p.waitForTimeout(200);
  await p.evaluate(() => { const S = window.__STRIKER__; if (S.stats().paused) { S.setPaused(false); S.simulate(1 / 60); S.setPaused(true); } });
  await p.waitForTimeout(80);
  await p.screenshot({ path: `shots/game/cam-${name}.png` });
  log('SHOT', name, JSON.stringify(await rig(p)));
};

async function scenario(name, suffix, fn) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    let p = null;
    try {
      p = await open(suffix);
      await fn(p);
      await p.close();
      return;
    } catch (e) {
      log(`[scenario ${name}] attempt ${attempt} failed:`, String(e).slice(0, 160));
      if (p) await p.close().catch(() => {});
      await new Promise(r => setTimeout(r, 1500));
    }
  }
  throw new Error('scenario failed: ' + name);
}

try {
  // ============================================================
  // 1) KICKOFF (chase): swoop from the wide/high/side-on angle in
  // ============================================================
  if (want('kickoff')) await scenario('kickoff', '/?seed=2247', async (p) => {
    await p.evaluate(() => { const S = window.__STRIKER__; S.menu.close(); S.setPhase('countdown'); S.setPaused(true); });
    await step(p, 2); await snap(p, 'kickoff-0.05');
    await step(p, 18); await snap(p, 'kickoff-0.35');
    await step(p, 24); await snap(p, 'kickoff-0.75');
    await step(p, 30); await snap(p, 'kickoff-1.25');
    await step(p, 50); await snap(p, 'kickoff-settled');
  });

  // ============================================================
  // 2) CHASE: sprint, turn (bank), ball framing, ground clamp, goal line, zoom
  // ============================================================
  if (want('chase')) await scenario('chase', '/?seed=2247', async (p) => {
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.menu.close(); S.reset(); S.setPhase('play'); S.setTime(285); S.setCameraPreset('chase');
      S.clearControls();
      S.teleportPlayer(0, -34, -2, Math.PI / 2);
      S.teleportPlayer(1, -66, 0, Math.PI / 2);
      S.teleportPlayer(2, -38, 22, 0); S.teleportPlayer(3, -38, -22, 0);
      S.teleportPlayer(4, 68.4, 0, -Math.PI / 2);
      // reds parked far away so nobody slide-tackles the runner mid-shot
      S.teleportPlayer(5, 62, 24, 0); S.teleportPlayer(6, 64, -24, 0); S.teleportPlayer(7, 58, 18, 0);
      S.giveBall(0);
      S.setControls({ moveX: 1, moveZ: 0, sprint: true });
    });
    await step(p, 6);
    await step(p, 84);     // 1.5 s at full sprint
    await snap(p, 'chase-sprint');

    // carve a diagonal turn while sprinting (bank + lateral look-ahead)
    await p.evaluate(() => { window.__STRIKER__.setControls({ moveX: 0.08, moveZ: 1, sprint: true }); });
    await step(p, 22);
    await snap(p, 'chase-turn');
    await step(p, 45);
    await snap(p, 'chase-turn-settled');

    // player idle, ball 12 m ahead (ball framing)
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.clearControls(); S.teleportPlayer(0, -30, 0, Math.PI / 2);
      S.teleportBall(-18, 0.22, 0, 0, 0, 0);
    });
    await step(p, 60);
    await snap(p, 'chase-ball-ahead');

    // ground clamp at the minimum pitch
    await p.evaluate(() => {
      const S = window.__STRIKER__; S.clearControls(); S.teleportPlayer(0, -20, 0, Math.PI / 2); S.teleportBall(-8, 0.22, 0, 0, 0, 0);
      for (let i = 0; i < 3; i++) S.rotateCamera(0, -150);
    });
    await step(p, 40);
    const low = await rig(p);
    log('GROUNDCLAMP', JSON.stringify(low), 'okY=' + (low.cam[1] >= 0.5));
    await snap(p, 'chase-groundclamp');
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.rotateCamera(0, 150); S.rotateCamera(0, 150); S.rotateCamera(0, 123);
    });

    // player on the goal line looking back at their own goal (net clearance):
    // orbit the camera 180 deg so it would sit behind the net, then step in
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.clearControls(); S.teleportPlayer(0, 68.4, 0, -Math.PI / 2); S.giveBall(0);
      S.teleportPlayer(4, 40, 20, 0); S.teleportPlayer(5, 40, -20, 0); S.teleportPlayer(2, -30, 12, 0); S.teleportPlayer(3, -30, -12, 0);
      for (let i = 0; i < 8; i++) S.rotateCamera(-180, 0);
    });
    await step(p, 6);
    await step(p, 70);
    const gl = await rig(p);
    log('GOALLINE', JSON.stringify(gl));
    await snap(p, 'chase-goalline');
    await p.evaluate(() => { for (let i = 0; i < 8; i++) window.__STRIKER__.rotateCamera(180, 0); });

    // zoom in (path: setZoom(0.55), same as 4.5 wheel notches in)
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.clearControls(); S.setCameraPreset('chase'); S.teleportPlayer(0, -24, 0, Math.PI / 2); S.giveBall(0);
      S.teleportPlayer(2, -18, 10, 0); S.teleportPlayer(3, -16, -10, 0);
      window.__RIG__.setZoom(0.55);
    });
    await step(p, 60);
    await snap(p, 'chase-zoom-in');
  });

  // ============================================================
  // 3) BROADCAST: midfield, box (adaptive tight), kickoff settle
  // ============================================================
  if (want('broadcast')) await scenario('broadcast', '/?seed=2247', async (p) => {
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.menu.close(); S.setCameraPreset('broadcast');
      S.reset(); S.setPhase('play'); S.setTime(285);
      S.clearControls();
      S.teleportPlayer(0, -4, 2, Math.PI / 2); S.teleportPlayer(1, -66, 0, Math.PI / 2);
      S.teleportPlayer(2, -12, 14, 0); S.teleportPlayer(3, -14, -12, 0);
      S.teleportPlayer(4, 68.4, 0, -Math.PI / 2);
      S.teleportPlayer(5, 8, -6, 0); S.teleportPlayer(6, 18, 12, 0); S.teleportPlayer(7, 22, -14, 0);
      S.giveBall(0);
    });
    await step(p, 115);   // ~2 s: broadcast pans + settles
    await snap(p, 'broadcast-midfield');

    // ball in the box near the +X goal (adaptive tight framing)
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.teleportPlayer(0, 56, 2, Math.PI / 2);
      S.teleportPlayer(5, 60, -3, -Math.PI / 2); S.teleportPlayer(6, 62, 8, 0); S.teleportPlayer(7, 52, -10, 0);
      S.teleportPlayer(3, 56, 12, 0); S.teleportBall(58, 0.22, 4, 0, 0, 0);
    });
    await step(p, 42);
    await snap(p, 'broadcast-box');
    await step(p, 18);
    await snap(p, 'broadcast-box-late');

    // kickoff swoop (wide -> TV framing)
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.clearControls(); S.setCameraPreset('broadcast'); S.reset(); S.setPaused(true);
    });
    await step(p, 2); await snap(p, 'broadcast-kickoff-0.05');
    await step(p, 24); await snap(p, 'broadcast-kickoff-0.45');
    await step(p, 60); await snap(p, 'broadcast-kickoff-settled');
  });

  // ============================================================
  // 4) KEEPER: settled up-field view over the net, approach, movement
  // ============================================================
  if (want('keeper')) await scenario('keeper', '/?role=keeper&phase=play&seed=2247', async (p) => {
    await p.evaluate(() => window.__STRIKER__.setPaused(true));
    await step(p, 2); await snap(p, 'keeper-kickoff-0.05');
    // NOTE: while char-artist's GK ready-pose sink bug is live, an idle keeper
    // sinks under the pitch; giving the keeper the ball takes it out of the
    // ready pose so the settled keeper-cam framing can be reviewed (the camera
    // itself does not depend on this).
    await p.evaluate(() => window.__STRIKER__.giveBall(1));
    await step(p, 80); await snap(p, 'keeper-settled');
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.teleportPlayer(5, -34, 6, -Math.PI / 2); S.teleportPlayer(7, -46, -9, -Math.PI / 2);
      S.teleportBall(-26, 0.22, -4, 0, 0, 0);
      S.teleportPlayer(1, -67.2, 0, Math.PI / 2);
      S.setControls({ moveX: 0.35, moveZ: 0.25 });   // stay out of the idle ready pose
    });
    await step(p, 4);
    await step(p, 60);
    await snap(p, 'keeper-approach');
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.teleportBall(-12, 0.22, 6, 0, 0, 0);
      S.setControls({ moveX: 0.15, moveZ: 0.9 });
    });
    await step(p, 30);
    await snap(p, 'keeper-move');
  });

  log('page errors:', errors.length ? errors : 'none');
} catch (e) {
  console.error('FAILED', String(e).slice(0, 800), errors);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
}
