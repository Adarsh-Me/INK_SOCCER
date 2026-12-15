// Perf-optimizer measurement harness (temporary, owned by perf-optimizer).
// Deterministic: requestAnimationFrame is suspended until the end of the run so
// `elapsed` stays 0 and every simulate() call renders an exact, comparable frame.
//
// Usage: node harness/_perf-optimizer.mjs --tag=before [--gpu=swift|hw] [--profile=1] [--frames=16]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = /^--([^=]+)=(.*)$/.exec(a);
  return m ? [m[1], m[2]] : [a.replace(/^--/, ''), '1'];
}));
const tag = args.tag ?? 'run';
const gpu = args.gpu ?? 'swift';
const profileOn = args.profile === '1';
const frames = Number(args.frames ?? 16);
const base = args.url ?? 'http://127.0.0.1:5173';
const outDir = 'shots/game';
const jsonDir = 'shots/perf';
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(jsonDir, { recursive: true });

const launchArgs = gpu === 'hw'
  ? ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ headless: true, args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

await page.addInitScript(() => {
  // Suspend rAF so the scripted `simulate()` calls own `elapsed` completely.
  const realRaf = window.requestAnimationFrame.bind(window);
  const q = [];
  let id = 0;
  window.__realRaf = realRaf;
  window.requestAnimationFrame = (cb) => { q.push(cb); return ++id; };
  window.cancelAnimationFrame = () => {};
  window.__resumeRaf = () => { const list = q.splice(0); for (const cb of list) realRaf(cb); };

  // Canvas2D call counters (per-frame cost evidence).
  const P = CanvasRenderingContext2D.prototype;
  const counts = {};
  window.__c2 = { counts, reset() { for (const k of Object.keys(counts)) delete counts[k]; } };
  for (const n of ['measureText', 'fillText', 'strokeText', 'save', 'restore', 'clip', 'fill', 'stroke',
    'clearRect', 'createLinearGradient', 'createRadialGradient', 'drawImage', 'setTransform']) {
    const orig = P[n];
    if (typeof orig !== 'function') continue;
    P[n] = function (...a) { counts[n] = (counts[n] || 0) + 1; return orig.apply(this, a); };
  }
});

const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text().slice(0, 300)); });

await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle', timeout: 90000 });
// NOTE: polling must be time-based — Playwright's default 'raf' polling would
// never fire because this harness intentionally suspends requestAnimationFrame.
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 90000, polling: 100 });
await page.evaluate(async () => {
  try {
    await document.fonts.load('800 20px "InkPixel"');
    await document.fonts.load('800 20px "InkDisplay"');
    await document.fonts.ready;
  } catch { /* ignore */ }
});

// Patch the real Hud instance's render for direct HUD timing, and capture its
// Canvas2D call counts without touching app state.
await page.evaluate(async () => {
  // Vite appends ?t=<mtime> to hot modules, so the app's Hud class lives under
  // the exact URL it fetched. Import that same URL to patch the live prototype.
  const urls = performance.getEntriesByType('resource').map((e) => e.name)
    .filter((u) => /\/src\/ui\/hud\.ts(\?|$)/.test(u));
  let mod = null;
  for (const u of urls) {
    try { const m = await import(u); if (m.Hud?.prototype?.render) { mod = m; break; } } catch { /* try next */ }
  }
  if (!mod) mod = await import('/src/ui/hud.ts');
  if (!window.__hudPatched && mod.Hud?.prototype?.render) {
    const orig = mod.Hud.prototype.render;
    window.__hudTimes = [];
    mod.Hud.prototype.render = function (...a) {
      const t0 = performance.now();
      const r = orig.apply(this, a);
      window.__hudTimes.push(performance.now() - t0);
      return r;
    };
    window.__hudPatched = true;
  }
});

const cdp = await page.context().newCDPSession(page);
const prof = { enabled: false };
async function profileStart() {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
  prof.enabled = true;
}
async function profileStop() {
  const { profile } = await cdp.send('Profiler.stop');
  prof.enabled = false;
  return profile;
}
function aggregate(profile) {
  const byId = new Map();
  for (const n of profile.nodes) byId.set(n.id, n);
  const self = new Map();
  let total = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const id = profile.samples[i];
    const dt = profile.timeDeltas[i] ?? 0;
    const n = byId.get(id);
    if (!n) continue;
    const cf = n.callFrame;
    const key = cf.url ? cf.url.replace(/^https?:\/\/[^/]+/, '') + ' :: ' + (cf.functionName || '(anonymous)') : (cf.functionName || '(native)');
    self.set(key, (self.get(key) ?? 0) + dt);
    total += dt;
  }
  const rows = [...self.entries()].sort((a, b) => b[1] - a[1]);
  const group = (pred) => rows.filter(([k]) => pred(k)).reduce((s, [, v]) => s + v, 0);
  const ms = (v) => +(v / 1000).toFixed(3);
  const idle = group((k) => k === '(program)' || k === '(idle)' || k === '(garbage collector)');
  const summary = {
    totalMs: ms(total),
    busyMs: ms(total - idle),
    measureTextMs: ms(group((k) => k === 'measureText')),
    fillTextMs: ms(group((k) => k === 'fillText')),
    strokeTextMs: ms(group((k) => k === 'strokeText')),
    hudFileMs: ms(group((k) => k.startsWith('/src/ui/hud.ts'))),
    threeMs: ms(group((k) => k.includes('/node_modules/.vite/deps/three') || k.includes('three.module'))),
    weatherMs: ms(group((k) => k.startsWith('/src/world/weather.ts'))),
    playersMs: ms(group((k) => k.startsWith('/src/players/'))),
    mainMs: ms(group((k) => k.startsWith('/src/main.ts'))),
    top: rows.slice(0, 30).map(([k, v]) => ({ fn: k, ms: ms(v) })),
  };
  return summary;
}

async function evalStats() {
  return page.evaluate(() => {
    const S = window.__STRIKER__;
    const s = S.stats();
    const cam = s.camera;
    return {
      draws: s.draws, tris: s.tris, phase: s.phase, cameraMode: s.cameraMode,
      camera: cam,
      dists: s.players.map((p) => +Math.hypot(p.x - cam.x, 0.9 - cam.y, p.z - cam.z).toFixed(2)),
      playerPos: s.players.map((p) => [p.x, p.z]),
      ball: s.ball,
    };
  });
}
async function oneFrameCounts() {
  return page.evaluate(() => {
    window.__c2.reset();
    window.__hudTimes.length = 0;
    window.__STRIKER__.simulate(0.016);
    const c = { ...window.__c2.counts };
    const ht = window.__hudTimes.slice();
    return { c2: c, hudMs: ht.map((v) => +v.toFixed(3)) };
  });
}
async function shot(name) {
  const p = path.join(outDir, `perf-${tag}-${name}.png`);
  await page.screenshot({ path: p, animations: 'disabled' });
  return p;
}

const out = { tag, gpu, viewport: '1280x720', frames, screenshots: {}, phases: {}, hud: {}, profile: null };
let webglInfo = null;

// Remove the boot overlay (rAF is suspended so its 'gone' class is never added).
await page.evaluate(() => { document.getElementById('boot')?.classList.add('gone'); });

// ── menu: home hero + kit showcase (close-up; details must stay visible) ─────
await page.evaluate(() => { window.__STRIKER__.menu.open('home'); window.__STRIKER__.simulate(0.06); });
await page.waitForTimeout(350);
out.screenshots.menuHome = await shot('menu-home');
out.phases.menuHome = await evalStats();
await page.evaluate(() => { window.__STRIKER__.menu.open('kit'); window.__STRIKER__.simulate(0.06); });
await page.waitForTimeout(350);
out.screenshots.menuKit = await shot('menu-kit');
out.phases.menuKit = await evalStats();

// ── play / chase ────────────────────────────────────────────────────────────
await page.evaluate(() => { window.__STRIKER__.menu.close(); window.__STRIKER__.setPhase('play'); window.__STRIKER__.simulate(6); });
await page.waitForTimeout(200);
out.phases.chase = await evalStats();
out.screenshots.chase = await shot('chase');
out.hud.chase = await oneFrameCounts();

// ── play / broadcast ────────────────────────────────────────────────────────
await page.evaluate(() => { window.__STRIKER__.setCameraPreset('broadcast'); window.__STRIKER__.simulate(1.2); window.__STRIKER__.simulate(0.05); });
await page.waitForTimeout(200);
out.phases.broadcast = await evalStats();
out.screenshots.broadcast = await shot('broadcast');
out.hud.broadcast = await oneFrameCounts();

// ── topdown (far aerial; all details should be LOD-ed out) ──────────────────
await page.evaluate(() => { window.__STRIKER__.setCameraPreset('topdown'); window.__STRIKER__.simulate(0.6); window.__STRIKER__.simulate(0.05); });
await page.waitForTimeout(200);
out.phases.topdown = await evalStats();
out.screenshots.topdown = await shot('topdown');

// ── back to chase, then JS profile N scripted frames ─────────────────────────
await page.evaluate(() => { window.__STRIKER__.setCameraPreset('chase'); window.__STRIKER__.simulate(1.2); window.__STRIKER__.simulate(0.05); });
out.phases.chaseSettled = await evalStats();
if (profileOn) {
  await profileStart();
  const wall0 = Date.now();
  await page.evaluate((n) => { const S = window.__STRIKER__; for (let i = 0; i < n; i++) S.simulate(0.016); }, frames);
  out.profileWallMs = Date.now() - wall0;
  const raw = await profileStop();
  out.profile = aggregate(raw);
  out.profile.frames = frames;
}
out.hud.chaseHudMs = await page.evaluate(() => {
  window.__hudTimes.length = 0;
  const S = window.__STRIKER__;
  for (let i = 0; i < 5; i++) S.simulate(0.016);
  return window.__hudTimes.map((v) => +v.toFixed(3));
});

// renderer identity (for the report: confirm swift vs hardware path)
webglInfo = await page.evaluate(() => {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  } catch (e) { return 'n/a: ' + e; }
});
out.webglRenderer = webglInfo;
out.pageErrors = errors;

const jp = path.join(jsonDir, `perf-optimizer-${tag}.json`);
fs.writeFileSync(jp, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
console.log('wrote', jp);
await browser.close();
