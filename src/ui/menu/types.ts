/**
 * Shared contracts for the DOM menu layer (home / kit / stats / settings /
 * scorecard). Everything the screens need is passed in; nothing in here touches
 * the simulation, so a screen can be built and reviewed on its own.
 */
import type { Result, SettingsState } from '../../game/progress';

/** Options live with the saved run (src/game/progress.ts); re-exported here so
 *  screens only ever import from this module. */
export type { SettingsState };

export type ScreenId = 'home' | 'kit' | 'stats' | 'settings';

export interface KitView {
  id: string;
  name: string;
  /** 0xRRGGBB. */
  jersey: number;
  shorts: number;
  socks: number;
  unlocked: boolean;
  winsNeeded: number;
}

export interface SeasonView {
  match: number;
  length: number;
  results: Result[];
  wins: number;
  complete: boolean;
  /** Difficulty multiplier the next match will use (1.0 = baseline). */
  difficulty: number;
}

export interface MatchRecord {
  result: Result;
  blue: number;
  red: number;
  /** ISO date, or '' when the record predates history. */
  date: string;
}

export interface TotalsView {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
}

export interface MenuModel {
  level: number;
  xp: { cur: number; max: number };
  /** Meta currency: season wins banked + daily completions. */
  coins: number;
  season: SeasonView;
  daily: { ready: boolean; target: number };
  kits: KitView[];
  equippedKitId: string;
  /** Saved per-part tint applied on top of the equipped kit, or null. */
  customKit: { j: number; s: number; k: number } | null;
  role: 'striker' | 'keeper';
  history: MatchRecord[];
  totals: TotalsView;
  settings: SettingsState;
}

export interface MenuActions {
  /** Start a friendly match and close the menu. */
  play(): void;
  /** Start (or continue) the season run. */
  startSeason(): void;
  startDaily(): void;
  /** Equip a kit by id (only honoured when unlocked). */
  equipKit(id: string): void;
  /** Apply custom jersey colours on top of the equipped kit. */
  setKitColors(jersey: number, shorts: number, socks: number): void;
  /** Clear custom colours and fall back to the kit's own palette. */
  clearKitColors(): void;
  setRole(role: 'striker' | 'keeper'): void;
  setSettings(patch: Partial<SettingsState>): void;
  /** Wipe saved progress (season, kits, history). */
  resetProgress(): void;
  /** Flip the master mute (header speaker button). */
  toggleMute(): void;
  /** Navigate to another screen. */
  show(id: ScreenId): void;
  /** Leave the menu and start a match (same as play, kept for cards). */
  hide(): void;
  /** One-shot UI click sound. */
  click(): void;
}

/** A screen owns one element that the shell drops into `.im-stage`. */
export interface Screen {
  readonly el: HTMLElement;
  /** Called every time the screen becomes visible, and whenever the model changes. */
  refresh(model: MenuModel): void;
  destroy(): void;
}

export type ScreenFactory = (actions: MenuActions) => Screen;

/** 0xRRGGBB -> '#rrggbb' */
export const hex = (n: number): string => '#' + (n >>> 0).toString(16).padStart(6, '0');

/** Small DOM helper: element with class + optional text. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
