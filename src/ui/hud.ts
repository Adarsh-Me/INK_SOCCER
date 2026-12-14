/**
 * INK STRIKER — canvas 2D HUD, ink-plate style (after the Wave-Racer HUD:
 * slanted parallelogram plates, hard ink halo under a paper keyline, one
 * scale factor derived from viewport height, everything save/restored).
 *
 * Draw order per frame: scoreboard, corner plates, stamina/charge, minimap,
 * projected nameplate markers, then the centre screens (menu / countdown /
 * goal / finished / paused), and finally the goal-flash vignette on the edges.
 * Paths are built directly on the context (no Path2D churn per frame); a
 * gradient is only created while a bar is charging or the flash is live.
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

/**
 * The DOM menu bundles Baloo 2 (src/ui/menu/menu.css @font-face); the canvas HUD
 * uses the same face so the whole game reads as one product. The stack falls
 * back to the system UI face until the webfont has decoded.
 */
const FONT = '"InkDisplay", ui-rounded, ui-sans-serif, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const INK = '#17102b';
const PAPER = '#f6ecd7';
const DIM = '#b9aed6';
const GOLD = '#ffd43b';
const GOLD_DARK = '#f0b400';
const GREEN = '#3ddc68';
const RED = '#e03131';
const RED_FLASH = '#ff4757';
const RED_BRIGHT = '#ff6b5e';
const BLUE = '#2b6fe9';
const BLUE_BRIGHT = '#5ea0ff';
const PLATE_FILL = 'rgba(26,18,52,0.94)';
const PLATE_FILL_SOFT = 'rgba(26,18,52,0.78)';
const PINK_EKG = '#ff5da2';

const MAP_W = 190;
const MAP_H = 130;

/** Everything the on-screen ability chips can fire. */
export type AbilityAction =
  | 'shoot' | 'pass' | 'lob' | 'flick' | 'jump' | 'tackle' | 'dodge' | 'sprint'
  | 'punch' | 'throw' | 'diveL' | 'diveR';

interface AbilityItem {
  label: string; key: string; ready: number; active: number; charge: boolean; action: AbilityAction;
}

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
  return clamp01(raw / 100); // stamina is always stored 0..100; a <1 value is near-empty, not 70%
}

/** Ability-column readiness from a HudState field: 0..1, or fully ready when
 *  the field is missing/non-finite (so the keeper chips still draw before
 *  main.ts starts feeding punchReady / throwReady). */
function readyOrOne(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? clamp01(v) : 1;
}

/** Heartbeat offset (-1..1, screen units) at period position u in 0..1. */
function ekgOffset(u: number): number {
  const pts: Array<[number, number]> = [
    [0, 0], [0.3, 0], [0.38, -0.18], [0.46, 0.08], [0.5, -1], [0.58, 0.38],
    [0.66, 0], [0.78, -0.12], [0.86, 0], [1, 0],
  ];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i]!;
    if (u <= x1) {
      const [x0, y0] = pts[i - 1]!;
      const f = x1 === x0 ? 0 : (u - x0) / (x1 - x0);
      return y0 + (y1 - y0) * f;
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
}

export class Hud {
  private g: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private w = 1;
  private h = 1;
  private goalAnim = 0;
  /** Layout scale of the last frame, so pointer hit tests agree with the paint. */
  private scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    const c = canvas.getContext('2d');
    if (!c) throw new Error('HUD: 2D context unavailable');
    this.g = c;
    this.canvas = canvas;
    this.w = Math.max(1, canvas.width || 1);
    this.h = Math.max(1, canvas.height || 1);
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

    g.save();
    g.globalAlpha = alpha;

    if (st.phase !== 'menu') this.drawScoreboard(st, s, tEff);
    this.drawTopLeft(st, s);

    if (st.phase === 'play' || st.phase === 'countdown' || st.phase === 'goal') {
      this.drawBottomLeft(st, s);
      this.drawStaminaCharge(st, s, tEff);
    // On touch the actions live in the on-screen buttons, and this column would
    // sit underneath them (they overlap at phone widths) — so it is desktop-only.
    if (!st.touch) this.drawAbilityColumn(st, s, tEff);
      this.drawMinimap(st, s, tEff);
      if (marks && marks.length > 0) this.drawMarkers(marks, s, tEff);
      if ((st.phase === 'play' || st.phase === 'countdown') && !st.touch) this.drawReticle(st, s, tEff);
    }

    this.drawControls(st, s);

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

  // ── Ink primitives ────────────────────────────────────────────────────────

  private slantPath(x: number, y: number, w: number, h: number, skew: number): void {
    const g = this.g;
    g.beginPath();
    g.moveTo(x + skew, y);
    g.lineTo(x + skew + w, y);
    g.lineTo(x + w, y + h);
    g.lineTo(x, y + h);
    g.closePath();
  }

  /** Slanted plate: wide ink halo, fill, paper keyline — Wave plate() maths. */
  private plate(
    x: number, y: number, w: number, h: number, s: number,
    fill: string = PLATE_FILL, edge: string = PAPER,
  ): void {
    const g = this.g;
    const skew = Math.min(16 * s, h * 0.24);
    this.slantPath(x, y, w, h, skew);
    g.save();
    g.lineJoin = 'miter';
    g.strokeStyle = INK;
    g.lineWidth = 6.2 * s;
    g.stroke();
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = edge;
    g.lineWidth = 2.6 * s;
    g.stroke();
    g.restore();
  }

  private text(txt: string, x: number, y: number, o: TextOpts): void {
    const g = this.g;
    const weight = o.weight ?? 700;
    g.save();
    g.font = weight + ' ' + Math.max(1, Math.round(o.size)) + 'px ' + FONT;
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';

    const drawAt = (ox: number, oy: number): void => {
      const tracking = o.tracking ?? 0;
      if (tracking !== 0) {
        let total = 0;
        for (const ch of txt) total += g.measureText(ch).width + tracking;
        total -= tracking;
        let sx = ox;
        const align = o.align ?? 'left';
        if (align === 'center') sx = ox - total / 2;
        else if (align === 'right') sx = ox - total;
        g.textAlign = 'left';
        const inkW = o.inkWidth ?? 0;
        if (inkW > 0) {
          g.strokeStyle = INK;
          g.lineWidth = inkW;
          let cx = sx;
          for (const ch of txt) { g.strokeText(ch, cx, oy); cx += g.measureText(ch).width + tracking; }
        }
        g.fillStyle = o.fill;
        let cx = sx;
        for (const ch of txt) { g.fillText(ch, cx, oy); cx += g.measureText(ch).width + tracking; }
        return;
      }
      g.textAlign = o.align ?? 'left';
      const inkW = o.inkWidth ?? 0;
      if (inkW > 0) {
        g.strokeStyle = INK;
        g.lineWidth = inkW;
        g.strokeText(txt, ox, oy);
      }
      g.fillStyle = o.fill;
      g.fillText(txt, ox, oy);
    };

    if (o.skew) {
      g.translate(x, y);
      g.transform(1, 0, o.skew, 1, 0, 0);
      drawAt(0, 0);
    } else {
      drawAt(x, y);
    }
    g.restore();
  }

  private rule(x: number, y: number, w: number, s: number, color: string): void {
    const g = this.g;
    g.save();
    g.strokeStyle = color;
    g.lineWidth = 1.8 * s;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + w, y);
    g.stroke();
    g.restore();
  }

  // ── Corner instruments ────────────────────────────────────────────────────

  private drawScoreboard(st: HudState, s: number, t: number): void {
    const g = this.g;
    const cx = this.w / 2;
    const pw = 360 * s;
    const ph = 94 * s;
    const px = cx - pw / 2;
    const py = 14 * s;

    const pulse = st.phase === 'goal'
      ? 1 + this.goalAnim * 0.05 * (1 + 0.5 * Math.sin(t * 10))
      : 1;

    g.save();
    if (st.phase === 'menu') g.globalAlpha = g.globalAlpha * 0.38;
    g.translate(cx, py + ph / 2);
    g.scale(pulse, pulse);
    g.translate(-cx, -(py + ph / 2));

    this.plate(px, py, pw, ph, s);

    // Red (left) — score[1]; blue (right, you) — score[0].
    const sq = 18 * s;
    g.save();
    g.fillStyle = RED;
    g.strokeStyle = PAPER;
    g.lineWidth = 2 * s;
    g.fillRect(px + 20 * s, py + 15 * s, sq, sq);
    g.strokeRect(px + 20 * s, py + 15 * s, sq, sq);
    g.fillStyle = BLUE;
    g.fillRect(px + pw - 38 * s, py + 15 * s, sq, sq);
    g.strokeRect(px + pw - 38 * s, py + 15 * s, sq, sq);
    g.restore();

    this.text(String(st.score[1]), px + 48 * s, py + 46 * s, {
      size: 37 * s, weight: 800, fill: PAPER, align: 'left',
    });
    this.text(String(st.score[0]), px + pw - 48 * s, py + 46 * s, {
      size: 37 * s, weight: 800, fill: PAPER, align: 'right',
    });
    this.text('—', cx, py + 44 * s, {
      size: 24 * s, weight: 700, fill: DIM, align: 'center',
    });

    // Gold YOU tag under the blue score, straddling the rule above the clock.
    const tagW = 54 * s;
    const tagH = 18 * s;
    const tagX = px + pw - 66 * s;
    const tagY = py + 52 * s;
    this.plate(tagX, tagY, tagW, tagH, s, GOLD, INK);
    this.text('YOU', tagX + tagW / 2, tagY + tagH - 4.5 * s, {
      size: 11.5 * s, weight: 800, fill: INK, align: 'center', tracking: 1.5 * s,
    });

    this.rule(px + 16 * s, py + 66 * s, pw - 32 * s, s, 'rgba(185,174,214,0.45)');
    this.text(formatClock(st.time), cx, py + ph - 9 * s, {
      size: 19 * s, weight: 700, fill: DIM, align: 'center',
    });

    g.restore();
  }

  private drawTopLeft(st: HudState, s: number): void {
    const x = 16 * s;
    const y = 14 * s;
    const pw = 198 * s;
    const ph = 62 * s;
    this.plate(x, y, pw, ph, s);
    this.text('INK STRIKER', x + 16 * s, y + 27 * s, {
      size: 19 * s, weight: 800, fill: GOLD, align: 'left', tracking: 1 * s, skew: -0.05,
    });
    this.drawPhaseLabel(x, y, s, st);
  }

  private drawPhaseLabel(x: number, y: number, s: number, st: HudState): void {
    this.text(phaseLabel(st.phase, st.cameraMode), x + 16 * s, y + 49 * s, {
      size: 11 * s, weight: 700, fill: DIM, align: 'left', tracking: 2 * s,
    });
  }

  private drawBottomLeft(st: HudState, s: number): void {
    if (st.phase === 'menu' || st.phase === 'countdown') return;
    const x = 16 * s;
    const pw = 152 * s;
    const ph = 48 * s;
    const y = this.h - ph - 16 * s;
    this.plate(x, y, pw, ph, s);
    this.text('SPEED', x + 12 * s, y + 16 * s, {
      size: 9 * s, weight: 800, fill: DIM, align: 'left', tracking: 2 * s,
    });
    this.text(String(Math.round(Math.max(0, st.player.speedKmh))), x + 12 * s, y + 42 * s, {
      size: 34 * s, weight: 800, fill: PAPER, align: 'left',
    });
    this.text('KM/H', x + 66 * s, y + 40 * s, {
      size: 10 * s, weight: 700, fill: DIM, align: 'left', tracking: 1 * s,
    });
    if (st.player.hasBall) {
      const tagW = 88 * s;
      const tagH = 16 * s;
      const tagX = x + pw - tagW - 8 * s;
      const tagY = y + 5 * s;
      this.plate(tagX, tagY, tagW, tagH, s, GOLD, INK);
      this.text('POSSESSION', tagX + tagW / 2, tagY + tagH - 5 * s, {
        size: 9 * s, weight: 800, fill: INK, align: 'center', tracking: 0.5 * s,
      });
    }
  }

  private drawStaminaCharge(st: HudState, s: number, t: number): void {
    const g = this.g;
    const cx = this.w / 2;

    // Stamina: 4 segmented slanted bars, bottom-centre.
    const segW = 56 * s;
    const segH = 18 * s;
    const gap = 8 * s;
    const skew = 7 * s;
    const totalW = 4 * segW + 3 * gap;
    const staminaX = cx - totalW / 2;
    const staminaY = this.h - segH - 18 * s;
    const frac = staminaFrac(st.player.stamina);
    const lowFlash = frac <= 0.22 && Math.sin(t * 12) > -0.3;

    this.text('STAMINA', staminaX, staminaY - 8 * s, {
      size: 11 * s, weight: 900, fill: PAPER, align: 'left', tracking: 2.5 * s, inkWidth: 4 * s,
    });

    for (let i = 0; i < 4; i++) {
      const x = staminaX + i * (segW + gap);
      let fillFrac = clamp01(frac * 4 - i);
      let color = frac <= 0.22 ? RED_FLASH : GREEN; // steady red when low (no blink override)
      void lowFlash;
      this.slantPath(x, staminaY, segW, segH, skew);
      g.save();
      g.fillStyle = '#2a2145';
      g.fill();
      if (fillFrac > 0.001) {
        g.clip();
        g.fillStyle = color;
        g.fillRect(x - 2 * s, staminaY - 2 * s, (segW + skew + 4 * s) * fillFrac, segH + 4 * s);
      }
      g.restore();
      // Rebuild the path (clip/fill do not preserve it for stroking reliably).
      this.slantPath(x, staminaY, segW, segH, skew);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 4.5 * s;
      g.stroke();
      g.strokeStyle = PAPER;
      g.lineWidth = 1.8 * s;
      g.stroke();
      g.restore();
    }

    // Charge bar above stamina, rainbow fill, only while charging.
    if (st.player.charging) {
      const chargeFrac = clamp01(st.player.charge);
      const cw = 260 * s;
      const ch = 15 * s;
      const chargeX = cx - cw / 2;
      const chargeY = staminaY - 40 * s;
      const cSkew = 5 * s;
      this.text('CHARGE', chargeX, chargeY - 7 * s, {
        size: 10 * s, weight: 800, fill: GOLD, align: 'left', tracking: 2.5 * s,
      });
      this.slantPath(chargeX, chargeY, cw, ch, cSkew);
      g.save();
      g.fillStyle = 'rgba(20,13,40,0.92)';
      g.fill();
      if (chargeFrac > 0.001) {
        g.clip();
        const grad = g.createLinearGradient(chargeX, 0, chargeX + cw, 0);
        grad.addColorStop(0, '#ff4757');
        grad.addColorStop(0.25, '#f0b400');
        grad.addColorStop(0.5, '#3ddc68');
        grad.addColorStop(0.75, '#2b6fe9');
        grad.addColorStop(1, '#b06bff');
        g.fillStyle = grad;
        g.fillRect(chargeX - 2 * s, chargeY - 2 * s, (cw + cSkew + 4 * s) * chargeFrac, ch + 4 * s);
      }
      g.restore();
      this.slantPath(chargeX, chargeY, cw, ch, cSkew);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 4.5 * s;
      g.stroke();
      g.strokeStyle = PAPER;
      g.lineWidth = 1.8 * s;
      g.stroke();
      g.restore();
    }
  }

  private drawControls(st: HudState, s: number): void {
    if (st.touch) return;
    if (st.hints === false) return;
    // Transient help: countdown plus the first ~10 s of play, then gone.
    // HudState.time counts down from the 300 s match length (the duration
    // itself is not exposed to the HUD), so st.time >= 290 is that window.
    if (st.phase === 'countdown') {
      // always shown while counting down
    } else if (st.phase === 'play' && st.time >= 290) {
      // first seconds of play
    } else {
      return;
    }
    // Same transient help window, but the keeper's kit is not the striker's.
    const lines = HUMAN.role === 'keeper'
      ? [
        'W/S Run · A/D Turn · SHIFT Sprint',
        'SPACE Jump · A/D Face · Mouse Dive',
        'LMB Punch · RMB Throw',
        'C Cam · ESC Pause · Mouse: look/aim',
      ]
      : [
        'W/S Run · A/D Turn · SHIFT Sprint',
        'SPACE Dodge · LMB Kick (hold)',
        'RMB Pass · Q Flick · F Lob',
        'E Tackle · R Request · Mouse: look/zoom',
      ];
    // Width comes from the widest line, not a constant: at small viewports the
    // fixed 256 px plate let the last line ("... Mouse: look/zoom") run past the
    // plate and off the screen.
    const lineSize = 12 * s;
    const g2 = this.g;
    g2.save();
    g2.font = '600 ' + Math.max(1, Math.round(lineSize)) + 'px ' + FONT;
    let textW = 0;
    for (const line of lines) textW = Math.max(textW, g2.measureText(line).width);
    g2.restore();
    const pw = Math.min(this.w - 32 * s, Math.max(200 * s, textW + 30 * s));
    const ph = (36 + lines.length * 18) * s;
    const x = this.w - pw - 16 * s;
    const y = (MAP_H + 34) * s;
    this.plate(x, y, pw, ph, s, PLATE_FILL_SOFT, 'rgba(246,236,215,0.75)');
    this.text('CONTROLS', x + 15 * s, y + 21 * s, {
      size: 11 * s, weight: 800, fill: GOLD, align: 'left', tracking: 2.5 * s,
    });
    lines.forEach((line, i) => {
      this.text(line, x + 15 * s, y + (41 + i * 18) * s, {
        size: 12 * s, weight: 600, fill: PAPER, align: 'left',
      });
    });
  }

  /** Ability column — bottom-right, stacked along Y, drawn in the same ink style
   *  as the rest of the HUD. The rows switch on HUMAN.role: the striker gets the
   *  shooting kit (SHOOT/PASS/LOB/FLICK/JUMP/TACKLE/DODGE/SPRINT), the keeper the
   *  save kit (PUNCH/THROW/JUMP/DIVE L/DIVE R). Chips that cost something reload
   *  as their resource comes back: JUMP the hop cooldown, TACKLE the slide
   *  cooldown, DODGE the 1.2 s shield plus its 2 s freeze, SPRINT the stamina
   *  pool, and for the keeper PUNCH/THROW their punchReady/throwReady cooldowns.
   *  The dodge chip glows gold while you are actually invincible, and SHOOT fills
   *  with the charge while you hold it. */

  /** Rows of the ability column, in draw order, with the action each fires. */
  private abilityItems(st: HudState): AbilityItem[] {
    const p = st.player;
    return HUMAN.role === 'keeper'
      ? [
        { label: 'PUNCH', key: 'LMB', ready: readyOrOne(p.punchReady), active: 0, charge: false, action: 'punch' },
        { label: 'THROW', key: 'RMB', ready: readyOrOne(p.throwReady), active: 0, charge: false, action: 'throw' },
        { label: 'JUMP', key: 'SPACE', ready: readyOrOne(p.jumpReady), active: 0, charge: false, action: 'jump' },
        { label: 'DIVE L', key: 'A·LMB', ready: 1, active: 0, charge: false, action: 'diveL' },
        { label: 'DIVE R', key: 'D·RMB', ready: 1, active: 0, charge: false, action: 'diveR' },
      ]
      : [
        { label: 'SHOOT', key: 'LMB', ready: p.charging ? clamp01(p.charge) : 1, active: 0, charge: p.charging, action: 'shoot' },
        { label: 'PASS', key: 'RMB', ready: 1, active: 0, charge: false, action: 'pass' },
        { label: 'LOB', key: 'F', ready: 1, active: 0, charge: false, action: 'lob' },
        { label: 'FLICK', key: 'Q', ready: 1, active: 0, charge: false, action: 'flick' },
        { label: 'JUMP', key: 'V', ready: p.jumpReady, active: 0, charge: false, action: 'jump' },
        { label: 'TACKLE', key: 'E', ready: p.tackleReady, active: 0, charge: false, action: 'tackle' },
        { label: 'DODGE', key: 'SPACE', ready: p.dodgeReady, active: p.dodgeActive, charge: false, action: 'dodge' },
        { label: 'SPRINT', key: 'SHIFT', ready: p.sprintReady, active: 0, charge: false, action: 'sprint' },
      ];
  }

  /** Chip rectangles for the CURRENT role, in CSS pixels. Used by the pointer
   *  hit test so the on-screen buttons can be clicked, not just read. */
  abilityRects(size: number): { action: AbilityAction; x: number; y: number; w: number; h: number; skew: number }[] {
    const n = HUMAN.role === 'keeper' ? 5 : 8;
    const s = size;
    const w = 122 * s;
    const h = 30 * s;
    const gap = 6 * s;
    const skew = 8 * s;
    const right = this.w - 18 * s;
    const x = right - w - skew;
    const y0 = this.h - 72 * s - (n * h + (n - 1) * gap);
    const actions: AbilityAction[] = HUMAN.role === 'keeper'
      ? ['punch', 'throw', 'jump', 'diveL', 'diveR']
      : ['shoot', 'pass', 'lob', 'flick', 'jump', 'tackle', 'dodge', 'sprint'];
    return actions.map((action, i) => ({ action, x, y: y0 + i * (h + gap), w, h, skew }));
  }

  /** Test hook: the chips as drawn right now (CSS px). */
  debugAbilityRects(){ return this.abilityRects(this.scale); }

  /** Which on-screen ability chip is under this CSS-space point (or null). */
  hitAbility(cssX: number, cssY: number): AbilityAction | null {
    for (const r of this.abilityRects(this.scale)) {
      // the chip is a parallelogram: shift x by the skew at the top edge
      const slant = r.skew * (1 - clamp01((cssY - r.y) / r.h));
      if (cssX >= r.x + slant && cssX <= r.x + r.w + slant && cssY >= r.y && cssY <= r.y + r.h) return r.action;
    }
    return null;
  }
  private drawAbilityColumn(st: HudState, s: number, t: number): void {
    const g = this.g;
    const p = st.player;
    // The keeper has no shots: LMB punches the ball away, RMB throws it back
    // out, SPACE hops, Q/E are the two side dives (always available, hence
    // ready = 1). The striker rows are unchanged.
    const items = this.abilityItems(st);

    const w = 122 * s;
    const h = 30 * s;
    const gap = 6 * s;
    const skew = 8 * s;
    const right = this.w - 18 * s;
    // the slant leans right, so pull the box left by its skew to keep it on screen
    const x = right - w - skew;
    const totalH = items.length * h + (items.length - 1) * gap;
    const y0 = this.h - 72 * s - totalH;

    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      const y = y0 + i * (h + gap);
      const ready = clamp01(it.ready);
      const live = ready >= 0.999;
      const glow = it.active > 0;

      this.slantPath(x, y, w, h, skew);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = INK;
      g.lineWidth = 5.0 * s;
      g.stroke();
      g.fillStyle = PLATE_FILL_SOFT;
      g.fill();
      g.restore();

      // reload sweep: the fill climbs from the bottom of the chip
      if (ready > 0.002) {
        this.slantPath(x, y, w, h, skew);
        g.save();
        g.clip();
        g.globalAlpha = live ? 0.9 : 0.42;
        g.fillStyle = glow ? GOLD : it.charge ? RED_BRIGHT : live ? GREEN : GOLD_DARK;
        const fh = h * ready;
        g.fillRect(x - skew - 2 * s, y + h - fh, w + skew * 2 + 4 * s, fh);
        g.restore();
      }

      // keyline: bright when usable, dim while reloading
      this.slantPath(x, y, w, h, skew);
      g.save();
      g.lineJoin = 'miter';
      g.strokeStyle = glow ? GOLD : live ? PAPER : 'rgba(246,236,215,0.35)';
      g.lineWidth = (live ? 2.3 : 1.5) * s;
      g.stroke();
      g.restore();

      const inkOnTop = ready > 0.55;
      this.text(it.label, x + 11 * s, y + h * 0.68, {
        size: 11.5 * s, weight: 900, align: 'left', tracking: 1.5 * s,
        fill: inkOnTop ? INK : PAPER, inkWidth: inkOnTop ? 0 : 2.6 * s,
      });
      this.text(it.key, x + w - 10 * s, y + h * 0.68, {
        size: 9.5 * s, weight: 700, align: 'right', tracking: 0.8 * s,
        fill: inkOnTop ? 'rgba(23,16,43,0.7)' : DIM, inkWidth: 0,
      });

      // live dodge: a gold pulse ring on the leading edge
      if (glow) {
        g.save();
        g.globalAlpha = 0.55 + 0.45 * Math.sin(t * 14);
        g.strokeStyle = GOLD;
        g.lineWidth = 2.2 * s;
        this.slantPath(x - 3 * s, y - 3 * s, w + 6 * s, h + 6 * s, skew);
        g.stroke();
        g.restore();
      }
    }
  }

  private drawMinimap(st: HudState, s: number, t: number): void {
    const g = this.g;
    const pw = MAP_W * s;
    const ph = MAP_H * s;
    const x = this.w - pw - 14 * s;
    const y = 14 * s;
    this.plate(x, y, pw, ph, s);

    const pitchX = x + 14 * s;
    const pitchY = y + 12 * s;
    const pitchW = pw - 28 * s;
    const pitchH = ph - 24 * s;
    const halfL = CONFIG.pitch.length / 2;
    const halfW = CONFIG.pitch.width / 2;
    const mapX = (wx: number): number => pitchX + ((clamp(wx, -halfL, halfL) + halfL) / (halfL * 2)) * pitchW;
    const mapZ = (wz: number): number => pitchY + ((clamp(wz, -halfW, halfW) + halfW) / (halfW * 2)) * pitchH;

    g.save();
    g.fillStyle = 'rgba(240,246,255,0.10)';
    g.fillRect(pitchX, pitchY, pitchW, pitchH);
    g.strokeStyle = PAPER;
    g.lineWidth = 1.6 * s;
    g.strokeRect(pitchX, pitchY, pitchW, pitchH);
    // Halfway line + centre circle.
    g.beginPath();
    g.moveTo(pitchX + pitchW / 2, pitchY);
    g.lineTo(pitchX + pitchW / 2, pitchY + pitchH);
    g.stroke();
    g.beginPath();
    g.ellipse(
      pitchX + pitchW / 2, pitchY + pitchH / 2,
      (9 / (halfL * 2)) * pitchW, (9 / (halfW * 2)) * pitchH,
      0, 0, Math.PI * 2,
    );
    g.stroke();
    // Goal mouths.
    g.strokeStyle = GOLD;
    g.lineWidth = 3 * s;
    g.beginPath();
    g.moveTo(pitchX, pitchY + pitchH / 2 - 12 * s);
    g.lineTo(pitchX, pitchY + pitchH / 2 + 12 * s);
    g.moveTo(pitchX + pitchW, pitchY + pitchH / 2 - 12 * s);
    g.lineTo(pitchX + pitchW, pitchY + pitchH / 2 + 12 * s);
    g.stroke();
    // Attack chevron at the right-hand (target) goal.
    g.fillStyle = GOLD;
    g.beginPath();
    const axp = pitchX + pitchW - 13 * s, ayp = pitchY + pitchH / 2;
    g.moveTo(axp, ayp - 7 * s); g.lineTo(axp + 11 * s, ayp); g.lineTo(axp, ayp + 7 * s); g.closePath();
    g.fill();
    g.restore();

    // Players.
    for (const p of st.players) {
      const dx = mapX(p.x);
      const dy = mapZ(p.z);
      g.save();
      g.beginPath();
      g.arc(dx, dy, 4.5 * s, 0, Math.PI * 2);
      g.fillStyle = p.team === 0 ? BLUE : RED;
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.6 * s;
      g.stroke();
      if (p.isYou) {
        g.beginPath();
        g.arc(dx, dy, 8.5 * s, 0, Math.PI * 2);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2.4 * s;
        g.stroke();
      }
      if (p.hasBall) {
        g.beginPath();
        g.arc(dx, dy, 7 * s, 0, Math.PI * 2);
        g.strokeStyle = GOLD;
        g.lineWidth = 1.8 * s;
        g.stroke();
      }
      g.restore();
    }

    // Ball: gold dot, pulsing.
    const bx = mapX(st.ball.x);
    const by = mapZ(st.ball.z);
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    g.save();
    g.beginPath();
    g.arc(bx, by, (8 + 3 * pulse) * s, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(255,212,59,0.65)';
    g.lineWidth = 1.8 * s;
    g.stroke();
    g.beginPath();
    g.arc(bx, by, (4 + pulse * 1.4) * s, 0, Math.PI * 2);
    g.fillStyle = GOLD;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1.5 * s;
    g.stroke();
    g.restore();
  }

  private drawMarkers(markers: HudMarker[], s: number, t: number): void {
    const g = this.g;
    for (const m of markers) {
      const toneColor = m.tone === 'blue' ? BLUE_BRIGHT : m.tone === 'red' ? RED_BRIGHT : GOLD;
      const fill = m.you ? '#ffffff' : toneColor;

      g.save();
      if (m.ball) {
        const r = (14 + 1.5 * Math.sin(t * 6)) * s;
        g.beginPath();
        g.arc(m.x, m.y, r, 0, Math.PI * 2);
        g.strokeStyle = INK;
        g.lineWidth = 5 * s;
        g.stroke();
        g.strokeStyle = GOLD;
        g.lineWidth = 2.4 * s;
        g.stroke();
        // Corner brackets (the "⌊ ⌋" carrier bracket) around the ball point.
        const half = 21 * s;
        const len = 9 * s;
        g.strokeStyle = GOLD;
        g.lineWidth = 2.6 * s;
        g.beginPath();
        const corners: Array<[number, number, number, number]> = [
          [-half, -half, 1, 1], [half, -half, -1, 1], [-half, half, 1, -1], [half, half, -1, -1],
        ];
        for (const [cx0, cy0, sx, sy] of corners) {
          g.moveTo(m.x + cx0 + sx * len, m.y + cy0);
          g.lineTo(m.x + cx0, m.y + cy0);
          g.lineTo(m.x + cx0, m.y + cy0 + sy * len);
        }
        g.stroke();
      }
      if (m.you) {
        g.beginPath();
        g.arc(m.x, m.y - 16 * s, 9 * s, 0, Math.PI * 2);
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2.4 * s;
        g.stroke();
      }
      // Little pointer triangle under the nameplate.
      g.beginPath();
      g.moveTo(m.x - 5 * s, m.y - 9 * s);
      g.lineTo(m.x + 5 * s, m.y - 9 * s);
      g.lineTo(m.x, m.y - 2 * s);
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.4 * s;
      g.stroke();
      g.restore();

      this.text(m.label, m.x, m.y - 15 * s, {
        size: 13 * s, weight: 600, fill, align: 'center', inkWidth: 4 * s,
      });
    }
  }

  // ── Centre screens ────────────────────────────────────────────────────────

  private drawCountdown(st: HudState, s: number): void {
    const g = this.g;
    const cx = this.w / 2 - 190 * s;
    // No filled plate: numeral sits high (h*0.30) so the player in the
    // centre-bottom third stays visible through the countdown.
    const cy = this.h * 0.21;
    const nRaw = Math.ceil(st.countdownT);
    const n = clamp(nRaw, 1, 3);
    const sinceChange = clamp01(nRaw - st.countdownT);
    const pop = 1 + Math.max(0, 1 - sinceChange * 2.5) * 0.3;

    this.text(String(n), cx, cy + 46 * s, {
      size: 104 * s * pop, weight: 900, fill: GOLD, align: 'center',
      inkWidth: 10 * s, skew: -0.05,
    });
    // Thin gold underline bar under the numeral.
    g.save();
    g.fillStyle = GOLD;
    g.strokeStyle = INK;
    g.lineWidth = 2 * s;
    g.beginPath();
    g.rect(cx - 90 * s, cy + 60 * s, 180 * s, 5 * s);
    g.fill();
    g.stroke();
    g.restore();
    this.text('GET READY', cx, cy + 90 * s, {
      size: 15 * s, weight: 800, fill: PAPER, align: 'center', tracking: 4 * s,
      inkWidth: 4 * s,
    });
  }

  private drawGoal(st: HudState, s: number, t: number): void {
    const g = this.g;
    const cx = this.w / 2 - 270 * s;
    const cy = this.h * 0.62;
    const pulse = 1 + Math.sin(t * 10) * 0.02 * this.goalAnim;
    const grow = 0.8 + 0.2 * this.goalAnim;
    const pw = Math.min(400 * s * grow * pulse, this.w - 28 * s);
    const ph = 104 * s * grow;

    this.plate(cx - pw / 2, cy - ph / 2, pw, ph, s, GOLD, INK);
    this.text('GOAL!', cx, cy + 22 * s, {
      size: 62 * s * grow * pulse, weight: 900, fill: INK, align: 'center',
      inkWidth: 0, skew: -0.06, tracking: 2 * s,
    });

    const scorerText = st.scorerName || st.lastEvent;
    let subBottom = cy + ph / 2;
    if (scorerText) {
      const sw = 340 * s;
      const sh = 36 * s;
      const sy = subBottom + 14 * s;
      this.plate(cx - sw / 2, sy, sw, sh, s);
      this.text(scorerText, cx, sy + sh - 11 * s, {
        size: 16 * s, weight: 700, fill: PAPER, align: 'center',
      });
      subBottom = sy + sh;
    }

    // Pink EKG heartbeat strip, animated by t.
    const ew = Math.min(430 * s, this.w - 28 * s);
    const eh = 40 * s;
    const ex = cx - ew / 2;
    const ey = subBottom + 16 * s;
    const ecy = ey + eh / 2;
    this.plate(ex, ey, ew, eh, s, 'rgba(26,18,52,0.5)', PINK_EKG);

    g.save();
    g.beginPath();
    g.rect(ex + 4 * s, ey + 2 * s, ew - 8 * s, eh - 4 * s);
    g.clip();
    const period = 120 * s;
    const speedPx = 170 * s;
    const passes: Array<[string, number, number]> = [
      ['rgba(255,93,162,0.28)', 7 * s, 0.9],
      [PINK_EKG, 3 * s, 1],
    ];
    for (const [color, lw, alphaScale] of passes) {
      g.save();
      g.globalAlpha = g.globalAlpha * alphaScale;
      g.strokeStyle = color;
      g.lineWidth = lw;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.beginPath();
      for (let x = ex; x <= ex + ew; x += 4 * s) {
        const u = (((x - ex + t * speedPx) % period) + period) % period / period;
        const yy = ecy + ekgOffset(u) * 17 * s;
        if (x === ex) g.moveTo(x, yy);
        else g.lineTo(x, yy);
      }
      g.stroke();
      g.restore();
    }
    // Travelling bright dot riding the trace.
    const dotTravel = ((t * speedPx) % ew + ew) % ew;
    const dotU = (dotTravel % period) / period;
    g.beginPath();
    g.arc(ex + dotTravel, ecy + ekgOffset(dotU) * 17 * s, 3.4 * s, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.restore();
  }

  private drawFinished(stats: HudStats, st: HudState, s: number, t: number): void {
    const cx = this.w / 2;
    const cy = this.h * 0.5;
    const pw = Math.min(540 * s, this.w - 28 * s);
    const ph = 360 * s;
    const px = cx - pw / 2;
    const py = cy - ph / 2;
    this.plate(px, py, pw, ph, s, PLATE_FILL, GOLD);

    this.text('FULL TIME', cx, py + 44 * s, {
      size: 15 * s, weight: 800, fill: GOLD, align: 'center', tracking: 4 * s,
    });
    this.text(String(st.score[0]) + ' — ' + String(st.score[1]), cx, py + 124 * s, {
      size: 74 * s, weight: 900, fill: PAPER, align: 'center', inkWidth: 5 * s, skew: -0.04,
    });
    this.text('BLUE', cx - 58 * s, py + 150 * s, {
      size: 13 * s, weight: 800, fill: BLUE_BRIGHT, align: 'center', tracking: 2 * s,
    });
    this.text('RED', cx + 58 * s, py + 150 * s, {
      size: 13 * s, weight: 800, fill: RED_BRIGHT, align: 'center', tracking: 2 * s,
    });

    this.rule(cx - pw * 0.36, py + 170 * s, pw * 0.72, s, 'rgba(246,236,215,0.5)');

    const cells: Array<[string, number, number, number]> = [
      ['SHOTS', stats.shots, 0, 0],
      ['PASSES', stats.passes, 1, 0],
      ['TACKLES WON', stats.tacklesWon, 0, 1],
      ['SAVES', stats.saves, 1, 1],
    ];
    const cellW = Math.min(190 * s, pw * 0.38);
    for (const [label, value, colIdx, rowIdx] of cells) {
      const cellX = cx + (colIdx === 0 ? -cellW - 14 * s : 14 * s);
      const rowY = py + (208 + rowIdx * 42) * s;
      this.text(label, cellX, rowY, {
        size: 11 * s, weight: 700, fill: DIM, align: 'left', tracking: 1.5 * s,
      });
      this.text(String(value), cellX + cellW, rowY + 2 * s, {
        size: 24 * s, weight: 800, fill: PAPER, align: 'right',
      });
    }

    if ((t * 1.4) % 1 < 0.65) {
      this.text('ENTER — PLAY AGAIN', cx, py + ph - 22 * s, {
        size: 16 * s, weight: 800, fill: GOLD, align: 'center', tracking: 2 * s,
      });
    }
  }

  private drawMenu(st: HudState, s: number, t: number): void {
    const g = this.g;
    g.save();
    g.fillStyle = 'rgba(12,8,28,0.46)';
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
    this.plate(px, py, pw, ph, s, PLATE_FILL, GOLD);

    const titleSize = Math.min(78 * s, pw * 0.155);
    this.text('INK STRIKER', cx, py + titleSize + 34 * s, {
      size: titleSize, weight: 900, fill: GOLD, align: 'center',
      inkWidth: 6 * s, skew: -0.045, tracking: 2 * s,
    });
    this.text('snow soccer · first to the final whistle', cx, py + titleSize + 64 * s, {
      size: 15 * s, weight: 600, fill: DIM, align: 'center',
    });

    this.rule(cx - pw * 0.3, py + titleSize + 84 * s, pw * 0.6, s, GOLD_DARK);

    const left = ['W Run · S Back', 'A/D Turn', 'SHIFT Sprint', 'SPACE Dodge (shield)', 'LMB Kick (hold)'];
    const right = ['RMB Pass', 'Q Flick · F Lob', 'E Tackle (slide)', 'R Request Ball', 'Mouse Look · C Cam'];
    const colW = pw * 0.4;
    const colXs = [cx - colW - 10 * s, cx + 10 * s];
    const rowsY = py + titleSize + 112 * s;
    const lineH = 23 * s;
    [left, right].forEach((col, ci) => {
      col.forEach((line, ri) => {
        const lx = colXs[ci]!;
        const ly = rowsY + ri * lineH;
        g.save();
        g.fillStyle = GOLD;
        g.fillRect(lx, ly - 9 * s, 6 * s, 6 * s);
        g.restore();
        this.text(line, lx + 15 * s, ly, {
          size: 13.5 * s, weight: 600, fill: PAPER, align: 'left',
        });
      });
    });

    // Role picker: main.ts owns the 1/2 keys and calls setHuman(); the HUD only
    // reads HUMAN.role back and paints the active chip gold.
    const roleGeom = this.rolePickerRects(s);
    this.drawRolePicker(cx, roleGeom[0]!.y, 208 * s, 46 * s, s, t);

    const btnW = 210 * s, btnH = 42 * s, btnX = cx - btnW / 2, btnY = py + ph - 100 * s;
    this.plate(btnX, btnY, btnW, btnH, s, GOLD, INK);
    this.text('▶ PLAY', cx, btnY + btnH - 13.5 * s, {
      size: 19 * s, weight: 900, fill: INK, align: 'center', tracking: 3 * s,
    });
    if ((t * 1.3) % 1 < 0.65) {
      this.text('PRESS ENTER OR CLICK TO PLAY', cx, py + ph - 40 * s, {
        size: 12 * s, weight: 800, fill: PAPER, align: 'center', tracking: 2 * s,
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
        size: 11 * s, weight: 700, fill: GOLD, align: 'center', tracking: 1.2 * s,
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

    // Per-glyph advance sum, exactly as text() lays tracked strings out, so the
    // "PRESS [n] LABEL" group can be centred inside its chip.
    const measure = (txt: string, size: number, weight: number, tracking: number): number => {
      g.save();
      g.font = weight + ' ' + Math.max(1, Math.round(size)) + 'px ' + FONT;
      let total = 0;
      for (const ch of txt) total += g.measureText(ch).width + tracking;
      g.restore();
      return total - tracking;
    };

    const pressSize = 10 * s;
    const pressTrack = 1.6 * s;
    const labelSize = 13 * s;
    const labelTrack = 1.2 * s;
    const pressW = measure('PRESS', pressSize, 800, pressTrack);
    const kw = 21 * s;

    for (const o of opts) {
      this.plate(
        o.x, y, w, h, s,
        o.sel ? GOLD : PLATE_FILL_SOFT,
        o.sel ? INK : 'rgba(246,236,215,0.42)',
      );

      const labelW = measure(o.label, labelSize, 900, labelTrack);
      const groupW = pressW + 7 * s + kw + 8 * s + labelW;
      const gx = o.x + (w - groupW) / 2;
      const labelX = gx + pressW + 7 * s + kw + 8 * s;
      const midY = y + h * 0.5;

      this.text('PRESS', gx, midY + 3.2 * s, {
        size: pressSize, weight: 800, tracking: pressTrack, align: 'left',
        fill: o.sel ? 'rgba(23,16,43,0.72)' : DIM,
      });

      // Key box: ink square on the gold chip, gold-outlined dark square otherwise.
      const kx = gx + pressW + 7 * s;
      const ky = midY - kw / 2;
      this.slantPath(kx, ky, kw, kw, 3 * s);
      g.save();
      g.fillStyle = o.sel ? INK : 'rgba(18,12,38,0.75)';
      g.fill();
      g.lineJoin = 'miter';
      g.strokeStyle = o.sel ? INK : GOLD;
      g.lineWidth = 2.2 * s;
      g.stroke();
      g.restore();
      this.text(o.num, kx + kw / 2, ky + kw - 6.2 * s, {
        size: 12 * s, weight: 900, fill: GOLD, align: 'center',
      });

      this.text(o.label, labelX, midY + 4.4 * s, {
        size: labelSize, weight: 900, tracking: labelTrack, align: 'left',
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
   *  view around it, player faces/aims where the reticle points. */
  private drawReticle(st: HudState, s: number, t: number): void {
    void t;
    const g = this.g;
    const cx = this.w * 0.60, cy = this.h * 0.56; // right + lower, per feedback
    const charging = st.player.charging;
    const r = 17 * s; // fixed size: never moves or grows
    const col = charging ? GOLD : PAPER;
    g.save();
    const passes: Array<[string, number]> = [[INK, 8 * s], [col, 4 * s]];
    for (const [style, lw] of passes) {
      g.strokeStyle = style; g.lineWidth = lw; g.lineCap = 'round';
      g.beginPath(); g.arc(cx - 15 * s, cy, r, Math.PI * 0.65, Math.PI * 1.35); g.stroke(); // "("
      g.beginPath(); g.arc(cx + 15 * s, cy, r, -Math.PI * 0.35, Math.PI * 0.35); g.stroke(); // ")"
    }
    g.fillStyle = col;
    g.beginPath(); g.arc(cx, cy, 2.6 * s, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  private drawPaused(st: HudState, s: number): void {
    const cx = this.w / 2;
    const cy = this.h * 0.42;
    const pw = 310 * s;
    const ph = 118 * s;
    this.plate(cx - pw / 2, cy - ph / 2, pw, ph, s, PLATE_FILL, GOLD);
    this.text('PAUSED', cx, cy + 8 * s, {
      size: 44 * s, weight: 900, fill: PAPER, align: 'center', tracking: 5 * s, skew: -0.04,
    });
    this.text(st.touch ? 'TAP ❚❚ TO RESUME' : 'ESC / P TO RESUME', cx, cy + 38 * s, {
      size: 12 * s, weight: 700, fill: DIM, align: 'center', tracking: 2 * s,
    });
  }

  private drawFlash(st: HudState): void {
    const flash = clamp01(st.goalFlash);
    if (flash <= 0.01) return;
    const g = this.g;
    const cx = this.w / 2;
    const cy = this.h / 2;
    const r1 = Math.max(this.w, this.h) * 0.75;
    const grad = g.createRadialGradient(cx, cy, Math.min(this.w, this.h) * 0.32, cx, cy, r1);
    grad.addColorStop(0, 'rgba(255,244,214,0)');
    grad.addColorStop(0.65, 'rgba(255,232,170,0)');
    grad.addColorStop(1, 'rgba(255,238,196,' + (flash * 0.25).toFixed(3) + ')');
    g.save();
    g.fillStyle = grad;
    g.fillRect(0, 0, this.w, this.h);
    g.restore();
  }
}
