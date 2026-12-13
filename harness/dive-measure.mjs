// Dive measurement — drives the REAL rig through the same PoseParams the game
// writes, at 60 Hz, and reports bone world positions for every u on both sides.
// No rendering, no sim: this isolates the pose from the match.
// Usage: node harness/dive-measure.mjs [--url=http://127.0.0.1:5173] [--out=shots/dive/dive-measure.json]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((s) => { const [k, v] = s.replace(/^--/, '').split('='); return [k, v ?? 'true']; }));
const base = args.url ?? 'http://127.0.0.1:5173';
const out = path.resolve(root, args.out ?? 'shots/dive/dive-measure.json');
const DUR = 0.72;

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 400)));
await page.goto(base + '/', { waitUntil: 'networkidle' });

const res = await page.evaluate(async ({ DUR }) => {
  const { createUalRig, loadCharacterTemplate } = await import('/src/players/ualRig.ts');
  const tpl = await loadCharacterTemplate('/src/players/assets/ual-mannequin.glb', '/src/players/assets/ual-locomotion.glb');
  const rig = createUalRig({ kit: 0x2b6fe4, shorts: 0x1d3fae, socks: 0x2b6fe4, skin: 0xf2c49b, hair: 0x2a1a12 }, tpl);
  const DT = 1 / 60;
  const BONES = ['pelvis', 'Head', 'hand_l', 'hand_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r', 'upperarm_l', 'upperarm_r'];
  function pose(u, side, jumpT = 9, noDive = false) {
    // step the pose clock from the load up to the sample, one 60 Hz frame at a
    // time, so the damped layer weights settle exactly like in the game
    const target = u * DUR;
    let sim = 0;
    let last = null;
    const steps = Math.max(1, Math.round(target / DT));
    for (let i = 0; i < steps; i++) {
      sim = Math.min(target, (i + 1) * DT);
      rig.setPose({
        dt: DT, simTime: sim, speed01: 0, runPhase: 0, sprint: false, charging: false,
        kickT: 9, sliding: false, stunned: false, celebrate: false, hasBall: false,
        idleT: sim, jumpT, diveT: noDive ? 9 : sim, diveDir: side, sprintBlend: 0,
        advance: 0, speedMps: 0, ready: false,
      });
      last = {};
      for (const b of BONES) { const q = rig.debugBoneWorld(b); if (q) last[b] = q.p.map((v) => +v.toFixed(4)); }
    }
    return { u: +(sim / DUR).toFixed(4), sim: +sim.toFixed(4), bones: last };
  }
  const US = [];
  for (let i = 0; i <= 20; i++) US.push(i / 20);
  const out = {};
  for (const side of [1, -1]) {
    out[side] = US.map((u) => pose(u, side));
  }
  // The base clip's own left/right symmetry: with diveT = 9 the only thing
  // posing the body is the Idle clip, which is the floor every mirror test hits.
  const neutral = pose(0.5, 1, 9, true);
  // extra fine sampling across the recovery, where the feet can dip
  const fine = [];
  for (let i = 86; i <= 100; i++) fine.push(pose(i / 100, 1).bones);
  return { right: out['1'], left: out['-1'], fine, neutral, dur: DUR };
}, { DUR });

// ---- report ---------------------------------------------------------------
const f = (n) => (Math.round(n * 1000) / 1000).toFixed(3);
const pick = (row, b) => (row.bones[b] ?? [0, 0, 0]);
const stat = (rows, b, i) => { const v = rows.map((r) => pick(r, b)[i]); return { min: Math.min(...v), max: Math.max(...v) }; };

console.log('\n=== HIP (pelvis) PATH, right dive (side = +1) ===');
console.log('u      pelvis x    pelvis y    pelvis z');
for (const r of res.right) console.log(f(r.u).padEnd(6), f(pick(r, 'pelvis')[0]).padEnd(11), f(pick(r, 'pelvis')[1]).padEnd(11), f(pick(r, 'pelvis')[2]));

const hipX = stat(res.right, 'pelvis', 0);
const hipY = stat(res.right, 'pelvis', 1);
const hipZ = stat(res.right, 'pelvis', 2);
console.log('\nhips lateral (x) displacement : ' + f(hipX.max - hipX.min) + ' m   [' + f(hipX.min) + ' .. ' + f(hipX.max) + ']');
console.log('hips vertical range           : ' + f(hipY.max - hipY.min) + ' m   [' + f(hipY.min) + ' .. ' + f(hipY.max) + ']');

let minY = { v: 9, bone: '', u: 0 };
let maxLat = { v: -9, bone: '', u: 0 };
for (const r of res.right) {
  for (const b of Object.keys(r.bones)) {
    if (r.bones[b][1] < minY.v) minY = { v: r.bones[b][1], bone: b, u: r.u };
    if (Math.abs(r.bones[b][0]) > maxLat.v) maxLat = { v: Math.abs(r.bones[b][0]), bone: b, u: r.u };
  }
}
console.log('lowest bone in the whole dive : ' + minY.bone + ' y=' + f(minY.v) + ' at u=' + f(minY.u));
console.log('max lateral reach             : ' + f(maxLat.v) + ' m (' + maxLat.bone + ') at u=' + f(maxLat.u));

const fineMin = res.fine.reduce((a, r) => Math.min(a, r.foot_r ? r.foot_r[1] : 9, r.foot_l ? r.foot_l[1] : 9), 9);
console.log('lowest ankle u 0.86..1.00     : y=' + f(fineMin));

console.log('\n=== MIRROR CHECK: pose(side=-1) must be pose(side=+1) reflected in x ===');
console.log('(a mirrored dive swaps the limb ROLES, so right<->left is the pairing)');
const nb = res.neutral.bones;
const nbResid = Math.abs(nb.foot_r[0] + nb.foot_l[0]) + Math.abs(nb.foot_r[1] - nb.foot_l[1]) + Math.abs(nb.foot_r[2] - nb.foot_l[2]);
console.log('floor from the base clip itself (Idle, no dive): foot_r vs foot_l = ' + f(nbResid) + ' m');
console.log('  idle foot_r=' + JSON.stringify(nb.foot_r) + ' foot_l=' + JSON.stringify(nb.foot_l));
console.log('  idle hand_r=' + JSON.stringify(nb.hand_r) + ' hand_l=' + JSON.stringify(nb.hand_l));
console.log('  idle ball_r=' + JSON.stringify(nb.ball_r) + ' ball_l=' + JSON.stringify(nb.ball_l));
const MAP = { pelvis: 'pelvis', Head: 'Head', hand_r: 'hand_l', hand_l: 'hand_r', foot_r: 'foot_l', foot_l: 'foot_r' };
let worst = 0, worstAt = '';
for (let i = 0; i < res.right.length; i++) {
  const R = res.right[i], L = res.left[i];
  for (const [rb, lb] of Object.entries(MAP)) {
    const rp = R.bones[rb], lp = L.bones[lb];
    if (!rp || !lp) continue;
    const d = Math.abs(rp[0] + lp[0]) + Math.abs(rp[1] - lp[1]) + Math.abs(rp[2] - lp[2]);
    if (d > worst) { worst = d; worstAt = rb + '(right) vs ' + lb + '(left) @u=' + f(R.u); }
  }
}
console.log('worst mirror residual         : ' + f(worst) + ' m (' + worstAt + ')');
console.log('\nraw pairs (x,y,z), right dive then left dive:');
for (const uu of [0.25, 0.44, 0.62, 0.80]) {
  const R = res.right.reduce((a, b) => Math.abs(b.u - uu) < Math.abs(a.u - uu) ? b : a);
  const L = res.left.reduce((a, b) => Math.abs(b.u - uu) < Math.abs(a.u - uu) ? b : a);
  const row = (n) => n + ' R' + JSON.stringify(R.bones[n]) + ' L' + JSON.stringify(L.bones[MAP[n]]);
  console.log('u=' + f(R.u), row('hand_r'), row('foot_r'), row('pelvis'));
}

console.log('\n=== POSE AT THE SIX CAPTURE MOMENTS (right dive) ===');
for (const uu of [0.08, 0.25, 0.45, 0.62, 0.80, 0.95]) {
  const r = res.right.reduce((a, b) => Math.abs(b.u - uu) < Math.abs(a.u - uu) ? b : a);
  const p = pick(r, 'pelvis'), h = pick(r, 'Head'), hl = pick(r, 'hand_l'), hr = pick(r, 'hand_r');
  const fl = pick(r, 'foot_l'), fr = pick(r, 'foot_r');
  console.log('u=' + f(r.u), '| pelvis y=' + f(p[1]), '| head y=' + f(h[1]), '| hands y=' + f(hl[1]) + '/' + f(hr[1]),
    '| feet y=' + f(fl[1]) + '/' + f(fr[1]), '| hips x=' + f(p[0]));
}

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(res, null, 1));
console.log('\nJSON ->', out);
await browser.close();
