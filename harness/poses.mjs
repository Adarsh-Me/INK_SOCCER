// In-game pose capture: drive the real match, freeze it on an exact frame with
// __STRIKER__.setPaused(), then screenshot. This is how the animation states are
// verified inside the game (the rig lab verifies them in isolation).
//
//   node harness/poses.mjs [--url=http://127.0.0.1:5173] [--out=shots/poses]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((s) => { const [k, v] = s.replace(/^--/, '').split('='); return [k, v ?? 'true']; }));
const base = args.url ?? 'http://127.0.0.1:5173';
const outDir = path.join(root, args.out ?? 'shots/poses');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 400)));
page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text().slice(0, 300)); });
await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });

/** set up a play state around the human player */
async function setup(opts = {}) {
  await page.evaluate((o) => {
    const S = window.__STRIKER__;
    S.setPaused(false);
    S.reset(); S.setPhase('play'); S.setTime(285);
    S.clearControls();
    S.setCameraPreset(o.preset || 'chase');
    S.teleportPlayer(0, o.x ?? -8, o.z ?? 0, o.h ?? Math.PI / 2);
    S.teleportPlayer(4, (o.x ?? -8) + 14, (o.z ?? 0) - 6, 0);
    S.teleportPlayer(5, (o.x ?? -8) + 20, (o.z ?? 0) + 8, 0);
    S.teleportPlayer(2, (o.x ?? -8) - 10, (o.z ?? 0) + 9, 0);
    if (o.ball) S.giveBall(0);
  }, opts);
}

async function shot(name, script, opts = {}) {
  await setup(opts);
  if (script) await page.evaluate(script);
  await page.evaluate(() => window.__STRIKER__.setPaused(true));
  await page.waitForTimeout(90);
  await page.screenshot({ path: path.join(outDir, name + '.png') });
  const st = await page.evaluate(() => window.__STRIKER__.stats());
  const p0 = st.players[0];
  const gk = st.players.find((q) => q.id === 4);
  console.log(`SHOT ${name.padEnd(16)} you: speed=${p0.speed} slide=${p0.slide} stun=${p0.stun} jump=${p0.jumpT}  gk4: x=${gk?.x} z=${gk?.z} jumpT=${gk?.jumpT} diveT=${gk?.diveT}  phase=${st.phase}`);
}

const S = (fn) => `(() => { const S = window.__STRIKER__; ${fn} })()`;

await shot('a_idle', S('S.simulate(0.6);'));
await shot('b_run', S('S.setControls({moveX:1,moveZ:0.15}); S.simulate(0.9);'), { ball: true });
await shot('c_sprint', S('S.setControls({moveX:1,moveZ:0.1,sprint:true}); S.simulate(1.1);'), { ball: true });

// slide chain: catch it early (Start), mid (Loop), late (Exit)
await shot('d_slide_start', S('S.setControls({moveX:1,moveZ:0,tackle:true}); S.simulate(0.09); S.clearControls();'));
await shot('e_slide_mid', S('S.setControls({moveX:1,moveZ:0,tackle:true}); S.simulate(0.30); S.clearControls();'));
await shot('f_slide_exit', S('S.setControls({moveX:1,moveZ:0,tackle:true}); S.simulate(0.64); S.clearControls();'));

// kick: charge then release, frozen at the swing
await shot('g_kick', S('S.setControls({moveX:0.3,moveZ:0,kickHeld:true}); S.simulate(0.75); S.setControls({moveX:0.3,moveZ:0,kickHeld:false,kickReleased:true}); S.simulate(0.11);'), { ball: true });
await shot('h_pass', S('S.setControls({moveX:0.2,moveZ:0,pass:true}); S.simulate(0.07);'), { ball: true });
await shot('i_charge', S('S.setControls({moveX:0,moveZ:0,kickHeld:true}); S.simulate(0.8);'), { ball: true });

// celebrate (goal phase, team 0 scored)
await shot('j_celebrate', S("S.setPhase('goal'); S.simulate(0.8);"), { ball: true });

// GK throw: give the keeper the ball in hands and let it wind up
await shot('k_gk_throw', S(`
    S.teleportPlayer(1, -33.4, 0, Math.PI/2);
    S.teleportPlayer(0, -18, 6, Math.PI/2);
    S.teleportPlayer(2, -24, -10, Math.PI/2);
    S.teleportBall(-33.4, 1.0, 0.4, 0, 0, 0);
    S.simulate(0.05);
  `), { preset: 'behindgoal' });

// GK jump: high ball toward the goal
await shot('l_gk_jump', S(`
    S.teleportPlayer(4, 68.4, 0, -Math.PI/2); // red keeper KOVAC (4v4 roster)
    S.teleportBall(60, 1.9, 0, 17, 2, 0);
    S.simulate(0.30);
  `), { preset: 'behindgoal' });

// GK dive
await shot('m_gk_dive', S(`
    S.teleportPlayer(4, 68.4, 0, -Math.PI/2); // red keeper KOVAC (4v4 roster)
    S.teleportBall(62, 1.1, 1.9, 15, 2.2, 1.2);
    S.simulate(0.34);
  `), { preset: 'behindgoal' });

// stun: a bot slides into the human
await shot('n_stun', S(`
    S.teleportPlayer(4, -6.2, 0, -Math.PI/2);
    S.giveBall(0);
    S.teleportPlayer(0, -6.5, 0, Math.PI/2);
    S.setControls({moveX:0,moveZ:0});
    S.simulate(0.45);
  `));

console.log('OUT', outDir);
await browser.close();
