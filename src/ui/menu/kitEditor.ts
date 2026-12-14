/**
 * Kit Locker — equip a kit, tint jersey / shorts / socks, see it on a live
 * CSS-only player preview.
 *
 * `MenuModel` only carries the equipped kit, not the custom tints, so the three
 * picks live in this screen and seed themselves from the equipped kit.
 */
import type { KitView, MenuActions, MenuModel, Screen } from './types';
import { el, hex } from './types';

/** Shared 24-colour swatch palette. */
const PALETTE: readonly number[] = [
  0x2f5fd0, 0x1b2f6b, 0xe8eefc, 0x9fb4d8, 0xe0a92b, 0x2a2140, 0x241a3d, 0x120c22,
  0x8f6bff, 0xff5fa8, 0xe03131, 0xff9a3c, 0x3ddc68, 0x1f7a3a, 0x4db8ff, 0x35c8ff,
  0xffd43b, 0xf6ecd7, 0xffffff, 0x8a6f5c, 0x5a4230, 0x9b7ae0, 0x22c55e, 0x111827,
];

const SLOT_KEYS = ['jersey', 'shorts', 'socks'] as const;
type Slot = (typeof SLOT_KEYS)[number];

/** Chip label for the part the single palette below edits. */
const PART_LABEL: Record<Slot, string> = {
  jersey: 'SHIRT',
  shorts: 'SHORTS',
  socks: 'SOCKS',
};

type Colours = Record<Slot, number>;

interface TileRef {
  node: HTMLButtonElement;
  lock: HTMLDivElement;
}

interface Preview {
  node: HTMLDivElement;
  torso: HTMLDivElement;
  shorts: HTMLDivElement;
  sockL: HTMLDivElement;
  sockR: HTMLDivElement;
}

/** Ink outline; longhands keep `var(--ink)` valid in inline styles. */
function outline(node: HTMLElement, width: number, radius: string): void {
  node.style.borderWidth = `${width}px`;
  node.style.borderStyle = 'solid';
  node.style.borderColor = 'var(--ink)';
  node.style.borderRadius = radius;
}

function section(title: string, body: HTMLElement): HTMLDivElement {
  const wrap = el('div', 'im-section');
  wrap.append(el('h3', undefined, title), body);
  return wrap;
}

/** Rounded torso / shorts bar / two sock bars, recoloured by `sync()`. */
function buildPreview(): Preview {
  const node = el('div', 'im-section');

  const stage = el('div');
  stage.style.display = 'flex';
  stage.style.flexDirection = 'column';
  stage.style.alignItems = 'center';
  stage.style.gap = '4px';
  stage.style.padding = '10px 0 12px';
  stage.style.backgroundColor = 'var(--paper-dim)';
  outline(stage, 3, '14px');

  const torso = el('div');
  torso.style.width = '104px';
  torso.style.height = '66px';
  outline(torso, 3, '20px 20px 9px 9px');

  const collar = el('div');
  collar.style.width = '26px';
  collar.style.height = '7px';
  collar.style.margin = '0 auto';
  collar.style.backgroundColor = 'var(--paper)';
  outline(collar, 2.5, '0 0 8px 8px');
  collar.style.borderTopWidth = '0px';
  torso.appendChild(collar);

  const shorts = el('div');
  shorts.style.width = '86px';
  shorts.style.height = '22px';
  outline(shorts, 3, '8px');

  const sockRow = el('div');
  sockRow.style.display = 'flex';
  sockRow.style.gap = '26px';
  sockRow.style.marginTop = '4px';

  const makeSock = (): HTMLDivElement => {
    const sock = el('div');
    sock.style.width = '16px';
    sock.style.height = '26px';
    outline(sock, 3, '5px');
    sockRow.appendChild(sock);
    return sock;
  };

  const sockL = makeSock();
  const sockR = makeSock();

  stage.append(torso, shorts, sockRow);
  node.appendChild(stage);
  return { node, torso, shorts, sockL, sockR };
}

export function createKitScreen(actions: MenuActions): Screen {
  let alive = true;
  let model: MenuModel | null = null;
  let selectedId = '';
  let equippedId = '';
  /** Local tints; a missing entry falls back to the equipped kit's colour. */
  const picked: Partial<Colours> = {};
  const tiles = new Map<string, TileRef>();
  /** Which part the one shared palette edits. */
  let part: Slot = 'jersey';
  const swatches = new Map<number, HTMLButtonElement>();
  const partBtns = new Map<Slot, HTMLButtonElement>();

  // ---- skeleton (built once; refresh/sync only touch state) ---------------
  const root = el('div');
  root.style.height = '100%';
  root.style.display = 'flex';
  root.style.alignItems = 'center';
  root.style.justifyContent = 'center';

  const card = el('div', 'im-card');
  card.append(
    el('div', 'im-card-title', 'KIT LOCKER'),
    el('div', 'im-card-sub', 'Pick a kit, then tint it your way.'),
  );

  const preview = buildPreview();
  preview.node.style.margin = '0';

  const kitGrid = el('div', 'im-grid c4');

  // One palette, with a chip row choosing which part it paints.
  const partRow = el('div', 'im-grid c3');
  partRow.style.marginBottom = '6px';
  for (const slot of SLOT_KEYS) {
    const chip = el('button', 'im-opt', PART_LABEL[slot]);
    chip.type = 'button';
    chip.addEventListener('click', () => onPart(slot));
    partBtns.set(slot, chip);
    partRow.appendChild(chip);
  }

  const palette = el('div', 'im-grid c6');
  for (const colour of PALETTE) {
    const btn = el('button', 'im-swatch-btn');
    btn.type = 'button';
    btn.style.background = hex(colour);
    btn.title = hex(colour);
    btn.setAttribute('aria-label', `Colour ${hex(colour)}`);
    btn.addEventListener('click', () => onSwatch(colour));
    swatches.set(colour, btn);
    palette.appendChild(btn);
  }

  const colourBody = el('div');
  colourBody.append(partRow, palette);
  const colourSection = section('COLOUR', colourBody);
  colourSection.style.margin = '0';
  colourSection.style.minWidth = '0';

  // Try-on row: live preview beside the colour controls (the reference's
  // side-panel grammar). Stacked vertically it cannot fit a 720p stage.
  const stageRow = el('div');
  stageRow.style.display = 'flex';
  stageRow.style.gap = '12px';
  stageRow.style.margin = '10px 0 12px';
  stageRow.append(preview.node, colourSection);

  card.append(stageRow, section('KITS', kitGrid));

  const tools = el('div', 'im-row');
  const resetBtn = el('button', 'im-cta ghost', 'RESET TO KIT');
  resetBtn.type = 'button';
  resetBtn.addEventListener('click', onReset);
  const backBtn = el('button', 'im-cta ghost', 'BACK');
  backBtn.type = 'button';
  backBtn.addEventListener('click', onBack);
  tools.append(resetBtn, backBtn);
  card.appendChild(tools);

  const playBtn = el('button', 'im-cta', 'PLAY');
  playBtn.type = 'button';
  playBtn.addEventListener('click', onPlay);
  card.appendChild(playBtn);

  root.appendChild(card);

  const narrow = window.matchMedia('(max-width: 640px), (max-height: 560px)');
  applyLayout();
  narrow.addEventListener('change', applyLayout);

  // ---- handlers -----------------------------------------------------------
  function onTile(id: string): void {
    if (!alive) return;
    const kit = model?.kits.find((k) => k.id === id);
    if (!kit || !kit.unlocked) return;
    if (selectedId !== kit.id) {
      selectedId = kit.id;
      clearPicks(); // a new kit starts from its own palette
    }
    actions.equipKit(kit.id);
    actions.click();
    sync();
  }

  function onPart(slot: Slot): void {
    if (!alive || slot === part) return;
    part = slot;
    actions.click();
    sync();
  }

  function onSwatch(colour: number): void {
    if (!alive) return;
    picked[part] = colour;
    const c = colours();
    actions.setKitColors(c.jersey, c.shorts, c.socks);
    actions.click();
    sync();
  }

  function onReset(): void {
    if (!alive) return;
    clearPicks();
    actions.clearKitColors();
    actions.click();
    sync();
  }

  function onBack(): void {
    if (!alive) return;
    actions.show('home');
    actions.click();
  }

  function onPlay(): void {
    if (!alive) return;
    actions.play();
  }

  /** Side by side on desktop; phones keep a full-width stack (they may scroll). */
  function applyLayout(): void {
    const stacked = narrow.matches;
    stageRow.style.flexDirection = stacked ? 'column' : 'row';
    stageRow.style.alignItems = stacked ? 'stretch' : 'center';
    stageRow.style.gap = stacked ? '10px' : '12px';
    preview.node.style.flex = stacked ? '0 0 auto' : '0 0 42%';
    colourSection.style.flex = stacked ? '0 0 auto' : '1 1 0';
    for (const [, chip] of partBtns) {
      chip.style.fontSize = stacked ? '' : '10px';
      chip.style.padding = stacked ? '' : '6px 4px';
    }
  }

  // ---- state helpers ------------------------------------------------------
  function clearPicks(): void {
    picked.jersey = undefined;
    picked.shorts = undefined;
    picked.socks = undefined;
  }

  function currentKit(): KitView | null {
    const m = model;
    if (!m) return null;
    return m.kits.find((k) => k.id === selectedId)
      ?? m.kits.find((k) => k.id === m.equippedKitId)
      ?? null;
  }

  function colours(): Colours {
    const kit = currentKit();
    // A saved tint is the real starting point: without this the locker shows
    // the preset colours while the 3D players already wear the custom ones, and
    // the first pick would silently overwrite the saved parts.
    const saved = model?.customKit ?? null;
    return {
      jersey: picked.jersey ?? saved?.j ?? kit?.jersey ?? PALETTE[0],
      shorts: picked.shorts ?? saved?.s ?? kit?.shorts ?? PALETTE[1],
      socks: picked.socks ?? saved?.k ?? kit?.socks ?? PALETTE[2],
    };
  }

  // ---- render -------------------------------------------------------------
  function buildTile(kit: KitView): TileRef {
    const node = el('button', 'im-kit-tile');
    node.type = 'button';
    const stripes = el('div', 'stripes');
    for (const colour of [kit.jersey, kit.shorts, kit.socks]) {
      const band = el('span');
      band.style.background = hex(colour);
      stripes.appendChild(band);
    }
    const lock = el('div', 'lk');
    node.append(stripes, el('div', 'nm', kit.name), lock);
    node.addEventListener('click', () => onTile(kit.id));
    return { node, lock };
  }

  function renderTiles(): void {
    tiles.clear();
    const nodes: HTMLButtonElement[] = [];
    for (const kit of model?.kits ?? []) {
      const ref = buildTile(kit);
      tiles.set(kit.id, ref);
      nodes.push(ref.node);
    }
    kitGrid.replaceChildren(...nodes);
  }

  function sync(): void {
    const c = colours();
    for (const [id, ref] of tiles) {
      const kit = model?.kits.find((k) => k.id === id);
      if (!kit) continue;
      ref.node.classList.toggle('sel', id === selectedId);
      ref.node.classList.toggle('locked', !kit.unlocked);
      ref.node.disabled = !kit.unlocked;
      ref.lock.textContent = kit.unlocked ? 'OWNED' : `WIN ${kit.winsNeeded}`;
    }
    for (const [slot, btn] of partBtns) btn.classList.toggle('sel', slot === part);
    for (const [colour, btn] of swatches) btn.classList.toggle('sel', colour === c[part]);
    preview.torso.style.background = hex(c.jersey);
    preview.shorts.style.background = hex(c.shorts);
    preview.sockL.style.background = hex(c.socks);
    preview.sockR.style.background = hex(c.socks);
  }

  function refresh(next: MenuModel): void {
    if (!alive) return;
    if (next.equippedKitId !== equippedId) {
      equippedId = next.equippedKitId;
      clearPicks();
    }
    model = next;
    selectedId = next.equippedKitId;
    renderTiles();
    sync();
  }

  function destroy(): void {
    alive = false;
    model = null;
    narrow.removeEventListener('change', applyLayout);
    tiles.clear();
    swatches.clear();
    partBtns.clear();
    root.replaceChildren();
  }

  return { el: root, refresh, destroy };
}
