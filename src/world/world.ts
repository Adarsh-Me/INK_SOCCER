import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../core/config';
import { Rng } from '../core/rng';
import { HEX, PAL, SUN_DIR } from '../render/palette';
import { applyCel } from '../render/celMaterial';
import { makeBlobTexture, makeNetTexture, makePitchTexture } from '../render/textures';
import { buildStadium, relocateTreesForStadium, STADIUM_FLOODLIGHTS } from './stadium';
import { buildGoalDressing } from './goalDetail';

/** INK STRIKER world — procedural cel scenery. All geometry is generated here; the
 *  render module owns materials/textures/palette, this module owns placement. */

export interface WorldRefs {
  group: THREE.Group;
  update(dt: number, t: number, camPos: THREE.Vector3): void;
}

type CelOpts = {
  color?: number;
  ramp?: number[];
  outlinePx?: number;
  rimStrength?: number;
  specStrength?: number;
  map?: THREE.Texture;
  fog?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  unlit?: boolean;
  alphaTest?: number;
  depthWrite?: boolean;
};

type UnknownRecord = Record<string, unknown>;

function colorToHex(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value >>> 0;
  if (typeof value === 'string') {
    const h = value.trim().replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(h)) return Number.parseInt(h, 16);
    if (/^[0-9a-f]{3}$/i.test(h)) {
      return Number.parseInt(h.split('').map((c) => c + c).join(''), 16);
    }
    return undefined;
  }
  if (value && typeof value === 'object') {
    const v = value as UnknownRecord;
    const getHex = v.getHex;
    if (typeof getHex === 'function') {
      const n = (getHex as () => unknown).call(value);
      if (typeof n === 'number' && Number.isFinite(n)) return n >>> 0;
    }
    const r = v.r;
    const g = v.g;
    const b = v.b;
    if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
      const chan = (c: number) => Math.max(0, Math.min(255, Math.round(c <= 1 ? c * 255 : c)));
      return (chan(r) << 16) | (chan(g) << 8) | chan(b);
    }
    if ('hex' in v) return colorToHex(v.hex);
    if ('value' in v) return colorToHex(v.value);
  }
  return undefined;
}

/** Palette values may be numbers (HEX) or THREE.Color (PAL); resolve either to a hex number. */
function paletteColor(fallback: number, ...names: string[]): number {
  const sources = [PAL, HEX] as unknown as UnknownRecord[];
  for (const name of names) {
    for (const src of sources) {
      if (src && name in src) {
        const c = colorToHex(src[name]);
        if (c !== undefined) return c;
      }
    }
  }
  return fallback;
}

function sunDirection(): THREE.Vector3 {
  const s = SUN_DIR as unknown;
  if (Array.isArray(s) && s.length >= 3) {
    const x = Number(s[0]);
    const y = Number(s[1]);
    const z = Number(s[2]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return new THREE.Vector3(x, y, z);
  }
  if (s && typeof s === 'object') {
    const o = s as UnknownRecord;
    const x = Number(o.x ?? 0);
    const y = Number(o.y ?? 0);
    const z = Number(o.z ?? 0);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return new THREE.Vector3(x, y, z);
  }
  return new THREE.Vector3(0.45, 0.8, 0.35);
}

function cel<T extends THREE.Mesh>(mesh: T, opts: CelOpts): T {
  applyCel(mesh, opts);
  return mesh;
}

function addCel(parent: THREE.Object3D, mesh: THREE.Mesh, opts: CelOpts): THREE.Mesh {
  cel(mesh, opts);
  parent.add(mesh);
  return mesh;
}

function mergeOrThrow(geoms: THREE.BufferGeometry[], label: string): THREE.BufferGeometry {
  const merged = mergeGeometries(geoms, false);
  if (!merged) throw new Error(`world: mergeGeometries failed for ${label}`);
  return merged;
}

function v3(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z);
}

function tubeGeometry(a: THREE.Vector3, b: THREE.Vector3, radius: number, radialSegments = 10): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(0.0001, dir.length());
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const quat = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), dir.normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  geo.applyMatrix4(new THREE.Matrix4().compose(mid, quat, v3(1, 1, 1)));
  return geo;
}

function transformed(
  geo: THREE.BufferGeometry,
  px: number, py: number, pz: number,
  ry = 0, sx = 1, sy = 1, sz = 1,
): THREE.BufferGeometry {
  const g = geo.clone();
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0));
  g.applyMatrix4(new THREE.Matrix4().compose(v3(px, py, pz), quat, v3(sx, sy, sz)));
  return g;
}

/** Deterministic radial jitter keyed by rounded position, so duplicated seam
 *  vertices in a cone displace identically (no cracks). */
function jitterCone(geo: THREE.BufferGeometry, amount: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (Math.hypot(x, z) < 0.001) continue;
    const kx = Math.round(x * 4) * 12.9898;
    const kz = Math.round(z * 4) * 78.233;
    const ky = Math.round(pos.getY(i) * 4) * 37.719;
    const s = Math.sin(kx + kz + ky) * 43758.5453;
    const hash = s - Math.floor(s);
    const f = 1 + (hash - 0.5) * amount;
    pos.setX(i, x * f);
    pos.setZ(i, z * f);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/** Faceted cone: low radial segments, radial jitter, then flattened to
 *  per-face normals (non-indexed) so each facet catches its own cel band. */
function facetedCone(radius: number, height: number, radialSeg: number, lean = 0, jitterAmt = 0.28): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(radius, height, radialSeg, 2, true);
  jitterCone(geo, jitterAmt);
  if (Math.abs(lean) > 0.001) {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const f = (pos.getY(i) + height / 2) / height;
      pos.setX(i, pos.getX(i) + lean * f);
    }
    pos.needsUpdate = true;
  }
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

interface FlutterRef {
  obj: THREE.Object3D;
  phase: number;
  baseY: number;
  kind: 'banner';
}

interface TreePlacement {
  x: number;
  z: number;
  scale: number;
  scaleY: number;
  rotY: number;
}

interface PeakDef {
  x: number; z: number; r: number; h: number; seg: number;
  dark: boolean; elong: number; depth: number; lean: number;
}

/** Main ridge at 160-175m from origin, overlapping elongated peaks (heights
 *  28-42m) so the horizon reads as one varied ridge, not isolated pyramids. */
const MAIN_PEAKS: PeakDef[] = [
  { x: -150, z: -70, r: 48, h: 38, seg: 6, dark: true, elong: 1.45, depth: 0.62, lean: 4 },
  { x: -95, z: -130, r: 55, h: 32, seg: 7, dark: false, elong: 1.35, depth: 0.7, lean: -6 },
  { x: -20, z: -165, r: 60, h: 42, seg: 6, dark: true, elong: 1.5, depth: 0.58, lean: 7 },
  { x: 70, z: -150, r: 52, h: 36, seg: 5, dark: false, elong: 1.4, depth: 0.66, lean: -4 },
  { x: 145, z: -85, r: 48, h: 30, seg: 7, dark: true, elong: 1.3, depth: 0.72, lean: 5 },
  { x: 160, z: 35, r: 55, h: 40, seg: 6, dark: false, elong: 1.45, depth: 0.6, lean: -7 },
  { x: 110, z: 125, r: 50, h: 34, seg: 5, dark: true, elong: 1.35, depth: 0.68, lean: 3 },
  { x: 20, z: 170, r: 58, h: 38, seg: 7, dark: false, elong: 1.5, depth: 0.6, lean: -5 },
  { x: -80, z: 150, r: 52, h: 28, seg: 6, dark: true, elong: 1.3, depth: 0.7, lean: 6 },
  { x: -155, z: 60, r: 50, h: 36, seg: 5, dark: false, elong: 1.4, depth: 0.64, lean: -3 },
];

/** Second, nearer ridge layer at ~115-125m: darker and lower (14-19m), for
 *  quantised paper-layer depth behind the tree line. */
const NEAR_PEAKS: PeakDef[] = [
  { x: -105, z: -45, r: 38, h: 16, seg: 6, dark: true, elong: 1.4, depth: 0.62, lean: 3 },
  { x: -55, z: -100, r: 42, h: 19, seg: 5, dark: true, elong: 1.5, depth: 0.58, lean: -4 },
  { x: 25, z: -115, r: 40, h: 15, seg: 7, dark: true, elong: 1.35, depth: 0.68, lean: 2 },
  { x: 95, z: -70, r: 36, h: 18, seg: 6, dark: true, elong: 1.45, depth: 0.64, lean: -3 },
  { x: 115, z: 30, r: 40, h: 16, seg: 5, dark: true, elong: 1.4, depth: 0.6, lean: 4 },
  { x: 60, z: 105, r: 42, h: 19, seg: 6, dark: true, elong: 1.5, depth: 0.62, lean: -2 },
  { x: -30, z: 120, r: 38, h: 14, seg: 7, dark: true, elong: 1.35, depth: 0.68, lean: 3 },
  { x: -100, z: 70, r: 40, h: 17, seg: 5, dark: true, elong: 1.45, depth: 0.6, lean: -4 },
];

export function buildWorld(): WorldRefs {
  const rng = new Rng(7);
  const group = new THREE.Group();
  group.name = 'world';

  const halfL = CONFIG.pitch.length / 2; // 35
  const halfW = CONFIG.pitch.width / 2; // 23

  const pitchTex = makePitchTexture();
  const netTex = makeNetTexture();
  const sun = sunDirection();
  const sunHoriz = Math.hypot(sun.x, sun.z);
  const sunAwayX = sunHoriz > 0.001 ? (-sun.x / sunHoriz) : 0;
  const sunAwayZ = sunHoriz > 0.001 ? (-sun.z / sunHoriz) : 0;

  const flutters: FlutterRef[] = [];

  // ---- 1. Far snowfield -------------------------------------------------
  {
    const geo = new THREE.CircleGeometry(400, 48);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo);
    mesh.position.y = -0.05;
    mesh.receiveShadow = true;
    addCel(group, mesh, {
      color: paletteColor(0xdfe9f7, 'snowMid', 'snowField', 'snow'),
      fog: true,
    });
  }

  // ---- 2. Pitch ----------------------------------------------------------
  {
    const geo = new THREE.PlaneGeometry(176, 116);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo);
    mesh.receiveShadow = true;
    addCel(group, mesh, { map: pitchTex, fog: true });
  }

  // ---- 3. Glowing touchlines ---------------------------------------------
  {
    const blue = paletteColor(0x35b6ff, 'grassLineGlowBlue', 'lineGlowBlue', 'touchlineBlue');
    const pink = paletteColor(0xff6ec7, 'grassLineGlowPink', 'lineGlowPink', 'touchlinePink');
    const white = paletteColor(0x4a3670, 'linePurple', 'grassLineGlowWhite', 'lineWhite', 'white');
    const addLine = (w: number, d: number, x: number, z: number, color: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d));
      mesh.position.set(x, 0.03, z);
      addCel(group, mesh, { color, unlit: true, fog: true });
    };
    for (const side of [-1, 1]) {
      addLine(halfL, 0.22, -halfL / 2, side * halfW, blue);
      addLine(halfL, 0.22, halfL / 2, side * halfW, pink);
      addLine(0.22, CONFIG.pitch.width, side * halfL, 0, white);
    }
  }

  // ---- 4. Goals, nets & corner flags ---------------------------------------
  // Chunky cel frame + wraps + snow load, sagging nets with a dark recess
  // backdrop and rim tape, goal-mouth glow/crease and the four waving corner
  // pennants all live in goalDetail.ts. Every gameplay axis (posts at the goal
  // line ±halfGW, bar at goalHeight, recess = goalDepth) is unchanged.
  const goalDressing = buildGoalDressing(netTex);
  group.add(goalDressing.group);

  // ---- 5. Historical snow-bank RNG burn ------------------------------------
  // The old flat snow discs sat inside the new run-off and read as white blobs;
  // they are gone, and the ploughed perimeter banks are built in stadium.ts.
  // These rng.range() draws are kept verbatim so every seeded tree/rock/cloud
  // downstream lands exactly where it did before this file learned about stands.
  {
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 10; i++) {
        rng.range(-0.06, 0.06); rng.range(0.5, 0.72); rng.range(2.2, 3.4); rng.range(1.4, 2.0);
      }
    }
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < 5; i++) {
        rng.range(-0.06, 0.06); rng.range(0.5, 0.72); rng.range(2.2, 3.4); rng.range(1.4, 2.0);
      }
    }
  }

  // ---- 6. Trees ------------------------------------------------------------
  const floodSpots: Array<[number, number]> = STADIUM_FLOODLIGHTS;
  const nearFloodlight = (x: number, z: number) => floodSpots.some(([fx, fz]) => (x - fx) ** 2 + (z - fz) ** 2 < 30);

  const ringPoint = (minRx: number, maxRx: number, minRz: number, maxRz: number): { x: number; z: number } => {
    const a = rng.next() * Math.PI * 2;
    const rx = rng.range(minRx, maxRx);
    const rz = rng.range(minRz, maxRz);
    return { x: Math.cos(a) * rx, z: Math.sin(a) * rz };
  };

  // True if (x,z) falls inside a mountain footprint ellipse (inflated ~15%
  // for cone jitter) — trees/rocks must not grow out of a slope.
  const insidePeakFootprint = (x: number, z: number): boolean => {
    for (const d of [...MAIN_PEAKS, ...NEAR_PEAKS]) {
      const dx = x - d.x;
      const dz = z - d.z;
      const dist = Math.hypot(d.x, d.z);
      if (dist < 0.001 || Math.hypot(dx, dz) > d.r * d.elong * 1.2) continue;
      const radial = (dx * d.x + dz * d.z) / dist;
      const tang = (-dx * d.z + dz * d.x) / dist;
      const e = (tang / (d.r * d.elong)) ** 2 + (radial / (d.r * d.depth)) ** 2;
      if (e < 1.32) return true;
    }
    return false;
  };

  // Clustered groves: 26 centres (18 outer ring, 4 just outside the
  // sidelines, 4 behind the goals), 4-9 trees each with jitter.
  const pineA: TreePlacement[] = [];
  const pineB: TreePlacement[] = [];
  const pineC: TreePlacement[] = [];
  const autumnA: TreePlacement[] = [];
  const autumnB: TreePlacement[] = [];
  const snowTips: TreePlacement[] = [];

  const treeClear = (x: number, z: number) =>
    (Math.abs(x) >= 78 || Math.abs(z) >= 48) &&
    !nearFloodlight(x, z) &&
    !insidePeakFootprint(x, z) &&
    Math.abs(x) < 210 && Math.abs(z) < 170;

  interface ClusterCentre { x: number; z: number; spread: number; maxScale: number }
  const centres: ClusterCentre[] = [];
  for (let i = 0; i < 18; i++) {
    let p = ringPoint(90, 175, 66, 140);
    let guard = 0;
    while ((nearFloodlight(p.x, p.z) || insidePeakFootprint(p.x, p.z)) && guard++ < 20) {
      p = ringPoint(90, 175, 66, 140);
    }
    centres.push({ x: p.x, z: p.z, spread: rng.range(5.5, 9), maxScale: 1.9 });
  }
  for (const c of [{ x: -34, z: 52 }, { x: 28, z: 53 }, { x: -10, z: -52 }, { x: 38, z: -53 }]) {
    centres.push({ x: c.x + rng.range(-2, 2), z: c.z + rng.range(-1.5, 1.5), spread: rng.range(3.5, 5.5), maxScale: 1.45 });
  }
  for (const c of [{ x: 84, z: -16 }, { x: 88, z: 14 }, { x: -85, z: 10 }, { x: -82, z: -20 }]) {
    centres.push({ x: c.x + rng.range(-2, 2), z: c.z + rng.range(-1.5, 1.5), spread: rng.range(3.5, 5.5), maxScale: 1.45 });
  }

  for (const centre of centres) {
    const count = Math.floor(rng.range(4, 10)); // 4-9
    for (let i = 0; i < count; i++) {
      let placed: TreePlacement | null = null;
      for (let attempt = 0; attempt < 14 && !placed; attempt++) {
        const jx = (rng.range(-1, 1) + rng.range(-1, 1)) * 0.5 * centre.spread;
        const jz = (rng.range(-1, 1) + rng.range(-1, 1)) * 0.5 * centre.spread;
        const x = centre.x + jx;
        const z = centre.z + jz;
        if (!treeClear(x, z)) continue;
        const s = rng.range(0.7, centre.maxScale);
        placed = { x, z, scale: s, scaleY: s * rng.range(0.88, 1.15), rotY: rng.next() * Math.PI * 2 };
      }
      if (!placed) continue;
      const roll = rng.next();
      const inGoalCorridor = Math.abs(placed.x) > 42 && Math.abs(placed.z) < 13;
      if (roll < 0.11 && !inGoalCorridor) {
        placed.scaleY *= 1.02;
        autumnA.push(placed);
      } else if (roll < 0.2 && !inGoalCorridor) {
        placed.scaleY *= 1.02;
        autumnB.push(placed);
      } else {
        const v = rng.next();
        if (v < 0.38) pineA.push(placed);
        else if (v < 0.68) pineB.push(placed);
        else pineC.push(placed);
        if (rng.next() < 0.4) snowTips.push(placed);
      }
    }
  }
  const allTrees = [...pineA, ...pineB, ...pineC, ...autumnA, ...autumnB];
  // Keep every tree, but shift the ones seeded inside the new stadium bowl out
  // to the flanking corner groves / tree line behind the open terrace.
  relocateTreesForStadium(allTrees);

  const setInstance = (mesh: THREE.InstancedMesh, index: number, p: TreePlacement) => {
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rotY, 0));
    const m = new THREE.Matrix4().compose(v3(p.x, 0, p.z), quat, v3(p.scale, p.scaleY, p.scale));
    mesh.setMatrixAt(index, m);
  };

  // trunks (single instanced draw for every tree)
  {
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.2, 1.7, 7);
    trunkGeo.translate(0, 0.85, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, undefined as unknown as THREE.Material, allTrees.length);
    trunks.frustumCulled = false;
    cel(trunks, { color: paletteColor(0x6b4a2f, 'trunk', 'bark', 'wood'), outlinePx: 1.3, fog: true });
    allTrees.forEach((p, i) => setInstance(trunks, i, p));
    trunks.instanceMatrix.needsUpdate = true;
    group.add(trunks);
  }

  // tree contact shadows (instanced violet blobs stretched away from sun)
  {
    const sGeo = new THREE.PlaneGeometry(1,1); sGeo.rotateX(-Math.PI/2);
    const sMat = new THREE.MeshBasicMaterial({ map: makeBlobTexture(), transparent:true, opacity:0.3, depthWrite:false });
    const shadows = new THREE.InstancedMesh(sGeo, sMat, allTrees.length);
    shadows.frustumCulled = false; shadows.renderOrder = 1;
    const sq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0,-0.565,0));
    allTrees.forEach((p,i)=>{
      const len = 3.4*p.scaleY, wid = 2.4*p.scale;
      const mtx = new THREE.Matrix4().compose(
        new THREE.Vector3(p.x + 0.845*len*0.32, 0.015, p.z + 0.535*len*0.32),
        sq, new THREE.Vector3(len,1,wid));
      shadows.setMatrixAt(i, mtx);
    });
    shadows.instanceMatrix.needsUpdate = true;
    group.add(shadows);
  }


  const addFoliage = (placements: TreePlacement[], geo: THREE.BufferGeometry, color: number) => {
    if (placements.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, undefined as unknown as THREE.Material, placements.length);
    mesh.frustumCulled = false;
    cel(mesh, { color, outlinePx: 1.5, fog: true });
    placements.forEach((p, i) => setInstance(mesh, i, p));
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  };

  // Pine variants share a 5.65m apex (so one snow-tip mesh fits all) but
  // differ in tier count/width: A classic 3-tier, B narrow 4-tier, C broad.
  const coneAt = (r: number, h: number, y: number): THREE.BufferGeometry => {
    const g = new THREE.ConeGeometry(r, h, 8);
    g.translate(0, y, 0);
    return g;
  };
  addFoliage(pineA, mergeOrThrow([coneAt(1.55, 2.7, 2.15), coneAt(1.2, 2.3, 3.35), coneAt(0.85, 2.1, 4.6)], 'pine A'),
    paletteColor(0x2f6047, 'pine', 'pineGreen', 'foliagePine', 'treeGreen'));
  addFoliage(pineB, mergeOrThrow([coneAt(1.25, 2.2, 1.9), coneAt(1.0, 1.9, 3.0), coneAt(0.75, 1.7, 4.0), coneAt(0.5, 1.5, 4.9)], 'pine B'),
    paletteColor(0x1f3a3c, 'pineDark'));
  addFoliage(pineC, mergeOrThrow([coneAt(1.85, 2.4, 1.9), coneAt(1.3, 2.2, 3.3), coneAt(0.7, 1.6, 4.85)], 'pine C'),
    paletteColor(0x2e6f6a, 'pineBlueGreen'));
  { // snow-loaded tips on ~40% of pines (same local space / instance matrices)
    const tip = new THREE.ConeGeometry(0.52, 1.15, 8);
    tip.translate(0, 5.15, 0);
    addFoliage(snowTips, tip, paletteColor(0xf4f1ff, 'snowLit', 'snowMid'));
  }
  const autumnGeo = (): THREE.BufferGeometry => {
    const blob = (r:number, x:number, y:number, z:number) => {
      const g = new THREE.IcosahedronGeometry(r, 1);
      const pa = g.attributes.position;
      for(let vi=0; vi<pa.count; vi++){
        const vx=pa.getX(vi), vy=pa.getY(vi), vz=pa.getZ(vi);
        const h = Math.abs(Math.sin(vx*12.9 + vy*78.2 + vz*37.7)*43758.5)%1;
        const f = 0.8 + h*0.42;
        pa.setXYZ(vi, vx*f, vy*f, vz*f);
      }
      g.computeVertexNormals();
      g.translate(x,y,z);
      return g;
    };
    return mergeOrThrow([blob(1.5,0,2.9,0), blob(1.05,0.95,3.55,0.4), blob(0.9,-0.9,3.65,-0.35)], 'autumn foliage');
  };
  addFoliage(autumnA, autumnGeo(), paletteColor(0xe07840, 'autumn'));
  addFoliage(autumnB, autumnGeo(), paletteColor(0xc93b2e, 'autumnRed', 'leafRed'));

  // ---- 7. Mountains ---------------------------------------------------------
  {
    const rockGeoms: THREE.BufferGeometry[] = [];
    const rockDarkGeoms: THREE.BufferGeometry[] = [];
    const nearGeoms: THREE.BufferGeometry[] = [];
    const capGeoms: THREE.BufferGeometry[] = [];

    const addPeak = (d: PeakDef, bucket: THREE.BufferGeometry[], capFrac: number) => {
      const ry = Math.atan2(d.x, d.z); // local +Z radial, local X tangential (elongated along horizon)
      const rockGeo = facetedCone(d.r, d.h, d.seg, d.lean);
      rockGeo.translate(0, d.h / 2 - 1.5, 0);
      bucket.push(transformed(rockGeo, d.x, 0, d.z, ry, d.elong, 1, d.depth));

      // Snow cap: separate brighter cone over the top ~26-30%, slightly
      // oversize skirt so it envelops the jittered rock top.
      const capH = d.h * capFrac;
      const capR = d.r * (capFrac * 0.62 + 0.015);
      const capGeo = facetedCone(capR, capH, d.seg, d.lean, 0.06);
      capGeo.translate(0, d.h - 1.5 - capH / 2 + 0.35, 0);
      capGeoms.push(transformed(capGeo, d.x, 0, d.z, ry, d.elong, 1, d.depth));
    };

    for (const d of MAIN_PEAKS) addPeak(d, d.dark ? rockDarkGeoms : rockGeoms, 0.22);
    for (const d of NEAR_PEAKS) addPeak(d, nearGeoms, 0.2);

    if (rockGeoms.length) {
      addCel(group, new THREE.Mesh(mergeOrThrow(rockGeoms, 'mountains')), {
        color: paletteColor(0x3e3854, 'rockDark', 'rock'),
        ramp: [0x2b2642, 0x3e3854, 0x554b73, 0x6a6180], outlinePx: 1.7, fog: false,
      });
    }
    if (rockDarkGeoms.length) {
      addCel(group, new THREE.Mesh(mergeOrThrow(rockDarkGeoms, 'dark mountains')), {
        color: paletteColor(0x2f2a44, 'rockDark'),
        ramp: [0x211c33, 0x2f2a44, 0x3e3854, 0x4a4266], outlinePx: 1.7, fog: false,
      });
    }
    if (nearGeoms.length) {
      addCel(group, new THREE.Mesh(mergeOrThrow(nearGeoms, 'near ridge')), {
        color: paletteColor(0x27223a, 'rockDark'),
        ramp: [0x1b1829, 0x27223a, 0x332d4a, 0x3e3854], outlinePx: 1.7, fog: false,
      });
    }
    if (capGeoms.length) {
      addCel(group, new THREE.Mesh(mergeOrThrow(capGeoms, 'snow caps')), {
        color: paletteColor(0xf4f1ff, 'snowLit', 'snowCap', 'snowTop', 'snowMid'),
        ramp: [0xb3a8d9, 0xdcd6f2, 0xf4f1ff, 0xffffff], outlinePx: 1.7, fog: false,
      });
    }
  }

  // ---- 8. Corner flags: built by goalDetail.ts together with the goals ----
  // (taller tapered poles, gold finials, team sleeves and a vertex-animated
  //  waving pennant at each of the four corners; see group 'goal-dressing'.)

  // ---- 9. Sideline banner posts + flags -------------------------------------
  {
    const postGeoms: THREE.BufferGeometry[] = [];
    const flagShape = new THREE.Shape();
    flagShape.moveTo(0, 0);
    flagShape.lineTo(1.15, -0.27);
    flagShape.lineTo(0, -0.54);
    flagShape.closePath();
    const flagGeo = new THREE.ShapeGeometry(flagShape);
    const flagColors = [
      paletteColor(0x2b6fe4, 'teamBlue'),
      paletteColor(0xf6f8ff, 'white', 'lineWhite'),
      paletteColor(0xe23b3b, 'teamRed'),
    ];
    let idx = 0;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 12; i++) {
        const x = -66 + i * 12;
        const z = side * 43;
        postGeoms.push(tubeGeometry(v3(x, 0, z), v3(x, 2.15, z), 0.045, 6));
        const pivot = new THREE.Group();
        pivot.position.set(x, 2.12, z);
        const flag = new THREE.Mesh(flagGeo);
        cel(flag, { color: flagColors[idx % flagColors.length], side: THREE.DoubleSide, unlit: true, fog: true });
        pivot.add(flag);
        group.add(pivot);
        flutters.push({ obj: pivot, phase: idx * 0.83, baseY: 0, kind: 'banner' });
        idx++;
      }
    }
    addCel(group, new THREE.Mesh(mergeOrThrow(postGeoms, 'banner posts')), {
      color: paletteColor(0x3a334d, 'postDark', 'darkPurple', 'poleDark'), fog: true,
    });
  }

  // ---- 10. (Floodlight towers now live in stadium.ts: four 23 m masts with
  //          glowing lamp arrays, additive halos and snow-spill pools at the
  //          same corner positions as the old 14 m poles.) ---------------------

  // ---- 11. Scattered snow rocks ----------------------------------------------
  {
    const geo = new THREE.IcosahedronGeometry(1, 0);
    const rocks = new THREE.InstancedMesh(geo, undefined as unknown as THREE.Material, 90);
    rocks.frustumCulled = false;
    cel(rocks, { color: paletteColor(0x8d84a3, 'rockViolet', 'snowRock', 'rockLight', 'rock'), outlinePx: 1.3, fog: true });
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    let placedCount = 0;
    const placeRock = (x: number, z: number, s: number) => {
      euler.set(rng.range(-0.4, 0.4), rng.next() * Math.PI * 2, rng.range(-0.4, 0.4));
      quat.setFromEuler(euler);
      const m = new THREE.Matrix4().compose(v3(x, s * 0.3, z), quat, v3(s, s * rng.range(0.5, 0.8), s));
      rocks.setMatrixAt(placedCount++, m);
    };
    // scattered field rocks
    let attempts = 0;
    while (placedCount < 54 && attempts++ < 600) {
      const p = ringPoint(58, 115, 44, 85);
      if (insidePeakFootprint(p.x, p.z) || nearFloodlight(p.x, p.z)) continue;
      placeRock(p.x, p.z, rng.range(0.4, 1.4));
    }
    // dense clusters just outside the four pitch corners (foreground richness)
    const cornerCentres: Array<[number, number]> = [[76, 46], [-76, 46], [76, -46], [-76, -46]];
    attempts = 0;
    while (placedCount < 90 && attempts++ < 600) {
      const c = cornerCentres[placedCount % 4];
      const x = c[0] + rng.range(-6, 6);
      const z = c[1] + rng.range(-5, 5);
      if (Math.abs(x) < 78 && Math.abs(z) < 48) continue;
      if (nearFloodlight(x, z) || insidePeakFootprint(x, z)) continue;
      placeRock(x, z, rng.range(0.5, 1.3));
    }
    rocks.count = placedCount;
    rocks.instanceMatrix.needsUpdate = true;
    group.add(rocks);
  }

  // ---- 12. (Removed) geometric cel clouds ------------------------------------
  // This block used to build 14 x 3 x 2 = 84 cloud meshes and 84 unlit
  // ShaderMaterials, but it never added a single mesh to `cloudGroup` (the
  // group stayed empty), so it only leaked ~84 materials at boot and rotated
  // nothing. The sky's own cloud layer (src/render/sky.ts) is what actually
  // draws. Do not restore the meshes one-by-one: 84 draws for ~30k tris.
  // Nothing after this point reads the seeded world rng (buildStadium uses its
  // own Rng(90210)), so removing these draws does not move any other prop.

  // ---- 13. Stadium bowl ------------------------------------------------------
  // Stands, crowd, ad boards, floodlights, snow banks, bunting, scoreboard —
  // see stadium.ts. The update hook below drives its crowd bob + glow pulse.
  const stadium = buildStadium();
  group.add(stadium.group);

  return {
    group,
    update(_dt: number, t: number, camPos: THREE.Vector3): void {
      stadium.update(_dt, t, camPos);
      goalDressing.update(t);
      for (const f of flutters) {
        f.obj.rotation.z = Math.sin(t * 2.4 + f.phase) * 0.14;
        f.obj.rotation.y = f.baseY + Math.sin(t * 1.9 + f.phase * 1.3) * 0.1;
      }
    },
  };
}
