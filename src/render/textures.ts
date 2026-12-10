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

  // Penalty spots (11m from each goal line) and arcs (r=9.15, outside box).
  spot(52, 0, 0.22);
  spot(-52, 0, 0.22);
  const arcCut = Math.acos(4 / 9.15); // box edge is 4m from the spot
  circle(52, 0, 9.15, arcCut, Math.PI * 2 - arcCut);
  circle(-52, 0, 9.15, -arcCut, arcCut);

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

export function makeBallTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('makeBallTexture: 2d context unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Fewer, LARGER pure-black pentagons (r=68, was 54) so the ball reads at
  // game distance; white ground stays white. Thin ink seam arcs bow outside
  // each edge with a short radial tick at each vertex (panel stitch lines).
  const INK = '#14101e';
  const pentagon = (cx: number, cy: number, r: number, stretchX: number, rot: number): void => {
    const verts: Array<[number, number]> = [];
    for (let i = 0; i < 5; i++) {
      const a = rot + (i * Math.PI * 2) / 5 - Math.PI / 2;
      verts.push([cx + Math.cos(a) * r * stretchX, cy + Math.sin(a) * r]);
    }
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const v = verts[i];
      if (i === 0) ctx.moveTo(v[0], v[1]);
      else ctx.lineTo(v[0], v[1]);
    }
    ctx.closePath();
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.85;
    for (let i = 0; i < 5; i++) {
      const v1 = verts[i];
      const v2 = verts[(i + 1) % 5];
      const mx = cx + ((v1[0] + v2[0]) / 2 - cx) * 1.20;
      const my = cy + ((v1[1] + v2[1]) / 2 - cy) * 1.20;
      ctx.beginPath();
      ctx.moveTo(v1[0], v1[1]);
      ctx.quadraticCurveTo(mx, my, v2[0], v2[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(v1[0], v1[1]);
      ctx.lineTo(cx + (v1[0] - cx) * 1.30, cy + (v1[1] - cy) * 1.30);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  // 12 pentagon blobs in three latitude rows (4 + 4 + 4). Longitudes are
  // wrapped by drawing each pentagon at cx-W, cx, cx+W so the equirect
  // seam tiles cleanly. stretchX widens high-latitude pentagons so they
  // stay roughly round on the sphere.
  const rows: Array<{ lat: number; lons: number[]; rot: number }> = [
    { lat: 55, lons: [45, 135, 225, 315], rot: 0.3 },
    { lat: 8, lons: [0, 90, 180, 270], rot: 1.1 },
    { lat: -55, lons: [45, 135, 225, 315], rot: 0.9 },
  ];
  for (const row of rows) {
    const cy = ((90 - row.lat) / 180) * H;
    const stretch = Math.min(1 / Math.max(Math.cos((row.lat * Math.PI) / 180), 0.3), 1.4);
    for (const lon of row.lons) {
      const cx = (lon / 360) * W;
      for (const off of [-W, 0, W]) pentagon(cx + off, cy, 68, stretch, row.rot);
    }
  }

  const tex = toTexture(canvas, true);
  tex.anisotropy = 4;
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
