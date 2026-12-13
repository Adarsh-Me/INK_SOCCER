/**
 * Session-level choices that are not part of the match simulation: which player
 * the human is actually driving.
 *
 * Everything that used to hardcode "player 0" reads HUMAN.id instead, so the
 * player can pick striker (0) or goalkeeper (1) from the start screen. The array
 * order in match.createPlayers() is fixed by id, so an id is a safe index.
 */
export const HUMAN = {
  /** PlayerState.id the human controls. 0 = striker ("YOU"), 1 = goalkeeper. */
  id: 0,
  /** Chosen on the menu; kept so the HUD and the goal-square rules can ask. */
  role: 'striker' as 'striker' | 'keeper',
};

export function setHuman(id: number, role: 'striker' | 'keeper'): void {
  HUMAN.id = id;
  HUMAN.role = role;
}

export const isHuman = (id: number): boolean => id === HUMAN.id;
