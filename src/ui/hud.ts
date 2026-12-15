/**
 * INK STRIKER — canvas 2D match HUD.
 *
 * Direction: the in-game sibling of the DOM menu (src/ui/menu/menu.css) —
 * charcoal plates with an ice-blue rim and a gold trim, hard ink drop edges,
 * a pixel display face (InkPixel) for scores, clock and titles and the crisp
 * body face (InkDisplay) for small labels. The slanted "ink plate" silhouette
 * of the original HUD is kept as the game's match-day identity.
 *
 * Draw order per frame: score bug, brand badge, bottom instruments (speed,
 * stamina, charge, ability chips), radar, projected nameplates, then the
 * countdown / goal / finished / paused screens and the goal-flash vignette.
 *
 * Invariants the harness relies on:
 *  - `debugAbilityRects()` returns the exact CSS-pixel parallelograms the
 *    ability chips are painted into (the draw pass consumes the same layout
 *    helper, so the two can never drift).
 *  - `render(st, stats, markers?, dt?, t?)` keeps its overload: the third
 *    argument may be a numeric dt (legacy call sites).
 *
 * Performance: hot-path drawing avoids per-frame array/object churn; the only
 * gradients created per frame are the live charge bar and the goal vignette.
 */
import { CONFIG } from '../core/config';
import { clamp, clamp01, damp, formatClock } from '../core/mathx';
import { HUMAN } from '../core/session';
import type { HudState, MatchPhase } from '../core/types';

export interface HudStats {
  shots: number;
  passes: number;
  tacklesWon: number;
  saves: number;
}

export interface HudMarker {
  x: number;
  y: number;
  label: string;
  you?: boolean;
  ball?: boolean;
  tone: 'blue' | 'red' | 'gold';
}

/** Everything the on-screen ability chips can fire. */
export type AbilityAction =
  | 'shoot' | 'pass' | 'lob' | 'flick' | 'jump' | 'tackle' | 'dodge' | 'sprint'
  | 'punch' | 'throw' | 'diveL' | 'diveR';

interface AbilityRect {
  action: AbilityAction;
  x: number;
  y: number;
  w: number;
  h: number;
  skew: number;
}

interface AbilitySpec {
  label: string;
  key: string;
  action: AbilityAction;
}

const KEEPER_ABILITIES: readonly AbilitySpec[] = [
  { label: 'PUNCH', key: 'LMB', action: 'punch' },
  { label: 'THROW', key: 'RMB', action: 'throw' },
  { label: 'JUMP', key: 'SPACE', action: 'jump' },
  { label: 'DIVE L', key: 'A·LMB', action: 'diveL' },
  { label: 'DIVE R', key: 'D·RMB', action: 'diveR' },
];

const STRIKER_ABILITIES: readonly AbilitySpec[] = [
  { label: 'SHOOT', key: 'LMB', action: 'shoot' },
  { label: 'PASS', key: 'RMB', action: 'pass' },
  { label: 'LOB', key: 'F', action: 'lob' },
  { label: 'FLICK', key: 'Q', action: 'flick' },
  { label: 'JUMP', key: 'V', action: 'jump' },
  { label: 'TACKLE', key: 'E', action: 'tackle' },
  { label: 'DODGE', key: 'SPACE', action: 'dodge' },
  { label: 'SPRINT', key: 'SHIFT', action: 'sprint' },
];

interface HintDef {
  lines: readonly string[];
}

const STRIKER_HINTS: HintDef = {
  lines: [
    'W/S Run · A/D Turn · SHIFT Sprint',
    'SPACE Dodge · LMB Kick (hold)',
    'RMB Pass · Q Flick · F Lob',
    'E Tackle · R Request · Mouse: look/zoom',
  ],
};

const KEEPER_HINTS: HintDef = {
  lines: [
    'W/S Run · A/D Turn · SHIFT Sprint',
    'SPACE Jump · A/D Face · Mouse Dive',
    'LMB Punch · RMB Throw',
    'C Cam · ESC Pause · Mouse: look/aim',
  ],
};

/**
 * The DOM menu declares two bundled faces (menu.css): `InkPixel` (Pixelify
 * Sans, used for wordmarks / CTAs / tabs) and `InkDisplay` (Archivo, body
 * copy). Canvas text uses the same stacks and falls back to the system face
 * until the webfonts have decoded (or if they are unavailable at all).
 */
const FONT_BODY = '"InkDisplay", ui-rounded, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
const FONT_DISPLAY = '"InkPixel", "InkDisplay", ui-rounded, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Arial, sans-serif';

// ── palette (mirrors the menu tokens, warmed with the ink-sports accents) ───
const INK = '#07090d';
const PAPER = '#f2f6fb';
const MUTED = '#93a1b3';
const GOLD = '#ffc21e';
const GOLD_HI = '#ffe98f';
const GOLD_DEEP = '#c98a00';
const ICE = '#cfe9ff';
const ICE_DIM = '#8ecbff';
const BLUE = '#3f8cff';
const BLUE_HI = '#8ecbff';
const BLUE_DEEP = '#1c56c4';
const RED = '#ff5a52';
const RED_HI = '#ff9a8a';
const RED_DEEP = '#bd322e';
const GREEN = '#35e06a';
const GREEN_HI = '#8bffab';
const GREEN_DEEP = '#0f7a2c';
const PINK_EKG = '#ff5da2';

const PANEL = '#141c26';
const PANEL_DEEP = '#0d141c';
const PANEL_SOFT = 'rgba(15,22,31,0.93)';
const RIM = '#cfe9ff';
const RIM_SOFT = 'rgba(160,205,255,0.55)';
const RIM_DIM = 'rgba(160,205,255,0.34)';

const MAP_W = 196;
const MAP_H = 136;

/** Staggered bracket arms for the ball-carrier marker (dx, dy pairs). */
const CORNERS: readonly number[] = [-1, -1, 1, -1, -1, 1, 1, 1];

/** Heartbeat waveform used by the goal celebration strip (period u in 0..1). */
const EKG_PTS: readonly (readonly [number, number])[] = [
  [0, 0], [0.3, 0], [0.38, -0.18], [0.46, 0.08], [0.5, -1], [0.58, 0.38],
  [0.66, 0], [0.78, -0.12], [0.86, 0], [1, 0],
];

const EKG_PASSES: readonly (readonly [string, number, number])[] = [
  ['rgba(255,93,162,0.30)', 7, 0.9],
  ['#ff5da2', 3, 1],
];

function phaseLabel(phase: MatchPhase, cameraMode: string): string {
  switch (phase) {
    case 'menu': return 'MAIN MENU';
    case 'countdown': return 'KICKOFF';
    case 'play': return cameraMode ? 'LIVE · ' + cameraMode.toUpperCase() : 'LIVE';
    case 'goal': return 'GOAL';
    case 'finished': return 'FULL TIME';
    default: return String(phase).toUpperCase();
  }
}

function staminaFrac(raw: number): number {
  // Match code stores 0..100; accept a 0..1 value too, so the HUD is robust.
  return clamp01(raw / 100);
}

/** Ability-column readiness from a HudState field: 0..1, or fully ready when
 *  the field is missing/non-finite (so the keeper chips still draw before
 *  main.ts starts feeding punchReady / throwReady). */
function readyOrOne(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : 1;
}

/** Heartbeat offset (-1..1, screen units) at period position u in 0..1. */
function ekgOffset(u: number): number {
  for (let i = 1; i < EKG_PTS.length; i++) {
    const p = EKG_PTS[i]!;
    if (u <= p[0]) {
      const q = EKG_PTS[i - 1]!;
      const f = p[0] === q[0] ? 0 : (u - q[0]) / (p[0] - q[0]);
      return q[1] + (p[1] - q[1]) * f;
    }
  }
  return 0;
}

interface TextOpts {
  size: number;
  fill: string;
  weight?: number | string;
  align?: CanvasTextAlign;
  inkWidth?: number;
  tracking?: number;
  skew?: number;
  /** 'display' = pixel face (InkPixel); 'body' = Archivo (InkDisplay). */
  font?: 'body' | 'display';
  /** Hard ink drop shadow offset in CSS px (menu wordmark treatment). */
  shadow?: number;
}

/** Glyph offsets + total advance of one tracked string, in the current font. */
interface TrackedTextLayout {
  chars: string[];
  xs: Float64Array;
  total: number;
}

/** Per-font text metrics. Labels repeat every frame; measuring once is enough. */
interface FontTextCache {
  chars: Map<string, number>;
  texts: Map<string, number>;
  layouts: Map<string, TrackedTextLayout>;
}

interface LayoutRect {
  x: number;
  y: number;
  w: number;
  h: number;
  compact: boolean;
}

export class Hud {
  private g: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private w = 1;
  private h = 1;
  private goalAnim = 0;
  /** Layout scale of the last frame, so pointer hit tests agree with the paint. */
  private scale = 1;

  // ── animation state (all reset lazily from the incoming HudState) ─────────
  private scorePrev0 = -1;
  private scorePrev1 = -1;
  private scorePop0 = 0;
  private scorePop1 = 0;
  private hintAlpha = 0;
  private hintMove = 0;
  private hintBlocked = false;
  private onboardEl: HTMLElement | null = null;
  private onboardLooked = false;
  private mapDirX = 1;
  private mapDirZ = 0;
  private mapHasYou = false;
  private mapPrevX = 0;
  private mapPrevZ = 0;

  /** Scratch buffer for the ability-column layout (reused every frame). */
  private readonly abBuf: AbilityRect[] = [];

  // ── text metric caches (see measure / trackedLayout / paintText) ──────────
  private readonly fontCaches = new Map<string, FontTextCache>();
  /** Font string last assigned to g.font, so paintText can find its cache. */
  private fontKey = '';
  // Cached gradient objects for the two conditional overlays (charge bar, goal
  // flash). Both were allocated per frame while active; the geometry only
  // depends on the layout, so recreate them only when the layout changes.
  private chargeGrad: CanvasGradient | null = null;
  private chargeGradKey = '';
  private flashGrad: CanvasGradient | null = null;
  private flashGradKey = '';

  constructor(canvas: HTMLCanvasElement) {
    const c = canvas.getContext('2d');
    if (!c) throw new Error('HUD: 2D context unavailable');
    this.g = c;
    this.canvas = canvas;
    this.w = Math.max(1, canvas.width || 1);
    this.h = Math.max(1, canvas.height || 1);
    // Canvas text does not reliably trigger a webfont load on its own; warm the
    // two bundled faces once so the first frames already use them. Local
    // assets only — no network beyond the page's own font files.
    try {
      const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
      if (fonts) {
        // Text metrics are cached per font (see measure/trackedLayout). Any
        // width measured with the fallback face must be discarded once the
        // bundled faces arrive, so drop the metric caches when they load.
        const clearMetrics = (): void => { this.fontCaches.clear(); };
        void fonts.load('800 20px "InkPixel"').then(clearMetrics).catch(() => {});
        void fonts.load('800 20px "InkDisplay"').then(clearMetrics).catch(() => {});
        void fonts.ready.then(clearMetrics).catch(() => {});
        fonts.addEventListener?.('loadingdone', clearMetrics);
      }
    } catch {
      /* FontFaceSet unavailable: the fallback stacks cover us. */
    }
  }

  /**
   * Role chip rectangles in CSS pixels. Same numbers drawMenu lays out with, so
   * a mouse click on "STRIKER" / "GOALKEEPER" hits exactly what is painted.
   */
  private rolePickerRects(s: number): { role: 'striker' | 'keeper'; x: number; y: number; w: number; h: number }[] {
    const pw = Math.min(680 * s, this.w - 24 * s);
    const ph = Math.min(478 * s, this.h - 24 * s);
    const cx = this.w / 2;
    const py = this.h * 0.5 - ph / 2;
    const titleSize = Math.min(78 * s, pw * 0.155);
    const w = 208 * s;
    const h = 46 * s;
    const gap = 18 * s;
    const x0 = cx - (w * 2 + gap) / 2;
    const y = py + titleSize + 228 * s;
    return [
      { role: 'striker', x: x0, y, w, h },
      { role: 'keeper', x: x0 + w + gap, y, w, h },
    ];
  }

  /** Which role chip is under this CSS-space point (or null). */
  hitRole(cssX: number, cssY: number): 'striker' | 'keeper' | null {
    for (const r of this.rolePickerRects(this.scale)) {
      if (cssX >= r.x && cssX <= r.x + r.w && cssY >= r.y && cssY <= r.y + r.h) return r.role;
    }
    return null;
  }

  /** The big PLAY plate (main.ts already starts a match on any canvas click). */
  hitPlay(cssX: number, cssY: number): boolean {
    const s = this.scale;
    const pw = Math.min(680 * s, this.w - 24 * s);
    const ph = Math.min(478 * s, this.h - 24 * s);
    const cx = this.w / 2;
    const py = this.h * 0.5 - ph / 2;
    const btnW = 210 * s, btnH = 42 * s;
    const x = cx - btnW / 2, y = py + ph - 100 * s;
    return cssX >= x && cssX <= x + btnW && cssY >= y && cssY <= y + btnH;
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    const ratio = dpr > 0 ? dpr : 1;
    this.canvas.width = Math.max(1, Math.floor(this.w * ratio));
    this.canvas.height = Math.max(1, Math.floor(this.h * ratio));
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.g.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  /**
   * `markers` is the projected nameplate list. It is optional in the sense
   * that callers may pass (state, stats, dt, t) directly — both forms are
   * accepted (a numeric third argument is treated as dt).
   */
  render(
    st: HudState,
    stats: HudStats,
    markers?: HudMarker[] | number,
    dt?: number,
    t?: number,
  ): void {
    const g = this.g;
    let marks: HudMarker[] | undefined;
    let dtEff = dt ?? 0;
    let tEff = t ?? 0;
    if (typeof markers === 'number') {
      tEff = dtEff;
      dtEff = markers;
      marks = undefined;
    } else {
      marks = markers;
    }

    g.clearRect(0, 0, this.w, this.h);

    // The DOM menu owns the whole screen while it is open: draw nothing, so no
    // canvas plate, scoreboard or control hint bleeds through behind it.
    if (st.menuOverlay) return;

    const goalTarget =
      st.phase === 'goal'
        ? st.goalFlash > 0 ? clamp01(st.goalFlash) : 1
        : clamp01(st.goalFlash);
    this.goalAnim = dtEff > 0 ? damp(this.goalAnim, goalTarget, 6, dtEff) : goalTarget;

    const alpha = st.phase === 'menu' ? 1 : clamp01(st.alpha);
    if (alpha <= 0.003) return;

    const s = clamp(this.h / 810, 0.62, 1.6);
    this.scale = s;
    // Narrow/tall viewports cannot fit the brand + score bug + radar + chips
    // side by side: the brand is hidden, the radar drops under the score bug
    // and the right-hand ability column is omitted (touch already has its own
    // buttons; a tall desktop window gets the clean reduced HUD).
    const compact = this.compactAt(s);

    g.save();
    g.globalAlpha = alpha;

    if (st.phase !== 'menu') {
      this.drawScoreboard(st, s, tEff, dtEff);
      this.drawTopLeft(st, s);
    }
    // World-anchored name tags sit behind the HUD instruments (chips, radar,
    // meters) so a player running under the right column can never cover a
    // clickable chip; the reticle still rides on top of everything.
    if (marks && marks.length > 0 && (st.phase === 'play' || st.phase === 'countdown' || st.phase === 'goal')) {
      this.drawMarkers(marks, compact ? s * 0.84 : s, tEff);
    }

    if (st.phase === 'play' || st.phase === 'countdown' || st.phase === 'goal') {
      this.drawBottomLeft(st, s);
      this.drawStaminaCharge(st, s, tEff);
      // On touch the actions live in the on-screen buttons, and this column would
      // sit underneath them (they overlap at phone widths) — so it is desktop-only.
      // In the compact/narrow layout the column is hidden as well (the
      // `abilityGeom` helper reports zero rects there, matching the paint).
      if (!st.touch && !compact) this.drawAbilityColumn(st, s, tEff);
      this.drawMinimap(st, s, tEff, dtEff);
      if ((st.phase === 'play' || st.phase === 'countdown') && !st.touch) this.drawReticle(st, s, tEff);
    }

    this.drawControls(st, s, dtEff);

    // The DOM menu (src/ui/menu/) owns the menu screen when it is open; the
    // canvas plate stays as the fallback for harnesses and the no-JS-DOM path.
    if (st.phase === 'menu') { if (!st.menuOverlay) this.drawMenu(st, s, tEff); }
    else if (st.phase === 'countdown') this.drawCountdown(st, s);
    else if (st.phase === 'goal') this.drawGoal(st, s, tEff);
    else if (st.phase === 'finished') this.drawFinished(stats, st, s, tEff);

    if (st.paused) this.drawPaused(st, s);

    this.drawFlash(st);
    g.restore();
  }

  // ── Primitives ────────────────────────────────────────────────────────────

  private slantPath(x: number, y: number, w: number, h: number, skew: number): void {
    const g = this.g;
    g.beginPath();
    g.moveTo(x + skew, y);
    g.lineTo(x + skew + w, y);
    g.lineTo(x + w, y + h);
    g.lineTo(x, y + h);
    g.closePath();
  }

  /** Rounded-rectangle path (pills and keycaps). */
  private roundPath(x: number, y: number, w: number, h: number, r: number): void {
    const g = this.g;
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + rad, y);
    g.lineTo(x + w - rad, y);
    g.arcTo(x + w, y, x + w, y + rad, rad);
    g.lineTo(x + w, y + h - rad);
    g.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    g.lineTo(x + rad, y + h);
    g.arcTo(x, y + h, x, y + h - rad, rad);
    g.lineTo(x, y + rad);
    g.arcTo(x, y, x + rad, y, rad);
    g.closePath();
  }

  /** True when the viewport is too narrow for the full top row + side column:
   *  portrait/tall phones and narrow desktop windows. Everything derives its
   *  layout from this one predicate so the paint, hit tests and debug rects
   *  agree at every size. */
  private compactAt(s: number): boolean {
    return this.w < Math.max(780 * s, 560);
  }

  /**
   * Compact-touch layout: a touch device in a narrow portrait viewport
   * (< 640 CSS px wide, tall rather than wide). The HUD then switches to the
   * phone arrangement — 104×72 corner radar under the CAM/PAUSE row, a slim
   * stamina strip tucked under the score bug instead of the bottom pod, and
   * no speed plate, because the joystick owns the bottom-left corner.
   *
   * `st.touch` mirrors `document.body.classList.contains('touch')` from
   * main.ts; the class fallback keeps the decision honest for harnesses that
   * only toggle the class. The portrait condition mirrors the compact-touch
   * media query in index.html, so canvas geometry and the DOM pads agree.
   */
  private touchCompactAt(st: HudState): boolean {
    if (this.w >= 640 || this.h < this.w) return false;
    if (st.touch) return true;
    return typeof document !== 'undefined' && document.body.classList.contains('touch');
  }

  /**
   * The DOM first-run onboarding strip (#onboard in index.html, shown once by
   * main.ts) also lives directly under the score bug. To avoid stacking two
   * tutorial prompts in the same band, the in-canvas controls ribbon yields
   * for the opening kickoff whenever that strip is on screen; it takes over
   * on later runs/kickoffs and after the DOM strip is dismissed. Cached
   * element, one class check per frame.
   */
  private onboardingVisible(): boolean {
    if (!this.onboardLooked) {
      this.onboardLooked = true;
      try {
        this.onboardEl = typeof document !== 'undefined' ? document.getElementById('onboard') : null;
      } catch {
        this.onboardEl = null;
      }
    }
    return !!this.onboardEl && !this.onboardEl.classList.contains('hidden');
  }

  /** Slanted charcoal plate: hard bottom shadow, wide ink halo, fill, top
   *  gloss + bottom shade, ice/gold keyline — the menu's physical plate recipe
   *  translated into the ink silhouette. */
  private plate(
    x: number, y: number, w: number, h: number, s: number,
    fill: string = PANEL, edge: string = RIM,
  ): void {
    const g = this.g;
    const skew = Math.min(16 * s, h * 0.24);
    // Hard drop edge, like the menu's `box-shadow: 0 Npx 0 ink`.
    // (Kept as translate + path rather than y + 2.4s: the transform path is
    // pixel-identical to the shipped look, down to the slanted edge AA.)
    g.save();
    g.translate(0, 2.4 * s);
    this.slantPath(x, y, w, h, skew);
    g.fillStyle = 'rgba(3,5,9,0.44)';
    g.fill();
    g.restore();
    // Wide ink halo, then fill. One save/restore spans the halo/fill, the
    // clipped gloss and the keyline (the gloss's own clip is the only nested
    // state), replacing the two extra push/pop pairs this helper used to do.
    g.save();
    g.lineJoin = 'miter';
    this.slantPath(x, y, w, h, skew);
    g.strokeStyle = INK;
    g.lineWidth = 5.2 * s;
    g.stroke();
    g.fillStyle = fill;
    g.fill();
    // Top gloss / bottom shade, clipped to the plate.
    g.save();
    this.slantPath(x, y, w, h, skew);
    g.clip();
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(x - skew, y, w + skew * 2, h * 0.46);
    g.fillStyle = 'rgba(0,0,0,0.20)';
    g.fillRect(x - skew, y + h * 0.64, w + skew * 2, h * 0.4);
    g.restore();
    // Crisp keyline.
    this.slantPath(x, y, w, h, skew);
    g.strokeStyle = edge;
    g.lineWidth = 2.0 * s;
    g.stroke();
    g.restore();
  }

  /** Rounded ink pill with a hard shadow (tags, phase chip, result ribbon). */
  private drawPill(
    x: number, y: number, w: number, h: number, s: number,
    fill: string, edge: string, halo = 2.4,
  ): void {
    const g = this.g;
    const rad = h / 2;
    g.save();
    this.roundPath(x, y + 1.4 * s, w, h, rad);
    g.fillStyle = 'rgba(3,5,9,0.46)';
    g.fill();
    g.restore();
    g.save();
    g.lineJoin = 'round';
    this.roundPath(x, y, w, h, rad);
    g.strokeStyle = INK;
    g.lineWidth = halo * s;
    g.stroke();
    g.fillStyle = fill;
    g.fill();
    if (edge) {
      g.strokeStyle = edge;
      g.lineWidth = 1.5 * s;
      g.stroke();
    }
    g.restore();
  }

  private diamond(cx: number, cy: number, r: number, fill: string): void {
    const g = this.g;
    g.save();
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(cx, cy - r);
    g.lineTo(cx + r, cy);
    g.lineTo(cx, cy + r);
    g.lineTo(cx - r, cy);
    g.closePath();
    g.fill();
    g.restore();
  }

  // ── Type ──────────────────────────────────────────────────────────────────

  private measure(txt: string, size: number, weight: number | string, font: 'body' | 'display' = 'body', tracking = 0): number {
    const g = this.g;
    const fs = weight + ' ' + Math.max(1, Math.round(size)) + 'px ' + (font === 'display' ? FONT_DISPLAY : FONT_BODY);
    g.font = fs;
    this.fontKey = fs;
    const fc = this.fontCache(fs);
    if (tracking === 0) {
      let w = fc.texts.get(txt);
      if (w === undefined) {
        w = g.measureText(txt).width;
        if (fc.texts.size >= 1024) fc.texts.clear();
        fc.texts.set(txt, w);
      }
      return w;
    }
    return this.trackedLayout(fc, txt, tracking).total;
  }

  private fontCache(fs: string): FontTextCache {
    let fc = this.fontCaches.get(fs);
    if (!fc) {
      fc = { chars: new Map(), texts: new Map(), layouts: new Map() };
      this.fontCaches.set(fs, fc);
    }
    return fc;
  }

  /**
   * Layout for tracked (letter-spaced) text: each glyph + its x offset from the
   * string origin. The old paintText loop measured every character afresh, in
   * each of up to three passes (shadow, ink stroke, fill) — the single biggest
   * source of `measureText` calls in the frame. Fonts/labels/clock values are
   * stable, so the layout is computed once per (font, tracking, text).
   */
  private trackedLayout(fc: FontTextCache, txt: string, tracking: number): TrackedTextLayout {
    const key = tracking + '|' + txt;
    const hit = fc.layouts.get(key);
    if (hit) return hit;
    const n = txt.length;
    const chars: string[] = new Array(n);
    const xs = new Float64Array(n);
    let cx = 0;
    for (let i = 0; i < n; i++) {
      const ch = txt.charAt(i);
      chars[i] = ch;
      let w = fc.chars.get(ch);
      if (w === undefined) {
        w = this.g.measureText(ch).width;
        fc.chars.set(ch, w);
      }
      xs[i] = cx;
      cx += w + tracking;
    }
    const layout: TrackedTextLayout = { chars, xs, total: cx - tracking };
    if (fc.layouts.size >= 1024) fc.layouts.clear();
    fc.layouts.set(key, layout);
    return layout;
  }

  private paintText(
    txt: string, x: number, y: number, fill: string, align: CanvasTextAlign,
    tracking: number, inkW: number, shadow: number,
  ): void {
    const g = this.g;
    if (tracking !== 0) {
      const layout = this.trackedLayout(this.fontCache(this.fontKey), txt, tracking);
      const chars = layout.chars, xs = layout.xs, n = chars.length;
      let sx = x;
      if (align === 'center') sx = x - layout.total / 2;
      else if (align === 'right') sx = x - layout.total;
      g.textAlign = 'left';
      if (shadow > 0) {
        g.fillStyle = INK;
        for (let i = 0; i < n; i++) g.fillText(chars[i]!, sx + xs[i]!, y + shadow);
      }
      if (inkW > 0) {
        g.strokeStyle = INK;
        g.lineWidth = inkW;
        for (let i = 0; i < n; i++) g.strokeText(chars[i]!, sx + xs[i]!, y);
      }
      g.fillStyle = fill;
      for (let i = 0; i < n; i++) g.fillText(chars[i]!, sx + xs[i]!, y);
      return;
    }
    g.textAlign = align;
    if (shadow > 0) {
      g.fillStyle = INK;
      g.fillText(txt, x, y + shadow);
    }
    if (inkW > 0) {
      g.strokeStyle = INK;
      g.lineWidth = inkW;
      g.strokeText(txt, x, y);
    }
    g.fillStyle = fill;
    g.fillText(txt, x, y);
  }

  private text(txt: string, x: number, y: number, o: TextOpts): void {
    const g = this.g;
    const weight = o.weight ?? 700;
    g.save();
    const fs = weight + ' ' + Math.max(1, Math.round(o.size)) + 'px ' + (o.font === 'display' ? FONT_DISPLAY : FONT_BODY);
    g.font = fs;
    this.fontKey = fs;
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    const tracking = o.tracking ?? 0;
    const align = o.align ?? 'left';
    const inkW = o.inkWidth ?? 0;
    const shadow = o.shadow ?? 0;
    if (o.skew) {
      g.translate(x, y);
      g.transform(1, 0, o.skew, 1, 0, 0);
      this.paintText(txt, 0, 0, o.fill, align, tracking, inkW, shadow);
    } else {
      this.paintText(txt, x, y, o.fill, align, tracking, inkW, shadow);
    }
    g.restore();
  }

  // ── Keycaps ───────────────────────────────────────────────────────────────

  private keyFontSize(h: number): number {
    return Math.max(6, h * 0.5);
  }

  private keyWidth(label: string, h: number, s: number): number {
    return this.measure(label, this.keyFontSize(h), 800, 'body', 0.4 * s) + h * 0.72;
  }

  /** Small dark keycap: ink face, ice (or gold) rim, pale-gold legend. Returns
   *  the width painted so callers can lay out rows without measuring twice. */
  private keycap(
    x: number, y: number, h: number, label: string, s: number,
    tone: 'gold' | 'ice' | 'dim' = 'ice',
  ): number {
    const g = this.g;
    const w = this.keyWidth(label, h, s);
    const rad = Math.min(3.4 * s, h * 0.32);
    g.save();
    this.roundPath(x, y, w, h, rad);
    g.fillStyle = 'rgba(5,8,12,0.88)';
    g.fill();
    g.strokeStyle = tone === 'gold' ? GOLD : tone === 'dim' ? RIM_DIM : 'rgba(207,233,255,0.72)';
    g.lineWidth = 1.25 * s;
    g.stroke();
    g.beginPath();
    g.moveTo(x + rad, y + 1.1 * s);
    g.lineTo(x + w - rad, y + 1.1 * s);
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.lineWidth = 0.9 * s;
    g.stroke();
    g.restore();
    this.text(label, x + w / 2, y + h * 0.69, {
      size: this.keyFontSize(h), weight: 800,
      fill: tone === 'dim' ? MUTED : GOLD_HI,
      align: 'center', tracking: 0.4 * s, font: 'body',
    });
    return w;
  }

  // ── Top bar ───────────────────────────────────────────────────────────────

  private drawScoreboard(st: HudState, s: number, t: number, dt: number): void {
    const g = this.g;
    const cx = this.w / 2;
    const pw = Math.min(392 * s, this.w - 20 * s);
    const ph = 96 * s;
    const px = cx - pw / 2;
    const py = 12 * s;
    const skew = Math.min(16 * s, ph * 0.24);

    // Score bumps: when the score changes, the digit pops once.
    const sc0 = st.score[0] | 0;
    const sc1 = st.score[1] | 0;
    if (sc0 !== this.scorePrev0) {
      if (this.scorePrev0 >= 0 && sc0 > this.scorePrev0) this.scorePop0 = 1;
      this.scorePrev0 = sc0;
    }
    if (sc1 !== this.scorePrev1) {
      if (this.scorePrev1 >= 0 && sc1 > this.scorePrev1) this.scorePop1 = 1;
      this.scorePrev1 = sc1;
    }
    this.scorePop0 = Math.max(0, this.scorePop0 - dt * 2.2);
    this.scorePop1 = Math.max(0, this.scorePop1 - dt * 2.2);

    const pulse = st.phase === 'goal'
      ? 1 + this.goalAnim * 0.035 * (1 + 0.5 * Math.sin(t * 10))
      : 1;

    g.save();
    g.translate(cx, py + ph / 2);
    g.scale(pulse, pulse);
    g.translate(-cx, -(py + ph / 2));

    // Gold-trimmed charcoal score bug.
    this.plate(px, py, pw, ph, s, PANEL, GOLD);

    // Team colour end caps, clipped to the plate silhouette (blue = home/you
    // on the left, red = away on the right).
    const capW = 104 * s;
    g.save();
    this.slantPath(px, py, pw, ph, skew);
    g.clip();
    // blue cap
    g.fillStyle = '#2565d8';
    g.fillRect(px - 3 * s, py - 3 * s, capW + 3 * s, ph + 6 * s);
    g.fillStyle = '#4290ff';
    g.fillRect(px - 3 * s, py - 3 * s, capW + 3 * s, ph * 0.52);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(px - 3 * s, py - 3 * s, capW + 3 * s, 2.2 * s);
    // red cap
    g.fillStyle = '#d13c36';
    g.fillRect(px + pw - capW, py - 3 * s, capW + 3 * s, ph + 6 * s);
    g.fillStyle = '#ff6258';
    g.fillRect(px + pw - capW, py - 3 * s, capW + 3 * s, ph * 0.52);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(px + pw - capW, py - 3 * s, capW + 3 * s, 2.2 * s);
    // cool sheen on the clock bay
    g.fillStyle = 'rgba(142,203,255,0.07)';
    g.fillRect(px + capW, py, pw - capW * 2, ph * 0.48);
    g.restore();

    // Gold separators between the caps and the clock bay.
    for (let k = 0; k < 2; k++) {
      const sx = k === 0 ? px + capW : px + pw - capW;
      g.strokeStyle = 'rgba(7,9,13,0.55)';
      g.lineWidth = 4.5 * s;
      g.beginPath();
      g.moveTo(sx, py + 2 * s);
      g.lineTo(sx, py + ph - 2 * s);
      g.stroke();
      g.strokeStyle = GOLD;
      g.lineWidth = 2 * s;
      g.beginPath();
      g.moveTo(sx, py + 4 * s);
      g.lineTo(sx, py + ph - 4 * s);
      g.stroke();
    }

    // Scores (InkPixel, white with an ink halo and hard shadow).
    const capCx = skew * 0.5;
    const xL = px + capW / 2 + capCx;
    const xR = px + pw - capW / 2 + capCx;
    const scoreBase = py + 57 * s;
    this.text(String(sc0), xL, scoreBase, {
      size: 50 * s * (1 + this.scorePop0 * 0.3), weight: 800, fill: '#ffffff', align: 'center',
      font: 'display', inkWidth: 5.5 * s, shadow: 2.2 * s,
    });
    this.text(String(sc1), xR, scoreBase, {
      size: 50 * s * (1 + this.scorePop1 * 0.3), weight: 800, fill: '#ffffff', align: 'center',
      font: 'display', inkWidth: 5.5 * s, shadow: 2.2 * s,
    });

    // YOU tag under the blue score, a quieter RED tag under the red score.
    const tagH = 17 * s;
    const tagY = py + 65 * s;
    const youW = 46 * s;
    this.drawPill(xL - youW / 2, tagY, youW, tagH, s, GOLD, INK, 2.2);
    this.text('YOU', xL, tagY + 11.8 * s, {
      size: 9.5 * s, weight: 800, fill: INK, align: 'center', tracking: 1.4 * s, font: 'display',
    });
    const redW = 42 * s;
    this.drawPill(xR - redW / 2, tagY, redW, tagH, s, 'rgba(7,10,15,0.66)', 'rgba(255,255,255,0.58)', 1.9);
    this.text('RED', xR, tagY + 11.6 * s, {
      size: 9 * s, weight: 800, fill: PAPER, align: 'center', tracking: 1.5 * s,
    });

    // Clock bay.
    this.text('MATCH TIME', cx, py + 28 * s, {
      size: 8.5 * s, weight: 800, fill: GOLD_HI, align: 'center', tracking: 2.2 * s,
    });
    g.fillStyle = GOLD;
    g.fillRect(cx - 60 * s, py + 23.8 * s, 10 * s, 1.6 * s);
    g.fillRect(cx + 50 * s, py + 23.8 * s, 10 * s, 1.6 * s);
    const urgency = st.phase === 'play' && st.time <= 15;
    const timeFill = urgency && Math.sin(t * 9) > 0 ? '#ff8a7e' : PAPER;
    this.text(formatClock(st.time), cx, py + 65 * s, {
      size: 31 * s, weight: 800, fill: timeFill, align: 'center', font: 'display',
      inkWidth: 4 * s, shadow: 1.8 * s, tracking: 0.4 * s,
    });
    g.fillStyle = GOLD;
    g.fillRect(cx - 18 * s, py + 73.5 * s, 36 * s, 2.4 * s);
    g.fillStyle = 'rgba(7,9,13,0.55)';
    g.fillRect(cx - 18 * s, py + 75.9 * s, 36 * s, 1.2 * s);

    g.restore();
  }

  private drawTopLeft(st: HudState, s: number): void {
    // On narrow viewports the brand plate would collide with the score bug;
    // the score bug already carries the identity, so drop the plate.
    if (this.compactAt(s)) return;
    const g = this.g;
    const x = 14 * s;
    const y = 12 * s;
    const pw = 200 * s;
    const ph = 60 * s;
    this.plate(x, y, pw, ph, s, PANEL, RIM);

    // Wordmark: white "INK" + gold "STRIKER", pixel face, ink outline + hard shadow.
    const titleSize = 17.5 * s;
    const titleBase = y + 27 * s;
    const track = 0.6 * s;
    const inkW = this.measure('INK ', titleSize, 800, 'display', track);
    this.text('INK', x + 15 * s, titleBase, {
      size: titleSize, weight: 800, fill: PAPER, font: 'display', tracking: track,
      inkWidth: 3.4 * s, shadow: 1.6 * s,
    });
    this.text('STRIKER', x + 15 * s + inkW, titleBase, {
      size: titleSize, weight: 800, fill: GOLD, font: 'display', tracking: track,
      inkWidth: 3.4 * s, shadow: 1.6 * s,
    });

    // Phase pill with a status dot.
    const label = phaseLabel(st.phase, st.cameraMode);
    const fs = 9.5 * s;
    const tw = this.measure(label, fs, 800, 'body', 1.7 * s);
    const pillW = tw + 25 * s;
    const pillH = 15.5 * s;
    const pillY = y + 36.5 * s;
    this.drawPill(x + 13 * s, pillY, pillW, pillH, s, 'rgba(7,10,15,0.62)', 'rgba(160,205,255,0.42)', 1.8);
    const dotCol = st.phase === 'play'
      ? (st.paused ? MUTED : '#5dff8d')
      : (st.phase === 'goal' || st.phase === 'countdown') ? GOLD : ICE_DIM;
    g.save();
    g.fillStyle = dotCol;
    g.beginPath();
    g.arc(x + 21.5 * s, pillY + pillH / 2, 2.5 * s, 0, Math.PI * 2);
    g.fill();
    g.restore();
    this.text(label, x + 28 * s, pillY + 11 * s, {
      size: fs, weight: 800, fill: ICE, tracking: 1.7 * s,
    });
  }

  // ── Bottom instruments ────────────────────────────────────────────────────

  private drawBottomLeft(st: HudState, s: number): void {
    if (st.phase === 'menu' || st.phase === 'countdown') return;
    // Compact touch: the joystick + DRIBBLE own the bottom-left corner and
    // the slim stamina strip is the only bottom instrument left — no speed
    // plate (it also sat under the stick at full tilt).
    if (this.touchCompactAt(st)) return;
    const g = this.g;
    const x = 14 * s;
    const pw = 170 * s;
    const ph = 58 * s;
    const y = this.h - ph - 16 * s;
    this.plate(x, y, pw, ph, s, PANEL, RIM);

    this.text('SPEED', x + 14 * s, y + 16 * s, {
      size: 8.5 * s, weight: 800, fill: GOLD, tracking: 2.2 * s,
    });
    const kmh = Math.round(Math.max(0, st.player.speedKmh));
    const hot = kmh >= 32;
    const numTxt = String(kmh);
    this.text(numTxt, x + 13 * s, y + 43 * s, {
      size: 29 * s, weight: 800, fill: hot ? GOLD_HI : PAPER, font: 'display',
    });
    this.text('KM/H', x + 13 * s + this.measure(numTxt, 29 * s, 800, 'display') + 7 * s, y + 42 * s, {
      size: 8.5 * s, weight: 800, fill: MUTED, tracking: 1 * s,
    });

    // Speed rail along the bottom edge.
    const bx = x + 14 * s;
    const bw = pw - 28 * s;
    const by = y + 48.5 * s;
    const bh = 3.2 * s;
    g.save();
    g.fillStyle = 'rgba(191,228,255,0.16)';
    g.fillRect(bx, by, bw, bh);
    const frac = clamp01(st.player.speedKmh / 42);
    if (frac > 0.001) {
      g.fillStyle = hot ? GOLD : ICE_DIM;
      g.fillRect(bx, by, bw * frac, bh);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(bx, by, bw * frac, bh * 0.45);
    }
    g.restore();

    if (st.player.hasBall) {
      const tagW = this.measure('POSSESSION', 8 * s, 800, 'body', 0.6 * s) + 16 * s;
      const tagH = 15 * s;
      const tagX = x + pw - tagW - 9 * s;
      const tagY = y + 6.5 * s;
      this.drawPill(tagX, tagY, tagW, tagH, s, GOLD, INK, 2);
      this.text('POSSESSION', tagX + tagW / 2, tagY + 10.6 * s, {
        size: 8 * s, weight: 800, fill: INK, align: 'center', tracking: 0.6 * s,
      });
    }
  }

  private drawStaminaCharge(st: HudState, s: number, t: number): void {
    void t;
    if (this.touchCompactAt(st)) {
      this.drawTouchStamina(st, s);
      return;
    }
    const g = this.g;
    const cx = this.w / 2;
    const frac = staminaFrac(st.player.stamina);
    const low = frac <= 0.22;

    // Stamina pod: label + four slanted segments inside one charcoal plate so
    // the meter reads over bright snow without floating ink strokes.
    const podW = 288 * s;
    const podH = 40 * s;
    const podX = cx - podW / 2;
    let podY = this.h - podH - 16 * s;
    // Narrow/tall layout: the speed plate sits at the bottom-left and would
    // collide with a centred pod, so stack the pod just above it.
    if (this.compactAt(s)) podY -= 58 * s + 10 * s;
    this.plate(podX, podY, podW, podH, s, PANEL, low ? 'rgba(255,122,110,0.92)' : RIM);

    this.text('STAMINA', podX + 14 * s, podY + 24.5 * s, {
      size: 9.5 * s, weight: 800, fill: low ? '#ff9a8a' : GOLD, tracking: 2.2 * s,
    });

    const segW = 40 * s;
    const segH = 13 * s;
    const gap = 5 * s;
    const segSkew = 5 * s;
    const totalW = 4 * segW + 3 * gap;
    const sx = podX + podW - 13 * s - (totalW + segSkew);
    const sy = podY + (podH - segH) / 2;
    const fillCol = low ? '#ff6b5e' : GREEN;
    const fillHi = low ? 'rgba(255,214,206,0.42)' : 'rgba(255,255,255,0.32)';
    for (let i = 0; i < 4; i++) {
      const x = sx + i * (segW + gap);
      const fillFrac = clamp01(frac * 4 - i);
      this.slantPath(x, sy, segW, segH, segSkew);
      g.save();
      g.fillStyle = '#0a1018';
      g.fill();
      if (fillFrac > 0.001) {
        g.clip();
        g.fillStyle = fillCol;
        g.fillRect(x - 2 * s, sy - 2 * s, (segW + segSkew + 4 * s) * fillFrac, segH + 4 * s);
        g.fillStyle = fillHi;
        g.fillRect(x - 2 * s, sy - 2 * s, (segW + segSkew + 4 * s) * fillFrac, segH * 0.42);
      }
      g.restore();
      this.slantPath(x, sy, segW, segH, segSkew);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 3.4 * s;
      g.stroke();
      g.strokeStyle = low ? 'rgba(255,170,160,0.9)' : 'rgba(207,233,255,0.78)';
      g.lineWidth = 1.25 * s;
      g.stroke();
      g.restore();
    }

    // Charge bar above the pod, only while charging: snow-blue -> gold -> hot.
    if (st.player.charging) {
      const cfrac = clamp01(st.player.charge);
      const cw = 256 * s;
      const ch = 12 * s;
      const csk = 5 * s;
      const cx0 = cx - cw / 2;
      const cy0 = podY - 30 * s;
      this.text('CHARGE', cx0, cy0 - 8 * s, {
        size: 9 * s, weight: 800, fill: GOLD, tracking: 2.4 * s, inkWidth: 3.6 * s, font: 'display',
      });
      this.text(Math.round(cfrac * 100) + '%', cx0 + cw + csk, cy0 - 8 * s, {
        size: 9.5 * s, weight: 800, fill: GOLD_HI, align: 'right', inkWidth: 3.6 * s, tracking: 0.8 * s,
      });
      this.slantPath(cx0, cy0, cw, ch, csk);
      g.save();
      g.fillStyle = 'rgba(7,10,15,0.9)';
      g.fill();
      if (cfrac > 0.001) {
        g.clip();
        // Gradient objects are layout-only: cache by the bar's x-span (it
        // changes only on resize / scale change) instead of allocating one on
        // every charging frame.
        const gradKey = cx0 + '|' + cw;
        if (!this.chargeGrad || this.chargeGradKey !== gradKey) {
          const grad = g.createLinearGradient(cx0, 0, cx0 + cw, 0);
          grad.addColorStop(0, '#8ecbff');
          grad.addColorStop(0.42, '#ffd23f');
          grad.addColorStop(0.8, '#ff8a3c');
          grad.addColorStop(1, '#ff4757');
          this.chargeGrad = grad;
          this.chargeGradKey = gradKey;
        }
        g.fillStyle = this.chargeGrad;
        g.fillRect(cx0 - 2 * s, cy0 - 2 * s, (cw + csk + 4 * s) * cfrac, ch + 4 * s);
        g.fillStyle = 'rgba(255,255,255,0.28)';
        g.fillRect(cx0 - 2 * s, cy0 - 2 * s, (cw + csk + 4 * s) * cfrac, ch * 0.38);
      }
      g.restore();
      this.slantPath(cx0, cy0, cw, ch, csk);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 4.2 * s;
      g.stroke();
      g.strokeStyle = cfrac >= 0.995 ? '#ffffff' : GOLD;
      g.lineWidth = 1.8 * s;
      g.stroke();
      g.restore();
    }
  }

  /**
   * Compact-touch stamina meter: a slim four-segment strip (≈180 px) centred
   * between the CAM and PAUSE pads, just under the score bug. The old bottom
   * pod was completely hidden by the stick and action pads; this strip is in
   * the only top band the pads leave free. When KICK is held, the charge bar
   * slots in immediately below it so the power read survives on phones too.
   * Geometry mirrors the compact-touch CSS in index.html (CAM/PAUSE at
   * top:132px, 46 px tall) and the 104×72 mini radar in `drawMiniRadar`.
   */
  private drawTouchStamina(st: HudState, s: number): void {
    const g = this.g;
    const cx = this.w / 2;
    const frac = staminaFrac(st.player.stamina);
    const low = frac <= 0.22;
    const sw = Math.min(176 * s, this.w - 160);
    const sh = 20 * s;
    const sx = cx - sw / 2;
    const sy = 118 * s; // 10*s below the score bug's 108*s bottom edge
    this.plate(sx, sy, sw, sh, s, PANEL, low ? 'rgba(255,122,110,0.92)' : RIM);

    const lf = 8 * s;
    const ltrack = 1.4 * s;
    this.text('STAMINA', sx + 11 * s, sy + sh * 0.68, {
      size: lf, weight: 800, fill: low ? '#ff9a8a' : GOLD, tracking: ltrack,
    });
    const lw = this.measure('STAMINA', lf, 800, 'body', ltrack);

    const gap = 3.5 * s;
    const segSkew = 3.5 * s;
    const segH = 10.5 * s;
    const rightPad = 10 * s;
    const left = sx + 11 * s + lw + 7 * s;
    const segW = Math.max(6 * s, (sx + sw - rightPad - segSkew - left - gap * 3) / 4);
    const x0 = sx + sw - rightPad - segSkew - (segW * 4 + gap * 3);
    const y0 = sy + (sh - segH) / 2;
    const fillCol = low ? '#ff6b5e' : GREEN;
    const fillHi = low ? 'rgba(255,214,206,0.42)' : 'rgba(255,255,255,0.32)';
    for (let i = 0; i < 4; i++) {
      const x = x0 + i * (segW + gap);
      const fillFrac = clamp01(frac * 4 - i);
      this.slantPath(x, y0, segW, segH, segSkew);
      g.save();
      g.fillStyle = '#0a1018';
      g.fill();
      if (fillFrac > 0.001) {
        g.clip();
        g.fillStyle = fillCol;
        g.fillRect(x - 2 * s, y0 - 2 * s, (segW + segSkew + 4 * s) * fillFrac, segH + 4 * s);
        g.fillStyle = fillHi;
        g.fillRect(x - 2 * s, y0 - 2 * s, (segW + segSkew + 4 * s) * fillFrac, segH * 0.42);
      }
      g.restore();
      this.slantPath(x, y0, segW, segH, segSkew);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 2.4 * s;
      g.stroke();
      g.strokeStyle = low ? 'rgba(255,170,160,0.9)' : 'rgba(207,233,255,0.78)';
      g.lineWidth = 0.9 * s;
      g.stroke();
      g.restore();
    }

    // Charge bar while KICK is held: label + % on a hairline row, then bar.
    if (st.player.charging) {
      const cfrac = clamp01(st.player.charge);
      const cw = sw;
      const ch = 10 * s;
      const csk = 3.5 * s;
      const cx0 = sx;
      const cy0 = sy + sh + 16 * s;
      this.text('CHARGE', cx0 + 2 * s, cy0 - 4 * s, {
        size: 8 * s, weight: 800, fill: GOLD, tracking: 2 * s, inkWidth: 2.8 * s,
      });
      this.text(Math.round(cfrac * 100) + '%', cx0 + cw + csk - 2 * s, cy0 - 4 * s, {
        size: 8.5 * s, weight: 800, fill: GOLD_HI, align: 'right', inkWidth: 2.8 * s, tracking: 0.6 * s,
      });
      this.slantPath(cx0, cy0, cw, ch, csk);
      g.save();
      g.fillStyle = 'rgba(7,10,15,0.9)';
      g.fill();
      if (cfrac > 0.001) {
        g.clip();
        // Cache the gradient by layout, like the full charge bar above.
        const gradKey = 'touch|' + cx0 + '|' + cw;
        if (!this.chargeGrad || this.chargeGradKey !== gradKey) {
          const grad = g.createLinearGradient(cx0, 0, cx0 + cw, 0);
          grad.addColorStop(0, '#8ecbff');
          grad.addColorStop(0.42, '#ffd23f');
          grad.addColorStop(0.8, '#ff8a3c');
          grad.addColorStop(1, '#ff4757');
          this.chargeGrad = grad;
          this.chargeGradKey = gradKey;
        }
        g.fillStyle = this.chargeGrad;
        g.fillRect(cx0 - 2 * s, cy0 - 2 * s, (cw + csk + 4 * s) * cfrac, ch + 4 * s);
        g.fillStyle = 'rgba(255,255,255,0.28)';
        g.fillRect(cx0 - 2 * s, cy0 - 2 * s, (cw + csk + 4 * s) * cfrac, ch * 0.38);
      }
      g.restore();
      this.slantPath(cx0, cy0, cw, ch, csk);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 3.6 * s;
      g.stroke();
      g.strokeStyle = cfrac >= 0.995 ? '#ffffff' : GOLD;
      g.lineWidth = 1.6 * s;
      g.stroke();
      g.restore();
    }
  }

  // ── Controls ribbon (in-canvas tutorial hint) ─────────────────────────────

  /** Slim two-row controls strip under the score bug. It is shown during the
   *  kickoff countdown and the opening seconds of play, then fades out on its
   *  own or as soon as the player has actually moved. */
  private drawControls(st: HudState, s: number, dt: number): void {
    if (st.phase !== 'countdown' && st.phase !== 'play') {
      this.hintAlpha = 0;
      this.hintMove = 0;
      this.hintBlocked = false;
      return;
    }
    const counting = st.phase === 'countdown';
    const elapsed = CONFIG.match.duration - st.time;
    const allowed = !st.touch && st.hints !== false;
    const onboarding = this.onboardingVisible();
    let target = 0;
    if (allowed) {
      if (counting) {
        this.hintMove = 0;
        // First kickoff of the match only (not every post-goal kickoff), and
        // only when the DOM onboarding strip is not already teaching the basics.
        this.hintBlocked = onboarding;
        target = !onboarding && elapsed < 9 ? 1 : 0;
      } else {
        // Latch: once the player has actually run for ~1 s, the hint is done
        // for this kickoff (it must never pop back when they stop to aim).
        if (st.player.speedKmh > 3) this.hintMove += dt;
        if (onboarding) this.hintBlocked = true;
        target = !this.hintBlocked && elapsed < 9 && this.hintMove < 1.0 ? 1 : 0;
      }
    } else {
      this.hintMove = 0;
    }
    this.hintAlpha = damp(this.hintAlpha, target, target > this.hintAlpha ? 10 : 3.4, dt);
    if (this.hintAlpha <= 0.012) return;

    const g = this.g;
    const keeper = HUMAN.role === 'keeper';
    const lines = (keeper ? KEEPER_HINTS : STRIKER_HINTS).lines;
    const fs = 9.8 * s;
    const track = 0.25 * s;
    const bulletW = 9 * s;
    const padX = 14 * s;
    const colGap = 16 * s;
    const rowStep = 15.5 * s;
    const col1W = Math.max(
      this.measure(lines[0]!, fs, 700, 'body', track),
      this.measure(lines[1]!, fs, 700, 'body', track),
    );
    const col2W = Math.max(
      this.measure(lines[2]!, fs, 700, 'body', track),
      this.measure(lines[3]!, fs, 700, 'body', track),
    );
    const twoColW = padX * 2 + bulletW * 2 + col1W + col2W + colGap;
    const singleCol = twoColW > this.w - 28 * s;
    const sw = singleCol
      ? Math.min(this.w - 28 * s, padX * 2 + bulletW + Math.max(col1W, col2W))
      : twoColW;
    const sh = singleCol ? (33 + 3 * 15.5 + 9) * s : (33 + 15.5 + 8) * s;
    const map = this.topRightLayout(s);
    const y = map.compact ? map.y + map.h + 8 * s : (12 + 96 + 9) * s;
    const x = this.w / 2 - sw / 2;

    g.save();
    g.globalAlpha = g.globalAlpha * this.hintAlpha;
    this.plate(x, y, sw, sh, s, PANEL_SOFT, 'rgba(160,205,255,0.42)');
    this.text('CONTROLS', x + padX, y + 16 * s, {
      size: 8.8 * s, weight: 800, fill: GOLD, tracking: 2.4 * s,
    });
    g.fillStyle = 'rgba(255,194,30,0.5)';
    g.fillRect(x + sw - padX - 22 * s, y + 13 * s, 22 * s, 1.6 * s);

    if (singleCol) {
      for (let i = 0; i < 4; i++) {
        const ly = y + 33 * s + i * rowStep;
        this.diamond(x + padX + 2.2 * s, ly - 3.2 * s, 2.3 * s, GOLD);
        this.text(lines[i]!, x + padX + bulletW, ly, { size: fs, weight: 700, fill: PAPER, tracking: track });
      }
    } else {
      for (let c = 0; c < 2; c++) {
        const cx0 = x + padX + (c === 0 ? 0 : bulletW + col1W + colGap);
        for (let r = 0; r < 2; r++) {
          const ly = y + 33 * s + r * rowStep;
          this.diamond(cx0 + 2.2 * s, ly - 3.2 * s, 2.3 * s, GOLD);
          this.text(lines[c * 2 + r]!, cx0 + bulletW, ly, { size: fs, weight: 700, fill: PAPER, tracking: track });
        }
      }
    }
    g.restore();
  }

  // ── Ability column ────────────────────────────────────────────────────────

  /**
   * Chip geometry for the CURRENT role, in CSS pixels. This is the single
   * source of truth for both the paint pass and the hit test / debug hook:
   * `abilityRects`, `hitAbility`, `debugAbilityRects` and `drawAbilityColumn`
   * all agree to the pixel. Writes into `out` and returns the row count.
   */
  private abilityGeom(size: number, out: AbilityRect[]): number {
    // Compact/narrow layout: the column is not painted (see render), so it has
    // no hit rectangles either — debugAbilityRects() stays exact everywhere.
    if (this.compactAt(size)) return 0;
    // Touch mode hides the column too (the on-screen pads own the actions,
    // see render). Report no rects there either, so hitAbility() can never
    // fire an invisible chip under the pads and debugAbilityRects() stays
    // exactly what was painted. Harness pages without body.touch are untouched.
    if (typeof document !== 'undefined' && document.body.classList.contains('touch')) return 0;
    const keeper = HUMAN.role === 'keeper';
    const specs = keeper ? KEEPER_ABILITIES : STRIKER_ABILITIES;
    const n = specs.length;
    const s = size;
    const w = 122 * s;
    const h = 30 * s;
    const gap = 6 * s;
    const skew = 8 * s;
    const right = this.w - 18 * s;
    const x = right - w - skew;
    const y0 = this.h - 72 * s - (n * h + (n - 1) * gap);
    for (let i = 0; i < n; i++) {
      let r = out[i];
      if (!r) {
        r = { action: 'shoot', x: 0, y: 0, w: 0, h: 0, skew: 0 };
        out[i] = r;
      }
      r.action = specs[i]!.action;
      r.x = x;
      r.y = y0 + i * (h + gap);
      r.w = w;
      r.h = h;
      r.skew = skew;
    }
    return n;
  }

  /** Chip rectangles for the CURRENT role, in CSS pixels. Used by the pointer
   *  hit test so the on-screen buttons can be clicked, not just read. */
  abilityRects(size: number): { action: AbilityAction; x: number; y: number; w: number; h: number; skew: number }[] {
    const out: AbilityRect[] = [];
    const n = this.abilityGeom(size, out);
    return out.slice(0, n);
  }

  /** Test hook: the chips as drawn right now (CSS px). */
  debugAbilityRects() { return this.abilityRects(this.scale); }

  /** Which on-screen ability chip is under this CSS-space point (or null). */
  hitAbility(cssX: number, cssY: number): AbilityAction | null {
    for (const r of this.abilityRects(this.scale)) {
      // the chip is a parallelogram: shift x by the skew at the top edge
      const slant = r.skew * (1 - clamp01((cssY - r.y) / r.h));
      if (cssX >= r.x + slant && cssX <= r.x + r.w + slant && cssY >= r.y && cssY <= r.y + r.h) return r.action;
    }
    return null;
  }

  /**
   * Ability column — bottom-right, stacked along Y. The rows switch on
   * HUMAN.role: the striker gets the shooting kit (SHOOT/PASS/LOB/FLICK/JUMP/
   * TACKLE/DODGE/SPRINT), the keeper the save kit (PUNCH/THROW/JUMP/DIVE L/
   * DIVE R). Ready chips are a two-tone green plate with an ice keyline, a
   * keycap and a slow sheen; reloading chips are charcoal with a gold sweep
   * climbing to the top; SHOOT fills hot orange while charging; DODGE burns
   * gold while the shield is live. Geometry comes from `abilityGeom`, the same
   * numbers `debugAbilityRects()` reports.
   */
  private drawAbilityColumn(st: HudState, s: number, t: number): void {
    const g = this.g;
    const p = st.player;
    const keeper = HUMAN.role === 'keeper';
    const specs = keeper ? KEEPER_ABILITIES : STRIKER_ABILITIES;
    const n = this.abilityGeom(s, this.abBuf);
    const keyH = 17 * s;

    for (let i = 0; i < n; i++) {
      const r = this.abBuf[i]!;
      const spec = specs[i]!;
      const x = r.x, y = r.y, w = r.w, h = r.h, skew = r.skew;

      let ready = 1;
      let active = 0;
      let charging = false;
      switch (spec.action) {
        case 'shoot':
          charging = p.charging;
          ready = p.charging ? clamp01(p.charge) : 1;
          break;
        case 'jump': ready = readyOrOne(p.jumpReady); break;
        case 'tackle': ready = readyOrOne(p.tackleReady); break;
        case 'dodge':
          ready = readyOrOne(p.dodgeReady);
          active = readyOrOne(p.dodgeActive);
          break;
        case 'sprint': ready = readyOrOne(p.sprintReady); break;
        case 'punch': ready = readyOrOne(p.punchReady); break;
        case 'throw': ready = readyOrOne(p.throwReady); break;
        default: break;
      }
      const full = ready >= 0.999;
      const live = full && !charging;
      const glow = active > 0;
      const hot = charging && full;
      const inkLabel = live || glow || hot;

      // Hard shadow.
      g.save();
      g.translate(0, 2.0 * s);
      this.slantPath(x, y, w, h, skew);
      g.fillStyle = 'rgba(3,5,9,0.38)';
      g.fill();
      g.restore();

      // Ink halo + charcoal base.
      g.save();
      g.lineJoin = 'miter';
      this.slantPath(x, y, w, h, skew);
      g.strokeStyle = INK;
      g.lineWidth = 4.6 * s;
      g.stroke();
      g.fillStyle = '#101720';
      g.fill();
      g.restore();

      // Fill layer, clipped to the chip body.
      g.save();
      this.slantPath(x, y, w, h, skew);
      g.clip();
      if (live) {
        // Two-tone green + diagonal gloss + slow periodic sheen.
        g.fillStyle = glow ? '#c48800' : '#14934a';
        g.fillRect(x - 2 * s, y - 2 * s, w + skew + 4 * s, h + 4 * s);
        g.fillStyle = glow ? '#ffd23f' : '#3bd96f';
        g.fillRect(x - 2 * s, y - 2 * s, w + skew + 4 * s, h * 0.52);
        g.fillStyle = glow ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.17)';
        g.beginPath();
        g.moveTo(x + w * 0.30, y - 2 * s);
        g.lineTo(x + w * 0.46, y - 2 * s);
        g.lineTo(x + w * 0.34, y + h + 2 * s);
        g.lineTo(x + w * 0.18, y + h + 2 * s);
        g.closePath();
        g.fill();
        const sheen = (t * 0.42 + i * 0.17) % 1;
        if (sheen < 0.3 && !glow) {
          const u = sheen / 0.3;
          const sx0 = x + (w + skew) * (u * 1.35 - 0.35);
          g.fillStyle = 'rgba(255,255,255,0.24)';
          g.beginPath();
          g.moveTo(sx0, y - 2 * s);
          g.lineTo(sx0 + 16 * s, y - 2 * s);
          g.lineTo(sx0 + 8 * s, y + h + 2 * s);
          g.lineTo(sx0 - 8 * s, y + h + 2 * s);
          g.closePath();
          g.fill();
        }
      } else if (ready > 0.002) {
        // Reload (gold) / charge (hot orange) sweep climbs from the bottom.
        const fh = h * ready;
        const fy = y + h - fh;
        g.fillStyle = charging ? '#e9601f' : '#c98a00';
        g.fillRect(x - 2 * s, fy, w + skew + 4 * s, fh + 2 * s);
        g.fillStyle = charging ? '#ffab4a' : '#ffd75a';
        g.fillRect(x - 2 * s, fy, w + skew + 4 * s, Math.min(fh, h * 0.42));
        g.fillStyle = charging ? '#fff0d6' : '#fff3c4';
        g.fillRect(x - 2 * s, fy - 1 * s, w + skew + 4 * s, 2.2 * s);
      }
      // Top gloss inside the chip.
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(x - 2 * s, y - 2 * s, w + skew + 4 * s, h * 0.34);
      g.restore();

      // Keyline.
      g.save();
      g.lineJoin = 'miter';
      this.slantPath(x, y, w, h, skew);
      g.strokeStyle = glow || hot ? GOLD : live ? ICE : 'rgba(160,205,255,0.42)';
      g.lineWidth = (live || glow || hot ? 2.0 : 1.4) * s;
      g.stroke();
      g.restore();

      // Ready / active pulse: cheap expanded keyline, no shadowBlur.
      if (live || glow) {
        const gp = 0.5 + 0.5 * Math.sin(t * 3.4 + i * 0.9);
        g.save();
        g.globalAlpha = g.globalAlpha * ((glow ? 0.40 : 0.14) + (glow ? 0.38 : 0.18) * gp);
        g.strokeStyle = glow ? GOLD : ICE_DIM;
        g.lineWidth = 2.8 * s;
        g.lineJoin = 'miter';
        this.slantPath(x - 2.2 * s, y - 2.2 * s, w + 4.4 * s, h + 4.4 * s, skew);
        g.stroke();
        g.restore();
      }

      // Label (pixel face): ink on ready/active plates, paper + ink halo while reloading.
      this.text(spec.label, x + 11 * s, y + h * 0.66, {
        size: 12 * s, weight: 800, align: 'left', tracking: 0.7 * s, font: 'display',
        fill: inkLabel ? '#05130b' : PAPER, inkWidth: inkLabel ? 0 : 2.8 * s,
      });

      // Keycap: tactile legend on the right of the chip.
      const kw = this.keyWidth(spec.key, keyH, s);
      const kx = x + w - 8 * s - kw;
      const ky = y + (h - keyH) / 2;
      this.keycap(kx, ky, keyH, spec.key, s, live || glow || hot ? 'gold' : 'dim');

      // Live dodge: a bright remaining-time bar along the bottom edge.
      if (glow) {
        g.save();
        g.fillStyle = '#fff3c4';
        g.fillRect(x + 2 * s, y + h - 3.8 * s, (w + skew - 4 * s) * clamp01(active), 2.2 * s);
        g.restore();
      }
    }
  }

  // ── Radar ─────────────────────────────────────────────────────────────────

  /** Top-right radar plate. On narrow viewports it drops below the score bug
   *  and the brand plate is hidden, so the three top instruments never collide. */
  private topRightLayout(s: number): LayoutRect {
    const w = MAP_W * s;
    const h = MAP_H * s;
    const compact = this.compactAt(s);
    return {
      x: this.w - w - 14 * s,
      y: compact ? (12 + 96 + 8) * s : 12 * s,
      w,
      h,
      compact,
    };
  }

  private drawMinimap(st: HudState, s: number, t: number, dt: number): void {
    // Compact touch: a 104×72 corner widget instead of the full radar (the
    // full one covered the far goal and the PAUSE pad at 390 px).
    if (this.touchCompactAt(st)) {
      this.drawMiniRadar(st, t);
      return;
    }
    const g = this.g;
    const L = this.topRightLayout(s);
    const x = L.x, y = L.y, pw = L.w, ph = L.h;
    this.plate(x, y, pw, ph, s, PANEL, RIM);

    // Header + hairline. Inset from the slanted left edge so the label never
    // touches the plate's ink corner.
    this.text('RADAR', x + 22 * s, y + 16.5 * s, {
      size: 9 * s, weight: 800, fill: GOLD, tracking: 2.4 * s,
    });
    g.save();
    g.fillStyle = 'rgba(160,205,255,0.22)';
    g.fillRect(x + 21 * s, y + 21.5 * s, pw - 42 * s, 1 * s);
    g.restore();

    const pitchX = x + 14 * s;
    const pitchY = y + 28 * s;
    const pitchW = pw - 28 * s;
    const pitchH = ph - 41 * s;
    const halfL = CONFIG.pitch.length / 2;
    const halfW = CONFIG.pitch.width / 2;
    const sxScale = pitchW / (halfL * 2);
    const syScale = pitchH / (halfW * 2);
    const mapX = (wx: number): number => pitchX + ((clamp(wx, -halfL, halfL) + halfL) / (halfL * 2)) * pitchW;
    const mapY = (wz: number): number => pitchY + ((clamp(wz, -halfW, halfW) + halfW) / (halfW * 2)) * pitchH;

    // Locate the human early: the view cone and the dot both need it.
    let youX = 0, youZ = 0, hasYou = false;
    for (let i = 0; i < st.players.length; i++) {
      const pl = st.players[i]!;
      if (pl.isYou) { youX = pl.x; youZ = pl.z; hasYou = true; break; }
    }

    // ── pitch surface, markings, cone (clipped to the pitch) ────────────────
    g.save();
    g.beginPath();
    g.rect(pitchX, pitchY, pitchW, pitchH);
    g.clip();

    g.fillStyle = '#0c1720';
    g.fillRect(pitchX, pitchY, pitchW, pitchH);
    g.fillStyle = 'rgba(142,203,255,0.055)';
    for (let i = 0; i < 7; i += 2) g.fillRect(pitchX + (i / 7) * pitchW, pitchY, pitchW / 7, pitchH);

    g.strokeStyle = 'rgba(191,228,255,0.58)';
    g.lineWidth = 1.1 * s;
    g.strokeRect(pitchX, pitchY, pitchW, pitchH);
    // Halfway line + centre circle + spot.
    g.beginPath();
    g.moveTo(pitchX + pitchW / 2, pitchY);
    g.lineTo(pitchX + pitchW / 2, pitchY + pitchH);
    g.stroke();
    g.beginPath();
    g.ellipse(pitchX + pitchW / 2, pitchY + pitchH / 2, 9 * sxScale, 9 * syScale, 0, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(191,228,255,0.6)';
    g.beginPath();
    g.arc(pitchX + pitchW / 2, pitchY + pitchH / 2, 1.5 * s, 0, Math.PI * 2);
    g.fill();

    // Penalty areas + goal areas + penalty spots.
    g.strokeStyle = 'rgba(191,228,255,0.38)';
    g.lineWidth = 0.9 * s;
    const pbDepth = 16 * sxScale;
    const pbHalf = 20 * syScale;
    g.strokeRect(pitchX, pitchY + pitchH / 2 - pbHalf, pbDepth, pbHalf * 2);
    g.strokeRect(pitchX + pitchW - pbDepth, pitchY + pitchH / 2 - pbHalf, pbDepth, pbHalf * 2);
    const sixD = 9 * sxScale;
    const sixH = 11 * syScale;
    g.strokeRect(pitchX, pitchY + pitchH / 2 - sixH, sixD, sixH * 2);
    g.strokeRect(pitchX + pitchW - sixD, pitchY + pitchH / 2 - sixH, sixD, sixH * 2);
    g.fillStyle = 'rgba(191,228,255,0.5)';
    g.beginPath();
    g.arc(pitchX + 11 * sxScale, pitchY + pitchH / 2, 1.2 * s, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(pitchX + pitchW - 11 * sxScale, pitchY + pitchH / 2, 1.2 * s, 0, Math.PI * 2);
    g.fill();

    // Goal mouths (gold) + attacking chevron on the right-hand goal.
    g.strokeStyle = GOLD;
    g.lineWidth = 2.6 * s;
    g.lineCap = 'round';
    const gz = (CONFIG.pitch.goalWidth / 2) * syScale;
    g.beginPath();
    g.moveTo(pitchX, pitchY + pitchH / 2 - gz);
    g.lineTo(pitchX, pitchY + pitchH / 2 + gz);
    g.stroke();
    g.beginPath();
    g.moveTo(pitchX + pitchW, pitchY + pitchH / 2 - gz);
    g.lineTo(pitchX + pitchW, pitchY + pitchH / 2 + gz);
    g.stroke();
    const ax = pitchX + pitchW - 9 * s;
    const ay = pitchY + pitchH / 2;
    g.save();
    g.globalAlpha = g.globalAlpha * (0.68 + 0.32 * Math.sin(t * 4));
    g.fillStyle = GOLD;
    g.beginPath();
    g.moveTo(ax, ay - 5.5 * s);
    g.lineTo(ax + 8 * s, ay);
    g.lineTo(ax, ay + 5.5 * s);
    g.closePath();
    g.fill();
    g.restore();

    // View cone: follows the human's running direction (towards the attacking
    // goal at kickoff / while standing still). Mapped into radar space.
    if (hasYou) {
      if (st.phase === 'countdown') {
        this.mapDirX = 1;
        this.mapDirZ = 0;
        this.mapHasYou = false;
      } else if (this.mapHasYou) {
        const mx = youX - this.mapPrevX;
        const mz = youZ - this.mapPrevZ;
        if (mx * mx + mz * mz > 0.0009) {
          let vx = mx * sxScale;
          let vz = mz * syScale;
          const l = Math.hypot(vx, vz) || 1;
          vx /= l; vz /= l;
          const k = dt > 0 ? 1 - Math.exp(-9 * dt) : 1;
          this.mapDirX += (vx - this.mapDirX) * k;
          this.mapDirZ += (vz - this.mapDirZ) * k;
        }
      }
      this.mapPrevX = youX;
      this.mapPrevZ = youZ;
      this.mapHasYou = true;
      const dl = Math.hypot(this.mapDirX, this.mapDirZ) || 1;
      const ux = this.mapDirX / dl;
      const uz = this.mapDirZ / dl;
      const cxp = mapX(youX);
      const cyp = mapY(youZ);
      const rad = 30 * s;
      const spread = 0.44;
      const cos = Math.cos(spread);
      const sin = Math.sin(spread);
      const p1x = cxp + rad * (ux * cos - uz * sin);
      const p1y = cyp + rad * (ux * sin + uz * cos);
      const p2x = cxp + rad * (ux * cos + uz * sin);
      const p2y = cyp + rad * (-ux * sin + uz * cos);
      g.save();
      g.fillStyle = 'rgba(142,203,255,0.16)';
      g.beginPath();
      g.moveTo(cxp, cyp);
      g.lineTo(p1x, p1y);
      g.lineTo(p2x, p2y);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(142,203,255,0.28)';
      g.lineWidth = 1 * s;
      g.beginPath();
      g.moveTo(cxp, cyp);
      g.lineTo(p1x, p1y);
      g.moveTo(cxp, cyp);
      g.lineTo(p2x, p2y);
      g.stroke();
      g.restore();
    }
    g.restore(); // pitch clip

    // ── players & ball (unclipped so dots at the byline stay whole) ─────────
    let youHasBall = false;
    for (let i = 0; i < st.players.length; i++) {
      const pl = st.players[i]!;
      if (pl.isYou) { youHasBall = pl.hasBall; continue; }
      const dx = mapX(pl.x);
      const dy = mapY(pl.z);
      g.save();
      if (pl.hasBall) {
        g.beginPath();
        g.arc(dx, dy, 7 * s, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255,194,30,0.8)';
        g.lineWidth = 1.6 * s;
        g.stroke();
      }
      g.beginPath();
      g.arc(dx, dy, 3.6 * s, 0, Math.PI * 2);
      g.fillStyle = pl.team === 0 ? BLUE : RED;
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.5 * s;
      g.stroke();
      g.beginPath();
      g.arc(dx - 1 * s, dy - 1.1 * s, 1.05 * s, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,255,255,0.68)';
      g.fill();
      g.restore();
    }
    if (hasYou) {
      const dx = mapX(youX);
      const dy = mapY(youZ);
      g.save();
      if (youHasBall) {
        g.beginPath();
        g.arc(dx, dy, 9.6 * s, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255,194,30,0.6)';
        g.lineWidth = 1.5 * s;
        g.stroke();
      }
      g.beginPath();
      g.arc(dx, dy, 7.4 * s, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(7,9,13,0.72)';
      g.lineWidth = 3.6 * s;
      g.stroke();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.8 * s;
      g.stroke();
      g.beginPath();
      g.arc(dx, dy, 4.3 * s, 0, Math.PI * 2);
      g.fillStyle = '#ffffff';
      g.fill();
      g.strokeStyle = BLUE;
      g.lineWidth = 2.2 * s;
      g.stroke();
      g.beginPath();
      g.arc(dx, dy, 1.5 * s, 0, Math.PI * 2);
      g.fillStyle = BLUE;
      g.fill();
      g.restore();
    }

    // Ball: gold core with a two-step glow + pulse ring.
    const bx = mapX(st.ball.x);
    const by = mapY(st.ball.z);
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    g.save();
    g.fillStyle = 'rgba(255,194,30,0.16)';
    g.beginPath();
    g.arc(bx, by, (9 + 3 * pulse) * s, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,194,30,0.30)';
    g.beginPath();
    g.arc(bx, by, (5.6 + 1.4 * pulse) * s, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(bx, by, 3.2 * s, 0, Math.PI * 2);
    g.fillStyle = GOLD;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1.4 * s;
    g.stroke();
    g.beginPath();
    g.arc(bx - 0.9 * s, by - 0.9 * s, 0.9 * s, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fill();
    g.restore();
  }

  /**
   * Compact-touch radar, 104×72 CSS px: the full radar's read (pitch, goal
   * mouths, penalty areas, players, YOU, ball) repacked into a corner widget
   * under the PAUSE pad — clear of the pads (top:132px + 46px in the
   * compact-touch CSS), the score bug and the far goal. Kept in CSS pixels so
   * the tiny labels and dots stay legible; the full radar is untouched on
   * desktop and larger touch layouts.
   */
  private drawMiniRadar(st: HudState, t: number): void {
    const g = this.g;
    const pw = 104;
    const ph = 72;
    const x = this.w - 16 - pw;
    const y = 188; // 10px below the 46px CAM/PAUSE row at top:132px
    this.plate(x, y, pw, ph, 0.62, PANEL, RIM);

    this.text('RADAR', x + 11, y + 12, {
      size: 8, weight: 800, fill: GOLD, tracking: 1.3,
    });
    g.save();
    g.fillStyle = 'rgba(160,205,255,0.22)';
    g.fillRect(x + 10, y + 16, pw - 20, 1);
    g.restore();

    const pitchX = x + 9;
    const pitchY = y + 19;
    const pitchW = pw - 18;
    const pitchH = ph - 27;
    const halfL = CONFIG.pitch.length / 2;
    const halfW = CONFIG.pitch.width / 2;
    const sxScale = pitchW / (halfL * 2);
    const syScale = pitchH / (halfW * 2);
    const mapX = (wx: number): number => pitchX + ((clamp(wx, -halfL, halfL) + halfL) / (halfL * 2)) * pitchW;
    const mapY = (wz: number): number => pitchY + ((clamp(wz, -halfW, halfW) + halfW) / (halfW * 2)) * pitchH;

    // Pitch surface + markings, clipped to the pitch.
    g.save();
    g.beginPath();
    g.rect(pitchX, pitchY, pitchW, pitchH);
    g.clip();
    g.fillStyle = '#0c1720';
    g.fillRect(pitchX, pitchY, pitchW, pitchH);
    g.fillStyle = 'rgba(142,203,255,0.055)';
    for (let i = 0; i < 7; i += 2) g.fillRect(pitchX + (i / 7) * pitchW, pitchY, pitchW / 7, pitchH);
    g.strokeStyle = 'rgba(191,228,255,0.58)';
    g.lineWidth = 1;
    g.strokeRect(pitchX, pitchY, pitchW, pitchH);
    g.beginPath();
    g.moveTo(pitchX + pitchW / 2, pitchY);
    g.lineTo(pitchX + pitchW / 2, pitchY + pitchH);
    g.stroke();
    g.beginPath();
    g.ellipse(pitchX + pitchW / 2, pitchY + pitchH / 2, 9 * sxScale, 9 * syScale, 0, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = 'rgba(191,228,255,0.6)';
    g.beginPath();
    g.arc(pitchX + pitchW / 2, pitchY + pitchH / 2, 1.2, 0, Math.PI * 2);
    g.fill();
    // Penalty areas only — six-yard boxes would turn to mush at 104 px.
    g.strokeStyle = 'rgba(191,228,255,0.38)';
    g.lineWidth = 0.9;
    const pbDepth = 16 * sxScale;
    const pbHalf = 20 * syScale;
    g.strokeRect(pitchX, pitchY + pitchH / 2 - pbHalf, pbDepth, pbHalf * 2);
    g.strokeRect(pitchX + pitchW - pbDepth, pitchY + pitchH / 2 - pbHalf, pbDepth, pbHalf * 2);
    // Goal mouths (gold), same cue as the full radar.
    g.strokeStyle = GOLD;
    g.lineWidth = 2;
    g.lineCap = 'round';
    const gz = (CONFIG.pitch.goalWidth / 2) * syScale;
    g.beginPath();
    g.moveTo(pitchX, pitchY + pitchH / 2 - gz);
    g.lineTo(pitchX, pitchY + pitchH / 2 + gz);
    g.moveTo(pitchX + pitchW, pitchY + pitchH / 2 - gz);
    g.lineTo(pitchX + pitchW, pitchY + pitchH / 2 + gz);
    g.stroke();
    g.restore();

    // Players, then YOU, then the ball (same paint order as the full radar).
    let youX = 0, youZ = 0, hasYou = false, youHasBall = false;
    for (let i = 0; i < st.players.length; i++) {
      const pl = st.players[i]!;
      if (pl.isYou) { youX = pl.x; youZ = pl.z; hasYou = true; youHasBall = pl.hasBall; continue; }
      const dx = mapX(pl.x);
      const dy = mapY(pl.z);
      g.save();
      if (pl.hasBall) {
        g.beginPath();
        g.arc(dx, dy, 5, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255,194,30,0.8)';
        g.lineWidth = 1.3;
        g.stroke();
      }
      g.beginPath();
      g.arc(dx, dy, 2.6, 0, Math.PI * 2);
      g.fillStyle = pl.team === 0 ? BLUE : RED;
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.1;
      g.stroke();
      g.restore();
    }
    if (hasYou) {
      const dx = mapX(youX);
      const dy = mapY(youZ);
      g.save();
      if (youHasBall) {
        g.beginPath();
        g.arc(dx, dy, 6.2, 0, Math.PI * 2);
        g.strokeStyle = 'rgba(255,194,30,0.7)';
        g.lineWidth = 1.3;
        g.stroke();
      }
      g.beginPath();
      g.arc(dx, dy, 4.6, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(7,9,13,0.72)';
      g.lineWidth = 2.8;
      g.stroke();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.5;
      g.stroke();
      g.beginPath();
      g.arc(dx, dy, 2.7, 0, Math.PI * 2);
      g.fillStyle = '#ffffff';
      g.fill();
      g.strokeStyle = BLUE;
      g.lineWidth = 1.6;
      g.stroke();
      g.restore();
    }
    const bx = mapX(st.ball.x);
    const by = mapY(st.ball.z);
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    g.save();
    g.fillStyle = 'rgba(255,194,30,0.20)';
    g.beginPath();
    g.arc(bx, by, 5.5 + 1.6 * pulse, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(bx, by, 2.3, 0, Math.PI * 2);
    g.fillStyle = GOLD;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1.1;
    g.stroke();
    g.restore();
  }

  // ── Projected name tags ───────────────────────────────────────────────────

  private drawMarkers(markers: HudMarker[], s: number, t: number): void {
    const g = this.g;
    void t;
    for (let mi = 0; mi < markers.length; mi++) {
      const m = markers[mi]!;
      const isYou = !!m.you;
      const tone = m.tone === 'blue' ? BLUE : m.tone === 'red' ? RED : GOLD;
      const toneHi = m.tone === 'blue' ? BLUE_HI : m.tone === 'red' ? RED_HI : GOLD_HI;
      const accent = isYou ? GOLD : tone;
      const accentHi = isYou ? GOLD_HI : toneHi;

      // Ball carrier: gold corner brackets around the projected player point.
      if (m.ball) {
        const half = 20 * s;
        const len = 8 * s;
        g.save();
        g.lineJoin = 'miter';
        g.lineCap = 'butt';
        for (let pass = 0; pass < 2; pass++) {
          g.strokeStyle = pass === 0 ? INK : GOLD;
          g.lineWidth = (pass === 0 ? 5.2 : 2.2) * s;
          g.beginPath();
          for (let c = 0; c < 8; c += 2) {
            const dx = CORNERS[c]!;
            const dy = CORNERS[c + 1]!;
            const px = m.x + dx * half;
            const py = m.y + dy * half;
            g.moveTo(px - dx * len, py);
            g.lineTo(px, py);
            g.lineTo(px, py - dy * len);
          }
          g.stroke();
        }
        g.restore();
      }

      // Tag geometry: dark backing pill so names read over snow, trees and sky.
      const tagFont: 'body' | 'display' = isYou ? 'display' : 'body';
      const tagSize = (isYou ? 11.5 : 12) * s;
      const tagTrack = isYou ? 1.3 * s : 0.3 * s;
      const tw = this.measure(m.label, tagSize, 800, tagFont, tagTrack);
      const pillH = (isYou ? 21 : 20) * s;
      const accentW = isYou ? 0 : 4.5 * s;
      const padL = (isYou ? 10 : 8) * s + accentW;
      const padR = (isYou ? 10 : 9) * s;
      const pillW = tw + padL + padR;
      const pillX = clamp(m.x - pillW / 2, 5 * s, this.w - pillW - 5 * s);
      const pillY = m.y - 14 * s - pillH;
      const tipX = clamp(m.x, pillX + 9 * s, pillX + pillW - 9 * s);

      // Pointer tail from the pill to the player.
      g.save();
      g.lineJoin = 'miter';
      g.beginPath();
      g.moveTo(tipX - 5.5 * s, m.y - 14 * s);
      g.lineTo(tipX + 5.5 * s, m.y - 14 * s);
      g.lineTo(tipX, m.y - 4 * s);
      g.closePath();
      g.strokeStyle = INK;
      g.lineWidth = 3.0 * s;
      g.stroke();
      g.fillStyle = isYou ? GOLD : accent;
      g.fill();
      g.restore();

      // Pill body.
      g.save();
      this.roundPath(pillX, pillY + 1.6 * s, pillW, pillH, pillH * 0.5);
      g.fillStyle = 'rgba(3,5,9,0.5)';
      g.fill();
      this.roundPath(pillX, pillY, pillW, pillH, pillH * 0.5);
      g.lineJoin = 'round';
      g.strokeStyle = INK;
      g.lineWidth = 4.2 * s;
      g.stroke();
      g.fillStyle = isYou ? GOLD : 'rgba(9,13,19,0.9)';
      g.fill();
      // Gloss on the top half.
      g.save();
      this.roundPath(pillX, pillY, pillW, pillH, pillH * 0.5);
      g.clip();
      g.fillStyle = isYou ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.07)';
      g.fillRect(pillX, pillY, pillW, pillH * 0.5);
      g.restore();
      // Keyline: ink on the gold YOU plate, team accent (or gold for the ball
      // carrier) on the charcoal plates.
      this.roundPath(pillX, pillY, pillW, pillH, pillH * 0.5);
      g.strokeStyle = isYou ? 'rgba(7,9,13,0.92)' : (m.ball ? GOLD : accent);
      g.lineWidth = (isYou ? 1.8 : 1.5) * s;
      g.stroke();
      // Team colour accent bar on the left of opponent/team-mate pills.
      if (!isYou) {
        const bw = 3.4 * s;
        this.roundPath(pillX + 5.5 * s, pillY + 4.6 * s, bw, pillH - 9.2 * s, bw * 0.5);
        g.fillStyle = accentHi;
        g.fill();
      }
      g.restore();

      // Name.
      this.text(m.label, pillX + padL, pillY + pillH * (isYou ? 0.70 : 0.72), {
        size: tagSize, weight: 800, fill: isYou ? INK : PAPER, align: 'left',
        tracking: tagTrack, font: tagFont,
      });
    }
  }

  // ── Centre screens ────────────────────────────────────────────────────────

  private drawCountdown(st: HudState, s: number): void {
    const g = this.g;
    const cx = this.w / 2;
    // Sits below the controls ribbon (which ends at ~172*s) so the two never
    // overlap during the kickoff countdown. The phase is already named in the
    // brand pill, so the numeral carries the screen on its own.
    const cy = this.h * 0.32;
    const nRaw = Math.ceil(st.countdownT);
    const n = clamp(nRaw, 1, 3);
    const sinceChange = clamp01(nRaw - st.countdownT);
    const pop = 1 + Math.max(0, 1 - sinceChange * 3.2) * 0.20;

    // Numeral: pixel face, ink halo + hard shadow, popping on each beat.
    this.text(String(n), cx, cy + 30 * s, {
      size: 116 * s * pop, weight: 800, fill: GOLD, align: 'center', font: 'display',
      inkWidth: 11 * s, shadow: 4 * s, tracking: 1 * s,
    });
    // Slanted gold underline.
    const barW = 190 * s * (0.9 + 0.1 * pop);
    const barX = cx - barW / 2;
    const barY = cy + 46 * s;
    g.save();
    g.lineJoin = 'miter';
    this.slantPath(barX, barY, barW, 7 * s, 8 * s);
    g.strokeStyle = INK;
    g.lineWidth = 4.2 * s;
    g.stroke();
    g.fillStyle = GOLD;
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(barX + 8 * s, barY + 1.2 * s, barW - 14 * s, 1.8 * s);
    g.restore();
    // GET READY pill.
    const gr = 'GET READY';
    const grSize = 12.5 * s;
    const grTrack = 4 * s;
    const grW = this.measure(gr, grSize, 800, 'display', grTrack);
    const pillW = grW + 46 * s;
    const pillH = 24 * s;
    const pillX = cx - pillW / 2;
    const pillY = cy + 60 * s;
    this.drawPill(pillX, pillY, pillW, pillH, s, PANEL_SOFT, RIM_SOFT, 2.6);
    this.diamond(pillX + 13 * s, pillY + pillH / 2, 2.6 * s, GOLD);
    this.diamond(pillX + pillW - 13 * s, pillY + pillH / 2, 2.6 * s, GOLD);
    this.text(gr, cx, pillY + pillH * 0.68, {
      size: grSize, weight: 800, fill: PAPER, align: 'center', tracking: grTrack, font: 'display',
    });
  }

  private drawGoal(st: HudState, s: number, t: number): void {
    const g = this.g;
    const grow = 0.86 + 0.14 * this.goalAnim;
    const pulse = 1 + Math.sin(t * 10) * 0.018 * this.goalAnim;
    const pw = Math.min(384 * s * grow * pulse, this.w - 28 * s);
    const ph = 100 * s * grow;
    // Kept left of the action so the scorer / goalkeeper stay visible.
    const cx = clamp(this.w / 2 - 248 * s, 14 * s + pw / 2, this.w - 14 * s - pw / 2);
    const cy = this.h * 0.60;
    const px = cx - pw / 2;
    const py = cy - ph / 2;

    // Gold banner plate with ink side slashes.
    this.plate(px, py, pw, ph, s, GOLD, INK);
    g.save();
    this.slantPath(px, py, pw, ph, Math.min(16 * s, ph * 0.24));
    g.clip();
    g.fillStyle = INK;
    g.beginPath();
    g.moveTo(px + 8 * s, py - 2 * s);
    g.lineTo(px + 22 * s, py - 2 * s);
    g.lineTo(px + 8 * s, py + ph + 2 * s);
    g.lineTo(px - 6 * s, py + ph + 2 * s);
    g.closePath();
    g.fill();
    g.beginPath();
    g.moveTo(px + pw - 8 * s, py - 2 * s);
    g.lineTo(px + pw - 22 * s, py - 2 * s);
    g.lineTo(px + pw - 8 * s, py + ph + 2 * s);
    g.lineTo(px + pw + 6 * s, py + ph + 2 * s);
    g.closePath();
    g.fill();
    g.restore();

    this.text('GOAL!', cx, py + ph * 0.73, {
      size: 58 * s * grow * pulse, weight: 800, fill: INK, align: 'center', font: 'display',
      tracking: 2.5 * s, skew: -0.04, shadow: 0,
    });

    // Scorer strip.
    const scorerText = st.scorerName || st.lastEvent;
    let bottom = py + ph;
    if (scorerText) {
      const sw = Math.min(348 * s, this.w - 28 * s);
      const sh = 32 * s;
      const sx = cx - sw / 2;
      const sy = bottom + 10 * s;
      this.plate(sx, sy, sw, sh, s, PANEL, RIM);
      g.save();
      g.fillStyle = GOLD;
      g.fillRect(sx + 12 * s, sy + sh / 2 - 1.2 * s, 12 * s, 2.4 * s);
      g.fillRect(sx + sw - 24 * s, sy + sh / 2 - 1.2 * s, 12 * s, 2.4 * s);
      g.restore();
      this.text(scorerText, cx, sy + sh * 0.68, {
        size: 15 * s, weight: 700, fill: PAPER, align: 'center', tracking: 1.2 * s,
      });
      bottom = sy + sh;
    }

    // Pink heartbeat strip (pulse) under the scorer.
    const ew = Math.min(430 * s, this.w - 28 * s);
    const eh = 38 * s;
    const ex = cx - ew / 2;
    const ey = bottom + 11 * s;
    const ecy = ey + eh / 2;
    this.plate(ex, ey, ew, eh, s, PANEL_DEEP, 'rgba(255,93,162,0.85)');

    g.save();
    g.beginPath();
    g.rect(ex + 8 * s, ey + 3 * s, ew - 16 * s, eh - 6 * s);
    g.clip();
    const period = 120 * s;
    const speedPx = 170 * s;
    for (let p = 0; p < EKG_PASSES.length; p++) {
      const pass = EKG_PASSES[p]!;
      g.save();
      g.globalAlpha = g.globalAlpha * pass[2];
      g.strokeStyle = pass[0];
      g.lineWidth = pass[1] * s;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.beginPath();
      for (let xx = ex; xx <= ex + ew; xx += 4 * s) {
        const u = (((xx - ex + t * speedPx) % period) + period) % period / period;
        const yy = ecy + ekgOffset(u) * 17 * s;
        if (xx === ex) g.moveTo(xx, yy);
        else g.lineTo(xx, yy);
      }
      g.stroke();
      g.restore();
    }
    // Travelling bright dot riding the trace (its phase follows the same
    // x -> trace mapping the stroke above uses, so it sits on the waveform).
    const dotTravel = ((t * speedPx) % ew + ew) % ew;
    const dotX = ex + 8 * s + (dotTravel / ew) * Math.max(1, ew - 16 * s);
    const dotU = (((dotX - ex + t * speedPx) % period) + period) % period / period;
    g.beginPath();
    g.arc(dotX, ecy + ekgOffset(dotU) * 17 * s, 3.4 * s, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.restore();
  }

  private drawFinished(stats: HudStats, st: HudState, s: number, t: number): void {
    const g = this.g;
    const cx = this.w / 2;
    const cy = this.h * 0.5;
    // Dim the scene so the card owns the screen.
    g.save();
    g.fillStyle = 'rgba(4,7,12,0.52)';
    g.fillRect(0, 0, this.w, this.h);
    g.restore();

    const pw = Math.min(560 * s, this.w - 28 * s);
    const ph = Math.min(352 * s, this.h - 28 * s);
    const px = cx - pw / 2;
    const py = cy - ph / 2;
    this.plate(px, py, pw, ph, s, PANEL, GOLD);

    // Team colour side strips, clipped inside the plate.
    const skew = Math.min(16 * s, ph * 0.24);
    g.save();
    this.slantPath(px, py, pw, ph, skew);
    g.clip();
    g.fillStyle = BLUE;
    g.fillRect(px - 2 * s, py - 2 * s, 7 * s, ph + 4 * s);
    g.fillStyle = RED;
    g.fillRect(px + pw - 5 * s, py - 2 * s, 8 * s, ph + 4 * s);
    g.restore();

    // Title + result ribbon.
    this.text('FULL TIME', cx, py + 33 * s, {
      size: 14 * s, weight: 800, fill: GOLD, align: 'center', tracking: 5 * s,
      font: 'display', shadow: 1.4 * s,
    });
    const b = st.score[0] | 0;
    const r = st.score[1] | 0;
    const result = b > r ? 'VICTORY' : b < r ? 'DEFEAT' : 'DRAW';
    const resFill = result === 'VICTORY' ? GOLD : result === 'DEFEAT' ? RED : ICE;
    const resSize = 12 * s;
    const resTrack = 2.6 * s;
    const resW = this.measure(result, resSize, 800, 'display', resTrack) + 34 * s;
    const resH = 23 * s;
    const resX = cx - resW / 2;
    const resY = py + 43 * s;
    this.drawPill(resX, resY, resW, resH, s, resFill, INK, 2.6);
    this.text(result, cx, resY + resH * 0.69, {
      size: resSize, weight: 800, fill: INK, align: 'center', tracking: resTrack, font: 'display',
    });

    // Score row: blue left, red right (matches the in-match score bug).
    const scoreSize = 68 * s;
    this.text(String(b), cx - 88 * s, py + 128 * s, {
      size: scoreSize, weight: 800, fill: PAPER, align: 'center', font: 'display',
      inkWidth: 5.5 * s, shadow: 2.6 * s,
    });
    this.text('—', cx, py + 122 * s, {
      size: 34 * s, weight: 800, fill: MUTED, align: 'center', font: 'display',
    });
    this.text(String(r), cx + 88 * s, py + 128 * s, {
      size: scoreSize, weight: 800, fill: PAPER, align: 'center', font: 'display',
      inkWidth: 5.5 * s, shadow: 2.6 * s,
    });
    const labH = 19 * s;
    const labY = py + 142 * s;
    const blueLab = 'YOU · BLUE';
    const redLab = 'RED';
    const lbw = this.measure(blueLab, 9 * s, 800, 'body', 1.5 * s) + 20 * s;
    const lrw = this.measure(redLab, 9 * s, 800, 'body', 1.5 * s) + 20 * s;
    this.drawPill(cx - 88 * s - lbw / 2, labY, lbw, labH, s, BLUE_DEEP, 'rgba(255,255,255,0.6)', 2);
    this.text(blueLab, cx - 88 * s, labY + 12.7 * s, {
      size: 9 * s, weight: 800, fill: PAPER, align: 'center', tracking: 1.5 * s,
    });
    this.drawPill(cx + 88 * s - lrw / 2, labY, lrw, labH, s, RED_DEEP, 'rgba(255,255,255,0.6)', 2);
    this.text(redLab, cx + 88 * s, labY + 12.7 * s, {
      size: 9 * s, weight: 800, fill: PAPER, align: 'center', tracking: 1.5 * s,
    });

    // Gold rule with a centre diamond.
    g.save();
    g.strokeStyle = 'rgba(255,194,30,0.35)';
    g.lineWidth = 1.2 * s;
    g.beginPath();
    g.moveTo(px + pw * 0.13, py + 173 * s);
    g.lineTo(px + pw * 0.87, py + 173 * s);
    g.stroke();
    g.restore();
    this.diamond(cx, py + 173 * s, 4.2 * s, GOLD);

    // Stat cells: 2 x 2 rounded plates with muted caps and pixel values.
    const tableW = pw - 56 * s;
    const cellW = (tableW - 14 * s) / 2;
    const cellH = 36 * s;
    const x0 = cx - tableW / 2;
    const y0 = py + 188 * s;
    const labels = ['SHOTS', 'PASSES', 'TACKLES WON', 'SAVES'];
    const values = [stats.shots, stats.passes, stats.tacklesWon, stats.saves];
    for (let i = 0; i < 4; i++) {
      const col = i % 2;
      const row = i < 2 ? 0 : 1;
      const cellX = x0 + col * (cellW + 14 * s);
      const cellY = y0 + row * (cellH + 9 * s);
      g.save();
      this.roundPath(cellX, cellY, cellW, cellH, 6 * s);
      g.fillStyle = 'rgba(255,255,255,0.045)';
      g.fill();
      g.strokeStyle = 'rgba(160,205,255,0.2)';
      g.lineWidth = 1.1 * s;
      g.stroke();
      g.restore();
      this.text(labels[i]!, cellX + 13 * s, cellY + cellH * 0.62, {
        size: 9.5 * s, weight: 800, fill: MUTED, tracking: 1.5 * s,
      });
      this.text(String(values[i]!), cellX + cellW - 13 * s, cellY + cellH * 0.68, {
        size: 21 * s, weight: 800, fill: PAPER, align: 'right', font: 'display',
      });
    }

    // Footer: pulsing [ENTER] + PLAY AGAIN.
    const kh = 21 * s;
    const gap = 8 * s;
    const lfs = 13.5 * s;
    const ltrack = 2.4 * s;
    const kw = this.keyWidth('ENTER', kh, s);
    const lw = this.measure('PLAY AGAIN', lfs, 800, 'display', ltrack);
    const rowX = cx - (kw + gap + lw) / 2;
    const rowY = py + ph - 46 * s;
    g.save();
    g.globalAlpha = g.globalAlpha * (0.64 + 0.36 * Math.abs(Math.sin(t * 2.4)));
    this.keycap(rowX, rowY, kh, 'ENTER', s, 'gold');
    this.text('PLAY AGAIN', rowX + kw + gap, rowY + kh * 0.70, {
      size: lfs, weight: 800, fill: GOLD_HI, tracking: ltrack, font: 'display', shadow: 1.2 * s,
    });
    g.restore();
  }

  private drawMenu(st: HudState, s: number, t: number): void {
    const g = this.g;
    g.save();
    g.fillStyle = 'rgba(5,8,13,0.52)';
    g.fillRect(0, 0, this.w, this.h);
    g.restore();

    // Taller plate than the pre-keeper menu: the band above PLAY is now the
    // role picker, so title + controls + picker + PLAY all have to fit.
    const pw = Math.min(680 * s, this.w - 24 * s);
    const ph = Math.min(478 * s, this.h - 24 * s);
    const cx = this.w / 2;
    const cy = this.h * 0.5;
    const px = cx - pw / 2;
    const py = cy - ph / 2;
    this.plate(px, py, pw, ph, s, PANEL, GOLD);

    // Wordmark: white "INK" + gold "STRIKER" (the DOM menu's wordmark recipe).
    const titleSize = Math.min(78 * s, pw * 0.155);
    const titleTrack = 1.2 * s;
    const rawW = this.measure('INK STRIKER', titleSize, 800, 'display', titleTrack);
    const fit = Math.min(1, (pw * 0.84) / Math.max(1, rawW));
    const ts = titleSize * fit;
    const baseY = py + titleSize + 34 * s;
    const totalW = this.measure('INK STRIKER', ts, 800, 'display', titleTrack);
    const inkW = this.measure('INK ', ts, 800, 'display', titleTrack);
    const tx0 = cx - totalW / 2;
    this.text('INK', tx0, baseY, {
      size: ts, weight: 800, fill: PAPER, align: 'left', font: 'display',
      tracking: titleTrack, inkWidth: 6 * s, shadow: 3 * s,
    });
    this.text('STRIKER', tx0 + inkW, baseY, {
      size: ts, weight: 800, fill: GOLD, align: 'left', font: 'display',
      tracking: titleTrack, inkWidth: 6 * s, shadow: 3 * s,
    });
    this.text('snow soccer · first to the final whistle', cx, py + titleSize + 64 * s, {
      size: 15 * s, weight: 600, fill: MUTED, align: 'center',
    });

    g.save();
    g.fillStyle = GOLD;
    g.fillRect(cx - pw * 0.3, py + titleSize + 84 * s, pw * 0.6, 2 * s);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(cx - pw * 0.3, py + titleSize + 86 * s, pw * 0.6, 1 * s);
    g.restore();

    const left = ['W Run · S Back', 'A/D Turn', 'SHIFT Sprint', 'SPACE Dodge (shield)', 'LMB Kick (hold)'];
    const right = ['RMB Pass', 'Q Flick · F Lob', 'E Tackle (slide)', 'R Request Ball', 'Mouse Look · C Cam'];
    const colW = pw * 0.4;
    const colXs = [cx - colW - 10 * s, cx + 10 * s];
    const rowsY = py + titleSize + 112 * s;
    const lineH = 23 * s;
    for (let ci = 0; ci < 2; ci++) {
      const col = ci === 0 ? left : right;
      const lx = colXs[ci]!;
      for (let ri = 0; ri < col.length; ri++) {
        const ly = rowsY + ri * lineH;
        this.diamond(lx + 3 * s, ly - 4 * s, 2.8 * s, GOLD);
        this.text(col[ri]!, lx + 15 * s, ly, {
          size: 13.5 * s, weight: 600, fill: PAPER, align: 'left',
        });
      }
    }

    // Role picker: main.ts owns the 1/2 keys and calls setHuman(); the HUD only
    // reads HUMAN.role back and paints the active chip gold.
    const roleGeom = this.rolePickerRects(s);
    this.drawRolePicker(cx, roleGeom[0]!.y, 208 * s, 46 * s, s, t);

    const btnW = 210 * s, btnH = 42 * s, btnX = cx - btnW / 2, btnY = py + ph - 100 * s;
    this.plate(btnX, btnY, btnW, btnH, s, GOLD, INK);
    const plSize = 19 * s;
    const plTrack = 3 * s;
    const plW = this.measure('PLAY', plSize, 800, 'display', plTrack);
    const groupW = 11 * s + plW;
    const gx = cx - groupW / 2;
    g.save();
    g.fillStyle = INK;
    g.beginPath();
    g.moveTo(gx, btnY + btnH * 0.5 - 6 * s);
    g.lineTo(gx + 8 * s, btnY + btnH * 0.5);
    g.lineTo(gx, btnY + btnH * 0.5 + 6 * s);
    g.closePath();
    g.fill();
    g.restore();
    this.text('PLAY', gx + 11 * s, btnY + btnH * 0.69, {
      size: plSize, weight: 800, fill: INK, align: 'left', tracking: plTrack, font: 'display',
    });
    if ((t * 1.3) % 1 < 0.65) {
      this.text('PRESS ENTER OR CLICK TO PLAY', cx, py + ph - 40 * s, {
        size: 11.5 * s, weight: 800, fill: ICE, align: 'center', tracking: 2 * s,
      });
    }
    // Meta progression footer: the season run, the daily challenge and the kit
    // in use. Selecting them is main.ts's job (S / D / K).
    const meta = st.meta;
    if (meta) {
      const season = meta.seasonMatch >= meta.seasonLength
        ? `SEASON DONE ${meta.wins}W`
        : `SEASON ${meta.seasonMatch}/${meta.seasonLength}`;
      const daily = meta.dailyReady ? 'DAILY READY' : 'DAILY DONE';
      this.text(`[S] ${season}   ·   [D] ${daily}   ·   [K] ${meta.kitName}`, cx, py + ph - 18 * s, {
        size: 10.5 * s, weight: 700, fill: GOLD, align: 'center', tracking: 0.9 * s,
      });
    }
  }

  /** Start-screen role picker, drawn as two ink chips in the same plate style:
   *  "PRESS [1] STRIKER" and "PRESS [2] GOALKEEPER". The active role (read from
   *  HUMAN.role, chosen by main.ts) gets the gold fill, ink type and a slow gold
   *  halo; the inactive one keeps the dark plate and a dim keyline. */
  private drawRolePicker(
    cx: number, y: number, w: number, h: number, s: number, t: number,
  ): void {
    const g = this.g;
    const gap = 18 * s;
    const totalW = w * 2 + gap;
    const x0 = cx - totalW / 2;
    const keeper = HUMAN.role === 'keeper';
    const opts: Array<{ x: number; num: string; label: string; sel: boolean }> = [
      { x: x0, num: '1', label: 'STRIKER', sel: !keeper },
      { x: x0 + w + gap, num: '2', label: 'GOALKEEPER', sel: keeper },
    ];

    const pressSize = 9.5 * s;
    const pressTrack = 1.6 * s;
    const labelSize = 12.5 * s;
    const labelTrack = 1.0 * s;
    const pressW = this.measure('PRESS', pressSize, 800, 'body', pressTrack);
    const kw = 22 * s;

    for (const o of opts) {
      this.plate(
        o.x, y, w, h, s,
        o.sel ? GOLD : PANEL_SOFT,
        o.sel ? INK : 'rgba(160,205,255,0.42)',
      );

      const labelW = this.measure(o.label, labelSize, 800, 'display', labelTrack);
      const groupW = pressW + 7 * s + kw + 8 * s + labelW;
      const gx = o.x + (w - groupW) / 2;
      const labelX = gx + pressW + 7 * s + kw + 8 * s;
      const midY = y + h * 0.5;

      this.text('PRESS', gx, midY + 3.2 * s, {
        size: pressSize, weight: 800, tracking: pressTrack, align: 'left',
        fill: o.sel ? 'rgba(7,9,13,0.72)' : MUTED,
      });

      // Key box: ink square on the gold chip, dark square with a gold rim otherwise.
      const kx = gx + pressW + 7 * s;
      const ky = midY - kw / 2;
      g.save();
      this.roundPath(kx, ky, kw, kw, 4 * s);
      g.fillStyle = o.sel ? INK : 'rgba(7,10,15,0.82)';
      g.fill();
      g.strokeStyle = o.sel ? INK : GOLD;
      g.lineWidth = 1.8 * s;
      g.stroke();
      g.restore();
      this.text(o.num, kx + kw / 2, ky + kw * 0.72, {
        size: 12 * s, weight: 800, fill: GOLD, align: 'center', font: 'display',
      });

      this.text(o.label, labelX, midY + 4.2 * s, {
        size: labelSize, weight: 800, tracking: labelTrack, align: 'left', font: 'display',
        fill: o.sel ? INK : PAPER,
      });

      if (o.sel) {
        g.save();
        g.globalAlpha = g.globalAlpha * (0.3 + 0.22 * Math.sin(t * 4));
        g.strokeStyle = GOLD;
        g.lineWidth = 2 * s;
        this.slantPath(o.x - 4 * s, y - 4 * s, w + 8 * s, h + 8 * s, Math.min(16 * s, (h + 8 * s) * 0.24));
        g.stroke();
        g.restore();
      }
    }
  }

  /** Stuck centre pointer "( )" — acts as the mouse pointer: mouse moves the
   *  view around it, player faces/aims where the reticle points. Fixed size. */
  private drawReticle(st: HudState, s: number, t: number): void {
    const g = this.g;
    const cx = this.w * 0.60, cy = this.h * 0.56; // right + lower, per feedback
    const charging = st.player.charging;
    const r = 17 * s; // fixed size: never moves or grows
    const col = charging ? GOLD : ICE;
    g.save();
    g.lineCap = 'round';
    // Ink halo pass, then the bright pass.
    g.strokeStyle = INK;
    g.lineWidth = 8.5 * s;
    g.beginPath(); g.arc(cx - 15 * s, cy, r, Math.PI * 0.65, Math.PI * 1.35); g.stroke(); // "("
    g.beginPath(); g.arc(cx + 15 * s, cy, r, -Math.PI * 0.35, Math.PI * 0.35); g.stroke(); // ")"
    g.strokeStyle = col;
    g.lineWidth = 4 * s;
    g.beginPath(); g.arc(cx - 15 * s, cy, r, Math.PI * 0.65, Math.PI * 1.35); g.stroke();
    g.beginPath(); g.arc(cx + 15 * s, cy, r, -Math.PI * 0.35, Math.PI * 0.35); g.stroke();

    const ch = charging ? clamp01(st.player.charge) : 0;
    const pulse = charging ? 1 + 0.14 * Math.sin(t * 10) : 1;
    if (ch > 0.001) {
      // Charge arc around the centre dot (never changes the reticle's size).
      g.strokeStyle = GOLD_HI;
      g.lineWidth = 2.6 * s;
      g.beginPath();
      g.arc(cx, cy, 7.6 * s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ch);
      g.stroke();
    }
    g.fillStyle = col;
    g.beginPath();
    g.arc(cx, cy, 2.7 * s * pulse, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1.2 * s;
    g.stroke();
    g.restore();
  }

  private drawPaused(st: HudState, s: number): void {
    const g = this.g;
    const cx = this.w / 2;
    const cy = this.h * 0.44;
    // Dim the frozen scene so the card reads immediately.
    g.save();
    g.fillStyle = 'rgba(4,7,12,0.5)';
    g.fillRect(0, 0, this.w, this.h);
    g.restore();

    const pw = 344 * s;
    const ph = 138 * s;
    const px = cx - pw / 2;
    const py = cy - ph / 2;
    this.plate(px, py, pw, ph, s, PANEL, GOLD);

    this.text('MATCH PAUSED', cx, py + 28 * s, {
      size: 9 * s, weight: 800, fill: ICE_DIM, align: 'center', tracking: 3.2 * s,
    });
    // Pause glyph: two slanted gold bars.
    g.save();
    g.fillStyle = GOLD;
    for (let k = 0; k < 2; k++) {
      const bx = cx - 10 * s + k * 13 * s;
      this.slantPath(bx, py + 37 * s, 7 * s, 18 * s, 2 * s);
      g.fill();
    }
    g.restore();
    this.text('PAUSED', cx, py + 93 * s, {
      size: 42 * s, weight: 800, fill: PAPER, align: 'center', tracking: 4 * s,
      font: 'display', shadow: 2 * s,
    });
    g.save();
    g.fillStyle = GOLD;
    g.fillRect(cx - 23 * s, py + 101 * s, 46 * s, 2.6 * s);
    g.restore();

    if (st.touch) {
      this.text('TAP ❚❚ TO RESUME', cx, py + 122 * s, {
        size: 10.5 * s, weight: 800, fill: ICE, align: 'center', tracking: 2 * s,
      });
    } else {
      const kh = 19 * s;
      const fs = 10.5 * s;
      const kEscW = this.keyWidth('ESC', kh, s);
      const kPW = this.keyWidth('P', kh, s);
      const slashW = this.measure('/', fs, 800, 'body', 0);
      const resW = this.measure('RESUME', fs, 800, 'body', 1.8 * s);
      const gap = 6 * s;
      const total = kEscW + gap + slashW + gap + kPW + 8 * s + resW;
      let kx = cx - total / 2;
      const ky = py + 111 * s;
      this.keycap(kx, ky, kh, 'ESC', s, 'ice');
      kx += kEscW + gap;
      this.text('/', kx + slashW / 2, ky + kh * 0.70, { size: fs, weight: 800, fill: MUTED, align: 'center' });
      kx += slashW + gap;
      this.keycap(kx, ky, kh, 'P', s, 'ice');
      kx += kPW + 8 * s;
      this.text('RESUME', kx, ky + kh * 0.70, { size: fs, weight: 800, fill: PAPER, tracking: 1.8 * s });
    }
  }

  private drawFlash(st: HudState): void {
    const flash = clamp01(st.goalFlash);
    if (flash <= 0.01) return;
    const g = this.g;
    const cx = this.w / 2;
    const cy = this.h / 2;
    const r1 = Math.max(this.w, this.h) * 0.75;
    // Cache the radial gradient per viewport size; the flashing alpha is
    // applied through globalAlpha so no gradient is allocated per frame.
    const gradKey = this.w + '|' + this.h;
    if (!this.flashGrad || this.flashGradKey !== gradKey) {
      const grad = g.createRadialGradient(cx, cy, Math.min(this.w, this.h) * 0.32, cx, cy, r1);
      grad.addColorStop(0, 'rgba(255,244,214,0)');
      grad.addColorStop(0.65, 'rgba(255,232,170,0)');
      grad.addColorStop(1, 'rgba(255,238,196,0.25)');
      this.flashGrad = grad;
      this.flashGradKey = gradKey;
    }
    g.save();
    g.globalAlpha = g.globalAlpha * flash;
    g.fillStyle = this.flashGrad;
    g.fillRect(0, 0, this.w, this.h);
    g.restore();
  }
}
