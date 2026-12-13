/**
 * UAL2 RIG LAB — deterministic single-character pose viewer.
 *
 * One state per page load, driven by the same PoseParams the game writes, so
 * every entry of the animation table can be inspected and screenshotted
 * without the simulation getting in the way:
 *
 *   /rig-lab.html?state=slide&t=0.42&view=side
 *
 * The rig is re-created on load, then stepped at a fixed 1/60 s until the
 * requested clock is reached — identical to what the game does at 60 fps, so
 * the damped layer weights settle exactly the same way.
 *
 * window.__RIGLAB__ = { ready, states, shot(state, t, view), apply(state, t) }
 */
import * as THREE from 'three';
import { createUalRig, loadCharacterTemplate } from '../players/ualRig';
import type { PlayerRig, PoseParams } from '../players/rigTypes';
import { updateCelGlobals } from '../render/celMaterial';

const app = document.getElementById('app')!;
const label = document.getElementById('label')!;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x20222c);
const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);

// ---- ground + light -------------------------------------------------------
const groundMat = new THREE.MeshBasicMaterial({ color: 0x2c2f3d });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), groundMat);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const grid = new THREE.GridHelper(20, 20, 0x4a4f68, 0x353a4d);
scene.add(grid);
// 1 m height reference bars so proportions are readable
const refMat = new THREE.MeshBasicMaterial({ color: 0x3d5a80, transparent: true, opacity: 0.5 });
for (const h of [0.5, 1.0, 1.5]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.012), refMat);
  m.position.set(0, h, -1.4);
  scene.add(m);
}
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const moon = new THREE.DirectionalLight(0xfff2e0, 2.0);
moon.position.set(3, 6, 4);
scene.add(moon);

// The mannequin faces +Z, so a true profile is along X.
const VIEWS: Record<string, { pos: [number, number, number]; look: [number, number, number] }> = {
  side: { pos: [4.3, 1.15, 0.0], look: [0, 0.90, 0] },
  side2: { pos: [-4.3, 1.15, 0.0], look: [0, 0.90, 0] },
  front: { pos: [0.0, 1.15, 4.3], look: [0, 0.90, 0] },
  back: { pos: [0.0, 1.15, -4.3], look: [0, 0.90, 0] },
  quarter: { pos: [3.1, 1.45, 3.1], look: [0, 0.88, 0] },
  low: { pos: [3.0, 0.50, 2.6], look: [0, 0.70, 0] },
  top: { pos: [0.2, 5.6, 1.4], look: [0, 0.70, 0] },
};

function setView(name: string): void {
  const v = VIEWS[name] ?? VIEWS.side;
  camera.position.set(v.pos[0], v.pos[1], v.pos[2]);
  camera.lookAt(v.look[0], v.look[1], v.look[2]);
}

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------------------
// state table: every entry of the design's animation spec
// ---------------------------------------------------------------------------
type Ctx = { sim: number; dist: number; extra: Record<string, number> };

const DT = 1 / 60;

interface StateSpec {
  name: string;
  /** ground speed m/s while the state runs */
  speed: number;
  /** moments (seconds into the state) worth looking at */
  moments: number[];
  view: string;
  params(t: number, c: Ctx): Partial<PoseParams>;
}

/** constant-speed run helper: distance accumulates exactly like the sim */
const mov = (speed: number, dist: number) => ({ speedMps: speed, advance: speed * DT, dist });

const STATES: StateSpec[] = [
  {
    name: 'idle', speed: 0, moments: [0.15, 0.8, 1.6, 2.3], view: 'quarter',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, idleT: t, hasBall: false }),
  },
  {
    name: 'idle_ball', speed: 0, moments: [0.3, 1.2], view: 'quarter',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, idleT: t, hasBall: true }),
  },
  {
    name: 'jog', speed: 3.4, moments: [0.10, 0.25, 0.40, 0.55], view: 'side',
    params: (_t, c) => ({ speed01: 3.4 / 11.6, speedMps: 3.4, advance: 3.4 * DT, hasBall: false }),
  },
  {
    name: 'run', speed: 6.6, moments: [0.08, 0.20, 0.32, 0.46], view: 'side',
    params: (_t, c) => ({ speed01: 6.6 / 11.6, speedMps: 6.6, advance: 6.6 * DT, hasBall: true }),
  },
  {
    name: 'sprint', speed: 11.0, moments: [0.06, 0.16, 0.26, 0.36], view: 'side',
    params: () => ({ speed01: 11.0 / 11.6, speedMps: 11.0, advance: 11.0 * DT, sprint: true, sprintBlend: 1, hasBall: true }),
  },
  {
    name: 'slide', speed: 12, moments: [0.06, 0.14, 0.24, 0.36, 0.46, 0.58], view: 'quarter',
    params: (t, c) => ({
      ...mov(0, c.dist), speed01: 0,
      sliding: t < 0.38, slideElapsed: t < 0.38 ? t : -1,
    }),
  },
  {
    name: 'stun', speed: 0, moments: [0.08, 0.24, 0.50, 0.80], view: 'quarter',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, stunned: t < 0.85, stunElapsed: t < 0.85 ? t : -1 }),
  },
  {
    name: 'recover', speed: 0, moments: [0.90, 1.02, 1.16, 1.34], view: 'quarter',
    params: (t, c) => ({
      ...mov(0, c.dist), speed01: 0,
      stunned: t < 0.85, stunElapsed: t < 0.85 ? t : -1,
    }),
  },
  {
    name: 'jump', speed: 2, moments: [0.10, 0.26, 0.42, 0.58, 0.74, 0.90], view: 'side',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, jumpT: t, ready: true }),
  },
  {
    name: 'throw', speed: 0, moments: [0.10, 0.28, 0.45, 0.62, 0.86], view: 'side2',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, throwT: t, throwDur: 0.45, heldBall: t < 0.45 }),
  },
  {
    name: 'kick', speed: 0, moments: [0.00, 0.05, 0.10, 0.16, 0.26], view: 'side2',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, kickT: t, charging: t < 0.02 }),
  },
  {
    name: 'kick_charged', speed: 0, moments: [0.00, 0.06, 0.12, 0.22], view: 'side2',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, kickT: t, charging: true }),
  },
  {
    name: 'pass', speed: 0, moments: [0.00, 0.04, 0.09, 0.18], view: 'side2',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, kickT: t, passKick: true }),
  },
  {
    name: 'dive', speed: 0, moments: [0.08, 0.20, 0.34, 0.46], view: 'front',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, diveT: t, diveDir: 1, ready: true }),
  },
  {
    name: 'celebrate', speed: 0, moments: [0.25, 0.55, 0.85], view: 'quarter',
    params: (t, c) => ({ ...mov(0, c.dist), speed01: 0, idleT: t + 0.4, celebrate: true }),
  },
];

const STATE_BY_NAME = new Map(STATES.map((s) => [s.name, s]));

// ---------------------------------------------------------------------------
// rig
// ---------------------------------------------------------------------------
let rig: PlayerRig | null = null;
let tplRef: Awaited<ReturnType<typeof loadCharacterTemplate>> = null;

function buildRig(): void {
  if (rig) { scene.remove(rig.group); rig = null; }
  if (!tplRef) return;
  rig = createUalRig({ kit: 0x2b6fe4, shorts: 0x1d3fae, socks: 0x2b6fe4, skin: 0xf2c49b, hair: 0x2a1a12 }, tplRef);
  scene.add(rig.group);
}

/** Run one state from 0 to `t` at a fixed 60 Hz and report the pose. */
function apply(stateName: string, t: number): {
  state: string; t: number;
  probe?: Record<string, number>;
  raw?: Record<string, number[]>;
} {
  const spec = STATE_BY_NAME.get(stateName) ?? STATE_BY_NAME.get('idle')!;
  buildRig();
  if (!rig) return { state: stateName, t };
  const steps = Math.max(1, Math.round(t / DT));
  let sim = 0;
  let dist = 0;
  const c: Ctx = { sim: 0, dist: 0, extra: {} };
  for (let i = 0; i < steps; i++) {
    sim += DT;
    dist += spec.speed * DT;
    c.sim = sim; c.dist = dist;
    const extra = spec.params(sim, c);
    rig.setPose({
      dt: DT, simTime: sim,
      speed01: 0, runPhase: dist * Math.PI * 1.4, sprint: false, charging: false,
      kickT: 9, sliding: false, stunned: false, celebrate: false, hasBall: false,
      idleT: sim, jumpT: 9, diveT: 9, diveDir: 1, sprintBlend: 0,
      advance: 0, speedMps: 0,
      ...extra,
    });
  }
  renderer.render(scene, camera);
  updateCelGlobals(camera, renderer.domElement.height || window.innerHeight, sim);
  label.innerHTML = `<b>${stateName}</b> &middot; t=${t.toFixed(2)}s &middot; ${spec.speed.toFixed(1)} m/s<br><span>${describe(spec)}</span>`;
  return { state: stateName, t, probe: probeBones(), raw: rawBones() };
}

/** Full world transforms for axis diagnostics. */
function rawBones(): Record<string, number[]> | undefined {
  if (!rig?.debugBoneWorld) return undefined;
  const out: Record<string, number[]> = {};
  for (const n of ['thigh_r', 'calf_r', 'ball_r', 'pelvis', 'thigh_l']) {
    const q = rig.debugBoneWorld(n);
    if (q) out[n] = [...q.q, ...q.p];
  }
  return out;
}

const PROBE = ['ball_r', 'foot_r', 'ball_l', 'hand_l', 'hand_r', 'pelvis', 'Head'];
function probeBones(): Record<string, number> | undefined {
  if (!rig?.debugBoneWorld) return undefined;
  const out: Record<string, number> = {};
  for (const n of PROBE) {
    const q = rig.debugBoneWorld(n);
    if (q) out[n] = [+q.p[0].toFixed(3), +q.p[1].toFixed(3), +q.p[2].toFixed(3)] as unknown as number;
  }
  return out;
}

function describe(spec: StateSpec): string {
  switch (spec.name) {
    case 'idle': return 'Idle_No_Loop';
    case 'idle_ball': return 'Idle_No_Loop + ball-at-feet deltas';
    case 'jog': return 'Jog_Loop (Mixamo run damped, 2.37 m stride)';
    case 'run': return 'Run_Loop (Mixamo run baked on UAL, 3.25 m stride)';
    case 'sprint': return 'Run_Loop at sprint cadence';
    case 'slide': return 'Slide_Start → Slide_Loop → Slide_Exit';
    case 'stun': return 'Hit_Knockback';
    case 'recover': return 'Hit_Knockback → LayToIdle';
    case 'jump': return 'NinjaJump_Start → _Idle_Loop → _Land';
    case 'throw': return 'OverhandThrow (release at 62 %)';
    case 'kick': return 'procedural: kick swing';
    case 'kick_charged': return 'procedural: kick, fully charged windup';
    case 'pass': return 'procedural: pass (lighter swing)';
    case 'dive': return 'procedural: GK side dive';
    case 'celebrate': return 'procedural: celebrate';
    default: return '';
  }
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
const q = new URLSearchParams(location.search);
const stateName = q.get('state') ?? 'run';
const tParam = Number(q.get('t') ?? '0.3');
const tt = Number.isFinite(tParam) ? tParam : 0.3;
const view = q.get('view') ?? (STATE_BY_NAME.get(stateName)?.view || 'side');
resize();
setView(view);

tplRef = await loadCharacterTemplate(
  new URL('../players/assets/ual-mannequin.glb', import.meta.url).href,
  new URL('../players/assets/ual-locomotion.glb', import.meta.url).href,
);

(window as unknown as { __RIGLAB__: unknown }).__RIGLAB__ = {
  ready: true,
  states: STATES.map((s) => ({ name: s.name, moments: s.moments, view: s.view })),
  shot: (s: string, t: number, v?: string) => { if (v) { setView(v); } return apply(s, t); },
  apply,
  setView,
};
apply(stateName, tt);
requestAnimationFrame(() => { renderer.render(scene, camera); });
