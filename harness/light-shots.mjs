// Lighting / cel-shading captures for task-4.
// Usage: node harness/light-shots.mjs [label]   (default label: "after")
// Saves shots/game/light-<label>-{chase,broadcast,closeup}.png at 1280x720
// plus shots/game/light-<label>-closeup2x.png (1100x900 @2x) for detail.
// HMR-safe: every shot carries its own complete staging, and retries after a
// hot reload from a parallel edit.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const label = process.argv[2] ?? 'after';
const base = process.env.STRIKER_URL ?? 'http://127.0.0.1:5173';
const out = 'shots/game';
mkdirSync(out, { recursive: true });

const b = await chromium.launch({
  headless: true,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
const errors = [];
const wire = (page, tag = '') => {
  page.on('pageerror', (e) => { errors.push('PAGEERROR' + tag + ' ' + String(e).slice(0, 500)); });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('[console.error' + tag + '] ' + m.text().slice(0, 500));
  });
};

const CHASE_STAGE = () => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.simulate(6);
  // camera preset AFTER the sim so the snap lands on live play (not the
  // kickoff swoop); the rAF loop is released below so the camera settles.
  S.setCameraPreset('chase');
  S.setPaused(false);
};
const BROADCAST_STAGE = () => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.simulate(6);
  S.setCameraPreset('broadcast');
  S.setPaused(false);
};
const CLOSEUP_STAGE = () => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.clearControls();
  S.teleportPlayer(0, -6, 0, Math.PI / 2); S.giveBall(0);
  S.teleportPlayer(2, 2, 4, Math.PI / 2); S.teleportPlayer(3, -14, -6, 0);
  S.teleportPlayer(1, -60, 0, 0);
  S.teleportPlayer(4, 30, 14, 0); S.teleportPlayer(5, 30, -14, 0);
  S.teleportPlayer(6, 20, 22, 0); S.teleportPlayer(7, 20, -22, 0);
  S.simulate(0.6);
  S.setCameraPreset('chase');
  // one rendered frame applies the snap and lands the camera behind the
  // human; scripted mode then freezes the scene without the pause overlay.
  S.simulate(0.05);
};
// Front/side-on character lineup: opponents and team-mates face the chase
// camera close to the human so faces, kit shadows and both rims are readable.
const LINEUP_STAGE = () => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.clearControls();
  S.setTime(285);
  S.teleportPlayer(0, -6, 0, Math.PI / 2); S.giveBall(0);
  S.teleportPlayer(5, -3.0, 1.6, -Math.PI / 2);
  S.teleportPlayer(6, -2.8, -1.6, -Math.PI / 2 + 0.5);
  S.teleportPlayer(2, -2.5, 3.9, -Math.PI / 2 - 0.35);
  S.teleportPlayer(3, -2.5, -3.9, -Math.PI / 2 + 0.35);
  S.teleportPlayer(1, -60, 0, 0); S.teleportPlayer(4, 30, 14, 0); S.teleportPlayer(7, 30, -14, 0);
  S.simulate(0.28);
  S.setCameraPreset('chase');
  S.simulate(0.05);
};

async function openPage(viewport, dsf = 1) {
  const p = await b.newPage({ viewport, deviceScaleFactor: dsf });
  wire(p, dsf > 1 ? '(2x)' : '');
  await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
  await p.waitForTimeout(700);
  return p;
}

async function shoot(page, path, stage, { settle = 1500, release = true } = {}) {
  let lastErr = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
      await page.waitForTimeout(attempt === 0 ? 150 : 900);
      await page.evaluate(stage);
      // simulate() leaves the rAF loop scripted/frozen; release it so the
      // camera rig (kickoff swoop / spring) can settle before the capture.
      if (release) await page.evaluate(() => window.__STRIKER__.release?.());
      await page.waitForTimeout(settle);
      await page.screenshot({ path });
      return;
    } catch (e) {
      lastErr = String(e).slice(0, 160);
      console.log('retry', path, lastErr);
      await page.waitForTimeout(1500);
    }
  }
  throw new Error(`shot failed: ${path} (${lastErr})`);
}

// ── page 1: gameplay chase + broadcast ──────────────────────────────────────
const p1 = await openPage({ width: 1280, height: 720 });
await shoot(p1, `${out}/light-${label}-chase.png`, CHASE_STAGE, { settle: 900 });
await shoot(p1, `${out}/light-${label}-broadcast.png`, BROADCAST_STAGE, { settle: 900 });
await p1.close();

// ── page 2: staged character closeup (chase camera) + 2x detail ─────────────
const p2 = await openPage({ width: 1280, height: 720 });
await shoot(p2, `${out}/light-${label}-closeup.png`, CLOSEUP_STAGE, { settle: 450, release: false });
await shoot(p2, `${out}/light-${label}-lineup.png`, LINEUP_STAGE, { settle: 450, release: false });
await p2.close();

const p3 = await openPage({ width: 1100, height: 900 }, 2);
await shoot(p3, `${out}/light-${label}-closeup2x.png`, CLOSEUP_STAGE, { settle: 450, release: false });
await shoot(p3, `${out}/light-${label}-lineup2x.png`, LINEUP_STAGE, { settle: 450, release: false });
await p3.close();

// ── cheap render-cost probe: count rAF frames over 1.5 s while playing ──────
const p4 = await openPage({ width: 1280, height: 720 });
const perf = await p4.evaluate(async () => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.simulate(0.2);
  S.setCameraPreset('chase');
  S.setPaused(false);
  S.release(); // let the real render loop run (simulate() leaves it scripted)
  await new Promise((r) => setTimeout(r, 600));
  let frames = 0;
  const t0 = performance.now();
  await new Promise((resolve) => {
    const tick = () => { frames++; if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else resolve(); };
    requestAnimationFrame(tick);
  });
  const dt = (performance.now() - t0) / 1000;
  const st = S.stats();
  return {
    rafFps: +(frames / dt).toFixed(1),
    gameFps: st.fps,
    draws: st.draws,
    tris: st.tris,
    frames,
    seconds: +dt.toFixed(2),
  };
});
await p4.close();

console.log(JSON.stringify({
  label,
  shots: ['chase', 'broadcast', 'closeup', 'lineup', 'closeup2x', 'lineup2x'].map((s) => `${out}/light-${label}-${s}.png`),
  perf,
  errors,
}, null, 2));
await b.close();
if (errors.length) process.exitCode = 1;
