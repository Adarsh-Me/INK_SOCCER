/**
 * INK STRIKER — goal, net and corner-flag dressing ("goalDetail" layer).
 *
 * The gameplay goal geometry (posts at x = ±halfL, z = ±goalWidth/2, bar at
 * y = goalHeight, net recess = goalDepth) is owned by CONFIG.pitch and the
 * ball physics in soccer/physics.ts. Everything here is COSMETIC and keeps
 * every frame axis exactly where the old flat goal had it, so scoring, post
 * bounces and net absorb are untouched:
 *
 *   - chunky tapered posts + crossbar (thicker around the same axes), bigger
 *     wraparound joint spheres, team-colour sleeve bands + end caps with gold
 *     ferrule rings, dark ink-violet back cage for depth, snow load on the
 *     crossbar and post tops, snow drifts at the post bases / under the net
 *   - sagging segmented nets (back / sloping top / both sides) built from the
 *     existing makeNetTexture, a translucent dark "recess" box behind the
 *     mesh so the goal reads as a deep pocket, a cream rim-tape on the net
 *     edges and a snow-dusted bottom hem
 *   - goal-mouth dressing: additive team-coloured goal-line strip + crease arc
 *     + soft zone wash on the pitch, and a soft contact shadow under the frame
 *   - four corner flags: taller tapered poles, gold finial, team sleeve and a
 *     vertex-animated waving pennant (4 corners stay at ±halfL, ±halfW)
 *
 * Draw-call budget for the whole layer (both ends): frame 2 (main+outline),
 * cage 2, gold 2, snow 2, accent 4 (2 per team), nets 2, tape 1, backdrop 1,
 * shadow 1, zone decal 1, pennants up to 4 (bounding-sphere culled when
 * off-screen) → 22 max, 18 in a typical goal shot; the old flat goals+flags
 * cost 14. Per-frame work is tiny: rewrite the 4 pennant position/normal
 * buffers, their pivot sway, and one opacity pulse on the zone decal.
 *
 * Built by world.ts, which forwards world.update(dt, t) to update(t).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../core/config';
import { HEX } from '../render/palette';
import { applyCel, createCelMaterial, type CelOptions } from '../render/celMaterial';

export interface GoalDressingRefs {
  group: THREE.Group;
  update(t: number): void;
}

// ── Art direction ─────────────────────────────────────────────────────────────
// Explicit cel ramps (shadow → lit), authored to sit with the stadium bowl:
// violet-shadowed snow, ink-violet cage, saturated team accents with a warm
// key band, gold ferrule details.
const RAMP_FRAME = [0x7d73ab, 0xb6aedc, 0xebe7fb, 0xfff8ea];
const RAMP_SNOW = [0x9a8fc8, 0xcdc6eb, 0xf1eeff, 0xffffff];
const RAMP_CAGE = [0x171326, 0x28213f, 0x3c335b, 0x574b7d];
const RAMP_GOLD = [0x7a3c2a, 0xc1772b, 0xf2b437, 0xffe491];
const RAMP_RED = [0x4a1b4c, 0x8d1c37, 0xd72b37, 0xff6b54];
const RAMP_BLUE = [0x1b2462, 0x24409c, 0x2a66ea, 0x71acff];

const FRAME_COLOR = 0xf1edff;
const SNOW_COLOR = HEX.snowLit;
const CAGE_COLOR = 0x322a4e;
const TAPE_COLOR = 0xffe8b4;

interface TeamLook {
  sign: 1 | -1;
  base: number;
  ramp: number[];
  netTint: number;
  glow: number;
}

const TEAMS: TeamLook[] = [
  { sign: 1, base: HEX.teamRed, ramp: RAMP_RED, netTint: 0xffa08f, glow: 0xff6550 },
  { sign: -1, base: HEX.teamBlue, ramp: RAMP_BLUE, netTint: 0xa8c8ff, glow: 0x5596ff },
];

// ── Shared geometry constants (gameplay axes never move) ─────────────────────
const BACK_TOP = CONFIG.pitch.goalHeight - 0.08; // back rail sits 8 cm under the bar
const BAR_R = 0.16;                               // crossbar radius (was 0.13)
const POST_R_TOP = 0.155;                         // was 0.13
const POST_R_BASE = 0.185;                        // subtle taper: heavier at the foot
const EXT = CONFIG.pitch.goalWidth / 2 + 0.14;    // crossbar overhang past the posts
const NET_TILE = 7.2;                             // same cord spacing as the old flat net
const NET_SAG_BACK = 0.19;
const NET_SAG_SIDE = 0.11;
const NET_SAG_TOP = 0.09;
const CLOTH_LEN = 1.12;
const CLOTH_HALF_H = 0.28;

// ── Small geometry helpers ────────────────────────────────────────────────────
const v3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** Cylinder from a → b with independent end radii (a = bottom/start, b = top/end). */
function taperedTube(a: THREE.Vector3, b: THREE.Vector3, rA: number, rB: number, radial = 12): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(0.0001, dir.length());
  const geo = new THREE.CylinderGeometry(rB, rA, len, radial, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), dir.clone().normalize());
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  geo.applyMatrix4(new THREE.Matrix4().compose(mid, q, v3(1, 1, 1)));
  return geo;
}

function ballAt(x: number, y: number, z: number, r: number, wSeg = 12, hSeg = 8): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, wSeg, hSeg);
  g.translate(x, y, z);
  return g;
}

/** Ferrule / collar ring. `axis` is the axis the ring encircles ('z' = crossbar). */
function ringAt(x: number, y: number, z: number, axis: 'x' | 'y' | 'z', R: number, r: number, seg = 16): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(R, r, 5, seg);
  if (axis === 'y') g.rotateX(Math.PI / 2);
  else if (axis === 'x') g.rotateY(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

/** Lumpy low-poly snow blob: position-keyed radial noise so sphere seams stay tight. */
function snowBlob(
  x: number, y: number, z: number, r: number,
  sx = 1, sy = 0.6, sz = 1, segW = 8, segH = 5,
): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, segW, segH);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
    const n = 1
      + 0.13 * Math.sin(px * 5.1 + py * 8.3 + pz * 4.3 + x * 0.7 + z * 1.1)
      + 0.07 * Math.sin(px * 9.7 - py * 6.1 + pz * 8.9 + z * 0.9);
    p.setXYZ(i, px * n, py * n, pz * n);
  }
  g.computeVertexNormals();
  g.scale(r * sx, r * sy, r * sz);
  g.translate(x, y, z);
  return g;
}

/** Snow load lying along the top of the crossbar: a lumpy half-shell tube. */
function snowRidge(frontX: number, barY: number, barR: number, z0: number, z1: number, seed: number): THREE.BufferGeometry {
  const NZ = 28;
  const NA = 6;
  const a0 = -0.24 * Math.PI;
  const a1 = 1.24 * Math.PI;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const row = NA + 1;
  for (let i = 0; i <= NZ; i++) {
    const t = i / NZ;
    const z = z0 + (z1 - z0) * t;
    const e = Math.min(1, t / 0.1, (1 - t) / 0.1);
    const taper = e * e * (3 - 2 * e);
    const lump = 0.5 + 0.5 * Math.sin(z * 1.62 + seed) * Math.sin(z * 0.71 + seed * 1.9 + 0.5);
    const th = (0.052 + 0.095 * lump + 0.015 * Math.sin(z * 4.1 + seed * 0.7)) * taper;
    for (let j = 0; j <= NA; j++) {
      const a = a0 + (a1 - a0) * (j / NA);
      const top = Math.max(0, Math.sin(a));
      const rr = barR + 0.006 + th * (0.18 + 0.82 * Math.pow(top, 0.7));
      pos.push(frontX + Math.cos(a) * rr, barY + Math.sin(a) * rr * 1.03, z);
      uv.push(t, j / NA);
    }
  }
  for (let i = 0; i < NZ; i++) {
    for (let j = 0; j < NA; j++) {
      const a = i * row + j;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // outward winding: (b-a) = +z, (c-a) = +angle → z × angle = outward
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Indexed quad p0→p1→p2→p3 (counter-clockwise) with explicit UVs [u0,v0,…,u3,v3]. */
function quadGeo(
  p0: [number, number, number], p1: [number, number, number],
  p2: [number, number, number], p3: [number, number, number],
  uv: [number, number, number, number, number, number, number, number] = [0, 0, 1, 0, 1, 1, 0, 1],
): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...p0, ...p1, ...p2, ...p3], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}

/** Indexed parametric grid (nu × nv quads); fn returns [x,y,z,u,v]. */
function gridGeo(nu: number, nv: number, fn: (u: number, v: number) => number[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const row = nu + 1;
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const q = fn(u, v);
      pos.push(q[0]!, q[1]!, q[2]!);
      uv.push(q[3]!, q[4]!);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function mergeOrThrow(geoms: THREE.BufferGeometry[], label: string): THREE.BufferGeometry {
  const merged = mergeGeometries(geoms, false);
  if (!merged) throw new Error(`goalDetail: mergeGeometries failed for ${label}`);
  return merged;
}

// ── Procedural canvas textures ────────────────────────────────────────────────
function canvasTexture(cv: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Dark violet "recess" gradient for the open box behind the net (v=1 is top). */
function makeBackdropTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 128;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('goalDetail: 2d context unavailable');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(19,14,38,0.54)');
  g.addColorStop(0.42, 'rgba(25,19,50,0.40)');
  g.addColorStop(1, 'rgba(36,27,64,0.20)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 128);
  return canvasTexture(cv, true);
}

/** Soft elongated contact shadow under / around the goal. */
function makeShadowTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 128;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('goalDetail: 2d context unavailable');
  const gx = ctx.createLinearGradient(0, 0, W, 0);
  gx.addColorStop(0, 'rgba(23,17,44,0)');
  gx.addColorStop(0.26, 'rgba(23,17,44,0.50)');
  gx.addColorStop(0.72, 'rgba(23,17,44,0.58)');
  gx.addColorStop(1, 'rgba(23,17,44,0.36)');
  ctx.fillStyle = gx;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'destination-in';
  const gy = ctx.createLinearGradient(0, 0, 0, H);
  gy.addColorStop(0, 'rgba(0,0,0,0)');
  gy.addColorStop(0.16, 'rgba(0,0,0,1)');
  gy.addColorStop(0.84, 'rgba(0,0,0,1)');
  gy.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gy;
  ctx.fillRect(0, 0, W, H);
  return canvasTexture(cv, true);
}

/**
 * Goal-mouth ground decal (14 m deep × 22 m wide, tinted by vertex colour):
 *   u = 0 far into the pitch … u = 1 at the goal line
 *   a faint zone wash, a team-colour crease arc 5.3 m out, and a glowing
 *   goal-line strip across the mouth.
 */
function makeGoalZoneTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 1024;
  const DEPTH = 14;
  const SPAN = 22;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('goalDetail: 2d context unavailable');
  const PX = W / DEPTH;
  const PZ = H / SPAN;
  const gx = W;
  const cy = H / 2;
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';

  // soft zone wash: brightest at the mouth, dying into the six-yard box
  ctx.save();
  ctx.translate(gx, cy);
  ctx.scale(PX, PZ);
  const wash = ctx.createRadialGradient(0, 0, 0.3, 0, 0, 9.0);
  wash.addColorStop(0, 'rgba(255,255,255,0.17)');
  wash.addColorStop(0.4, 'rgba(255,255,255,0.10)');
  wash.addColorStop(0.72, 'rgba(255,255,255,0.03)');
  wash.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = wash;
  ctx.beginPath();
  ctx.arc(0, 0, 9.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // crease arc (radius 5.3 m from the middle of the goal line)
  ctx.save();
  ctx.translate(gx, cy);
  ctx.scale(PX, PZ);
  ctx.lineCap = 'round';
  const arc = (r: number, w: number, a: string): void => {
    ctx.strokeStyle = a;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(0, 0, r, Math.PI / 2, Math.PI * 1.5);
    ctx.stroke();
  };
  arc(5.15, 0.62, 'rgba(255,255,255,0.028)');
  arc(5.15, 0.34, 'rgba(255,255,255,0.05)');
  arc(5.15, 0.17, 'rgba(255,255,255,0.15)');
  arc(5.15, 0.085, 'rgba(255,255,255,0.52)');
  ctx.restore();

  // glowing goal-line strip across the mouth (+ a little past each post)
  const x0 = W - 0.7 * PX;
  const y0 = cy - 6.6 * PZ;
  const hgt = 13.2 * PZ;
  const line = ctx.createLinearGradient(x0, 0, W, 0);
  line.addColorStop(0, 'rgba(255,255,255,0)');
  line.addColorStop(0.36, 'rgba(255,255,255,0.10)');
  line.addColorStop(0.72, 'rgba(255,255,255,0.30)');
  line.addColorStop(0.9, 'rgba(255,255,255,0.56)');
  line.addColorStop(1, 'rgba(255,255,255,0.44)');
  ctx.fillStyle = line;
  ctx.fillRect(x0, y0, W - x0, hgt);

  // little corner ticks where the strip meets the posts (reads as a frame)
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(W - 0.2 * PX, cy - 6.45 * PZ, 0.2 * PX, 0.13 * PZ);
  ctx.fillRect(W - 0.2 * PX, cy + 6.32 * PZ, 0.2 * PX, 0.13 * PZ);

  const tex = canvasTexture(cv, true);
  tex.anisotropy = 4;
  return tex;
}

// ── Waving pennant cloth ─────────────────────────────────────────────────────
interface ClothGeo {
  geometry: THREE.BufferGeometry;
  base: Float32Array;
  us: Float32Array;
}

interface ClothRef {
  pivot: THREE.Group;
  geometry: THREE.BufferGeometry;
  attribute: THREE.BufferAttribute;
  base: Float32Array;
  us: Float32Array;
  phase: number;
  baseY: number;
}

function buildClothGeometry(): ClothGeo {
  const COLS = 12;
  const ROWS = 3;
  const count = (COLS + 1) * (ROWS + 1);
  const base = new Float32Array(count * 2);
  const us = new Float32Array(count);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  let k = 0;
  for (let j = 0; j <= ROWS; j++) {
    const v = j / ROWS;
    for (let i = 0; i <= COLS; i++) {
      const u = i / COLS;
      const x = u * CLOTH_LEN;
      const y = (0.5 - v) * 2 * CLOTH_HALF_H * (1 - u);
      base[k * 2] = x;
      base[k * 2 + 1] = y;
      us[k] = u;
      pos.push(x, y, 0);
      uv.push(u, 1 - v);
      k++;
    }
  }
  const row = COLS + 1;
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  return { geometry, base, us };
}

/** Rewrite one pennant's vertices: a travelling wave that grows toward the tip. */
function waveCloth(c: ClothRef, t: number): void {
  const p = c.attribute;
  for (let i = 0; i < p.count; i++) {
    const u = c.us[i]!;
    const bx = c.base[i * 2]!;
    const by = c.base[i * 2 + 1]!;
    const amp = 0.29 * Math.pow(u, 1.15);
    const w1 = Math.sin(u * 5.3 - t * 5.6 + c.phase);
    const w2 = Math.sin(u * 9.1 - t * 8.3 + c.phase * 1.7 + 0.7);
    const z = amp * (w1 + 0.34 * w2);
    const y = by - 0.075 * u * u * (0.65 + 0.35 * Math.sin(u * 4.4 - t * 5.0 + c.phase))
      - 0.035 * u * Math.sin(u * 4.1 - t * 6.4 + c.phase + 1.1);
    const x = bx * (1 - 0.045 * u * (0.5 + 0.5 * w1));
    p.setXYZ(i, x, y, z);
  }
  p.needsUpdate = true;
  c.geometry.computeVertexNormals();
}

// ── Builder ──────────────────────────────────────────────────────────────────
export function buildGoalDressing(netTex: THREE.Texture): GoalDressingRefs {
  const group = new THREE.Group();
  group.name = 'goal-dressing';

  const halfL = CONFIG.pitch.length / 2;
  const halfW = CONFIG.pitch.width / 2;
  const goalW = CONFIG.pitch.goalWidth;
  const goalH = CONFIG.pitch.goalHeight;
  const goalD = CONFIG.pitch.goalDepth;
  const halfGW = goalW / 2;

  // Geometry buckets shared across both ends (one material / one draw each).
  const white: THREE.BufferGeometry[] = [];      // front frame, joints, corner poles
  const cage: THREE.BufferGeometry[] = [];       // dark back cage + flag plinths
  const gold: THREE.BufferGeometry[] = [];       // ferrules, studs, finials
  const snow: THREE.BufferGeometry[] = [];       // snow load, caps, drifts
  const tape: THREE.BufferGeometry[] = [];       // cream net rim tape
  const accent: Record<1 | -1, THREE.BufferGeometry[]> = { 1: [], [-1]: [] };
  const backdrop: THREE.BufferGeometry[] = [];   // recess box behind the net
  const shadowGeoms: THREE.BufferGeometry[] = []; // contact shadow quads
  const decalGeoms: THREE.BufferGeometry[] = [];  // ground glow quads (vertex colour)
  const clothRefs: ClothRef[] = [];

  for (const team of TEAMS) {
    const sign: 1 | -1 = team.sign;
    const frontX = sign * halfL;
    const backX = sign * (halfL + goalD);
    const A = accent[sign];

    // ── 1. Front frame: tapered posts, chunky crossbar, big joint spheres ──
    for (const zs of [-1, 1] as const) {
      const z = zs * halfGW;
      white.push(taperedTube(v3(frontX, 0, z), v3(frontX, goalH, z), POST_R_BASE, POST_R_TOP, 14));
      white.push(ballAt(frontX, goalH, z, 0.225, 12, 8)); // top corner joint
      white.push(ballAt(frontX, 0.03, z, 0.2, 10, 6));     // foot knuckle
    }
    white.push(taperedTube(v3(frontX, goalH, -EXT), v3(frontX, goalH, EXT), BAR_R, BAR_R, 14));

    // ── 2. Team-colour wraps: centre + end sleeves, post sleeves, base collars,
    //       crossbar end caps ────────────────────────────────────────────────
    A.push(taperedTube(v3(frontX, goalH, -1.25), v3(frontX, goalH, 1.25), 0.197, 0.197, 14));
    for (const zs of [-1, 1] as const) {
      const z = zs * halfGW;
      A.push(taperedTube(v3(frontX, goalH, zs * (halfGW - 0.74)), v3(frontX, goalH, zs * EXT), 0.197, 0.197, 14));
      A.push(ballAt(frontX, goalH, zs * (EXT + 0.045), 0.205, 12, 8)); // rounded end cap
      A.push(taperedTube(v3(frontX, goalH - 0.84, z), v3(frontX, goalH - 0.14, z), 0.198, 0.198, 14)); // post top sleeve
      A.push(taperedTube(v3(frontX, 0.02, z), v3(frontX, 0.34, z), 0.24, 0.205, 14));                  // base collar
    }

    // ── 3. Gold ferrule rings / studs ──────────────────────────────────────
    for (const zs of [-1, 1] as const) {
      const z = zs * halfGW;
      gold.push(ringAt(frontX, goalH, 1.25, 'z', 0.199, 0.024));
      gold.push(ringAt(frontX, goalH, -1.25, 'z', 0.199, 0.024));
      gold.push(ringAt(frontX, goalH, zs * (EXT - 0.055), 'z', 0.199, 0.024));
      gold.push(ringAt(frontX, goalH - 0.84, z, 'y', 0.2, 0.024));
      gold.push(ringAt(frontX, 0.35, z, 'y', 0.196, 0.027));
      gold.push(ballAt(frontX - sign * 0.208, goalH, z, 0.072, 8, 6)); // rivet on the top joint, pitch side
    }

    // ── 4. Dark back cage: back posts, top rails, floor rails, diagonals ───
    for (const zs of [-1, 1] as const) {
      const z = zs * halfGW;
      cage.push(taperedTube(v3(backX, 0, z), v3(backX, BACK_TOP, z), 0.066, 0.052, 8));
      cage.push(taperedTube(v3(frontX, goalH, z), v3(backX, BACK_TOP, z), 0.058, 0.05, 8));
      cage.push(taperedTube(v3(frontX, 0.045, z), v3(backX, 0.045, z), 0.056, 0.05, 8));
      cage.push(taperedTube(v3(frontX, goalH - 0.03, z), v3(backX, 0.055, z), 0.036, 0.03, 6));
      cage.push(ballAt(backX, BACK_TOP, z, 0.085, 8, 6));
      cage.push(ballAt(backX, 0.05, z, 0.078, 8, 6));
    }
    cage.push(taperedTube(v3(backX, 0.045, -halfGW), v3(backX, 0.045, halfGW), 0.06, 0.06, 8));
    cage.push(taperedTube(v3(backX, BACK_TOP, -halfGW), v3(backX, BACK_TOP, halfGW), 0.058, 0.058, 8));

    // ── 5. Snow load: ridge on the bar, caps on joints / back posts, drifts ─
    snow.push(snowRidge(frontX, goalH, BAR_R, -(halfGW - 0.28), halfGW - 0.28, 1.3 + sign * 0.9));
    // extra clumps riding the ridge so the silhouette is hand-sculpted
    for (const [cz, cr] of [[-4.15, 0.18], [-2.65, 0.2], [-0.85, 0.17], [0.55, 0.21], [2.05, 0.19], [3.45, 0.21], [4.6, 0.17]] as const) {
      snow.push(snowBlob(frontX + sign * 0.02, goalH + 0.175, cz, cr * 1.25, 1.0, 0.68, 1.35, 7, 4));
    }
    for (const zs of [-1, 1] as const) {
      const z = zs * halfGW;
      // snow cap sitting on the top corner joint
      snow.push(snowBlob(frontX, goalH + 0.21, z, 0.26, 1.08, 0.62, 1.08, 8, 5));
      snow.push(snowBlob(frontX + sign * 0.1, goalH + 0.16, z + zs * 0.16, 0.19, 1.0, 0.66, 1.0, 7, 4));
      // little cap on the back post top
      snow.push(snowBlob(backX, BACK_TOP + 0.07, z, 0.135, 1.1, 0.72, 1.1, 7, 4));
      // drift around the front post foot (mostly outside / behind the post so
      // the mouth stays clear)
      snow.push(snowBlob(frontX - sign * 0.25, 0.02, z + zs * 0.3, 0.33, 1.05, 0.5, 1.05, 7, 4));
      snow.push(snowBlob(frontX + sign * 0.24, 0.02, z + zs * 0.32, 0.37, 1.05, 0.52, 1.0, 7, 4));
      snow.push(snowBlob(frontX + sign * 0.4, 0.02, z - zs * 0.05, 0.3, 1.0, 0.46, 1.05, 7, 4));
      snow.push(snowBlob(frontX - sign * 0.05, 0.02, z + zs * 0.12, 0.3, 1.1, 0.6, 1.05, 7, 4));
      // drift at the back post foot
      snow.push(snowBlob(backX + sign * 0.04, 0.02, z + zs * 0.14, 0.31, 1.05, 0.52, 1.05, 7, 4));
    }
    // snow-dusted bottom hem: a lumpy drift tucked under the back net + sides
    for (let i = 0; i < 9; i++) {
      const z = -5.35 + i * 1.34;
      const r = 0.32 + 0.06 * Math.abs(Math.sin(i * 2.37 + 0.4));
      const xIn = 0.1 + 0.055 * Math.sin(i * 1.7 + 0.5);
      snow.push(snowBlob(backX - sign * xIn, 0.015, z, r, 0.95, 0.42, 2.0, 7, 4));
    }
    for (const zs of [-1, 1] as const) {
      for (const dx of [0.9, 1.9, 2.8]) {
        snow.push(snowBlob(frontX + sign * dx, 0.015, zs * (halfGW - 0.1), 0.27, 2.0, 0.4, 0.95, 7, 4));
      }
    }

    // ── 6. Nets: sagging back / top / side grids built from makeNetTexture ──
    const netGeoms: THREE.BufferGeometry[] = [];
    // back: belly in toward the pitch, fixed all round
    netGeoms.push(gridGeo(18, 8, (u, v) => {
      const z = -halfGW + goalW * u;
      const y = 0.015 + (BACK_TOP - 0.015) * v;
      const sagZ = Math.pow(Math.sin(Math.PI * u), 0.85);
      const sagV = Math.pow(Math.sin(Math.PI * v), 0.9);
      const x = backX + sign * 0.02 - sign * NET_SAG_BACK * sagZ * (0.35 + 0.65 * sagV);
      return [x, y, z, (z + halfGW) / NET_TILE, y / NET_TILE];
    }));
    // sloping top: swag between bar and back rail
    netGeoms.push(gridGeo(18, 5, (u, v) => {
      const z = -halfGW + goalW * u;
      const x = frontX + (backX - frontX) * v;
      const yBase = goalH + (BACK_TOP - goalH) * v;
      const y = yBase - NET_SAG_TOP * Math.pow(Math.sin(Math.PI * u), 0.9) * Math.pow(Math.sin(Math.PI * v), 0.85);
      return [x, y, z, (x - frontX) / NET_TILE, (z + halfGW) / NET_TILE];
    }));
    // sides: bow slightly inward mid-panel
    for (const zs of [-1, 1] as const) {
      netGeoms.push(gridGeo(7, 5, (u, v) => {
        const x = frontX + (backX - frontX) * u;
        const top = goalH + (BACK_TOP - goalH) * u;
        const y = 0.015 + (top - 0.015) * v;
        const sag = Math.pow(Math.sin(Math.PI * u), 0.85) * Math.pow(Math.sin(Math.PI * v), 0.9);
        const z = zs * (halfGW - NET_SAG_SIDE * sag);
        return [x, y, z, (x - frontX) / NET_TILE, y / NET_TILE];
      }));
    }
    const net = new THREE.Mesh(mergeOrThrow(netGeoms, `goal net ${sign}`));
    net.name = `goal-net-${sign > 0 ? 'red' : 'blue'}`;
    net.renderOrder = 3;
    applyCel(net, {
      color: team.netTint,
      map: netTex,
      transparent: true,
      alphaTest: 0.15,
      side: THREE.DoubleSide,
      unlit: true,
      fog: true,
      depthWrite: false,
    });
    group.add(net);

    // ── 7. Cream rim tape around the net edges (double-sided, unlit) ───────
    // back-top edge (along the back rail), slightly proud of the net
    tape.push(taperedTube(v3(backX - sign * 0.035, BACK_TOP - 0.045, -halfGW), v3(backX - sign * 0.035, BACK_TOP - 0.045, halfGW), 0.043, 0.043, 6));
    // back-bottom edge (above the hem drift)
    tape.push(taperedTube(v3(backX - sign * 0.06, 0.16, -halfGW + 0.05), v3(backX - sign * 0.06, 0.16, halfGW - 0.05), 0.046, 0.046, 6));
    // back vertical edges
    for (const zs of [-1, 1] as const) {
      const z = zs * (halfGW - 0.035);
      tape.push(taperedTube(v3(backX - sign * 0.03, 0.16, z), v3(backX - sign * 0.03, BACK_TOP - 0.05, z), 0.04, 0.04, 6));
      // side-net bottom edges
      tape.push(taperedTube(v3(frontX + sign * 0.02, 0.15, z), v3(backX - sign * 0.03, 0.15, z), 0.042, 0.042, 6));
      // side-net top edges (just under the cage top rail)
      tape.push(taperedTube(v3(frontX + sign * 0.04, goalH - 0.085, z), v3(backX - sign * 0.03, BACK_TOP - 0.06, z), 0.038, 0.038, 6));
    }

    // ── 8. Recess backdrop box (neutral, shared material) ─────────────────
    const bdx = backX + sign * 0.16;
    const zEdge = halfGW + 0.06;
    // back wall
    backdrop.push(quadGeo(
      [bdx, 0.02, -zEdge], [bdx, 0.02, zEdge], [bdx, BACK_TOP + 0.12, zEdge], [bdx, BACK_TOP + 0.12, -zEdge],
      [0, 0, 1, 0, 1, 1, 0, 1],
    ));
    // side walls
    for (const zs of [-1, 1] as const) {
      const z = zs * zEdge;
      const x0 = frontX + sign * 0.02;
      backdrop.push(quadGeo(
        [x0, 0.02, z], [bdx, 0.02, z], [bdx, BACK_TOP + 0.12, z], [x0, BACK_TOP + 0.12, z],
        [0, 0, 1, 0, 1, 1, 0, 1],
      ));
    }
    // floor: faint darkening inside the recess so the goal reads as a pocket
    backdrop.push(quadGeo(
      [frontX + sign * 0.02, 0.03, -zEdge], [bdx, 0.03, -zEdge],
      [bdx, 0.03, zEdge], [frontX + sign * 0.02, 0.03, zEdge],
      [0, 0.02, 1, 0.02, 1, 0.02, 0, 0.02],
    ));

    // ── 9. Contact shadow under the frame ──────────────────────────────────
    shadowGeoms.push(quadGeo(
      [frontX - sign * 1.5, 0.024, -zEdge - 0.8], [backX + sign * 0.4, 0.024, -zEdge - 0.8],
      [backX + sign * 0.4, 0.024, zEdge + 0.8], [frontX - sign * 1.5, 0.024, zEdge + 0.8],
      [0, 0, 1, 0, 1, 1, 0, 1],
    ));

    // ── 10. Goal-mouth ground glow quad (vertex colour = team glow) ────────
    const gy = 0.065;
    const dq = sign > 0
      ? quadGeo(
          [frontX - 14, gy, -11], [frontX, gy, -11], [frontX, gy, 11], [frontX - 14, gy, 11],
          [0, 0, 1, 0, 1, 1, 0, 1],
        )
      : quadGeo(
          [frontX, gy, -11], [frontX + 14, gy, -11], [frontX + 14, gy, 11], [frontX, gy, 11],
          [1, 0, 0, 0, 0, 1, 1, 1],
        );
    {
      const c = new THREE.Color(team.glow);
      const n = dq.getAttribute('position').count;
      const ca = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        ca[i * 3] = c.r;
        ca[i * 3 + 1] = c.g;
        ca[i * 3 + 2] = c.b;
      }
      dq.setAttribute('color', new THREE.BufferAttribute(ca, 3));
      decalGeoms.push(dq);
    }
  }

  // ── Corner flags: 4 corners, taller tapered poles, gold finial, team
  //    sleeve, snow mound and a cloth pennant that waves in update() ────────
  const clothMat = createCelMaterial({
    color: HEX.gold,
    ramp: RAMP_GOLD,
    side: THREE.DoubleSide,
    rimStrength: 0.22,
    specStrength: 0.3,
    fog: true,
  });
  {
    let idx = 0;
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const x = sx * halfL;
        const z = sz * halfW;
        const C = accent[sx]; // +X corners wear red, -X corners wear blue

        // pole + plinth
        white.push(taperedTube(v3(x, 0.16, z), v3(x, 2.5, z), 0.054, 0.034, 9));
        cage.push(taperedTube(v3(x, 0, z), v3(x, 0.22, z), 0.165, 0.12, 10));
        // team sleeve under the finial
        C.push(taperedTube(v3(x, 2.17, z), v3(x, 2.37, z), 0.06, 0.054, 10));
        gold.push(ringAt(x, 2.43, z, 'y', 0.054, 0.022, 14));
        gold.push(ballAt(x, 2.54, z, 0.092, 10, 7));
        gold.push(taperedTube(v3(x, 2.61, z), v3(x, 2.74, z), 0.026, 0.004, 8)); // spear tip
        gold.push(ringAt(x, 1.76, z, 'y', 0.06, 0.018, 12)); // hoist tie, lower
        gold.push(ringAt(x, 2.28, z, 'y', 0.06, 0.018, 12)); // hoist tie, upper
        // snow mound at the foot
        snow.push(snowBlob(x + sx * 0.2, 0.02, z + sz * 0.2, 0.52, 1.05, 0.42, 1.0, 8, 5));
        snow.push(snowBlob(x - sx * 0.2, 0.02, z - sz * 0.14, 0.36, 1.0, 0.5, 1.05, 7, 4));
        snow.push(snowBlob(x + sx * 0.06, 0.02, z - sz * 0.28, 0.28, 1.05, 0.48, 1.0, 7, 4));

        // waving pennant
        const pivot = new THREE.Group();
        pivot.position.set(x, 2.02, z);
        const dirX = -sx;
        const dirZ = -sz;
        const baseY = Math.atan2(-dirZ, dirX);
        pivot.rotation.y = baseY;
        const cloth = buildClothGeometry();
        const mesh = new THREE.Mesh(cloth.geometry, clothMat);
        mesh.name = `corner-pennant-${idx}`;
        // fixed bounding sphere: the wave moves ±0.3 m, so this covers every pose
        cloth.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.5, 0, 0), 1.45);
        mesh.frustumCulled = true;
        pivot.add(mesh);
        group.add(pivot);
        clothRefs.push({
          pivot,
          geometry: cloth.geometry,
          attribute: cloth.geometry.getAttribute('position') as THREE.BufferAttribute,
          base: cloth.base,
          us: cloth.us,
          phase: idx * 1.31 + 0.4,
          baseY,
        });
        idx++;
      }
    }
  }

  // ── Materials + meshes ─────────────────────────────────────────────────────
  const addCelMesh = (
    geoms: THREE.BufferGeometry[], label: string, opts: CelOptions, name: string,
  ): THREE.Mesh | null => {
    if (geoms.length === 0) return null;
    const mesh = new THREE.Mesh(mergeOrThrow(geoms, label));
    mesh.name = name;
    applyCel(mesh, opts);
    group.add(mesh);
    return mesh;
  };

  addCelMesh(white, 'goal frame', {
    color: FRAME_COLOR, ramp: RAMP_FRAME, outlinePx: 2.4, rimStrength: 0.18, specStrength: 0.28, fog: true,
  }, 'goal-frame');
  addCelMesh(cage, 'goal cage', {
    color: CAGE_COLOR, ramp: RAMP_CAGE, outlinePx: 1.25, fog: true,
  }, 'goal-cage');
  addCelMesh(gold, 'goal gold', {
    color: HEX.gold, ramp: RAMP_GOLD, outlinePx: 1.4, rimStrength: 0.2, specStrength: 0.55, fog: true,
  }, 'goal-gold');
  addCelMesh(snow, 'goal snow', {
    color: SNOW_COLOR, ramp: RAMP_SNOW, outlinePx: 1.5, rimStrength: 0.15, specStrength: 0.42, fog: true,
  }, 'goal-snow');
  const tapeMesh = addCelMesh(tape, 'net rim tape', {
    color: TAPE_COLOR, unlit: true, fog: true, side: THREE.DoubleSide,
  }, 'goal-net-tape');
  if (tapeMesh) tapeMesh.renderOrder = 2;
  for (const team of TEAMS) {
    addCelMesh(accent[team.sign], `goal accent ${team.sign}`, {
      color: team.base, ramp: team.ramp, outlinePx: 1.8, rimStrength: 0.22, specStrength: 0.35, fog: true,
    }, `goal-accent-${team.sign > 0 ? 'red' : 'blue'}`);
  }

  // recess backdrop
  const backdropMat = new THREE.MeshBasicMaterial({
    map: makeBackdropTexture(),
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  const backdropMesh = new THREE.Mesh(mergeOrThrow(backdrop, 'goal backdrop'), backdropMat);
  backdropMesh.name = 'goal-backdrop';
  backdropMesh.renderOrder = 1;
  backdropMesh.frustumCulled = false;
  group.add(backdropMesh);

  // contact shadow
  const shadowMat = new THREE.MeshBasicMaterial({
    map: makeShadowTexture(),
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  const shadowMesh = new THREE.Mesh(mergeOrThrow(shadowGeoms, 'goal shadow'), shadowMat);
  shadowMesh.name = 'goal-contact-shadow';
  shadowMesh.renderOrder = 0;
  shadowMesh.frustumCulled = false;
  group.add(shadowMesh);

  // goal-mouth glow (ground decal, additive, team-tinted via vertex colour)
  const decalMat = new THREE.MeshBasicMaterial({
    map: makeGoalZoneTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0.68,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  const decalMesh = new THREE.Mesh(mergeOrThrow(decalGeoms, 'goal zone decals'), decalMat);
  decalMesh.name = 'goal-zone-glow';
  decalMesh.renderOrder = 6;
  decalMesh.frustumCulled = false;
  group.add(decalMesh);

  // initial cloth pose so the very first rendered frame already waves
  for (const c of clothRefs) waveCloth(c, 0);

  return {
    group,
    update(t: number): void {
      for (const c of clothRefs) {
        waveCloth(c, t);
        c.pivot.rotation.y = c.baseY + Math.sin(t * 2.3 + c.phase) * 0.3;
        c.pivot.rotation.z = Math.sin(t * 3.6 + c.phase * 1.3) * 0.055;
      }
      // slow breathing on the goal-zone wash — subtle, never HUD-bright
      decalMat.opacity = 0.68 + 0.07 * Math.sin(t * 1.55);
    },
  };
}
