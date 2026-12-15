/**
 * Home screen — the "MATCHDAY" hub.
 *
 * Redesigned as a game hub rather than a settings form: a header ribbon, the
 * season title, a four-node season path (result badges + next-match pulse +
 * the next kit reward), two mode tiles (daily / quick play), one big gold
 * KICK OFF button, the loadout slots and a quiet controls link.
 *
 * The live 3D pitch keeps rendering behind it (main.ts never stops the menu
 * phase), so this is an overlay, not a separate page.
 *
 * Everything it can change goes through MenuActions; the screen owns no state
 * that matters beyond whether the controls panel is open.
 */
import type { MenuActions, MenuModel, Screen } from './types';
import { el, hex } from './types';
import { KITS, SEASON_DIFFICULTY } from '../../game/progress';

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

/** One node of the season path. */
interface PathNode {
  state: 'w' | 'l' | 'd' | 'now' | 'next';
  glyph: string;
  label: string;
  diff: number;
}

function seasonPath(m: MenuModel): PathNode[] {
  const out: PathNode[] = [];
  for (let i = 0; i < m.season.length; i++) {
    const r = m.season.results[i];
    const diff = SEASON_DIFFICULTY[i] ?? 1;
    if (r === 'W') out.push({ state: 'w', glyph: '✓', label: 'WIN', diff });
    else if (r === 'L') out.push({ state: 'l', glyph: '✕', label: 'LOSS', diff });
    else if (r === 'D') out.push({ state: 'd', glyph: '=', label: 'DRAW', diff });
    else if (i === m.season.match && !m.season.complete) out.push({ state: 'now', glyph: String(i + 1), label: 'NEXT', diff });
    else out.push({ state: 'next', glyph: String(i + 1), label: `M${i + 1}`, diff });
  }
  return out;
}

export function createHomeScreen(actions: MenuActions): Screen {
  const root = el('div', 'im-card im-home');
  let controlsOpen = false;
  let model: MenuModel | null = null;

  const go = (fn: () => void): void => {
    actions.click();
    fn();
  };

  function renderControls(): HTMLElement {
    const box = el('div', 'im-section hm-controls');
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
    return box;
  }

  function render(): void {
    if (!model) return;
    const m = model;
    root.replaceChildren();

    // ---- header ribbon ---------------------------------------------------
    const bar = el('div', 'hm-bar');
    const ribbon = el('div', 'hm-ribbon');
    ribbon.append(el('i', 'hm-live'), document.createTextNode('MATCHDAY'));
    const remaining = m.season.length - m.season.match;
    const seasonTag = m.season.complete
      ? 'SEASON 1 · COMPLETE'
      : `SEASON 1 · ${m.season.match + 1} OF ${m.season.length}`;
    bar.append(ribbon, el('div', 'hm-bar-sp'), el('div', 'hm-formtag', seasonTag));
    root.appendChild(bar);

    // ---- title block -----------------------------------------------------
    const head = el('div', 'hm-head');
    const kicker = el('div', 'hm-kicker');
    kicker.append(el('span', 'hm-kick-lab', m.season.complete ? 'SEASON COMPLETE' : 'SEASON 1 · ROAD TO GLORY'), el('span', 'hm-kick-rule'));
    head.appendChild(kicker);
    const title = el('div', 'hm-title');
    title.append(el('span', undefined, m.season.complete ? 'CUP' : 'DUSK'), document.createTextNode(' '),
      el('span', 'gold', m.season.complete ? 'WON!' : 'CUP'));
    head.appendChild(title);
    const sub = el('div', 'hm-sub');
    if (m.season.complete) {
      sub.textContent = 'You lifted the cup. Start a new run for fresh rewards.';
    } else if (m.season.match === 0) {
      sub.textContent = 'Four matches. One cup. Beat them all to unlock the Obsidian kit.';
    } else {
      sub.textContent = `${m.season.wins} win${m.season.wins === 1 ? '' : 's'} banked · ${remaining} match${remaining === 1 ? '' : 'es'} left · next difficulty ×${m.season.difficulty.toFixed(2)}.`;
    }
    head.appendChild(sub);
    root.appendChild(head);

    // ---- season path -----------------------------------------------------
    const path = el('div', 'hm-track');
    const nodes = seasonPath(m);
    nodes.forEach((n, i) => {
      const col = el('div', 'hm-nodecol ' + n.state);
      const node = el('div', 'hm-node ' + n.state);
      node.textContent = n.glyph;
      if (n.state === 'now') node.setAttribute('aria-label', `Match ${i + 1}, next`);
      const lab = el('div', 'hm-nodelab ' + n.state, n.label);
      const diff = el('div', 'hm-nodediff', '×' + n.diff.toFixed(2));
      col.append(node, lab, diff);
      path.appendChild(col);
      if (i < nodes.length - 1) {
        const doneUpTo = m.season.results[i] !== undefined;
        path.appendChild(el('div', 'hm-link' + (doneUpTo ? ' on' : '')));
      }
    });

    // reward node: the next kit still locked behind wins
    const nextKit = m.kits.find((k) => k.winsNeeded > m.season.wins) ?? null;
    const reward = el('div', 'hm-nodecol hm-rewardcol');
    const rNode = el('div', 'hm-reward ' + (nextKit ? '' : 'won'));
    if (nextKit) {
      const sw = el('div', 'hm-rew-swatch');
      sw.style.background = hex(nextKit.jersey);
      rNode.appendChild(sw);
      rNode.appendChild(el('span', 'hm-rew-tag', 'KIT'));
      reward.append(rNode,
        el('div', 'hm-nodelab', nextKit.name.split(' ')[0]),
        el('div', 'hm-nodediff', `at ${nextKit.winsNeeded} win${nextKit.winsNeeded === 1 ? '' : 's'}`));
    } else {
      rNode.textContent = '🏆';
      reward.append(rNode, el('div', 'hm-nodelab', 'CUP'), el('div', 'hm-nodediff', 'all kits'));
    }
    path.appendChild(el('div', 'hm-link' + (m.season.complete ? ' on' : '')));
    path.appendChild(reward);
    root.appendChild(path);

    // ---- the one big CTA -------------------------------------------------
    const cta = el('button', 'im-cta hm-kick') as HTMLButtonElement;
    cta.type = 'button';
    const ctaMain = el('span', 'hm-kick-main');
    ctaMain.append(el('span', 'hm-kick-ico', m.season.complete ? '↻' : '▶'), el('span', undefined, m.season.complete ? 'NEW SEASON' : 'KICK OFF'));
    cta.append(ctaMain);
    const ctaSub = m.season.complete
      ? 'RESET THE RUN · BACK TO MATCH 1'
      : `SEASON · MATCH ${m.season.match + 1} OF ${m.season.length} · ×${m.season.difficulty.toFixed(2)}`;
    cta.appendChild(el('span', 'hm-kick-sub', ctaSub));
    cta.addEventListener('click', () => { actions.click(); actions.startSeason(); });
    root.appendChild(cta);

    // ---- secondary modes: daily target + quick play ----------------------
    const modes = el('div', 'hm-modes');

    const daily = el('button', 'hm-tile daily' + (m.daily.ready ? '' : ' off')) as HTMLButtonElement;
    daily.type = 'button';
    daily.title = m.daily.ready ? 'Start today\'s daily challenge' : 'Come back tomorrow';
    if (m.daily.ready) {
      daily.addEventListener('click', () => { actions.click(); actions.startDaily(); });
    } else {
      daily.disabled = true;
    }
    const dIco = el('div', 'hm-tile-ico', '🎯');
    const dTxt = el('div', 'hm-tile-txt');
    dTxt.append(el('b', undefined, 'DAILY'), el('i', undefined, m.daily.ready ? `Score ${m.daily.target} goals in one match` : 'Done for today — back tomorrow'));
    const dChip = el('span', 'hm-chip' + (m.daily.ready ? ' ready' : ' done'), m.daily.ready ? 'READY' : 'DONE');
    daily.append(dIco, dTxt, dChip);

    const quick = el('button', 'hm-tile quick') as HTMLButtonElement;
    quick.type = 'button';
    quick.title = 'A single match with nothing on the line';
    quick.addEventListener('click', () => { actions.click(); actions.play(); });
    const qIco = el('div', 'hm-tile-ico', '⚡');
    const qTxt = el('div', 'hm-tile-txt');
    qTxt.append(el('b', undefined, 'QUICK PLAY'), el('i', undefined, 'One match, no stakes'));
    quick.append(qIco, qTxt, el('span', 'hm-chip go', 'PLAY'));

    modes.append(daily, quick);
    root.appendChild(modes);

    // ---- loadout slots ---------------------------------------------------
    const slots = el('div', 'hm-loadout');
    slots.appendChild(el('div', 'hm-load-lab', 'LOADOUT'));

    const kit = KITS.find((k) => k.id === m.equippedKitId) ?? KITS[0]!;
    const kitBtn = el('button', 'im-slot hm-slot') as HTMLButtonElement;
    kitBtn.type = 'button';
    kitBtn.title = 'Open the kit locker';
    const kitSwatch = el('div', 'swatch');
    kitSwatch.style.background = hex(kit.jersey);
    const kitTxt = el('div', 'txt');
    kitTxt.append(el('b', undefined, kit.name), el('i', undefined, 'KIT'));
    kitBtn.append(kitSwatch, kitTxt, el('span', 'hm-chev', '›'));
    kitBtn.addEventListener('click', () => go(() => actions.show('kit')));

    const roleBtn = el('button', 'im-slot hm-slot') as HTMLButtonElement;
    roleBtn.type = 'button';
    roleBtn.title = 'Switch between striker and goalkeeper';
    const roleSwatch = el('div', 'swatch');
    roleSwatch.style.background = m.role === 'keeper' ? '#b4f22a' : '#2b6fe9';
    const roleTxt = el('div', 'txt');
    roleTxt.append(
      el('b', undefined, m.role === 'keeper' ? 'GOALKEEPER' : 'STRIKER'),
      el('i', undefined, 'ROLE'),
    );
    roleBtn.append(roleSwatch, roleTxt, el('span', 'hm-chev', '›'));
    roleBtn.addEventListener('click', () => go(() => {
      actions.setRole(m.role === 'keeper' ? 'striker' : 'keeper');
    }));

    const slotGrid = el('div', 'im-slots hm-slots');
    slotGrid.append(kitBtn, roleBtn);
    slots.appendChild(slotGrid);
    root.appendChild(slots);

    // ---- footnote: controls link + record -------------------------------
    const foot = el('div', 'hm-foot');
    const controlsBtn = el('button', 'hm-link', controlsOpen ? 'HIDE CONTROLS ▴' : 'CONTROLS ▾') as HTMLButtonElement;
    controlsBtn.type = 'button';
    controlsBtn.addEventListener('click', () => {
      controlsOpen = !controlsOpen;
      actions.click();
      render();
    });
    const form = m.totals.played
      ? `CAREER · ${m.totals.wins}W ${m.totals.draws}D ${m.totals.losses}L · ${m.totals.goalsFor} GOALS`
      : 'CAREER · NO MATCHES YET';
    foot.append(controlsBtn, el('span', 'hm-form', form));
    root.appendChild(foot);

    if (controlsOpen) root.appendChild(renderControls());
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
