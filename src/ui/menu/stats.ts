/**
 * Career stats screen — lifetime totals, the W/D/L record and the last few
 * matches. Hosted by the shell (one .im-card in the stage); it renders purely
 * from the model it is refreshed with and keeps no state of its own.
 */
import type { MatchRecord, MenuActions, MenuModel, Screen } from './types';
import { el } from './types';

/** Three rows keeps the card inside the stage on a 720p screen with data. */
const HISTORY_CAP = 3;

const MONTHS = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
];

/** menu.css paints .im-dot w/l/d for a season result. */
const DOT_CLASS: Record<MatchRecord['result'], string> = {
  W: 'im-dot w',
  L: 'im-dot l',
  D: 'im-dot d',
};

/** ISO timestamp -> '14 DEC'; unparseable values are shown as stored. */
function shortDate(iso: string): string {
  if (!iso) return '\u2014';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const date = new Date(parsed);
  return `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** Newest first, capped. Undated legacy records keep their order at the end. */
function recentFirst(history: MatchRecord[]): MatchRecord[] {
  return history
    .slice()
    .sort((a, b) => {
      if (!a.date && !b.date) return 0;
      if (!a.date) return 1;
      if (!b.date) return -1;
      return b.date.localeCompare(a.date);
    })
    .slice(0, HISTORY_CAP);
}

/** Small date label; .im-xp-label is the design system's meta text. */
function dateLabel(iso: string): HTMLDivElement {
  const node = el('div', 'im-xp-label', shortDate(iso));
  node.style.color = 'var(--ink-soft)';
  return node;
}

function statBox(label: string, value: string): HTMLDivElement {
  const box = el('div', 'im-stat');
  box.append(el('div', 'k', label), el('div', 'v', value));
  return box;
}

/** Goal difference reads as +3 / -1 / 0, never as a bare sign. */
function formatDiff(diff: number): string {
  if (diff > 0) return `+${diff}`;
  return String(diff);
}

export function createStatsScreen(actions: MenuActions): Screen {
  const root = el('div', 'im-card');
  let model: MenuModel | null = null;

  // Built once so the listener survives re-renders.
  const back = el('button', 'im-cta ghost', 'BACK TO MENU');
  back.type = 'button';
  back.addEventListener('click', () => {
    actions.click();
    actions.show('home');
  });

  function render(): void {
    if (!model) return;
    const m = model;
    root.replaceChildren();

    root.appendChild(el('div', 'im-card-title', 'CAREER'));

    // ---- win rate ---------------------------------------------------------
    // The one number a player actually cares about, so it gets the ring rather
    // than another dark box.
    const rate = m.totals.played > 0 ? Math.round((m.totals.wins / m.totals.played) * 100) : 0;
    const rateRow = el('div', 'im-rate');
    const ring = el('div', 'ring');
    ring.style.setProperty('--p', String(rate));
    ring.appendChild(el('span', undefined, `${rate}%`));
    const legend = el('div', 'legend');
    legend.append(
      el('b', undefined, 'WIN RATE'),
      el('em', undefined, `${m.totals.wins} W \u00b7 ${m.totals.draws} D \u00b7 ${m.totals.losses} L`),
    );
    rateRow.append(ring, legend);
    root.appendChild(rateRow);

    // ---- lifetime totals --------------------------------------------------
    const totals = el('div', 'im-grid c3');
    totals.append(
      statBox('MATCHES', String(m.totals.played)),
      statBox('GOALS', `${m.totals.goalsFor}\u2013${m.totals.goalsAgainst}`),
      statBox('GOAL DIFF', formatDiff(m.totals.goalsFor - m.totals.goalsAgainst)),
    );
    root.appendChild(totals);

    // ---- record -----------------------------------------------------------
    const record = el('div', 'im-section');
    record.appendChild(el('h3', undefined, 'RECORD'));
    const recordGrid = el('div', 'im-wdl');
    for (const [cls, label, value] of [
      ['w', 'WIN', String(m.totals.wins)],
      ['d', 'DRAW', String(m.totals.draws)],
      ['l', 'LOSS', String(m.totals.losses)],
    ] as const) {
      const box = el('div', cls, value);
      box.appendChild(el('small', undefined, label));
      recordGrid.appendChild(box);
    }
    record.appendChild(recordGrid);
    root.appendChild(record);

    // ---- recent matches ---------------------------------------------------
    const recent = el('div', 'im-section');
    recent.appendChild(el('h3', undefined, 'RECENT MATCHES'));
    const matches = recentFirst(m.history);
    if (matches.length === 0) {
      recent.appendChild(el('div', 'im-card-sub', 'No matches played yet.'));
    } else {
      for (const match of matches) {
        const row = el('div', 'im-row');
        row.style.margin = '4px 0';
        const score = el('div', 'im-pill', `${match.blue} \u2013 ${match.red}`);
        score.style.padding = '5px 10px';
        score.style.fontSize = '14px';
        row.append(el('div', DOT_CLASS[match.result], match.result), score, dateLabel(match.date));
        recent.appendChild(row);
      }
    }
    root.appendChild(recent);

    root.appendChild(back);
  }

  return {
    el: root,
    refresh(m: MenuModel): void {
      model = m;
      render();
    },
    destroy(): void {
      model = null;
      root.replaceChildren();
    },
  };
}
