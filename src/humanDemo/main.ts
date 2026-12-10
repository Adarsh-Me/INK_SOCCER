/**
 * HUMAN DEMO v2 (refined) — smooth humanoid soccer player: lathe torso with
 * waist taper, tapered limbs, proper hair cap + face, dynamic run cycle.
 * Same cel materials/outlines as the game. idle -> run -> sprint -> kick -> slide.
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
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);

const KIT = 0x2b6fe4, SHORTS = 0x1d3fae, SOCKS = 0x2b6fe4, SKIN = 0xf9d7b4, HAIR = 0x9c3a26, SHOE = 0x241a2e, SOLE = 0xd8d5e0;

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
  return part(new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12)), hex, 0.16);
}
function ballAt(parent: THREE.Object3D, r: number, hex: number, x: number, y: number, z: number): THREE.Mesh {
  const m = joint(r, hex); m.position.set(x, y, z); parent.add(m); return m;
}

// ---------- figure (total height ~1.82 m) ----------
const root = new THREE.Group(); scene.add(root);
const body = new THREE.Group(); body.position.y = 0.95; root.add(body);

// pelvis / shorts mass — wide rounded hips
const pelvis = part(new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14)), SHORTS, 0.18);
pelvis.scale.set(1.28, 0.74, 0.86); pelvis.position.y = -0.04; body.add(pelvis);
// waistband of shorts
const waist = part(new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.185, 0.1, 18)), SHORTS, 0.18);
waist.scale.set(1.12, 1, 0.78); waist.position.y = 0.05; body.add(waist);

const torsoG = new THREE.Group(); body.add(torsoG);
// lathe torso: clear waist -> chest taper -> shoulder slope -> neck
const profile: THREE.Vector2[] = [
  new THREE.Vector2(0.03, -0.04), new THREE.Vector2(0.145, -0.02), new THREE.Vector2(0.16, 0.06),
  new THREE.Vector2(0.142, 0.18), new THREE.Vector2(0.15, 0.28), new THREE.Vector2(0.182, 0.4),
  new THREE.Vector2(0.205, 0.5), new THREE.Vector2(0.178, 0.6), new THREE.Vector2(0.12, 0.67),
  new THREE.Vector2(0.075, 0.71), new THREE.Vector2(0.06, 0.75),
];
const chest = part(new THREE.Mesh(new THREE.LatheGeometry(profile, 24)), KIT, 0.22);
chest.scale.set(1.06, 1, 0.88); torsoG.add(chest);
// trapezius slope: neck-to-shoulder mass so shoulders blend into the torso
const trap = part(new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 12)), KIT, 0.2);
trap.scale.set(1.75, 0.55, 0.95); trap.position.set(0, 0.665, -0.012); torsoG.add(trap);
// pectoral masses on the upper chest
for (const sx of [-1, 1]) {
  const pec = part(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12)), KIT, 0.08);
  pec.scale.set(1.3, 0.88, 0.36); pec.position.set(0.092 * sx, 0.49, 0.088);
  pec.rotation.z = -0.28 * sx; pec.rotation.y = 0.35 * sx; torsoG.add(pec);
}
// collar band
const collar = part(new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.02, 10, 20)), SHORTS, 0.18);
collar.rotation.x = Math.PI / 2; collar.scale.set(1, 0.82, 1); collar.position.y = 0.715; torsoG.add(collar);
// neck (short, thick, overlaps torso top and head)
{
  const neck = part(new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.13, 12)), SKIN, 0.12);
  neck.position.y = 0.72; torsoG.add(neck);
}
// head
const headG = new THREE.Group(); headG.position.set(0, 0.73, 0); torsoG.add(headG);
{
  const head = part(new THREE.Mesh(new THREE.SphereGeometry(0.132, 24, 18)), SKIN, 0.14);
  head.scale.set(0.9, 1.12, 0.97); head.position.y = 0.155; headG.add(head);
  const jaw = part(new THREE.Mesh(new THREE.SphereGeometry(0.078, 16, 12)), SKIN, 0.14);
  jaw.scale.set(0.92, 0.82, 0.88); jaw.position.set(0, 0.05, 0.032); headG.add(jaw);
  // ears
  ballAt(headG, 0.03, SKIN, -0.112, 0.155, 0); ballAt(headG, 0.03, SKIN, 0.112, 0.155, 0);
  // hair: swept cap (top-back mass) + fringe sweep + back volume — NO spike cone
  const hairGeo = new THREE.SphereGeometry(0.14, 24, 16, 0, Math.PI * 2, 0, 1.72);
  const hair = part(new THREE.Mesh(hairGeo), HAIR, 0.17);
  hair.scale.set(0.94, 1.14, 1.02); hair.position.set(0, 0.172, -0.018); headG.add(hair);
  const backHair = part(new THREE.Mesh(new THREE.SphereGeometry(0.105, 18, 12)), HAIR, 0.16);
  backHair.scale.set(1.0, 1.05, 0.85); backHair.position.set(0, 0.12, -0.045); headG.add(backHair);
  const fringe = part(new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 10)), HAIR, 0.17);
  fringe.scale.set(1.0, 0.45, 0.7); fringe.position.set(0.01, 0.262, 0.038); fringe.rotation.z = -0.15; headG.add(fringe);
  // face: eyes with brows, nose, mouth
  for (const sx of [-1, 1]) {
    const eye = ballAt(headG, 0.0155, 0x1d1626, 0.043 * sx, 0.157, 0.114);
    eye.scale.set(1, 1.15, 0.55);
  }
  for (const sx of [-1, 1]) {
    const brow = part(new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 8)), HAIR, 0.1);
    brow.scale.set(1.7, 0.5, 0.45); brow.position.set(0.043 * sx, 0.196, 0.113);
    brow.rotation.z = -0.18 * sx; headG.add(brow);
  }
  const nose = ballAt(headG, 0.016, 0xeebd96, 0, 0.122, 0.118); nose.scale.set(0.8, 1.15, 0.75);
  const mouth = part(new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 8)), 0x9a5638, 0.1);
  mouth.scale.set(1.5, 0.42, 0.5); mouth.position.set(0, 0.072, 0.104); headG.add(mouth);
}
// arms: sleeved upper (kit) + skin forearm + mitt hand
function makeArm(side: number) {
  const sh = new THREE.Group(); sh.position.set(0.205 * side, 0.595, 0); torsoG.add(sh);
  ballAt(sh, 0.062, KIT, 0, 0, 0);
  sh.add(limb(0.052, 0.28, SKIN, 0.14)); // bare upper arm under the sleeve
  sh.add(limb(0.067, 0.185, KIT, 0.2)); // jersey sleeve, top half only
  const cuff = part(new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.014, 8, 16)), SHORTS, 0.18);
  cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.185; sh.add(cuff);
  const el = new THREE.Group(); el.position.y = -0.28; sh.add(el);
  ballAt(el, 0.05, SKIN, 0, 0, 0);
  el.add(limb(0.052, 0.25, SKIN, 0.14));
  // hand: flattened palm + finger block + opposed thumb
  const handG = new THREE.Group(); handG.position.set(0, -0.26, 0.01); el.add(handG);
  const palm = part(new THREE.Mesh(new THREE.SphereGeometry(0.052, 14, 10)), SKIN, 0.14);
  palm.scale.set(0.85, 1.1, 0.5); palm.position.y = -0.02; handG.add(palm);
  const fingers = limb(0.042, 0.1, SKIN, 0.14);
  fingers.scale.set(1, 1, 0.62); fingers.position.set(0, -0.045, 0.002); handG.add(fingers);
  const thumb = limb(0.016, 0.055, SKIN, 0.14);
  thumb.position.set(-0.042 * side, -0.015, 0.028); thumb.rotation.z = 0.75 * side; thumb.rotation.x = -0.45; handG.add(thumb);
  return { sh, el };
}
const armL = makeArm(1), armR = makeArm(-1);
// legs: skin thigh in shorts, sock shin, rounded shoe + pale sole
function makeLeg(side: number) {
  const hip = new THREE.Group(); hip.position.set(0.11 * side, -0.04, 0); body.add(hip);
  ballAt(hip, 0.088, SHORTS, 0, 0, 0);
  hip.add(limb(0.088, 0.42, SKIN, 0.14));
  const shortLeg = part(new THREE.Mesh(new THREE.CylinderGeometry(0.096, 0.112, 0.26, 16)), SHORTS, 0.18);
  shortLeg.position.y = -0.12; hip.add(shortLeg);
  const hem = part(new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.016, 8, 18)), SHORTS, 0.18);
  hem.rotation.x = Math.PI / 2; hem.position.y = -0.245; hip.add(hem);
  const knee = new THREE.Group(); knee.position.y = -0.42; hip.add(knee);
  ballAt(knee, 0.062, SKIN, 0, 0, 0);
  knee.add(limb(0.064, 0.4, SOCKS, 0.16));
  const ank = new THREE.Group(); ank.position.y = -0.4; knee.add(ank);
  ballAt(ank, 0.048, SOCKS, 0, 0, 0);
  const shoe = part(new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.13, 6, 12)), SHOE, 0.3);
  shoe.geometry.rotateX(Math.PI / 2);
  shoe.scale.set(1.08, 0.72, 1); shoe.position.set(0, -0.038, 0.05); ank.add(shoe);
  const sole = part(new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.14, 6, 12)), SOLE, 0.2);
  sole.geometry.rotateX(Math.PI / 2);
  sole.scale.set(1.1, 0.28, 1); sole.position.set(0, -0.072, 0.05); ank.add(sole);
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
    const c1 = part(new THREE.Mesh(new THREE.ConeGeometry(1.05, 2.2, 12)), 0x2f6047);
    c1.position.set(x, 1.9 * s, z); c1.scale.setScalar(s); scene.add(c1);
    const c2 = part(new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.7, 12)), 0x2f6047);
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
  const s = speed01, sinP = Math.sin(phase), amp = (sprint ? 1.05 : 0.85) * s;
  let thighLx = -sinP * amp, thighRx = sinP * amp;
  const bendL = Math.max(0, Math.sin(phase + 1.1)), bendR = Math.max(0, Math.sin(phase + Math.PI + 1.1));
  let kneeLx = (0.05 + 1.05 * bendL * bendL) * s, kneeRx = (0.05 + 1.05 * bendR * bendR) * s;
  let shLx = sinP * 0.7 * s, shRx = -sinP * 0.7 * s;
  // elbows pump: bend more while the arm swings forward
  let elbL = -(0.5 + 0.5 * s * Math.max(0, Math.sin(phase - 0.6)));
  let elbR = -(0.5 + 0.5 * s * Math.max(0, Math.sin(phase + Math.PI - 0.6)));
  let torsoX = 0.06 + 0.22 * s + sprint * 0.14;
  let bodyY = 0.95 + Math.abs(sinP) * 0.055 * s;
  body.position.y = bodyY;
  body.rotation.set(slide ? -0.95 * slide : 0, 0, slide ? 0.55 * slide : 0); // side-slide: diagonal recline + side roll (ref pose)
  if (slide) body.position.y = mix(bodyY, 0.3, slide);
  torsoG.rotation.set(torsoX, sinP * 0.1 * s, sinP * 0.05 * s);
  pelvis.rotation.y = mix(sinP * 0.16 * s, 0.55, slide); // hips turn sideways into the slide
  headG.rotation.set(-torsoX * 0.55 + 0.7 * slide, 0.55 * slide, 0); // head up + turned toward travel/ball
  if (charge) { thighRx = 0.7; kneeRx = 0.95; torsoG.rotation.y = 0.38; elbL = -0.4; elbR = -0.9; }
  if (kick < 1) {
    const e = 1 - kick;
    thighRx = mix(thighRx, -1.1, e); kneeRx = mix(kneeRx, 0.08, e);
    torsoG.rotation.y = mix(torsoG.rotation.y, -0.48, e); elbR = mix(elbR, -0.3, e); elbL = mix(elbL, -1.1, e);
  }
  if (slide) {
    thighLx = mix(thighLx, -0.25, slide); kneeLx = mix(kneeLx, 0.03, slide); // LEFT leg = top/extended tackling leg, foot just above ground
    thighRx = mix(thighRx, -0.15, slide); kneeRx = mix(kneeRx, 2.45, slide); // RIGHT leg = tucked trailing leg, shin folded flat along ground
    shRx = mix(shRx, 1.15, slide); shLx = mix(shLx, -0.55, slide); elbL = mix(elbL, -0.25, slide); elbR = mix(elbR, -1.0, slide);
    // chest turns sideways (facing the side camera), slight curl over the tackling leg
    torsoG.rotation.set(mix(torsoG.rotation.x, 0.18, slide), mix(torsoG.rotation.y, -0.55, slide), mix(torsoG.rotation.z, 0.3, slide));
  }
  legL.hip.rotation.set(thighLx, 0, 0.05); legR.hip.rotation.set(thighRx, 0, -0.05);
  if (slide > 0) legR.hip.rotation.z = mix(legR.hip.rotation.z, -0.4, slide); // trail leg abducts out to the side, knee lifts clear of clipping
  legL.knee.rotation.set(kneeLx, 0, 0); legR.knee.rotation.set(kneeRx, 0, 0);
  // ankles: keep foot roughly flat, toe-off flicks at push-off
  legL.ank.rotation.set(-(thighLx + kneeLx) * 0.45 + bendL * 0.35 * s, 0, 0);
  legR.ank.rotation.set(-(thighRx + kneeRx) * 0.45 + bendR * 0.35 * s, 0, 0);
  if (slide > 0) {
    // tackling foot dorsiflexed (toe up, blocking the ball); trail foot tucked/pointed
    legL.ank.rotation.x = mix(legL.ank.rotation.x, -0.55, slide);
    legR.ank.rotation.x = mix(legR.ank.rotation.x, -0.35, slide); // trail toe pointed back along the shin
  }
  armL.sh.rotation.set(shLx, 0, 0.1); armR.sh.rotation.set(shRx, 0, -0.1);
  armL.el.rotation.set(elbL, 0, 0); armR.el.rotation.set(elbR, 0, 0);
  if (slide > 0) {
    // balance arm raised out to the side (ref: top arm up/back for balance)
    armL.sh.rotation.z = mix(armL.sh.rotation.z, 1.3, slide);
  }
  const kt = cyc - 10.6;
  if (cyc >= 9.5 && cyc < 13 && kt > 0) {
    ballMesh.position.set(0, 0.22 + Math.sin(Math.min(kt * 2.2, Math.PI)) * 1.4, 0.62 + kt * 13);
  } else if (slide > 0) {
    // tackle connects: ball squirts loose toward the extended foot side
    const bx = mix(0.18, 0.55, slide), bz = mix(0.6, 1.45, slide);
    ballMesh.position.set(bx, 0.22 + Math.sin(slide * Math.PI) * 0.18, bz);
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
(window as unknown as { __human?: unknown }).__human = { body, pelvis, legL, legR, armL, armR, headG };
const VIEW = new URLSearchParams(location.search).get('view');
const T0 = Number.parseFloat(new URLSearchParams(location.search).get('t') ?? '');
renderer.setAnimationLoop(() => {
  const t = Number.isNaN(T0) ? clock.getElapsedTime() : T0;
  pose(t);
  const a = t * 0.35;
  if (VIEW === 'front') camera.position.set(0.85, 1.45, 2.85);
  else if (VIEW === 'side') camera.position.set(2.95, 1.3, 0.45);
  else if (VIEW === 'side2') camera.position.set(-2.25, 1.3, 1.75);
  else camera.position.set(Math.sin(a) * 3.05, 1.52 + Math.sin(t * 0.4) * 0.16, Math.cos(a) * 3.05);
  camera.lookAt(0, Number.isNaN(T0) ? 0.98 : 0.8, 0);
  updateCelGlobals(camera, renderer.domElement.height || window.innerHeight, t);
  renderer.render(scene, camera);
});
