/**
 * MenuShell — the persistent frame around every DOM menu screen.
 *
 * Layout follows a premium mobile front-end: a currency/profile bar across the
 * top, a floating wordmark over the live scene, the screen's card in the middle,
 * and a dock at the bottom (daily reward · tab bar · update promo).
 *
 * Screens never touch any of that; they build one element and get
 * `refresh(model)` whenever something the shell knows about changes. The 3D
 * pitch keeps rendering behind it, so the scrim is deliberately translucent —
 * the live scene IS the backdrop.
 */
import './menu.css';
import type {
  MenuActions, MenuModel, Screen, ScreenFactory, ScreenId,
} from './types';
import { el } from './types';

interface TabDef {
  id: ScreenId;
  ico: string;
  label: string;
}

const TABS: TabDef[] = [
  { id: 'home', ico: '⚽', label: 'Season' },
  { id: 'kit', ico: '👕', label: 'Kit' },
  { id: 'stats', ico: '🏆', label: 'Stats' },
  { id: 'settings', ico: '⚙', label: 'Settings' },
];

export class MenuShell {
  private root: HTMLDivElement;
  private stage: HTMLDivElement;
  private tabsBar: HTMLDivElement;
  private levelEl: HTMLElement;
  private xpFill: HTMLDivElement;
  private xpLabel: HTMLDivElement;
  private coinsEl: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private bannerEl: HTMLDivElement;
  private dailyCard!: HTMLButtonElement;
  private dailySub!: HTMLSpanElement;
  private promoCard!: HTMLButtonElement;
  private soundBtn!: HTMLButtonElement;
  private fsBtn!: HTMLButtonElement;
  private nameEl!: HTMLSpanElement;

  private readonly screens = new Map<ScreenId, Screen>();
  private readonly factories = new Map<ScreenId, ScreenFactory>();
  private readonly tabButtons = new Map<ScreenId, HTMLButtonElement>();
  private current: ScreenId | null = null;
  private model: MenuModel | null = null;
  private toastTimer: number | undefined;
  private bannerTimer: number | undefined;

  constructor(private readonly actions: MenuActions) {
    this.root = el('div');
    this.root.id = 'menu-root';
    this.root.className = 'im';

    const scrim = el('div', 'im-scrim');
    this.root.appendChild(scrim);

    const shell = el('div', 'im-shell');

    // ---- top bar ----------------------------------------------------------
    const top = el('div', 'im-top');

    // profile: avatar + name
    const profile = el('div', 'im-profile');
    const avatar = el('div', 'im-avatar', 'P');
    const nameWrap = el('div', 'im-nameline');
    this.nameEl = el('span', 'im-name', 'PLAYER');
    nameWrap.append(this.nameEl, el('span', 'im-caret', '▾'));
    profile.append(avatar, nameWrap);

    // level + xp
    const level = el('div', 'im-levelbox');
    const lv = el('div', 'im-lvlabel');
    this.levelEl = el('span', 'im-lvnum', '1');
    lv.append(el('span', 'im-lvcap', 'Lv.'), this.levelEl);
    const xp = el('div', 'im-xp');
    const track = el('div', 'im-xp-track');
    this.xpFill = el('div', 'im-xp-fill');
    this.xpFill.style.width = '0%';
    track.appendChild(this.xpFill);
    this.xpLabel = el('div', 'im-xp-label', '0 / 0 XP');
    xp.append(track, this.xpLabel);
    level.append(lv, xp);

    // right cluster: currency + icon buttons
    const right = el('div', 'im-top-right');

    this.coinsEl = el('div', 'im-currency');
    this.coinsEl.append(el('span', 'coin'), el('span', 'v', '0'), el('span', 'plus', '+'));
    this.coinsEl.title = 'Season wins banked';

    this.soundBtn = el('button', 'im-iconbtn', '🔊') as HTMLButtonElement;
    this.soundBtn.type = 'button';
    this.soundBtn.title = 'Mute / unmute';
    this.soundBtn.addEventListener('click', () => {
      actions.click();
      actions.toggleMute();
    });

    this.fsBtn = el('button', 'im-iconbtn', '⛶') as HTMLButtonElement;
    this.fsBtn.type = 'button';
    this.fsBtn.title = 'Fullscreen';
    this.fsBtn.addEventListener('click', () => {
      actions.click();
      const doc = document;
      if (doc.fullscreenElement) void doc.exitFullscreen?.();
      else void doc.documentElement.requestFullscreen?.().catch(() => {});
    });

    right.append(this.coinsEl, this.soundBtn, this.fsBtn);

    top.append(profile, level, el('div', 'im-spacer'), right);

    // ---- floating wordmark ------------------------------------------------
    const brand = el('div', 'im-brand');
    brand.append(
      el('span', 'b1', 'INK'),
      el('span', 'b2', 'snow'),
      el('span', 'b3', 'STRIKER'),
      el('span', 'im-brand-ball'),
    );
    const tagline = el('div', 'im-tagline', 'Step onto the field…');
    const brandWrap = el('div', 'im-brandwrap');
    brandWrap.append(brand, tagline);

    // ---- stage ------------------------------------------------------------
    this.stage = el('div', 'im-stage');

    // ---- bottom dock ------------------------------------------------------
    const dock = el('div', 'im-dock');

    this.dailyCard = el('button', 'im-sidecard daily') as HTMLButtonElement;
    this.dailyCard.type = 'button';
    const dailyIco = el('div', 'ico', '🎁');
    const dailyTxt = el('div', 'txt');
    dailyTxt.append(el('b', undefined, 'DAILY REWARD'), this.dailySub = el('span', undefined, 'Claim it'));
    this.dailyCard.append(dailyIco, dailyTxt, el('span', 'chev', '›'));
    this.dailyCard.addEventListener('click', () => {
      actions.click();
      actions.startDaily();
    });

    this.tabsBar = el('div', 'im-tabs');
    for (const tab of TABS) {
      const btn = el('button', 'im-tab') as HTMLButtonElement;
      btn.type = 'button';
      btn.dataset['screen'] = tab.id;
      btn.append(el('span', 'ico', tab.ico), el('span', 'lbl', tab.label));
      btn.addEventListener('click', () => {
        if (this.current === tab.id) return;
        this.actions.click();
        this.open(tab.id);
      });
      this.tabButtons.set(tab.id, btn);
      this.tabsBar.appendChild(btn);
    }

    this.promoCard = el('button', 'im-sidecard promo') as HTMLButtonElement;
    this.promoCard.type = 'button';
    const promoIco = el('div', 'ico', '👕');
    const promoTxt = el('div', 'txt');
    promoTxt.append(el('b', undefined, 'KIT LOCKER'), el('span', undefined, 'Tint your kit'));
    this.promoCard.append(promoIco, promoTxt, el('span', 'chev', '›'));
    this.promoCard.addEventListener('click', () => {
      actions.click();
      actions.show('kit');
    });

    dock.append(this.dailyCard, this.tabsBar, this.promoCard);

    shell.append(top, brandWrap, this.stage, dock);
    this.root.appendChild(shell);

    // ---- floating bits ----------------------------------------------------
    this.bannerEl = el('div', 'im-banner');
    this.bannerEl.style.display = 'none';
    this.toastEl = el('div', 'im-toast');
    this.root.append(this.bannerEl, this.toastEl);

    document.getElementById('app')?.appendChild(this.root);
  }

  /** Register a screen factory; the screen is built lazily on first open. */
  register(id: ScreenId, factory: ScreenFactory): void {
    this.factories.set(id, factory);
  }

  get isOpen(): boolean {
    return this.current !== null;
  }

  get currentScreen(): ScreenId | null {
    return this.current;
  }

  /** Show a screen (defaults to home) and refresh it with the latest model. */
  open(id: ScreenId = 'home'): void {
    const factory = this.factories.get(id);
    if (!factory) return;

    let screen = this.screens.get(id);
    if (!screen) {
      screen = factory(this.actions);
      this.screens.set(id, screen);
      const wrap = el('div', 'im-screen');
      wrap.dataset['screen'] = id;
      wrap.appendChild(screen.el);
      this.stage.appendChild(wrap);
    }

    for (const [sid, s] of this.screens) {
      const wrap = this.stage.querySelector<HTMLElement>(`.im-screen[data-screen="${sid}"]`);
      if (wrap) wrap.classList.toggle('active', sid === id);
      void s;
    }
    for (const [sid, btn] of this.tabButtons) btn.classList.toggle('active', sid === id);

    this.current = id;
    this.root.classList.add('open');
    // The kit locker frames a live character on the left, so it gets a lighter
    // scrim and its own spotlight instead of the standard menu dimming.
    this.root.classList.toggle('showcase', id === 'kit');
    this.root.classList.toggle('home', id === 'home');
    document.body.classList.toggle('menu-showcase', id === 'kit');
    // The touch controls sit at z 20, under this layer (z 22) but still visible
    // through the scrim: hide them outright while the menu owns the screen.
    document.body.classList.add('menu-open');
    if (this.model) screen.refresh(this.model);
  }

  /** Hide the whole menu (the match is starting). */
  close(): void {
    this.current = null;
    this.root.classList.remove('open');
    this.root.classList.remove('showcase');
    this.root.classList.remove('home');
    document.body.classList.remove('menu-showcase');
    document.body.classList.remove('menu-open');
    for (const btn of this.tabButtons.values()) btn.classList.remove('active');
  }

  /** Push a fresh model to the shell and the visible screen. */
  setModel(model: MenuModel): void {
    this.model = model;

    this.levelEl.textContent = String(model.level);
    const frac = model.xp.max > 0 ? Math.min(1, Math.max(0, model.xp.cur / model.xp.max)) : 0;
    this.xpFill.style.width = (frac * 100).toFixed(1) + '%';
    this.xpLabel.textContent = `${Math.round(model.xp.cur)} / ${Math.round(model.xp.max)} XP`;
    const coins = this.coinsEl.querySelector('.v');
    if (coins) coins.textContent = formatCount(model.coins);

    this.nameEl.textContent = model.role === 'keeper' ? 'KEEPER' : 'STRIKER';
    this.dailySub.textContent = model.daily.ready ? 'Claim it' : 'Come back tomorrow';
    this.dailyCard.classList.toggle('done', !model.daily.ready);
    this.dailyCard.disabled = !model.daily.ready;

    if (this.current) this.screens.get(this.current)?.refresh(model);
  }

  /** Reflect the live audio mute state on the header button. */
  setMuted(muted: boolean): void {
    this.soundBtn.textContent = muted ? '🔇' : '🔊';
    this.soundBtn.classList.toggle('off', muted);
  }

  /** Short confirmation pill above the tab bar. */
  toast(text: string, ms = 1800): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    if (this.toastTimer !== undefined) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
      this.toastTimer = undefined;
    }, ms);
  }

  /**
   * Big animated headline over the menu (the reference's "NEW: CUSTOMIZE!").
   * Accepts a tiny subset of HTML so the caller can gold one word.
   */
  banner(html: string, ms = 3600): void {
    this.bannerEl.innerHTML = html;
    this.bannerEl.style.display = 'block';
    // restart the slide-in animation
    this.bannerEl.style.animation = 'none';
    void this.bannerEl.offsetWidth;
    this.bannerEl.style.animation = '';
    if (this.bannerTimer !== undefined) window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.bannerEl.style.display = 'none';
      this.bannerTimer = undefined;
    }, ms);
  }

  destroy(): void {
    if (this.toastTimer !== undefined) window.clearTimeout(this.toastTimer);
    if (this.bannerTimer !== undefined) window.clearTimeout(this.bannerTimer);
    for (const screen of this.screens.values()) screen.destroy();
    this.screens.clear();
    this.root.remove();
  }
}

/** 12345 -> "12.3K" */
export function formatCount(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(Math.round(n));
}
