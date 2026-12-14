/**
 * CrazyGames platform adapter.
 *
 * Everything here is a no-op unless the CrazyGames SDK is present AND has
 * finished initialising, so the same build runs on Netlify, on localhost and
 * inside the CrazyGames iframe.
 *
 * IMPORTANT: the SDK throws (a bare string, `d`) if any module property is read
 * before `init()` resolves — it defines those properties as throwing getters.
 * Every access below therefore goes through try/catch, and nothing is touched
 * before `initialized` is true. A portal SDK must never be able to take the
 * game down.
 *
 * API shape follows SDK v3 (docs.crazygames.com/sdk): game.*, ad.*, banner.*,
 * user.*, data.*.
 */

type AdType = 'midgame' | 'rewarded';

interface CGGame {
  loadingStart?: () => void;
  loadingFinish?: () => void;
  loadingStop?: () => void;
  gameplayStart?: () => void;
  gameplayStop?: () => void;
  happytime?: () => void;
  settings?: { muteAudio?: boolean; disableChat?: boolean };
  addSettingsChangeListener?: (fn: (s: { muteAudio?: boolean }) => void) => void;
  inviteLink?: (params?: Record<string, string>) => Promise<string>;
}
interface CGAd {
  requestAd?: (
    type: AdType,
    callbacks?: {
      adStarted?: () => void;
      adFinished?: () => void;
      adError?: (err: unknown) => void;
    },
  ) => void;
  hasAdblock?: () => Promise<boolean>;
}
interface CGBanner {
  requestBanner?: (opts: Record<string, unknown>) => Promise<void>;
  requestResponsiveBanner?: (containerId: string) => Promise<void>;
  clearBanner?: (id?: string) => void;
  clearAllBanners?: () => void;
}
interface CGUser {
  getUser?: () => Promise<{ username?: string; profilePictureUrl?: string } | null>;
  isUserAccountAvailable?: boolean;
  showAuthPrompt?: () => Promise<unknown>;
  systemInfo?: { device?: { type?: string }; locale?: string; countryCode?: string };
}
interface CGData {
  setItem?: (key: string, value: string) => void;
  getItem?: (key: string) => string | null;
  removeItem?: (key: string) => void;
}
interface CGSDK {
  init?: () => Promise<void>;
  game?: CGGame;
  ad?: CGAd;
  banner?: CGBanner;
  user?: CGUser;
  data?: CGData;
  environment?: string;
}

let sdkRef: CGSDK | null = null;
let initialized = false;

/** The SDK object, or null when absent/unreadable. Never throws. */
function sdk(): CGSDK | null {
  if (sdkRef) return sdkRef;
  try {
    const g = globalThis as unknown as { CrazyGames?: { SDK?: CGSDK } };
    sdkRef = g.CrazyGames?.SDK ?? null;
  } catch {
    sdkRef = null;
  }
  return sdkRef;
}

/** Runs `fn` with one SDK sub-module, swallowing the SDK's throwing getters. */
function onSDK<T>(pick: (s: CGSDK) => T | undefined, fn: (v: T) => void): void {
  if (!initialized) return;                 // pre-init reads throw by design
  const s = sdk();
  if (!s) return;
  try {
    const v = pick(s);
    if (v !== undefined && v !== null) fn(v);
  } catch {
    /* the portal is allowed to break its own API; the game is not */
  }
}

/** True when the page is running inside CrazyGames (or its QA tool). */
export function isCrazyGames(): boolean {
  try {
    const env = sdk()?.environment;
    if (typeof env === 'string') return true;
  } catch { /* uninitialised SDK: fall through */ }
  return !!new URLSearchParams(location.search).get('useLocalSdk');
}

/**
 * True only when the page is really running inside the CrazyGames portal.
 *
 * `isCrazyGames()` answers "is the SDK present", which is also true on
 * localhost and on a plain host (the CDN script always loads). Ads must be
 * gated on this narrower check: off-portal the SDK renders a local "an ad would
 * appear here" placeholder that never resolves, which would leave the player
 * stuck on a finished match.
 */
export function isPortal(): boolean {
  try {
    return sdk()?.environment === 'crazygames';
  } catch {
    return false;
  }
}

// ---- init -----------------------------------------------------------------
/** Resolves once init settles; every call after that is instant. */
export async function initPlatform(
  mute: boolean,
  onPortalMute?: (mute: boolean) => void,
): Promise<void> {
  if (initialized) return;
  const s = sdk();
  if (!s?.init) return;                     // not on CrazyGames: nothing to do
  try {
    await s.init();
    initialized = true;
    s.game!.settings!.muteAudio = mute;
    s.game?.addSettingsChangeListener?.((next) => {
      if (typeof next.muteAudio === 'boolean') onPortalMute?.(next.muteAudio);
    });
  } catch {
    /* a failed init must never stop the game from booting */
    initialized = false;
  }
}

export function isInitialized(): boolean { return initialized; }

// ---- loading + gameplay signal --------------------------------------------
export function loadingStart(): void {
  onSDK((s) => s.game, (g) => (g.loadingStart ?? g.loadingFinish)?.call(g));
}
export function loadingFinish(): void {
  onSDK((s) => s.game, (g) => (g.loadingStop ?? g.loadingFinish)?.call(g));
}
export function gameplayStart(): void { onSDK((s) => s.game, (g) => g.gameplayStart?.()); }
export function gameplayStop(): void { onSDK((s) => s.game, (g) => g.gameplayStop?.()); }
/** Small celebration ping; the docs ask for it to be used sparingly. */
export function happytime(): void { onSDK((s) => s.game, (g) => g.happytime?.()); }

/** Syncs our mute state to the portal (Full Implementation requirement). */
export function setMuted(mute: boolean): void {
  onSDK((s) => s.game, (g) => { if (g.settings) g.settings.muteAudio = mute; });
}

// ---- device ---------------------------------------------------------------
/**
 * Device class straight from the portal. CrazyGames explicitly asks games NOT
 * to sniff touch support; null until the SDK has initialised.
 */
export function deviceType(): 'mobile' | 'tablet' | 'desktop' | null {
  let t: string | undefined;
  onSDK((s) => s.user, (u) => { t = u.systemInfo?.device?.type; });
  return t === 'mobile' || t === 'tablet' || t === 'desktop' ? t : null;
}

export function portalLocale(): string | null {
  let loc: string | undefined;
  onSDK((s) => s.user, (u) => { loc = u.systemInfo?.locale; });
  return loc ?? null;
}

// ---- ads ------------------------------------------------------------------
let adInFlight = false;

/**
 * Requests an ad at a natural break. Resolves true only when an ad actually
 * played. The portal throttles midgame ads itself (max 1 / 3 min) and answers
 * with `adCooldown` otherwise, which simply resolves false here.
 */
export function requestAd(
  type: AdType,
  hooks?: { onStart?: () => void; onEnd?: () => void },
): Promise<boolean> {
  return new Promise((resolve) => {
    if (!initialized) { hooks?.onEnd?.(); resolve(false); return; }
    let requested = false;
    onSDK((s) => s.ad, (ad) => {
      if (!ad.requestAd || adInFlight) return;
      adInFlight = true;
      requested = true;
      let finished = false;
      const done = (played: boolean) => {
        if (finished) return;
        finished = true;
        adInFlight = false;
        hooks?.onEnd?.();
        resolve(played);
      };
      try {
        ad.requestAd(type, {
          // The ad owns the screen only once it really starts.
          adStarted: () => { gameplayStop(); hooks?.onStart?.(); },
          adFinished: () => { gameplayStart(); done(true); },
          adError: () => { done(false); },
        });
      } catch {
        done(false);
      }
    });
    if (!requested) { hooks?.onEnd?.(); resolve(false); }
  });
}

export function adIsPlaying(): boolean { return adInFlight; }

// ---- banner ---------------------------------------------------------------
export function showBanner(containerId: string): void {
  onSDK((s) => s.banner, (b) => { void b.requestResponsiveBanner?.(containerId)?.catch?.(() => {}); });
}
export function hideBanner(): void {
  onSDK((s) => s.banner, (b) => (b.clearAllBanners ?? b.clearBanner)?.call(b));
}

// ---- storage (portal cloud save wins, localStorage is the fallback) --------
/**
 * Only call AFTER init settled: the portal's data module errors when disabled,
 * and reading before init is the classic "save wiped on load" bug.
 */
export function saveValue(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
  onSDK((s) => s.data, (d) => d.setItem?.(key, value));
}
export function loadValue(key: string, fallback: string): string {
  let out = fallback;
  try { out = localStorage.getItem(key) ?? fallback; } catch { /* private mode */ }
  onSDK((s) => s.data, (d) => {
    const v = d.getItem?.(key);
    if (v != null) out = v;
  });
  return out;
}
