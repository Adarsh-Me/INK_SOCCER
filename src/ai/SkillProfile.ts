/** Per-bot skill/personality profiles. Aim errors are sampled from each bot's
 *  own seeded RNG stream in BotBrain (never Math.random) to keep the sim
 *  deterministic. */
export interface SkillProfile {
  reaction: number;      // s between discrete decisions (plan tick)
  paceMul: number;       // desired-speed multiplier applied to move intent magnitude
  aimError: number;      // max aim error in radians (sampled once per shot/pass)
  aggression: number;    // 0..1+: tackle enthusiasm / press tendency
  tackleRangeMul: number;
  gkReaction: number;    // extra s delay before GK commits to a save type
}
export const SKILL_PROFILES: Record<number, SkillProfile> = {
  0: { reaction: 0.16, paceMul: 1.0, aimError: 0, aggression: 0.7, tackleRangeMul: 1, gkReaction: 0.2 },
  1: { reaction: 0.22, paceMul: 0.96, aimError: 0.05, aggression: 0.5, tackleRangeMul: 0.9, gkReaction: 0.24 },
  2: { reaction: 0.16, paceMul: 1.0, aimError: 0.04, aggression: 0.65, tackleRangeMul: 1.0, gkReaction: 0.2 },
  3: { reaction: 0.18, paceMul: 1.02, aimError: 0.05, aggression: 0.8, tackleRangeMul: 1.05, gkReaction: 0.18 },
  4: { reaction: 0.12, paceMul: 1.06, aimError: 0.075, aggression: 1.15, tackleRangeMul: 1.15, gkReaction: 0.16 },
  5: { reaction: 0.2, paceMul: 0.97, aimError: 0.03, aggression: 0.75, tackleRangeMul: 1.0, gkReaction: 0.2 },
};
export function getSkill(id: number): SkillProfile {
  return SKILL_PROFILES[id] ?? SKILL_PROFILES[2];
}