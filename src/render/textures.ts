/**
 * Canvas-generated textures for INK STRIKER — zero external assets, all
 * deterministic (seeded RNG, never Math.random at runtime draws).
 *
 * Pitch mapping contract: the texture is painted for a 116 (X) by 84 (Z)
 * metre plane centred at the origin, assuming the standard three setup
 * PlaneGeometry(116, 84) rotated -90deg about X (canvas left -> -X,
 * canvas top -> -Z, canvas down -> +Z). The playable lines (boundary
 * x=+-35, z=+-23) therefore land exactly on the CONFIG pitch extents.
 */

import * as THREE from 'three';
import { HEX, css } from './palette';

/** Small deterministic PRNG (mulberry32) so speckle/shadow placement is stable. */
function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas: HTMLCanvasElement, repeat: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  return t;
}

// ── Pitch ─────────────────────────────────────────────────────────────────────

export function makePitchTexture(): THREE.CanvasTexture {
  const W = 2048;
  const H = 1480;
  const PW = 176; // plane metres along X
  const PD = 116; // plane metres along Z
  const sx = W / PW;
  const sz = H / PD;
  const X = (x: number): number => (x + PW / 2) * sx;
  const Y = (z: number): number => (z + PD / 2) * sz;

  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('makePitchTexture: 2d context unavailable');

  // Snow base.
  ctx.fillStyle = '#ddd5f2';
  ctx.fillRect(0, 0, W, H);

  // Longitudinal mowing stripes: narrow ~2.9m bands along X, alternating
  // across Z, one band centred on z=0. Saturated violet-lavender step
  // against the snow base (was near-white, read as a blank diagram).
  ctx.fillStyle = '#bfb1e4';
  const bandM = 2.9;
  for (let k = -20; k <= 20; k++) {
    if (k % 2 !== 0) continue;
    const z0 = k * bandM - bandM / 2;
    ctx.fillRect(0, Y(z0), W, bandM * sz + 1);
  }

  // Subtle snow speckle.
  const rng = mulberry32(20261210);
  const speckCols = ['rgba(255,255,255,0.10)', 'rgba(122,106,168,0.10)', 'rgba(179,168,217,0.12)'];
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = speckCols[Math.floor(rng() * speckCols.length)];
    const s = 1 + rng() * 2;
    ctx.fillRect(rng() * W, rng() * H, s, s);
  }

  // Worn halos: darker trampled snow (radial violet fade) around the centre
  // spot and in front of both goal mouths. Drawn before the markings below
  // so the purple lines stay crisp on top.
  const wornHalo = (cx: number, cz: number, rxM: number, rzM: number, alpha: number): void => {
    ctx.save();
    ctx.translate(X(cx), Y(cz));
    ctx.scale(rxM * sx, rzM * sz);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(74,63,107,' + alpha + ')');
    g.addColorStop(0.65, 'rgba(90,74,140,' + alpha * 0.55 + ')');
    g.addColorStop(1, 'rgba(90,74,140,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  wornHalo(0, 0, 3.0, 2.3, 0.20);
  wornHalo(66.5, 0, 3.4, 6.5, 0.20);
  wornHalo(-66.5, 0, 3.4, 6.5, 0.20);

  // Scuff arcs + footprint speckle clusters (seeded): short alpha strokes
  // concentrated in wear zones (centre circle, penalty boxes, goal mouths),
  // sparse elsewhere, so the snow surface reads trampled, not printed flat.
  const srng = mulberry32(424242);
  const scuffZones: Array<[number, number, number, number]> = [
    [0, 0, 9, 9],
    [44, 0, 14, 20],
    [-44, 0, 14, 20],
    [66, 0, 6, 12],
    [-66, 0, 6, 12],
  ];
  const zonePoint = (): [number, number] => {
    const z = scuffZones[Math.floor(srng() * scuffZones.length)];
    const a = srng() * Math.PI * 2;
    const rr = Math.sqrt(srng());
    return [z[0] + Math.cos(a) * rr * z[2], z[1] + Math.sin(a) * rr * z[3]];
  };
  ctx.lineCap = 'round';
  for (let i = 0; i < 170; i++) {
    let mx = 0;
    let mz = 0;
    if (i < 130) {
      const pt = zonePoint();
      mx = pt[0];
      mz = pt[1];
    } else {
      mx = -72 + srng() * 144;
      mz = -42 + srng() * 84;
    }
    const rPx = 5 + srng() * 16;
    const a0 = srng() * Math.PI * 2;
    const a1 = a0 + 0.5 + srng() * 1.4;
    ctx.strokeStyle = srng() < 0.5 ? 'rgba(90,74,140,0.14)' : 'rgba(122,106,168,0.12)';
    ctx.lineWidth = 1.6 + srng() * 1.8;
    ctx.beginPath();
    ctx.arc(X(mx), Y(mz), rPx, a0, a1);
    ctx.stroke();
  }
  for (let c = 0; c < 46; c++) {
    let cxM = 0;
    let czM = 0;
    if (c < 34) {
      const pt = zonePoint();
      cxM = pt[0];
      czM = pt[1];
    } else {
      cxM = -72 + srng() * 144;
      czM = -42 + srng() * 84;
    }
    const ang = srng() * Math.PI * 2;
    const steps = 4 + Math.floor(srng() * 4);
    ctx.fillStyle = 'rgba(90,74,140,0.13)';
    for (let s = 0; s < steps; s++) {
      const side = s % 2 === 0 ? -0.12 : 0.12;
      const mx = cxM + Math.cos(ang) * s * 0.55 - Math.sin(ang) * side;
      const mz = czM + Math.sin(ang) * s * 0.55 + Math.cos(ang) * side;
      ctx.beginPath();
      ctx.ellipse(X(mx), Y(mz), 3.4, 2.0, ang, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Snow sparkle flecks: bright pins + a few tiny crosses, so the surface
  // glints instead of sitting as flat tint blocks.
  const krng = mulberry32(777001);
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = krng() < 0.6 ? 'rgba(255,255,255,0.55)' : 'rgba(240,236,255,0.5)';
    const s = 1 + krng() * 1.4;
    ctx.fillRect(krng() * W, krng() * H, s, s);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 90; i++) {
    const px = krng() * W;
    const py = krng() * H;
    const l = 2.5 + krng() * 2.5;
    ctx.beginPath();
    ctx.moveTo(px - l, py);
    ctx.lineTo(px + l, py);
    ctx.moveTo(px, py - l);
    ctx.lineTo(px, py + l);
    ctx.stroke();
  }

  // Apron vignette: gentle violet darkening toward the plane edges.
  const edgeFade = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number): void => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(74,63,107,0.20)');
    g.addColorStop(1, 'rgba(74,63,107,0)');
    ctx.fillStyle = g;
    ctx.fillRect(rx, ry, rw, rh);
  };
  const fadeX = W * 0.07;
  const fadeY = H * 0.09;
  edgeFade(0, 0, fadeX, 0, 0, 0, fadeX, H);
  edgeFade(W, 0, W - fadeX, 0, W - fadeX, 0, fadeX, H);
  edgeFade(0, 0, 0, fadeY, 0, 0, W, fadeY);
  edgeFade(0, H, 0, H - fadeY, 0, H - fadeY, W, fadeY);

  // Long soft tree-shadow stripes from both long sides, reaching into the pitch edges.
  const drawApronShadows = (sign: number): void => {
    const top = sign < 0;
    // Shadows reach INTO the pitch from both long sides (to z=-15 / z=+15,
    // i.e. 8m inside the +-23 boundaries), not just pooling on the aprons.
    const yA = top ? 0 : Y(30);
    const yB = top ? Y(-30) : H;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, yA, W, yB - yA);
    ctx.clip();
    // Soft dark blobs (canopy shade pooling).
    const brng = mulberry32(sign < 0 ? 7717 : 9133);
    ctx.fillStyle = 'rgba(90,74,140,0.08)';
    for (let i = 0; i < 26; i++) {
      const bx = brng() * W;
      const by = yA + brng() * (yB - yA);
      const brx = 60 + brng() * 110;
      const bry = 16 + brng() * 26;
      ctx.beginPath();
      ctx.ellipse(bx, by, brx, bry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Diagonal bands: three passes (wide/faint -> narrow/stronger) fake the
    // soft penumbra of a long dusk shadow. Slope mirrors between aprons.
    const slope = 0.55 * sign;
    // Stepped soft edge: wide/faint -> narrow/stronger, core alpha ~0.18.
    const passes: Array<[number, string]> = [
      [110, 'rgba(90,74,140,0.04)'],
      [72, 'rgba(90,74,140,0.07)'],
      [44, 'rgba(90,74,140,0.09)'],
    ];
    ctx.lineCap = 'butt';
    for (const [lw, col] of passes) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      for (let bx = -500; bx < W + 500; bx += 190) {
        ctx.beginPath();
        ctx.moveTo(bx, -120);
        ctx.lineTo(bx + (H + 240) / slope, H + 120);
        ctx.stroke();
      }
    }
    ctx.restore();
  };
  drawApronShadows(-1);
  drawApronShadows(1);

  // ── Line markings (dark purple, ~18cm) ──
  ctx.strokeStyle = css(HEX.linePurple);
  ctx.fillStyle = css(HEX.linePurple);
  ctx.lineWidth = 3.4;
  ctx.lineJoin = 'round';

  const circle = (cx: number, cz: number, r: number, a0: number, a1: number): void => {
    ctx.beginPath();
    ctx.ellipse(X(cx), Y(cz), r * sx, r * sz, 0, a0, a1);
    ctx.stroke();
  };
  const spot = (cx: number, cz: number, r: number): void => {
    ctx.beginPath();
    ctx.ellipse(X(cx), Y(cz), r * sx, r * sz, 0, 0, Math.PI * 2);
    ctx.fill();
  };

  // Boundary rect (+-35 / +-23), halfway line, centre circle + spot.
  ctx.strokeRect(X(-70), Y(-40), 140 * sx, 80 * sz);
  ctx.beginPath();
  ctx.moveTo(X(0), Y(-40));
  ctx.lineTo(X(0), Y(40));
  ctx.stroke();
  circle(0, 0, 9.15, 0, Math.PI * 2);
  spot(0, 0, 0.22);

  // Penalty boxes (14 deep x 26 wide) and six-yard boxes (5.5 x 14).
  ctx.strokeRect(X(48), Y(-20), 22 * sx, 40 * sz);
  ctx.strokeRect(X(-70), Y(-20), 22 * sx, 40 * sz);
  ctx.strokeRect(X(61), Y(-11), 9 * sx, 22 * sz);
  ctx.strokeRect(X(-70), Y(-11), 9 * sx, 22 * sz);

  // Penalty spots (11m from each goal line). The D-arcs that used to sit outside
  // the box are gone by request — the goal area reads cleaner without them.
  spot(52, 0, 0.22);
  spot(-52, 0, 0.22);

  // Corner arcs (r=1m), quarter inside each corner.
  circle(70, -40, 1, Math.PI / 2, Math.PI);
  circle(70, 40, 1, Math.PI, Math.PI * 1.5);
  circle(-70, 40, 1, Math.PI * 1.5, Math.PI * 2);
  circle(-70, -40, 1, 0, Math.PI / 2);

  const tex = toTexture(canvas, false);
  tex.anisotropy = 8;
  return tex;
}

// ── Ball ──────────────────────────────────────────────────────────────────────

/**
 * Classic football panel map — a truncated icosahedron (12 ink pentagons
 * around the icosahedron vertices + 20 snow-white hexagons around its faces),
 * every panel ringed by a bold ink seam.
 *
 * Each texel is shaded from its DIRECTION ON THE SPHERE rather than from flat
 * canvas coordinates, so the equirect map is exactly seamless across the u=0/1
 * wrap, has no pole pinch, and keeps a constant ink-line width everywhere on
 * the ball. White hexagons get a soft warm highlight blob on the upper front
 * (it sits at the top of the ball for the default chase view) and fall off to
 * cool blue toward the base, plus a cool cast shadow beside each ink pentagon
 * so the panels read as drawn, not printed.
 */

/** 6 great-circle edges of one hexagon: 3 pentagon seams + 3 hexagon seams. */
interface BallArcSet {
  n: Float64Array;        // unit plane normals (6 * xyz)
  p: Float64Array;        // arc start points (6 * xyz)
  q: Float64Array;        // arc end points (6 * xyz)
  m: Float64Array;        // arc midpoints (6 * xyz)
  cosHalf: Float64Array;  // cos(half arc angle) per edge
  pent: Uint8Array;       // 1 = pentagon seam (gets the cast shadow), 0 = hexagon seam
}

interface BallPattern {
  vx: Float64Array; vy: Float64Array; vz: Float64Array;   // 12 icosahedron vertices
  fx: Float64Array; fy: Float64Array; fz: Float64Array;   // 20 face centres
  vertFaces: number[][];                                  // 5 incident face indices per vertex
  arcs: BallArcSet[];                                     // 6 edges per hexagon
  h: number;                                              // face-plane offset (inradius)
  c: number;                                              // truncation-plane offset
}

let ballPattern: BallPattern | null = null;

const dot3 = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The football topology, built once. Unit-circumradius icosahedron: vertices
 *  pairwise ~63.43 deg apart, faces cut by planes p·a = c (pentagon) and
 *  p·n = h (hexagon). Every panel edge is a great-circle arc. */
function ballPatternData(): BallPattern {
  if (ballPattern) return ballPattern;
  const PHI = (1 + Math.sqrt(5)) / 2;
  const K = 1 / Math.hypot(1, PHI);
  const V: number[][] = [];
  for (const s1 of [1, -1]) {
    for (const s2 of [1, -1]) {
      V.push([0, s1 * K, s2 * PHI * K]);
      V.push([s1 * K, s2 * PHI * K, 0]);
      V.push([s1 * PHI * K, 0, s2 * K]);
    }
  }
  const EDGE = 1 / Math.sqrt(5); // cos of an icosahedron edge arc
  const faces: number[][] = [];
  for (let i = 0; i < 12; i++) {
    for (let j = i + 1; j < 12; j++) {
      for (let k = j + 1; k < 12; k++) {
        if (
          Math.abs(dot3(V[i], V[j]) - EDGE) < 1e-6 &&
          Math.abs(dot3(V[i], V[k]) - EDGE) < 1e-6 &&
          Math.abs(dot3(V[j], V[k]) - EDGE) < 1e-6
        ) faces.push([i, j, k]);
      }
    }
  }
  // Outward face centres = normalised sum of the three vertices.
  const F: number[][] = faces.map((f) => {
    const x = V[f[0]][0] + V[f[1]][0] + V[f[2]][0];
    const y = V[f[0]][1] + V[f[1]][1] + V[f[2]][1];
    const z = V[f[0]][2] + V[f[1]][2] + V[f[2]][2];
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  });
  // Truncation plane of a vertex: p·a = c; face plane: p·n = h.
  const c = (2 + EDGE) / 3;
  const h = dot3(V[faces[0][0]], F[0]);

  // Pentagons: the 5 edges around vertex a lie one per incident face f on the
  // plane through the origin with normal (h*a - c*n_f); inside is the + side
  // (so a direction d is in pentagon a iff h*(a·d) - c*(n_f·d) > 0 for all 5).
  const vertFaces: number[][] = Array.from({ length: 12 }, () => []);
  faces.forEach((f, fi) => { for (const vi of f) vertFaces[vi].push(fi); });

  // Truncation point 1/3 of the way from vertex a to edge-neighbour b, pushed
  // out to the unit sphere.
  const tp = (a: number, b: number): number[] => {
    const x = 2 * V[a][0] + V[b][0];
    const y = 2 * V[a][1] + V[b][1];
    const z = 2 * V[a][2] + V[b][2];
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };

  const arcs: BallArcSet[] = [];
  for (let fi = 0; fi < 20; fi++) {
    const [a, b, cc] = faces[fi];
    const n = F[fi];
    const nArr = new Float64Array(18), pArr = new Float64Array(18), qArr = new Float64Array(18);
    const mArr = new Float64Array(18), cosHalf = new Float64Array(6), pent = new Uint8Array(6);
    let slot = 0;
    const addArc = (P: number[], Q: number[], nx: number, ny: number, nz: number, isPent: boolean): void => {
      const m0 = P[0] + Q[0], m1 = P[1] + Q[1], m2 = P[2] + Q[2];
      const ml = Math.hypot(m0, m1, m2) || 1;
      const o = slot * 3;
      nArr[o] = nx; nArr[o + 1] = ny; nArr[o + 2] = nz;
      pArr[o] = P[0]; pArr[o + 1] = P[1]; pArr[o + 2] = P[2];
      qArr[o] = Q[0]; qArr[o + 1] = Q[1]; qArr[o + 2] = Q[2];
      mArr[o] = m0 / ml; mArr[o + 1] = m1 / ml; mArr[o + 2] = m2 / ml;
      cosHalf[slot] = (P[0] * m0 + P[1] * m1 + P[2] * m2) / ml;
      pent[slot] = isPent ? 1 : 0;
      slot++;
    };
    // Pentagon seams: cut the corner at vertex va off this face's triangle.
    const addPentEdge = (va: number, vb: number, vc: number): void => {
      const P = tp(va, vb), Q = tp(va, vc);
      let wx = h * V[va][0] - c * n[0], wy = h * V[va][1] - c * n[1], wz = h * V[va][2] - c * n[2];
      const l = Math.hypot(wx, wy, wz) || 1;
      addArc(P, Q, wx / l, wy / l, wz / l, true);
    };
    addPentEdge(a, b, cc); addPentEdge(b, a, cc); addPentEdge(cc, a, b);
    // Hexagon seams: the middle third of each original triangle edge.
    const addHexEdge = (va: number, vb: number): void => {
      const P = tp(va, vb), Q = tp(vb, va);
      const mx = V[va][1] * V[vb][2] - V[va][2] * V[vb][1];
      const my = V[va][2] * V[vb][0] - V[va][0] * V[vb][2];
      const mz = V[va][0] * V[vb][1] - V[va][1] * V[vb][0];
      const l = Math.hypot(mx, my, mz) || 1;
      addArc(P, Q, mx / l, my / l, mz / l, false);
    };
    addHexEdge(a, b); addHexEdge(b, cc); addHexEdge(cc, a);
    arcs.push({ n: nArr, p: pArr, q: qArr, m: mArr, cosHalf, pent });
  }

  ballPattern = {
    vx: Float64Array.from(V, (v) => v[0]),
    vy: Float64Array.from(V, (v) => v[1]),
    vz: Float64Array.from(V, (v) => v[2]),
    fx: Float64Array.from(F, (f) => f[0]),
    fy: Float64Array.from(F, (f) => f[1]),
    fz: Float64Array.from(F, (f) => f[2]),
    vertFaces,
    arcs,
    h,
    c,
  };
  return ballPattern;
}

export function makeBallTexture(): THREE.CanvasTexture {
  // 768x384: the visible hemisphere is ~384 texels across, which is 3-6x
  // oversampled at the ball's largest in-game size; the per-texel pattern pass
  // stays a ~70 ms one-off at boot instead of ~120 ms at 1024x512.
  const W = 768;
  const H = 384;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('makeBallTexture: 2d context unavailable');

  const { vx, vy, vz, fx, fy, fz, vertFaces, arcs, h, c } = ballPatternData();

  // ── sRGB bytes. Ink panels, snow-white hexagons, cool-blue shade. ──
  const SEAM = [29, 22, 38];       // palette ink #1d1626
  const PENT_EDGE = [21, 15, 29];
  const PENT_MID = [43, 33, 59];   // faint indigo sheen at the centre of each ink panel
  const SHADE = [128, 144, 202];   // cool-blue cast shadow beside ink pentagons
  const HL = [255, 252, 242];      // soft warm highlight blob
  const TOP = [253, 252, 255];     // snow-white lit side
  const MID = [247, 248, 255];
  const LOW = [188, 201, 235];     // cool-blue shaded base (soft: only the lower cap)

  // Highlight blob: upper FRONT of the map (lat +55 deg, lon 0 = u 0). At rest
  // that faces the default chase camera, so the blob sits at the top of the ball.
  const HL_LAT = (55 * Math.PI) / 180;
  const hlx = Math.cos(HL_LAT), hly = Math.sin(HL_LAT), hlz = 0;
  const HL_COS_OUT = Math.cos((43 * Math.PI) / 180);
  const HL_COS_IN = Math.cos((9 * Math.PI) / 180);

  // Seam / shading widths, in radians on the sphere (constant everywhere on the ball).
  const INK_HALF = 0.034;     // ~1.95 deg: half-width of every ink seam
  const AA = 0.0058;          // ~1 texel at the equator: anti-alias feather
  const SHADE_REACH = 0.09;   // outer edge of the cool cast shadow beside pentagons
  const SHADE_STR = 0.42;
  const PENT_DOT = 0.935;     // below cos(20.08 deg) a texel cannot be inside a pentagon
  const PENT_EDGE_DOT = 0.9392;
  const PENT_RANGE = 1 / (1 - PENT_EDGE_DOT);
  const EDGE_REACH = Math.sin(0.12); // skip arcs whose great circle is too far to matter

  // Precomputed trig: latitude per row, longitude per column.
  const sinLat = new Float64Array(H), cosLat = new Float64Array(H);
  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    sinLat[y] = Math.sin(lat);
    cosLat[y] = Math.cos(lat);
  }
  const cosLon = new Float64Array(W), sinLon = new Float64Array(W);
  for (let x = 0; x < W; x++) {
    const lon = ((x + 0.5) / W) * Math.PI * 2;
    cosLon[x] = Math.cos(lon);
    sinLon[x] = Math.sin(lon);
  }

  const img = ctx.createImageData(W, H);
  const data = img.data;
  let di = 0;
  for (let y = 0; y < H; y++) {
    const dy = sinLat[y], cl = cosLat[y];
    for (let x = 0; x < W; x++) {
      const dx = cl * cosLon[x], dz = cl * sinLon[x];

      // 1. Nearest icosahedron vertex. A texel inside a pentagon is always
      //    closest to that pentagon's vertex; every hexagon is one of the 5
      //    faces around the nearest vertex, so these 5 faces settle both cases.
      let bestV = 0, bestD = -2;
      for (let i = 0; i < 12; i++) {
        const s = vx[i] * dx + vy[i] * dy + vz[i] * dz;
        if (s > bestD) { bestD = s; bestV = i; }
      }
      const vf = vertFaces[bestV];
      let inPent = bestD > PENT_DOT;
      let bestF = vf[0], bestN = -2;
      for (let k = 0; k < 5; k++) {
        const f = vf[k];
        const s = fx[f] * dx + fy[f] * dy + fz[f] * dz;
        if (s > bestN) { bestN = s; bestF = f; }
        if (inPent && h * bestD - c * s <= 0) inPent = false;
      }

      let r: number, g: number, b: number;
      if (inPent) {
        // Solid ink panel with a faint indigo sheen toward its centre.
        let t = (bestD - PENT_EDGE_DOT) * PENT_RANGE;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        t *= t;
        r = PENT_EDGE[0] + (PENT_MID[0] - PENT_EDGE[0]) * t;
        g = PENT_EDGE[1] + (PENT_MID[1] - PENT_EDGE[1]) * t;
        b = PENT_EDGE[2] + (PENT_MID[2] - PENT_EDGE[2]) * t;
      } else {
        // 2. The nearest face centre (one of the 5 checked above) is the
        //    containing hexagon. Distance to its 6 edges (exact great-circle arcs).
        const ar = arcs[bestF];
        const an = ar.n, ap = ar.p, aq = ar.q, am = ar.m, ac = ar.cosHalf, apent = ar.pent;
        let minPent = 9, minHex = 9;
        for (let k = 0; k < 6; k++) {
          const o = k * 3;
          const nx = an[o], ny = an[o + 1], nz = an[o + 2];
          const t = dx * nx + dy * ny + dz * nz;
          const at = t < 0 ? -t : t;
          if (at > EDGE_REACH) continue;
          let dist = 0;
          let onArc = false;
          const inv2 = 1 - t * t;
          if (inv2 > 1e-8) {
            const inv = 1 / Math.sqrt(inv2);
            const ux = (dx - t * nx) * inv, uy = (dy - t * ny) * inv, uz = (dz - t * nz) * inv;
            if (ux * am[o] + uy * am[o + 1] + uz * am[o + 2] >= ac[k] - 1e-5) {
              dist = Math.asin(at);
              onArc = true;
            }
          }
          if (!onArc) {
            const dP = dx * ap[o] + dy * ap[o + 1] + dz * ap[o + 2];
            const dQ = dx * aq[o] + dy * aq[o + 1] + dz * aq[o + 2];
            const dd = dP > dQ ? dP : dQ;
            dist = Math.acos(dd > 1 ? 1 : dd);
          }
          if (apent[k]) { if (dist < minPent) minPent = dist; }
          else if (dist < minHex) minHex = dist;
        }

        // Snow-white panel: lit at the top, cool blue toward the base. The
        // cool cast only starts below the equator so a rolling ball still reads
        // snow-white from every side, with a soft blue cap when it turns over.
        if (dy >= 0) {
          r = MID[0] + (TOP[0] - MID[0]) * dy;
          g = MID[1] + (TOP[1] - MID[1]) * dy;
          b = MID[2] + (TOP[2] - MID[2]) * dy;
        } else {
          const u = (-dy - 0.12) / 0.88;
          if (u <= 0) {
            r = MID[0]; g = MID[1]; b = MID[2];
          } else {
            const t = u * u * (3 - 2 * u);
            r = MID[0] + (LOW[0] - MID[0]) * t;
            g = MID[1] + (LOW[1] - MID[1]) * t;
            b = MID[2] + (LOW[2] - MID[2]) * t;
          }
        }
        // Soft warm highlight blob.
        const hd = dx * hlx + dy * hly + dz * hlz;
        if (hd > HL_COS_OUT) {
          let s = hd >= HL_COS_IN ? 1 : (hd - HL_COS_OUT) / (HL_COS_IN - HL_COS_OUT);
          s = s * s * (3 - 2 * s) * 0.92;
          r += (HL[0] - r) * s; g += (HL[1] - g) * s; b += (HL[2] - b) * s;
        }
        // Cool cast shadow on the white side of each pentagon seam.
        if (minPent < SHADE_REACH) {
          let s = minPent <= INK_HALF ? 0 : (SHADE_REACH - minPent) / (SHADE_REACH - INK_HALF);
          s = s * s * (3 - 2 * s) * SHADE_STR;
          r += (SHADE[0] - r) * s; g += (SHADE[1] - g) * s; b += (SHADE[2] - b) * s;
        }
        // Bold ink seam down the middle of every panel boundary.
        const edgeD = minPent < minHex ? minPent : minHex;
        if (edgeD < INK_HALF + AA) {
          let ink = 1;
          if (edgeD > INK_HALF - AA) ink = (INK_HALF + AA - edgeD) / (2 * AA);
          r += (SEAM[0] - r) * ink; g += (SEAM[1] - g) * ink; b += (SEAM[2] - b) * ink;
        }
      }

      data[di++] = r;
      data[di++] = g;
      data[di++] = b;
      data[di++] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = toTexture(canvas, true);
  tex.anisotropy = 8;
  return tex;
}

// ── Net ───────────────────────────────────────────────────────────────────────

export function makeNetTexture(): THREE.CanvasTexture {
  const S = 512;
  const step = 32;
  const canvas = makeCanvas(S, S);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('makeNetTexture: 2d context unavailable');

  // Transparent background; white cords every 32px with a faint offset pass
  // for depth, plus a knot dot at every crossing. Drawn edge-to-edge so the
  // texture tiles seamlessly under RepeatWrapping.
  const drawGrid = (dx: number, dy: number, col: string, lw: number): void => {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (let p = 0; p <= S; p += step) {
      ctx.moveTo(p + dx, dy);
      ctx.lineTo(p + dx, S + dy);
      ctx.moveTo(dx, p + dy);
      ctx.lineTo(S + dx, p + dy);
    }
    ctx.stroke();
  };
  drawGrid(1.5, 1.5, 'rgba(190,185,220,0.35)', 3);
  drawGrid(0, 0, '#ffffff', 3);

  ctx.fillStyle = '#ffffff';
  for (let ix = 0; ix <= S; ix += step) {
    for (let iy = 0; iy <= S; iy += step) {
      ctx.beginPath();
      ctx.arc(ix, iy, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = toTexture(canvas, true);
  tex.anisotropy = 4;
  return tex;
}

// ── Blob shadow ───────────────────────────────────────────────────────────────

export function makeBlobTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = makeCanvas(S, S);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('makeBlobTexture: 2d context unavailable');

  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(36,26,46,0.85)');
  g.addColorStop(0.55, 'rgba(58,44,84,0.45)');
  g.addColorStop(1, 'rgba(58,44,84,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  return toTexture(canvas, false);
}

// ── Glow sprite ───────────────────────────────────────────────────────────────

export function makeGlowTexture(): THREE.CanvasTexture {
  const S = 256;
  const canvas = makeCanvas(S, S);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('makeGlowTexture: 2d context unavailable');

  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,243,207,0.55)');
  g.addColorStop(1, 'rgba(255,243,207,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  return toTexture(canvas, false);
}
