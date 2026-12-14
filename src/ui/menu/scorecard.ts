/**
 * Post-match scorecard.
 *
 * Not a Screen: the menu shell does not host it. main.ts mounts it over the
 * still-rendering pitch the moment a match ends, so it owns a full-screen root
 * of its own and tears that root down again in hide().
 */
import { el } from './types';

export interface ScoreAction {
  label: string;
  primary?: boolean;
  onClick(): void;
}

export interface ScoreData {
  /** 'FULL TIME' | 'MATCH 2 OF 4' | 'SEASON COMPLETE' | 'DAILY CHALLENGE' */
  title: string;
  /** Goals. */
  blue: number;
  red: number;
  result: 'W' | 'L' | 'D';
  /** Share of possession for the blue team, 0..1. Omit when untracked. */
  possessionBlue?: number;
  stats: { shots: number; passes: number; tacklesWon: number; saves: number };
  /** Extra two-sided stat rows, drawn as bars. Values are raw numbers. */
  rows?: Array<{ label: string; blue: number; red: number }>;
  /** The human player's own match stats — one value each, not blue-vs-red. */
  kpis?: Array<{ label: string; value: string }>;
  /** e.g. 'KIT UNLOCKED: FROST' — a gold ribbon under the score. */
  ribbon?: string;
  /** Team labels; default to the house names when omitted. */
  blueName?: string;
  redName?: string;
  actions: ScoreAction[];
}

const BLUE_NAME = 'INK BLUE';
const RED_NAME = 'RED';

const VERDICT: Record<ScoreData['result'], { cls: string; text: string }> = {
  W: { cls: 'w', text: 'WIN' },
  L: { cls: 'l', text: 'LOSS' },
  D: { cls: 'd', text: 'DRAW' },
};

interface BarFill {
  blue: HTMLElement;
  red: HTMLElement;
  /** Target widths, percent of the track. */
  bluePct: number;
  redPct: number;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export class Scorecard {
  private root: HTMLDivElement | null = null;
  private abort: AbortController | null = null;
  private raf: number | undefined;

  constructor() {
    // Nothing is mounted until a match ends; main.ts calls show().
  }

  get isOpen(): boolean {
    return this.root !== null;
  }

  show(data: ScoreData): void {
    this.hide();

    const abort = new AbortController();
    this.abort = abort;

    const root = el('div', 'im');
    root.style.position = 'fixed';
    root.style.top = '0';
    root.style.right = '0';
    root.style.bottom = '0';
    root.style.left = '0';
    // Above #onboard (25) and #runcard (26): the result card is the top layer.
    root.style.zIndex = '30';
    root.style.display = 'grid';
    root.style.placeItems = 'center';
    root.style.padding = '16px'; // keeps the card off the screen edge on phones
    root.style.background = 'rgba(6, 9, 14, 0.74)';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', data.title);
    // The full-time card sits over the same cooled-down pitch as the menu, so
    // the dark card does not have to fight a bright lavender stadium behind it.
    document.body.classList.add('scorecard-open');

    const { card, fills } = this.build(data, abort.signal);
    root.appendChild(card);
    (document.getElementById('app') ?? document.body).appendChild(root);
    this.root = root;

    // The bars are in the DOM at width 0. Commit that first layout, then set the
    // real widths so menu.css's 520ms width transition runs on every show.
    if (fills.length > 0) {
      this.raf = window.requestAnimationFrame(() => {
        this.raf = undefined;
        void root.offsetWidth;
        for (const fill of fills) {
          fill.blue.style.width = fill.bluePct.toFixed(2) + '%';
          fill.red.style.width = fill.redPct.toFixed(2) + '%';
        }
      });
    }
  }

  hide(): void {
    if (this.raf !== undefined) {
      window.cancelAnimationFrame(this.raf);
      this.raf = undefined;
    }
    this.abort?.abort();
    this.abort = null;
    this.root?.remove();
    this.root = null;
    document.body.classList.remove('scorecard-open');
  }

  private build(data: ScoreData, signal: AbortSignal): { card: HTMLDivElement; fills: BarFill[] } {
    const card = el('div', 'im-card im-score');

    card.appendChild(el('div', 'ft', data.title));

    const verdict = VERDICT[data.result];
    card.appendChild(el('div', `verdict ${verdict.cls}`, verdict.text));

    const line = el('div', 'line');
    line.append(
      el('div', 'team blue', data.blueName ?? BLUE_NAME),
      el('div', 'score', `${data.blue} \u2013 ${data.red}`),
      el('div', 'team red', data.redName ?? RED_NAME),
    );
    card.appendChild(line);

    if (data.ribbon) card.appendChild(el('div', 'im-pill gold', data.ribbon));

    // ---- player KPIs ------------------------------------------------------
    const kpis = data.kpis ?? [];
    if (kpis.length > 0) {
      const grid = el('div', 'im-stats');
      for (const kpi of kpis) {
        const box = el('div', 'im-stat');
        box.append(el('div', 'k', kpi.label), el('div', 'v', kpi.value));
        grid.appendChild(box);
      }
      card.appendChild(grid);
    }

    // ---- bars -------------------------------------------------------------
    const bars = el('div', 'bars');
    const fills: BarFill[] = [];

    const addRow = (label: string, bluePct: number, redPct: number, value: string): void => {
      const row = el('div', 'bar-row');
      const bar = el('div', 'bar');
      const blueFill = el('i', 'blue');
      const redFill = el('i', 'red');
      blueFill.style.width = '0%';
      redFill.style.width = '0%';
      bar.append(blueFill, redFill);
      row.append(el('div', 'lbl', label), bar, el('div', 'val', value));
      bars.appendChild(row);
      fills.push({ blue: blueFill, red: redFill, bluePct, redPct });
    };

    // Possession and extra rows are both optional; with neither, there are no bars.
    if (data.possessionBlue !== undefined) {
      const possession = Math.round(clamp01(data.possessionBlue) * 100);
      addRow('POSSESSION', possession, 100 - possession, `${possession}% / ${100 - possession}%`);
    }

    for (const extra of data.rows ?? []) {
      const total = extra.blue + extra.red;
      // 0 / 0 would divide by zero; a centred bar reads as "nothing happened".
      const pct = total > 0 ? (extra.blue / total) * 100 : 50;
      addRow(extra.label, pct, 100 - pct, `${extra.blue} / ${extra.red}`);
    }
    if (fills.length > 0) card.appendChild(bars);

    // ---- actions ----------------------------------------------------------
    if (data.actions.length > 0) {
      const acts = el('div', 'acts');
      for (const action of data.actions) {
        const button = el('button', action.primary ? 'im-cta' : 'im-cta ghost', action.label);
        button.type = 'button';
        button.addEventListener('click', () => action.onClick(), { signal });
        acts.appendChild(button);
      }
      card.appendChild(acts);
    }

    return { card, fills };
  }
}
