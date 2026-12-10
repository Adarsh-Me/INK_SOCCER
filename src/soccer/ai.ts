import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp, clamp01, angDiff } from '../core/mathx';
import { Rng } from '../core/rng';
import type { BallState, BotStateKind, Intent, PlayerState } from '../core/types';
import { emptyIntent } from '../core/types';
import { getSkill } from '../ai/SkillProfile';
import type { SkillProfile } from '../ai/SkillProfile';
import { goalPlanePrediction, interceptPoint } from '../ai/BallPrediction';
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
const SHOT_CORNER_Z = 3.1;

/** BotBrain: every non-human player writes the same Intent as the human.
 *  One shared TeamAI plan (cached, refreshed at most every 0.1 s of
 *  accumulated step time) supplies anchors + chaser/presser designations.
 *  Per-bot FSM transitions and cached movement targets are re-evaluated
 *  only on that bot plan tick (skill.reaction, staggered by id*0.03 s);
 *  movement steers to the cached target each step, except carrier dribble
 *  waypoints and GK shot/rush reactions which refresh per step.
 *  FSM: positioning (default anchor) / chase (loose, TeamAI chaser or
 *  nearest) / intercept (opp carrier, TeamAI presser or nearest fallback)
 *  / dribble (carrier) / support (mate has ball) / defend (opp has ball,
 *  not presser) / tackle (while slideTimer>0) / recover (0.35 s after
 *  slide/stun ends). Deterministic: per-bot seeded Rng only. */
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
  private requestCd = new Map<number, number>();
  private rngs = new Map<number, Rng>();

  constructor() {
    for (let id = 0; id < 6; id++) this.rngs.set(id, new Rng(9000 + id * 7919));
  }

  reset() {
    this.fsm.clear(); this.planT.clear(); this.targets.clear(); this.downAux.clear();
    this.chargeT.clear(); this.shotAim.clear(); this.pendingRelease.clear(); this.requestCd.clear();
    this.rngs.clear();
    for (let id = 0; id < 6; id++) this.rngs.set(id, new Rng(9000 + id * 7919));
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
    const skill = getSkill(p.id);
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
      if (!includeHuman && q.role === 'player') continue;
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
    const tx = clamp(defX + s * Math.max(stepOut, anchorOffset), -HALF_L, HALF_L);
    let mateCloser = false;
    const myDist = Math.hypot(p.pos.x - ball.pos.x, p.pos.z - ball.pos.z);
    for (const q of players) {
      if (q.team === p.team && q.id !== p.id && Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z) < myDist - 1) mateCloser = true;
    }
    const rush = ball.ownerId < 0 && Math.abs(ball.pos.x - defX) < 12 && Math.abs(ball.pos.z) < 11 && !mateCloser;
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

  private receiverScore(p: PlayerState, q: PlayerState, players: PlayerState[], ball: BallState, s: number, requestTimeOf: (id: number) => number, dist: number): number {
    void p;
    const openness = Math.min(this.nearestOppDist(players, q.team, q.pos.x, q.pos.z), 8) * 1.2;
    const aheadBonus = (q.pos.x * s - ball.pos.x * s) > 0 ? 2 : 0;
    const requesterBonus = requestTimeOf(q.id) > 0 ? 6 : 0;
    const gkPenalty = q.role === 'gk' ? 1.5 : 0;
    return openness + aheadBonus - dist * 0.03 + requesterBonus - gkPenalty;
  }

  private pickCarrierReceiver(p: PlayerState, players: PlayerState[], ball: BallState, s: number, requestTimeOf: (id: number) => number): PlayerState | null {
    let hasRequester = false;
    for (const q of players) {
      if (q.team === p.team && q.id !== p.id && requestTimeOf(q.id) > 0) hasRequester = true;
    }
    let best: PlayerState | null = null, bestScore = -Infinity;
    const consider = (q: PlayerState) => {
      const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);
      const score = this.receiverScore(p, q, players, ball, s, requestTimeOf, dist);
      if (score > bestScore) { bestScore = score; best = q; }
    };
    if (hasRequester) {
      for (const q of players) {
        if (q.team === p.team && q.id !== p.id && requestTimeOf(q.id) > 0) consider(q);
      }
    } else {
      for (const q of players) {
        if (q.team === p.team && q.id !== p.id && q.role !== 'gk') consider(q);
      }
      if (!best) {
        for (const q of players) {
          if (q.team === p.team && q.id !== p.id && q.role === 'gk') consider(q);
        }
      }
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
    // TeamAI semantics: chaserByTeam = lease-holder PRIMARY presser; presserByTeam = second man (cover).
    const designatedChaser = plan && plan.chaserByTeam ? plan.chaserByTeam[p.team] : undefined;
    const hasChaser = designatedChaser !== undefined && designatedChaser >= 0;
    const isChaser = designatedChaser === p.id;
    const teamNearest = this.nearestTeamToBall(players, p.team, ball, false, true);
    if (isChaser || (!hasChaser && teamNearest === p)) {
      this.setKind(p.id, 'intercept');
      const t = this.interceptTarget(p, ball, skill);
      this.setTarget(p.id, t.x, t.z);
    } else {
      this.setKind(p.id, 'defend');
      const t = this.anchorOrFallback(plan, p, players, ball, s, false, true);
      this.setTarget(p.id, t.x, t.z);
    }
    void oppHas;
  }

  compute(p: PlayerState, players: PlayerState[], ball: BallState, canPlay: boolean, dt: number, requestTimeOf: (id: number) => number): Intent {
    const it = emptyIntent();
    if (p.role === 'player' || !canPlay) return it;
    const skill = getSkill(p.id);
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
      if (ball.ownerId < 0 && Math.abs(ball.pos.x - defX) < 12 && Math.abs(ball.pos.z) < 11) {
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
      const laneZ = opp ? clamp(ball.pos.z + (ball.pos.z >= opp.pos.z ? 9 : -9), -HALF_W + 4, HALF_W - 4) * 0.55 : ball.pos.z * 0.4;
      let destX = atkX, destZ = clamp(laneZ, -16, 16);
      const chargingAtEntry = this.chargeT.has(p.id);
      const shotDest = this.shotAim.get(p.id);
      if (shotDest && (chargingAtEntry || releasedThisStep)) { destX = shotDest.x; destZ = shotDest.z; }
      p.destX = destX; p.destZ = destZ;
      if (releasedThisStep) this.shotAim.delete(p.id);
      it.dribble = od < 4.2 || ((p.dribbleHoldT ?? 0) > 1.2 && od < 6 && p.shieldT <= 0 && p.shieldCd <= 0); // bait: hold dribble to bait a tackle -> shield
      this.moveToward(it, p, destX, destZ, 2.2, od > 7);

      if (tick && !chargingAtEntry && !releasedThisStep && p.slideTimer <= 0 && p.stunTimer <= 0) {
        const inFront = (atkX - ball.pos.x) * s > 0;
        const shootRangeNow = A.shootRange * (0.8 + 0.3 * skill.aggression);
        if (goalDist < shootRangeNow && inFront && Math.abs(ball.pos.z) < 15) {
          let oppGk: PlayerState | null = null;
          for (const q of players) { if (q.team !== p.team && q.role === 'gk') { oppGk = q; break; } }
          const cornerZ = oppGk ? (oppGk.pos.z > 0 ? -SHOT_CORNER_Z : SHOT_CORNER_Z) : (ball.pos.z > 0 ? -SHOT_CORNER_Z : SHOT_CORNER_Z);
          p.destX = atkX; p.destZ = cornerZ;
          this.shotAim.set(p.id, { x: atkX, z: cornerZ });
          const started = this.tryStartCharge(p, it, skill, 0.22 + 0.25 * clamp01(goalDist / 21));
          if (!started) this.shotAim.delete(p.id);
        } else {
          let requesterExists = false;
          for (const q of players) {
            if (q.team === p.team && q.id !== p.id && requestTimeOf(q.id) > 0) requesterExists = true;
          }
          const closingSpeed = opp ? Math.max(0, ((p.pos.x-opp.pos.x)*opp.vel.x + (p.pos.z-opp.pos.z)*opp.vel.z) / Math.max(od, 0.001)) : 0;
          const tThreat = opp ? od / Math.max(closingSpeed + 2, 1) : Infinity;
          if (od < A.passThreatDist || tThreat < 0.55 || requesterExists) {
            const receiver = this.pickCarrierReceiver(p, players, ball, s, requestTimeOf);
            if (receiver) {
              const d = this.predictedDest(receiver, ball);
              p.destX = d.x; p.destZ = d.z;
              it.pass = true;
            }
          } else if (goalDist > 42 && Math.abs(ball.pos.z) > 13) {
            const wide = this.pickWidestAheadMate(p, players, ball, s);
            if (wide) {
              const d = this.predictedDest(wide, ball);
              p.destX = d.x; p.destZ = d.z;
            } else {
              p.destX = atkX; p.destZ = ball.pos.z > 0 ? -14 : 14;
            }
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
    this.moveToward(it, p, tx, tz, arrive, sprintDesired, sprintExempt);
    p.wantShoot = false; p.wantPass = false; p.wantLob = false; p.wantTackle = false;

    if (myTeamHas && ballOwner && ballOwner.id !== p.id && p.slideTimer <= 0 && p.stunTimer <= 0) {
      const openAhead = (p.pos.x * s) > (ballOwner.pos.x * s) + 4;
      if (openAhead && (this.requestCd.get(p.id) ?? 0) <= 0) {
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