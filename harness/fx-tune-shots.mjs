// FX tuning verification (fx-tuner): captures the reviewed moments after the
// P1-5 / P1-6 / P1-7 / P1-12 FX pass.
//   fxt-sprint.png / fxt-sprint-b.png  — real-time sprint, chase camera
//   fxt-dodge.png                      — dodge activation (one thin gold accent ring)
//   fxt-charged-shot.png / -b.png      — charged kick ribbon at ~0.15 s / ~0.28 s
//   fxt-goal.png / -b.png / -c.png     — goal at ~0.1 / ~0.4 / ~0.75 s
//   fxt-snow-chase.png                 — calm chase frame for the snowfall read
// Usage: node harness/fx-tune-shots.mjs [--only=sprint,dodge,shot,goal,snow]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const onlyArg = process.argv.find(a => a.startsWith('--only='))?.split('=')[1] ?? null;
const only = onlyArg ? onlyArg.split(',') : null;
const want = (k) => !only || only.includes(k);
const base = process.argv.find(a => a.startsWith('--url='))?.split('=').slice(1).join('=') ?? 'http://127.0.0.1:5173';
mkdirSync('shots/game', { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(120000);
page.on('pageerror', e => console.log('[pageerror]', String(e).slice(0, 300)));

async function ensureReady() {
  await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 90000 });
  const ok = await page.evaluate(() => !!window.__FX_INIT__);
  if (!ok) {
    await page.evaluate(() => {
      const S = window.__STRIKER__;
      S.menu.close();
      S.setPhase('play');
      S.setTime(280);
      S.setPaused(false);
      S.clearControls();
      S.setCameraPreset('chase');
      const ob = document.getElementById('onboard'); if (ob) ob.classList.add('hidden');
      window.__FX_INIT__ = true;
    });
  }
}

async function snap(name) {
  const out = `shots/game/${name}.png`;
  await page.screenshot({ path: out, timeout: 90000 });
  const st = await page.evaluate(() => {
    const s = window.__STRIKER__.stats();
    return { phase: s.phase, fps: s.fps, dpr: s.dpr, cam: s.camera, score: s.score, aim: s.aim };
  });
  console.log('shot', out, JSON.stringify(st));
}

async function run(name, fn) {
  if (!want(name)) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    try { await ensureReady(); await fn(); return; }
    catch (err) {
      console.log(`[retry ${attempt + 1}] ${name}: ${String(err).split('\n')[0].slice(0, 200)}`);
      await page.waitForTimeout(1500);
    }
  }
  throw new Error('fx-tune-shots: ' + name + ' failed');
}

await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await ensureReady();

// ── 1. real-time sprint: the actual rAF loop drives the stride puffs ─────────
if (want('sprint')) await run('sprint', async () => {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.clearControls();
    S.setPaused(false);
    S.setTime(280);
    S.setScore(0, 0);
    const st = S.stats().players;
    const spots = [[12, 9], [16, 18], [30, 14], [34, 22], [-8, 12], [16, -9], [24, -14], [-20, 4]];
    let k = 0;
    for (const p of st) {
      if (p.id === 0) continue;
      const s = spots[k++ % spots.length];
      S.teleportPlayer(p.id, s[0], s[1], Math.PI / 2);
    }
    S.teleportPlayer(0, 4, 2, Math.PI / 2);
    S.giveBall(0);
    S.setCameraPreset('chase');
    S.setControls({ moveX: 1, moveZ: 0, sprint: true });
    S.simulate(0.9);
    S.release();
  });
  await page.waitForTimeout(1700);
  await snap('fxt-sprint');
  await page.waitForTimeout(220);
  await snap('fxt-sprint-b');
  await page.evaluate(() => { window.__STRIKER__.clearControls(); window.__STRIKER__.release(); });
});

// ── 2. dodge activation: one thin gold accent ring, not a second thick hoop ──
if (want('dodge')) await run('dodge', async () => {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.clearControls();
    S.setPaused(false);
    S.setTime(280);
    S.setScore(0, 0);
    const st = S.stats().players;
    let k = 0;
    for (const p of st) {
      if (p.id === 0) continue;
      S.teleportPlayer(p.id, 30 + k * 4, 16 - (k % 2) * 5, Math.PI / 2);
      k++;
    }
    S.teleportPlayer(0, 12, 0, Math.PI / 2);
    S.giveBall(0);
    S.setCameraPreset('chase');
    S.setControls({ moveX: 0.0, moveZ: 0, sprint: false });
    S.simulate(0.55);
    S.shieldPlayer(0, 1.2);
    for (let i = 0; i < 8; i++) S.simulate(1 / 60);   // ~0.13 s into the dodge
  });
  await snap('fxt-dodge');
  await page.evaluate(() => { window.__STRIKER__.clearControls(); });
});

// ── 3. charged shot: full LMB charge, release, ribbon at 0.15 s and 0.28 s ───
if (want('shot')) await run('shot', async () => {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.clearControls();
    S.setPaused(false);
    S.setTime(280);
    S.setScore(0, 0);
    const st = S.stats().players;
    const spots = [[30, 24], [36, -20], [44, 20], [48, -22], [56, 26], [60, -24], [68.4, -10]];
    let k = 0;
    for (const p of st) {
      if (p.id === 0) continue;
      const s = spots[k++ % spots.length];
      S.teleportPlayer(p.id, s[0], s[1], Math.PI / 2);
    }
    S.teleportPlayer(0, 22, 1.0, Math.PI / 2);
    S.giveBall(0);
    S.setCameraPreset('chase');
    S.setControls({ moveX: 0, moveZ: 0, kickHeld: true });
    S.simulate(0.85);                                   // full charge
    S.setControls({ moveX: 0, moveZ: 0, kickHeld: false, kickReleased: true });
    // The shot has a 0.105 s windup: the ball leaves (and kickBurst fires) at
    // contact, so time the captures from the velocity jump, not from release.
    let contact = -1;
    for (let i = 0; i < 24; i++) {
      S.simulate(1 / 60);
      if (i === 0) S.setControls({ moveX: 0, moveZ: 0, kickHeld: false, kickReleased: false });
      const b = S.stats().ball;
      if (Math.hypot(b.vx, b.vy, b.vz) > 10) { contact = i; break; }
    }
    window.__SHOT_CONTACT__ = contact;
    for (let i = 0; i < 5; i++) S.simulate(1 / 60);     // ~0.10 s after contact
  });
  console.log('shot-contact-step', await page.evaluate(() => window.__SHOT_CONTACT__));
  await snap('fxt-charged-shot');
  await page.evaluate(() => { const S = window.__STRIKER__; for (let i = 0; i < 6; i++) S.simulate(1 / 60); });  // ~0.20 s
  await snap('fxt-charged-shot-b');
  await page.evaluate(() => { window.__STRIKER__.clearControls(); });
});

// ── 3b. cool pass: the shared slim ribbon on its white-blue (non-hot) path ───
if (want('pass')) await run('pass', async () => {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.clearControls();
    S.setPaused(false);
    S.setTime(280);
    S.setScore(0, 0);
    const st = S.stats().players;
    const spots = [[34, 2], [40, -6], [44, 20], [48, -22], [56, 26], [60, -24], [68.4, -10]];
    let k = 0;
    for (const p of st) {
      if (p.id === 0) continue;
      const s = spots[k++ % spots.length];
      S.teleportPlayer(p.id, s[0], s[1], Math.PI / 2);
    }
    S.teleportPlayer(0, 22, 1.0, Math.PI / 2);
    S.giveBall(0);
    S.setCameraPreset('chase');
    S.setControls({ moveX: 0, moveZ: 0 });
    S.simulate(0.35);
    S.setControls({ moveX: 0, moveZ: 0, pass: true });
    S.simulate(1 / 60);
    S.setControls({ moveX: 0, moveZ: 0, pass: false });
    for (let i = 0; i < 9; i++) S.simulate(1 / 60);     // ~0.15 s of flight
  });
  await snap('fxt-pass');
  await page.evaluate(() => { window.__STRIKER__.clearControls(); });
});

// ── 4. goal moment: real charged strike into the +X goal, then 0.1/0.4/0.75 s ─
if (want('goal')) await run('goal', async () => {
  const info = await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.clearControls();
    S.setPaused(false);
    S.setTime(280);
    S.setScore(0, 0);
    const st = S.stats().players;
    const gk = st.find(p => p.team === 1 && p.role === 'gk');
    const spots = [[30, 22], [34, -20], [46, 26], [48, -22], [58, 18], [57, -16]];
    let k = 0;
    for (const p of st) {
      if (p.id === 0) continue;
      if (gk && p.id === gk.id) { S.teleportPlayer(p.id, 68.4, -6.4, 0); S.stunPlayer(p.id); continue; }
      const s = spots[k++ % spots.length];
      S.teleportPlayer(p.id, s[0], s[1], Math.PI / 2);
    }
    S.teleportPlayer(0, 60.4, 1.2, Math.PI / 2);
    S.giveBall(0);
    S.setCameraPreset('chase');
    S.setControls({ moveX: 0, moveZ: 0, kickHeld: true });
    S.simulate(0.42);                                   // ~half charge: ~22 m/s, on target
    S.setControls({ moveX: 0, moveZ: 0, kickHeld: false, kickReleased: true });
    S.simulate(1 / 60);
    S.setControls({ moveX: 0, moveZ: 0, kickHeld: false, kickReleased: false });
    let steps = 0; let phase = '';
    for (; steps < 90; steps++) {
      S.simulate(1 / 60);
      phase = S.stats().phase;
      if (phase === 'goal') break;
    }
    let fallback = false;
    if (phase !== 'goal') {
      // deterministic fallback: roll the ball over the line from 6 m out
      fallback = true;
      const g2 = st.find(p => p.team === 1 && p.role === 'gk');
      if (g2) S.teleportPlayer(g2.id, 68.4, -3.2, -Math.PI / 2);
      S.teleportBall(64, 0.6, 2.8, 22, 3, 0);
      for (let i = 0; i < 40; i++) { S.simulate(1 / 60); phase = S.stats().phase; if (phase === 'goal') break; }
    }
    const s = S.stats();
    window.__GOAL_STATS__ = { steps, fallback, phase, score: s.score, ball: s.ball, cam: s.camera };
    return window.__GOAL_STATS__;
  });
  console.log('goal-stats', JSON.stringify(info));
  // 5 more 60 Hz steps ≈ 0.1 s after the goal frame (fx age ≈ 0.1 s too)
  await page.evaluate(() => { const S = window.__STRIKER__; for (let i = 0; i < 5; i++) S.simulate(1 / 60); });
  await snap('fxt-goal');
  await page.evaluate(() => { const S = window.__STRIKER__; for (let i = 0; i < 18; i++) S.simulate(1 / 60); });
  await snap('fxt-goal-b');
  await page.evaluate(() => { const S = window.__STRIKER__; for (let i = 0; i < 22; i++) S.simulate(1 / 60); });
  await snap('fxt-goal-c');
  await page.evaluate(() => { window.__STRIKER__.clearControls(); });
});

// ── 5. calm chase frame: snowfall read with no sprint puffs / kick FX ────────
if (want('snow')) await run('snow', async () => {
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.clearControls();
    S.reset();                 // clears any leftover goal confetti / puffs from the earlier shot
    S.setPaused(false);
    S.setPhase('play');
    S.setTime(280);
    S.setScore(0, 0);
    for (let i = 0; i < 8; i++) S.teleportPlayer(i, 18 + i * 3.5, 20 - (i % 3) * 6, Math.PI / 2);
    S.teleportPlayer(0, -2, 1, Math.PI / 2);
    S.teleportBall(-22, 0.22, 10, 0, 0, 0);
    S.setCameraPreset('chase');
    S.clearControls();
    S.simulate(0.4);
    S.release();
  });
  await page.waitForTimeout(1500);
  await snap('fxt-snow-chase');
  await page.evaluate(() => { window.__STRIKER__.clearControls(); });
});

await browser.close();
console.log('fx-tune-shots done');
