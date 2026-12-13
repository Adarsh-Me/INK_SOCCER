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
}

const KEY = 'ink.progress.v1';

const blank = (): Progress => ({
  seasonMatch: 0,
  results: [],
  wins: 0,
  dailyDate: '',
  dailyDone: false,
  equipped: KITS[0]!.id,
});

let cached: Progress | null = null;

export function loadProgress(): Progress {
  if (cached) return cached;
  try {
    const raw = loadValue(KEY, '');
    const parsed = raw ? (JSON.parse(raw) as Partial<Progress>) : {};
    const base = blank();
    cached = {
      seasonMatch: Math.max(0, Math.min(SEASON_LENGTH, Number(parsed.seasonMatch) || 0)),
      results: Array.isArray(parsed.results) ? parsed.results.slice(0, SEASON_LENGTH) : [],
      wins: Number(parsed.wins) || 0,
      dailyDate: typeof parsed.dailyDate === 'string' ? parsed.dailyDate : '',
      dailyDone: !!parsed.dailyDone,
      equipped: typeof parsed.equipped === 'string' ? parsed.equipped : base.equipped,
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
  p.results.push(result);
  if (result === 'W') p.wins += 1;
  p.seasonMatch = Math.min(SEASON_LENGTH, p.seasonMatch + 1);
  const before = new Set(KITS.filter((k) => isUnlocked(k, p)).map((k) => k.id));
  // unlock check uses the NEW win count, so compare against the pre-match one
  const gained = KITS.find((k) => k.winsNeeded === p.wins && !before.has(k.id)) ?? null;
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
