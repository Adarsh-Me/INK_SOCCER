/**
 * INK STRIKER — stadium bowl.
 *
 * Builds a cel-shaded football ground around the 140 x 80 m pitch:
 *   - four low-poly bleacher stands (far touchline, near touchline, both ends)
 *     with terraced rows, snow-capped edges, steel roof, posts, aisles, dugouts
 *   - ~2.6k instanced fans with per-instance colours and a shader-driven bob
 *   - advertising boards (canvas-texture atlas: INK STRIKER / SNOW LEAGUE /
 *     DUSK CUP / stripes / checkers) along both touchlines and behind both goals
 *   - four tall corner floodlight towers with glowing lamp panels + additive glow
 *   - ploughed snow-bank ridges, bunting strings, roof banners and a scoreboard
 *
 * Deliberately cheap: the whole stadium is 10 draw calls added to the world
 * (concrete + snow + dark steel + one unlit atlas mesh, each with ink outline;
 * plus two instanced crowd meshes and one additive glow mesh).
 *
 * Draw-call budget:
 *   concrete (main + outline)   2
 *   snow      (main + outline)  2
 *   dark      (main + outline)  2
 *   atlas unlit (boards, swags, swatches, lamps, scoreboard) 1
 *   crowd normal + cheer        2
 *   additive glow (tower halos + ground spill)               1
 *   total added                 10
 *
 * The module owns its colours (STAD palette) so the render palette can be tuned
 * independently; it only reads HEX.skyHorizon / PAL.violetShadow / SUN_DIR for
 * the crowd shader so the fans sit in the same light as the rest of the world.
 *
 * Main loop wiring: nothing extra — buildWorld() adds the returned group and
 * forwards world.update(dt, t, camPos) to stadium.update(), which advances the
 * crowd bob + glow pulse. buildWorld() also calls relocateTreesForStadium() on
 * the seeded tree list so existing trees ring the bowl instead of clipping it.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng } from '../core/rng';
import { HEX, PAL, SUN_DIR } from '../render/palette';
import { applyCel, type CelOptions } from '../render/celMaterial';

export interface StadiumRefs {
  group: THREE.Group;
  update(dt: number, t: number, camPos: THREE.Vector3): void;
}

/** Corner floodlight bases (also used by world.ts to keep trees out of them). */
export const STADIUM_FLOODLIGHTS: Array<[number, number]> = [
  [86, 54],
  [86, -54],
  [-86, 54],
  [-86, -54],
];

// ── Local colour constants ────────────────────────────────────────────────────
// Explicit cel ramps are absolute band colours (shadow → lit).
const RAMP_CONCRETE = [0x3c3760, 0x5a5684, 0x8485b0, 0xaeafd6];
const RAMP_SNOW = [0x9f95c8, 0xcbc4e9, 0xefecff, 0xffffff];
const RAMP_DARK = [0x15111d, 0x241d33, 0x3a3052, 0x50446c];

const FAN_SKIN = [0xf5c39c, 0xffdcb0, 0xd9a173, 0xc98a5e, 0x8a5a3c, 0x6e4530];
const FAN_HAT = [0x383148, 0xdddded, 0xdab366, 0xce4d58, 0x4375d8, 0x4595a0, 0xe48db7, 0x4e403f];

type Tint = 'blue' | 'red' | 'mixed';
const FAN_COLS: Record<Tint, number[]> = {
  blue: [0x4375d8, 0x4375d8, 0x4375d8, 0x4375d8, 0x4375d8, 0x3850af, 0x3850af, 0x5d8aed, 0x6b8ddc, 0xdddded, 0xdddded, 0xdab366, 0x4595a0, 0xe48db7],
  red: [0xce4d58, 0xce4d58, 0xce4d58, 0xce4d58, 0xce4d58, 0x9a3c50, 0x9a3c50, 0xe46566, 0xe47d71, 0xdddded, 0xdddded, 0xdab366, 0x4595a0, 0xe48db7],
  mixed: [0xdab366, 0xdab366, 0xe4c594, 0xdddded, 0xdddded, 0x4595a0, 0x8eb9ed, 0xe48db7, 0xe4895a, 0x4375d8, 0xce4d58, 0x383148],
};

// ── Atlas layout ──────────────────────────────────────────────────────────────
// One 2048² canvas feeds every flat graphic in the bowl: board artwork, the
// scoreboard, roof banners, solid colour swatches (wall bands, fascia, mast
// bands, pennants), the lamp-panel grid and the additive glow sprite.
const ATLAS_SIZE = 2048;

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SW = {
  blue: 0, blueDeep: 1, red: 2, redDeep: 3, gold: 4, cream: 5, ink: 6, teal: 7,
  violet: 8, lightViolet: 9, sky: 10, pink: 11, pine: 12, orange: 13, white: 14, slate: 15,
} as const;

const ATLAS = {
  boards: Array.from({ length: 8 }, (_, i): Rect => ({ x: (i % 2) * 1024, y: Math.floor(i / 2) * 256, w: 1024, h: 256 })),
  scoreboard: { x: 0, y: 1024, w: 1024, h: 256 } as Rect,
  bannerInk: { x: 0, y: 1280, w: 1024, h: 128 } as Rect,
  bannerSnow: { x: 1024, y: 1280, w: 1024, h: 128 } as Rect,
  lamp: { x: 0, y: 1408, w: 1024, h: 384 } as Rect,
  glow: { x: 1024, y: 1408, w: 384, h: 384 } as Rect,
  swatches: Array.from({ length: 16 }, (_, i): Rect => ({ x: 1408 + (i % 8) * 48, y: 1408 + Math.floor(i / 8) * 64, w: 48, h: 64 })),
};

const SWATCH_HEX = [
  0x2b6fe4, 0x1d3fae, 0xe23b3b, 0x9e2430, 0xf2c14e, 0xf6f2e4, 0x1d1626, 0x2e8f96,
  0x4a3f6b, 0x8a7fb5, 0x8ec9ff, 0xff8fb8, 0x2f6047, 0xff8a3d, 0xffffff, 0x5d6187,
];

interface UV {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

function uvOf(r: Rect, pad = 3): UV {
  return {
    u0: (r.x + pad) / ATLAS_SIZE,
    u1: (r.x + r.w - pad) / ATLAS_SIZE,
    v1: 1 - (r.y + pad) / ATLAS_SIZE,
    v0: 1 - (r.y + r.h - pad) / ATLAS_SIZE,
  };
}

function swatchUV(i: number): UV {
  return uvOf(ATLAS.swatches[i]!, 2);
}

// ── Atlas artwork ─────────────────────────────────────────────────────────────
const INK = '#1d1626';
const INK_SOFT = '#2f2540';
const CREAM = '#f6f2e4';
const GOLD = '#f2c14e';
const BLUE = '#2b6fe4';
const BLUE_D = '#1d3fae';
const RED = '#e23b3b';
const RED_D = '#9e2430';
const TEAL = '#1f7f86';
const VIOLET = '#4a3f6b';
const WHITE = '#f7f9ff';

function keyline(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, col: string, lw: number): void {
  ctx.strokeStyle = col;
  ctx.lineWidth = lw;
  ctx.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw);
}

function fillStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, col: string, points = 5, rot = -Math.PI / 2): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i * Math.PI) / points;
    const rr = i % 2 === 0 ? r : r * 0.44;
    const px = cx + Math.cos(a) * rr;
    const py = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = col;
  ctx.fill();
}

function sparkle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, col: string): void {
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(3, r * 0.22);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
}

/** Bold ink-outlined display text, auto-fitted to a max width. */
function fitText(
  ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, maxW: number, maxSize: number,
  fill: string, stroke: string | null = INK, strokeW = 0, skew = 0,
): void {
  const family = '"Arial Black", Impact, "Segoe UI", Arial, sans-serif';
  let size = maxSize;
  ctx.font = `900 ${size}px ${family}`;
  const w = ctx.measureText(text).width;
  if (w > maxW) {
    size = Math.max(10, Math.floor(size * (maxW / w)));
    ctx.font = `900 ${size}px ${family}`;
  }
  ctx.save();
  ctx.translate(cx, cy);
  if (skew !== 0) ctx.transform(1, 0, skew, 1, 0, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  if (stroke && strokeW > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeW;
    ctx.strokeText(text, 0, 0);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawBoardCell(ctx: CanvasRenderingContext2D, r: Rect, style: number): void {
  const { x, y, w, h } = r;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  switch (style) {
    case 0: { // blue — INK STRIKER
      ctx.fillStyle = BLUE_D; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = BLUE;
      ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + w * 0.34, y); ctx.lineTo(x + w * 0.56, y); ctx.lineTo(x + w * 0.22, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4d8bff';
      ctx.beginPath(); ctx.moveTo(x + w * 0.68, y + h); ctx.lineTo(x + w * 0.86, y); ctx.lineTo(x + w * 0.92, y); ctx.lineTo(x + w * 0.74, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 16); ctx.fillRect(x, y + h - 16, w, 16);
      fillStar(ctx, x + 56, y + h / 2, 25, GOLD);
      fillStar(ctx, x + w - 56, y + h / 2, 25, GOLD);
      fitText(ctx, 'INK STRIKER', x + w / 2, y + h / 2 + 4, w - 200, 150, CREAM, INK, 18, -0.06);
      break;
    }
    case 1: { // red — SNOW LEAGUE
      ctx.fillStyle = RED; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = RED_D;
      ctx.beginPath(); ctx.moveTo(x + w * 0.62, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w * 0.78, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ff6a5c';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w * 0.16, y); ctx.lineTo(x + w * 0.06, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 14); ctx.fillRect(x, y + h - 14, w, 14);
      // white chevrons at the ends
      ctx.strokeStyle = CREAM; ctx.lineWidth = 12; ctx.lineJoin = 'miter';
      for (const off of [42, 74]) {
        ctx.beginPath();
        ctx.moveTo(x + off, y + h / 2 - 34);
        ctx.lineTo(x + off + 30, y + h / 2);
        ctx.lineTo(x + off, y + h / 2 + 34);
        ctx.stroke();
      }
      fitText(ctx, 'SNOW LEAGUE', x + w / 2, y + h / 2 + 4, w - 280, 144, CREAM, INK, 18, -0.06);
      break;
    }
    case 2: { // cream — INK STRIKER, blue/red end slants
      ctx.fillStyle = WHITE; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = BLUE;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 128, y); ctx.lineTo(x + 78, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED;
      ctx.beginPath(); ctx.moveTo(x + w - 128, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - 78, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 12); ctx.fillRect(x, y + h - 12, w, 12);
      fillStar(ctx, x + 60, y + h / 2, 24, CREAM);
      fillStar(ctx, x + w - 60, y + h / 2, 24, CREAM);
      fitText(ctx, 'INK STRIKER', x + w / 2, y + h / 2 + 4, w - 300, 150, INK, null, 0, -0.06);
      break;
    }
    case 3: { // gold — DUSK CUP
      ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#ffd98a';
      for (let i = -2; i < 14; i++) {
        ctx.beginPath();
        ctx.moveTo(x + i * 84, y + h);
        ctx.lineTo(x + i * 84 + 42, y + h);
        ctx.lineTo(x + i * 84 + 82, y + h - 58);
        ctx.lineTo(x + i * 84 + 40, y + h - 58);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = VIOLET; ctx.fillRect(x, y, w, 26); ctx.fillRect(x, y + h - 26, w, 26);
      fillStar(ctx, x + 66, y + h / 2 - 14, 26, INK);
      fillStar(ctx, x + w - 66, y + h / 2 - 14, 26, INK);
      fitText(ctx, 'DUSK CUP', x + w / 2, y + h / 2 - 10, w - 260, 148, INK, null, 0, -0.05);
      break;
    }
    case 4: { // teal — SNOW LEAGUE
      ctx.fillStyle = TEAL; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#2fa3aa';
      for (let i = 0; i < 18; i++) {
        const sx = x + ((i * 137 + 40) % w);
        const sy = y + 26 + ((i * 53) % (h - 52));
        ctx.beginPath(); ctx.arc(sx, sy, 9 + (i % 3) * 4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 16); ctx.fillRect(x, y + h - 16, w, 16);
      fillStar(ctx, x + 62, y + h / 2, 28, CREAM);
      fillStar(ctx, x + w - 62, y + h / 2, 28, CREAM);
      fitText(ctx, 'SNOW LEAGUE', x + w / 2, y + h / 2 + 4, w - 240, 146, CREAM, INK, 18, -0.06);
      break;
    }
    case 5: { // blue/white stripes + ink centre panel — INK STRIKER
      ctx.fillStyle = WHITE; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = BLUE;
      for (let i = 0; i < 16; i++) ctx.fillRect(x + i * 64, y, 32, h);
      ctx.fillStyle = INK;
      ctx.beginPath();
      const px = x + 118, pw = w - 236, py = y + 32, ph = h - 64, rad = 18;
      ctx.moveTo(px + rad, py);
      ctx.lineTo(px + pw - rad, py); ctx.quadraticCurveTo(px + pw, py, px + pw, py + rad);
      ctx.lineTo(px + pw, py + ph - rad); ctx.quadraticCurveTo(px + pw, py + ph, px + pw - rad, py + ph);
      ctx.lineTo(px + rad, py + ph); ctx.quadraticCurveTo(px, py + ph, px, py + ph - rad);
      ctx.lineTo(px, py + rad); ctx.quadraticCurveTo(px, py, px + rad, py);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = GOLD; ctx.lineWidth = 8; ctx.stroke();
      fillStar(ctx, px + 52, y + h / 2, 24, GOLD);
      fillStar(ctx, px + pw - 52, y + h / 2, 24, GOLD);
      fitText(ctx, 'INK STRIKER', x + w / 2, y + h / 2 + 4, pw - 170, 122, GOLD, null, 0, -0.04);
      break;
    }
    case 6: { // red/white checker ends + cream centre — SNOW LEAGUE
      ctx.fillStyle = WHITE; ctx.fillRect(x, y, w, h);
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          if ((i + j) % 2 === 0) {
            ctx.fillStyle = RED;
            ctx.fillRect(x + i * 64, y + j * 64, 64, 64);
            ctx.fillRect(x + w - (i + 1) * 64, y + j * 64, 64, 64);
          }
        }
      }
      ctx.fillStyle = RED;
      ctx.fillRect(x + 128, y + 20, w - 256, h - 40);
      ctx.fillStyle = GOLD; ctx.fillRect(x + 128, y + 20, w - 256, 12); ctx.fillRect(x + 128, y + h - 32, w - 256, 12);
      fitText(ctx, 'SNOW LEAGUE', x + w / 2, y + h / 2 + 4, w - 340, 140, CREAM, INK, 18, -0.06);
      break;
    }
    default: { // 7 — deep violet/ink with gold INK STRIKER + sparkles
      ctx.fillStyle = INK; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#2f2540';
      ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + w * 0.28, y); ctx.lineTo(x + w * 0.46, y); ctx.lineTo(x + w * 0.18, y + h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = BLUE_D;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w * 0.10, y); ctx.lineTo(x, y + h * 0.55); ctx.closePath(); ctx.fill();
      ctx.fillStyle = RED_D;
      ctx.beginPath(); ctx.moveTo(x + w, y + h); ctx.lineTo(x + w - w * 0.10, y + h); ctx.lineTo(x + w, y + h * 0.45); ctx.closePath(); ctx.fill();
      ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 12); ctx.fillRect(x, y + h - 12, w, 12);
      sparkle(ctx, x + 66, y + 62, 16, GOLD);
      sparkle(ctx, x + w - 66, y + 62, 16, GOLD);
      sparkle(ctx, x + 88, y + h - 56, 12, CREAM);
      sparkle(ctx, x + w - 88, y + h - 56, 12, CREAM);
      fitText(ctx, 'INK STRIKER', x + w / 2, y + h / 2 + 4, w - 250, 148, GOLD, INK, 16, -0.06);
      break;
    }
  }
  keyline(ctx, x + 6, y + 6, w - 12, h - 12, INK, 12);
  ctx.restore();
}

function drawScoreboardCell(ctx: CanvasRenderingContext2D, r: Rect): void {
  const { x, y, w, h } = r;
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = INK; ctx.fillRect(x, y, w, h);
  // side team blocks
  ctx.fillStyle = BLUE_D; ctx.fillRect(x, y, 168, h);
  ctx.fillStyle = BLUE; ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + 118, y); ctx.lineTo(x + 168, y); ctx.lineTo(x + 168, y + h); ctx.closePath(); ctx.fill();
  ctx.fillStyle = RED_D; ctx.fillRect(x + w - 168, y, 168, h);
  ctx.fillStyle = RED; ctx.beginPath(); ctx.moveTo(x + w, y + h); ctx.lineTo(x + w - 118, y); ctx.lineTo(x + w - 168, y); ctx.lineTo(x + w - 168, y + h); ctx.closePath(); ctx.fill();
  fillStar(ctx, x + 84, y + 92, 40, CREAM);
  fillStar(ctx, x + w - 84, y + 92, 40, CREAM);
  fitText(ctx, 'BLUE', x + 84, y + 196, 130, 46, CREAM, INK, 8);
  fitText(ctx, 'RED', x + w - 84, y + 196, 130, 46, CREAM, INK, 8);
  // centre
  ctx.fillStyle = GOLD; ctx.fillRect(x + 168, y + 18, w - 336, 7); ctx.fillRect(x + 168, y + h - 25, w - 336, 7);
  fitText(ctx, 'INK STRIKER', x + w / 2, y + 94, w - 420, 112, CREAM, INK, 10, -0.05);
  fitText(ctx, 'SNOW LEAGUE  \u2022  DUSK CUP', x + w / 2, y + 196, w - 420, 44, GOLD, null, 0);
  keyline(ctx, x + 6, y + 6, w - 12, h - 12, GOLD, 12);
  ctx.restore();
}

function drawBannerCell(ctx: CanvasRenderingContext2D, r: Rect, kind: 'ink' | 'snow'): void {
  const { x, y, w, h } = r;
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (kind === 'ink') {
    ctx.fillStyle = INK; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = BLUE_D; ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x + 60, y); ctx.lineTo(x + 150, y); ctx.lineTo(x + 90, y + h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = RED_D; ctx.beginPath(); ctx.moveTo(x + w, y + h); ctx.lineTo(x + w - 60, y); ctx.lineTo(x + w - 150, y); ctx.lineTo(x + w - 90, y + h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 8); ctx.fillRect(x, y + h - 8, w, 8);
    fillStar(ctx, x + 196, y + h / 2, 24, GOLD);
    fillStar(ctx, x + w - 196, y + h / 2, 24, GOLD);
    fitText(ctx, 'INK STRIKER', x + w / 2, y + h / 2 + 4, w - 470, 88, CREAM, INK, 10, -0.04);
  } else {
    ctx.fillStyle = CREAM; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = RED; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 110, y); ctx.lineTo(x + 60, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = BLUE; ctx.beginPath(); ctx.moveTo(x + w, y); ctx.lineTo(x + w - 110, y); ctx.lineTo(x + w - 60, y + h); ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = GOLD; ctx.fillRect(x, y, w, 8); ctx.fillRect(x, y + h - 8, w, 8);
    fillStar(ctx, x + 190, y + h / 2, 22, RED);
    fillStar(ctx, x + w - 190, y + h / 2, 22, BLUE);
    fitText(ctx, 'SNOW LEAGUE', x + w / 2, y + h / 2 + 4, w - 470, 84, INK, null, 0, -0.04);
  }
  ctx.restore();
}

function drawLampCell(ctx: CanvasRenderingContext2D, r: Rect): void {
  const { x, y, w, h } = r;
  ctx.fillStyle = '#14101c'; ctx.fillRect(x, y, w, h);
  const cols = 3, rows = 2, pad = 22, gap = 20;
  const lw = (w - pad * 2 - gap * (cols - 1)) / cols;
  const lh = (h - pad * 2 - gap * (rows - 1)) / rows;
  for (let cx = 0; cx < cols; cx++) {
    for (let cy = 0; cy < rows; cy++) {
      const lx = x + pad + cx * (lw + gap);
      const ly = y + pad + cy * (lh + gap);
      ctx.save();
      ctx.beginPath();
      const rad = 26;
      ctx.moveTo(lx + rad, ly);
      ctx.lineTo(lx + lw - rad, ly); ctx.quadraticCurveTo(lx + lw, ly, lx + lw, ly + rad);
      ctx.lineTo(lx + lw, ly + lh - rad); ctx.quadraticCurveTo(lx + lw, ly + lh, lx + lw - rad, ly + lh);
      ctx.lineTo(lx + rad, ly + lh); ctx.quadraticCurveTo(lx, ly + lh, lx, ly + lh - rad);
      ctx.lineTo(lx, ly + rad); ctx.quadraticCurveTo(lx, ly, lx + rad, ly);
      ctx.closePath(); ctx.clip();
      const g = ctx.createRadialGradient(lx + lw * 0.5, ly + lh * 0.45, 6, lx + lw * 0.5, ly + lh * 0.5, lw * 0.62);
      g.addColorStop(0, '#fffef6');
      g.addColorStop(0.45, '#fff3cf');
      g.addColorStop(0.82, '#ffd98a');
      g.addColorStop(1, '#e0a94f');
      ctx.fillStyle = g;
      ctx.fillRect(lx, ly, lw, lh);
      // hot core
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.ellipse(lx + lw * 0.5, ly + lh * 0.46, lw * 0.26, lh * 0.22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = INK; ctx.lineWidth = 10;
      ctx.strokeRect(lx + 5, ly + 5, lw - 10, lh - 10);
    }
  }
}

function drawGlowCell(ctx: CanvasRenderingContext2D, r: Rect): void {
  const { x, y, w, h } = r;
  ctx.fillStyle = '#000000'; ctx.fillRect(x, y, w, h);
  const cx = x + w / 2, cy = y + h / 2;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.5);
  g.addColorStop(0, 'rgb(255,246,214)');
  g.addColorStop(0.18, 'rgb(255,230,170)');
  g.addColorStop(0.42, 'rgb(190,150,90)');
  g.addColorStop(0.72, 'rgb(70,52,32)');
  g.addColorStop(1, 'rgb(0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
}

function makeAtlasTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = ATLAS_SIZE;
  c.height = ATLAS_SIZE;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('stadium: 2d context unavailable');
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  for (let i = 0; i < 8; i++) drawBoardCell(ctx, ATLAS.boards[i]!, i);
  drawScoreboardCell(ctx, ATLAS.scoreboard);
  drawBannerCell(ctx, ATLAS.bannerInk, 'ink');
  drawBannerCell(ctx, ATLAS.bannerSnow, 'snow');
  drawLampCell(ctx, ATLAS.lamp);
  drawGlowCell(ctx, ATLAS.glow);
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = '#' + SWATCH_HEX[i]!.toString(16).padStart(6, '0');
    ctx.fillRect(ATLAS.swatches[i]!.x, ATLAS.swatches[i]!.y, ATLAS.swatches[i]!.w, ATLAS.swatches[i]!.h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// ── Geometry helpers ──────────────────────────────────────────────────────────
interface GeoPools {
  concrete: THREE.BufferGeometry[];
  snow: THREE.BufferGeometry[];
  dark: THREE.BufferGeometry[];
  atlas: THREE.BufferGeometry[];
}

function pools(): GeoPools {
  return { concrete: [], snow: [], dark: [], atlas: [] };
}

function toNonIndexed(g: THREE.BufferGeometry): THREE.BufferGeometry {
  return g.index ? g.toNonIndexed() : g;
}

function placeGeo(g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): THREE.BufferGeometry {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Remap every UV to the centre of a flat swatch cell → unlit flat colour. */
function flattenUV(g: THREE.BufferGeometry, uv: UV): THREE.BufferGeometry {
  const a = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (a) {
    const u = (uv.u0 + uv.u1) * 0.5;
    const v = (uv.v0 + uv.v1) * 0.5;
    for (let i = 0; i < a.count; i++) a.setXY(i, u, v);
    a.needsUpdate = true;
  }
  return g;
}

function pushBox(pool: THREE.BufferGeometry[], w: number, h: number, d: number, x: number, y: number, z: number, swatch?: UV, ry = 0, rx = 0, rz = 0): void {
  const g = new THREE.BoxGeometry(w, h, d);
  if (swatch) flattenUV(g, swatch);
  placeGeo(g, x, y, z, ry, rx, rz);
  pool.push(g);
}

function pushCyl(pool: THREE.BufferGeometry[], rTop: number, rBot: number, h: number, seg: number, x: number, y: number, z: number, swatch?: UV, open = false): void {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  if (swatch) flattenUV(g, swatch);
  placeGeo(g, x, y, z);
  pool.push(g);
}

/** Bar/rope/brace from a to b, box cross-section w × d (local Y along the span). */
function strut(pool: THREE.BufferGeometry[], a: number[], b: number[], w: number, d: number, swatch?: UV): void {
  const dir = new THREE.Vector3(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
  const len = Math.max(0.001, dir.length());
  const g = new THREE.BoxGeometry(w, len, d);
  if (swatch) flattenUV(g, swatch);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const mid = new THREE.Vector3((a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2, (a[2]! + b[2]!) / 2);
  g.applyMatrix4(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)));
  pool.push(g);
}

function hash01(x: number, y: number, z: number, seed: number): number {
  const ix = Math.round(x * 100);
  const iy = Math.round(y * 100);
  const iz = Math.round(z * 100);
  const s = Math.sin(ix * 0.0129898 + iy * 0.078233 + iz * 0.037719 + seed * 1.731) * 43758.5453;
  return s - Math.floor(s);
}

/** Faceted snow mound: jittered icosahedron, flat per-face normals, centred on origin. */
function moundGeo(rx: number, ry: number, rz: number, seed: number, detail: 0 | 1): THREE.BufferGeometry {
  const g = toNonIndexed(new THREE.IcosahedronGeometry(1, detail));
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const f = 0.82 + hash01(x, y, z, seed) * 0.36;
    pos.setXYZ(i, x * rx * f, y * ry * f, z * rz * f);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

function addQuad(pool: THREE.BufferGeometry[], p0: number[], p1: number[], p2: number[], p3: number[], uv: UV): void {
  const positions = new Float32Array([
    p0[0]!, p0[1]!, p0[2]!, p1[0]!, p1[1]!, p1[2]!, p2[0]!, p2[1]!, p2[2]!,
    p0[0]!, p0[1]!, p0[2]!, p2[0]!, p2[1]!, p2[2]!, p3[0]!, p3[1]!, p3[2]!,
  ]);
  const uvs = new Float32Array([
    uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1,
    uv.u0, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  pool.push(geo);
}

function addTri(pool: THREE.BufferGeometry[], a: number[], b: number[], c: number[], uv: UV): void {
  const positions = new Float32Array([a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!]);
  const u = (uv.u0 + uv.u1) * 0.5;
  const v = (uv.v0 + uv.v1) * 0.5;
  const uvs = new Float32Array([u, v, u, v, u, v]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  pool.push(geo);
}

/** Atlas-mapped quad in the XY plane at z. face=+1 looks toward +Z, face=-1 toward -Z. */
function atlasQuadXY(pool: THREE.BufferGeometry[], x0: number, x1: number, y0: number, y1: number, z: number, uv: UV, face: 1 | -1): void {
  if (face === 1) addQuad(pool, [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], uv);
  else addQuad(pool, [x1, y0, z], [x0, y0, z], [x0, y1, z], [x1, y1, z], uv);
}

/** Atlas-mapped quad in the ZY plane at x. face=+1 looks toward +X, face=-1 toward -X. */
function atlasQuadZY(pool: THREE.BufferGeometry[], z0: number, z1: number, x: number, y0: number, y1: number, uv: UV, face: 1 | -1): void {
  if (face === 1) addQuad(pool, [x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], uv);
  else addQuad(pool, [x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], uv);
}

function mergePool(geoms: THREE.BufferGeometry[], label: string): THREE.BufferGeometry | null {
  if (geoms.length === 0) return null;
  const merged = mergeGeometries(geoms.map(toNonIndexed), false);
  if (!merged) throw new Error(`stadium: mergeGeometries failed for ${label}`);
  return merged;
}

// ── Crowd ─────────────────────────────────────────────────────────────────────
interface FanSpec {
  x: number;
  y: number;
  z: number;
  ry: number;
  s: number;
  body: number;
  head: number;
}

const CROWD_VERT = /* glsl */ `
attribute vec3 aHead;
attribute float aPart;
uniform float uTime;
varying vec3 vBody;
varying vec3 vHead;
varying float vPart;
varying vec3 vNormalW;
varying vec3 vWorldPos;

void main() {
  vec3 transformed = position;
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float ph = ip.x * 0.61 + ip.z * 0.47;
  float amp = 0.55 + 0.45 * fract(sin(ph * 12.9898 + ip.y * 3.7) * 43758.5453);
  transformed.y += sin(uTime * 2.1 + ph) * 0.05 * amp + sin(uTime * 3.6 + ph * 1.7) * 0.014;
  transformed.x += sin(uTime * 1.35 + ph * 2.3) * 0.016;
  vec4 worldPos = instanceMatrix * vec4(transformed, 1.0);
  worldPos = modelMatrix * worldPos;
  vWorldPos = worldPos.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
  #ifdef USE_INSTANCING_COLOR
    vBody = instanceColor;
  #else
    vBody = vec3(0.8, 0.25, 0.25);
  #endif
  vHead = aHead;
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const CROWD_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uVioletShadow;
uniform vec3 uFogColor;
varying vec3 vBody;
varying vec3 vHead;
varying float vPart;
varying vec3 vNormalW;
varying vec3 vWorldPos;

void main() {
  vec3 N = normalize(vNormalW);
  vec3 base = mix(vBody, vHead, vPart);
  float ndl = dot(N, uSunDir) * 0.5 + 0.5;
  float aa = max(fwidth(ndl), 0.002);
  vec3 shade = base * 0.45 + uVioletShadow * 0.20;
  vec3 lit = base * 1.08 + vec3(0.015, 0.01, 0.0);
  vec3 col = mix(shade, lit, smoothstep(0.34 - aa, 0.34 + aa, ndl));
  // Neck / underside falloff on the head: cheap ink-style jaw shadow.
  col *= mix(1.0, 0.82, vPart * smoothstep(0.2, -0.6, N.y));
  vec3 toFrag = vWorldPos - cameraPosition;
  float dist = length(toFrag);
  float ft = clamp((dist - 35.0) / 225.0, 0.0, 1.0);
  float amt = 0.0;
  amt = mix(amt, 0.22, step(0.30, ft));
  amt = mix(amt, 0.50, step(0.60, ft));
  amt = mix(amt, 0.82, step(0.88, ft));
  col = mix(col, uFogColor, amt);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function makeCrowdMaterial(uTime: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime,
      uSunDir: { value: SUN_DIR.clone() },
      uVioletShadow: { value: PAL.violetShadow.clone() },
      uFogColor: { value: new THREE.Color(HEX.skyHorizon) },
    },
    vertexShader: CROWD_VERT,
    fragmentShader: CROWD_FRAG,
    side: THREE.FrontSide,
    transparent: false,
    depthWrite: true,
  });
}

function makeFanGeometry(cheer: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, part: number) => {
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n);
    arr.fill(part);
    g.setAttribute('aPart', new THREE.BufferAttribute(arr, 1));
    parts.push(toNonIndexed(g));
  };
  const torso = new THREE.BoxGeometry(0.46, 0.54, 0.27);
  torso.translate(0, 0.37, 0);
  add(torso, 0);
  const head = new THREE.IcosahedronGeometry(0.165, 0);
  head.translate(0, 0.86, 0.01);
  add(head, 1);
  if (cheer) {
    for (const sx of [-1, 1]) {
      const arm = new THREE.BoxGeometry(0.105, 0.46, 0.115);
      arm.translate(0, 0.23, 0);
      arm.rotateZ(sx * 0.42);
      arm.rotateX(-0.12);
      arm.translate(sx * 0.29, 0.60, 0.02);
      add(arm, 0);
    }
  }
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error('stadium: fan geometry merge failed');
  return merged;
}

function addFan(list: FanSpec[], rng: Rng, x: number, y: number, z: number, ry: number, tint: Tint): void {
  const body = rng.pick(FAN_COLS[tint]);
  const useSkin = rng.next() < 0.56;
  const head = useSkin ? rng.pick(FAN_SKIN) : rng.pick(FAN_HAT);
  const s = rng.range(0.9, 1.08);
  list.push({ x, y, z, ry: ry + rng.range(-0.28, 0.28), s, body, head });
}

function buildFanMesh(list: FanSpec[], cheer: boolean, mat: THREE.ShaderMaterial): THREE.InstancedMesh | null {
  if (list.length === 0) return null;
  const geo = makeFanGeometry(cheer);
  const heads = new Float32Array(list.length * 3);
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  mesh.frustumCulled = false;
  mesh.name = cheer ? 'crowd-cheer' : 'crowd';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  const hc = new THREE.Color();
  for (let i = 0; i < list.length; i++) {
    const f = list[i]!;
    e.set(0, f.ry, 0);
    q.setFromEuler(e);
    p.set(f.x, f.y, f.z);
    sc.set(f.s, f.s, f.s);
    m.compose(p, q, sc);
    mesh.setMatrixAt(i, m);
    col.setHex(f.body);
    mesh.setColorAt(i, col);
    hc.setHex(f.head);
    heads[i * 3] = hc.r;
    heads[i * 3 + 1] = hc.g;
    heads[i * 3 + 2] = hc.b;
  }
  geo.setAttribute('aHead', new THREE.InstancedBufferAttribute(heads, 3));
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

// ── Stands ────────────────────────────────────────────────────────────────────
interface SectionSpec {
  x0: number;
  x1: number;
  tint: Tint;
  swatch: number;
}

interface StandSpec {
  key: string;
  px: number;
  pz: number;
  ry: number;
  length: number;
  rows: number;
  rise: number;
  rowDepth: number;
  baseY: number;
  roof: boolean;
  roofGap?: number;
  roofOverhang?: number;
  roofBack?: number;
  sections: SectionSpec[];
  banner?: Rect;
  bannerSection?: number;
  bunting?: boolean;
  scoreboard?: boolean;
}

const STANDS: StandSpec[] = [
  {
    key: 'far', px: 0, pz: -48.2, ry: 0, length: 116, rows: 8, rise: 0.74, rowDepth: 1.06, baseY: 0.52,
    roof: true, roofGap: 2.15, roofOverhang: 1.35, roofBack: 0.45,
    sections: [
      { x0: -58, x1: -36, tint: 'blue', swatch: SW.blue },
      { x0: -34.5, x1: -12, tint: 'blue', swatch: SW.blue },
      { x0: -10.5, x1: 10.5, tint: 'mixed', swatch: SW.gold },
      { x0: 12, x1: 34.5, tint: 'red', swatch: SW.red },
      { x0: 36, x1: 58, tint: 'red', swatch: SW.red },
    ],
    banner: ATLAS.bannerInk, bannerSection: 2, bunting: true,
  },
  {
    key: 'near', px: 0, pz: 47.4, ry: Math.PI, length: 100, rows: 3, rise: 0.72, rowDepth: 1.0, baseY: 0.5,
    roof: false,
    sections: [
      { x0: -50, x1: -34, tint: 'blue', swatch: SW.blue },
      { x0: -32.5, x1: -11, tint: 'blue', swatch: SW.blue },
      { x0: -9.5, x1: 9.5, tint: 'mixed', swatch: SW.gold },
      { x0: 11, x1: 32.5, tint: 'red', swatch: SW.red },
      { x0: 34, x1: 50, tint: 'red', swatch: SW.red },
    ],
  },
  {
    key: 'red-end', px: 87, pz: 0, ry: -Math.PI / 2, length: 44, rows: 8, rise: 0.74, rowDepth: 1.04, baseY: 0.52,
    roof: true, roofGap: 2.15, roofOverhang: 1.35, roofBack: 0.45,
    sections: [
      { x0: -22, x1: -9, tint: 'red', swatch: SW.red },
      { x0: -7.5, x1: 7.5, tint: 'red', swatch: SW.red },
      { x0: 9, x1: 22, tint: 'red', swatch: SW.red },
    ],
    banner: ATLAS.bannerInk, bannerSection: 1, bunting: true, scoreboard: true,
  },
  {
    key: 'blue-end', px: -87, pz: 0, ry: Math.PI / 2, length: 44, rows: 8, rise: 0.74, rowDepth: 1.04, baseY: 0.52,
    roof: true, roofGap: 2.15, roofOverhang: 1.35, roofBack: 0.45,
    sections: [
      { x0: -22, x1: -9, tint: 'blue', swatch: SW.blue },
      { x0: -7.5, x1: 7.5, tint: 'blue', swatch: SW.blue },
      { x0: 9, x1: 22, tint: 'blue', swatch: SW.blue },
    ],
    banner: ATLAS.bannerSnow, bannerSection: 1, bunting: true,
  },
];

const PENNANT_SWATCHES = [SW.blue, SW.cream, SW.red, SW.gold, SW.teal, SW.sky, SW.pink, SW.gold, SW.blueDeep, SW.redDeep, SW.cream, SW.blue];

function standPostXs(spec: StandSpec): number[] {
  const xs: number[] = [];
  for (const s of spec.sections) {
    const w = s.x1 - s.x0;
    xs.push(s.x0, s.x0 + w * 0.5, s.x1);
  }
  xs.sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of xs) {
    if (out.length === 0 || x - out[out.length - 1]! > 0.8) out.push(x);
  }
  return out;
}

function buildStand(spec: StandSpec, world: GeoPools, fans: FanSpec[], cheerFans: FanSpec[], rng: Rng): void {
  const L = pools();
  const { length, rows, rise, rowDepth, baseY } = spec;
  const ZW = 0.36;
  const topLast = baseY + rows * rise;
  const wallH = baseY + rise;
  const zBack = -ZW - rows * rowDepth;
  const roofY = topLast + (spec.roofGap ?? 2.15);
  const roofOver = spec.roof ? (spec.roofOverhang ?? 1.35) : 0;
  const roofBack = spec.roof ? (spec.roofBack ?? 0.45) : 0;

  // --- concrete: front wall, tiered rows, back wall
  pushBox(L.concrete, length, wallH, ZW, 0, wallH / 2, -ZW / 2);
  for (const sec of spec.sections) {
    const w = sec.x1 - sec.x0;
    const cx = (sec.x0 + sec.x1) / 2;
    for (let i = 0; i < rows; i++) {
      const top = baseY + (i + 1) * rise;
      const fz = -ZW - i * rowDepth;
      pushBox(L.concrete, w, top, rowDepth, cx, top / 2, fz - rowDepth / 2);
      // snow on the front lip of every tread
      pushBox(L.snow, w - 0.14, 0.13, 0.34, cx, top + 0.065, fz - 0.20);
      // spectators: fill the tread behind the snow lip
      const span = w - 0.62;
      const n = Math.max(1, Math.floor(span / 0.66));
      for (let k = 0; k < n; k++) {
        if (rng.next() < 0.055) continue;
        const lx = sec.x0 + 0.31 + ((k + 0.5) / n) * span + rng.range(-0.08, 0.08);
        const lz = fz - 0.66 + rng.range(-0.07, 0.07);
        const cs = Math.cos(spec.ry);
        const sn = Math.sin(spec.ry);
        const wx = spec.px + lx * cs + lz * sn;
        const wz = spec.pz - lx * sn + lz * cs;
        const cheer = rng.next() < 0.11;
        addFan(cheer ? cheerFans : fans, rng, wx, top, wz, spec.ry, sec.tint);
      }
    }
  }
  // --- aisle stairs (dark steel) between sections
  for (let s = 0; s < spec.sections.length - 1; s++) {
    const a0 = spec.sections[s]!.x1;
    const a1 = spec.sections[s + 1]!.x0;
    const aw = a1 - a0;
    if (aw < 0.2) continue;
    const ax = (a0 + a1) / 2;
    for (let i = 0; i < rows; i++) {
      const top = baseY + (i + 1) * rise;
      const fz = -ZW - i * rowDepth;
      pushBox(L.dark, aw, top, rowDepth, ax, top / 2, fz - rowDepth / 2);
    }
  }
  // --- back wall
  const backH = spec.roof ? roofY : topLast + 0.55;
  pushBox(L.concrete, length + 0.3, backH, 0.34, 0, backH / 2, zBack - 0.17);

  // --- front wall team band + ink trims
  for (const sec of spec.sections) {
    atlasQuadXY(L.atlas, sec.x0, sec.x1, 0.56, 1.0, 0.012, swatchUV(sec.swatch), 1);
  }
  pushBox(L.dark, length, 0.08, 0.05, 0, 1.04, 0.02);
  pushBox(L.dark, length, 0.08, 0.05, 0, 0.52, 0.02);
  pushBox(L.dark, length, 0.07, 0.05, 0, 0.2, 0.02);

  const postXs = standPostXs(spec);

  if (spec.roof) {
    const zRoofFront = roofOver;
    const zRoofBack = zBack - roofBack;
    const zRoofC = (zRoofFront + zRoofBack) / 2;
    const roofD = zRoofFront - zRoofBack;

    // roof slab (steel) + snow load
    pushBox(L.dark, length + 0.26, 0.34, roofD, 0, roofY + 0.17, zRoofC);
    pushBox(L.snow, length + 0.2, 0.24, roofD + 0.08, 0, roofY + 0.46, zRoofC);
    // organic snow-drift clumps along the roof's front lip
    const clumpN = Math.max(4, Math.round(length / 4.4));
    for (let i = 0; i < clumpN; i++) {
      const lx = -length / 2 + 1.2 + (length - 2.4) * (i / Math.max(1, clumpN - 1));
      const g = moundGeo(1.0 + 0.4 * hash01(i, 1, 3, 7), 0.2 + 0.07 * hash01(i, 2, 5, 9), 0.48 + 0.16 * hash01(i, 3, 7, 11), i * 3.1 + 2, 0);
      g.translate(lx, roofY + 0.55, zRoofFront - 0.14);
      L.snow.push(g);
    }
    // roof edge beam + under-roof ribs
    pushBox(L.dark, length + 0.36, 0.26, 0.28, 0, roofY - 0.14, zRoofFront + 0.02);
    for (const rx of postXs) {
      pushBox(L.dark, 0.22, 0.28, roofD - 0.3, rx, roofY - 0.14, zRoofC);
    }
    // back posts
    for (const px of postXs) {
      pushBox(L.dark, 0.3, roofY, 0.3, px, roofY / 2, zBack - 0.62);
    }
    // end frames: post + roof side beam + diagonal strut
    for (const sx of [-1, 1]) {
      const ex = sx * (length / 2 - 0.24);
      pushBox(L.dark, 0.38, roofY, 0.38, ex, roofY / 2, zBack - 0.5);
      pushBox(L.dark, 0.3, 0.34, roofD, ex, roofY - 0.15, zRoofC);
      strut(L.dark, [ex, topLast - 0.15, zBack - 0.5], [ex, roofY - 0.2, zRoofFront + 0.25], 0.24, 0.24);
    }
    // fascia backing box + colour bands
    pushBox(L.dark, length + 0.36, 1.16, 0.18, 0, roofY - 0.06, zRoofFront + 0.10);
    const fasZ = zRoofFront + 0.19;
    for (const sec of spec.sections) {
      atlasQuadXY(L.atlas, sec.x0 + 0.05, sec.x1 - 0.05, roofY - 0.46, roofY + 0.42, fasZ, swatchUV(sec.swatch), 1);
    }
    if (spec.banner) {
      const bh = 0.94;
      const bw = bh * 8;
      const bcx = spec.bannerSection !== undefined
        ? (spec.sections[spec.bannerSection]!.x0 + spec.sections[spec.bannerSection]!.x1) / 2
        : 0;
      atlasQuadXY(L.atlas, bcx - bw / 2, bcx + bw / 2, roofY - 0.02 - bh / 2, roofY - 0.02 + bh / 2, fasZ + 0.012, uvOf(spec.banner, 5), 1);
    }
    // bunting swags in front of the roof, one per non-banner section
    if (spec.bunting) {
      const yTop = roofY - 0.35;
      const zBunt = zRoofFront + 0.42;
      let pIdx = 0;
      for (let s = 0; s < spec.sections.length; s++) {
        if (s === spec.bannerSection) continue;
        const sec = spec.sections[s]!;
        const xa = sec.x0 + 0.35;
        const xb = sec.x1 - 0.35;
        const spanLen = xb - xa;
        if (spanLen < 3) continue;
        const sag = 0.5 + spanLen * 0.012;
        const segs = 12;
        let prev: [number, number, number] = [xa, yTop, zBunt];
        for (let k = 1; k <= segs; k++) {
          const t = k / segs;
          const pt: [number, number, number] = [xa + spanLen * t, yTop - 4 * t * (1 - t) * sag, zBunt];
          strut(L.dark, prev, pt, 0.045, 0.045);
          prev = pt;
        }
        const step = 0.74;
        const count = Math.floor((spanLen - 0.7) / step);
        for (let k = 0; k < count; k++) {
          const t = (0.45 + k * step) / spanLen;
          const x = xa + spanLen * t;
          const y = yTop - 4 * t * (1 - t) * sag;
          const sw = swatchUV(PENNANT_SWATCHES[pIdx++ % PENNANT_SWATCHES.length]!);
          addTri(L.atlas, [x - 0.17, y, zBunt + 0.012], [x + 0.17, y, zBunt + 0.012], [x, y - 0.46, zBunt + 0.03], sw);
        }
      }
    }
    // scoreboard above the red end stand
    if (spec.scoreboard) {
      const zFace = -8.95;
      const sbW = 15.2;
      const sbH = 3.8;
      const yC = 12.4;
      atlasQuadXY(L.atlas, -sbW / 2, sbW / 2, yC - sbH / 2, yC + sbH / 2, zFace, uvOf(ATLAS.scoreboard, 5), 1);
      pushBox(L.dark, sbW + 1.0, sbH + 0.7, 0.52, 0, yC, zFace - 0.27);
      pushBox(L.snow, sbW + 1.1, 0.2, 0.66, 0, yC + sbH / 2 + 0.45, zFace - 0.28);
      for (const px of [-4.9, 4.9]) {
        pushBox(L.dark, 0.4, 1.5, 0.4, px, 9.6, -9.08);
        strut(L.dark, [px, 9.2, -8.5], [px, 11.3, -9.15], 0.2, 0.2);
      }
      pushBox(L.dark, 10.4, 0.26, 0.28, 0, 10.05, -9.08);
    }
  } else {
    // roofless terrace: snow cap + handrail along the back wall
    pushBox(L.snow, length + 0.34, 0.16, 0.46, 0, backH + 0.08, zBack - 0.17);
    pushBox(L.dark, length + 0.2, 0.1, 0.12, 0, backH + 0.26, zBack - 0.38);
    for (const px of postXs) {
      pushBox(L.dark, 0.12, 0.36, 0.12, px, backH + 0.12, zBack - 0.38);
    }
    // small snow clumps on the back cap
    const clumpN = Math.max(3, Math.round(length / 7));
    for (let i = 0; i < clumpN; i++) {
      const lx = -length / 2 + 2 + (length - 4) * (i / Math.max(1, clumpN - 1));
      const g = moundGeo(1.1 + 0.4 * hash01(i, 5, 2, 13), 0.18, 0.36, i * 2.3 + 5, 0);
      g.translate(lx, backH + 0.16, zBack - 0.17);
      L.snow.push(g);
    }
  }

  // transform local geometry into world space and append
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3(spec.px, 0, spec.pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spec.ry, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  for (const key of ['concrete', 'snow', 'dark', 'atlas'] as const) {
    for (const g of L[key]) {
      g.applyMatrix4(mat);
      world[key].push(g);
    }
  }
}

// ── Dugouts ───────────────────────────────────────────────────────────────────
function buildDugouts(world: GeoPools, fans: FanSpec[], cheerFans: FanSpec[], rng: Rng): void {
  for (const sgn of [-1, 1]) {
    const cx = sgn * 36;
    const accent = sgn < 0 ? SW.blue : SW.red;
    const tint: Tint = sgn < 0 ? 'blue' : 'red';
    // back panel + dark frame
    pushBox(world.dark, 6.9, 2.25, 0.14, cx, 1.12, -45.62);
    pushBox(world.atlas, 6.35, 1.85, 0.07, cx, 1.2, -45.52, swatchUV(accent));
    pushBox(world.atlas, 6.35, 0.16, 0.09, cx, 2.18, -45.5, swatchUV(SW.gold));
    // side frames
    for (const sx of [-1, 1]) {
      pushBox(world.dark, 0.2, 2.3, 2.0, cx + sx * 3.34, 1.15, -44.6);
      pushBox(world.dark, 0.3, 2.42, 0.3, cx + sx * 3.34, 1.21, -43.66);
    }
    // roof + snow
    pushBox(world.dark, 7.2, 0.15, 2.5, cx, 2.38, -44.6);
    pushBox(world.snow, 7.24, 0.17, 2.42, cx, 2.53, -44.62);
    // roof front band (gold) with team colour blocks
    atlasQuadXY(world.atlas, cx - 3.45, cx + 3.45, 2.2, 2.4, -43.32, swatchUV(accent), 1);
    atlasQuadXY(world.atlas, cx - 0.5, cx + 0.5, 2.2, 2.4, -43.31, swatchUV(SW.gold), 1);
    // bench + back rest
    pushBox(world.dark, 5.9, 0.12, 0.52, cx, 0.6, -44.34);
    pushBox(world.dark, 5.9, 0.5, 0.1, cx, 0.86, -44.66);
    // a few seated substitutes
    for (const ox of [-1.9, 0, 1.9]) {
      addFan(fans, rng, cx + ox + rng.range(-0.15, 0.15), 0.64, -45.02, 0, tint);
    }
    // snow drift tucked at the dugout corners
    for (const sx of [-1, 1]) {
      const g = moundGeo(1.0, 0.28, 0.7, 40 + sgn * 3 + sx, 0);
      g.translate(cx + sx * 3.55, 0.2, -43.5);
      world.snow.push(g);
    }
  }
}

// ── Floodlight towers ─────────────────────────────────────────────────────────
function aimQuat(pos: THREE.Vector3, target: THREE.Vector3): THREE.Quaternion {
  const m = new THREE.Matrix4().lookAt(target, pos, new THREE.Vector3(0, 1, 0));
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function buildFloodlights(world: GeoPools, glow: THREE.BufferGeometry[]): void {
  const uvLamp = uvOf(ATLAS.lamp, 5);
  const uvGlow = uvOf(ATLAS.glow, 2);
  for (const [tx, tz] of STADIUM_FLOODLIGHTS) {
    const accent = tx < 0 ? SW.blue : SW.red;
    // concrete plinth
    pushCyl(world.concrete, 1.3, 1.72, 1.35, 8, tx, 0.675, tz);
    // tapered mast 1.25 → 21.85
    pushCyl(world.dark, 0.34, 0.68, 20.6, 8, tx, 11.55, tz);
    // base braces
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const ca = Math.cos(a), sa = Math.sin(a);
      strut(world.dark, [tx + ca * 1.45, 0.95, tz + sa * 1.45], [tx + ca * 0.48, 4.4, tz + sa * 0.48], 0.17, 0.17);
    }
    // team colour band + gold collars
    pushCyl(world.atlas, 0.71, 0.74, 0.95, 8, tx, 3.7, tz, swatchUV(accent));
    pushCyl(world.atlas, 0.56, 0.585, 0.36, 8, tx, 10.6, tz, swatchUV(SW.gold));
    pushCyl(world.atlas, 0.44, 0.465, 0.3, 8, tx, 17.9, tz, swatchUV(SW.gold));

    // head, aimed at the pitch centre
    const headPos = new THREE.Vector3(tx, 22.6, tz);
    const quat = aimQuat(headPos, new THREE.Vector3(0, 2.4, 0));
    const hm = new THREE.Matrix4().compose(headPos, quat, new THREE.Vector3(1, 1, 1));
    const local: GeoPools = pools();
    // frame + hood
    pushBox(local.dark, 7.0, 3.2, 0.55, 0, 0, -0.1);
    pushBox(local.dark, 7.15, 0.3, 0.95, 0, 1.62, 0.2);
    for (const sx of [-1, 1]) pushBox(local.dark, 0.4, 3.2, 0.8, sx * 3.55, 0, 0.12);
    // snow on the hood
    pushBox(local.snow, 6.9, 0.2, 0.74, 0, 1.86, 0.14);
    // glowing lamp array
    atlasQuadXY(local.atlas, -3.35, 3.35, -1.275, 1.275, 0.2, uvLamp, 1);
    // additive halo (built head-local, then moved into the world with the head)
    addQuad(glow, [-7.8, -4.1, 0.46], [7.8, -4.1, 0.46], [7.8, 4.1, 0.46], [-7.8, 4.1, 0.46], uvGlow);
    glow[glow.length - 1]!.applyMatrix4(hm);
    for (const key of ['concrete', 'snow', 'dark', 'atlas'] as const) {
      for (const g of local[key]) {
        g.applyMatrix4(hm);
        world[key].push(g);
      }
    }
    // warm light spill on the snow around the base
    addQuad(glow, [tx - 12, 0.07, tz + 12], [tx + 12, 0.07, tz + 12], [tx + 12, 0.07, tz - 12], [tx - 12, 0.07, tz - 12], uvGlow);
  }
}

// ── Advertising boards ────────────────────────────────────────────────────────
function buildAdBoards(world: GeoPools): void {
  const BW = 4.2;
  const BH = 1.08;
  const GAP = 0.24;
  const Y0 = 0.07;
  const Y1 = Y0 + BH;
  const YC = (Y0 + Y1) / 2;
  const blueSeq = [0, 3, 6, 1, 4, 7, 0, 3, 2, 6, 4, 1, 7, 3, 0];
  const redSeq = [1, 6, 7, 3, 4, 6, 1, 7, 3, 0, 6, 4, 1, 7, 3];

  // touchline rows: 30 boards each, blue-ish half at -X, red-ish half at +X.
  // Each board is double-sided: when the chase camera slips outside the hoarding
  // line at the touchline it sees the printed back of the board, not a dark slab.
  for (const face of [1, -1] as const) {
    const z = face === 1 ? -41.3 : 41.3;
    for (let i = 0; i < 30; i++) {
      const cx = -66.48 + i * (BW + GAP) + BW / 2;
      const style = i < 15 ? blueSeq[i % blueSeq.length]! : redSeq[(i - 15) % redSeq.length]!;
      const uv = uvOf(ATLAS.boards[style]!, 6);
      pushBox(world.dark, BW + 0.1, BH + 0.1, 0.14, cx, YC - 0.015, z);
      atlasQuadXY(world.atlas, cx - BW / 2, cx + BW / 2, Y0, Y1, z + face * 0.076, uv, face);
      atlasQuadXY(world.atlas, cx - BW / 2, cx + BW / 2, Y0, Y1, z - face * 0.076, uv, -face as 1 | -1);
    }
  }
  // behind-goal rows: 6 boards each end (double-sided too)
  const goalSeqs: Array<{ sx: number; face: 1 | -1; seq: number[] }> = [
    { sx: 1, face: -1, seq: [1, 7, 6, 3, 1, 6] },
    { sx: -1, face: 1, seq: [0, 2, 5, 3, 0, 2] },
  ];
  for (const g of goalSeqs) {
    const x = g.sx * 75.6;
    for (let i = 0; i < 6; i++) {
      const cz = -13.2 + i * (BW + GAP) + BW / 2;
      const uv = uvOf(ATLAS.boards[g.seq[i]!]!, 6);
      pushBox(world.dark, 0.14, BH + 0.1, BW + 0.1, x, YC - 0.015, cz);
      atlasQuadZY(world.atlas, cz - BW / 2, cz + BW / 2, x + g.face * 0.076, Y0, Y1, uv, g.face);
      atlasQuadZY(world.atlas, cz - BW / 2, cz + BW / 2, x - g.face * 0.076, Y0, Y1, uv, -g.face as 1 | -1);
    }
  }
}

// ── Snow banks ────────────────────────────────────────────────────────────────
function buildSnowBanks(world: GeoPools, rng: Rng): void {
  let seed = 1;
  const add = (x: number, z: number, rx: number, ry: number, rz: number, detail: 0 | 1): void => {
    const g = moundGeo(rx, ry, rz, seed++, detail);
    g.translate(x, ry * 0.36, z);
    world.snow.push(g);
  };
  // far touchline ridge, hugging the foot of the main stand (dugout bays left open)
  for (let x = -67; x <= 67.01; x += 4.5) {
    if (Math.abs(x - 36) < 4.9 || Math.abs(x + 36) < 4.9) continue;
    add(x + rng.range(-0.5, 0.5), -47.3 + rng.range(-0.45, 0.45), rng.range(2.0, 2.9), rng.range(0.42, 0.68), rng.range(1.25, 1.8), 1);
  }
  // near touchline ridge in front of the open terrace
  for (let x = -67; x <= 67.01; x += 4.5) {
    add(x + rng.range(-0.5, 0.5), 46.55 + rng.range(-0.35, 0.35), rng.range(2.0, 2.9), rng.range(0.38, 0.62), rng.range(1.2, 1.7), 1);
  }
  // behind both goals (between ad boards and end stands)
  for (const sx of [-1, 1]) {
    for (let z = -20; z <= 20.01; z += 4.6) {
      add(sx * (80.7 + rng.range(-0.4, 0.4)), z + rng.range(-0.5, 0.5), rng.range(1.3, 1.9), rng.range(0.42, 0.68), rng.range(2.0, 2.8), 1);
    }
  }
  // snow heaped around each floodlight plinth
  for (const [tx, tz] of STADIUM_FLOODLIGHTS) {
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + rng.range(-0.3, 0.3);
      const r = rng.range(3.0, 4.8);
      add(tx + Math.cos(a) * r, tz + Math.sin(a) * r, rng.range(1.2, 2.0), rng.range(0.35, 0.56), rng.range(1.0, 1.6), 1);
    }
  }
  // corner drifts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        add(sx * (74.2 + k * 1.7 + rng.range(-0.5, 0.5)), sz * (45.2 + k * 0.7 + rng.range(-0.5, 0.5)), rng.range(1.5, 2.2), rng.range(0.35, 0.55), rng.range(1.1, 1.7), 1);
      }
    }
  }
  // small drifts at the feet of the ad boards and flag poles
  for (const side of [-1, 1]) {
    for (let x = -63; x <= 63.01; x += 7.0) {
      add(x + rng.range(-1.2, 1.2), side * (42.05 + rng.range(-0.15, 0.15)), rng.range(0.9, 1.5), rng.range(0.2, 0.34), rng.range(0.5, 0.8), 0);
    }
  }
  for (const sx of [-1, 1]) {
    for (let z = -12; z <= 12.01; z += 6.0) {
      add(sx * (76.9 + rng.range(-0.2, 0.2)), z + rng.range(-0.8, 0.8), rng.range(0.9, 1.4), rng.range(0.2, 0.32), rng.range(0.5, 0.8), 0);
    }
  }
}

// ── Tree clearance ────────────────────────────────────────────────────────────
/** Footprints (+margin) of the bowl; trees seeded inside are moved out to flanking groves. */
const TREE_CLEAR_ZONES = [
  { x0: -60.5, x1: 60.5, z0: -58.8, z1: -45.8 }, // far stand (incl. roof overhang)
  { x0: -52.5, x1: 52.5, z0: 45.6, z1: 55.6 },   // near terrace + snow ridge
  { x0: 84, x1: 99.6, z0: -24.5, z1: 24.5 },     // red end stand + scoreboard
  { x0: -99.6, x1: -84, z0: -24.5, z1: 24.5 },   // blue end stand
];

/**
 * Keep every seeded tree, but move the handful that fall inside the new bowl
 * out to groves flanking / behind the stands. Deterministic, in place.
 */
export function relocateTreesForStadium<T extends { x: number; z: number }>(trees: T[]): void {
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i]!;
    const x = t.x;
    const z = t.z;
    const j = (i * 7) % 5;
    const k = (i * 5) % 4;
    const inZone = (zn: { x0: number; x1: number; z0: number; z1: number }): boolean =>
      x > zn.x0 && x < zn.x1 && z > zn.z0 && z < zn.z1;
    if (inZone(TREE_CLEAR_ZONES[0]!)) {
      // main stand → groves in the two far corners
      if (x < 0) { t.x = -63.6 - j * 2.2; t.z = -48.6 - k * 1.8; }
      else { t.x = 62.6 + j * 2.2; t.z = -49.2 - k * 1.8; }
    } else if (inZone(TREE_CLEAR_ZONES[1]!)) {
      // near terrace → tree line behind the open stand (tops still read above it)
      t.x = x + (j - 2) * 1.1;
      t.z = 56.9 + k * 1.7;
    } else if (inZone(TREE_CLEAR_ZONES[2]!)) {
      // red end → groves flanking the end stand
      const sgn = z < 0 ? -1 : 1;
      t.x = 88.6 + j * 2.4;
      t.z = sgn * (26.6 + k * 1.7);
    } else if (inZone(TREE_CLEAR_ZONES[3]!)) {
      // blue end → groves flanking the end stand
      const sgn = z < 0 ? -1 : 1;
      t.x = -88.6 - j * 2.4;
      t.z = sgn * (26.6 + k * 1.7);
    }
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────
export function buildStadium(): StadiumRefs {
  const rng = new Rng(90210);
  const group = new THREE.Group();
  group.name = 'stadium';

  const world = pools();
  const glowGeoms: THREE.BufferGeometry[] = [];
  const fans: FanSpec[] = [];
  const cheerFans: FanSpec[] = [];

  for (const spec of STANDS) buildStand(spec, world, fans, cheerFans, rng);
  buildDugouts(world, fans, cheerFans, rng);
  buildFloodlights(world, glowGeoms);
  buildAdBoards(world);
  buildSnowBanks(world, rng);

  const atlasTex = makeAtlasTexture();

  // 1. concrete terraces + plinths
  {
    const geo = mergePool(world.concrete, 'concrete');
    if (geo) {
      const mesh = new THREE.Mesh(geo);
      mesh.name = 'stadium-concrete';
      applyCel(mesh, {
        color: 0xaeafd6, ramp: RAMP_CONCRETE, outlinePx: 1.8, specStrength: 0.06, fog: true,
      } satisfies CelOptions);
      group.add(mesh);
    }
  }
  // 2. snow load (roof caps, tread lips, banks, drifts)
  {
    const geo = mergePool(world.snow, 'snow');
    if (geo) {
      const mesh = new THREE.Mesh(geo);
      mesh.name = 'stadium-snow';
      applyCel(mesh, {
        color: 0xf4f1ff, ramp: RAMP_SNOW, outlinePx: 1.5, specStrength: 0.04, fog: true,
      } satisfies CelOptions);
      group.add(mesh);
    }
  }
  // 3. dark steel: roofs, posts, ribs, trusses, aisle stairs, board bodies, masts, bunting ropes
  {
    const geo = mergePool(world.dark, 'dark');
    if (geo) {
      const mesh = new THREE.Mesh(geo);
      mesh.name = 'stadium-steel';
      applyCel(mesh, {
        color: 0x3a3052, ramp: RAMP_DARK, outlinePx: 1.8, specStrength: 0.16, fog: true,
      } satisfies CelOptions);
      group.add(mesh);
    }
  }
  // 4. unlit atlas: boards, scoreboard, banners, wall/fascia bands, mast bands, lamps, pennants
  {
    const geo = mergePool(world.atlas, 'atlas');
    if (geo) {
      const mesh = new THREE.Mesh(geo);
      mesh.name = 'stadium-atlas';
      applyCel(mesh, {
        color: 0xffffff, map: atlasTex, unlit: true, fog: true, side: THREE.DoubleSide,
      } satisfies CelOptions);
      group.add(mesh);
    }
  }
  // 5. additive glow (tower halos + ground spill)
  let glowMat: THREE.MeshBasicMaterial | null = null;
  {
    const geo = mergePool(glowGeoms, 'glow');
    if (geo) {
      glowMat = new THREE.MeshBasicMaterial({
        map: atlasTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(geo, glowMat);
      mesh.name = 'stadium-glow';
      mesh.renderOrder = 9;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }
  // 6. crowd (instanced, per-instance colour, vertex-shader bob)
  const crowdUniforms = { uTime: { value: 0 } };
  {
    const mat = makeCrowdMaterial(crowdUniforms.uTime);
    const normal = buildFanMesh(fans, false, mat);
    if (normal) group.add(normal);
    const cheer = buildFanMesh(cheerFans, true, mat);
    if (cheer) group.add(cheer);
  }

  return {
    group,
    update(_dt: number, t: number, _camPos: THREE.Vector3): void {
      crowdUniforms.uTime.value = t;
      if (glowMat) glowMat.opacity = 0.88 + 0.07 * Math.sin(t * 1.7);
    },
  };
}
