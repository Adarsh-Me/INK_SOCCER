/**
 * HUMAN DEMO — proper smooth humanoid figure (capsules/spheres/lathe torso),
 * NO boxes. Same cel materials/outlines as the game. Cycles poses:
 * idle -> run -> sprint -> kick (with ball) -> slide, turntable camera.
 */
import * as THREE from 'three';
import { applyCel, updateCelGlobals } from '../render/celMaterial';
import { makeBallTexture } from '../render/textures';

const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
app.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x74a6d9);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);

const KIT = 0x2b6fe4, SHORTS = 0x1d3fae, SOCKS = 0x2b6fe4, SKIN = 0xf5c39c, HAIR = 0x7a2a20, SHOE = 0x241a2e;

function part(mesh: THREE.Mesh, hex: number, spec = 0.2): THREE.Mesh {
  applyCel(mesh, { color: hex, outlinePx: 2.4, rimStrength: 0.45, specStrength: spec });
  return mesh;
}
function limb(r: number, len: number, hex: number, spec = 0.16): THREE.Mesh {
  const geo = new THREE.CapsuleGeometry(r, Math.max(0.02, len - 2 * r), 6, 14);
  geo.translate(0, -len / 2, 0);
  return part(new THREE.Mesh(geo), hex, spec);
}
function joint(r: number, hex: number): THREE.Mesh {
  const m = part(new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12)), hex, 0.16);
  return m;
}
function ballAt(parent: THREE.Object3D, r: number, hex: number, x: number, y: number, z: number): THREE.Mesh {
  const m = joint(r, hex); m.position.set(x, y, z); parent.add(m); return m;
}

// ---------- figure ----------
const root = new THREE.Group(); scene.add(root);
const body = new THREE.Group(); body.position.y = 0.95; root.add(body);

// pelvis (shorts) — rounded scaled sphere
const pelvis = part(new THREE.Mesh(new THREE.SphereGeometry(0.165, 20, 14)), SHORTS, 0.18);
pelvis.scale.set(1.18, 0.72, 0.82); pelvis.position.y = -0.03; body.add(pelvis);

const torsoG = new THREE.Group(); body.add(torsoG);
const profile: THREE.Vector2[] = [
  new THREE.Vector2(0.02, -0.02), new THREE.Vector2(0.15, 0.0), new THREE.Vector2(0.165, 0.1),
  new THREE.Vector2(0.155, 0.24), new THREE.Vector2(0.19, 0.42), new THREE.Vector2(0.2, 0.54),
  new THREE.Vector2(0.165, 0.64), new THREE.Vector2(0.08, 0.7), new THREE.Vector2(0.06, 0.74),
];
const chest = part(new THREE.Mesh(new THREE.LatheGeometry(profile, 22)), KIT, 0.22);
chest.scale.set(1, 1, 0.72); torsoG.add(chest);
// neck
{
  const neck = part(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.058, 0.12, 12)), SKIN, 0.12);
  neck.position.y = 0.74; torsoG.add(neck);
}
// head
const headG = new THREE.Group(); headG.position.set(0, 0.76, 0); torsoG.add(headG);
{
  const head = part(new THREE.Mesh(new THREE.SphereGeometry(0.13, 22, 16)), SKIN, 0.14);
  head.scale.set(0.92, 1.14, 0.98); head.position.y = 0.15; headG.add(head);
  const jaw = part(new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12)), SKIN, 0.14);
  jaw.scale.set(0.95, 0.8, 0.9); jaw.position.set(0, 0.045, 0.035); headG.add(jaw);
  ballAt(headG, 0.028, SKIN, -0.105, 0.15, 0); ballAt(headG, 0.028, SKIN, 0.105, 0.15, 0);
  const hairGeo = new THREE.SphereGeometry(0.138, 22, 14, 0, Math.PI * 2, 0, 1.85);
  const hair = part(new THREE.Mesh(hairGeo), HAIR, 0.16);
  hair.scale.set(0.94, 1.16, 1.0); hair.position.set(0, 0.165, -0.012); headG.add(hair);
  ballAt(headG, 0.014, 0x1d1626, -0.042, 0.165, 0.108);
  ballAt(headG, 0.014, 0x1d1626, 0.042, 0.165, 0.108);
  ballAt(headG, 0.018, 0xe8b088, 0, 0.125, 0.115);
}
// arms
function makeArm(side: number) {
  const sh = new THREE.Group(); sh.position.set(0.21 * side, 0.62, 0); torsoG.add(sh);
  ballAt(sh, 0.058, KIT, 0, 0, 0);
  sh.add(limb(0.062, 0.27, KIT, 0.2));
  const el = new THREE.Group(); el.position.y = -0.27; sh.add(el);
  ballAt(el, 0.048, SKIN, 0, 0, 0);
  el.add(limb(0.052, 0.25, SKIN, 0.14));
  const hand = part(new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10)), SKIN, 0.14);
  hand.scale.set(0.8, 1.25, 0.55); hand.position.set(0, -0.29, 0.01); el.add(hand);
  return { sh, el };
}
const armL = makeArm(1), armR = makeArm(-1);
// legs
function makeLeg(side: number) {
  const hip = new THREE.Group(); hip.position.set(0.105 * side, -0.03, 0); body.add(hip);
  ballAt(hip, 0.082, SHORTS, 0, 0, 0);
  hip.add(limb(0.082, 0.42, SKIN, 0.14));
  const shortLeg = part(new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.1, 0.24, 14)), SHORTS, 0.18);
  shortLeg.position.y = -0.11; hip.add(shortLeg);
  const knee = new THREE.Group(); knee.position.y = -0.42; hip.add(knee);
  ballAt(knee, 0.058, SKIN, 0, 0, 0);
  knee.add(limb(0.06, 0.4, SOCKS, 0.16));
  const ank = new THREE.Group(); ank.position.y = -0.4; knee.add(ank);
  ballAt(ank, 0.045, SOCKS, 0, 0, 0);
  const shoeGeo = new THREE.CapsuleGeometry(0.052, 0.15, 6, 12);
  shoeGeo.rotateX(Math.PI / 2);
  const shoe = part(new THREE.Mesh(shoeGeo), SHOE, 0.3);
  shoe.scale.set(1.05, 0.55, 1); shoe.position.set(0, -0.035, 0.045); ank.add(shoe);
  return { hip, knee, ank };
}
const legL = makeLeg(1), legR = makeLeg(-1);
// ball
const ballMesh = part(new THREE.Mesh(new THREE.SphereGeometry(0.22, 26, 18), null as unknown as THREE.Material), 0xffffff, 0.4);
ballMesh.material = new THREE.MeshBasicMaterial({ map: makeBallTexture() });
scene.add(ballMesh);

// ---------- stage ----------
{
  const ground = new THREE.Mesh(new THREE.CircleGeometry(11, 48), new THREE.MeshBasicMaterial({ color: 0xddd5f2 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.01; scene.add(ground);
  const ring = new THREE.Mesh(new THREE.RingGeometry(3.1, 3.28, 48), new THREE.MeshBasicMaterial({ color: 0x4a3670, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.005; scene.add(ring);
  for (const [x, z, s] of [[-6.5, -7, 1.4], [6, -8, 1.1], [7.5, 3, 0.9]] as const) {
    const trunk = part(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 1.1, 8)), 0x5a4230);
    trunk.position.set(x, 0.55 * s, z); trunk.scale.setScalar(s); scene.add(trunk);
    const c1 = part(new THREE.Mesh(new THREE.ConeGeometry(1.05, 2.2, 10)), 0x2f6047);
    c1.position.set(x, 1.9 * s, z); c1.scale.setScalar(s); scene.add(c1);
    const c2 = part(new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.7, 10)), 0x2f6047);
    c2.position.set(x, 3.1 * s, z); c2.scale.setScalar(s); scene.add(c2);
  }
  const mtn = part(new THREE.Mesh(new THREE.ConeGeometry(5, 4.2, 7)), 0x3e3854);
  mtn.position.set(-8, 2.1, -13); scene.add(mtn);
  const mtn2 = part(new THREE.Mesh(new THREE.ConeGeometry(6.5, 5, 7)), 0x4a4266);
  mtn2.position.set(9, 2.5, -15); scene.add(mtn2);
}

// ---------- pose cycle: idle 0-2.5 | run 2.5-6 | sprint 6-9.5 | kick 9.5-13 | slide 13-16 ----------
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
function pose(t: number) {
  const cyc = t % 16;
  let speed01 = 0, sprint = 0, phase = 0, charge = 0, kick = 1, slide = 0;
  if (cyc >= 2.5 && cyc < 6) { speed01 = 0.62; phase = (cyc - 2.5) * 11; }
  else if (cyc >= 6 && cyc < 9.5) { speed01 = 1; sprint = 1; phase = (cyc - 6) * 17; }
  else if (cyc >= 9.5 && cyc < 13) { charge = cyc < 10.6 ? 1 : 0; kick = cyc < 10.6 ? 1 : clamp01(1 - Math.max(0, cyc - 11.0) / 0.9); }
  else if (cyc >= 13) { slide = Math.min(1, (cyc - 13) / 0.5); }
  const s = speed01, sinP = Math.sin(phase), amp = (sprint ? 0.95 : 0.75) * s;
  let thighLx = -sinP * amp, thighRx = sinP * amp;
  const bendL = Math.max(0, Math.sin(phase + 1.1)), bendR = Math.max(0, Math.sin(phase + Math.PI + 1.1));
  let kneeLx = (0.05 + 0.9 * bendL * bendL) * s, kneeRx = (0.05 + 0.9 * bendR * bendR) * s;
  let shLx = sinP * 0.55 * s, shRx = -sinP * 0.55 * s;
  let torsoX = 0.06 + 0.2 * s + sprint * 0.12;
  let bodyY = 0.95 + Math.abs(sinP) * 0.05 * s;
  body.position.y = bodyY;
  body.rotation.set(slide ? -1.1 * slide : 0, 0, slide ? 0.15 * slide : 0);
  if (slide) body.position.y = mix(bodyY, 0.42, slide);
  torsoG.rotation.set(torsoX, sinP * 0.07 * s, sinP * 0.045 * s);
  pelvis.rotation.y = sinP * 0.14 * s;
  headG.rotation.set(-torsoX * 0.55, 0, 0);
  if (charge) { thighRx = 0.7; kneeRx = 0.95; torsoG.rotation.y = 0.38; }
  if (kick < 1) {
    const e = 1 - kick;
    thighRx = mix(thighRx, -1.05, e); kneeRx = mix(kneeRx, 0.1, e);
    torsoG.rotation.y = mix(torsoG.rotation.y, -0.45, e);
  }
  if (slide) {
    thighRx = mix(thighRx, -0.15, slide); kneeRx = mix(kneeRx, 0.05, slide);
    thighLx = mix(thighLx, 0.6, slide); kneeLx = mix(kneeLx, 1.5, slide);
    shRx = mix(shRx, 0.9, slide); shLx = mix(shLx, 0.4, slide);
  }
  legL.hip.rotation.set(thighLx, 0, 0.04); legR.hip.rotation.set(thighRx, 0, -0.04);
  legL.knee.rotation.set(kneeLx, 0, 0); legR.knee.rotation.set(kneeRx, 0, 0);
  legL.ank.rotation.set(-(thighLx + kneeLx) * 0.5, 0, 0); legR.ank.rotation.set(-(thighRx + kneeRx) * 0.5, 0, 0);
  armL.sh.rotation.set(shLx, 0, 0.08); armR.sh.rotation.set(shRx, 0, -0.08);
  armL.el.rotation.set(-0.5, 0, 0); armR.el.rotation.set(-0.5, 0, 0);
  // ball: at feet, flies during kick follow-through
  const kt = cyc - 10.6;
  if (cyc >= 9.5 && cyc < 13 && kt > 0) {
    ballMesh.position.set(0, 0.22 + Math.sin(Math.min(kt * 2.2, Math.PI)) * 1.4, 0.62 + kt * 13);
  } else {
    ballMesh.position.set(0.18, 0.22, 0.6);
  }
}

const clock = new THREE.Clock();
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();
renderer.setAnimationLoop(() => {
  const t = clock.getElapsedTime();
  pose(t);
  const a = t * 0.35;
  camera.position.set(Math.sin(a) * 3.6, 1.65 + Math.sin(t * 0.4) * 0.2, Math.cos(a) * 3.6);
  camera.lookAt(0, 1.05, 0);
  updateCelGlobals(camera, renderer.domElement.height || window.innerHeight, t);
  renderer.render(scene, camera);
});