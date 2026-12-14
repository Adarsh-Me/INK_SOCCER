/**
 * Meta progression: the season run, the daily challenge and kit unlocks.
 *
 * Why this exists: CrazyGames scores a Basic Launch on average playtime and
 * day-1 retention. One 3v3 match is ~5 minutes, so a session has to be a RUN of
 * matches, and the player has to have a reason to come back tomorrow. Progress
 * is persisted through the portal's data module when it is available
 * (src/platform/crazy.ts), with localStorage as the fallback.
 *
 * Everything here is pure data + save/load; main.ts owns the flow.
 */
import { loadValue, saveValue } from '../platform/crazy';

export type Result = 'W' | 'L' | 'D';

/** Player-facing options, persisted with the run so they survive a reload. */
export interface SettingsState {
  /** 0..1 master volume. */
  master: number;
  cameraMode: 'chase' | 'broadcast';
  /** Difficulty multiplier for friendly matches, 0.85..1.3. */
  difficulty: number;
  hints: boolean;
}

export const DEFAULT_SETTINGS: SettingsState = {
  master: 0.9,
  cameraMode: 'chase',
  difficulty: 1,
  hints: true,
};

/** One finished match, kept for the stats screen (newest last, capped). */
export interface MatchHistoryEntry {
  r: Result;
  a: number;
  b: number;
  d: string;
}

const HISTORY_MAX = 20;

/** Kits unlocked by finishing season matches. The default is always owned. */
export interface Kit {
  id: string;
  name: string;
  jersey: number;
  shorts: number;
  socks: number;
  /** Season match wins needed to unlock it (0 = owned from the start). */
  winsNeeded: number;
}

export const KITS: Kit[] = [
  { id: 'ink', name: 'INK BLUE', jersey: 0x2f5fd0, shorts: 0x1b2f6b, socks: 0x2f5fd0, winsNeeded: 0 },
  { id: 'frost', name: 'FROST', jersey: 0xe8eefc, shorts: 0x9fb4d8, socks: 0xe8eefc, winsNeeded: 1 },
  { id: 'gold', name: 'GOLD LEAF', jersey: 0xe0a92b, shorts: 0x2a2140, socks: 0xe0a92b, winsNeeded: 3 },
  { id: 'obsidian', name: 'OBSIDIAN', jersey: 0x241a3d, shorts: 0x120c22, socks: 0x8f6bff, winsNeeded: 4 },
];

export const SEASON_LENGTH = 4;
/** Difficulty multiplier per season match: 1.0 = the tuned baseline. */
export const SEASON_DIFFICULTY = [0.88, 1.0, 1.12, 1.28];

/** Daily challenge target: goals to score inside one match. */
export const DAILY_TARGET = 3;

export interface Progress {
  seasonMatch: number;
  results: Result[];
  wins: number;
  dailyDate: string;
  dailyDone: boolean;
  equipped: string;
  history: MatchHistoryEntry[];
  settings: SettingsState;
  /** Player-tinted shirt/shorts/socks on top of the equipped kit, or null. */
  customKit: { j: number; s: number; k: number } | null;
}

const KEY = 'ink.progress.v1';

const blank = (): Progress => ({
  seasonMatch: 0,
  results: [],
  wins: 0,
  dailyDate: '',
  dailyDone: false,
  equipped: KITS[0]!.id,
  history: [],
  settings: { ...DEFAULT_SETTINGS },
  customKit: null,
});

let cached: Progress | null = null;

export function loadProgress(): Progress {
  if (cached) return cached;
  try {
    const raw = loadValue(KEY, '');
    const parsed = raw ? (JSON.parse(raw) as Partial<Progress>) : {};
    const base = blank();
    // A save is untrusted input: it may be older than this schema, hand-edited,
    // or written by a build with a bug. Every field is normalised here so a bad
    // value can never reach the render loop (a null master used to throw in
    // menuSignature every frame and brick the app).
    const num = (v: unknown, fallback: number): number =>
      Number.isFinite(Number(v)) ? Number(v) : fallback;
    const rawSettings = (parsed.settings ?? {}) as Partial<SettingsState>;
    const settings: SettingsState = {
      master: Math.min(1, Math.max(0, num(rawSettings.master, DEFAULT_SETTINGS.master))),
      cameraMode: rawSettings.cameraMode === 'broadcast' ? 'broadcast' : 'chase',
      difficulty: Math.min(1.3, Math.max(0.85, num(rawSettings.difficulty, DEFAULT_SETTINGS.difficulty))),
      hints: rawSettings.hints !== false,
    };
    const equipped = KITS.some((k) => k.id === parsed.equipped) ? String(parsed.equipped) : base.equipped;
    const rawCustom = parsed.customKit as { j?: unknown; s?: unknown; k?: unknown } | null | undefined;
    const channel = (v: unknown): number | null => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 0xffffff ? Math.round(n) : null;
    };
    const cj = rawCustom ? channel(rawCustom.j) : null;
    const cs = rawCustom ? channel(rawCustom.s) : null;
    const ck = rawCustom ? channel(rawCustom.k) : null;
    // A tint is all-or-nothing: a partially corrupt one is dropped rather than
    // silently rendered as black.
    const customKit = cj !== null && cs !== null && ck !== null ? { j: cj, s: cs, k: ck } : null;
    cached = {
      seasonMatch: Math.max(0, Math.min(SEASON_LENGTH, Number(parsed.seasonMatch) || 0)),
      results: Array.isArray(parsed.results) ? parsed.results.slice(0, SEASON_LENGTH) : [],
      wins: Number(parsed.wins) || 0,
      dailyDate: typeof parsed.dailyDate === 'string' ? parsed.dailyDate : '',
      dailyDone: !!parsed.dailyDone,
      equipped,
      history: Array.isArray(parsed.history)
        ? parsed.history
            .filter((h) => !!h && (h.r === 'W' || h.r === 'L' || h.r === 'D'))
            .slice(-HISTORY_MAX)
        : [],
      settings,
      customKit,
    };
  } catch {
    cached = blank();
  }
  return cached;
}

export function saveProgress(p: Progress): void {
  cached = p;
  try {
    saveValue(KEY, JSON.stringify(p));
  } catch {
    /* storage full / private mode: the run still plays, it just will not persist */
  }
}

/** Local calendar day, so the daily rolls over at midnight for the player. */
export function todayKey(now = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}

export function dailyAvailable(p: Progress): boolean {
  return p.dailyDate !== todayKey();
}

export function currentKit(p: Progress): Kit {
  return KITS.find((k) => k.id === p.equipped) ?? KITS[0]!;
}

export function isUnlocked(kit: Kit, p: Progress): boolean {
  return kit.winsNeeded <= p.wins;
}

/** Records one season match. Returns the kit unlocked by it, if any. */
export function recordSeasonResult(p: Progress, result: Result): Kit | null {
  // Snapshot what was already owned BEFORE the win is counted, otherwise the
  // kit that this win unlocks is already inside the "before" set and `gained`
  // is always null (the scorecard ribbon could never fire).
  const before = new Set(KITS.filter((k) => isUnlocked(k, p)).map((k) => k.id));
  p.results.push(result);
  if (result === 'W') p.wins += 1;
  p.seasonMatch = Math.min(SEASON_LENGTH, p.seasonMatch + 1);
  const gained = KITS.find((k) => isUnlocked(k, p) && !before.has(k.id)) ?? null;
  saveProgress(p);
  return gained;
}

export function seasonComplete(p: Progress): boolean {
  return p.seasonMatch >= SEASON_LENGTH;
}

export function resetSeason(p: Progress): void {
  p.seasonMatch = 0;
  p.results = [];
  saveProgress(p);
}

export function markDailyDone(p: Progress): void {
  p.dailyDate = todayKey();
  p.dailyDone = true;
  saveProgress(p);
}

/** Cycles to the next unlocked kit and equips it. Returns the new kit. */
export function cycleKit(p: Progress): Kit {
  const owned = KITS.filter((k) => isUnlocked(k, p));
  const at = owned.findIndex((k) => k.id === p.equipped);
  const next = owned[(at + 1) % owned.length] ?? KITS[0]!;
  p.equipped = next.id;
  saveProgress(p);
  return next;
}

/**
 * Appends one finished match to the career history and returns its result.
 * Called for every match (season, daily and friendly) so the stats screen has a
 * real record to show instead of a season-only tally.
 */
export function recordMatchHistory(p: Progress, blue: number, red: number): Result {
  const r: Result = blue > red ? 'W' : blue < red ? 'L' : 'D';
  p.history.push({ r, a: blue, b: red, d: todayKey() });
  if (p.history.length > HISTORY_MAX) p.history.splice(0, p.history.length - HISTORY_MAX);
  saveProgress(p);
  return r;
}

export function saveSettings(p: Progress, patch: Partial<SettingsState>): SettingsState {
  p.settings = { ...p.settings, ...patch };
  saveProgress(p);
  return p.settings;
}

export function resetAllProgress(): Progress {
  const fresh = blank();
  saveProgress(fresh);
  return fresh;
}
