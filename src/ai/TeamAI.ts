/**
 * TeamAI — team shape, support lanes, pressing designations and lane cuts.
 *
 * Anchors are home spots (kickoff positions in soccer/match.ts) shifted with
 * the ball, so the team shape slides with play instead of the bots pinning to
 * fixed points. SPEC §5 turns that shape into explicit geometry:
 *
 *  - SUPPORT LANES (§5.3): the two `support` players hold a left and a right
 *    lane (lane side = their kickoff z), SUPPORT_LANE_Z either side of the
 *    centre and AHEAD of the ball so they always offer a forward option
 *    instead of clustering on it. Each plan() then runs a 2-iteration
 *    separation relaxation whose minimum is PER PAIR: SUPPORT_MIN_SEP_M
 *    (12 m) between the two supports, SUPPORT_STRIKER_SEP_M (14 m) between a
 *    support and the striker, so two lanes and a striker are three genuinely
 *    separate options. When the team loses the ball the NEARER support drops
 *    into a CENTRAL cover spot between ball and own goal while the far one
 *    stays high as the outlet.
 *  - STRIKER HIGH LINE (§5.3): there is no offside in this game, so the
 *    striker holds STRIKER_HOLD_F_M of forward progress instead of shadowing
 *    the ball, capped at STRIKER_MAX_AHEAD_M of range so the high line stays
 *    passable rather than decorative.
 *  - PRESSING (§5.4): the nearest outfielder (the lease holder) presses the
 *    CARRIER's predicted body position, offset one step to the goal side; the
 *    second-nearest stands on the most dangerous pass lane instead of chasing
 *    the same point. Both spots are computed here — the team brain owns the
 *    shape — and the anti-convergence push guarantees they never coincide.
 *  - The chaser lease keeps its hysteresis: a holder keeps the job for 1.2 s
 *    unless a teammate is more than 2.5 m closer, so the pair does not swap
 *    every step near the ball.
 *
 * Pure + deterministic: no Math.random, no clock reads (t is supplied by the
 * caller). The returned TeamPlan and its maps are reused across calls (cleared
 * + refilled in plan) so the fixed step allocates nothing after warm-up;
 * callers must not retain a plan across the next plan().
 */
import { HALF_L, HALF_W } from '../core/config';
import { HUMAN } from '../core/session';
import { clamp, clamp01 } from '../core/mathx';
import type { BallState, PlayerState, TeamId } from '../core/types';
import { ATTACK_SIGN } from '../soccer/match';

export interface TeamPlan {
  anchors: Map<number, { x: number; z: number }>;
  chaserByTeam: [number, number];   // playerId of lease-holder chaser per team (0=blue,1=red), -1 if none
  presserByTeam: [number, number];  // second outfielder (cover/second press)
  pressPoints: Map<number, { x: number; z: number }>; // primary presser -> carrier cut-down spot
  cutPoints: Map<number, { x: number; z: number }>;   // second defender -> spot on the danger lane
}

const TEAMS: readonly TeamId[] = [0, 1];
const LEASE_SECONDS = 1.2;
const SWITCH_MARGIN_M = 2.5;

// ---- off-ball spacing (SPEC §5.3) -----------------------------------------
// Forward distances are FORWARD PROGRESS (x * attackSign, metres from the
// halfway line toward the goal we attack) so the same number reads the same
// way on both halves of the pitch.
const SUPPORT_AHEAD_M = 13;        // how far up the pitch a support offers itself
const SUPPORT_LANE_Z = 16;         // lane offset from the centre line (pitch half-width is 40)
const SUPPORT_TRACK_Z = 0.3;       // how much the lane drifts with the ball's z
// 12 m: two supports 12 m apart can both be passed to and can both receive on
// the half-turn. The old 9 m still left them close enough to be covered by one
// defender sliding across, which is exactly the clustering this rule exists to
// stop. The relaxation below enforces it geometrically, every plan().
const SUPPORT_MIN_SEP_M = 12;      // min distance between the two supports
// The striker is the forward option: he must be clearly ahead of/away from both
// supports, never sharing their patch. 14 m keeps a genuine third layer.
const SUPPORT_STRIKER_SEP_M = 14;  // min distance between a support and the striker
const SUPPORT_GOAL_GAP_M = 16;     // never closer than this to the goal we attack
const OUTLET_AHEAD_M = 8;          // far support when defending: stay high as the outlet
const OUTLET_LANE_Z = 11;
const COVER_FRAC = 0.55;           // nearer support drops this far from the ball toward own goal
const COVER_TRACK_Z = 0.45;
const COVER_MAX_Z = 14;            // cover is a CENTRAL screen: never wider than this
const COVER_MIN_GOAL_GAP = 8;      // cover never parks on the keeper's line
// No offside in this game, so the striker holds a high line instead of tracking
// the ball: STRIKER_HOLD_F_M of forward progress is the line he lives on while
// the ball is behind it, and STRIKER_MAX_AHEAD_M stops a deep ball leaving him
// stranded where no pass can reach him (passMaxDist is 55).
const STRIKER_AHEAD_M = 18;        // striker runs this far beyond the ball...
const STRIKER_BACK_AHEAD_M = 10;   // ...and this far when we are defending
const STRIKER_HOLD_F_M = 48;       // the high line he holds (forward progress)
const STRIKER_MAX_AHEAD_M = 34;    // never more than this ahead of the ball
const STRIKER_GOAL_GAP_M = 10;     // never closer than this to the goal we attack
const STRIKER_TRACK_Z = 0.35;
const ANCHOR_EDGE_X = HALF_L - 5;  // never jam the goal line
const ANCHOR_EDGE_Z = HALF_W - 4;
const SEPARATION_PASSES = 2;       // relaxation iterations (cheap, converges for 3 bodies)

// ---- pressing geometry (SPEC §5.4) ---------------------------------------
const PRESS_LEAD_S = 0.22;         // press where the carrier will BE, not where he is
const PRESS_GOAL_SIDE_M = 0.9;     // stand one step goal-side of that spot
const LANE_CUT_FRAC = 0.45;        // second man sits this far along the danger lane
const MIN_PRESS_SEP_M = 3.0;       // press spot and cut spot must never converge
const DANGER_FWD_W = 0.65;         // danger weight of a receiver's forward position
const DANGER_FWD_SCALE_M = 35;     // metres of forward position that = full weight
const DANGER_OPEN_W = 0.35;        // danger weight of a receiver's openness
const DANGER_OPEN_SCALE_M = 12;    // metres to the nearest defender that = full weight

// Home (kickoff) z by player id — mirror of soccer/match.ts createPlayers().
// 4v4 roster: 0 player / 1 gk / 2 support / 3 support | 4 gk / 5 chaser / 6 support / 7 support.
// Only the z values are kept: the lane side of a winger is exactly his kickoff
// side, which is what "hold the left/right lane" needs. Everything else in the
// anchor is derived from the ball and the role, so it slides with play.
const HOME_Z: readonly number[] = [0, 0, -13, 13, 0, 0, -13, 13];

/** Lane side of a winger: kickoff side, with an id-parity fallback for ids the
 *  table does not know (keeps unknown rosters deterministic, not random). */
function laneSideOf(id: number): number {
  const hz = HOME_Z[id];
  if (hz !== undefined && hz !== 0) return hz < 0 ? -1 : 1;
  return id % 2 === 0 ? -1 : 1;
}

interface LeaseState {
  holderId: number;
  leaseUntil: number;
}

function distToBall(p: PlayerState, bx: number, bz: number): number {
  const dx = p.pos.x - bx;
  const dz = p.pos.z - bz;
  return Math.sqrt(dx * dx + dz * dz);
}

function isEligible(p: PlayerState, team: TeamId): boolean {
    return p.team === team && p.role !== 'gk' && p.id !== HUMAN.id;
}

export class TeamAI {
  private readonly anchors = new Map<number, { x: number; z: number }>();
  private readonly anchorObjs = new Map<number, { x: number; z: number }>();
  private readonly pressPoints = new Map<number, { x: number; z: number }>();
  private readonly pressObjs = new Map<number, { x: number; z: number }>();
  private readonly cutPoints = new Map<number, { x: number; z: number }>();
  private readonly cutObjs = new Map<number, { x: number; z: number }>();
  private readonly lease: [LeaseState, LeaseState] = [
    { holderId: -1, leaseUntil: -Infinity },
    { holderId: -1, leaseUntil: -Infinity },
  ];
  private readonly planResult: TeamPlan = {
    anchors: this.anchors,
    chaserByTeam: [-1, -1],
    presserByTeam: [-1, -1],
    pressPoints: this.pressPoints,
    cutPoints: this.cutPoints,
  };

  /** Reused per-id spot object, published into `map` so callers always read
   *  live values from this tick's plan. */
  private spot(map: Map<number, { x: number; z: number }>, objs: Map<number, { x: number; z: number }>, id: number, x: number, z: number): void {
    let o = objs.get(id);
    if (!o) { o = { x, z }; objs.set(id, o); } else { o.x = x; o.z = z; }
    map.set(id, o);
  }

  plan(players: PlayerState[], ball: BallState, t: number): TeamPlan {
    const bx = ball.pos.x;
    const bz = ball.pos.z;
    const owner = ball.ownerId >= 0 ? players[ball.ownerId] : null;

    this.anchors.clear();
    this.pressPoints.clear();
    this.cutPoints.clear();

    for (const team of TEAMS) {
      const atk = ATTACK_SIGN[team];
      const ownGoalX = -atk * HALF_L;
      const oppHasBall = owner !== null && owner.team !== team;

      // ---- 1) base anchors -------------------------------------------------
      // The nearer support is the one that drops into cover when we lose it.
      // Tie-break on id so the choice is deterministic at equal distance.
      let coverId = -1;
      let coverDist = Infinity;
      if (oppHasBall) {
        for (const p of players) {
          if (p.team !== team || p.role !== 'support') continue;
          const d = distToBall(p, bx, bz);
          if (d < coverDist || (d === coverDist && p.id < coverId)) { coverDist = d; coverId = p.id; }
        }
      }

      for (const p of players) {
        if (p.team !== team) continue;
        let ax: number;
        let az: number;
        if (p.role === 'gk') {
          // Keeper lives on his line, slides across with the ball. Unchanged.
          ax = ownGoalX + atk * 0.9;
          az = clamp(bz * 0.5, -3, 3);
        } else if (p.role === 'support') {
          const lane = laneSideOf(p.id);
          if (oppHasBall && p.id === coverId) {
            // §5.3: the nearer support drops between ball and own goal, and
            // SCREENS THE MIDDLE: COVER_TRACK_Z of the ball's z, pulled inside
            // COVER_MAX_Z. A wide cover leaves the central lane — the one ball
            // that actually hurts us — open, which is what it is there to stop.
            ax = bx + (ownGoalX - bx) * COVER_FRAC;
            az = clamp(bz * COVER_TRACK_Z, -COVER_MAX_Z, COVER_MAX_Z);
          } else if (oppHasBall) {
            // Far support: stay high on his lane as the counter outlet.
            ax = bx + atk * OUTLET_AHEAD_M;
            az = lane * OUTLET_LANE_Z + bz * SUPPORT_TRACK_Z;
          } else {
            // §5.3: hold the lane, ahead of the ball -> a forward option.
            // Never inside SUPPORT_GOAL_GAP_M of the goal we attack: a support
            // parked in the goal mouth is a goal-hanger, not a pass option.
            ax = atk * Math.min(bx * atk + SUPPORT_AHEAD_M, HALF_L - SUPPORT_GOAL_GAP_M);
            az = lane * SUPPORT_LANE_Z + bz * SUPPORT_TRACK_Z;
          }
        } else {
          // Striker / human row. No offside in this game, so the striker holds
          // a HIGH LINE (STRIKER_HOLD_F_M) while the ball is behind it instead
          // of shadowing the ball — that is what stretches the pitch and pins a
          // defender — but never more than STRIKER_MAX_AHEAD_M from the ball, or
          // he is out of pass range and simply a spectator.
          const ahead = oppHasBall ? STRIKER_BACK_AHEAD_M : STRIKER_AHEAD_M;
          const bF = bx * atk;
          const strideF = Math.min(Math.max(bF + ahead, STRIKER_HOLD_F_M), bF + STRIKER_MAX_AHEAD_M);
          ax = atk * Math.min(strideF, HALF_L - STRIKER_GOAL_GAP_M);
          az = bz * STRIKER_TRACK_Z;
        }
        ax = clamp(ax, -ANCHOR_EDGE_X, ANCHOR_EDGE_X);
        if (oppHasBall && p.id === coverId) {
          // cover must not sit on the keeper: keep a keeper-gap off the line
          ax = clamp(ax, -HALF_L + COVER_MIN_GOAL_GAP, HALF_L - COVER_MIN_GOAL_GAP);
        }
        az = clamp(az, -ANCHOR_EDGE_Z, ANCHOR_EDGE_Z);
        this.spot(this.anchors, this.anchorObjs, p.id, ax, az);
      }

      // ---- 2) separation relaxation across this team's outfielders ---------
      // Plain Gauss-Seidel style push-apart: each pair closer than its own
      // minimum is moved half the deficit each. Two passes is enough for 2-3
      // bodies and keeps the shape from fighting the lane anchors too hard.
      // The minimum depends on the PAIR: the two supports need lane separation,
      // and a support must stay a full layer away from the striker (otherwise
      // the "third man" collapses onto the support's patch and one defender
      // covers both).
      for (let pass = 0; pass < SEPARATION_PASSES; pass++) {
        for (let i = 0; i < players.length; i++) {
          const a = players[i];
          if (a.team !== team || a.role === 'gk') continue;
          const aa = this.anchors.get(a.id);
          if (!aa) continue;
          for (let j = i + 1; j < players.length; j++) {
            const b = players[j];
            if (b.team !== team || b.role === 'gk') continue;
            const bb = this.anchors.get(b.id);
            if (!bb) continue;
            const minSep = a.role === 'support' && b.role === 'support'
              ? SUPPORT_MIN_SEP_M
              : SUPPORT_STRIKER_SEP_M;
            let dx = bb.x - aa.x;
            let dz = bb.z - aa.z;
            let d = Math.hypot(dx, dz);
            if (d >= minSep) continue;
            if (d < 1e-3) { dx = 0; dz = 1; d = 1; } // deterministic nudge when stacked
            const push = (minSep - d) * 0.5;
            aa.x -= (dx / d) * push; aa.z -= (dz / d) * push;
            bb.x += (dx / d) * push; bb.z += (dz / d) * push;
            aa.x = clamp(aa.x, -ANCHOR_EDGE_X, ANCHOR_EDGE_X);
            aa.z = clamp(aa.z, -ANCHOR_EDGE_Z, ANCHOR_EDGE_Z);
            bb.x = clamp(bb.x, -ANCHOR_EDGE_X, ANCHOR_EDGE_X);
            bb.z = clamp(bb.z, -ANCHOR_EDGE_Z, ANCHOR_EDGE_Z);
          }
        }
      }

      // ---- 3) chaser lease (hysteresis) + second presser, per team ---------
      const state = this.lease[team];

      let holder: PlayerState | null = null;
      if (state.holderId >= 0) {
        for (const p of players) {
          if (p.id === state.holderId) { holder = p; break; }
        }
      }
      const holderValid =
        holder !== null && isEligible(holder, team) && holder.stunTimer <= 0;

      let chaserId = -1;
      if (holder !== null && holderValid && t < state.leaseUntil) {
        // Keep the lease unless a teammate is >2.5 m closer to the ball.
        const holderDist = distToBall(holder, bx, bz);
        let challenger: PlayerState | null = null;
        let challengerDist = Infinity;
        for (const p of players) {
          if (p.id === holder.id || !isEligible(p, team) || p.stunTimer > 0) continue;
          const d = distToBall(p, bx, bz);
          if (d < challengerDist) { challengerDist = d; challenger = p; }
        }
        if (challenger !== null && holderDist - challengerDist > SWITCH_MARGIN_M) {
          state.holderId = challenger.id;
          state.leaseUntil = t + LEASE_SECONDS;
          chaserId = challenger.id;
        } else {
          chaserId = holder.id;
        }
      } else {
        // Lease expired or holder missing/stunned/ineligible: nearest eligible
        // wins a fresh 1.2 s lease. Stunned skipped while a non-stunned mate
        // exists; if everyone is stunned, nearest any eligible.
        let best: PlayerState | null = null;
        let bestDist = Infinity;
        let bestAny: PlayerState | null = null;
        let bestAnyDist = Infinity;
        for (const p of players) {
          if (!isEligible(p, team)) continue;
          const d = distToBall(p, bx, bz);
          if (d < bestAnyDist) { bestAnyDist = d; bestAny = p; }
          if (p.stunTimer <= 0 && d < bestDist) { bestDist = d; best = p; }
        }
        const chosen = best ?? bestAny;
        if (chosen !== null) {
          state.holderId = chosen.id;
          state.leaseUntil = t + LEASE_SECONDS;
          chaserId = chosen.id;
        } else {
          state.holderId = -1;
          state.leaseUntil = -Infinity;
          chaserId = -1;
        }
      }
      this.planResult.chaserByTeam[team] = chaserId;

      // Presser: nearest eligible (non-stunned preferred) who is not the chaser.
      let presser: PlayerState | null = null;
      let presserDist = Infinity;
      let presserAny: PlayerState | null = null;
      let presserAnyDist = Infinity;
      for (const p of players) {
        if (p.id === chaserId || !isEligible(p, team)) continue;
        const d = distToBall(p, bx, bz);
        if (d < presserAnyDist) { presserAnyDist = d; presserAny = p; }
        if (p.stunTimer <= 0 && d < presserDist) { presserDist = d; presser = p; }
      }
      const presserId = (presser ?? presserAny)?.id ?? -1;
      this.planResult.presserByTeam[team] = presserId;

      // ---- 4) press + lane-cut spots when an opponent has the ball ---------
      // §5.4: nearest defender presses the carrier, second man cuts the most
      // dangerous pass lane. Only meaningful with an actual carrier.
      if (oppHasBall && owner !== null) {
        this.pressSpots(players, owner, team, ownGoalX, chaserId, presserId);
      }
    }

    return this.planResult;
  }

  /** Primary press spot (carrier's predicted body, goal side) + the second
   *  defender's lane-cut spot. Both are plain geometry so they can be reasoned
   *  about and tuned independently of the FSM. */
  private pressSpots(players: PlayerState[], carrier: PlayerState, team: TeamId, ownGoalX: number, chaserId: number, presserId: number): void {
    const atk = ATTACK_SIGN[team];

    // Press: where the carrier will be in PRESS_LEAD_S, nudged goal-side so the
    // defender arrives between the carrier and our goal (inside shoulder).
    let px = carrier.pos.x + carrier.vel.x * PRESS_LEAD_S;
    let pz = carrier.pos.z + carrier.vel.z * PRESS_LEAD_S;
    const gdx = ownGoalX - px;
    const gdz = -pz;
    const gd = Math.hypot(gdx, gdz) || 1;
    px = clamp(px + (gdx / gd) * PRESS_GOAL_SIDE_M, -HALF_L + 1, HALF_L - 1);
    pz = clamp(pz + (gdz / gd) * PRESS_GOAL_SIDE_M, -HALF_W + 1, HALF_W - 1);
    if (chaserId >= 0) this.spot(this.pressPoints, this.pressObjs, chaserId, px, pz);

    // Cut: score every forward pass receiver the carrier could hit.
    //   danger = DANGER_FWD_W * clamp01(forward / DANGER_FWD_SCALE_M)
    //          + DANGER_OPEN_W * clamp01(openness / DANGER_OPEN_SCALE_M)
    // forward = receiver progress toward OUR goal — the attackers move the
    // other way, hence -atk. openness = metres to the nearest of our
    // defenders. Backward receivers are ignored: the second man covers the
    // goal side via his anchor instead.
    let target: PlayerState | null = null;
    let bestDanger = -1;
    for (const q of players) {
      if (q.team !== carrier.team || q.id === carrier.id || q.role === 'gk') continue;
      const fwd = (q.pos.x - carrier.pos.x) * -atk;
      if (fwd < 0) continue;
      let open = Infinity;
      for (const d of players) {
        if (d.team !== team) continue;
        const dd = Math.hypot(d.pos.x - q.pos.x, d.pos.z - q.pos.z);
        if (dd < open) open = dd;
      }
      const danger = DANGER_FWD_W * clamp01(fwd / DANGER_FWD_SCALE_M) + DANGER_OPEN_W * clamp01(open / DANGER_OPEN_SCALE_M);
      if (danger > bestDanger) { bestDanger = danger; target = q; }
    }
    if (presserId < 0 || target === null) return;

    let cx = carrier.pos.x + (target.pos.x - carrier.pos.x) * LANE_CUT_FRAC;
    let cz = carrier.pos.z + (target.pos.z - carrier.pos.z) * LANE_CUT_FRAC;

    // Anti-convergence: if the cut spot is inside MIN_PRESS_SEP_M of the press
    // spot, slide it straight away from the press spot until it is clear. That
    // is the "never both chase the same point" rule, enforced geometrically.
    const sx = cx - px;
    const sz = cz - pz;
    const sd = Math.hypot(sx, sz);
    if (sd < MIN_PRESS_SEP_M) {
      if (sd < 1e-3) { cx += MIN_PRESS_SEP_M; }
      else { const k = (MIN_PRESS_SEP_M - sd + 0.25) / sd; cx += sx * k; cz += sz * k; }
    }
    cx = clamp(cx, -HALF_L + 1, HALF_L - 1);
    cz = clamp(cz, -HALF_W + 1, HALF_W - 1);
    this.spot(this.cutPoints, this.cutObjs, presserId, cx, cz);
  }
}
