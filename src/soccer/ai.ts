import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp, clamp01, angDiff } from '../core/mathx';
import { HUMAN } from '../core/session';
import { Rng } from '../core/rng';
import type { BallState, BotStateKind, Intent, PlayerState } from '../core/types';
import { emptyIntent } from '../core/types';
import { getSkillFor } from '../ai/SkillProfile';
import type { SkillProfile } from '../ai/SkillProfile';
import { goalPlanePrediction, interceptPoint, laneClearance, laneClearanceMoving, leadSpot, passLaunch, predictShot } from '../ai/BallPrediction';
import { TeamAI } from '../ai/TeamAI';
import { ATTACK_SIGN } from './match';
import { headingTo } from './physics';

type TeamPlan = ReturnType<TeamAI['plan']>;
type Vec2 = { x: number; z: number };

interface FsmState { kind: BotStateKind; tState: number }
interface DownAux { wasDown: boolean; recoverT: number }

const TEAM_PLAN_INTERVAL = 0.1;
const RECOVER_TIME = 0.35;
const INTERCEPT_SPEED = 10.5;
const ROSTER_SIZE = 8;

// ============================================================================
// SPEC §5 bot scoring constants — every candidate score below is a weighted
// sum of these, so the whole decision layer is tunable from this block.
// Lengths in metres, times in seconds.
// ============================================================================

// ---- §5.1 passing ----------------------------------------------------------
const PASS_LANE_W = 1.25;         // score per metre of clear lane (opponent bodies excluded)
const PASS_LANE_CAP = 7;          // lane clearance saturates here (no reward for a 20 m gap)
const PASS_LANE_MIN = 0.8;        // tighter than this = blocked lane, never offered
const PASS_OPEN_W = 0.8;          // score per metre of receiver openness
const PASS_OPEN_CAP = 10;
const PASS_OPEN_LEAD_T = 0.35;    // floor on the lead used to judge a receiver's openness
const PASS_FLIGHT_LEAD = 0.75;    // gameplay aims a pass at pos + vel*0.75*flight (mirrored)
const PASS_LEAD_ERR_MAX = 0.35;   // max fraction of flight time a bot misjudges (× passLeadErr)
// Forward progress outranks a merely tidy lane: 4.0 over 32 m of progress = ±4
// score units, i.e. a 32 m ball forward is worth ~half a fully clear lane. At
// the old 3.0/40 a square 8 m ball beat a 30 m forward ball that was 2 m
// tighter, which is why the bots recycled sideways instead of breaking lines.
const PASS_FWD_W = 4.0;           // forward-progress weight, score units
const PASS_FWD_SCALE = 32;        // metres of progress that count as 1.0
const PASS_DIST_W = 0.05;         // score lost per metre of pass length
const PASS_TIME_W = 1.0;          // score lost per second of flight: a long lane is a stale lane
const PASS_LAND_W = 0.9;          // "lands next to an opponent" penalty per metre
const PASS_LAND_CAP = 3;          // ...only inside this openness (m) does it bite
const PASS_REQUEST_BONUS = 3.0;   // a teammate asked for it
const PASS_GK_PENALTY = 1.5;      // keeper as receiver: last resort
/** Our own penalty area, derived from the goal line (the pitch has no painted
 *  box, but the rule "never play it BACKWARDS into your own box" needs one).
 *  16.5 m deep and 18 m either side of the centre: roughly the area a keeper
 *  and the two posts protect, i.e. where a loose ball is a shot. */
const PASS_OWN_BOX_DEPTH = 16.5;  // metres from our goal line
const PASS_OWN_BOX_HALF_W = 18;   // metres either side of the centre line
/** Hard ceiling on how far a keeper may leave its goal line (metres). The plan
 *  anchors are built for outfielders; the keeper only ever steps out this far. */
const KEEPER_MAX_OUT = 3.2;
const PASS_GK_PRESSURE = 0.5;     // only pass back to the keeper when this squeezed
const PASS_MIN_DIST = 2.5;        // shorter than this is a tackle invitation, not a pass
const PASS_BACK_MAX = 5;          // unpressured, no passer chooses a receiver this far behind
const PASS_RELEASE_PRESSURE = 0.5;// ...pressure below this = "no backward balls" rule
const PASS_THRESHOLD_OPEN = 9.0;  // unpressured: only a genuinely good lane is worth it
const PASS_THRESHOLD_PRESSED = 1.0; // squeezed: take the first decent lane
// The gate between those two extremes is convex, not linear: at half pressure a
// linear lerp still demanded 5.0, so a half-pressed carrier dribbled into the
// tackle instead of releasing. ^1.7 drops the bar fast once a defender is
// actually on him while keeping a free carrier's bar at the full 9.0.
const PASS_THRESHOLD_CURVE = 1.7; // exponent on (1 - pressure)
const PASS_REQUEST_RELIEF = 2.5;  // someone asking lowers the bar
const PASS_LATCH_T = 0.30;        // re.fire the pass edge for this long (kick cooldown can eat it)

// ---- §5.1b one-two / give-and-go ------------------------------------------
// After releasing, a real footballer does not stand and watch: he runs into the
// space the return ball needs. This is the "one-two" the carrier can use when
// the first pass is on but the shot is not.
const GIVE_GO_WINDOW = 1.1;       // s the passer keeps making the run after releasing
const GIVE_GO_RUN_M = 9;          // metres FORWARD of where he released, into the gap
const GIVE_GO_WIDE_M = 6;         // ...and this far to the far side of his marker
const GIVE_GO_RETURN_BONUS = 2.5; // score bonus for playing the ball back to the runner

// ---- pressure on the carrier (drives the pass threshold) -------------------
const PRESS_RADIUS = 7.0;         // distance pressure starts at
const PRESS_DANGER = 3.0;         // inside slide range => always maximum urgency
const PRESS_TIME = 1.2;           // closing-time pressure window (s)
const PRESSURE_DIST_W = 0.75;     // weight of the distance term
const PRESSURE_TIME_W = 0.25;     // weight of the closing-time term

// ---- §5.2 shooting ---------------------------------------------------------
const SHOT_MARGIN_Z = 1.0;        // crossing must be this far inside a post
const SHOT_MARGIN_Y = 0.6;        // ...and this far under the bar
const SHOT_AIM_INSET = 0.5;       // aim this far INSIDE the margin, so drifting wide fails the test
const SHOT_LANE_MIN = 1.2;        // clear lane needed through the defence to shoot
const SHOT_LANE_FULL = 4.0;       // lane that counts as fully open
const SHOT_XG_BASE = 0.55;        // xG = openGoal*(BASE + LANE*laneness) + GK bonus
const SHOT_XG_LANE = 0.45;
const SHOT_GK_AWAY_W = 0.15;      // bonus for aiming at the corner the keeper left
const SHOT_GK_NEAR = 2.0;         // keeper this close to the aim = no bonus
const SHOT_GK_FAR = 4.0;          // keeper this far = full bonus
const SHOT_XG_MIN = 0.34;         // expected-goal value needed to pull the trigger
const SHOT_XG_NOISE = 0.18;       // per-skill jitter on that gate (× decisionNoise)
const SHOT_CHARGE_BASE = 0.22;    // charge seconds (unchanged bot windup shape)
const SHOT_CHARGE_RANGE = 0.25;
const SHOT_CHARGE_DIST = 21;
const SHOT_Z_MAX = 15;            // no shots from a silly angle out wide

// ---- §5.2 dribble: steer at the central/close expected-goal spot -----------
const XG_STANDOFF = 9;            // metres in front of the goal line
const XG_CENTRAL_Z = 4.5;         // stay this close to the centre line
const XG_Z_PULL = 0.4;
const DRIBBLE_DODGE_R = 4.2;      // opponent nearer than this on the path -> swerve
const DRIBBLE_DODGE_Z = 9;

// ---- §5.3/§5.4 off-ball + pressing (shape lives in TeamAI) -----------------
const CLEAR_PRESSURE = 0.6;       // squeezed this hard in our own third: hoof it
const REQUEST_OPEN_MIN = 4;       // only ask for the ball from a genuinely open spot
const REQUEST_CARRIER_PRESSURE = 0.2; // ...and only when the carrier is actually pressed

// ---- §5.5 jumping ----------------------------------------------------------
const HEAD_HEIGHT = CONFIG.player.height;   // 1.72 m: "above head height"
const JUMP_MAX_WAIT = 0.75;       // commit to a hop only when contact is this close
const JUMP_MIN_CONTACT_Y = 1.45;  // chest-and-above: a hop turns this into a header/volley
const JUMP_SPRINT_BLEND = 0.45;   // sprint ramp above this counts as sprinting
const JUMP_CONTEST_R = 2.5;       // opponent this close to the contact = a 50/50
const JUMP_CONTACT_SPEED = 11.0;  // closing speed used to evaluate the intercept

// ---- decision noise -------------------------------------------------------
const DECISION_NOISE_SCALE = 2.0; // score units of jitter at decisionNoise = 1 (pass ranking)

interface PassOption {
  receiver: PlayerState; score: number; x: number; z: number; dist: number; lane: number;
  /** true when this ball travels BACKWARDS into our own penalty area: it is
   *  scored, but bestPass only offers it when nothing else is legal at all. */
  ownBox: boolean;
  flightT: number;
}
interface ShotOption { aimX: number; aimZ: number; xg: number; lane: number; power: number }
interface PassLatch { t: number; x: number; z: number }
interface GiveGoRun { t: number; x: number; z: number }

/** BotBrain: every non-human player writes the same Intent as the human.
 *  One shared TeamAI plan (cached, refreshed at most every 0.1 s of
 *  accumulated step time) supplies anchors + chaser/presser designations and
 *  the press/lane-cut spots.
 *  Per-bot FSM transitions and cached movement targets are re-evaluated
 *  only on that bot plan tick (skill.reaction, staggered by id*0.03 s);
 *  movement steers to the cached target each step, except carrier dribble
 *  waypoints and GK shot/rush reactions which refresh per step.
 *  FSM: positioning (default anchor) / chase (loose, TeamAI chaser or
 *  nearest) / intercept (presses the opp carrier, TeamAI press spot or
 *  nearest fallback) / dribble (carrier) / support (mate has ball) /
 *  defend (opp has ball, second man cuts a lane else anchor) / tackle (while
 *  slideTimer>0) / recover (0.35 s after slide/stun ends).
 *  Carrier decisions (SPEC §5) score candidates explicitly:
 *    shoot  -> evaluateShot(): forecast the goal-plane crossing, require it
 *              inside the frame with margin + a clear lane, then shoot when
 *              expected goal > SHOT_XG_MIN; otherwise carry toward the
 *              central/close xG spot.
 *    pass   -> bestPass(): lane clearance + forward progress + receiver
 *              openness (0.35 s lead) + distance, gated by a pressure-
 *              dependent threshold (no blind balls when unpressured).
 *  Deterministic: per-bot seeded Rng only. */
export class AiController {
  private team = new TeamAI();
  private lastPlan: TeamPlan | null = null;
  private lastPlanT = -1e9;
  private planClock = 0;
  private lastBotId = Number.POSITIVE_INFINITY;
  private fsm = new Map<number, FsmState>();
  private planT = new Map<number, number>();
  private targets = new Map<number, Vec2>();
  private downAux = new Map<number, DownAux>();
  private chargeT = new Map<number, number>();
  private shotAim = new Map<number, Vec2>();
  private pendingRelease = new Set<number>();
  private passLatch = new Map<number, PassLatch>();
  private giveGo = new Map<number, GiveGoRun>();
  private requestCd = new Map<number, number>();
  private rngs = new Map<number, Rng>();

  constructor() {
    for (let id = 0; id < ROSTER_SIZE; id++) this.rngs.set(id, new Rng(9000 + id * 7919));
  }

  reset() {
    this.fsm.clear(); this.planT.clear(); this.targets.clear(); this.downAux.clear();
    this.chargeT.clear(); this.shotAim.clear(); this.pendingRelease.clear(); this.requestCd.clear();
    this.passLatch.clear(); this.giveGo.clear();
    this.rngs.clear();
    for (let id = 0; id < ROSTER_SIZE; id++) this.rngs.set(id, new Rng(9000 + id * 7919));
    this.team = new TeamAI();
    this.lastPlan = null; this.lastPlanT = -1e9; this.planClock = 0;
    this.lastBotId = Number.POSITIVE_INFINITY;
  }

  private rngOf(id: number): Rng {
    let r = this.rngs.get(id);
    if (!r) { r = new Rng(9000 + id * 7919); this.rngs.set(id, r); }
    return r;
  }

  private stateOf(id: number): FsmState {
    let s = this.fsm.get(id);
    if (!s) { s = { kind: 'positioning', tState: 0 }; this.fsm.set(id, s); }
    return s;
  }

  private setKind(id: number, kind: BotStateKind) {
    const s = this.stateOf(id);
    if (s.kind !== kind) { s.kind = kind; s.tState = 0; }
  }

  private setTarget(id: number, x: number, z: number): Vec2 {
    let t = this.targets.get(id);
    if (!t) { t = { x, z }; this.targets.set(id, t); } else { t.x = x; t.z = z; }
    return t;
  }

  private anchorOf(plan: TeamPlan | null, id: number): Vec2 | null {
    if (!plan || !plan.anchors) return null;
    return plan.anchors.get(id) ?? null;
  }

  private updateTeamPlan(p: PlayerState, players: PlayerState[], ball: BallState, dt: number) {
    if (p.id <= this.lastBotId) this.planClock += dt;
    this.lastBotId = p.id;
    if (!this.lastPlan || this.planClock - this.lastPlanT >= TEAM_PLAN_INTERVAL) {
      this.lastPlan = this.team.plan(players, ball, this.planClock);
      this.lastPlanT = this.planClock;
    }
  }

  private tryStartCharge(p: PlayerState, it: Intent, skill: SkillProfile, dur: number): boolean {
    if (this.chargeT.has(p.id) || this.pendingRelease.has(p.id)) return false;
    p.aimErrorOffset = (this.rngOf(p.id).next() * 2 - 1) * skill.aimError;
    this.chargeT.set(p.id, dur);
    it.kickHeld = true;
    return true;
  }

  private moveToward(it: Intent, p: PlayerState, tx: number, tz: number, arriveDist: number, sprintDesired: boolean, sprintExempt = false) {
    const skill = getSkillFor(p.id);
    const dx = tx - p.pos.x, dz = tz - p.pos.z;
    const d = Math.hypot(dx, dz);
    let mag = d < 0.01 ? 0 : clamp01(d / Math.max(arriveDist, 0.01)) * skill.paceMul;
    if (mag > 1) mag = 1;
    it.moveX = dx / (d || 1) * mag;
    it.moveZ = dz / (d || 1) * mag;
    it.sprint = sprintDesired && mag > 0.25 && p.stamina > 25; // no exempt: tired bots stop sprinting and refill
  }

  private nearestTeamToBall(players: PlayerState[], team: number, ball: BallState, includeGk: boolean, includeHuman: boolean): PlayerState | null {
    let best: PlayerState | null = null, bd = Infinity;
    for (const q of players) {
      if (q.team !== team) continue;
      if (!includeGk && q.role === 'gk') continue;
      if (!includeHuman && q.id === HUMAN.id) continue;  // exclude the HUMAN, not the shirt number
      const d = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  private nearestOppDist(players: PlayerState[], team: number, x: number, z: number): number {
    let bd = Infinity;
    for (const q of players) {
      if (q.team === team) continue;
      const d = Math.hypot(q.pos.x - x, q.pos.z - z);
      if (d < bd) bd = d;
    }
    return bd;
  }

  // ==========================================================================
  // SPEC §5 candidate scoring. Each method is one candidate function; the
  // constants all live at the top of the file.
  // ==========================================================================

  /** Pressure on a carrier: 0 = free, 1 = about to be hit.
   *      distP = 1 inside slide range (PRESS_DANGER), else linear from
   *              PRESS_RADIUS down to PRESS_DANGER
   *      timeP = clamp01((PRESS_TIME - dOpp/(closing+2)) / PRESS_TIME)
   *      pressure = clamp01(PRESSURE_DIST_W*distP + PRESSURE_TIME_W*timeP)
   *  A static opponent 2.4 m away reads 0.65, a free carrier reads 0. */
  private pressureOn(p: PlayerState, players: PlayerState[]): number {
    let dOpp = Infinity;
    let closing = 0;
    for (const q of players) {
      if (q.team === p.team) continue;
      const dx = p.pos.x - q.pos.x, dz = p.pos.z - q.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < dOpp) {
        dOpp = d;
        closing = d > 1e-3 ? (dx * q.vel.x + dz * q.vel.z) / d : 0; // + = opponent closing on me
      }
    }
    if (dOpp === Infinity) return 0;
    const distP = dOpp <= PRESS_DANGER ? 1 : clamp01((PRESS_RADIUS - dOpp) / (PRESS_RADIUS - PRESS_DANGER));
    const tThreat = dOpp / Math.max(closing + 2, 1);
    const timeP = clamp01((PRESS_TIME - tThreat) / PRESS_TIME);
    return clamp01(PRESSURE_DIST_W * distP + PRESSURE_TIME_W * timeP);
  }

  /** Score jitter from the bot's own seeded stream: the decision layer stays
   *  fallible, and two equal options are not always ranked the same way. */
  private scoreNoise(id: number, skill: SkillProfile): number {
    return (this.rngOf(id).next() * 2 - 1) * DECISION_NOISE_SCALE * skill.decisionNoise;
  }

  /** Power a windup of `dur` seconds produces (gameplay charges at
   *  1/CONFIG.kick.chargeTime per second). Kept in sync with the shot model so
   *  the bot plans with the same speed/elevation it will actually get. */
  private shotPowerFor(dist: number): number {
    const dur = SHOT_CHARGE_BASE + SHOT_CHARGE_RANGE * clamp01(dist / SHOT_CHARGE_DIST);
    return Math.min(1, dur / CONFIG.kick.chargeTime);
  }

  /** SPEC §5.2. Try both goal-mouth corners; keep the better expected goal.
   *  A corner only exists if the FORECAST crossing is inside the frame with
   *  margin (SHOT_MARGIN_Z / SHOT_MARGIN_Y) and its lane is clear:
   *      openGoal = clamp01(1 - dist/range)
   *      laneNorm = clamp01(lane/SHOT_LANE_FULL)
   *      gkAway   = clamp01((|aimZ-gkZ| - SHOT_GK_NEAR)/(SHOT_GK_FAR-SHOT_GK_NEAR))
   *      xg       = openGoal*(SHOT_XG_BASE + SHOT_XG_LANE*laneNorm)
   *               + SHOT_GK_AWAY_W*gkAway
   *  Returns null when neither corner is on with a clear lane. */
  private evaluateShot(p: PlayerState, players: PlayerState[], ball: BallState, s: number, skill: SkillProfile): ShotOption | null {
    const goalX = s * HALF_L;
    const dist = Math.hypot(goalX - ball.pos.x, ball.pos.z);
    const range = CONFIG.ai.shootRange * (0.8 + 0.3 * skill.aggression);
    if (dist > range) return null;
    if ((goalX - ball.pos.x) * s <= 0) return null;     // already behind the goal line
    if (Math.abs(ball.pos.z) > SHOT_Z_MAX) return null; // daft angle from the touchline
    const power = this.shotPowerFor(dist);
    const KC = CONFIG.kick;
    const speed = KC.shootMin + (KC.shootMax - KC.shootMin) * power;
    const elev = KC.shootElevMin + (KC.shootElevMax - KC.shootElevMin) * power;
    let gkZ = 0;
    for (const q of players) { if (q.team !== p.team && q.role === 'gk') { gkZ = q.pos.z; break; } }
    const corner = CONFIG.pitch.goalWidth / 2 - SHOT_MARGIN_Z - SHOT_AIM_INSET; // aim 4.5 m off centre
    let best: ShotOption | null = null;
    for (const side of [-1, 1]) {
      const aimZ = side * corner;
      const ax = goalX - ball.pos.x, az = aimZ - ball.pos.z;
      const al = Math.hypot(ax, az) || 1;
      const hit = predictShot(ball, ax / al, az / al, speed, elev);
      if (!hit || hit.side !== s || !hit.onTarget) continue;
      if (hit.marginZ < SHOT_MARGIN_Z || hit.marginY < SHOT_MARGIN_Y) continue;
      const lane = laneClearance(ball.pos.x, ball.pos.z, goalX, hit.z, players, p.team);
      if (lane < SHOT_LANE_MIN) continue;
      const openGoal = clamp01(1 - dist / range);
      const laneNorm = clamp01(lane / SHOT_LANE_FULL);
      const gkAway = clamp01((Math.abs(aimZ - gkZ) - SHOT_GK_NEAR) / (SHOT_GK_FAR - SHOT_GK_NEAR));
      const xg = openGoal * (SHOT_XG_BASE + SHOT_XG_LANE * laneNorm) + SHOT_GK_AWAY_W * gkAway;
      if (!best || xg > best.xg) best = { aimX: goalX, aimZ, xg, lane, power };
    }
    return best;
  }

  /** SPEC §5.1 score for ONE receiver (higher = better pass):
   *      dist     = BALL -> receiver (gameplay launches from the ball, and its
   *                 pace/lead formula is fed the same distance)
   *      flightT  = dist / realPassSpeed(dist)      [passLaunch: real pace]
   *      lead     = receiver + vel * flightT*0.75*flightK
   *      lane     = min body-to-segment distance of any opponent to
   *                 ball -> lead, with each opponent MOVED to where he will be
   *                 when the ball passes him (laneClearanceMoving)
   *      openT    = max(PASS_OPEN_LEAD_T, flightT*0.75): the receiver is judged
   *                 where he will actually be when the ball gets there, with
   *                 0.35 s as a floor (a receiver can stop short)
   *      openness = nearest opponent to that spot
   *      progress = receiver x-progress toward the opponent goal
   *      score    = PASS_LANE_W * min(lane, PASS_LANE_CAP)
   *               + PASS_OPEN_W * min(openness, PASS_OPEN_CAP)
   *               + PASS_FWD_W  * clamp(progress/PASS_FWD_SCALE, -1, 1)
   *               - PASS_DIST_W * dist
   *               - PASS_TIME_W * flightT
   *               - PASS_LAND_W * max(0, PASS_LAND_CAP - openness)
   *               + PASS_REQUEST_BONUS / GIVE_GO_RETURN_BONUS
   *               - PASS_GK_PENALTY[gk] + noise
   *  Returns null when the pass is geometrically pointless (blocked lane, too
   *  short, too long) or when an UNPRESSURED bot would have to go more than
   *  PASS_BACK_MAX metres backwards and nobody asked for it.
   *  `ownBox` flags a backwards ball into our own penalty area; bestPass keeps
   *  those out of the normal ranking (see there).
   *  `flightK` is this bot's one visualised lead error for the whole decision
   *  — it shifts the spot it believes it must hit. */
  private scorePass(
    p: PlayerState, q: PlayerState, players: PlayerState[], ball: BallState,
    s: number, requested: boolean, skill: SkillProfile, flightK: number, pressure: number,
  ): PassOption | null {
    const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
    if (dist < PASS_MIN_DIST || dist > CONFIG.kick.passMaxDist) return null;
    if (q.role === 'gk' && pressure < PASS_GK_PRESSURE) return null; // no casual back-passes
    const progress = (q.pos.x - ball.pos.x) * s;
    // Backward-safe rule: a free bot keeps the ball rather than hitting a
    // square/backward ball nobody asked for; a squeezed bot may go backwards.
    if (!requested && pressure < PASS_RELEASE_PRESSURE && progress < -PASS_BACK_MAX) return null;
    // "Never back into your own box": measured on the RECEIVER, because that is
    // where the ball ends up and where a turnover is a shot on our goal.
    const ownGoalDist = HALF_L + q.pos.x * s;
    const ownBox = ownGoalDist < PASS_OWN_BOX_DEPTH && Math.abs(q.pos.z) < PASS_OWN_BOX_HALF_W && progress < 0;
    const launch = passLaunch(dist);
    const flightT = launch.flightT;
    const lead = leadSpot(q.pos.x, q.pos.z, q.vel.x, q.vel.z, flightT * PASS_FLIGHT_LEAD * flightK);
    const lane = laneClearanceMoving(ball.pos.x, ball.pos.z, lead.x, lead.z, players, p.team, flightT);
    if (lane < PASS_LANE_MIN) return null;
    const openSpot = leadSpot(q.pos.x, q.pos.z, q.vel.x, q.vel.z, Math.max(PASS_OPEN_LEAD_T, launch.leadT));
    const openness = this.nearestOppDist(players, p.team, openSpot.x, openSpot.z);
    const returning = (this.giveGo.get(q.id)?.t ?? 0) > 0;
    const score =
      PASS_LANE_W * Math.min(lane, PASS_LANE_CAP)
      + PASS_OPEN_W * Math.min(openness, PASS_OPEN_CAP)
      + PASS_FWD_W * clamp(progress / PASS_FWD_SCALE, -1, 1)
      - PASS_DIST_W * dist
      - PASS_TIME_W * flightT
      - PASS_LAND_W * Math.max(0, PASS_LAND_CAP - Math.min(openness, PASS_LAND_CAP))
      + (requested ? PASS_REQUEST_BONUS : 0)
      + (returning ? GIVE_GO_RETURN_BONUS : 0)
      - (q.role === 'gk' ? PASS_GK_PENALTY : 0)
      + this.scoreNoise(p.id, skill);
    return { receiver: q, score, x: lead.x, z: lead.z, dist, lane, ownBox, flightT };
  }

  /** Best pass option over every teammate (including the human and, under
   *  pressure only, the keeper).
   *  Backwards balls into our own box are collected separately and only
   *  returned when NO other receiver was even geometrically legal — the
   *  "nothing else scores at all" escape hatch. A normal option always wins,
   *  even a bad one, because a turnover in our own box is a shot. */
  private bestPass(
    p: PlayerState, players: PlayerState[], ball: BallState, s: number,
    requestTimeOf: (id: number) => number, skill: SkillProfile, pressure: number,
  ): PassOption | null {
    const flightK = 1 + (this.rngOf(p.id).next() * 2 - 1) * PASS_LEAD_ERR_MAX * skill.passLeadErr;
    let best: PassOption | null = null;
    let lastResort: PassOption | null = null;
    for (const q of players) {
      if (q.team !== p.team || q.id === p.id) continue;
      const opt = this.scorePass(p, q, players, ball, s, requestTimeOf(q.id) > 0, skill, flightK, pressure);
      if (!opt) continue;
      if (opt.ownBox) {
        if (!lastResort || opt.score > lastResort.score) lastResort = opt;
      } else if (!best || opt.score > best.score) {
        best = opt;
      }
    }
    return best ?? lastResort;
  }

  /** Did any teammate ask for the ball? (One shared flag per decision.) */
  private anyRequest(players: PlayerState[], p: PlayerState, requestTimeOf: (id: number) => number): boolean {
    for (const q of players) {
      if (q.team === p.team && q.id !== p.id && requestTimeOf(q.id) > 0) return true;
    }
    return false;
  }

  /** One-two (give-and-go) run: where the passer goes once the ball has left.
   *  GIVE_GO_RUN_M metres FORWARD of the spot he released from (so the return
   *  ball is progressive) and GIVE_GO_WIDE_M to the side AWAY from his marker
   *  (so the return lane is clear and the marker has to turn). Clamped inside
   *  the pitch; never behind the release point, because running backwards after
   *  passing offers nothing the shape does not already give. */
  private giveGoSpot(p: PlayerState, players: PlayerState[], s: number): { x: number; z: number } {
    let oppZ = 0, od = Infinity;
    for (const q of players) {
      if (q.team === p.team) continue;
      const d = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
      if (d < od) { od = d; oppZ = q.pos.z; }
    }
    const away = p.pos.z >= oppZ ? 1 : -1;
    return {
      x: clamp(p.pos.x + s * GIVE_GO_RUN_M, -HALF_L + 4, HALF_L - 4),
      z: clamp(p.pos.z + away * GIVE_GO_WIDE_M, -HALF_W + 5, HALF_W - 5),
    };
  }

  /** SPEC §5.2 fallback: the highest expected-goal carry spot is central and
   *  close, so aim XG_STANDOFF in front of the goal line, pull z back toward
   *  the centre, and swerve around the nearest opponent if he is in the way. */  private xgCarryTarget(p: PlayerState, players: PlayerState[], ball: BallState, s: number, opp: PlayerState | null, od: number): Vec2 {
    const atkX = s * HALF_L;
    const goalDistNow = (atkX - ball.pos.x) * s;
    let x = goalDistNow > XG_STANDOFF ? atkX - s * XG_STANDOFF : ball.pos.x;
    let z = clamp(ball.pos.z * XG_Z_PULL, -XG_CENTRAL_Z, XG_CENTRAL_Z);
    if (opp && od < DRIBBLE_DODGE_R && (opp.pos.x - p.pos.x) * s > -1) {
      z = clamp(z + (ball.pos.z >= opp.pos.z ? 1 : -1) * DRIBBLE_DODGE_Z, -HALF_W + 4, HALF_W - 4);
    }
    return { x: clamp(x, -HALF_L + 2, HALF_L - 2), z };
  }

  /** SPEC §5.5: hop only when the ball will be ABOVE HEAD HEIGHT and INSIDE
   *  jumpReach when we can touch it, and never while sprinting into a 50/50
   *  (a slide wins those). Intent.jump is an edge; jumpT > 0.55 = grounded. */
  private tryJump(p: PlayerState, players: PlayerState[], ball: BallState, it: Intent) {
    if (p.jumpT <= 0.55) return;                       // already airborne/landing
    if (p.slideTimer > 0 || p.stunTimer > 0) return;
    if (ball.ownerId === p.id || ball.inHands) return;
    // Cheap reject: a ball on the floor that is not rising can never be headed.
    if (ball.pos.y < HEAD_HEIGHT && ball.vel.y <= 0) return;
    const ip = interceptPoint(ball, p.pos, JUMP_CONTACT_SPEED);
    if (ip.t > JUMP_MAX_WAIT) return;                  // too early to commit
    if (ip.y < JUMP_MIN_CONTACT_Y || ip.y > CONFIG.player.jumpReach) return;
    if (p.sprintBlend > JUMP_SPRINT_BLEND) {
      for (const q of players) {
        if (q.team === p.team) continue;
        if (Math.hypot(q.pos.x - ip.x, q.pos.z - ip.z) < JUMP_CONTEST_R) return; // 50/50
      }
    }
    it.jump = true;
  }

  private interceptTarget(p: PlayerState, ball: BallState, skill: SkillProfile): Vec2 {
    const ip = interceptPoint(ball, p.pos, INTERCEPT_SPEED * skill.paceMul);
    return { x: clamp(ip.x, -HALF_L + 1, HALF_L - 1), z: clamp(ip.z, -HALF_W + 1, HALF_W - 1) };
  }

  private predictedDest(q: PlayerState, ball: BallState): Vec2 {
    const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
    const lead = (dist / CONFIG.kick.passSpeed) * 0.75;
    return {
      x: clamp(q.pos.x + q.vel.x * lead, -HALF_L + 1, HALF_L - 1),
      z: clamp(q.pos.z + q.vel.z * lead, -HALF_W + 1, HALF_W - 1),
    };
  }

  private fallbackSupport(p: PlayerState, players: PlayerState[], ball: BallState, s: number): Vec2 {
    let oppFarZ = 0, bd = -1;
    for (const q of players) {
      if (q.team !== p.team) { const d = Math.abs(q.pos.z - ball.pos.z); if (d > bd) { bd = d; oppFarZ = q.pos.z; } }
    }
    const tx = clamp(ball.pos.x + s * 15, -HALF_L + 6, HALF_L - 6);
    let tz = clamp(-oppFarZ * 0.55 + ball.pos.z * 0.25, -HALF_W + 4, HALF_W - 4);
    let nearOpp: PlayerState | null = null, nearD = Infinity;
    for (const q of players) {
      if (q.team !== p.team) { const d = Math.hypot(q.pos.x - tx, q.pos.z - tz); if (d < nearD) { nearD = d; nearOpp = q; } }
    }
    if (nearOpp && nearD < 4.5) tz = clamp(tz + (tz >= nearOpp.pos.z ? 5 : -5), -HALF_W + 4, HALF_W - 4);
    return { x: tx, z: tz };
  }

  private fallbackDefend(p: PlayerState, ball: BallState, s: number): Vec2 {
    const defX = -s * HALF_L; void p;
    return {
      x: clamp((ball.pos.x + defX) / 2 + s * 4, -HALF_L + 4, HALF_L - 4),
      z: clamp(ball.pos.z * 0.55, -HALF_W + 5, HALF_W - 5),
    };
  }

  private anchorOrFallback(plan: TeamPlan | null, p: PlayerState, players: PlayerState[], ball: BallState, s: number, myTeamHas: boolean, oppHas: boolean): Vec2 {
    const a = this.anchorOf(plan, p.id);
    if (a) return a;
    void myTeamHas;
    return oppHas ? this.fallbackDefend(p, ball, s) : this.fallbackSupport(p, players, ball, s);
  }

  private anchorTargetFor(plan: TeamPlan | null, p: PlayerState, players: PlayerState[], ball: BallState, s: number, myTeamHas: boolean, oppHas: boolean): Vec2 {
    if (p.role === 'gk' && ball.ownerId !== p.id) return this.computeGKTarget(p, players, ball, plan, s, -s * HALF_L);
    return this.anchorOrFallback(plan, p, players, ball, s, myTeamHas, oppHas);
  }

  private computeGKTarget(p: PlayerState, players: PlayerState[], ball: BallState, plan: TeamPlan | null, s: number, defX: number): Vec2 {
    const defSign = (defX > 0 ? 1 : -1) as 1 | -1;
    let tz = clamp(ball.pos.z * 0.78, -3.4, 3.4);
    if (ball.ownerId < 0) {
      const hit = goalPlanePrediction(ball, defSign);
      if (hit && hit.onTarget && hit.t < 1.2) tz = clamp(hit.z, -3.6, 3.6);
    }
    const shotPower = Math.sign(defX) * ball.vel.x > 14;
    const distGoal = Math.abs(ball.pos.x - defX);
    let stepOut = clamp01((30 - distGoal) / 30) * 2.6 + 0.6;
    if (shotPower) stepOut *= 0.55;
    const anchor = this.anchorOf(plan, p.id);
    const anchorOffset = anchor ? (anchor.x - defX) * s : stepOut;
    // A keeper holds the LINE. The team plan hands out forward anchors meant for
    // outfielders; letting one pull the keeper 8 m up the pitch left the goal
    // open on every shot (and turned dives into unreachable jumps), so the
    // step-out is capped no matter what the anchor says.
    const holdOut = clamp(Math.max(stepOut, anchorOffset), 0, KEEPER_MAX_OUT);
    const tx = clamp(defX + s * holdOut, -HALF_L, HALF_L);
    let mateCloser = false;
    const myDist = Math.hypot(p.pos.x - ball.pos.x, p.pos.z - ball.pos.z);
    for (const q of players) {
      if (q.team === p.team && q.id !== p.id && Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z) < myDist - 1) mateCloser = true;
    }
    // Only leave the line for a SLOW loose ball inside the six-yard area. A
    // fast shot is a save, not a rush — charging it left the goal empty
    // (probe gk-chip-dive-save: keeper at x=64 for a shot crossing at y=0.9).
    const ballSpeed = Math.hypot(ball.vel.x, ball.vel.z);
    const rush = ball.ownerId < 0 && ballSpeed < 8
      && Math.abs(ball.pos.x - defX) < 7 && Math.abs(ball.pos.z) < 7 && !mateCloser;
    if (rush) return { x: ball.pos.x, z: ball.pos.z };
    return { x: tx, z: tz };
  }

  private pickMostForwardMate(p: PlayerState, players: PlayerState[], ball: BallState, s: number, includeGk: boolean): PlayerState | null {
    let best: PlayerState | null = null, bestFwd = -Infinity, bestDist = Infinity;
    for (const q of players) {
      if (q.team !== p.team || q.id === p.id) continue;
      if (!includeGk && q.role === 'gk') continue;
      const fwd = q.pos.x * s;
      const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
      if (fwd > bestFwd || (fwd === bestFwd && dist < bestDist)) { bestFwd = fwd; bestDist = dist; best = q; }
    }
    return best;
  }

  private pickMostForwardOpenMate(p: PlayerState, players: PlayerState[], ball: BallState, s: number): PlayerState | null {
    let best: PlayerState | null = null, bestFwd = -Infinity, bestDist = Infinity;
    for (const q of players) {
      if (q.team !== p.team || q.id === p.id || q.role === 'gk') continue;
      const fwd = q.pos.x * s;
      if (fwd <= -5) continue;
      const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
      if (dist >= 36) continue;
      if (this.nearestOppDist(players, q.team, q.pos.x, q.pos.z) <= 2) continue;
      if (fwd > bestFwd || (fwd === bestFwd && dist < bestDist)) { bestFwd = fwd; bestDist = dist; best = q; }
    }
    return best;
  }

  private widestMate(p: PlayerState, players: PlayerState[], ball: BallState, s: number, includeGk: boolean): PlayerState | null {
    let bestAhead: PlayerState | null = null, bestAheadWidth = -1, bestAheadAhead = -Infinity;
    let bestAny: PlayerState | null = null, bestAnyWidth = -1, bestAnyAhead = -Infinity;
    for (const q of players) {
      if (q.team !== p.team || q.id === p.id) continue;
      if (!includeGk && q.role === 'gk') continue;
      const ahead = q.pos.x * s - ball.pos.x * s;
      const width = Math.abs(q.pos.z);
      if (width > bestAnyWidth || (width === bestAnyWidth && ahead > bestAnyAhead)) { bestAnyWidth = width; bestAnyAhead = ahead; bestAny = q; }
      if (ahead > 0 && (width > bestAheadWidth || (width === bestAheadWidth && ahead > bestAheadAhead))) {
        bestAheadWidth = width; bestAheadAhead = ahead; bestAhead = q;
      }
    }
    return bestAhead ?? bestAny;
  }

  private pickWidestAheadMate(p: PlayerState, players: PlayerState[], ball: BallState, s: number): PlayerState | null {
    return this.widestMate(p, players, ball, s, false) ?? this.widestMate(p, players, ball, s, true);
  }

  private evaluateTick(p: PlayerState, players: PlayerState[], ball: BallState, plan: TeamPlan | null, skill: SkillProfile, s: number) {
    this.stateOf(p.id);
    if (p.slideTimer > 0) {
      this.setKind(p.id, 'tackle');
      this.setTarget(p.id, ball.pos.x, ball.pos.z);
      return;
    }
    if (p.stunTimer > 0) return;
    const ballOwner = ball.ownerId >= 0 ? players[ball.ownerId] : null;
    const myTeamHas = !!ballOwner && ballOwner.team === p.team;
    const oppHas = !!ballOwner && ballOwner.team !== p.team;
    if (ball.ownerId === p.id) {
      this.setKind(p.id, 'dribble');
      this.setTarget(p.id, clamp(ball.pos.x + s * 10, -HALF_L + 2, HALF_L - 2), ball.pos.z);
      return;
    }
    const aux = this.downAux.get(p.id);
    if (aux && aux.recoverT > 0) {
      this.setKind(p.id, 'recover');
      const t = this.anchorTargetFor(plan, p, players, ball, s, myTeamHas, oppHas);
      this.setTarget(p.id, t.x, t.z);
      return;
    }
    if (p.role === 'gk') {
      this.setKind(p.id, 'positioning');
      const t = this.computeGKTarget(p, players, ball, plan, s, -s * HALF_L);
      this.setTarget(p.id, t.x, t.z);
      return;
    }
    if (!ballOwner) {
      const designated = plan && plan.chaserByTeam ? plan.chaserByTeam[p.team] : undefined;
      const hasDesignation = designated !== undefined && designated >= 0;
      const isDesignated = designated === p.id;
      const teamNearest = this.nearestTeamToBall(players, p.team, ball, true, true);
      if (isDesignated || (!hasDesignation && teamNearest === p)) {
        this.setKind(p.id, 'chase');
        const t = this.interceptTarget(p, ball, skill);
        this.setTarget(p.id, t.x, t.z);
      } else {
        this.setKind(p.id, 'positioning');
        const t = this.anchorOrFallback(plan, p, players, ball, s, false, false);
        this.setTarget(p.id, t.x, t.z);
      }
      return;
    }
    if (myTeamHas) {
      this.setKind(p.id, 'support');
      const t = this.anchorOrFallback(plan, p, players, ball, s, true, false);
      this.setTarget(p.id, t.x, t.z);
      return;
    }
    // TeamAI semantics: chaserByTeam = lease-holder PRIMARY presser; presserByTeam = second man.
    // SPEC §5.4: primary presses the CARRIER's spot, second man cuts the most
    // dangerous pass lane — never both to the same point (TeamAI guarantees the
    // spots are >= MIN_PRESS_SEP_M apart).
    const designatedChaser = plan && plan.chaserByTeam ? plan.chaserByTeam[p.team] : undefined;
    const hasChaser = designatedChaser !== undefined && designatedChaser >= 0;
    const isChaser = designatedChaser === p.id;
    const teamNearest = this.nearestTeamToBall(players, p.team, ball, false, true);
    if (isChaser || (!hasChaser && teamNearest === p)) {
      this.setKind(p.id, 'intercept');
      const press = plan ? plan.pressPoints.get(p.id) : undefined;
      if (press) this.setTarget(p.id, press.x, press.z);
      else { const t = this.interceptTarget(p, ball, skill); this.setTarget(p.id, t.x, t.z); }
    } else {
      this.setKind(p.id, 'defend');
      const cut = plan ? plan.cutPoints.get(p.id) : undefined;
      if (cut) this.setTarget(p.id, cut.x, cut.z);
      else { const t = this.anchorOrFallback(plan, p, players, ball, s, false, true); this.setTarget(p.id, t.x, t.z); }
    }
    void oppHas;
  }

  compute(p: PlayerState, players: PlayerState[], ball: BallState, canPlay: boolean, dt: number, requestTimeOf: (id: number) => number): Intent {
    const it = emptyIntent();
    // The old guard also returned an empty intent for role 'player', because
    // that used to BE the human. The main loop now skips HUMAN.id by id, so a
    // 'player'-role bot (the human is in goal) must be driven like any other.
    if (!canPlay) return it;
    const skill = getSkillFor(p.id);
    const s = ATTACK_SIGN[p.team];
    const atkX = s * HALF_L, defX = -s * HALF_L;
    const A = CONFIG.ai;
    this.updateTeamPlan(p, players, ball, dt);
    const plan = this.lastPlan;
    this.requestCd.set(p.id, Math.max(0, (this.requestCd.get(p.id) ?? 0) - dt));

    const hasBall = ball.ownerId === p.id;
    const ballOwner = ball.ownerId >= 0 ? players[ball.ownerId] : null;
    const myTeamHas = !!ballOwner && ballOwner.team === p.team;
    const oppHas = !!ballOwner && ballOwner.team !== p.team;
    const amNearest = this.nearestTeamToBall(players, p.team, ball, false, false) === p;

    // Pass-latch clock runs every step and dies as soon as the ball is not
    // ours, so a stale latch can never fire the instant we win it back.
    const passLatch = this.passLatch.get(p.id);
    if (passLatch) {
      passLatch.t -= dt;
      if (passLatch.t <= 0 || !hasBall) this.passLatch.delete(p.id);
    }

    // One-two clock: the run is only live while OUR team still has the ball —
    // a forward run while the opponents have it is a hole in the shape, not a
    // give-and-go — and it ends the moment the runner wins the ball back.
    const giveGo = this.giveGo.get(p.id);
    if (giveGo) {
      giveGo.t -= dt;
      if (giveGo.t <= 0 || !myTeamHas || hasBall) this.giveGo.delete(p.id);
    }

    const st = this.stateOf(p.id);
    st.tState += dt;
    let aux = this.downAux.get(p.id);
    if (!aux) { aux = { wasDown: false, recoverT: 0 }; this.downAux.set(p.id, aux); }
    const down = p.slideTimer > 0 || p.stunTimer > 0;
    if (down) {
      aux.wasDown = true;
      if (p.slideTimer > 0) this.setKind(p.id, 'tackle');
    } else if (aux.wasDown) {
      aux.wasDown = false;
      aux.recoverT = RECOVER_TIME;
      if (!hasBall) {
        this.setKind(p.id, 'recover');
        const t = this.anchorTargetFor(plan, p, players, ball, s, myTeamHas, oppHas);
        this.setTarget(p.id, t.x, t.z);
      }
    }
    if (aux.recoverT > 0) aux.recoverT = Math.max(0, aux.recoverT - dt);
    if (p.slideTimer <= 0 && st.kind === 'recover' && aux.recoverT <= 0) this.setKind(p.id, 'positioning');

    let releasedThisStep = false;
    if (this.pendingRelease.has(p.id)) {
      this.pendingRelease.delete(p.id);
      it.kickReleased = true; releasedThisStep = true; this.chargeT.delete(p.id);
    } else if ((this.chargeT.get(p.id) ?? 0) > 0) {
      const nt = (this.chargeT.get(p.id) ?? 0) - dt;
      this.chargeT.set(p.id, nt);
      it.kickHeld = true;
      if (nt <= 0) this.pendingRelease.add(p.id);
    }

    let pt = (this.planT.get(p.id) ?? p.id * 0.03) - dt;
    this.planT.set(p.id, pt);
    let tick = false;
    if (pt <= 0) {
      tick = true;
      this.planT.set(p.id, skill.reaction);
      this.evaluateTick(p, players, ball, plan, skill, s);
    }

    if (p.role === 'gk') {
      this.shotAim.delete(p.id);
      p.wantShoot = false; p.wantTackle = false;
      if (hasBall) {
        if (ball.inHands) { it.moveX = 0; it.moveZ = 0; it.sprint = false; return it; } // throw handled by GoalkeeperAI/gameplay
        const nd = this.nearestOppDist(players, p.team, p.pos.x, p.pos.z);
        if (nd < 2.5) {
          const mate = this.pickMostForwardMate(p, players, ball, s, false) ?? this.pickMostForwardMate(p, players, ball, s, true);
          if (mate) { const d = this.predictedDest(mate, ball); p.destX = d.x; p.destZ = d.z; }
          else { p.destX = atkX * 0.4; p.destZ = ball.pos.z > 0 ? -14 : 14; }
          it.lob = true;
        } else if (tick) {
          const openMate = this.pickMostForwardOpenMate(p, players, ball, s);
          if (openMate) {
            const d = this.predictedDest(openMate, ball); p.destX = d.x; p.destZ = d.z;
            it.pass = true;
          } else {
            const mate = this.pickMostForwardMate(p, players, ball, s, false) ?? this.pickMostForwardMate(p, players, ball, s, true);
            if (mate) { const d = this.predictedDest(mate, ball); p.destX = d.x; p.destZ = d.z; }
            else { p.destX = atkX * 0.4; p.destZ = ball.pos.z > 0 ? -14 : 14; }
            it.lob = true;
          }
        } else {
          p.destX = atkX * 0.4; p.destZ = ball.pos.z > 0 ? -14 : 14;
        }
        p.wantPass = it.pass; p.wantLob = it.lob;
        it.moveX = 0; it.moveZ = 0; it.sprint = false;
        return it;
      }
      p.wantPass = false; p.wantLob = false;
      let target = this.targets.get(p.id);
      let rushNow = false;
      // Same rule as computeGKTarget: a keeper only leaves the line for a slow
      // loose ball inside the six-yard area. A fast shot is a save, not a rush.
      const gkBallSpeed = Math.hypot(ball.vel.x, ball.vel.z);
      if (ball.ownerId < 0 && gkBallSpeed < 8
          && Math.abs(ball.pos.x - defX) < 7 && Math.abs(ball.pos.z) < 7) {
        const myDist = Math.hypot(p.pos.x - ball.pos.x, p.pos.z - ball.pos.z);
        let mateCloser = false;
        for (const q of players) {
          if (q.team === p.team && q.id !== p.id && Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z) < myDist - 1) mateCloser = true;
        }
        if (!mateCloser) { rushNow = true; target = this.setTarget(p.id, ball.pos.x, ball.pos.z); }
      }
      if (!rushNow && !tick) {
        const towardSpeed = Math.sign(defX) * ball.vel.x;
        if (!target || (ball.ownerId < 0 && towardSpeed > 6)) {
          const gt = this.computeGKTarget(p, players, ball, plan, s, defX);
          target = this.setTarget(p.id, gt.x, gt.z);
        }
      }
      if (!target) target = this.setTarget(p.id, defX + s * 1.6, clamp(ball.pos.z * 0.78, -3.4, 3.4));
      p.destX = target.x; p.destZ = target.z;
      this.moveToward(it, p, target.x, target.z, 0.6, true);
      return it;
    }

    if (hasBall) {
      const goalDist = Math.hypot(atkX - ball.pos.x, ball.pos.z);
      let opp: PlayerState | null = null, od = Infinity;
      for (const q of players) {
        if (q.team === p.team) continue;
        const d = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);
        if (d < od) { od = d; opp = q; }
      }
      const pressure = this.pressureOn(p, players);
      // SPEC §5.2: carry toward the highest expected-goal spot (central, close)
      // unless a shot is being wound up, in which case keep the shot aim.
      const carry = this.xgCarryTarget(p, players, ball, s, opp, od);
      let destX = carry.x, destZ = carry.z;
      const chargingAtEntry = this.chargeT.has(p.id);
      const shotDest = this.shotAim.get(p.id);
      if (shotDest && (chargingAtEntry || releasedThisStep)) { destX = shotDest.x; destZ = shotDest.z; }
      if (releasedThisStep) this.shotAim.delete(p.id);
      it.dribble = od < 4.2 || (od < 6 && p.shieldT <= 0 && p.shieldCd <= 0 && p.stamina >= 25); // press dribble under pressure -> instant shield

      // A decided pass stays latched for PASS_LATCH_T so a kick cooldown or a
      // one-step ball glitch cannot swallow the edge (the clock is above).
      const latch = this.passLatch.get(p.id);
      let latching = false;
      if (latch) {
        latching = true;
        it.pass = true;
        destX = latch.x; destZ = latch.z;
      }
      p.destX = destX; p.destZ = destZ;
      this.moveToward(it, p, destX, destZ, 2.2, od > 7);

      if (tick && !chargingAtEntry && !releasedThisStep && !latching && p.slideTimer <= 0 && p.stunTimer <= 0) {
        // --- shoot candidate --------------------------------------------------
        const shot = this.evaluateShot(p, players, ball, s, skill);
        const shootNoise = (this.rngOf(p.id).next() * 2 - 1) * SHOT_XG_NOISE * skill.decisionNoise;
        if (shot && shot.xg + shootNoise > SHOT_XG_MIN) {
          p.destX = shot.aimX; p.destZ = shot.aimZ;
          this.shotAim.set(p.id, { x: shot.aimX, z: shot.aimZ });
          const dur = SHOT_CHARGE_BASE + SHOT_CHARGE_RANGE * clamp01(goalDist / SHOT_CHARGE_DIST);
          const started = this.tryStartCharge(p, it, skill, dur);
          if (!started) this.shotAim.delete(p.id);
        } else {
          // --- pass candidate ------------------------------------------------
          // Threshold drops with the pressure on the carrier: free = only a
          // genuinely good lane, squeezed = take the first decent one. The
          // curve is convex (PASS_THRESHOLD_CURVE) so the bar collapses as soon
          // as a defender is genuinely on the carrier instead of after.
          const requested = this.anyRequest(players, p, requestTimeOf);
          const threshold = PASS_THRESHOLD_PRESSED
            + (PASS_THRESHOLD_OPEN - PASS_THRESHOLD_PRESSED) * Math.pow(1 - clamp01(pressure), PASS_THRESHOLD_CURVE)
            - (requested ? PASS_REQUEST_RELIEF : 0);
          const pass = this.bestPass(p, players, ball, s, requestTimeOf, skill, pressure);
          if (pass && pass.score > threshold) {
            p.destX = pass.x; p.destZ = pass.z;
            this.passLatch.set(p.id, { t: PASS_LATCH_T, x: pass.x, z: pass.z });
            // one-two: the passer breaks forward into the gap instead of
            // standing still, so the return ball is a live option.
            const run = this.giveGoSpot(p, players, s);
            this.giveGo.set(p.id, { t: GIVE_GO_WINDOW, x: run.x, z: run.z });
            it.pass = true;
            // a pass cancels any windup: no phantom shot after the ball is gone
            this.chargeT.delete(p.id); this.pendingRelease.delete(p.id); it.kickHeld = false;
          } else if (pressure > CLEAR_PRESSURE && ball.pos.x * s < -HALF_L / 3) {
            // --- clearance candidate ----------------------------------------
            // Our own third and squeezed with no pass on: hoof it up the wing
            // rather than gift a tackle in front of goal.
            const wide = this.pickWidestAheadMate(p, players, ball, s);
            if (wide) { const d = this.predictedDest(wide, ball); p.destX = d.x; p.destZ = d.z; }
            else { p.destX = atkX; p.destZ = ball.pos.z > 0 ? -14 : 14; }
            it.lob = true;
          } else if (goalDist > 42 && Math.abs(ball.pos.z) > 13) {
            // Existing deep/wide escape hatch: lob it upfield from the flank.
            const wide = this.pickWidestAheadMate(p, players, ball, s);
            if (wide) { const d = this.predictedDest(wide, ball); p.destX = d.x; p.destZ = d.z; }
            else { p.destX = atkX; p.destZ = ball.pos.z > 0 ? -14 : 14; }
            it.lob = true;
          }
        }
      }
      p.wantShoot = this.chargeT.has(p.id);
      p.wantPass = it.pass; p.wantLob = it.lob; p.wantTackle = false;
      return it;
    }

    this.shotAim.delete(p.id);
    let target = this.targets.get(p.id);
    if (!target) {
      const initT = this.anchorOrFallback(plan, p, players, ball, s, myTeamHas, oppHas);
      target = this.setTarget(p.id, initT.x, initT.z);
    }
    let tx = target.x, tz = target.z;
    if (st.kind === 'tackle') { tx = ball.pos.x; tz = ball.pos.z; }
    // One-two run overrides the FSM target (not the FSM itself): the shape is
    // untouched and resumes the moment the run expires, but while it is live
    // the passer is a moving forward option instead of a spectator — and he
    // SPRINTS to get there, which is the whole point of the give-and-go.
    const run = this.giveGo.get(p.id);
    const running = !!run && myTeamHas && !hasBall && st.kind !== 'tackle';
    if (run && running) { tx = run.x; tz = run.z; }
    p.destX = tx; p.destZ = tz;
    const targetDist = Math.hypot(tx - p.pos.x, tz - p.pos.z);
    let arrive = 2.2, sprintDesired = targetDist > 9, sprintExempt = false;
    switch (st.kind) {
      case 'chase':
        arrive = 1.2; sprintDesired = true;
        sprintExempt = !ballOwner && Math.hypot(ball.pos.x - p.pos.x, ball.pos.z - p.pos.z) < 6;
        break;
      case 'intercept':
        arrive = 1.0; sprintDesired = true;
        break;
      case 'support':
        arrive = 2.4; sprintDesired = targetDist > 10;
        break;
      case 'defend':
        arrive = 2.5; sprintDesired = targetDist > 9;
        break;
      case 'recover':
        arrive = 2.0; sprintDesired = false;
        break;
      case 'tackle':
        arrive = 1.0; sprintDesired = false;
        break;
      default:
        arrive = 2.2; sprintDesired = targetDist > 9;
        break;
    }
    if (running) { arrive = 1.4; sprintDesired = true; }
    this.moveToward(it, p, tx, tz, arrive, sprintDesired, sprintExempt);
    p.wantShoot = false; p.wantPass = false; p.wantLob = false; p.wantTackle = false;

    // SPEC §5.5: use the hop when a high ball is actually headable/volleyable.
    // Evaluated on the decision tick only — a full intercept forecast every
    // 1/120 s for every bot would be pure waste, and 1/12 s is finer than the
    // 0.45 s commit window needs.
    if (tick) this.tryJump(p, players, ball, it);

    if (myTeamHas && ballOwner && ballOwner.id !== p.id && p.slideTimer <= 0 && p.stunTimer <= 0) {
      // Ask for it only when we are genuinely open AND the carrier is actually
      // pressed: gameplay turns a request into a forced pass, so a speculative
      // request would be exactly the blind ball §5.1 forbids.
      const openAhead = (p.pos.x * s) > (ballOwner.pos.x * s) + 4;
      const open = this.nearestOppDist(players, p.team, p.pos.x, p.pos.z) > REQUEST_OPEN_MIN;
      const carrierPressed = this.pressureOn(ballOwner, players) > REQUEST_CARRIER_PRESSURE;
      if (openAhead && open && carrierPressed && (this.requestCd.get(p.id) ?? 0) <= 0) {
        it.requestBall = true;
        this.requestCd.set(p.id, 7);
      }
    }

    if (oppHas && ballOwner && aux.recoverT <= 0 && p.slideTimer <= 0 && p.slideCooldown <= 0 && p.stunTimer <= 0) {
      const designatedPresser = plan && plan.presserByTeam ? plan.presserByTeam[p.team] : undefined;
      const designatedChaser = plan && plan.chaserByTeam ? plan.chaserByTeam[p.team] : undefined;
      const allowed = designatedPresser === p.id || designatedChaser === p.id || amNearest;
      const range = A.tackleRange * skill.tackleRangeMul * (0.8 + 0.4 * skill.aggression);
      const dBall = Math.hypot(ball.pos.x - p.pos.x, ball.pos.z - p.pos.z);
      if (allowed && dBall < range) {
        const want = headingTo(ballOwner.pos.x - p.pos.x, ballOwner.pos.z - p.pos.z);
        const facing = Math.abs(angDiff(p.heading, want)) < 1.1;
        if (facing) { it.tackle = true; p.wantTackle = true; this.setKind(p.id, 'tackle'); }
      }
    }
    return it;
  }
}
