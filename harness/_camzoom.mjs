// THROWAWAY probe: proves the chase-camera zoom numbers on the live game.
// It never edits main.ts — it reaches the live CameraRig instance by patching
// the class prototype of the already-loaded /src/camera/cameraRig.ts module
// (same ESM module record main.ts imported), then reads the real camera.
//
// Usage: node harness/_camzoom.mjs [--url=http://127.0.0.1:5173]
import { chromium } from 'playwright';

const base = process.argv.find(a => a.startsWith('--url='))?.split('=').slice(1).join('=') ?? 'http://127.0.0.1:5173';
const out = [];
const say = (...a) => { console.log(...a); out.push(a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')); };

async function hook(page) {
  const state = await page.evaluate(async () => {
    if (window.__RIG__ && window.__CTX__) return 'live';
    // Reuse the EXACT module record main.ts loaded (Vite appends ?t= on HMR;
    // importing the bare path would create a second, unrelated class).
    const urls = performance.getEntriesByType('resource').map(e => e.name)
      .filter(n => n.includes('/src/camera/cameraRig.ts'));
    const mod = await import(urls.length ? urls[urls.length - 1] : '/src/camera/cameraRig.ts');
    const P = mod.CameraRig.prototype;
    if (!P.__camzoomHooked) {
      const orig = P.update;
      P.update = function (dt, ctx) {
        window.__RIG__ = this;
        window.__CTX__ = { playerPos: ctx.playerPos.clone(), ballPos: ctx.ballPos.clone() };
        return orig.call(this, dt, ctx);
      };
      P.__camzoomHooked = true;
    }
    return 'patched';
  });
  await page.waitForFunction(() => !!window.__RIG__ && !!window.__CTX__, null, { timeout: 8000 });
  return state;
}

async function snap(page) {
  return page.evaluate(() => {
    const rig = window.__RIG__, cam = rig.camera, p = window.__CTX__.playerPos;
    const RAD = 180 / Math.PI;
    const dist = Math.hypot(cam.position.x - p.x, cam.position.y - p.y, cam.position.z - p.z);
    const pivY = p.y + 1.6;
    const px = cam.position.x - p.x, py = cam.position.y - pivY, pz = cam.position.z - p.z;
    const radius = Math.hypot(px, py, pz);
    const orbitEl = Math.asin(py / radius) * RAD;                 // pivot -> camera elevation
    const orbitAz = Math.atan2(px, pz) * RAD;                     // pivot -> camera azimuth
    const dir = cam.getWorldDirection(cam.position.clone());
    const viewEl = Math.asin(dir.y) * RAD;                        // camera view axis
    const viewAz = Math.atan2(dir.x, dir.z) * RAD;
    const aim = cam.position.clone().set(p.x, pivY + 0.85, p.z).project(cam); // look target NDC
    // analytic prediction from the rig's own math (DIST/PIVOT_HEIGHT/SHOULDER/AIM)
    const cp = Math.cos(rig.pitch), sp = Math.sin(rig.pitch), d = rig.dist, S = 0.35;
    const expRadius = Math.hypot(d, S);
    const expDist = Math.hypot(cp * d, S, 1.6 + sp * d);
    return {
      zoom: rig.zoomFactor, dist: rig.dist, distTarget: rig.distTarget, base: rig.baseDist,
      yaw: rig.yaw, pitch: rig.pitch, yawDeg: rig.yaw * RAD, pitchDeg: rig.pitch * RAD,
      distToPlayer: dist, radius, orbitEl, orbitAz, viewEl, viewAz,
      expRadius, expDist,
      ndc: [aim.x, aim.y],
      cam: [cam.position.x, cam.position.y, cam.position.z],
      player: [p.x, p.y, p.z], fov: cam.fov, mode: rig.mode, keeper: rig.getKeeperMode(),
    };
  });
}

const settle = (page, ms = 1300) => page.waitForTimeout(ms);
// SwiftShader runs this scene at a few fps and the rig clamps dt to 0.1, so wait
// for the eased distance to CONVERGE instead of trusting wall-clock.
const settleZoom = page => page.waitForFunction(
  () => Math.abs(window.__RIG__.dist - window.__RIG__.distTarget) < 1e-4, null, { timeout: 45000 });
const setZoom = async (page, z) => { await page.evaluate(z => window.__RIG__.setZoom(z), z); await settleZoom(page); };

const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 300)));

try {
  // ---------------- STRIKER PAGE ----------------
  await page.goto(base + '/?phase=play&seed=1234', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__STRIKER__ && window.__STRIKER__.ready, null, { timeout: 30000 });
  say('hook:', await hook(page));
  await page.evaluate(() => window.__STRIKER__.setPaused(true));
  await settle(page, 400);

  const defaults = await page.evaluate(() => ({
    keeper: window.__RIG__.getKeeperMode(), zoom: window.__RIG__.getZoom(),
    dist: window.__RIG__.dist, base: window.__RIG__.baseDist,
  }));
  say('striker defaults:', defaults);

  // zoom 1.0 and the two extremes
  const rows = {};
  await setZoom(page, 1);      rows['1.00 default'] = await snap(page);
  await setZoom(page, 0.55);   rows['0.55 min'] = await snap(page);
  await setZoom(page, 1.9);    rows['1.90 max'] = await snap(page);

  // pitch extremes: prove the pre-existing y>=0.5 floor clamp is untouched by zoom
  const setPitch = (p) => page.evaluate(p => {
    const r = window.__RIG__;
    for (let i = 0; i < 30 && Math.abs(r.pitch - p) > 1e-9; i++) {
      const dy = (p - r.pitch) / 0.0022;
      r.applyDelta(0, Math.sign(dy) * Math.min(200, Math.abs(dy)));
    }
    return r.pitch;
  }, p);
  const pitchRows = {};
  await setPitch(-0.6109);
  await setZoom(page, 1);    pitchRows['pitchMin@1.00'] = await snap(page);
  await setZoom(page, 0.55); pitchRows['pitchMin@0.55'] = await snap(page);
  await setPitch(1.0472);
  await setZoom(page, 1);    pitchRows['pitchMax@1.00'] = await snap(page);
  await setZoom(page, 0.55); pitchRows['pitchMax@0.55'] = await snap(page);
  await setPitch(0.32);

  // back to 1.0, then five discrete notches IN, settling after each
  await setZoom(page, 1);
  const notch = [await snap(page)];
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.__RIG__.zoomBy(1));
    await settleZoom(page);
    notch.push(await snap(page));
  }

  // clamp proof
  const clampHi = await page.evaluate(() => { const r = window.__RIG__; r.zoomBy(50); const a = r.zoomFactor; r.setZoom(99); return [a, r.zoomFactor]; });
  await settleZoom(page);
  const clampHiDist = (await snap(page)).dist;
  const clampLo = await page.evaluate(() => { const r = window.__RIG__; r.zoomBy(-50); const a = r.zoomFactor; r.setZoom(-4); return [a, r.zoomFactor]; });
  await settleZoom(page);
  const clampLoDist = (await snap(page)).dist;

  // smoothness: one notch must NOT snap the distance
  await setZoom(page, 1);
  const ease = await page.evaluate(async () => {
    const r = window.__RIG__;
    const before = r.dist;
    r.zoomBy(5);                       // target 1.5 -> 9.0 m
    const immediate = r.dist;
    await new Promise(res => setTimeout(res, 100));
    const after100 = r.dist;
    return { before, immediate, after100, target: r.distTarget };
  });
  await settleZoom(page);
  ease.settled = (await snap(page)).dist;

  // snap() honesty: after a zoom change, snap must put dist on the target at once
  const snapHonest = await page.evaluate(() => {
    const r = window.__RIG__;
    r.setZoom(1.9);
    const before = r.dist, target = r.distTarget;
    r.snap();
    const after = r.dist;
    return { before, target, after };
  });
  await settleZoom(page);

  // broadcast must be untouched by zoom
  await page.evaluate(() => window.__STRIKER__.setCameraPreset('broadcast'));
  await settle(page, 1500);
  const bcast1 = await page.evaluate(() => ({ p: window.__RIG__.camera.position.toArray(), fov: window.__RIG__.camera.fov }));
  await page.evaluate(() => window.__RIG__.setZoom(1.9));
  await settle(page, 1200);
  const bcast2 = await page.evaluate(() => ({ p: window.__RIG__.camera.position.toArray(), fov: window.__RIG__.camera.fov, dist: window.__RIG__.dist }));
  await page.evaluate(() => window.__STRIKER__.setCameraPreset('chase'));
  await settle(page, 800);

  // mouse-look still rotates (reticle path), and it does not touch zoom
  const look = await page.evaluate(() => {
    const r = window.__RIG__; const z0 = r.zoomFactor; const y0 = r.yaw, p0 = r.pitch;
    r.applyDelta(120, 30);
    return { z0, z1: r.zoomFactor, y0, y1: r.yaw, p0, p1: r.pitch };
  });

  // keeper rig numbers
  const keeper = await page.evaluate(() => {
    const r = window.__RIG__, out = {};
    r.setKeeperMode(true);
    out.on = { base: r.baseDist, zoom: r.zoomFactor, dist: r.dist, keeper: r.getKeeperMode() };
    r.setZoom(0.8); out.min = { zoom: r.zoomFactor, target: r.distTarget };
    r.setZoom(1.0); out.def = { zoom: r.zoomFactor, target: r.distTarget };
    r.setZoom(2.6); out.max = { zoom: r.zoomFactor, target: r.distTarget };
    r.setZoom(9);   out.clampHi = r.zoomFactor;
    r.setKeeperMode(false);
    out.off = { base: r.baseDist, zoom: r.zoomFactor, target: r.distTarget, keeper: r.getKeeperMode() };
    r.setZoom(0.55); out.strikerMin = r.distTarget;
    r.setZoom(1.9);  out.strikerMax = r.distTarget;
    return out;
  });

  // ---------------- KEEPER PAGE (?role=keeper) ----------------
  const page2 = await b.newPage({ viewport: { width: 1280, height: 720 } });
  page2.on('pageerror', e => errors.push('k:' + String(e).slice(0, 300)));
  await page2.goto(base + '/?role=keeper&phase=play&seed=1234', { waitUntil: 'networkidle' });
  await page2.waitForFunction(() => window.__STRIKER__ && window.__STRIKER__.ready, null, { timeout: 30000 });
  await hook(page2);
  await page2.evaluate(() => window.__STRIKER__.setPaused(true));
  await settle(page2, 400);
  const role = await page2.evaluate(() => {
    const s = window.__STRIKER__.stats();
    const you = s.players.find(p => p.id === 0) ? s.players : s.players;   // players[] is id-indexed
    return { humanRole: s.players.filter(p => p.role === 'gk').map(p => p.id), roles: s.players.map(p => p.id + ':' + p.role) };
  });
  await page2.evaluate(() => window.__RIG__.setKeeperMode(true));
  await page2.evaluate(() => window.__RIG__.setZoom(1));
  await settleZoom(page2);
  const keeperLive = await snap(page2);
  say('keeper page roles:', role);
  const fps = await page.evaluate(() => window.__STRIKER__.stats().fps);
  say('headless fps:', fps, '(the rig clamps dt to 0.1s, so convergence is waited on, not timed)');

  // ---------------- REPORT ----------------
  say('\n=== STRIKER: measured on the live chase camera (player frozen) ===');
  say('step             zoom   rig.dist  cam->player  expect  delta   radius  expect  orbitAz  orbitEl  viewAz  viewEl  fov  aimNDC');
  for (const [k, r] of Object.entries(rows)) {
    say(k.padEnd(15), r.zoom.toFixed(2), r.dist.toFixed(3), r.distToPlayer.toFixed(3),
      r.expDist.toFixed(3), (r.distToPlayer - r.expDist).toExponential(1),
      r.radius.toFixed(3), r.expRadius.toFixed(3),
      r.orbitAz.toFixed(2), r.orbitEl.toFixed(2), r.viewAz.toFixed(2), r.viewEl.toFixed(2), r.fov.toFixed(1),
      '[' + r.ndc[0].toFixed(6) + ',' + r.ndc[1].toFixed(6) + ']');
  }
  say('\n=== STRIKER: five discrete zoomBy(+1) notches from 1.00 ===');
  notch.forEach((r, i) => say(('notch ' + i).padEnd(9), 'zoom', r.zoom.toFixed(2), 'target', r.distTarget.toFixed(3), 'rig.dist', r.dist.toFixed(3),
    'cam->player', r.distToPlayer.toFixed(3), 'orbitEl', r.orbitEl.toFixed(3), 'yaw', r.yaw.toFixed(12), 'pitch', r.pitch.toFixed(12)));
  say('\n=== raw positions at the three main steps (player frozen) ===');
  for (const [k, r] of Object.entries(rows)) {
    say(k.padEnd(15), 'cam', r.cam.map(v => v.toFixed(4)).join(','), 'player', r.player.map(v => v.toFixed(4)).join(','),
      'yawDeg', r.yawDeg.toFixed(6), 'pitchDeg', r.pitchDeg.toFixed(6));
  }
  say('\n=== pitch extremes (the rig already clamped camera.y to >= 0.5 before zoom existed) ===');
  for (const [k, r] of Object.entries(pitchRows)) {
    say(k.padEnd(15), 'pitchDeg', r.pitchDeg.toFixed(2), 'rig.dist', r.dist.toFixed(3), 'camY', r.cam[1].toFixed(3),
      'floorClamped', Math.abs(r.cam[1] - 0.5) < 1e-9, 'cam->player', r.distToPlayer.toFixed(3),
      'expect', r.expDist.toFixed(3), 'orbitEl', r.orbitEl.toFixed(2));
  }
  say('\nclamp  zoomBy(+50),setZoom(99) ->', clampHi, 'dist', clampHiDist.toFixed(3));
  say('clamp  zoomBy(-50),setZoom(-4) ->', clampLo, 'dist', clampLoDist.toFixed(3));
  say('ease   ', ease, ' (zoomBy(+5) target 1.5 => 9.0 m; must NOT jump)');
  say('snap   ', snapHonest, '(after snap dist must equal target at once)');
  say('broadcast pos/fov at zoom 1.00:', bcast1);
  say('broadcast pos/fov at zoom 1.90:', bcast2);
  say('mouse-look applyDelta(120,30):', look);
  say('keeper rig (setKeeperMode):', keeper);
  say('keeper live (?role=keeper, base 7.5, zoom 1.00):', {
    zoom: keeperLive.zoom, dist: keeperLive.dist, distToPlayer: keeperLive.distToPlayer,
    orbitEl: +keeperLive.orbitEl.toFixed(2), orbitAz: +keeperLive.orbitAz.toFixed(2),
    yaw: keeperLive.yaw, pitch: keeperLive.pitch, keeper: keeperLive.keeper,
  });
  say('\npage errors:', errors.length ? errors : 'none');
} catch (e) {
  say('FAILED', String(e).slice(0, 600), errors);
} finally {
  await b.close();
}
