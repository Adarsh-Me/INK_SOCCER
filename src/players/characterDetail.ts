/**
 * INK STRIKER — procedural character detail (face, hair, kit, accessories).
 *
 * The UAL2 body GLB (ual-mannequin.glb) is a painted, skinned mannequin: it has
 * no real face (the "hair" is a tall dark swim-cap, the "eyes" are patches
 * buried inside that cap), and the kit is a flat base colour. This module
 * dresses the mannequin procedurally, using ONLY the shared cel material
 * pipeline (createCelMaterial / setCelColor) and geometry parented to the
 * rig's bones:
 *
 *   Head bone    face (head shell, big cel eyes, brows, nose, mouth, ears),
 *                hairstyles keyed by style 0..5, headband (style 4)
 *   spine_03     V-neck collar, chest number, back number, chest side stripes
 *   upperarm_l/r sleeve cuffs + sleeve stripes; captain armband on the left
 *   thigh_l/r    shorts side stripes + hem cuffs
 *   calf_l/r     sock turnover stripes (trim + kit band)
 *   foot_l/r     boot side stripes + lace stripe (gold)
 *   lowerarm/hand (GK only) long sleeves, padded gloves with cuff + strap
 *
 * Coordinates
 * -----------
 * Every geometry is authored in the GLB's own bind-pose space (the asset is
 * 1.84 tall: chin y~1.505, crown ~1.746, +Z forward, +X character-left). At rig
 * creation the bones are in the bind pose, so a group parented to a bone with
 * matrix inv(bone.matrixWorld) * assetToWorld makes those asset coordinates
 * appear exactly where the bind-pose body is — regardless of the bone's own
 * rest orientation or the template's uniform scale. From then on the bone
 * animation carries the group rigidly (zero per-frame work).
 *
 * Performance
 * -----------
 * Geometry is built once per (style, gk, captain, number) variant and cached at
 * module level; parts are merged per (bone, material) so a fully dressed player
 * adds ~15 draw calls. Materials are shared per player, and the kit slots
 * (trim / numeral / kit / headband) are re-tinted live by setKitColor via
 * setCelColor — the kit editor recolours shirt, shorts and socks in place.
 */

import {
  Bone, BoxGeometry, BufferAttribute, BufferGeometry, Color, DoubleSide, Euler, Group, Matrix4, Mesh,
  Quaternion, ShaderMaterial, SphereGeometry, TorusGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createCelMaterial, setCelColor } from '../render/celMaterial';
import { HEX } from '../render/palette';
import type { PlayerMeshOpts } from './rigTypes';

// ---------------------------------------------------------------------------
// public contract
// ---------------------------------------------------------------------------

export interface CharacterDetailContext {
  opts: PlayerMeshOpts;
  style: number;                 // 0..5
  gk: boolean;
  captain: boolean;
  number: number;                // squad number 1..9 (single digit)
  bones: Map<string, Bone>;
  root: Group;                   // the rig root, at identity while building
  scale: number;                 // template uniform scale (asset -> world)
  groundOffset: number;          // asset-space lift applied by the rig
}

export interface CharacterDetail {
  /** Re-tint the kit-dependent parts after a live kit change. */
  setKitColor(kit: number, shorts: number, socks: number): void;
  /**
   * LOD: show/hide every procedural detail mesh in one go. ualRig hides them
   * for rigs beyond the detail distance; the base skinned body is untouched.
   */
  setDetailVisible(visible: boolean): void;
  /** Number of meshes added (debug / perf sanity). */
  meshes: number;
}

// ---------------------------------------------------------------------------
// colour helpers
// ---------------------------------------------------------------------------

/** Perceived luminance (0..1) of an sRGB hex colour. */
export function hexLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff, g = (hex >> 8) & 0xff, b = hex & 0xff;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * A trim / print colour that stays readable on any kit colour. Dark shirts get
 * warm paper trim, light shirts (FROST, GOLD LEAF...) get ink trim.
 */
export function contrastOn(hex: number): number {
  return hexLuminance(hex) > 0.52 ? HEX.ink : 0xf7efdc;
}

/**
 * Keeper kit colour. The old keeper yellow (HEX.gkYellow = 0xffc22e) sat almost
 * on top of the gold used for the YOU ring, the ball ring and the pass targets,
 * so the keeper read as "gold = special" and his own ring disappeared into the
 * shirt. Keepers now wear an acid-lime kit — a keeper-only colour that holds a
 * clear hue gap from gold (~42°), team blue and team red, and still pops on snow.
 *
 * The shift lives at rig level (here for the detail kit materials, and in
 * ualRig.ts for the skinned base-body slots): main.ts keeps passing
 * HEX.gkYellow as the "this is the keeper" flag and no other module needs to
 * know about the palette change.
 */
export const GK_KIT_HEX = 0xb4f22a;

/** Map the old amber keeper yellow onto the lime keeper kit; other colours pass through. */
export function gkKitTint(hex: number): number {
  const r = (hex >> 16) & 0xff, g = (hex >> 8) & 0xff, b = hex & 0xff;
  return r > 200 && g > 150 && g < 230 && b < 110 ? GK_KIT_HEX : hex;
}

/**
 * Skin band multipliers (shadow -> key, all <= 1 so buildRamp reads them as
 * multipliers). Kept light and warm so faces stay readable when the dusk sun
 * is behind the player; ualRig uses the same ramp for the body's K_Skin slots
 * so head, neck, arms and legs shade identically.
 */
export const SKIN_RAMP = [0.62, 0.80, 0.94, 1.0];

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

const _v1 = new Vector3();
const _v2 = new Vector3();
const _q1 = new Quaternion();
const _e1 = new Euler();
const _m1 = new Matrix4();

/** Apply T * R * S to a geometry (mutates and returns it). */
function place(
  g: BufferGeometry, x = 0, y = 0, z = 0,
  rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1,
): BufferGeometry {
  _e1.set(rx, ry, rz, 'XYZ');
  _q1.setFromEuler(_e1);
  _m1.compose(_v1.set(x, y, z), _q1, _v2.set(sx, sy, sz));
  g.applyMatrix4(_m1);
  return g;
}

/** Non-indexed, position+normal only: the shape mergeGeometries needs. */
function clean(g: BufferGeometry): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out.getAttribute('uv')) out.deleteAttribute('uv');
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  return out;
}

const box = (w: number, h: number, d: number): BufferGeometry => new BoxGeometry(w, h, d);

/** Ellipsoid from the unit sphere. */
function ellipsoid(
  x: number, y: number, z: number,
  rx: number, ry: number, rz: number,
  rotX = 0, rotY = 0, rotZ = 0, ws = 12, hs = 9,
): BufferGeometry {
  return place(new SphereGeometry(1, ws, hs), x, y, z, rotX, rotY, rotZ, rx, ry, rz);
}

/**
 * Closed elliptical band around the Y axis, centred on the origin.
 * rx / rz are the OUTER radii, `t` the radial thickness, `h` the band height.
 * Shared vertices across walls and rims let the cel bands wrap softly.
 */
function bandY(rx: number, rz: number, t: number, h: number, segs = 24): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const ix = Math.max(0.001, rx - t), iz = Math.max(0.001, rz - t);
  const y0 = -h / 2, y1 = h / 2;
  for (let k = 0; k < segs; k++) {
    const a = (k / segs) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    pos.push(rx * c, y0, rz * s);   // 0 outer bottom
    pos.push(rx * c, y1, rz * s);   // 1 outer top
    pos.push(ix * c, y0, iz * s);   // 2 inner bottom
    pos.push(ix * c, y1, iz * s);   // 3 inner top
  }
  const V = (k: number, o: number): number => ((k % segs) * 4) + o;
  for (let k = 0; k < segs; k++) {
    const k1 = k + 1;
    const oB = V(k, 0), oT = V(k, 1), iB = V(k, 2), iT = V(k, 3);
    const oB1 = V(k1, 0), oT1 = V(k1, 1), iB1 = V(k1, 2), iT1 = V(k1, 3);
    idx.push(oB, oT, oT1, oB, oT1, oB1);          // outer wall
    idx.push(iB, iT1, iT, iB, iB1, iT1);          // inner wall
    idx.push(oT, iT, iT1, oT, iT1, oT1);          // top rim (+Y)
    idx.push(oB, oB1, iB1, oB, iB1, iB);          // bottom rim (-Y)
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Band around the X axis (sleeve cuffs, glove cuffs, armbands). */
function bandX(xCenter: number, cy: number, cz: number, ry: number, rz: number, t: number, h: number, segs = 20): BufferGeometry {
  // bandY's local X maps to world -Y after a -90deg Z rotation; local X radius
  // is therefore the world Y radius (ry) and local Z radius the world Z (rz).
  return place(bandY(ry, rz, t, h, segs), xCenter, cy, cz, 0, 0, -Math.PI / 2);
}

/** Elliptical torus lying in the XZ plane (headband). rx/rz are ring radii. */
function torusY(cx: number, cy: number, cz: number, rx: number, rz: number, tube: number, segs = 26, tiltX = 0): BufferGeometry {
  const mean = (rx + rz) * 0.5;
  const g = new TorusGeometry(1, tube / mean, 8, segs);
  // TorusGeometry lies in XY with its tube axis along Z: scale Z by the mean
  // radius too, otherwise the tube keeps radius tube/mean (~0.08 m) and the
  // ring becomes a giant shell instead of a slim band.
  place(g, 0, 0, 0, 0, 0, 0, rx, rz, mean);
  return place(g, cx, cy, cz, Math.PI / 2 + tiltX, 0, 0);
}

/** Tapered closed tube along +X through elliptical stations (GK sleeve). */
interface Station { x: number; cy: number; cz: number; ry: number; rz: number }
function loftX(st: Station[], segs = 18): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const n = st.length;
  for (let i = 0; i < n; i++) {
    const s = st[i]!;
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * Math.PI * 2;
      pos.push(s.x, s.cy + s.ry * Math.cos(a), s.cz + s.rz * Math.sin(a));
    }
  }
  const V = (i: number, k: number): number => i * segs + (k % segs);
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < segs; k++) {
      const k1 = k + 1;
      const A = V(i, k), B = V(i + 1, k), C = V(i + 1, k1), D = V(i, k1);
      idx.push(A, C, B, A, D, C);
    }
  }
  const c0 = pos.length / 3; pos.push(st[0]!.x, st[0]!.cy, st[0]!.cz);
  const c1 = pos.length / 3; pos.push(st[n - 1]!.x, st[n - 1]!.cy, st[n - 1]!.cz);
  for (let k = 0; k < segs; k++) {
    const k1 = k + 1;
    idx.push(c0, V(0, k1), V(0, k));              // start cap, normal -X
    idx.push(c1, V(n - 1, k), V(n - 1, k1));      // end cap, normal +X
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// head model (asset space, +Z forward, +X character-left)
// ---------------------------------------------------------------------------
//
// A smooth egg-shaped head authored as horizontal elliptical rings. It is a
// little wider and taller than the painted mannequin skull so it fully encloses
// the old head (the old K_Hair / K_Eyes meshes are hidden): the visible face is
// now this shell, which gives us a known analytic surface for the features.
// The chin sits at 1.505 and the crown at 1.746; hair carries the silhouette up
// to ~1.84 as before, so the standing height is unchanged.

interface HeadRing { y: number; rx: number; zf: number; zb: number }
const HEAD_RINGS: HeadRing[] = [
  { y: 1.505, rx: 0.036, zf: 0.100, zb: 0.012 },
  { y: 1.525, rx: 0.062, zf: 0.109, zb: -0.028 },
  { y: 1.550, rx: 0.079, zf: 0.118, zb: -0.062 },
  { y: 1.580, rx: 0.088, zf: 0.124, zb: -0.090 },
  { y: 1.620, rx: 0.095, zf: 0.129, zb: -0.114 },
  { y: 1.655, rx: 0.100, zf: 0.132, zb: -0.129 },
  { y: 1.690, rx: 0.102, zf: 0.134, zb: -0.136 },
  { y: 1.715, rx: 0.104, zf: 0.133, zb: -0.136 },
  { y: 1.735, rx: 0.090, zf: 0.123, zb: -0.128 },
];
const HEAD_BOTTOM = { y: 1.494, z: 0.056 };
const HEAD_TOP = { y: 1.746, z: -0.008 };

function ringAt(y: number): { rx: number; zf: number; zb: number } {
  const r = HEAD_RINGS;
  if (y <= r[0]!.y) return r[0]!;
  if (y >= r[r.length - 1]!.y) return r[r.length - 1]!;
  let i = 1;
  while (i < r.length - 1 && y > r[i]!.y) i++;
  const a = r[i - 1]!, b = r[i]!;
  const t = (y - a.y) / (b.y - a.y);
  return {
    rx: a.rx + (b.rx - a.rx) * t,
    zf: a.zf + (b.zf - a.zf) * t,
    zb: a.zb + (b.zb - a.zb) * t,
  };
}

/** Front surface z of the head at (x, y) — the surface all face decals hug. */
function faceZ(x: number, y: number): number {
  const r = ringAt(y);
  const zc = (r.zf + r.zb) * 0.5, rz = (r.zf - r.zb) * 0.5;
  const q = Math.min(1, Math.max(0, x / r.rx));
  return zc + rz * Math.sqrt(Math.max(0, 1 - q * q));
}

function buildHeadGeo(): BufferGeometry {
  const SEG = 32;
  const pos: number[] = [];
  const idx: number[] = [];
  const rings = HEAD_RINGS;
  pos.push(0, HEAD_BOTTOM.y, HEAD_BOTTOM.z);
  const bottom = 0;
  for (let ri = 0; ri < rings.length; ri++) {
    const r = rings[ri]!;
    const zc = (r.zf + r.zb) * 0.5, rz = (r.zf - r.zb) * 0.5;
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2;
      pos.push(r.rx * Math.sin(a), r.y, zc + rz * Math.cos(a));
    }
  }
  const top = pos.length / 3;
  pos.push(0, HEAD_TOP.y, HEAD_TOP.z);
  const V = (ri: number, k: number): number => 1 + ri * SEG + (k % SEG);
  for (let k = 0; k < SEG; k++) idx.push(bottom, V(0, k + 1), V(0, k));
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let k = 0; k < SEG; k++) {
      const k1 = k + 1;
      const a = V(ri, k), b = V(ri, k1), c = V(ri + 1, k1), d = V(ri + 1, k);
      idx.push(a, b, c, a, c, d);
    }
  }
  const last = rings.length - 1;
  for (let k = 0; k < SEG; k++) idx.push(top, V(last, k), V(last, k + 1));
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// face decals
// ---------------------------------------------------------------------------

/** Stacked decal lifts above the face surface (never z-fight, never float). */
const LIFT_SCLERA = 0.0072;
const LIFT_PUPIL = 0.0102;
const LIFT_SPARK = 0.0128;
const LIFT_INK = 0.0062;
const LIFT_BROW = 0.0072;

/**
 * Superellipse decal patch hugging the face. `n` = 2 is an ellipse, <2 pointy
 * corners (almond), >2 boxier. The outer ring tucks 3 mm into the face.
 */
function patchGeo(cx: number, cy: number, a: number, b: number, n: number, lift: number): BufferGeometry {
  const RINGS = 4;
  const SEG = 22;
  const pos: number[] = [];
  const idx: number[] = [];
  const ex = 2 / n;
  const put = (x: number, y: number, z: number): number => { pos.push(x, y, z); return pos.length / 3 - 1; };
  const surf = (t: number, r: number): [number, number] => {
    const c = Math.cos(t), s = Math.sin(t);
    const ux = Math.sign(c) * Math.pow(Math.abs(c), ex);
    const uy = Math.sign(s) * Math.pow(Math.abs(s), ex);
    return [cx + a * ux * r, cy + b * uy * r];
  };
  const centre = put(cx, cy, faceZ(cx, cy) + lift);
  const ringStart: number[] = [];
  for (let r = 1; r <= RINGS; r++) {
    ringStart.push(pos.length / 3);
    const f = r / RINGS;
    const zLift = r === RINGS ? -0.003 : lift * (1 - 0.42 * f * f);
    for (let k = 0; k < SEG; k++) {
      const [x, y] = surf((k / SEG) * Math.PI * 2, f);
      put(x, y, faceZ(x, y) + zLift);
    }
  }
  for (let k = 0; k < SEG; k++) {
    idx.push(centre, ringStart[0]! + k, ringStart[0]! + ((k + 1) % SEG));
  }
  for (let r = 1; r < RINGS; r++) {
    const s0 = ringStart[r - 1]!, s1 = ringStart[r]!;
    for (let k = 0; k < SEG; k++) {
      const k1 = (k + 1) % SEG;
      idx.push(s0 + k, s1 + k, s1 + k1, s0 + k, s1 + k1, s0 + k1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Tapered ribbon along a 2D polyline hugging the face (brows, lashes, mouths). */
function strokeGeo(pts: readonly [number, number][], thickness: number, lift: number, taper = 0.55): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const m = pts.length;
  if (m < 2) return new BufferGeometry();
  for (let i = 0; i < m; i++) {
    const p = pts[i]!;
    const pn = pts[Math.max(0, i - 1)]!, pp = pts[Math.min(m - 1, i + 1)]!;
    let tx = pp[0] - pn[0], ty = pp[1] - pn[1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const nx = -ty, ny = tx;
    const u = m === 1 ? 0.5 : i / (m - 1);
    const endT = Math.min(1, Math.min(u, 1 - u) / 0.22);
    const hw = (thickness * 0.5) * (taper + (1 - taper) * Math.sqrt(Math.max(0, endT)));
    const lx = p[0] + nx * hw, ly = p[1] + ny * hw;
    const rx = p[0] - nx * hw, ry = p[1] - ny * hw;
    // tucked outer edges, then the raised top band
    pos.push(lx + nx * 0.0035, ly + ny * 0.0035, faceZ(lx + nx * 0.0035, ly + ny * 0.0035) - 0.002);
    pos.push(lx, ly, faceZ(lx, ly) + lift);
    pos.push(rx, ry, faceZ(rx, ry) + lift);
    pos.push(rx - nx * 0.0035, ry - ny * 0.0035, faceZ(rx - nx * 0.0035, ry - ny * 0.0035) - 0.002);
  }
  for (let i = 0; i < m - 1; i++) {
    const a = i * 4, c = (i + 1) * 4;
    for (let j = 0; j < 3; j++) idx.push(a + j, c + j, c + j + 1, a + j, c + j + 1, a + j + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Point on a superellipse — used for the lash line. */
function superPt(a: number, b: number, n: number, t: number): [number, number] {
  const ex = 2 / n;
  const c = Math.cos(t), s = Math.sin(t);
  return [a * Math.sign(c) * Math.pow(Math.abs(c), ex), b * Math.sign(s) * Math.pow(Math.abs(s), ex)];
}

interface FaceStyle {
  a: number; b: number; n: number;         // eye sclera (half width/height, shape)
  pa: number; pb: number;                   // pupil (half width/height)
  lash: number;                             // lash line thickness
  browT: number;                            // brow thickness
  brow: [number, number, number, number];   // inner -> outer y
  mouth: 'smirk' | 'flat' | 'grin' | 'smile' | 'open' | 'teeth';
}

const EYE_CX = 0.0408;
const EYE_CY = 1.641;
const BROW_X: [number, number, number, number] = [0.0145, 0.0305, 0.0475, 0.0645];

// Eye / brow / mouth personalities keyed by the same style 0..5 as the hair.
const FACE_STYLES: FaceStyle[] = [
  { a: 0.0258, b: 0.0262, n: 1.75, pa: 0.0138, pb: 0.0168, lash: 0.0096, browT: 0.0118, brow: [1.683, 1.689, 1.692, 1.691], mouth: 'teeth' },  // 0 hero
  { a: 0.0270, b: 0.0226, n: 1.55, pa: 0.0128, pb: 0.0148, lash: 0.0100, browT: 0.0122, brow: [1.678, 1.684, 1.689, 1.691], mouth: 'flat' },   // 1 sharp
  { a: 0.0254, b: 0.0258, n: 2.05, pa: 0.0146, pb: 0.0164, lash: 0.0088, browT: 0.0108, brow: [1.687, 1.696, 1.696, 1.688], mouth: 'grin' },   // 2 bright
  { a: 0.0282, b: 0.0208, n: 1.50, pa: 0.0134, pb: 0.0132, lash: 0.0100, browT: 0.0122, brow: [1.692, 1.695, 1.696, 1.693], mouth: 'flat' },   // 3 calm
  { a: 0.0262, b: 0.0258, n: 1.95, pa: 0.0142, pb: 0.0160, lash: 0.0090, browT: 0.0110, brow: [1.682, 1.689, 1.689, 1.684], mouth: 'grin' },   // 4 friendly
  { a: 0.0258, b: 0.0254, n: 1.78, pa: 0.0134, pb: 0.0158, lash: 0.0094, browT: 0.0126, brow: [1.682, 1.690, 1.696, 1.694], mouth: 'smile' },  // 5 confident
];

function addFace(b: PlanBuilder, style: number): void {
  const f = FACE_STYLES[Math.max(0, Math.min(FACE_STYLES.length - 1, style))]!;

  // ---- ears ---------------------------------------------------------------
  for (const side of [1, -1] as const) {
    b.add('Head', 'skin', ellipsoid(side * 0.0995, 1.640, 0.004, 0.0105, 0.031, 0.022, 0, side * -0.18, side * 0.12, 12, 9));
    b.add('Head', 'skinShade', ellipsoid(side * 0.1072, 1.640, 0.008, 0.0038, 0.017, 0.010, 0, side * -0.18, side * 0.12, 8, 6));
  }

  // ---- eyes ---------------------------------------------------------------
  // Scaled down from the first pass: 5.2 cm eyes on a 20 cm head read bug-eyed
  // up close. 0.80 keeps them readable from chase distance without dominating
  // the face; sparks and lash arc scale with them.
  const ES = 0.80;
  // Slightly almond (wider than tall) like the reference art, instead of the
  // round googly sclera from the first pass.
  const ea = f.a * ES, eb = f.b * ES * 0.74;
  const epa = f.pa * ES, epb = f.pb * ES * 0.74;
  const elash = f.lash * 0.78;
  const ebrowT = f.browT * 0.96;
  for (const side of [1, -1] as const) {
    const ex = side * EYE_CX, ey = EYE_CY;
    b.add('Head', 'paper', patchGeo(ex, ey, ea, eb, f.n, LIFT_SCLERA));
    // brown iris + black pupil + sparks: a natural dark eye instead of one
    // flat black disc. Slightly toward the nose = focused forward gaze.
    const px = ex - side * 0.0010, py = ey - 0.0004;
    b.add('Head', 'iris', patchGeo(px, py, epa * 1.28, epb * 1.26, 2.0, LIFT_PUPIL));
    b.add('Head', 'ink', patchGeo(px, py, epa * 0.64, epb * 0.66, 2.0, LIFT_PUPIL + 0.0012));
    // one big upper dot + one tiny lower dot (classic cel eye spark)
    b.add('Head', 'spark', patchGeo(px - 0.0040, py + 0.0060, 0.0036, 0.0039, 2.0, LIFT_SPARK));
    b.add('Head', 'spark', patchGeo(px + 0.0040, py - 0.0042, 0.0016, 0.0018, 2.0, LIFT_SPARK));

    // upper lash: thick drawn arc over the top of the sclera, flicked at the
    // outer corner. Sampled in local +x and mirrored for the right eye.
    const lashPts: [number, number][] = [];
    const LA = ea + 0.0012, LB = eb + 0.0015;
    const steps = 7;
    for (let i = 0; i <= steps; i++) {
      const t = Math.PI * (0.94 - 0.88 * (i / steps));
      const [lx, ly] = superPt(LA, LB, f.n, t);
      lashPts.push([ex + side * lx, ey + ly + 0.0024]);
    }
    lashPts.push([ex + side * (ea + 0.0060), ey + eb * 0.58 + 0.0044]); // outer flick
    b.add('Head', 'ink', strokeGeo(lashPts, elash, LIFT_INK + 0.0034, 0.42));

    // brow: tapered ink stroke, inner -> outer, per-style angle
    const browPts: [number, number][] = [];
    for (let i = 0; i < 4; i++) browPts.push([side * BROW_X[i]!, f.brow[i]! - 0.0042]);
    b.add('Head', 'brow', strokeGeo(browPts, ebrowT, LIFT_BROW, 0.62));
  }

  // ---- nose ---------------------------------------------------------------
  {
    // wedge: elliptical base embedded in the face, apex out and slightly down,
    // plus a rounded tip so it reads soft rather than beak-like.
    const baseY = 1.604;
    const zb = faceZ(0, baseY) - 0.008;
    const apexY = 1.590;
    const tipZ = faceZ(0, apexY) + 0.024;
    const SEG = 10;
    const pos: number[] = [];
    const idx: number[] = [];
    pos.push(0, apexY, tipZ);                     // apex = 0
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2;
      pos.push(0.0185 * Math.cos(a), baseY + 0.0175 * Math.sin(a), zb);
    }
    for (let k = 0; k < SEG; k++) idx.push(0, 1 + k, 1 + ((k + 1) % SEG));
    const c = pos.length / 3;
    pos.push(0, baseY, zb);
    for (let k = 0; k < SEG; k++) idx.push(c, 1 + ((k + 1) % SEG), 1 + k);
    const ng = new BufferGeometry();
    ng.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    ng.setIndex(idx);
    ng.computeVertexNormals();
    b.add('Head', 'skin', ng);
    b.add('Head', 'skin', ellipsoid(0, apexY - 0.001, tipZ + 0.0005, 0.0076, 0.0071, 0.0078, 0, 0, 0, 12, 9));
    // soft shade under the nose so the wedge reads from the front
    b.add('Head', 'skinShade', ellipsoid(0, 1.5825, faceZ(0, 1.5825) + 0.0062, 0.0112, 0.0028, 0.0036, 0, 0, 0, 10, 6));
  }

  // ---- mouth --------------------------------------------------------------
  const MY = 1.566;
  if (f.mouth === 'grin' || f.mouth === 'open') {
    const open = f.mouth === 'grin'
      ? { a: 0.0206, b: 0.0078, n: 2.55 }
      : { a: 0.0156, b: 0.0070, n: 2.30 };
    b.add('Head', 'ink', patchGeo(0, MY - 0.0015, open.a, open.b, open.n, LIFT_INK));
    b.add('Head', 'paper', patchGeo(0, MY + 0.0022, open.a * 0.80, open.b * 0.36, 3.0, LIFT_INK + 0.0034));
    b.add('Head', 'ink', strokeGeo([[0, MY - open.b - 0.0042], [0.001, MY - open.b - 0.0046]], 0.0040, LIFT_INK, 0.7));
  } else if (f.mouth === 'smirk') {
    b.add('Head', 'ink', strokeGeo([[-0.0204, MY + 0.0030], [-0.0080, MY - 0.0028], [0.0068, MY - 0.0026], [0.0212, MY + 0.0058]], 0.0072, LIFT_INK, 0.55));
    b.add('Head', 'ink', strokeGeo([[0.0202, MY + 0.0054], [0.0242, MY + 0.0102]], 0.0048, LIFT_INK, 0.6));
  } else if (f.mouth === 'smile') {
    b.add('Head', 'ink', strokeGeo([[-0.0216, MY + 0.0042], [-0.0104, MY - 0.0032], [0.0040, MY - 0.0040], [0.0216, MY + 0.0042]], 0.0072, LIFT_INK, 0.52));
  } else if (f.mouth === 'teeth') {
    // confident closed-lip smile showing a white row: ink crescent with a
    // paper band inside (no dark open-mouth hole)
    b.add('Head', 'ink', patchGeo(0, MY - 0.0008, 0.0232, 0.0082, 2.35, LIFT_INK));
    b.add('Head', 'paper', patchGeo(0, MY + 0.0026, 0.0188, 0.0039, 3.0, LIFT_INK + 0.0034));
  } else {
    b.add('Head', 'ink', strokeGeo([[-0.0172, MY + 0.0012], [-0.0064, MY - 0.0018], [0.0064, MY - 0.0018], [0.0172, MY + 0.0012]], 0.0072, LIFT_INK, 0.58));
  }
}

// ---------------------------------------------------------------------------
// hair
// ---------------------------------------------------------------------------

const HAIR_ANGLES = [0, 25, 50, 75, 90, 110, 135, 160, 180];
const HAIR_Y = [1.722, 1.712, 1.692, 1.678, 1.670, 1.650, 1.614, 1.580, 1.564];

function baseHairline(absDeg: number): number {
  const a = HAIR_ANGLES, y = HAIR_Y;
  if (absDeg <= a[0]!) return y[0]!;
  for (let i = 1; i < a.length; i++) {
    if (absDeg <= a[i]!) {
      const t = (absDeg - a[i - 1]!) / (a[i]! - a[i - 1]!);
      const s = t * t * (3 - 2 * t);
      return y[i - 1]! + (y[i]! - y[i - 1]!) * s;
    }
  }
  return y[y.length - 1]!;
}

/** Per-style hairline (signed degrees around the head: 0 = front, + = +X). */
function hairlineY(style: number, deg: number): number {
  let y = baseHairline(Math.abs(deg));
  switch (style) {
    case 0: // short crop: slightly swept hairline
      y += deg > 0 ? 0.003 * Math.min(1, deg / 40) : -0.004 * Math.min(1, -deg / 40);
      break;
    case 1: { // side-part fringe: dips toward the character-right temple
      const dip = Math.exp(-Math.pow((deg + 42) / 26, 2));
      const part = Math.exp(-Math.pow((deg - 24) / 20, 2));
      y += -0.010 * dip + 0.006 * part;
      break;
    }
    case 3: // buzz cut: higher, tight hairline
      y += 0.008 * Math.max(0, 1 - Math.abs(deg) / 110);
      break;
    case 4: // headband: hair swept up above the band
      y += 0.008;
      break;
    case 5: // longer top: high forehead, low nape
      y += 0.011 * Math.max(0, 1 - Math.abs(deg) / 110);
      if (Math.abs(deg) > 140) y -= 0.026 * ((Math.abs(deg) - 140) / 40);
      break;
    default: break;
  }
  return y;
}

interface HairStyleCfg {
  base: number;       // hair thickness at the hairline
  top: number;        // extra thickness at the crown
  topY: number;       // crown height of the hair dome
  sideburn: boolean;
  sideburnY: [number, number];
}

const HAIR_CFG: HairStyleCfg[] = [
  { base: 0.008, top: 0.016, topY: 1.836, sideburn: true, sideburnY: [1.640, 1.682] },     // 0 side-swept quiff
  { base: 0.011, top: 0.015, topY: 1.836, sideburn: true, sideburnY: [1.638, 1.684] },     // 1 side part
  { base: 0.013, top: 0.026, topY: 1.850, sideburn: false, sideburnY: [1.64, 1.66] },      // 2 curls
  { base: 0.006, top: 0.006, topY: 1.818, sideburn: true, sideburnY: [1.646, 1.680] },     // 3 buzz
  { base: 0.011, top: 0.015, topY: 1.832, sideburn: true, sideburnY: [1.638, 1.682] },     // 4 headband
  { base: 0.011, top: 0.018, topY: 1.842, sideburn: true, sideburnY: [1.626, 1.684] },     // 5 longer top
];

/** Hair shell: rows from the per-angle hairline up over the crown, plus a dome. */
function buildHairShell(style: number): BufferGeometry {
  const cfg = HAIR_CFG[style]!;
  const SEG = 32;
  const pos: number[] = [];
  const idx: number[] = [];
  interface Row { y: number; off: number; rs: number }
  const rowAt = (k: number): Row[] => {
    const a = (k / SEG) * Math.PI * 2;
    const signed = (a > Math.PI ? a - Math.PI * 2 : a) * 180 / Math.PI;
    const yH = hairlineY(style, signed);
    const rows: Row[] = [];
    // tucked lip (inside the skin) so the hairline has real thickness
    rows.push({ y: yH - 0.016, off: -0.006, rs: 1 });
    rows.push({ y: yH - 0.004, off: cfg.base * 0.45, rs: 1 });
    for (const s of [0, 0.16, 0.34, 0.54, 0.74, 0.90, 1]) {
      rows.push({ y: yH + (1.730 - yH) * s, off: cfg.base + (cfg.top - cfg.base) * Math.pow(s, 1.6), rs: 1 });
    }
    // crown dome up to the style's top height
    const span = Math.max(0.02, cfg.topY - 1.730);
    for (const [f, rs] of [[0.30, 0.96], [0.58, 0.87], [0.82, 0.68], [0.96, 0.40]] as const) {
      rows.push({ y: 1.730 + span * f, off: cfg.base + (cfg.top - cfg.base), rs });
    }
    return rows;
  };
  const ROWS = rowAt(0).length;
  const crown = ringAt(1.730);
  const crownZc = (crown.zf + crown.zb) * 0.5, crownRz = (crown.zf - crown.zb) * 0.5;
  for (let k = 0; k < SEG; k++) {
    const a = (k / SEG) * Math.PI * 2;
    const rows = rowAt(k);
    for (let r = 0; r < ROWS; r++) {
      const row = rows[r]!;
      const isDome = row.y > 1.7305;
      let baseRx: number, baseRz: number, baseZc: number;
      if (isDome) {
        baseRx = crown.rx; baseRz = crownRz; baseZc = crownZc;
      } else {
        const rr = ringAt(Math.min(1.735, Math.max(1.505, row.y)));
        baseRx = rr.rx; baseRz = (rr.zf - rr.zb) * 0.5; baseZc = (rr.zf + rr.zb) * 0.5;
      }
      const rx = (baseRx + row.off) * row.rs;
      const rzz = (baseRz + row.off) * row.rs;
      pos.push(rx * Math.sin(a), row.y, baseZc + rzz * Math.cos(a));
    }
  }
  const pole = pos.length / 3;
  pos.push(0, cfg.topY, -0.006);
  const V = (k: number, r: number): number => ((k % SEG) * ROWS) + r;
  for (let k = 0; k < SEG; k++) {
    const k1 = k + 1;
    for (let r = 0; r < ROWS - 1; r++) {
      const a = V(k, r), b = V(k1, r), c = V(k1, r + 1), d = V(k, r + 1);
      idx.push(a, b, c, a, c, d);
    }
    idx.push(pole, V(k, ROWS - 1), V(k1, ROWS - 1));
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Hair clump helper: ellipsoid on/around the hair mass. */
function clump(b: PlanBuilder, x: number, y: number, z: number, rx: number, ry: number, rz: number, rotX = 0, rotY = 0, rotZ = 0): void {
  b.add('Head', 'hair', ellipsoid(x, y, z, rx, ry, rz, rotX, rotY, rotZ, 12, 9));
}

function addHair(b: PlanBuilder, style: number): void {
  const cfg = HAIR_CFG[style]!;
  b.add('Head', 'hair', buildHairShell(style));

  // sideburns: thin hair tabs in front of the ears
  if (cfg.sideburn) {
    const [y0, y1] = cfg.sideburnY;
    const cy = (y0 + y1) / 2, h = y1 - y0;
    for (const side of [1, -1] as const) {
      b.add('Head', 'hair', place(box(0.014, h, 0.026), side * 0.098, cy, 0.034, 0, side * -0.25, 0));
      b.add('Head', 'hair', ellipsoid(side * 0.099, y0 + 0.006, 0.034, 0.007, 0.012, 0.014, 0, side * -0.25, 0, 10, 7));
    }
  }

  switch (style) {
    case 0: {
      // side-swept short quiff: a wide, low front wave parted on the
      // character-right and swept across to the left, a modest lift at the
      // crest and tight sides — the reference sporty cut, not a tall bun.
      clump(b, 0.010, 1.792, 0.082, 0.070, 0.030, 0.050, -0.28, 0.15, -0.20); // wide front wave
      clump(b, -0.030, 1.808, 0.046, 0.062, 0.030, 0.062, -0.12, -0.25, -0.26); // sweep up to the left
      clump(b, 0.044, 1.806, 0.020, 0.052, 0.026, 0.058, -0.06, 0.35, 0.16); // right-side part ridge
      clump(b, -0.052, 1.762, 0.084, 0.036, 0.020, 0.026, -0.25, -0.30, -0.35); // left fringe lock
      clump(b, 0.000, 1.795, -0.050, 0.064, 0.028, 0.066, 0.22, 0, 0); // back mass
      clump(b, 0.000, 1.735, -0.078, 0.060, 0.040, 0.040, 0.15, 0, 0); // nape fill
      clump(b, 0.078, 1.752, 0.015, 0.024, 0.036, 0.042, 0, 0.50, -0.10); // short right side
      clump(b, -0.078, 1.752, 0.015, 0.024, 0.036, 0.042, 0, -0.50, 0.10); // short left side
      break;
    }
    case 1: {
      // side part (part on the character-left, fringe swept across to -X)
      clump(b, 0.044, 1.734, 0.098, 0.036, 0.024, 0.036, 0, 0.26, -0.30);
      clump(b, 0.010, 1.728, 0.112, 0.048, 0.024, 0.036, 0, 0.06, -0.46);
      clump(b, -0.036, 1.718, 0.106, 0.046, 0.024, 0.034, 0, -0.26, -0.62);
      clump(b, -0.078, 1.712, 0.070, 0.030, 0.018, 0.030, 0, -0.62, -0.72);
      clump(b, 0.055, 1.780, 0.020, 0.058, 0.026, 0.074, -0.08, 0.34, 0.24);
      clump(b, 0.020, 1.804, -0.030, 0.060, 0.026, 0.072, 0.24, 0.10, 0.10);
      clump(b, -0.040, 1.782, -0.038, 0.056, 0.026, 0.064, 0.20, -0.24, -0.16);
      break;
    }
    case 2: {
      // Curly / afro: layered BLOBS over the cap shell — ten big, heavy-
      // overlapping curls (each mostly sunk into the mass so only a rounded
      // cap shows) plus three fringe/tuft locks. Dropped the old 40-sphere
      // four-ring cluster that read as grapes, and trimmed the envelope
      // (top ~1.89, half-width ~0.14 vs 1.91 / 0.165) so the head stops
      // crowding the shoulders. Deliberately no ring symmetry: the lobes sit
      // at uneven heights/sizes, so the outline is a natural irregular cloud.
      // [x, y, z, rx, ry, rz, rotX, rotY, rotZ]
      const curls: [number, number, number, number, number, number, number, number, number][] = [
        // main mass: left / right / upper-left / upper-right puffs
        [-0.070, 1.790,  0.004, 0.070, 0.072, 0.084,  0.04, -0.30, -0.12],
        [ 0.070, 1.786, -0.010, 0.068, 0.070, 0.082,  0.06,  0.32,  0.14],
        [-0.042, 1.836,  0.010, 0.064, 0.052, 0.070, -0.10, -0.28, -0.22],
        [ 0.046, 1.832, -0.030, 0.062, 0.052, 0.072,  0.14,  0.32,  0.20],
        // back of the head + nape, so the hairline stays covered behind the ears
        [ 0.000, 1.808, -0.088, 0.076, 0.068, 0.062,  0.20,  0.00,  0.00],
        [ 0.004, 1.724, -0.086, 0.066, 0.056, 0.058,  0.10,  0.00,  0.00],
        // fringe: two asymmetric swept locks above the brow (clear of the eyes)
        [-0.048, 1.756, 0.100, 0.060, 0.036, 0.050, -0.14, -0.22, -0.32],
        [ 0.038, 1.762, 0.098, 0.058, 0.036, 0.048, -0.16,  0.18,  0.24],
        // crown cap + three tufts that break the outline (uneven on purpose)
        [ 0.004, 1.852, -0.036, 0.056, 0.044, 0.060,  0.24,  0.10,  0.06],
        [-0.092, 1.838, -0.050, 0.042, 0.040, 0.046,  0.16, -0.44, -0.42],
        [ 0.090, 1.820,  0.030, 0.040, 0.042, 0.046,  0.02,  0.42,  0.34],
      ];
      for (const [x, y, z, rx, ry, rz, a, c, d] of curls) clump(b, x, y, z, rx, ry, rz, a, c, d);
      break;
    }
    case 3: {
      // buzz cut: tight cap with just a hint of textured stubble on top
      clump(b, 0.000, 1.794, 0.040, 0.070, 0.024, 0.056, -0.16, 0, 0);
      clump(b, 0.000, 1.778, -0.060, 0.070, 0.026, 0.050, 0.22, 0, 0);
      break;
    }
    case 4: {
      // headband: swept-up hair above and behind the band, messy top
      clump(b, 0.026, 1.790, 0.036, 0.064, 0.028, 0.072, -0.14, 0.22, 0.16);
      clump(b, -0.030, 1.784, 0.016, 0.062, 0.028, 0.070, -0.06, -0.28, -0.16);
      clump(b, 0.000, 1.808, -0.030, 0.064, 0.028, 0.070, 0.22, 0, 0);
      clump(b, 0.070, 1.752, 0.046, 0.036, 0.030, 0.046, 0, 0.55, -0.20);
      clump(b, -0.070, 1.752, 0.046, 0.036, 0.030, 0.046, 0, -0.55, 0.20);
      // headband: main band + thin contrast rims, wrapped tightly around the
      // forehead, sitting just above the brows
      b.add('Head', 'kit', torusY(0, 1.712, 0.000, 0.122, 0.133, 0.0095, 28, 0.02));
      b.add('Head', 'trim', torusY(0, 1.7265, 0.000, 0.121, 0.132, 0.0042, 28, 0.02));
      b.add('Head', 'trim', torusY(0, 1.6975, 0.000, 0.121, 0.132, 0.0042, 28, 0.02));
      break;
    }
    case 5: {
      // longer top: big swept-back quiff, side-swept front, longer sides/nape
      clump(b, 0.000, 1.786, 0.046, 0.070, 0.038, 0.078, -0.22, 0, 0.04);
      clump(b, 0.028, 1.812, -0.024, 0.066, 0.038, 0.080, 0.32, 0.20, 0.14);
      clump(b, -0.034, 1.802, -0.036, 0.060, 0.036, 0.074, 0.34, -0.24, -0.16);
      clump(b, 0.066, 1.762, 0.048, 0.038, 0.032, 0.048, -0.10, 0.55, -0.26);
      clump(b, -0.066, 1.762, 0.048, 0.038, 0.032, 0.048, -0.10, -0.55, 0.26);
      clump(b, 0.058, 1.708, 0.026, 0.030, 0.038, 0.040, 0, 0.50, -0.18);
      clump(b, -0.058, 1.708, 0.026, 0.030, 0.038, 0.040, 0, -0.50, 0.18);
      clump(b, 0.000, 1.650, -0.112, 0.070, 0.054, 0.038, 0, 0, 0);
      clump(b, 0.000, 1.594, -0.100, 0.054, 0.038, 0.030, 0.10, 0, 0);
      break;
    }
    default: break;
  }
}

// ---------------------------------------------------------------------------
// kit: numbers, collar, stripes, cuffs, accessories
// ---------------------------------------------------------------------------

// Digit bitmaps (5 x 7, '1' = block). A chunky pixel numeral matches the game's
// pixel-ink title and stays crisp at any zoom (no font, no texture).
const DIGITS: Record<string, string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

// Jersey front/back surface tables measured on the GLB with ray casts (grid:
// columns = |x| stations, rows = y stations). Decals and numerals use these to
// hug the cloth with a few millimetres of standoff instead of floating or
// sinking into the chest.
const CHEST_X = [0, 0.02, 0.04, 0.06, 0.08, 0.10, 0.12, 0.14];
const CHEST_Y = [1.29, 1.31, 1.33, 1.35, 1.37, 1.39, 1.41, 1.43, 1.45, 1.47, 1.49];
const CHEST_Z = [
  [0.115, 0.116, 0.127, 0.127, 0.123, 0.119, 0.115, 0.105, 0.093, 0.077, 0.060],
  [0.114, 0.116, 0.126, 0.127, 0.126, 0.121, 0.113, 0.103, 0.091, 0.075, 0.057],
  [0.111, 0.117, 0.123, 0.124, 0.125, 0.117, 0.110, 0.099, 0.088, 0.074, 0.056],
  [0.106, 0.117, 0.118, 0.119, 0.120, 0.110, 0.102, 0.092, 0.081, 0.067, 0.049],
  [0.098, 0.111, 0.111, 0.113, 0.112, 0.104, 0.094, 0.084, 0.072, 0.058, 0.040],
  [0.098, 0.099, 0.097, 0.101, 0.101, 0.093, 0.083, 0.073, 0.061, 0.047, 0.025],
  [0.088, 0.084, 0.083, 0.088, 0.088, 0.080, 0.070, 0.060, 0.047, 0.031, 0.001],
  [0.052, 0.054, 0.059, 0.070, 0.075, 0.064, 0.054, 0.042, 0.028, 0.012, -0.013],
];
const BACK_X = [0, 0.02, 0.04, 0.055, 0.08];
const BACK_Y = [1.29, 1.31, 1.33, 1.35, 1.37, 1.39, 1.41, 1.43, 1.45, 1.47, 1.49];
const BACK_Z = [
  [-0.126, -0.136, -0.144, -0.150, -0.157, -0.161, -0.163, -0.164, -0.162, -0.159, -0.152],
  [-0.126, -0.137, -0.145, -0.152, -0.159, -0.161, -0.162, -0.163, -0.163, -0.161, -0.156],
  [-0.128, -0.139, -0.146, -0.154, -0.159, -0.161, -0.162, -0.163, -0.162, -0.159, -0.154],
  [-0.129, -0.140, -0.148, -0.157, -0.159, -0.161, -0.162, -0.162, -0.162, -0.158, -0.152],
  [-0.125, -0.135, -0.142, -0.148, -0.152, -0.155, -0.158, -0.158, -0.156, -0.152, -0.146],
];

function gridZ(xs: number[], ys: number[], z: number[][], x: number, y: number): number {
  const ax = Math.min(Math.abs(x), xs[xs.length - 1]!);
  let xi = 1;
  while (xi < xs.length - 1 && ax > xs[xi]!) xi++;
  const xt = Math.max(0, Math.min(1, (ax - xs[xi - 1]!) / (xs[xi]! - xs[xi - 1]!)));
  let yi = 1;
  while (yi < ys.length - 1 && y > ys[yi]!) yi++;
  const yt = Math.max(0, Math.min(1, (y - ys[yi - 1]!) / (ys[yi]! - ys[yi - 1]!)));
  const zAt = (row: number): number => z[row]![yi - 1]! + (z[row]![yi]! - z[row]![yi - 1]!) * yt;
  return zAt(xi - 1) + (zAt(xi) - zAt(xi - 1)) * xt;
}

const chestZ = (x: number, y: number): number => gridZ(CHEST_X, CHEST_Y, CHEST_Z, x, y);
const backZ = (x: number, y: number): number => gridZ(BACK_X, BACK_Y, BACK_Z, x, y);

function digitBlocks(digit: number, bw: number, bh: number, gap: number): { x: number; y: number }[] {
  const rows = DIGITS[String(digit)] ?? DIGITS['0']!;
  const cols = rows[0]!.length;
  const out: { x: number; y: number }[] = [];
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < cols; c++) {
      if (rows[r]![c] !== '1') continue;
      out.push({
        x: (c - (cols - 1) / 2) * (bw + gap),
        y: ((rows.length - 1) / 2 - r) * (bh + gap),
      });
    }
  }
  return out;
}

interface NumberCfg {
  cx: number; cy: number; bw: number; bh: number; gap: number; depth: number; margin: number; chest: boolean;
}

/** Pixel numeral: raised contrast blocks over an ink backing (merged per bone). */
function addNumber(b: PlanBuilder, digit: number, cfg: NumberCfg): void {
  const blocks = digitBlocks(digit, cfg.bw, cfg.bh, cfg.gap);
  const e = 0.012;
  const surf = cfg.chest ? chestZ : backZ;
  const inkOff = 0.0028;   // backing sits just off the cloth
  const digOff = 0.0068;   // print sits 4 mm proud of the backing
  for (const blk of blocks) {
    const x = cfg.cx + blk.x, y = cfg.cy + blk.y;
    const zs = surf(x, y);
    // local surface gradient -> normal, so each block lies flat on the cloth
    const zx = (surf(x + e, y) - surf(x - e, y)) / (2 * e);
    const zy = (surf(x, y + e) - surf(x, y - e)) / (2 * e);
    const inv = 1 / Math.hypot(zx, zy, 1);
    let nx: number, ny: number, nz: number, rx: number, ry: number;
    if (cfg.chest) {
      nx = -zx * inv; ny = -zy * inv; nz = inv;
      rx = Math.atan(zy); ry = Math.atan(-zx);
    } else {
      nx = zx * inv; ny = zy * inv; nz = -inv;
      rx = Math.atan(zy); ry = Math.PI - Math.atan(zx);
    }
    b.add('spine_03', 'numeral', place(box(cfg.bw, cfg.bh, cfg.depth), x + nx * digOff, y + ny * digOff, zs + nz * digOff, rx, ry, 0));
    b.add('spine_03', 'ink', place(box(cfg.bw + 2 * cfg.margin, cfg.bh + 2 * cfg.margin, cfg.depth), x + nx * inkOff, y + ny * inkOff, zs + nz * inkOff, rx, ry, 0));
  }
}

/** Append triangle (a,b,c), flipping winding if needed so it faces +Z. */
function pushTriZ(idx: number[], pos: number[], a: number, b: number, c: number, _zn: number): void {
  const ax = pos[a * 3]!, ay = pos[a * 3 + 1]!;
  const bx = pos[b * 3]! - ax, by = pos[b * 3 + 1]! - ay;
  const cx = pos[c * 3]! - ax, cy = pos[c * 3 + 1]! - ay;
  if (bx * cy - by * cx >= 0) idx.push(a, b, c); else idx.push(a, c, b);
}

function addCollarAndBadges(b: PlanBuilder, number: number): void {
  // ---- collar: a soft cream roll around the base of the neck, resting on the
  // shoulders, plus a V-neck inset ribbon on the chest -----------------------
  b.add('spine_03', 'trim', torusY(0, 1.503, 0.000, 0.062, 0.066, 0.0105, 26, 0.06));

  // V-neck: two trim ribbons hugging the chest surface and meeting at a point
  const vDx = 0.070, vDy = 0.036, vY0 = 1.438;
  for (const side of [1, -1] as const) {
    const dx = side * vDx;
    const L = Math.hypot(dx, vDy);
    const tx = dx / L, ty = vDy / L;
    const nx = -ty, ny = tx;
    const hw = 0.0076;
    const N = 6;
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const s = i / N;
      const x = dx * s, y = vY0 + vDy * s;
      for (const e of [-1, 1] as const) {
        const px = x + nx * hw * e, py = y + ny * hw * e;
        pos.push(px, py, chestZ(px, Math.min(py, 1.49)) + 0.0068);
      }
    }
    for (let i = 0; i < N; i++) {
      const a = i * 2, c = (i + 1) * 2;
      pushTriZ(idx, pos, a, a + 1, c + 1, 1);
      pushTriZ(idx, pos, a, c + 1, c, 1);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    b.add('spine_03', 'trim', g);
  }

  // ---- chest number + back number -----------------------------------------
  addNumber(b, number, { cx: 0, cy: 1.350, bw: 0.0170, bh: 0.0178, gap: 0.0032, depth: 0.006, margin: 0.0038, chest: true });
  addNumber(b, number, { cx: 0, cy: 1.394, bw: 0.0186, bh: 0.0190, gap: 0.0031, depth: 0.006, margin: 0.0042, chest: false });
}

function addSleeveDetails(b: PlanBuilder): void {
  for (const side of [1, -1] as const) {
    const bone = side > 0 ? 'upperarm_l' : 'upperarm_r';
    // cuff: chunky trim ring around the sleeve end (just above the elbow)
    b.add(bone, 'trim', bandX(side * 0.438, 1.4365, -0.071, 0.0605, 0.0575, 0.0095, 0.024, 20));
    // sleeve stripe: a trim bar running along the crown of the sleeve
    const st: [number, number][] = [[0.286, 1.5000], [0.314, 1.4935], [0.348, 1.4870], [0.382, 1.4825], [0.412, 1.4805]];
    for (let i = 0; i < st.length - 1; i++) {
      const [x0, y0] = st[i]!, [x1, y1] = st[i + 1]!;
      const len = Math.abs(x1 - x0) + 0.006;
      const ang = Math.atan2(y1 - y0, x1 - x0);
      b.add(bone, 'trim', place(box(len, 0.011, 0.026), side * (x0 + x1) / 2, (y0 + y1) / 2, -0.064, 0, 0, ang));
    }
  }
}

function addArmband(b: PlanBuilder): void {
  // captain: gold band on the left upper arm, framed by two thin ink rims
  const cx = 0.326, cy = 1.433, cz = -0.065;
  const ryOuter = 0.0695;
  b.add('upperarm_l', 'gold', bandX(cx, cy, cz, ryOuter, 0.0785, 0.0115, 0.050, 22));
  b.add('upperarm_l', 'ink', bandX(cx - 0.0290, cy, cz, 0.0685, 0.0775, 0.0085, 0.0055, 22));
  b.add('upperarm_l', 'ink', bandX(cx + 0.0290, cy, cz, 0.0685, 0.0775, 0.0085, 0.0055, 22));
}

function addShortsDetails(b: PlanBuilder): void {
  for (const side of [1, -1] as const) {
    const bone = side > 0 ? 'thigh_l' : 'thigh_r';
    // side stripe down the outer thigh
    const st: [number, number][] = [[0.788, 0.1695], [0.842, 0.1685], [0.898, 0.1665], [0.948, 0.1625], [0.988, 0.1525]];
    for (let i = 0; i < st.length - 1; i++) {
      const [y0, x0] = st[i]!, [y1, x1] = st[i + 1]!;
      const len = Math.abs(y1 - y0) + 0.007;
      const ang = Math.atan2(x1 - x0, y1 - y0);
      b.add(bone, 'trimShorts', place(box(0.012, len, 0.032), side * ((x0 + x1) / 2 + 0.0015), (y0 + y1) / 2, 0.012, 0, 0, side * -ang));
    }
    // hem cuff around the shorts leg
    b.add(bone, 'trimShorts', place(bandY(0.080, 0.091, 0.010, 0.025, 22), side * 0.094, 0.780, 0.008));
  }
}

function addSockDetails(b: PlanBuilder): void {
  for (const side of [1, -1] as const) {
    const bone = side > 0 ? 'calf_l' : 'calf_r';
    // sock turnover: trim ring at the top of the sock + thin kit band under it
    b.add(bone, 'trimSocks', place(bandY(0.0535, 0.0630, 0.0080, 0.030, 22), side * 0.0915, 0.471, -0.0165));
    b.add(bone, 'kit', place(bandY(0.0528, 0.0620, 0.0068, 0.010, 22), side * 0.0910, 0.444, -0.0185));
  }
}

function addBootDetails(b: PlanBuilder): void {
  for (const side of [1, -1] as const) {
    const bone = side > 0 ? 'foot_l' : 'foot_r';
    // outer side stripe following the widest line of the boot
    const st: [number, number][] = [[-0.062, 0.126], [-0.032, 0.137], [0.000, 0.146], [0.032, 0.149], [0.064, 0.144], [0.094, 0.130]];
    for (let i = 0; i < st.length - 1; i++) {
      const [z0, x0] = st[i]!, [z1, x1] = st[i + 1]!;
      const len = Math.abs(z1 - z0) + 0.006;
      const ang = Math.atan2(x1 - x0, z1 - z0);
      b.add(bone, 'gold', place(box(0.010, 0.013, len), side * ((x0 + x1) / 2 + 0.0015), 0.035, (z0 + z1) / 2, 0, side * ang, 0));
    }
    // lace stripe over the instep
    const lace: [number, number][] = [[0.014, 0.101], [0.040, 0.090], [0.068, 0.079], [0.094, 0.069]];
    for (let i = 0; i < lace.length - 1; i++) {
      const [z0, y0] = lace[i]!, [z1, y1] = lace[i + 1]!;
      const len = Math.hypot(z1 - z0, y1 - y0) + 0.004;
      const ang = Math.atan2(y1 - y0, z1 - z0);
      b.add(bone, 'gold', place(box(0.036, 0.008, len), side * 0.090, (y0 + y1) / 2 + 0.001, (z0 + z1) / 2, -ang, 0, 0));
    }
  }
}

function addGkDetails(b: PlanBuilder): void {
  for (const side of [1, -1] as const) {
    const fore = side > 0 ? 'lowerarm_l' : 'lowerarm_r';
    const hand = side > 0 ? 'hand_l' : 'hand_r';
    // long keeper sleeve over the forearm (kit colour), elbow to wrist
    const st: Station[] = [
      { x: 0.458, cy: 1.433, cz: -0.070, ry: 0.0625, rz: 0.0600 },
      { x: 0.520, cy: 1.433, cz: -0.071, ry: 0.0620, rz: 0.0590 },
      { x: 0.600, cy: 1.432, cz: -0.070, ry: 0.0595, rz: 0.0570 },
      { x: 0.680, cy: 1.431, cz: -0.064, ry: 0.0520, rz: 0.0505 },
      { x: 0.752, cy: 1.430, cz: -0.058, ry: 0.0445, rz: 0.0435 },
      { x: 0.792, cy: 1.430, cz: -0.055, ry: 0.0405, rz: 0.0405 },
    ];
    const stations: Station[] = st.map((s) => ({ ...s, x: side * s.x }));
    if (side < 0) stations.reverse(); // keep +X ordering so winding faces outward
    b.add(fore, 'kit', loftX(stations, 18));
    // elbow ball to plug the joint
    b.add(fore, 'kit', ellipsoid(side * 0.460, 1.433, -0.070, 0.061, 0.059, 0.058, 0, 0, 0, 14, 10));

    // padded glove: mitten shell enclosing the hand + thumb + cuff + strap
    b.add(hand, 'glove', ellipsoid(side * 0.878, 1.406, -0.047, 0.108, 0.071, 0.087, 0, 0, 0, 16, 12));
    b.add(hand, 'glove', ellipsoid(side * 0.856, 1.372, 0.012, 0.042, 0.030, 0.032, 0, 0, side * -0.25, 12, 9));
    // two raised knuckle guards on the back of the glove
    b.add(hand, 'glove', ellipsoid(side * 0.932, 1.468, -0.080, 0.040, 0.013, 0.026, 0, 0, 0, 10, 8));
    b.add(hand, 'glove', ellipsoid(side * 0.932, 1.468, -0.014, 0.040, 0.013, 0.026, 0, 0, 0, 10, 8));
    // trim ring where the sleeve meets the glove, chunky cuff, finger strap
    b.add(hand, 'trim', bandX(side * 0.766, 1.4285, -0.0565, 0.0470, 0.0470, 0.0080, 0.009, 22));
    b.add(hand, 'kit', bandX(side * 0.790, 1.4265, -0.0545, 0.0600, 0.0700, 0.0140, 0.034, 22));
    b.add(hand, 'kit', bandX(side * 0.926, 1.4055, -0.047, 0.0665, 0.0805, 0.0105, 0.023, 22));
  }
}

// ---------------------------------------------------------------------------
// plan builder + variant cache
// ---------------------------------------------------------------------------

type MatKey = 'hair' | 'skin' | 'skinShade' | 'ink' | 'paper' | 'spark' | 'brow' | 'iris' | 'trim' | 'trimShorts' | 'trimSocks' | 'numeral' | 'gold' | 'kit' | 'glove';

interface Part { bone: string; mat: MatKey; geo: BufferGeometry }

class PlanBuilder {
  private map = new Map<string, { bone: string; mat: MatKey; geos: BufferGeometry[] }>();
  add(bone: string, mat: MatKey, geo: BufferGeometry): void {
    if (!geo) return;
    const key = bone + '|' + mat;
    let bucket = this.map.get(key);
    if (!bucket) { bucket = { bone, mat, geos: [] }; this.map.set(key, bucket); }
    bucket.geos.push(clean(geo));
  }
  finish(): Part[] {
    const parts: Part[] = [];
    for (const bucket of this.map.values()) {
      const geo = bucket.geos.length === 1 ? bucket.geos[0]! : mergeGeometries(bucket.geos, false);
      if (!geo) continue;
      parts.push({ bone: bucket.bone, mat: bucket.mat, geo });
    }
    return parts;
  }
}

const PLAN_CACHE = new Map<string, Part[]>();

// Detail materials that are NOT kit-dependent are never mutated after creation
// (only the kit slots go through setCelColor), so they can be shared between
// rigs. Before this cache every player allocated 14 fresh ShaderMaterials even
// for the constant ink / paper / spark / gold / glove parts. Kit-derived
// materials (kit, trim, trimShorts, trimSocks, numeral) stay per-player because
// the kit editor re-tints them in place through setKitColor.
const KIT_MATERIAL_KEYS: ReadonlySet<MatKey> = new Set<MatKey>(['kit', 'trim', 'trimShorts', 'trimSocks', 'numeral']);
const SHARED_DETAIL_MATS = new Map<string, ShaderMaterial>();

/** Pure geometry for one variant; independent of colours and of the instance. */
function buildPlan(style: number, gk: boolean, captain: boolean, number: number): Part[] {
  const b = new PlanBuilder();
  b.add('Head', 'skin', buildHeadGeo());
  addFace(b, style);
  addHair(b, style);
  addCollarAndBadges(b, number);
  addSleeveDetails(b);
  if (captain) addArmband(b);
  addShortsDetails(b);
  addSockDetails(b);
  addBootDetails(b);
  if (gk) addGkDetails(b);
  return b.finish();
}

// ---------------------------------------------------------------------------
// per-player assembly
// ---------------------------------------------------------------------------

export function buildCharacterDetail(ctx: CharacterDetailContext): CharacterDetail {
  const { opts, style, gk, captain, number, bones, root } = ctx;

  // ---- geometry plan (cached per variant) ---------------------------------
  const variant = `${style}|${gk ? 1 : 0}|${captain ? 1 : 0}|${number}`;
  let plan = PLAN_CACHE.get(variant);
  if (!plan) {
    plan = buildPlan(style, gk, captain, number);
    PLAN_CACHE.set(variant, plan);
  }

  // ---- asset -> bone-local frames (rest pose) -----------------------------
  root.updateMatrixWorld(true);
  const s = ctx.scale;
  const assetToWorld = new Matrix4().makeScale(s, s, s).setPosition(0, ctx.groundOffset * s, 0);
  const groups = new Map<string, Group>();
  const groupFor = (boneName: string): Group | null => {
    let g = groups.get(boneName);
    if (g) return g;
    const bone = bones.get(boneName);
    if (!bone) return null;
    const m = new Matrix4().copy(bone.matrixWorld).invert().multiply(assetToWorld);
    g = new Group();
    g.name = 'detail_' + boneName;
    m.decompose(g.position, g.quaternion, g.scale);
    bone.add(g);
    groups.set(boneName, g);
    return g;
  };

  // ---- materials ----------------------------------------------------------
  // Keepers wear the lime keeper kit (see gkKitTint); outfielders keep the exact
  // kit colour the editor/save handed in.
  const kitHex = new Color(gk ? gkKitTint(opts.kit) : opts.kit).getHex();
  const shortsHex = new Color(opts.shorts).getHex();
  const socksHex = new Color(opts.socks).getHex();
  const skinHex = new Color(opts.skin).getHex();
  const hairHex = new Color(opts.hair).getHex();
  // brows: ink warmed slightly toward the hair tone so red/light-haired
  // players keep a hint of their colour
  const browHex = new Color(hairHex).lerp(new Color(HEX.ink), 0.62).getHex();
  const shadeHex = new Color(skinHex).multiplyScalar(0.72).getHex();

  const mats = new Map<MatKey, ShaderMaterial>();
  const kitMatList: { mat: ShaderMaterial; kind: 'kit' | 'trim' | 'trimShorts' | 'trimSocks' | 'numeral' }[] = [];
  const make = (key: MatKey, color: number, o: { unlit?: boolean; rim?: number; spec?: number; specPower?: number; double?: boolean; ramp?: number[] }): ShaderMaterial => {
    const params = {
      color,
      ramp: o.ramp,
      rimStrength: o.rim ?? 0.4,
      specStrength: o.spec ?? 0.16,
      specPower: o.specPower ?? 26,
      unlit: o.unlit === true,
      side: o.double ? DoubleSide : undefined,
    };
    let mat: ShaderMaterial | undefined;
    let cacheKey = '';
    if (!KIT_MATERIAL_KEYS.has(key)) {
      // Every parameter that changes the shader result is part of the key.
      cacheKey = key + '|' + color.toString(36) + '|' + (o.ramp ? o.ramp.join(',') : '') + '|'
        + params.rimStrength + '|' + params.specStrength + '|' + params.specPower + '|'
        + (params.unlit ? 1 : 0) + '|' + (o.double ? 1 : 0);
      mat = SHARED_DETAIL_MATS.get(cacheKey);
    }
    if (!mat) {
      mat = createCelMaterial(params);
      if (cacheKey) SHARED_DETAIL_MATS.set(cacheKey, mat);
    }
    mats.set(key, mat);
    return mat;
  };
  // Face/hair use soft warmer ramps (multipliers of the base) so the face still
  // reads when the dusk sun is behind the player (the kit showcase angle).
  // NOTE: buildRamp treats every entry <= 1 as a multiplier and anything > 1
  // as an explicit hex colour, so multiplier ramps MUST stay in 0..1.
  // Hair is matte: a strong rim glow traced a bright outline around every
  // overlapping curl lobe (and read as glossy "grapes" on the afro), so keep
  // the rim and spec low and let the value ramp carry the cel shape.
  make('hair', hairHex, { rim: 0.12, spec: 0.02, specPower: 26, ramp: [0.46, 0.70, 0.88, 0.97] });
  make('skin', skinHex, { rim: 0.40, spec: 0.12, specPower: 26, ramp: SKIN_RAMP });
  make('skinShade', shadeHex, { rim: 0.25, spec: 0.08, ramp: SKIN_RAMP });
  make('ink', HEX.ink, { unlit: true, double: true });
  make('paper', 0xfffaf2, { unlit: true, double: true });
  make('spark', 0xffffff, { unlit: true, double: true });
  make('brow', browHex, { unlit: true, double: true });
  make('iris', 0x4a2c1c, { unlit: true, double: true });
  const trimRamp = [0.64, 0.82, 0.94, 1.0];
  kitMatList.push({ mat: make('trim', contrastOn(kitHex), { rim: 0.34, spec: 0.12, ramp: trimRamp }), kind: 'trim' });
  kitMatList.push({ mat: make('trimShorts', contrastOn(shortsHex), { rim: 0.34, spec: 0.12, ramp: trimRamp }), kind: 'trimShorts' });
  kitMatList.push({ mat: make('trimSocks', contrastOn(socksHex), { rim: 0.34, spec: 0.12, ramp: trimRamp }), kind: 'trimSocks' });
  kitMatList.push({ mat: make('kit', kitHex, { rim: 0.44, spec: 0.16, specPower: 28 }), kind: 'kit' });
  kitMatList.push({ mat: make('numeral', contrastOn(kitHex), { unlit: true, double: true }), kind: 'numeral' });
  make('gold', HEX.gold, { rim: 0.55, spec: 0.34, specPower: 22, ramp: [0.60, 0.80, 0.94, 1.0] });
  make('glove', 0xf8f2e6, { rim: 0.42, spec: 0.24, specPower: 22, ramp: [0.66, 0.84, 0.95, 1.0] });

  // ---- meshes -------------------------------------------------------------
  let meshes = 0;
  for (const part of plan) {
    const group = groupFor(part.bone);
    if (!group) continue;
    const mat = mats.get(part.mat);
    if (!mat) continue;
    const mesh = new Mesh(part.geo, mat);
    mesh.name = `detail_${part.bone}_${part.mat}`;
    mesh.castShadow = true;
    // Rigid bone child: the geometry's own bounds stay valid under animation
    // (the mesh's matrixWorld carries the bone transform), so three's frustum
    // test is safe and stops submitting off-screen details. The skinned body
    // meshes stay frustumCulled=false in ualRig.
    mesh.frustumCulled = true;
    mesh.userData.skipOutline = true;
    group.add(mesh);
    meshes++;
  }
  const detailGroups = [...groups.values()];

  // ---- setKitColor hook ---------------------------------------------------
  const setKitColor = (kit: number, shorts: number, socks: number): void => {
    const kitOut = gk ? gkKitTint(kit) : kit;
    const tKit = contrastOn(kitOut), tShorts = contrastOn(shorts), tSocks = contrastOn(socks);
    for (const entry of kitMatList) {
      let hex: number;
      switch (entry.kind) {
        case 'kit': hex = kitOut; break;
        case 'trim': case 'numeral': hex = tKit; break;
        case 'trimShorts': hex = tShorts; break;
        case 'trimSocks': hex = tSocks; break;
        default: hex = tKit;
      }
      setCelColor(entry.mat, hex);
    }
  };

  // ---- LOD hook ------------------------------------------------------------
  // The mesh groups live on the bones, so toggling the group's visible flag
  // prunes all of this rig's detail draws in one assignment (three's
  // projectObject returns at a hidden group and never walks its children).
  let detailShown = true;
  const setDetailVisible = (visible: boolean): void => {
    if (visible === detailShown) return;
    detailShown = visible;
    for (const group of detailGroups) group.visible = visible;
  };

  return { setKitColor, setDetailVisible, meshes };
}
