/**
 * Home screen — the animated main menu card.
 *
 * Layout follows the reference trailer's battle card: a cream plate with a
 * three-colour logo, a mode cycler, season progress dots, two dark stat boxes,
 * two equipment slots and one big green CTA. The live 3D pitch keeps rendering
 * behind it (main.ts never stops the menu phase), so this is an overlay, not a
 * separate page.
 *
 * Everything it can change goes through MenuActions; the screen owns no state
 * that matters beyond the current mode and whether the controls panel is open.
 */
import type { MenuActions, MenuModel, Screen } from './types';
import { el, hex } from './types';
import { KITS } from '../../game/progress';

type Mode = 'season' | 'daily' | 'friendly';

const MODES: Mode[] = ['season', 'daily', 'friendly'];

const MODE_LABEL: Record<Mode, string> = {
  season: 'SEASON',
  daily: 'DAILY CHALLENGE',
  friendly: 'FRIENDLY',
};

const CONTROLS: Array<[string, string]> = [
  ['W A S D', 'Move'],
  ['Mouse', 'Aim'],
  ['LMB', 'Shoot (hold to charge)'],
  ['RMB', 'Pass'],
  ['SHIFT', 'Sprint'],
  ['SPACE', 'Dodge / shield'],
  ['E', 'Tackle slide'],
  ['Q / F', 'Flick / lob'],
  ['R', 'Request ball'],
  ['C', 'Camera'],
  ['1 / 2', 'Striker / keeper'],
  ['ENTER', 'Play'],
  ['S · D · K', 'Season · daily · kit'],
];

function dotClass(i: number, model: MenuModel): string {
  const r = model.season.results[i];
  if (r === 'W') return 'im-dot w';
  if (r === 'L') return 'im-dot l';
  if (r === 'D') return 'im-dot d';
  if (i === model.season.match && !model.season.complete) return 'im-dot now';
  return 'im-dot';
}

function modePillText(mode: Mode, model: MenuModel): string {
  if (mode === 'season') {
    if (model.season.complete) return 'SEASON · COMPLETE';
    return `SEASON · MATCH ${model.season.match + 1} / ${model.season.length}`;
  }
  if (mode === 'daily') {
    return model.daily.ready ? `DAILY · ${model.daily.target} GOALS` : 'DAILY · DONE TODAY';
  }
  return 'FRIENDLY · NO STAKES';
}

function modeBlurb(mode: Mode, model: MenuModel): string {
  if (mode === 'season') {
    if (model.season.complete) return 'Season finished — start a new run for more kits.';
    return `Four matches, each one harder. Next difficulty ×${model.season.difficulty.toFixed(2)}.`;
  }
  if (mode === 'daily') {
    return model.daily.ready
      ? `Score ${model.daily.target} goals in a single match. One try per day.`
      : 'Today is done. A fresh challenge arrives tomorrow.';
  }
  return 'A single match against the AI. Nothing is recorded.';
}

export function createHomeScreen(actions: MenuActions): Screen {
  const root = el('div', 'im-card');
  let mode: Mode = 'season';
  let controlsOpen = false;
  let model: MenuModel | null = null;

  const go = (fn: () => void): void => {
    actions.click();
    fn();
  };

  const setMode = (delta: number): void => {
    const at = MODES.indexOf(mode);
    mode = MODES[(at + delta + MODES.length) % MODES.length]!;
    actions.click();
    render();
  };

  const start = (): void => {
    if (mode === 'season') actions.startSeason();
    else if (mode === 'daily') actions.startDaily();
    else actions.play();
  };

  function render(): void {
    if (!model) return;
    const m = model;
    root.replaceChildren();

    // ---- logo ------------------------------------------------------------
    const logo = el('div', 'im-logo');
    logo.append(
      el('span', 'w1', 'INK'),
      el('span', 'w2', 'snow'),
      el('span', 'w3', 'STRIKER'),
    );
    root.appendChild(logo);

    // ---- mode cycler -----------------------------------------------------
    const row = el('div', 'im-row');
    const prev = el('button', 'im-arrow', '◀') as HTMLButtonElement;
    prev.type = 'button';
    prev.title = 'Previous mode';
    prev.addEventListener('click', () => setMode(-1));

    const pill = el('div', 'im-pill' + (mode === 'season' ? '' : ' gold'), modePillText(mode, m));

    const next = el('button', 'im-arrow', '▶') as HTMLButtonElement;
    next.type = 'button';
    next.title = 'Next mode';
    next.addEventListener('click', () => setMode(1));
    row.append(prev, pill, next);
    root.appendChild(row);

    // ---- season progress dots -------------------------------------------
    const dots = el('div', 'im-dots');
    for (let i = 0; i < m.season.length; i++) {
      dots.appendChild(el('div', dotClass(i, m), String(i + 1)));
    }
    root.appendChild(dots);

    root.appendChild(el('div', 'im-card-sub', modeBlurb(mode, m)));

    // ---- stat boxes ------------------------------------------------------
    const stats = el('div', 'im-stats');
    const wins = el('div', 'im-stat');
    wins.append(
      el('div', 'k', 'WINS'),
      el('div', 'ico', '🏆'),
      el('div', 'v', `${m.season.wins} / ${m.season.length}`),
    );
    const daily = el('div', 'im-stat');
    daily.append(
      el('div', 'k', 'DAILY'),
      el('div', 'ico', '⏱'),
      el('div', 'v', m.daily.ready ? 'READY' : 'DONE'),
    );
    stats.append(wins, daily);
    root.appendChild(stats);

    // ---- equipment slots -------------------------------------------------
    const slots = el('div', 'im-slots');

    const kit = KITS.find((k) => k.id === m.equippedKitId) ?? KITS[0]!;
    const kitBtn = el('button', 'im-slot') as HTMLButtonElement;
    kitBtn.type = 'button';
    kitBtn.title = 'Open the kit locker';
    const kitSwatch = el('div', 'swatch');
    kitSwatch.style.background = hex(kit.jersey);
    const kitTxt = el('div', 'txt');
    kitTxt.append(el('b', undefined, kit.name), el('i', undefined, 'KIT'));
    kitBtn.append(el('span', 'badge', '1'), kitSwatch, kitTxt);
    kitBtn.addEventListener('click', () => go(() => actions.show('kit')));

    const roleBtn = el('button', 'im-slot') as HTMLButtonElement;
    roleBtn.type = 'button';
    roleBtn.title = 'Switch between striker and goalkeeper';
    const roleSwatch = el('div', 'swatch');
    roleSwatch.style.background = m.role === 'keeper' ? '#ffd43b' : '#2b6fe9';
    const roleTxt = el('div', 'txt');
    roleTxt.append(
      el('b', undefined, m.role === 'keeper' ? 'GOALKEEPER' : 'STRIKER'),
      el('i', undefined, 'ROLE'),
    );
    roleBtn.append(el('span', 'badge', '2'), roleSwatch, roleTxt);
    roleBtn.addEventListener('click', () => go(() => {
      actions.setRole(m.role === 'keeper' ? 'striker' : 'keeper');
    }));

    slots.append(kitBtn, roleBtn);
    root.appendChild(slots);

    // ---- the one big CTA -------------------------------------------------
    const cta = el('button', 'im-cta', mode === 'season' ? 'PLAY SEASON' : mode === 'daily' ? 'PLAY DAILY' : 'PLAY') as HTMLButtonElement;
    cta.type = 'button';
    const locked = mode === 'daily' && !m.daily.ready;
    if (locked) {
      cta.disabled = true;
      cta.style.filter = 'grayscale(0.7)';
      cta.style.opacity = '0.6';
      cta.style.cursor = 'default';
      cta.textContent = 'DAILY DONE';
    } else {
      cta.addEventListener('click', () => { actions.click(); start(); });
    }
    root.appendChild(cta);

    // ---- controls (collapsed by default, keeps the old menu's discovery) --
    const controlsBtn = el('button', 'im-cta ghost', controlsOpen ? 'HIDE CONTROLS' : 'CONTROLS') as HTMLButtonElement;
    controlsBtn.type = 'button';
    controlsBtn.style.marginTop = '10px';
    controlsBtn.addEventListener('click', () => {
      controlsOpen = !controlsOpen;
      actions.click();
      render();
    });
    root.appendChild(controlsBtn);

    if (controlsOpen) {
      const box = el('div', 'im-section');
      for (const [k, label] of CONTROLS) {
        const r = el('div', 'im-row');
        r.style.margin = '3px 0';
        const key = el('div', 'im-pill');
        key.style.flex = '0 0 92px';
        key.style.fontSize = '11px';
        key.style.padding = '5px 6px';
        key.textContent = k;
        const val = el('div');
        val.style.fontSize = '12px';
        val.style.fontWeight = '800';
        val.style.flex = '1';
        val.textContent = label;
        r.append(key, val);
        box.appendChild(r);
      }
      root.appendChild(box);
    }

    // ---- season summary footer ------------------------------------------
    const footer = el('div', 'im-card-sub');
    footer.style.marginBottom = '0';
    footer.style.marginTop = '10px';
    footer.textContent = m.season.complete
      ? `Season complete · ${m.season.wins} win${m.season.wins === 1 ? '' : 's'}`
      : `${m.season.match} of ${m.season.length} played`;
    root.appendChild(footer);
  }

  return {
    el: root,
    refresh(m: MenuModel): void {
      model = m;
      // A completed daily should not leave the player parked on a dead mode.
      if (mode === 'daily' && !m.daily.ready) mode = 'season';
      render();
    },
    destroy(): void {
      model = null;
      root.replaceChildren();
    },
  };
}
