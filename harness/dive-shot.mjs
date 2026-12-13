// GK dive capture — the six authored moments of the dive, both directions, taken
// from the real game (real hop -> real Q/E dive, frozen at the exact diveT).
//
// Usage: node harness/dive-shot.mjs [--out=shots/dive] [--url=http://127.0.0.1:5173]
//        [--clip=x,y,w,h] [--w=1280] [--h=720] [--dpr=2] [--only=right|left]
//
// Without --clip it writes full frames; with --clip it writes the close view.
// The 2D HUD canvas is hidden so the paused banner does not sit on the keeper.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((s) => { const [k, v] = s.replace(/^--/, '').split('='); return [k, v ?? 'true']; }));
const base = args.url ?? 'http://127.0.0.1:5173';
const outDir = path.resolve(root, args.out ?? 'shots/dive');
const W = Number(args.w ?? 1280), H = Number(args.h ?? 720), DPR = Number(args.dpr ?? 2);
const CLIP = args.clip ? (() => { const [x, y, w, h] = args.clip.split(',').map(Number); return { x, y, width: w, height: h }; })() : null;
const US = (args.us ? args.us.split(',') : ['0.08', '0.25', '0.45', '0.62', '0.80', '0.95']).map(Number);
const DIRS = (args.only ?? 'right,left').split(',');
const DUR = 0.72;
const GK_X = -66.0, GK_Z = 0.0;
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 400)));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)); });

// ---- one-time world setup: clean pitch, keeper on his line, camera on him ----
async function setupWorld() {
  // domcontentloaded + the ready flag: networkidle can hang while the dev
  // server rebuilds after an edit from another agent.
  await page.goto(base + '/?seed=2247&role=keeper', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__STRIKER__ && window.__STRIKER__.ready, null, { timeout: 60000 });
  return page.evaluate(async ({ GK_X, GK_Z, W, H }) => {
  const S = window.__STRIKER__;
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const sim = (sec) => { S.setPaused(false); S.simulate(sec); S.setPaused(true); };

  // hide the 2D HUD canvas (scoreboard, chips, markers, PAUSED plate)
  let hidden = 0;
  for (const c of document.querySelectorAll('canvas')) {
    if (c.getContext('2d')) { c.style.display = 'none'; hidden++; }
  }

  S.setPaused(true);
  S.reset(); S.setTime(280);
  S.setPhase('play');
  S.clearControls();
  S.setCameraPreset('chase');
  // orbit the chase rig 180 deg so it stands on the pitch side of the keeper:
  // the keeper keeps facing the camera's forward (aimYaw), which puts his dive
  // plane straight across the screen with the goal behind him.
  for (let i = 0; i < 8; i++) S.rotateCamera(-180, 0);
  // one REAL frame: InputManager.update() is the only writer of intent.aimYaw,
  // and a stale aimYaw makes the keeper's heading chase the wrong way.
  S.setPaused(true); S.release(); await raf(); await raf();
  S.setPaused(true);
  S.simulate(0.02);
  const aim = S.stats().aim;
  const heading = Math.atan2(aim.x, aim.z);
  const park = [[0, 12, -34], [2, -20, 26], [3, -20, -26], [4, 60, 0], [5, 20, 24], [6, 44, -20], [7, 46, 20]];
  for (const [id, x, z] of park) S.teleportPlayer(id, x, z, 0);
  S.teleportBall(30, 0.22, 20, 0, 0, 0);
  S.teleportPlayer(1, GK_X, GK_Z, heading);
  S.setPhase('play');
  S.setCameraPreset('chase');
  S.simulate(0.02);
  S.setPaused(true);
    return { heading: +heading.toFixed(4), aim, hidden, camera: S.stats().camera, players: S.stats().players[1] };
  }, { GK_X, GK_Z, W, H });
}
let setup = await setupWorld();
console.log('SETUP', JSON.stringify(setup));

/** Advance the sim in 1/120 s fixed steps, one render each. */
async function step(n) {
  return page.evaluate((k) => {
    const S = window.__STRIKER__;
    for (let i = 0; i < k; i++) { S.setPaused(false); S.simulate(1 / 120); S.setPaused(true); }
    return S.stats();
  }, n);
}

/** Freeze, let the live loop present the frame, then shoot. */
async function shoot(file) {
  // The renderer runs with preserveDrawingBuffer:false, so a frame can reach the
  // compositor empty. A blank shot is a few kB where a real one is >100 kB, so
  // shoot, check, and re-present if it came back empty (never silently keep it).
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => {
      const S = window.__STRIKER__;
      S.setPaused(true);
      S.release();             // live rAF loop: the canvas keeps presenting
    });
    await page.waitForTimeout(140 + i * 90);
    const buf = await page.screenshot({ ...(CLIP ? { clip: CLIP } : {}) });
    if (buf.length > 20000) { writeFileSync(file, buf); return true; }
    console.log('  blank frame, re-presenting');
  }
  return false;
}

const frames = [];
const stat1 = () => page.evaluate(() => window.__STRIKER__.stats().players[1]);

/**
 * One frame: settle, teleport to the mark, hop, dive, walk to the exact diveT,
 * freeze and shoot. Verifies BOTH the hop and the dive actually fired (a hop
 * still in cooldown silently eats the dive and would leave a stale diveT).
 */
async function captureSample(dirName, side, u) {
  const file = path.join(outDir, `${dirName}_u${u.toFixed(2)}.png`);
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
    // settle: > jumpAir + jumpCd of sim since the last hop, then reset the mark
    await page.evaluate(({ GK_X, GK_Z, heading }) => {
      const S = window.__STRIKER__;
      S.setPaused(false); S.clearControls();
      S.simulate(1.05);                       // jump cooldown (0.55 + 0.45) expires
      S.teleportPlayer(1, GK_X, GK_Z, heading);
      S.simulate(0.02);
      S.setPaused(true);
    }, { GK_X, GK_Z, heading: setup.heading });

    // hop
    await page.evaluate(() => {
      const S = window.__STRIKER__;
      S.setPaused(false); S.clearControls();
      S.setControls({ jump: true }); S.simulate(1 / 120); S.clearControls();
      S.setPaused(true);
    });
    await step(11);                            // -> jumpT ~= 0.10 s
    const a = await stat1();
    if (a.jumpT > 0.5) { console.log('  hop missed (jumpT=' + a.jumpT + '), retry'); continue; }

    // dive: E = right, Q = left
    await page.evaluate((s) => {
      const S = window.__STRIKER__;
      S.setPaused(false);
      S.setControls(s > 0 ? { tackle: true } : { flick: true });
      S.simulate(1 / 120);
      S.clearControls();
      S.setPaused(true);
    }, side);
    const d0 = (await stat1()).diveT;
    if (d0 > 0.05) { console.log('  dive missed (diveT=' + d0 + '), retry'); continue; }

    // walk to the exact pose clock. The trigger step already advanced diveT by
    // exactly one 1/120 s physics step, so count from there instead of trusting
    // stats() (which rounds diveT to 2 decimals).
    const target = u * DUR;
    await step(Math.max(0, Math.round(target * 120) - 1));
    const p = await stat1();
    if (Math.abs(p.diveT - target) > 0.02) { console.log('  overshoot ' + p.diveT + ' vs ' + target + ', retry'); continue; }

    if (!(await shoot(file))) { console.log('  could not present a frame, retry'); continue; }
    const rec = {
      dir: dirName, side, u, file: path.relative(root, file).replace(/\\/g, '/'),
      diveT: +p.diveT.toFixed(3), uActual: +(p.diveT / DUR).toFixed(3), jumpT: +a.jumpT.toFixed(3),
      bodyX: p.x, bodyZ: p.z, speed: p.speed,
    };
    console.log('SHOT', rec.file, 'diveT=' + rec.diveT, 'u=' + rec.uActual, 'jumpT=' + rec.jumpT,
      'x=' + p.x.toFixed(2), 'z=' + p.z.toFixed(2));
    return rec;
    } catch (e) {
      // a concurrent edit elsewhere in src/ makes Vite reload the page: the
      // execution context dies mid-sample, so rebuild the world and try again
      console.log('  context lost (' + String(e).split('\n')[0].slice(0, 90) + '), rebooting');
      setup = await setupWorld();
    }
  }
  return null;
}

for (const dirName of DIRS) {
  const side = dirName === 'right' ? 1 : -1;
  for (const u of US) {
    const rec = await captureSample(dirName, side, u);
    if (rec) frames.push(rec); else console.log('FAILED', dirName, u);
  }
}

// ---- one full dive sampled at 120 Hz: body travel + hop, for the report ----
async function measureTravel(heading) {
  return page.evaluate(async ({ GK_X, GK_Z, heading, DUR }) => {
  const S = window.__STRIKER__;
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  S.setPaused(false); S.clearControls();
  S.teleportPlayer(1, GK_X, GK_Z, heading); S.simulate(0.02); S.setPaused(true);
  for (let i = 0; i < 70; i++) { S.setPaused(false); S.simulate(1 / 120); S.setPaused(true); }
  S.setPaused(false);
  S.setControls({ jump: true }); S.simulate(1 / 120); S.clearControls(); S.setPaused(true);
  for (let i = 0; i < 11; i++) { S.setPaused(false); S.simulate(1 / 120); S.setPaused(true); }
  const z0 = S.stats().players[1].z, x0 = S.stats().players[1].x;
  S.setPaused(false);
  S.setControls({ tackle: true }); S.simulate(1 / 120); S.clearControls(); S.setPaused(true);
  const samples = [];
  for (let i = 0; i < 90; i++) {
    S.setPaused(false); S.simulate(1 / 120); S.setPaused(true);
    const p = S.stats().players[1];
    samples.push([+p.diveT.toFixed(3), +p.x.toFixed(3), +p.z.toFixed(3), +p.speed.toFixed(2)]);
  }
  const dz = Math.max(...samples.map((s) => Math.abs(s[2] - z0)));
  const dx = Math.max(...samples.map((s) => Math.abs(s[1] - x0)));
    return { x0, z0, samples: samples.filter((s) => s[0] <= DUR + 1e-6), maxAbsDx: +dx.toFixed(3), maxAbsDz: +dz.toFixed(3) };
  }, { GK_X, GK_Z, heading, DUR });
}
let travel;
for (let i = 0; i < 3; i++) {
  try { setup = await setupWorld(); travel = await measureTravel(setup.heading); break; }
  catch (e) { console.log('  travel failed (' + String(e).split('\n')[0].slice(0, 90) + '), retry'); }
}
if (!travel) travel = { x0: 0, z0: 0, maxAbsDx: 0, maxAbsDz: 0, samples: [] };

// ---- README ---------------------------------------------------------------
const lines = [];
lines.push('GK SIDE DIVE — six authored moments, both directions');
lines.push('===================================================');
lines.push('');
lines.push('Source: real game at /?seed=2247&role=keeper (human = player 1, keeper BRAM).');
lines.push('Each frame is a FRESH hop (Space) and a FRESH dive (Q = left, E = right) that is');
lines.push('stepped to the requested diveT with __STRIKER__.simulate() and then frozen with');
lines.push('setPaused(true) before the screenshot. No frame was rendered from the rig lab.');
lines.push('');
lines.push(`Camera: setCameraPreset('chase') (the 6 m chase rig) orbited 180 deg so it stands`);
lines.push(`on the pitch side of the keeper; keeper at x=${GK_X}, z=${GK_Z}, heading=${setup.heading} rad.`);
lines.push(`Viewport ${W}x${H} @${DPR}x${CLIP ? `, clipped to ${CLIP.width}x${CLIP.height} at ${CLIP.x},${CLIP.y} (CSS px)` : ''}.`);
lines.push('The 2D HUD canvas is hidden for these frames so the paused plate does not cover the body.');
lines.push('');
lines.push('u      phase      file                                   diveT   jumpT   body x     body z');
for (const f of frames) {
  const phase = f.u <= 0.14 ? 'LOAD    ' : f.u <= 0.42 ? 'LAUNCH  ' : f.u <= 0.62 ? 'AIRBORNE' : f.u <= 0.86 ? 'LAND    ' : 'RECOVER ';
  lines.push(`${f.u.toFixed(2)}   ${phase}   ${f.file.padEnd(38)} ${f.diveT.toFixed(3)}   ${f.jumpT.toFixed(3)}   ${f.bodyX.toFixed(2).padStart(6)}     ${f.bodyZ.toFixed(2).padStart(6)}`);
}
lines.push('');
lines.push(`One full dive, sampled at 120 Hz: the body travels ${travel.maxAbsDz.toFixed(2)} m in z and ${travel.maxAbsDx.toFixed(2)} m in x`);
lines.push('(the sim applies a 11 m/s lateral impulse out of the hop; the pose adds its own');
lines.push('lateral hip slide on top of that). Per-frame pose numbers: harness/dive-measure.mjs');
lines.push('-> shots/dive/dive-measure.json.');
writeFileSync(path.join(outDir, 'README.txt'), lines.join('\n'));
console.log('\nTRAVEL', JSON.stringify({ x0: travel.x0, z0: travel.z0, maxAbsDx: travel.maxAbsDx, maxAbsDz: travel.maxAbsDz, samples: travel.samples.length }));
console.log('OUT', outDir, frames.length, 'frames');
await browser.close();
