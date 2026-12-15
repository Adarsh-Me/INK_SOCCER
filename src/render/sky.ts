/**
 * Dusk sky — inverted sphere dome (r=700) plus flat cel cloud billboards.
 *
 * The dome shader is fully stepped (hard step()s, no gradients, no soft alpha),
 * keeping the original six palette bands intact:
 *   1. Six hard horizontal colour bands (the original dome, palette-exact).
 *   2. A stepped warm afterglow on the sun side of the horizon.
 *   3. Sparse hard-dot stars above ~22 deg elevation (upper sky only).
 *   4. A low pale moon opposite the sun: two-tone disc, craters, hard lilac
 *      halo rings. It anchors the anti-solar evening sky — the half the
 *      default chase camera looks into.
 *   5. The sun at SUN_DIR: cream disc + stepped warm halo rings, drawn last.
 *
 * Clouds are geometry, not shader noise (per the INK art-style guide — fbm
 * clouds read as mush/stripes at grazing angles). An atlas of eight painted
 * cel cloud silhouettes is generated on a canvas at boot: flat-bottomed puffs
 * with three hard tones (violet underside / pale lilac body / cream lit top),
 * cut-paper style. They are merged into ONE billboard mesh (one draw call,
 * alpha-tested, no blending) parented to the dome so they follow the camera
 * and always face it. They sit at ~620 m: the world's mountain ridge (80-180 m)
 * naturally occludes their flat bases, so clouds read as sitting behind the
 * peaks. The whole cloud sheet drifts slowly around the vertical axis.
 *
 * Usage: the mesh is meant to follow the camera (main copies camera position
 * onto it each frame). The shader uses the LOCAL normalised vertex direction
 * as the world direction — translation does not affect it, and the mesh must
 * not be rotated/scaled by the caller. Time (cloud drift, star twinkle) is read
 * inside onBeforeRender, so createSky() keeps its no-arg signature returning a
 * THREE.Mesh and main.ts needs no extra update call.
 */

import * as THREE from 'three';
import { PAL, SUN_DIR, css } from './palette';

// ---------------------------------------------------------------------------
// Dome shader
// ---------------------------------------------------------------------------

const VERT = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uTime;
uniform vec3 uZenith;
uniform vec3 uUpper;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
uniform vec3 uDeepBelow;
uniform vec3 uSunColor;
uniform vec3 uSunGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudMid;
uniform vec3 uCloudShade;

varying vec3 vDir;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main() {
  vec3 dir = normalize(vDir);
  float y = dir.y;

  // ---- 1. Six hard horizontal bands, top to bottom ------------------------
  vec3 col = uDeepBelow;
  col = mix(col, uBelow, step(-0.35, y));
  col = mix(col, uHorizon, step(-0.02, y));
  col = mix(col, uMid, step(0.05, y));
  col = mix(col, uUpper, step(0.19, y));
  col = mix(col, uZenith, step(0.45, y));

  // Angular distance to the sun as a cosine (1 = at the disc). The horizon
  // directly under the sun sits ~24 deg from it, so broad hard steps in this
  // value read as sunset arcs: they hug the horizon on the sun side and wrap
  // around the disc, instead of boxy azimuth columns.
  float sd = dot(dir, uSunDir);

  // ---- 2. Stepped warm afterglow around the sun ----------------------------
  // Three broad hard arcs: dusty rose apron (~46 deg) -> peach (~35 deg) ->
  // amber core (~26 deg). The anti-solar half and the corners of the sun
  // view stay cobalt; the horizon under the sun gets the hottest wash.
  col = mix(col, mix(uHorizon, uSunGlow, 0.42), step(0.700, sd) * 0.22);
  col = mix(col, mix(uHorizon, uSunGlow, 0.58), step(0.820, sd) * 0.30);
  col = mix(col, mix(uHorizon, uSunGlow, 0.74), step(0.900, sd) * 0.40);

  // ---- 3. Stars: sparse hard dots, upper sky only (above ~22 deg) ----------
  // Gnomonic-ish projection of the upper sky to a 2D cell grid, two-step
  // twinkle. Drawn before the moon/sun so the discs stay clean.
  if (y > 0.38) {
    vec2 suv = dir.xz / (y + 0.55) * 24.0;
    vec2 cell = floor(suv);
    vec2 f = fract(suv);
    float h = hash21(cell + 7.31);
    float present = step(0.925, h);
    if (present > 0.5) {
      vec2 c = vec2(hash21(cell + 1.73), hash21(cell + 9.17)) * 0.62 + 0.19;
      float r = length(f - c);
      float size = 0.042 + 0.055 * hash21(cell + 4.41);
      float dot_ = 1.0 - step(size, r);
      float tw = 0.60 + 0.40 * step(0.05, sin(uTime * (0.9 + 1.7 * h) + h * 39.0));
      vec3 starCol = mix(uSunColor, uCloudMid, 0.30);
      col = mix(col, starCol, dot_ * tw * 0.85);
    }
  }

  // ---- 4. Low moon opposite the sun ---------------------------------------
  // Two-tone moon: palette-cream lit side + lilac shadow bite on the lower
  // right (a hard offset disc), small flat craters, and restrained hard halo
  // rings. Kept modest so it reads as an emblem, not a second sun.
  float md = dot(dir, uMoonDir);
  if (md > 0.985) {
    col = mix(col, mix(uCloudShade, uZenith, 0.35), step(0.9952, md) * 0.16);   // outer halo (~5.6 deg)
    col = mix(col, mix(uCloudMid, uZenith, 0.20), step(0.9976, md) * 0.32);    // mid halo (~4.0 deg)
    col = mix(col, uCloudMid, step(0.9991, md) * 0.80);                        // rim (~2.4 deg)
    // Disc + shadow bite in the moon's tangent frame (uv in radians).
    vec3 mRight = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
    vec3 mUp = cross(mRight, uMoonDir);
    vec2 muv = vec2(dot(dir, mRight), dot(dir, mUp));
    float inside = step(0.99956, md);                                          // disc (~1.7 deg)
    vec3 moonLit = mix(uSunColor, uCloudLit, 0.45);
    vec3 moonDim = mix(uCloudMid, uCloudShade, 0.32);
    col = mix(col, moonLit, inside);
    // Shadow bite: a hard lilac disc slipped toward the lower-right edge.
    float bite = 1.0 - step(0.027, length(muv - vec2(0.024, -0.018)));
    col = mix(col, moonDim, bite * inside);
    // Flat mare blotches (small, mostly on the lit side).
    if (inside > 0.5) {
      float cr = 0.0;
      cr = max(cr, 1.0 - step(0.0052, length(muv - vec2(-0.0080, 0.0050))));
      cr = max(cr, 1.0 - step(0.0034, length(muv - vec2(-0.0125, -0.0060))));
      cr = max(cr, 1.0 - step(0.0030, length(muv - vec2(0.0020, 0.0110))));
      cr = max(cr, 1.0 - step(0.0026, length(muv - vec2(0.0045, -0.0035))));
      col = mix(col, mix(uCloudMid, uCloudShade, 0.68), cr * 0.62);
    }
  }

  // ---- 5. Sun: flat disc + stepped warm halo rings, over everything --------
  // Stepped warm halo: rose-peach outer apron -> amber -> pale gold -> hot
  // ring -> flat cream disc. Opaque warm steps (not low-alpha glow) keep the
  // rings from turning muddy grey over the blue bands.
  vec3 haloA = mix(uHorizon, uSunGlow, 0.55);
  vec3 haloB = mix(uSunGlow, uSunColor, 0.35);
  vec3 haloC = mix(uSunGlow, uSunColor, 0.72);
  col = mix(col, haloA, step(0.9740, sd) * 0.55);      // outer apron (~13.1 deg)
  col = mix(col, haloB, step(0.9835, sd) * 0.72);      // (~10.4 deg)
  col = mix(col, haloC, step(0.9915, sd) * 0.90);      // (~7.5 deg)
  col = mix(col, mix(uSunGlow, uSunColor, 0.55), step(0.9965, sd)); // (~4.8 deg)
  col = mix(col, uSunColor, step(0.99920, sd));        // flat sun disc (~2.3 deg)

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Low moon direction: near the anti-solar azimuth (nudged 6.5 deg toward the
 *  pitch so it clears the HUD radar in the default chase framing), 10.5 deg
 *  above the horizon. It sits above the snow ridge in the default chase view
 *  (which looks away from the sun) and never fights the sunset glow on the
 *  other side. */
const MOON_ELEVATION_DEG = 10.5;
const MOON_AZIMUTH_NUDGE_DEG = -9.5;

function moonDirection(): THREE.Vector3 {
  // Anti-solar azimuth, nudged toward the +X chase heading.
  let azRad = Math.atan2(-SUN_DIR.z, -SUN_DIR.x);
  if (!Number.isFinite(azRad)) azRad = 0.567;
  azRad += THREE.MathUtils.degToRad(MOON_AZIMUTH_NUDGE_DEG);
  const elev = THREE.MathUtils.degToRad(MOON_ELEVATION_DEG);
  const c = Math.cos(elev);
  return new THREE.Vector3(Math.cos(azRad) * c, Math.sin(elev), Math.sin(azRad) * c).normalize();
}

// ---------------------------------------------------------------------------
// Cel cloud billboards
// ---------------------------------------------------------------------------

const ATLAS_COLS = 4;
const ATLAS_ROWS = 2;
const CELL_W = 512;
const CELL_H = 256;
const ATLAS_W = ATLAS_COLS * CELL_W; // 2048
const ATLAS_H = ATLAS_ROWS * CELL_H; // 512

/** Cloud radius in metres from the camera — beyond the 400 m snowfield and
 *  the 80-180 m mountain ridge, inside the 700 m dome. */
const CLOUD_RADIUS = 620;
const CLOUD_DRIFT_RAD_PER_S = 0.0016; // ~0.09 deg/s: alive, never distracting

type Puff = readonly [cx: number, cy: number, r: number];

interface CloudShape {
  /** Rounded-rect base kept flat at the bottom: [x0, x1, top, bottom]. */
  base: readonly [x0: number, x1: number, top: number, bottom: number];
  puffs: readonly Puff[];
  /** Depth of the violet underside band / height of the cream lit top band. */
  dShade: number;
  dLit: number;
}

/** Eight flat-bottomed cumulus banks in 512x256 cell space.
 *  Row 0 (cells 0-3): chunky near clouds — cool lilac + cream, violet base.
 *  Row 1 (cells 4-7): long low far banks — warmer pink-lilac, low contrast. */
const CLOUD_SHAPES: readonly CloudShape[] = [
  // --- near / high ---------------------------------------------------------
  {
    base: [70, 486, 186, 214],
    puffs: [[104, 162, 46], [160, 146, 60], [222, 132, 74], [292, 124, 82], [362, 136, 72], [424, 150, 60], [466, 174, 36]],
    dShade: 32, dLit: 15,
  },
  {
    base: [64, 486, 190, 214],
    puffs: [[98, 172, 42], [160, 158, 56], [230, 150, 62], [300, 142, 68], [374, 124, 84], [444, 162, 50]],
    dShade: 32, dLit: 15,
  },
  {
    base: [72, 480, 188, 214],
    puffs: [[108, 166, 46], [166, 146, 64], [230, 160, 52], [292, 174, 42], [350, 162, 56], [404, 134, 74], [454, 164, 40]],
    dShade: 32, dLit: 15,
  },
  {
    base: [112, 448, 186, 214],
    puffs: [[144, 166, 46], [204, 148, 64], [272, 132, 78], [346, 140, 72], [408, 158, 60], [446, 176, 34]],
    dShade: 28, dLit: 14,
  },
  // --- far / low -----------------------------------------------------------
  {
    base: [44, 478, 166, 190],
    puffs: [[96, 160, 30], [156, 152, 40], [228, 146, 46], [304, 148, 50], [378, 154, 42], [442, 164, 30]],
    dShade: 18, dLit: 9,
  },
  {
    base: [50, 484, 162, 190],
    puffs: [[112, 156, 34], [180, 144, 46], [256, 136, 52], [332, 140, 54], [398, 152, 46], [450, 162, 32]],
    dShade: 18, dLit: 9,
  },
  {
    base: [40, 474, 168, 190],
    puffs: [[92, 162, 28], [152, 156, 36], [222, 150, 44], [298, 146, 48], [368, 150, 42], [430, 160, 34], [464, 168, 24]],
    dShade: 16, dLit: 8,
  },
  {
    base: [58, 486, 164, 190],
    puffs: [[116, 158, 34], [188, 148, 46], [266, 138, 52], [340, 142, 50], [406, 152, 42], [458, 162, 30]],
    dShade: 18, dLit: 9,
  },
];

function cloudUnion(shape: CloudShape): Path2D {
  const p = new Path2D();
  const [x0, x1, top, bottom] = shape.base;
  p.rect(x0, top, x1 - x0, bottom - top);
  for (const [cx, cy, r] of shape.puffs) {
    p.moveTo(cx + r, cy);
    p.arc(cx, cy, r, 0, Math.PI * 2);
  }
  return p;
}

/**
 * Paint one cut-paper cloud into a cell:
 *   1. whole silhouette in the shade tone;
 *   2. shifted up by dShade and clipped to the silhouette -> pale body,
 *      leaving a violet strip along the flat base;
 *   3. silhouette minus silhouette shifted down by dLit, clipped -> cream
 *      lit top band that follows the puff contour.
 */
function paintCloud(
  ctx: CanvasRenderingContext2D,
  ox: number, oy: number,
  shape: CloudShape,
  lit: string, mid: string, shade: string,
): void {
  const union = cloudUnion(shape);
  const shifted = new Path2D();
  shifted.addPath(union, { a: 1, b: 0, c: 0, d: 1, e: 0, f: shape.dLit });

  ctx.save();
  ctx.translate(ox, oy);
  // 1. shade silhouette
  ctx.fillStyle = shade;
  ctx.fill(union);
  // 2. body = silhouette shifted up by dShade (clipped to silhouette)
  ctx.save();
  ctx.clip(union);
  ctx.translate(0, -shape.dShade);
  ctx.fillStyle = mid;
  ctx.fill(union);
  ctx.restore();
  // 3. lit top band = silhouette minus silhouette shifted down by dLit
  ctx.save();
  ctx.clip(union);
  ctx.fillStyle = lit;
  ctx.fill(shifted, 'evenodd');
  ctx.restore();
  ctx.restore();
}

function buildCloudAtlas(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('sky: 2D canvas unavailable for cloud atlas');
  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);

  const mix = (a: THREE.Color, b: THREE.Color, t: number): string =>
    '#' + new THREE.Color().copy(a).lerp(b, t).getHexString();

  // Near/high palette: cream lit, pale lilac body, violet underside.
  const highLit = css(PAL.cloudLit.getHex());
  const highMid = css(PAL.cloudMid.getHex());
  const highShade = css(PAL.cloudShade.getHex());
  // Far/low palette: warmer, hazier, sun-kissed; sits against the pink horizon.
  const lowLit = mix(PAL.cloudLit, PAL.sunGlow, 0.30);
  const lowMid = mix(PAL.cloudMid, PAL.skyHorizon, 0.42);
  const lowShade = mix(PAL.cloudShade, PAL.skyHorizon, 0.42);

  CLOUD_SHAPES.forEach((shape, i) => {
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    const high = row === 0;
    paintCloud(
      ctx, col * CELL_W, row * CELL_H, shape,
      high ? highLit : lowLit,
      high ? highMid : lowMid,
      high ? highShade : lowShade,
    );
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'sky-cloud-atlas';
  tex.colorSpace = THREE.SRGBColorSpace;
  // No mipmaps: keeps alphaTest cut-outs crisp and avoids atlas bleed.
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

interface CloudSpot {
  /** Azimuth in degrees: 0 = +X (default chase heading), +90 = +Z (screen
   *  right in the default chase view). */
  az: number;
  /** Elevation of the billboard centre in degrees. */
  elev: number;
  /** Angular size of the billboard cell in degrees (the cloud silhouette
   *  fills ~80% of the cell width and 35-65% of its height). */
  w: number;
  h: number;
  /** Atlas cell 0..7. */
  cell: number;
  flip?: boolean;
}

/** High banks: around the whole horizon, tucked into the 9-24 deg elevation
 *  band so they show above the snow ridge in the default chase framing.
 *  The gap at az ~22-40 deg (elevation 5-16 deg) is kept clear for the low
 *  moon and its halo; the small accent bank sits at az 16 deg on its left. */
const HIGH_CLOUDS: readonly CloudSpot[] = [
  { az: -28, elev: 13.8, w: 36, h: 14.0, cell: 0 },
  { az: -68, elev: 10.6, w: 32, h: 13.0, cell: 2, flip: true },
  { az: 16.5, elev: 16.8, w: 20, h: 8.0, cell: 3, flip: true },
  { az: 58, elev: 16.6, w: 26, h: 11.0, cell: 1 },
  { az: 100, elev: 15.0, w: 36, h: 13.6, cell: 2 },
  { az: 142, elev: 10.6, w: 32, h: 13.6, cell: 0, flip: true },
  { az: 176, elev: 15.6, w: 28, h: 11.0, cell: 3 },
  { az: 234, elev: 11.8, w: 36, h: 13.8, cell: 1, flip: true },
  { az: 262, elev: 16.0, w: 30, h: 12.5, cell: 2 },
  { az: 302, elev: 12.6, w: 34, h: 13.6, cell: 0, flip: true },
];

/** Low far banks: thin pink-lilac strips just above the ridge line; give the
 *  horizon depth in the look-up view and through gaps in the peaks. */
const LOW_CLOUDS: readonly CloudSpot[] = [
  { az: -42, elev: 7.8, w: 28, h: 8.6, cell: 4 },
  { az: -8, elev: 8.4, w: 28, h: 9.4, cell: 5, flip: true },
  { az: 44, elev: 6.0, w: 28, h: 8.6, cell: 6 },
  { az: 86, elev: 8.6, w: 28, h: 9.2, cell: 7, flip: true },
  { az: 122, elev: 6.6, w: 27, h: 8.4, cell: 4, flip: true },
  { az: 158, elev: 8.8, w: 28, h: 9.4, cell: 5 },
  { az: 194, elev: 7.0, w: 28, h: 8.8, cell: 6, flip: true },
  { az: 226, elev: 8.6, w: 28, h: 9.2, cell: 7 },
  { az: 258, elev: 6.4, w: 28, h: 8.6, cell: 4 },
  { az: 294, elev: 8.4, w: 28, h: 9.2, cell: 5, flip: true },
  { az: 330, elev: 6.6, w: 28, h: 8.6, cell: 6 },
  { az: 4, elev: 5.4, w: 26, h: 8.0, cell: 7, flip: true },
];

/** Merge every cloud billboard into one alpha-tested mesh (one draw call). */
function buildCloudMesh(): THREE.Mesh {
  const atlas = buildCloudAtlas();
  const spots = [...HIGH_CLOUDS, ...LOW_CLOUDS];
  const n = spots.length;
  const positions = new Float32Array(n * 4 * 3);
  const uvs = new Float32Array(n * 4 * 2);
  const colors = new Float32Array(n * 4 * 3);
  const indices = new Uint16Array(n * 6);

  const DEG = Math.PI / 180;
  // Warm multiply for clouds on the sun side of the sky (backlit gold).
  const sunAz = Math.atan2(SUN_DIR.z, SUN_DIR.x) / DEG;
  const white = new THREE.Color(1, 1, 1);
  const warmTint = new THREE.Color(1.0, 0.86, 0.68);
  const tint = new THREE.Color();
  const wrapDeg = (d: number): number => {
    let x = d % 360;
    if (x > 180) x -= 360;
    if (x < -180) x += 360;
    return x;
  };

  const dir = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const center = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < n; i++) {
    const spot = spots[i];
    const az = spot.az * DEG;
    const el = spot.elev * DEG;
    const ce = Math.cos(el);
    dir.set(ce * Math.cos(az), Math.sin(el), ce * Math.sin(az));
    center.copy(dir).multiplyScalar(CLOUD_RADIUS);
    // Camera-right and tangent-up at this direction (billboard faces origin).
    right.crossVectors(dir, worldUp).normalize();
    up.crossVectors(right, dir).normalize();
    const halfW = CLOUD_RADIUS * Math.tan(spot.w * 0.5 * DEG);
    const halfH = CLOUD_RADIUS * Math.tan(spot.h * 0.5 * DEG);

    // Atlas cell in UV space (flipY: canvas top row -> v near 1).
    const col = spot.cell % ATLAS_COLS;
    const row = Math.floor(spot.cell / ATLAS_COLS);
    const pad = 2; // texel inset: keeps linear filtering off neighbouring cells
    let u0 = (col * CELL_W + pad) / ATLAS_W;
    let u1 = ((col + 1) * CELL_W - pad) / ATLAS_W;
    const vTop = 1 - (row * CELL_H + pad) / ATLAS_H;
    const vBottom = 1 - ((row + 1) * CELL_H - pad) / ATLAS_H;
    if (spot.flip) { const t = u0; u0 = u1; u1 = t; }

    // Vertex colours: warm-golden near the sun, neutral elsewhere.
    const nearSun = Math.max(0, 1 - Math.abs(wrapDeg(spot.az - sunAz)) / 64);
    tint.copy(white).lerp(warmTint, nearSun * 0.85);

    const base = i * 4;
    const put = (k: number, sx: number, sy: number, u: number, v: number) => {
      positions[(base + k) * 3 + 0] = center.x + right.x * halfW * sx + up.x * halfH * sy;
      positions[(base + k) * 3 + 1] = center.y + right.y * halfW * sx + up.y * halfH * sy;
      positions[(base + k) * 3 + 2] = center.z + right.z * halfW * sx + up.z * halfH * sy;
      uvs[(base + k) * 2 + 0] = u;
      uvs[(base + k) * 2 + 1] = v;
      colors[(base + k) * 3 + 0] = tint.r;
      colors[(base + k) * 3 + 1] = tint.g;
      colors[(base + k) * 3 + 2] = tint.b;
    };
    // bottom-left, bottom-right, top-right, top-left
    put(0, -1, -1, u0, vBottom);
    put(1, 1, -1, u1, vBottom);
    put(2, 1, 1, u1, vTop);
    put(3, -1, 1, u0, vTop);

    indices.set([base, base + 1, base + 2, base, base + 2, base + 3], i * 6);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();

  const mat = new THREE.MeshBasicMaterial({
    map: atlas,
    vertexColors: true,
    alphaTest: 0.5,
    transparent: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky-clouds';
  mesh.frustumCulled = false;
  // After the dome (-10), before every world object (0): the ridge and trees
  // draw over the flat cloud bases, clouds never cover the pitch.
  mesh.renderOrder = -9;
  return mesh;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uMoonDir: { value: moonDirection() },
      uTime: { value: 0 },
      uZenith: { value: PAL.skyZenith.clone() },
      uUpper: { value: PAL.skyUpper.clone() },
      // Pale lilac step between upper blue and the pink horizon band.
      uMid: { value: PAL.skyUpper.clone().lerp(PAL.skyHorizon, 0.32) },
      uHorizon: { value: PAL.skyHorizon.clone() },
      uBelow: { value: PAL.skyBelow.clone() },
      uDeepBelow: { value: PAL.skyBelow.clone().lerp(PAL.violetShadow, 0.45) },
      uSunColor: { value: PAL.sun.clone() },
      uSunGlow: { value: PAL.sunGlow.clone() },
      uCloudLit: { value: PAL.cloudLit.clone() },
      uCloudMid: { value: PAL.cloudMid.clone() },
      uCloudShade: { value: PAL.cloudShade.clone() },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(700, 48, 24), mat);
  mesh.name = 'sky';
  // The dome follows the camera by translation; never cull it by its own
  // (camera-centred) bounds, and draw it behind opaque geometry via depth.
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  // Cloud sheet: child of the dome, so it follows the camera for free and
  // sits behind all world geometry via renderOrder.
  const clouds = buildCloudMesh();
  mesh.add(clouds);

  // Animated clocks: keeps createSky() no-arg for main.ts and needs no
  // per-frame work from the game loop. Star twinkle + cloud drift both read
  // wall-clock time; onBeforeRender runs before uniforms are uploaded.
  const t0 = performance.now();
  mesh.onBeforeRender = () => {
    mat.uniforms.uTime.value = (performance.now() - t0) * 0.001;
  };
  // Drift the whole cloud sheet around the vertical axis. updateMatrixWorld
  // is called here because three computes modelViewMatrix right after
  // onBeforeRender; without it the drift would lag one frame.
  clouds.onBeforeRender = () => {
    const t = (performance.now() - t0) * 0.001;
    clouds.rotation.y = t * CLOUD_DRIFT_RAD_PER_S;
    clouds.updateMatrixWorld(true);
  };

  return mesh;
}
