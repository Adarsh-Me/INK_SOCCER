/** IMG2 DEMO v3 - img2threejs generated geometry + INK STRIKER cel materials (checker top). */
import * as THREE from 'three';
import { createSoccerPlayerModel } from '../createObjectModel';
import { applyCel, updateCelGlobals } from '../render/celMaterial';
const app = document.getElementById('app')!;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
app.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x74a6d9);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
const ground = new THREE.Mesh(new THREE.CircleGeometry(11, 48), new THREE.MeshBasicMaterial({ color: 0xddd5f2 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.01; scene.add(ground);
const ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.28, 48), new THREE.MeshBasicMaterial({ color: 0x4a3670, side: THREE.DoubleSide }));
ring.rotation.x = -Math.PI / 2; ring.position.y = 0.005; scene.add(ring);
function checkerTexture(): THREE.Texture {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const cols = ['#d9dbe0', '#9a9aa4'];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { g.fillStyle = cols[(x + y) % 2]; g.fillRect(x * 32, y * 32, 32, 32); }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 2);
  return t;
}
const model = createSoccerPlayerModel();
(window as unknown as { __img2raw?: unknown }).__img2raw = () => createSoccerPlayerModel();
const CEL: Record<string, { color: number; spec?: number }> = {
  skin: { color: 0xf5c39c, spec: 0.14 }, hair: { color: 0x8a3324, spec: 0.18 },
  pans: { color: 0x26262e }, pants: { color: 0x26262e, spec: 0.18 }, shoes: { color: 0x2e2e36, spec: 0.3 },
  eye: { color: 0x1d1626, spec: 0.4 }, lips: { color: 0xb85c4a, spec: 0.2 },
};
const checker = checkerTexture();
const byId = new Map<string, THREE.Object3D>();
model.traverse(o => { const id = (o.userData as { sculptComponent?: { id?: string } }).sculptComponent?.id; if (id && !byId.has(id)) byId.set(id, o); });
// Generated limbs are SkinnedMeshes bound to a shared skeleton; for pivot posing
// convert them to plain Meshes (same geometry/transforms) so joint rotations drive them.
const skinned: THREE.SkinnedMesh[] = [];
model.traverse(o => { if (o instanceof THREE.SkinnedMesh) skinned.push(o); });
model.updateMatrixWorld(true);
for (const sm of skinned) {
  const cid = (sm.userData as { sculptComponent?: { id?: string } }).sculptComponent?.id;
  const pivot = cid ? byId.get(cid) : undefined;
  const plain = new THREE.Mesh(sm.geometry, sm.material);
  plain.name = sm.name; plain.userData = { ...sm.userData };
  if (pivot && pivot !== sm) {
    sm.updateWorldMatrix(true, false); pivot.updateWorldMatrix(true, false);
    const rel = new THREE.Matrix4().copy(pivot.matrixWorld).invert().multiply(sm.matrixWorld);
    rel.decompose(plain.position, plain.quaternion, plain.scale);
    sm.parent?.remove(sm); pivot.add(plain);
  } else { plain.position.copy(sm.position); plain.quaternion.copy(sm.quaternion); plain.scale.copy(sm.scale); sm.parent?.remove(sm); model.add(plain); }
}
const STRIPPED = new URLSearchParams(location.search).has('stripped');
const STRIP_MAT = new THREE.MeshBasicMaterial({ color: 0x9a9a9a });
model.traverse(o => {
  if (!(o instanceof THREE.Mesh)) return;
  const mat = (o.userData as { sculptComponent?: { material?: string } }).sculptComponent?.material;
  if (!mat || mat === 'hidden') { o.visible = false; return; }
  if (STRIPPED) { o.material = STRIP_MAT; return; }
  if (mat === 'shirt') applyCel(o, { map: checker, color: 0xffffff, outlinePx: 2.4, rimStrength: 0.45, specStrength: 0.2 });
  else { const c = CEL[mat]; if (c) applyCel(o, { color: c.color, outlinePx: 2.4, rimStrength: 0.45, specStrength: c.spec ?? 0.16 }); }
});
scene.add(model);

const N = (id: string) => byId.get(id);
(window as unknown as { __img2?: unknown }).__img2 = { model, byId };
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
  const torsoX = 0.06 + 0.2 * s + sprint * 0.12;
  const pelvis = N('pelvis'), torso = N('torso'), head = N('head');
  if (pelvis) pelvis.rotation.set(slide ? -0.85 * slide : 0, sinP * 0.14 * s, 0);
  if (torso) torso.rotation.set(torsoX - 0.25 * slide, sinP * 0.07 * s, sinP * 0.045 * s);
  if (head) head.rotation.set(-torsoX * 0.55, 0, 0);
  if (charge) { thighRx = 0.7; kneeRx = 0.95; if (torso) torso.rotation.y = 0.38; }
  if (kick < 1) { const e = 1 - kick; thighRx = mix(thighRx, -1.05, e); kneeRx = mix(kneeRx, 0.1, e); if (torso) torso.rotation.y = mix(torso.rotation.y, -0.45, e); }
  if (slide) { thighRx = mix(thighRx, -0.15, slide); kneeRx = mix(kneeRx, 0.05, slide); thighLx = mix(thighLx, 0.6, slide); kneeLx = mix(kneeLx, 1.5, slide); shRx = mix(shRx, 0.9, slide); shLx = mix(shLx, 0.4, slide); }
  const setR = (id: string, x: number) => { const n = N(id); if (n) n.rotation.x = x; };
  setR('thigh-l', thighLx); setR('thigh-r', thighRx);
  setR('knee-l', kneeLx); setR('knee-r', kneeRx);
  setR('upper-arm-l', shLx); setR('upper-arm-r', shRx);
  setR('forearm-l', -0.5); setR('forearm-r', -0.5);
  if (slide) { model.position.y = mix(0, -0.42, slide); } else { model.position.y = Math.abs(sinP) * 0.05 * s; }
}
const clock = new THREE.Clock();
function resize() { const w = window.innerWidth, h = window.innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
window.addEventListener('resize', resize); resize();
renderer.setAnimationLoop(() => {
  const t = clock.getElapsedTime(); pose(t);
  const a = t * 0.35;
  const VIEW = new URLSearchParams(location.search).get('view');
  if (VIEW === 'side') camera.position.set(3.15, 1.25, 0.5);
  else if (VIEW === 'front') camera.position.set(0.8, 1.45, 3.0);
  else camera.position.set(Math.sin(a) * 3.1, 1.5 + Math.sin(t * 0.4) * 0.18, Math.cos(a) * 3.1);
  camera.lookAt(0, 0.92, 0);
  updateCelGlobals(camera, renderer.domElement.height || window.innerHeight, t);
  renderer.render(scene, camera);
});
