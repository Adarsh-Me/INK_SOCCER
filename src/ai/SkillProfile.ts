/** Per-bot skill/personality profiles. Aim errors are sampled from each bot's
 *  own seeded RNG stream in BotBrain (never Math.random) to keep the sim
 *  deterministic.
 *
 *  4v4 pass (SPEC §5): the profiles now cover every roster id (1-7) and carry
 *  two decision-error knobs so the smarter scoring below is NOT infallible.
 *  They are deliberately not the same number for every bot: the decision layer
 *  is where a good bot and a sloppy one should visibly differ.
 *    decisionNoise — how much candidate scores are jittered (-N..+N score
 *                    units), i.e. how often the bot mis-ranks two options.
 *    passLeadErr   — fraction of the flight time the bot misjudges when it
 *                    *evaluates* a pass lane. Scouting error only: the pass
 *                    itself is locked on by gameplay.
 */
export interface SkillProfile {
  reaction: number;      // s between discrete decisions (plan tick)
  paceMul: number;       // desired-speed multiplier applied to move intent magnitude
  aimError: number;      // max aim error in radians (sampled once per shot/pass)
  aggression: number;    // 0..1+: tackle enthusiasm / press tendency
  tackleRangeMul: number;
  gkReaction: number;    // extra s delay before GK commits to a save type
  decisionNoise: number; // 0..1: score jitter when ranking pass/shot candidates (0.3 = tidy, 0.6 = sloppy)
  passLeadErr: number;   // 0..1: fraction of the flight time the lane evaluation misjudges
}
export const SKILL_PROFILES: Record<number, SkillProfile> = {
  0: { reaction: 0.16, paceMul: 1.0, aimError: 0, aggression: 0.7, tackleRangeMul: 1, gkReaction: 0.2, decisionNoise: 0, passLeadErr: 0 },
  1: { reaction: 0.22, paceMul: 0.96, aimError: 0.05, aggression: 0.5, tackleRangeMul: 0.9, gkReaction: 0.24, decisionNoise: 0.45, passLeadErr: 0.5 },   // BRAM (blue GK)
  2: { reaction: 0.16, paceMul: 1.0, aimError: 0.04, aggression: 0.65, tackleRangeMul: 1.0, gkReaction: 0.2, decisionNoise: 0.3, passLeadErr: 0.25 },   // NOVA (blue left)
  3: { reaction: 0.18, paceMul: 1.02, aimError: 0.05, aggression: 0.8, tackleRangeMul: 1.05, gkReaction: 0.18, decisionNoise: 0.35, passLeadErr: 0.3 },  // TALA (blue right)
  4: { reaction: 0.12, paceMul: 1.06, aimError: 0.075, aggression: 1.15, tackleRangeMul: 1.15, gkReaction: 0.16, decisionNoise: 0.5, passLeadErr: 0.45 }, // KOVAC (red GK)
  5: { reaction: 0.2, paceMul: 0.97, aimError: 0.03, aggression: 0.75, tackleRangeMul: 1.0, gkReaction: 0.2, decisionNoise: 0.25, passLeadErr: 0.2 },    // RAZ (red striker)
  6: { reaction: 0.19, paceMul: 0.99, aimError: 0.045, aggression: 0.7, tackleRangeMul: 1.0, gkReaction: 0.2, decisionNoise: 0.4, passLeadErr: 0.35 },  // ORIN (red left)
  7: { reaction: 0.15, paceMul: 1.03, aimError: 0.06, aggression: 0.95, tackleRangeMul: 1.1, gkReaction: 0.2, decisionNoise: 0.55, passLeadErr: 0.4 },  // VEX (red right)
};
export function getSkill(id: number): SkillProfile {
  return SKILL_PROFILES[id] ?? SKILL_PROFILES[2];
}

/**
 * Season difficulty. The four red-team ids (4-7) are the opponents, so only
 * they are scaled: a higher multiplier means a shorter decision tick, a
 * tighter aim error, less score jitter and more aggression. Blue teammates
 * (0-3) keep their tuned profiles whatever the season is doing.
 */
let difficultyMul = 1;

export function setDifficulty(mul: number): void {
  difficultyMul = Math.max(0.6, Math.min(1.6, mul));
}

export function getDifficulty(): number {
  return difficultyMul;
}

export function getSkillFor(id: number): SkillProfile {
  const base = getSkill(id);
  if (difficultyMul === 1 || id < 4) return base;
  const m = difficultyMul;
  return {
    reaction: base.reaction / m,
    paceMul: Math.min(1.1, base.paceMul * (1 + (m - 1) * 0.35)),
    aimError: base.aimError / m,
    aggression: base.aggression * (1 + (m - 1) * 0.6),
    tackleRangeMul: base.tackleRangeMul * (1 + (m - 1) * 0.25),
    gkReaction: base.gkReaction / m,
    decisionNoise: base.decisionNoise / m,
    passLeadErr: base.passLeadErr / m,
  };
}
