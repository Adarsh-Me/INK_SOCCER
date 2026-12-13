/**
 * GoalkeeperAI — predictive save decisions for GKs.
 *
 * Uses the clone-stepped exact forecast (goalPlanePrediction) instead of
 * linear extrapolation, so bounces/drag/post contacts before the goal plane
 * are accounted for. decide() is a pure decision: it never mutates player
 * or ball velocity. Execution (dive impulse, heading snap, cooldown gates)
 * stays in gameplay.ts.
 *
 * TIMING (QA blocker fix): the reaction timer starts on first detection,
 * but the action COMMITS only when the predicted arrival aligns with the
 * catch window (hit.t <= 0.5 dive / 0.55 jump). Committing at reaction
 * expiry fired saves ~1s early on far chips whose windows expired before
 * the ball arrived. The latch is timed (0.65s): if gameplay's cooldown
 * gate rejects a commit, the decision can re-fire for a rebound instead
 * of being swallowed forever.
 */
import { CONFIG } from '../core/config';
import { goalPlanePrediction, laneClearance } from './BallPrediction';
import { getSkillFor } from './SkillProfile';
import type { BallState, PlayerState } from '../core/types';

export type SaveAction = 'none' | 'dive' | 'jump';
export interface GKDecision { action: SaveAction; diveDir: number; targetZ: number }

const DIVE_WINDOW = 0.5;
// share of the remaining flight time the keeper may spend reacting (see decide)
const REFLEX_FRACTION = 0.55;
const JUMP_WINDOW = 0.55;
const LATCH_TIME = 0.65;

interface GKState {
  pending: boolean;
  timer: number;
  latched: boolean;
  latchClock: number;
}

export class GoalkeeperAI {
  private states = new Map<number, GKState>();

  reset(): void {
    this.states.clear();
  }

  decide(p: PlayerState, ball: BallState, dt: number): GKDecision {
    const none: GKDecision = { action: 'none', diveDir: 0, targetZ: p.pos.z };
    const defSign: 1 | -1 = p.team === 0 ? -1 : 1;

    if (ball.ownerId >= 0 || ball.vel.x * defSign <= 4) {
      this.states.delete(p.id);
      return none;
    }

    let st = this.states.get(p.id);
    if (st?.latched) {
      st.latchClock += dt;
      if (st.latchClock <= LATCH_TIME) return none;
      // latch expired (incl. commits gameplay's cooldown gate rejected): re-evaluate fresh
      this.states.delete(p.id);
      st = undefined;
    }

    const hit = goalPlanePrediction(ball, defSign);
    if (!hit || !hit.onTarget || hit.t > 1.3) {
      this.states.delete(p.id);
      return none;
    }

    if (!st || !st.pending) {
      st = { pending: true, timer: getSkillFor(p.id).gkReaction, latched: false, latchClock: 0 };
      this.states.set(p.id, st);
    }
    st.timer -= dt;
    // Reflex cap: a 27 m/s volley crosses 12 m in 0.44 s, so waiting a full
    // human reaction meant the keeper never moved at all. The keeper may never
    // spend more than this fraction of the remaining flight time thinking.
    const reflexBudget = hit.t * REFLEX_FRACTION;
    if (st.timer > reflexBudget) st.timer = reflexBudget;
    if (st.timer > 0) return none;

    // Reaction elapsed: select save from the CURRENT forecast, but commit
    // only when arrival is inside the catch window.
    const lateral = Math.abs(hit.z - p.pos.z);
    let action: SaveAction = 'none';
    // Dive for anything crossing the line off to the side and below the bar;
    // leap for anything high. Low+central is left to the keeper's standing
    // catch in gameplay.ts (arms, not a jump) — the keeper holds its line now,
    // so a waist-high ball down the middle is simply gathered.
    if (lateral > 0.85 && hit.y < 2.3) action = 'dive';
    else if (hit.y > 1.4 || ball.pos.y > 1.05) action = 'jump';
    if (action === 'none') return none; // central low ball: standing capture handles it; stay pending

    const win = action === 'dive' ? DIVE_WINDOW : JUMP_WINDOW;
    if (hit.t > win) return none; // too early: window would expire before arrival — keep pending

    st.pending = false;
    st.latched = true;
    st.latchClock = 0;
    if (action === 'dive') {
      const rx = -Math.cos(p.heading), rz = Math.sin(p.heading);
      const diveDir = Math.sign((hit.z - p.pos.z) * rz + (ball.pos.x - p.pos.x) * rx) || 1;
      return { action: 'dive', diveDir, targetZ: hit.z };
    }
    return { action: 'jump', diveDir: 0, targetZ: hit.z };
  }
}
/** Best throw receiver for a GK holding the ball.
 *
 *  Candidate score (higher = better), all distances in metres:
 *      score = OPEN_W   * min(openness, OPEN_CAP)      // free man after the lead
 *            + FWD_W    * forwardness(0..1)            // toward the rival goal
 *            - DIST_W   * distance                     // cheap, short throws
 *            + LANE_W   * min(laneClear, LANE_CAP)     // clear throwing lane
 *            - LANE_BLOCK_PENALTY when laneClear < LANE_MIN
 *            - LAND_PENALTY when the ball would land next to an opponent
 *  where openness is measured at the receiver's lead spot (flight-time lead),
 *  and laneClear is the body-to-segment distance of the nearest opponent to
 *  the throw line (shared helper with the outfield passing score).
 *  charge = windup seconds by distance (longer hold = farther throw).
 *  The > 2.5 gate in gameplay.ts still means "a so-so option is not worth it". */
const THROW_OPEN_W = 2.2;
const THROW_OPEN_CAP = 10;
const THROW_FWD_W = 3;
const THROW_DIST_W = 0.02;
const THROW_LANE_W = 0.6;
const THROW_LANE_CAP = 6;
const THROW_LANE_MIN = 1.0;
const THROW_LANE_BLOCK_PENALTY = 3;
const THROW_LAND_PENALTY = 4;
const THROW_LAND_DANGER_D = 2;
const THROW_LEAD_FRAC = 0.8;

export function chooseThrowTarget(
  gk: PlayerState, players: PlayerState[], ball: BallState,
): { targetId: number; x: number; z: number; dist: number; charge: number; score: number } | null {
  const s = gk.team === 0 ? 1 : -1;
  let best: { targetId: number; x: number; z: number; dist: number; charge: number; score: number } | null = null;
  for (const q of players) {
    if (q.team !== gk.team || q.id === gk.id || q.role === 'gk') continue;
    const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
    if (dist > 62) continue;
    const lead = (dist / CONFIG.kick.passSpeed) * THROW_LEAD_FRAC;
    const px = q.pos.x + q.vel.x * lead, pz = q.pos.z + q.vel.z * lead;
    let oppNearest = Infinity;
    for (const o of players) {
      if (o.team === gk.team) continue;
      const d = Math.hypot(o.pos.x - px, o.pos.z - pz);
      if (d < oppNearest) oppNearest = d;
    }
    const lane = laneClearance(ball.pos.x, ball.pos.z, px, pz, players, gk.team);
    const openness = Math.min(oppNearest, THROW_OPEN_CAP);
    const forwardness = clamp01(((q.pos.x - gk.pos.x) * s) / 70 + 0.5);
    let score = openness * THROW_OPEN_W - dist * THROW_DIST_W + forwardness * THROW_FWD_W
      + Math.min(Math.max(lane, 0), THROW_LANE_CAP) * THROW_LANE_W;
    if (lane < THROW_LANE_MIN) score -= THROW_LANE_BLOCK_PENALTY;
    if (oppNearest < THROW_LAND_DANGER_D) score -= THROW_LAND_PENALTY;
    if (!best || score > best.score) {
      best = { targetId: q.id, x: px, z: pz, dist, charge: Math.min(0.9, Math.max(0.25, dist / 55)), score };
    }
  }
  return best;
}
function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }
