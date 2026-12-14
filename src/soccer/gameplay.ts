import * as THREE from 'three';
import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp, clamp01 } from '../core/mathx';
import { HUMAN } from '../core/session';
import type { BallState, Intent, PlayerState, TeamId } from '../core/types';
import { GoalkeeperAI, chooseThrowTarget } from '../ai/GoalkeeperAI';
import { collidePlayers, fwdOf, headingTo, stepBall, stepPlayerMotor } from './physics';

export type GameEvent =
  | { type:'shoot'; playerId:number; power:number }
  | { type:'pass'; playerId:number }
  | { type:'flick'; playerId:number }
  | { type:'lob'; playerId:number }
  | { type:'tackleStart'; playerId:number }
  | { type:'tackleWin'; playerId:number; victimId:number }
  | { type:'tackleBlocked'; playerId:number }
  | { type:'steal'; playerId:number; fromId:number }
  | { type:'save'; playerId:number }
  | { type:'bounce'; vol:number; x:number; y:number; z:number }
  | { type:'post'; x:number; y:number; z:number }
  | { type:'wall'; vol:number }
  | { type:'goal'; team:TeamId; scorerId:number }
  | { type:'request'; playerId:number };

const KC = CONFIG.kick;
// A hop is pose + state, not a physics arc: the rig only draws jumpT < jumpAir,
// yet a keeper who leaps at a high ball is still gathering it as his hands come
// down. The catch (and the landing hold) therefore outlives jumpAir by this
// grace. It is an implementation tolerance, not a designer number, so it lives
// here instead of config.ts.
const GK_CATCH_GRACE = 0.12;
// A charged shot takes longer than the 0.55 s airtime, so a volley stays available
// for a beat after touchdown: the swing was still taken out of the air.
const AIR_GRACE = 0.14;
// ---- targeted human passing (see findPassTarget) --------------------------
const PASS_AIM_COS = 0.55;   // ~57 deg half-angle: "the teammate you are looking at"
const PASS_AIM_W = 3.2;      // weight of aim alignment in the candidate score
const PASS_DIST_W = 0.05;    // per metre: prefer closer options when aim ties
const PASS_LANE_W = 1.6;     // per opponent standing in the passing lane
const PASS_LANE_R = 1.15;    // metres from the lane line that counts as blocked
// ---- pass weight: a pass must actually REACH the man you picked ------------
const PASS_DIST_SPAN = 30;   // metres over which the pace scales up
const PASS_LOFT_BASE = 1.0;  // m/s of lift on a short pass
const PASS_LOFT_PER_M = 0.035; // extra lift per metre of range (long balls carry)
const _v = new THREE.Vector3();
const gkAI = new GoalkeeperAI();

export class Gameplay {
  private captureCd = new Map<number, number>();
  private slideHitCd = new Map<string, number>();
  private requestT = new Map<number, number>();
  private pendingShots = new Map<number, { t:number; ax:number; az:number; power:number; air:boolean }>();
  private pendingThrows = new Map<number, { t:number; dur:number; targetId:number }>();
  private gkHold = new Map<number, number>();
  /** Active keeper lunge: unit lateral direction + how far it must travel. */
  private dives = new Map<number, { x: number; z: number; reach: number }>();

  reset(){ this.dives.clear(); this.captureCd.clear(); this.slideHitCd.clear(); this.requestT.clear(); this.pendingShots.clear(); this.pendingThrows.clear(); this.gkHold.clear(); gkAI.reset(); }
  requestTime(id:number){ return this.requestT.get(id) ?? 0; }

  private distXZ(a:{x:number,z:number}, b:{x:number,z:number}){ return Math.hypot(a.x-b.x, a.z-b.z); }
  private canKickBall(p:PlayerState, ball:BallState){
    // A hop raises the strike point without moving the body: the same 1.35 m
    // reach may then meet a ball up to jumpReach (2.4 m) off the deck — that is
    // the header/volley this mechanic exists for. Grounded players keep the
    // 1.15 m limit so the running game is unchanged.
    const reachY = p.jumpT < CONFIG.player.jumpAir ? CONFIG.player.jumpReach : 1.15;
    return (ball.ownerId===p.id || (this.distXZ(p.pos,ball.pos) < 1.35 && ball.pos.y < reachY)) && p.stunTimer<=0 && p.slideTimer<=0;
  }
  /** Is the ball carrier an opponent who is still invincible AND close enough
   *  that a fresh slide would be a tackle ON him? SPEC 1: no slide may even
   *  START on a shielded carrier. A slide already in flight is handled by the
   *  hit pass below, which stuns the challenger (the "challenge" case).
   *  CONFIG.ai.tackleRange is the same "close enough to challenge" reach the
   *  bot brain uses, so human and bot tackles obey one rule. */
  private shieldedCarrierInReach(p:PlayerState, players:PlayerState[], ball:BallState){
    if(ball.ownerId<0) return false;
    const carrier = players[ball.ownerId];
    if(!carrier || carrier.team===p.team || carrier.shieldT<=0) return false;
    const d = Math.min(this.distXZ(p.pos,carrier.pos), this.distXZ(p.pos,ball.pos));
    return d < CONFIG.ai.tackleRange;
  }
  private releaseBall(ball:BallState, id:number){ ball.ownerId=-1; ball.inHands=false; ball.lastTouchId=id; for(const f of [id]) void f; }

  // ---- keeper enclosure (the 6-yard box) ----------------------------------
  /** The goal-area box of the keeper's OWN side, world metres. Same numbers the
   *  pitch is painted with: 5.5 m deep from the goal line, 14 m wide. */
  private gkBox(p:PlayerState){
    const C = CONFIG.player;
    const sgn = p.team===0 ? -1 : 1;          // own goal sits on x = sgn*HALF_L
    const line = sgn*HALF_L, inner = line - sgn*C.gkBoxDepth;
    return { minX: Math.min(line, inner), maxX: Math.max(line, inner),
             minZ: -C.gkBoxHalfWidth, maxZ: C.gkBoxHalfWidth };
  }
  /** Keep a keeper that is NOT holding the ball inside its box, both axes.
   *
   *  Two regimes, so the rule is strict without ever teleporting a body:
   *   - it was inside last step -> hard wall: whatever moved it out (motor,
   *     shove, body collision) is undone, so it can never leave on its own;
   *   - it was already outside (it just let go of the ball it carried out to
   *     the edge, or a harness teleported it) -> walk home at gkReturnSpeed.
   *  Holding the ball in both hands is the only licence to be outside, and that
   *  exemption is applied by the caller (see the call after collidePlayers). */
  private clampKeeperToBox(p:PlayerState, dt:number){
    const C = CONFIG.player;
    const b = this.gkBox(p);
    const inX = (x:number)=> x >= b.minX-1e-3 && x <= b.maxX+1e-3;
    const inZ = (z:number)=> z >= b.minZ-1e-3 && z <= b.maxZ+1e-3;
    if (inX(p.pos.x) && inZ(p.pos.z)) return;
    if (inX(p.prevPos.x) && inZ(p.prevPos.z)) {
      if (p.pos.x < b.minX){ p.pos.x = b.minX; if (p.vel.x<0) p.vel.x = 0; }
      else if (p.pos.x > b.maxX){ p.pos.x = b.maxX; if (p.vel.x>0) p.vel.x = 0; }
      if (p.pos.z < b.minZ){ p.pos.z = b.minZ; if (p.vel.z<0) p.vel.z = 0; }
      else if (p.pos.z > b.maxZ){ p.pos.z = b.maxZ; if (p.vel.z>0) p.vel.z = 0; }
      return;
    }
    const tx = clamp(p.pos.x, b.minX, b.maxX), tz = clamp(p.pos.z, b.minZ, b.maxZ);
    const dx = tx-p.pos.x, dz = tz-p.pos.z, d = Math.hypot(dx,dz);
    const step = C.gkReturnSpeed*dt;
    if (d <= step){ p.pos.x = tx; p.pos.z = tz; }
    else { p.pos.x += dx/d*step; p.pos.z += dz/d*step; }
  }

  /** Targeted pass for the human carrier (SPEC: "nearest, or the one you are looking at").
   *
   *  Pure "nearest" is wrong whenever a teammate is standing behind you, and pure
   *  "aim cone" is wrong when you tap pass while facing nothing. So: score every
   *  teammate that is inside the look cone, and if the cone holds anyone, pass to
   *  the best of them; otherwise fall back to the nearest teammate.
   *
   *      cos      = dot(unit(passer->mate), aim)        1 = dead ahead
   *      lane     = opponents within LANE_R of the p->mate segment
   *      score    = AIM_W * cos - DIST_W * d - LANE_W * lane - (gk ? 0.8 : 0)
   *
   *  AIM_COS 0.55 is a ~57 deg half-angle: wide enough that a normal camera turn
   *  covers both wingers, tight enough that the player behind you never wins. */
  findPassTarget(p:PlayerState, players:PlayerState[], aimX:number, aimZ:number, specificId=-1): PlayerState | null {
    const al = Math.hypot(aimX,aimZ);
    if (p.id === HUMAN.id && specificId < 0 && al > 0.001) {
      const ax = aimX/al, az = aimZ/al;
      let coneBest: PlayerState|null = null, coneScore = -1e9;
      let nearest: PlayerState|null = null, nearestD = Infinity;
      for (const q of players) {
        if (q.team !== p.team || q.id === p.id) continue;
        const dx = q.pos.x-p.pos.x, dz = q.pos.z-p.pos.z;
        const d = Math.hypot(dx,dz) || 1e-3;
        if (d > KC.passMaxDist + 6) continue;
        if (d < nearestD) { nearestD = d; nearest = q; }
        const cos = (dx*ax + dz*az)/d;
        if (cos < PASS_AIM_COS) continue;
        const lane = this.passLaneBlocked(p, q, players);
        const score = PASS_AIM_W*cos - PASS_DIST_W*d - PASS_LANE_W*lane - (q.role==='gk' ? 0.8 : 0);
        if (score > coneScore) { coneScore = score; coneBest = q; }
      }
      if (coneBest) return coneBest;
      if (nearest) return nearest;
    }
    let best: PlayerState|null=null, bestScore=-1e9;
    const al2 = Math.hypot(aimX,aimZ) || 1; const ax=aimX/al2, az=aimZ/al2;
    for(const m of players){
      if(m.id===p.id || m.team!==p.team) continue;
      if(specificId>=0 && m.id!==specificId) continue;
      const dx=m.pos.x-p.pos.x, dz=m.pos.z-p.pos.z; const d=Math.hypot(dx,dz);
      if(d > KC.passMaxDist+6) continue;
      const dot = d>0.01 ? (dx*ax+dz*az)/d : 0;
      let score = dot*2.4 - d*0.018 - (m.role==='gk'?0.7:0);
      const destD = Math.hypot(m.pos.x-p.destX, m.pos.z-p.destZ);
      if(destD < 6) score += (6-destD)*0.55;
      if(score>bestScore){ bestScore=score; best=m; }
    }
    return best;
  }

  /** How many opponents sit near the straight line from p to q (0 = clean lane). */
  private passLaneBlocked(p:PlayerState, q:PlayerState, players:PlayerState[]): number {
    const dx = q.pos.x-p.pos.x, dz = q.pos.z-p.pos.z;
    const len2 = dx*dx+dz*dz;
    if (len2 < 1e-4) return 0;
    let n = 0;
    for (const o of players) {
      if (o.team === p.team) continue;
      const t = ((o.pos.x-p.pos.x)*dx + (o.pos.z-p.pos.z)*dz)/len2;
      if (t < 0.06 || t > 0.94) continue;            // only the flight, not the ends
      const px = p.pos.x + dx*t, pz = p.pos.z + dz*t;
      if (Math.hypot(o.pos.x-px, o.pos.z-pz) < PASS_LANE_R) n++;
    }
    return n;
  }

  /** What a right-click would hit right now — used to draw the pass highlight. */
  previewPassTarget(players:PlayerState[], aimX:number, aimZ:number): PlayerState | null {
    return this.findPassTarget(players[HUMAN.id], players, aimX, aimZ);
  }

  step(dt:number, players:PlayerState[], ball:BallState, intents:Intent[], aims:{x:number,z:number}[], canPlay:boolean): GameEvent[] {
    const ev: GameEvent[] = [];
    const C = CONFIG.player;
    for(const [k,v] of this.requestT){ const n=v-dt; if(n<=0) this.requestT.delete(k); else this.requestT.set(k,n); }
    for(const [k,v] of this.captureCd){ const n=v-dt; if(n<=0) this.captureCd.delete(k); else this.captureCd.set(k,n); }
    for(const [k,v] of this.slideHitCd){ const n=v-dt; if(n<=0) this.slideHitCd.delete(k); else this.slideHitCd.set(k,n); }

    // pending GK throws (charged by distance, released at contact)
    for(const [pid, th] of this.pendingThrows){
      if(!canPlay) continue;
      th.t-=dt;
      const pp=players[pid];
      if(pp) pp.charge = clamp01(1 - th.t/th.dur);
      if(th.t>0) continue;
      this.pendingThrows.delete(pid);
      if(!pp || ball.ownerId!==pid || !ball.inHands) continue;
      const mate=players[th.targetId];
      if(mate){
        const dist=Math.hypot(mate.pos.x-ball.pos.x, mate.pos.z-ball.pos.z);
        const flightT=clamp(dist/19,0.5,1.7);
        const tx=mate.pos.x+mate.vel.x*flightT*0.8, tz=mate.pos.z+mate.vel.z*flightT*0.8;
        ball.vel.set((tx-ball.pos.x)/flightT, (CONFIG.ball.radius-ball.pos.y)/flightT + 0.5*CONFIG.ball.gravity*flightT, (tz-ball.pos.z)/flightT);
      }
      ball.ownerId=-1; ball.inHands=false; ball.lastTouchId=pid;
      this.captureCd.set(pid,0.4); this.gkHold.delete(pid); pp.charge=0; pp.kickAnim=0; pp.passKick=true;
      ev.push({type:'pass', playerId:pid});
    }

    // pending shot execution at swing contact (~0.105s after release trigger)
    for(const [pid, sh] of this.pendingShots){
      if(!canPlay) continue; // frozen outside play (menu/countdown/goal): no phantom shots
      sh.t -= dt;
      if(sh.t > 0) continue;
      this.pendingShots.delete(pid);
      const pp = players[pid];
      if(!pp || !this.canKickBall(pp, ball)) continue;
      let spd = KC.shootMin + (KC.shootMax-KC.shootMin)*sh.power;
      let elv = KC.shootElevMin + (KC.shootElevMax-KC.shootElevMin)*sh.power;
      if (sh.air) {
        // AIR SHOT: meeting the ball in mid-air transfers more of the swing.
        // Faster and flatter, so it skims past the keeper instead of floating.
        spd *= C.airShotMul;
        elv *= C.airShotElev;
      }
      const ce2 = Math.cos(elv);
      ball.vel.set(sh.ax*spd*ce2, spd*Math.sin(elv), sh.az*spd*ce2);
      ball.pos.x += sh.ax*0.3; ball.pos.z += sh.az*0.3;
      this.releaseBall(ball, pid); this.captureCd.set(pid, 0.3);
      ev.push({type:'shoot', playerId:pid, power:sh.power});
    }

    // ---- jumps (every player: human, bots, keeper) ------------------------
    // jumpT is a pose clock (0 = take-off; it keeps counting past jumpAir
    // exactly like diveT, so landing never needs a snap). Ticking it here keeps
    // the hop state one step ahead of the action pass below, which is the pass
    // that refuses slides and raises the kick reach.
    for(const p of players){
      if(p.jumpCd>0) p.jumpCd -= dt;
      p.jumpT += dt;
      // SPACE is the keeper's jump (requested), V stays the jump for everyone.
      // `dribble` is the Space intent, so a keeper pressing Space hops instead of
      // dodging - and the keeper never dodges at all (it holds the ball in hands).
      const spaceJump = p.role==='gk' && intents[p.id].dribble;
      const jumpPressed = canPlay && (intents[p.id].jump || spaceJump) && p.jumpCd<=0 && p.stunTimer<=0 && p.slideTimer<=0;
      if(jumpPressed){
        p.jumpT = 0;
        // hop + landing lockout as one gate: jumpAir alone would let a held (or
        // per-step re-asserted) intent fire again the frame the hop ends.
        p.jumpCd = C.jumpAir + C.jumpCd;
      }
    }

    // dribble shield (all players incl bots): SPACE press -> 1.2 s invincible (no sprint),
    // costs one stamina segment; clean expiry (no tackle landed) -> 1.2 s sprint boost
    for(const p of players){
      // GK throw animation clock: runs from the windup start through the follow-through
      if(p.throwT >= 0){ p.throwT += dt; if(p.throwT > 1.9) p.throwT = -1; }
      if(p.shieldCd>0) p.shieldCd-=dt;
      if(p.boostT>0) p.boostT-=dt;
      if(p.shieldT>0){
        p.shieldT-=dt;
        if(p.shieldT<=0){
          p.shieldT=0; p.shieldCd=CONFIG.player.dribbleShieldHold-CONFIG.player.dribbleShieldTime;
          if(!p.shieldChallenged) p.boostT=CONFIG.player.dribbleBoostTime; // survived clean -> sprint boost
        }
      }
      const pressed = canPlay && intents[p.id].dribble && !p.dribbleWasHeld;
      p.dribbleWasHeld = intents[p.id].dribble;
      // Press gates, in spec order: you must own the ball; the shield must not
      // be running (1.2 s), frozen (shieldCd, 2.0 s after it ends) or still
      // granting its clean-expiry boost; you must be able to move; and the dodge
      // costs exactly one of the four stamina bars (25), so a carrier under 25
      // gets no shield and is charged nothing. A press during any lockout is
      // consumed here (dribbleWasHeld already advanced), never buffered.
      if(pressed && ball.ownerId===p.id && p.shieldT<=0 && p.shieldCd<=0 && p.boostT<=0 && p.stunTimer<=0 && p.slideTimer<=0 && p.stamina>=CONFIG.player.staminaCost){
        p.stamina -= CONFIG.player.staminaCost;
        p.sprintLockUntil = Math.min(100, p.stamina + CONFIG.player.staminaCost);
        p.sinceSprint = 0;
        p.shieldT = CONFIG.player.dribbleShieldTime;
        p.shieldChallenged = false;
        p.dribbleHoldT = 0;
      }
    }

        // ---- actions (before motors so tackles/kicks use current heading)
    for(const p of players){
      const it = intents[p.id]; const aim = aims[p.id] ?? fwdOf(p.heading);
      const aimLen = Math.hypot(aim.x,aim.z);
      const ax = aimLen>0.05? aim.x/aimLen : Math.sin(p.heading);
      const az = aimLen>0.05? aim.z/aimLen : Math.cos(p.heading);
      p.hasBall = ball.ownerId===p.id;

      // tackle start — refused in the air (the hop owns the body) and refused
      // when the slide would begin on a shielded carrier (SPEC 1: the dodge is
      // the answer to a slide, so the slide never starts; it costs no stamina
      // and fires no event, because nothing was challenged yet)
      const airborne = p.jumpT < C.jumpAir;
      // A shielded carrier no longer blocks the slide from STARTING: the slide
      // goes through him (see the slide-hit pass below), which is what the dodge
      // looks like on screen - the challenger slides past, nothing happens.
      if(canPlay && it.tackle && !airborne && p.slideCooldown<=0 && p.stunTimer<=0 && p.slideTimer<=0){
        const mvMag = Math.hypot(it.moveX,it.moveZ);
        const dx = mvMag>0.12 ? it.moveX/mvMag : Math.sin(p.heading);
        const dz = mvMag>0.12 ? it.moveZ/mvMag : Math.cos(p.heading);
        p.slideDirX=dx; p.slideDirZ=dz; p.slideTimer=C.slideTime; p.slideCooldown=C.slideCooldown;
        p.stamina = Math.max(0, p.stamina - CONFIG.player.staminaCost); p.sprintLockUntil = Math.min(100, p.stamina + CONFIG.player.staminaCost); p.sinceSprint = 0; // tackle costs one stamina segment, sprint locked until it refills
        p.vel.x += dx*4; p.vel.z += dz*4; p.charge=0; // motor ramps into slide speed smoothly
        if(ball.ownerId===p.id){ this.releaseBall(ball,p.id); ball.vel.set(dx*5, 1.2, dz*5); }
        this.captureCd.set(p.id, 0.3);
        ev.push({type:'tackleStart', playerId:p.id});
      }

      // ---- keeper PUNCH (human keeper, LMB while NO ball in hands) ---------
      // A keeper never kicks: for him the strike button is a fist at whatever
      // attacker is standing in front of him. Holding the ball in both hands
      // disables it — that ball may only leave by throw (RMB, below).
      const gkHands = p.role==='gk' && ball.ownerId===p.id && ball.inHands;
  // A punch needs an attacker in front of the fist; with nobody there the same
  // click is the DIVE (see the dive block below). The victim is looked for
  // FIRST, so an empty swing never burns the punch cooldown and blocks the dive.
  let punched = false;
  if(canPlay && p.role==='gk' && p.id===HUMAN.id && it.kickReleased && !gkHands
  && p.kickCooldown<=0 && p.stunTimer<=0 && p.slideTimer<=0){
        const f = fwdOf(p.heading);
        let victim: PlayerState|null = null, victimD = 1e9;
        for(const o of players){
          if(o.team===p.team || o.stunTimer>0 || o.shieldT>0) continue; // the dodge is invincible (SPEC 1)
          const dx = o.pos.x-p.pos.x, dz = o.pos.z-p.pos.z, d = Math.hypot(dx,dz);
          if(d > C.gkPunchRange || d < 1e-3) continue;
          if((dx*f.x + dz*f.z)/d < C.gkPunchArcCos) continue;         // only what is in front of the fist
          if(d < victimD){ victimD = d; victim = o; }
        }
        // Nobody there means this click is NOT a punch: fall through so the dive
        // block below can use it (a `continue` here would skip the dive too).
        if(victim){
          // The punch beat rides the shared kickCooldown clock on purpose: it is
          // the one "seconds until this hand is usable again" field the HUD
          // already reads (punchReady), so no new PlayerState slot is needed.
          p.kickCooldown = C.gkPunchCd;
          p.charge = 0; p.kickAnim = 0; p.passKick = false; // the swing pose is the fist
          victim.stunTimer = Math.max(victim.stunTimer, C.stunTime);
          victim.charge = 0;
          punched = true;                     // the click was spent on the fist
          // Same event the outfield tackle raises: a punch IS a won challenge,
          // and it keeps main.ts (not ours) untouched.
          ev.push({type:'tackleWin', playerId:p.id, victimId:victim.id});
        }
        // The ball is sent OPPOSITE the attacker's run; a standing attacker (or
        // a punch at thin air) just clears it out of the keeper's own goal mouth.
        if(this.distXZ(p.pos, ball.pos) < C.gkPunchBallReach && ball.pos.y < 2.2){
          const vx = victim ? victim.vel.x : 0, vz = victim ? victim.vel.z : 0;
          const run = Math.hypot(vx,vz);
          const px = victim && run > 0.6 ? -vx/run : (p.team===0? 1 : -1); // else: away from the goal
          const pz = victim && run > 0.6 ? -vz/run : 0;
          ball.vel.set(px*C.gkPunchSpeed, C.gkPunchLift, pz*C.gkPunchSpeed);
          this.releaseBall(ball, p.id);
          this.captureCd.set(p.id, 0.3);                    // no instant re-grab of his own punch
        }
      }

      // ---- keeper DIVE (A/D facing + a mouse click; jump NOT required) ------
      // A dive is a lunge along the ground as well as out of a hop: a keeper
      // standing on his line presses D then the right button and goes. It drives
      // the SAME diveT / diveDir clock the AI save uses, so the dive pose and
      // the dive catch window further down run unchanged. diveT >= jumpAir is
      // the one-dive-at-a-time gate (a dive zeroes diveT).
      let dived = false;
      // A / D choose which way the keeper is facing; a MOUSE CLICK then throws
      // him that way (D + right button = dive right, A + left button = dive
      // left). The chosen side is remembered, so "tap D, then click" works.
      const strafe = intents[p.id].strafe ?? 0;
      if(p.role==='gk' && p.id===HUMAN.id && Math.abs(strafe) > 0.35){
        p.faceSide = strafe < 0 ? -1 : 1;
      }
      const mouseDive = intents[p.id].pass || intents[p.id].kickReleased;
      if(canPlay && p.role==='gk' && p.id===HUMAN.id && p.diveT >= C.jumpAir
          && p.stunTimer<=0 && mouseDive && p.faceSide !== 0 && !punched
          && p.kickCooldown <= C.gkPunchCd - 0.15   // a click just spent on the fist cannot also dive
          && !gkHands){                        // holding the ball is a THROW, not a dive
        const dir = p.faceSide;
        // Dive along the GOAL's axis, not the current body heading: the body is
        // already turned toward the chosen side, and reading the heading would
        // send the lunge off at an angle.
        const base = p.team===0 ? Math.PI/2 : -Math.PI/2;
        const rx = -Math.cos(base), rz = Math.sin(base); // local right of the goal-facing pose
        p.diveDir = dir; p.diveT = 0;
        // A dive is a LUNGE, not a push: it must cover the goal mouth from the
        // centre (half the 12 m goal plus the keeper's reach), so the travel is
        // scripted below instead of left to an impulse the motor drags away.
        const box = this.gkBox(p);
        const room = dir > 0 ? box.maxZ - p.pos.z : p.pos.z - box.minZ;
        const reach = Math.min(C.gkDiveReach, Math.max(0.8, room));
        this.dives.set(p.id, { x: rx*dir, z: rz*dir, reach });
        p.vel.x += rx*dir*C.gkDiveImpulse;
        p.vel.z += rz*dir*C.gkDiveImpulse;
        p.charge = 0;
        dived = true;
      }

      // charge
      if(canPlay && it.kickHeld && p.role!=='gk' && this.canKickBall(p,ball) && p.kickCooldown<=0){
        p.charge = Math.min(1, p.charge + dt/KC.chargeTime);
      } else if(!it.kickHeld){ p.charge = Math.max(0, p.charge - dt*3); }

      // shoot on release -> windup: impulse lands at swing contact (~0.105s), pose swing starts now.
      // A keeper never shoots: its LMB is the punch above, and a ball in both
      // hands may only leave by throw (the pendingThrows path).
      if(canPlay && it.kickReleased && p.role!=='gk' && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const power = Math.max(p.charge, 0.22);
        // a strike taken in the air is a volley: faster and flatter (see impulse)
        this.pendingShots.set(p.id, { t: 0.105, ax, az, power, air: p.jumpT < C.jumpAir + AIR_GRACE });
        p.kickCooldown = C.kickCooldown; p.kickAnim = 0; p.passKick = false; p.charge = 0;
      }
      // pass — but in mid-air the pass button is the VOLLEY: you asked for
      // "jump and click to shoot", and a pass in the air is rarely what you mean.
      // gkHands: the keeper's RMB is the THROW (see the in-hands hold block), so
      // no pass/volley may fire while the ball sits in his hands. dived: a dive
      // is not a kick — Q/E out of a hop must not also flick the ball away.
      if(canPlay && it.pass && !gkHands && !dived && p.jumpT < C.jumpAir + AIR_GRACE && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const power = Math.max(p.charge, 0.5);
        this.pendingShots.set(p.id, { t: 0.105, ax, az, power, air: true });
        p.kickCooldown = C.kickCooldown; p.kickAnim = 0; p.passKick = false; p.charge = 0;
      } else if(canPlay && it.pass && !gkHands && !dived && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const t = this.findPassTarget(players.find(q=>q.id===p.id)!, players, ax, az);
        if(t){
          const dist = Math.hypot(t.pos.x-ball.pos.x, t.pos.z-ball.pos.z);
          // Pace follows the distance: a fixed pass speed died in the grass on
          // anything over ~18 m, so the ball never reached the man you picked.
          // speed = passSpeed * (0.72 + dist/PASS_DIST_SPAN), clamped to a sane band.
          const speed = clamp(KC.passSpeed * (0.72 + dist/PASS_DIST_SPAN), KC.passSpeed*0.72, KC.passSpeed*1.45);
          const lead = dist/speed;
          const tx = t.pos.x + t.vel.x*lead*0.75, tz = t.pos.z + t.vel.z*lead*0.75;
          const dx=tx-ball.pos.x, dz=tz-ball.pos.z, d=Math.hypot(dx,dz)||1;
          // Loft rises with range so a long ball carries instead of skidding.
          const loft = PASS_LOFT_BASE + dist*PASS_LOFT_PER_M;
          ball.vel.set(dx/d*speed, loft, dz/d*speed);
          this.releaseBall(ball,p.id); this.captureCd.set(p.id,0.22);
          p.kickCooldown=0.22; p.kickAnim=0; p.passKick=true;
          ev.push({type:'pass', playerId:p.id});
        }
      }
      // flick
      if(canPlay && it.flick && !dived && this.canKickBall(p,ball) && p.kickCooldown<=0){
        ball.vel.set(ax*KC.flickSpeed, KC.flickUp, az*KC.flickSpeed);
        this.releaseBall(ball,p.id); this.captureCd.set(p.id,0.28);
        p.kickCooldown=0.3; p.kickAnim=0; p.passKick=true; ev.push({type:'flick', playerId:p.id});
      }
      // lob
      if(canPlay && it.lob && !gkHands && !dived && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const t = this.findPassTarget(p, players, ax, az);
        const tx = t? t.pos.x : clamp(ball.pos.x+ax*45, -HALF_L+2, HALF_L-2);
        const tz = t? t.pos.z : clamp(ball.pos.z+az*45, -HALF_W+2, HALF_W-2);
        const tFly = KC.lobTime;
        ball.vel.set((tx-ball.pos.x)/tFly, 0.5*CONFIG.ball.gravity*tFly, (tz-ball.pos.z)/tFly);
        this.releaseBall(ball,p.id); this.captureCd.set(p.id,0.3);
        p.kickCooldown=0.35; p.kickAnim=0; p.passKick=true; ev.push({type:'lob', playerId:p.id});
      }
      // request ball -> a BOT teammate in possession may release it
      if(canPlay && it.requestBall && p.stunTimer<=0){
        this.requestT.set(p.id, 3);
        ev.push({type:'request', playerId:p.id});
        if(ball.ownerId>=0 && ball.ownerId!==p.id){
          const owner = players[ball.ownerId];
          // Never auto-release the HUMAN's ball: a bot asking for it used to yank
          // a pass out of the player's feet, which read as the game passing by
          // itself. The human passes when the human presses something.
          if(owner.team===p.team && owner.role!=='gk' && owner.id !== 0){
            const dx=p.pos.x-ball.pos.x, dz=p.pos.z-ball.pos.z, d=Math.hypot(dx,dz)||1;
            ball.vel.set(dx/d*KC.passSpeed, 1.1, dz/d*KC.passSpeed);
            this.releaseBall(ball,owner.id); this.captureCd.set(owner.id,0.22); owner.kickAnim=0;
            ev.push({type:'pass', playerId:owner.id});
          }
        }
      }
    }

  // ---- motors
  for(const p of players) stepPlayerMotor(p, intents[p.id], dt, canPlay);

  // ---- keeper facing: A/D turns his shoulders toward that post ------------
  // The dive reads faceSide, so this is also the "aim it before you launch"
  // step the player sees. Holding the ball keeps him square to the field.
  for(const p of players){
    if(p.role!=='gk' || p.id!==HUMAN.id || p.faceSide===0) continue;
    if(ball.ownerId===p.id && ball.inHands) continue;
    const base = p.team===0 ? Math.PI/2 : -Math.PI/2;   // facing +X / -X
    const bx = Math.sin(base), bz = Math.cos(base);
    const rx = -Math.cos(base), rz = Math.sin(base);
    const want = Math.atan2(bx*0.72 + rx*p.faceSide*0.88, bz*0.72 + rz*p.faceSide*0.88);
    let d = want - p.heading;
    while(d >  Math.PI) d -= Math.PI*2;
    while(d < -Math.PI) d += Math.PI*2;
    p.heading += d * Math.min(1, dt*10);
  }

  // ---- keeper lunge: the dive drives itself --------------------------------
  // A dive impulse would be eaten by the motor's drag (and by any direction key
  // held on the way down), so a dive instead runs a scripted velocity profile
  // whose integral over its window is exactly `reach`. From the centre of the
  // goal that reach is the whole mouth, so the hands get to the post.
  for(const [id, d] of this.dives){
    const p = players[id];
    const C = CONFIG.player;
    if(!p || p.diveT >= C.gkDiveTravelT || p.stunTimer > 0){ this.dives.delete(id); continue; }
    const u = clamp01(p.diveT / C.gkDiveTravelT);
    const v = (d.reach / C.gkDiveTravelT) * 3 * (1 - u) * (1 - u);
    p.vel.x = d.x * v;
    p.vel.z = d.z * v;
  }

    // ---- slide tackle hits
    for(const p of players){
      if(p.slideTimer<=0) continue;
      for(const o of players){
        if(o.team===p.team || o.stunTimer>0) continue;
        const key = p.id+'>'+o.id;
        if(this.slideHitCd.has(key)) continue;
        const d = this.distXZ(p.pos,o.pos);
        const ballClose = this.distXZ(p.pos,ball.pos) < 1.5 && ball.pos.y < 1.3;
        // A slide only ever touches a player it is actually next to. The old
        // `d < 1.15 || ballClose` made ballClose a field-wide condition: sliding
        // anywhere near the ball stunned EVERY opponent on the pitch, which is
        // why whole teams used to collapse on the ground (especially at kickoff,
        // where the ball sits in the middle of everyone).
        if(d < 1.15 || (ballClose && d < 1.8)){
          this.slideHitCd.set(key, 0.7);
          // The DODGE is full invincibility: the shielded body AND the ball pass
          // straight through a slide, so the challenger keeps sliding with no
          // stun, no possession change and no slowdown. A keeper holding the
          // ball in both hands stays untouchable as before (but stops the slide).
          const shieldGuard = o.shieldT > 0;
          const handsGuard = o.role==='gk' && ball.inHands && (ball.ownerId===o.id || ballClose);
          if(shieldGuard){
            o.shieldChallenged = true;
            ev.push({type:'tackleBlocked', playerId:p.id});
            continue;                       // slide straight through, keep going
          }
          if(handsGuard){
            p.stunTimer = Math.max(p.stunTimer, 0.35); p.slideTimer = 0; p.charge = 0;
            ev.push({type:'tackleBlocked', playerId:p.id});
            break;
          }
          o.stunTimer = C.stunTime; o.charge=0;
          o.vel.x = p.slideDirX*6.5; o.vel.z = p.slideDirZ*6.5;
          const wonBall = ball.ownerId===o.id || ballClose;
          if(wonBall){
            // possession transfers straight to the tackler: ball pops to his feet ahead of the slide
            ball.ownerId = p.id; ball.lastTouchId = p.id;
            this.captureCd.delete(p.id);
            ball.vel.set(p.slideDirX*6, 0, p.slideDirZ*6);
          }
          ev.push({type:'tackleWin', playerId:p.id, victimId:o.id});
        }
      }
    }

    collidePlayers(players);

    // ---- keepers live in their goal area ----------------------------------
    // Both axes, own side, every step, for every keeper — bot or human, holding
    // the ball or not. The goal area IS the keeper's world: he may not carry the
    // ball out of it, and no rule may drag him out.
    // This also retires the outfield "rush a loose ball" pull: a keeper can no
    // longer be dragged out of its own six-yard box by any rule.
    for(const p of players){
      if(p.role!=='gk') continue;
      this.clampKeeperToBox(p, dt);
    }

        // GK in-hands hold: timed charged throw to best receiver (release guaranteed by the 5s deadline)
    for(const p of players){
      if(p.role!=='gk' || ball.ownerId!==p.id || !ball.inHands){ if(p.role==='gk') this.gkHold.delete(p.id); continue; }
      const hold=(this.gkHold.get(p.id)??0)+dt; this.gkHold.set(p.id,hold);
      if(this.pendingThrows.has(p.id) || !canPlay) continue;
      const forced = hold >= CONFIG.player.gkHoldMax - 1.0;
      // A keeper who caught the ball in the air comes down WITH it: no windup
      // until touchdown, so nothing clears ball.inHands on the way down. The
      // forced release still fires at the deadline if anything ever traps him.
      if(p.jumpT < CONFIG.player.jumpAir + GK_CATCH_GRACE && !forced) continue;
      // The human keeper chooses the moment: RMB (it.pass) throws, and the hold
      // timer only forces the release at the 5 s deadline. A bot keeper has no
      // human to ask, so it releases as soon as it has a receiver worth using.
      const humanKeeper = p.id === HUMAN.id;
      const wanted = humanKeeper ? (intents[p.id].pass || forced) : (hold > 0.25 || forced);
      if(!wanted) continue;
      const dec = chooseThrowTarget(p, players, ball);
      if(dec && (dec.score > 2.5 || forced || humanKeeper)){
        this.pendingThrows.set(p.id, { t: dec.charge, dur: dec.charge, targetId: dec.targetId });
        p.throwT = 0; p.throwDur = dec.charge;
      } else if(humanKeeper){
        // A human keeper must always be able to get the ball out: with nobody
        // worth aiming at he punts it upfield toward the nearest team-mate.
        let mate: PlayerState|null = null, best = 1e9;
        for(const o of players){
          if(o.team!==p.team || o.id===p.id || o.role==='gk') continue;
          const d = this.distXZ(p.pos, o.pos);
          if(d < best){ best = d; mate = o; }
        }
        const tx = mate ? mate.pos.x : p.pos.x + (p.team===0 ? 30 : -30);
        const tz = mate ? mate.pos.z : p.pos.z;
        const dx = tx - ball.pos.x, dz = tz - ball.pos.z, d = Math.hypot(dx,dz) || 1;
        const speed = 17;
        const flight = d / speed;
        ball.vel.set(dx/d*speed, (1.6 - ball.pos.y)/Math.max(0.35, flight) + 0.5*CONFIG.ball.gravity*Math.max(0.35, flight), dz/d*speed);
        ball.inHands = false; ball.ownerId = -1; ball.lastTouchId = p.id;
        p.throwT = 0; p.throwDur = 0.5;
        this.gkHold.delete(p.id);
      }
    }

// ---- GK jump + catch/deflect (high balls toward goal) ----
    for(const p of players){
      p.diveT += dt; // jumpT is ticked in the jump pass above (every player)
      if(p.role!=='gk' || p.stunTimer>0 || ball.ownerId>=0) continue;
      const defSign = p.team===0? -1: 1; // own goal x sign
      const hd = this.distXZ(p.pos, ball.pos);

      // --- predictive save decision: GoalkeeperAI (exact forecast + reaction delay)
      // The human keeper makes its own saves with jump + Q/E, so the AI must not
      // steer it; the catch windows below still apply to it.
      const dec = p.id === HUMAN.id
        ? { action: 'none' as const, diveDir: 0, targetZ: p.pos.z }
        : gkAI.decide(p, ball, dt);
      if(dec.action==='dive' && p.diveT>0.6 && p.slideTimer<=0 && p.stunTimer<=0){
        p.diveDir = dec.diveDir;
        p.diveT = 0;
        p.vel.z += Math.sign(dec.targetZ - p.pos.z) * 8.5;
        p.vel.x += Math.sign(ball.pos.x - p.pos.x) * 2;
        p.heading = headingTo(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
      } else if(dec.action==='jump' && p.jumpT>0.55){
        p.jumpT = 0; p.heading = headingTo(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
      }
      // dive catch window: extended reach point ahead of the diving body
      if(p.diveT < 0.5 && ball.ownerId < 0 && ball.pos.y > 0.15 && ball.pos.y < 2.7){
        const hl = Math.hypot(p.vel.x, p.vel.z) || 1;
        const cxp = p.pos.x + (p.vel.x/hl)*1.1, czp = p.pos.z + (p.vel.z/hl)*1.1;
        if(Math.hypot(ball.pos.x-cxp, ball.pos.z-czp) < 1.6){
          const bsx = ball.vel.length();
          if(bsx < 26){
            ball.inHands = true; ball.ownerId = p.id; ball.lastTouchId = p.id;
            ev.push({type:'save', playerId:p.id});
          } else {
            const away = -defSign;
            ball.vel.set(away*7 - ball.vel.x*0.25, Math.max(ball.vel.y*0.3, 3.5), ball.vel.z*0.3 + Math.sign(czp-p.pos.z)*3);
            this.captureCd.set(p.id, 0.45);
            ev.push({type:'save', playerId:p.id});
          }
        }
      }
      // jump catch: only while the hop is live (jumpAir + a grace as the hands
      // come down). A standing keeper still belongs to the dive/standing paths.
      // A jump widens the catch; a keeper does not need one — a waist-high ball
      // down the middle is gathered standing (arms, not a leap). The standing
      // catch is limited to balls travelling TOWARDS the keeper's goal, or the
      // keeper would instantly re-grab its own throw and never release it
      // (probe gk-hands-immune-throw).
      const airborneCatch = p.jumpT < CONFIG.player.jumpAir + GK_CATCH_GRACE;
      const inbound = ball.vel.x * defSign > 2;
      const canCatch = airborneCatch || (p.role === 'gk' && inbound);
      // ball.ownerId<0: the dive window above may already have gathered it in
      // this same step, and one ball cannot be caught twice.
      if(canCatch && ball.ownerId < 0 && hd < (airborneCatch ? 1.45 : 1.35) && ball.pos.y>0.3 && ball.pos.y<3.0){
        const bs = ball.vel.length();
        if(bs < 24){
          ball.inHands = true; ball.ownerId = p.id; ball.lastTouchId = p.id;
          ev.push({type:'save', playerId:p.id});
        } else {
          const away = -defSign;
          ball.vel.set(away*9, 5, Math.sign(ball.pos.z-p.pos.z || 1)*3.5);
          this.captureCd.set(p.id, 0.45);
          ev.push({type:'save', playerId:p.id});
        }
      }
    }

    // ---- possession / dribble
    for(const p of players) p.hasBall = ball.ownerId===p.id;
    if(ball.ownerId>=0){
      const owner = players[ball.ownerId];
      // Shield = possession protection for its whole duration: while shieldT > 0
      // no stun and no shove may take the ball off the carrier (SPEC 1). Every
      // other owner still drops it when stunned or dragged out of reach.
      if(owner.shieldT<=0 && (owner.stunTimer>0 || this.distXZ(owner.pos,ball.pos) > 2.6)){ ball.ownerId=-1; owner.hasBall=false; } // sliding owner keeps the ball at his feet
    }
    if(ball.ownerId<0 && canPlay && ball.pos.y < (() => {
      // A pass from a teammate is always receivable: a high ball can be chested
      // down, so the trap volume is taller and wider than a loose-ball pickup.
      const l = ball.lastTouchId;
      return l >= 0 && players[l] ? 2.2 : 1.05;
    })()){
      const last = ball.lastTouchId;
      const lastTeam = last>=0 && players[last] ? players[last].team : -1;
      let best: PlayerState|null=null, bestD=1e9;
      for(const p of players){
        if(p.stunTimer>0 || p.slideTimer>0) continue;
        if((this.captureCd.get(p.id)??0) > 0) continue;
        // the pass was played by a team-mate: their trap volume is taller and wider
        const mate = lastTeam === p.team && last !== p.id;
        if(ball.pos.y > (mate ? 2.2 : 1.05)) continue;
        const d = this.distXZ(p.pos,ball.pos);
        if(d<bestD){ bestD=d; best=p; }
      }
      const trapR = best && lastTeam === best.team && last !== best.id
        ? C.radius + CONFIG.ball.radius + 0.9
        : C.radius + CONFIG.ball.radius + 0.34;
      if(best && bestD < trapR){
        const bs = Math.hypot(ball.vel.x,ball.vel.z);
        const wasSpeed = bs;
        const prevOwner = ball.lastTouchId;
        const isGkSave = best.role==='gk' && wasSpeed > 8 && Math.abs(best.pos.x) > HALF_L-17;
        const relBs = Math.hypot(ball.vel.x-best.vel.x, ball.vel.z-best.vel.z);
        const fromTeammate = prevOwner>=0 && prevOwner!==best.id && players[prevOwner].team===best.team;
        // ANY touch gathers the ball. The old "too hot to control" branch poked
        // hard balls back off the body, which is exactly the bounce you see when
        // the ball hits a player. First touch now kills the pace instead.
        const controllable = true;
        if(controllable || isGkSave){
          // first touch: kill the pace so the ball dies at the receiver's feet
          // whichever direction (and whichever team) it arrived from
          ball.vel.x *= fromTeammate ? 0.25 : 0.3;
          ball.vel.z *= fromTeammate ? 0.25 : 0.3;
          ball.vel.y = Math.min(ball.vel.y, 0.6);
          ball.ownerId = best.id; ball.lastTouchId = best.id; if(best.role==='gk') ball.inHands = true;
          if(prevOwner>=0 && prevOwner!==best.id && players[prevOwner].team!==best.team) ev.push({type:'steal', playerId:best.id, fromId:prevOwner});
          if(isGkSave) ev.push({type:'save', playerId:best.id});
        } else {
          // too hot to control: poke away
          const dx=ball.pos.x-best.pos.x, dz=ball.pos.z-best.pos.z, d=Math.hypot(dx,dz)||1;
          ball.vel.x = dx/d*Math.max(bs*0.45,3) + best.vel.x*0.7;
          ball.vel.z = dz/d*Math.max(bs*0.45,3) + best.vel.z*0.7;
          this.captureCd.set(best.id, 0.22);
        }
      }
    }
    if(ball.ownerId>=0){
      const owner = players[ball.ownerId];
      if(ball.inHands && owner.role==='gk'){
        const gf=fwdOf(owner.heading);
        // The rig lifts the keeper's hips along jumpApex*4u(1-u) (ualRig §3), so
        // the ball he gathered has to ride the same arc: parked at 1.05 it would
        // pop down to waist height the instant an airborne catch lands.
        const u = owner.jumpT / CONFIG.player.jumpAir;
        const lift = u > 0 && u < 1 ? CONFIG.player.jumpApex * 4 * u * (1 - u) : 0;
        ball.pos.set(owner.pos.x+gf.x*0.45, 1.05 + lift, owner.pos.z+gf.z*0.45);
        ball.vel.copy(owner.vel);
      } else {
      const it = intents[owner.id];
      const f = fwdOf(owner.heading);
      const touch = it.dribble ? 0.30 : 0.55 + Math.min(0.32, owner.speed*0.028);
      const sideTouch = 0.38; // ball rides to the right foot so the chase cam can SEE it (not hidden behind the torso)
      const tx = owner.pos.x + f.x*(C.radius+CONFIG.ball.radius+touch) - f.z*sideTouch;
      const tz = owner.pos.z + f.z*(C.radius+CONFIG.ball.radius+touch) + f.x*sideTouch;
      // Keep dribble point inside pitch
      const cx = clamp(tx, -HALF_L+0.3, HALF_L-0.3), cz = clamp(tz, -HALF_W+0.3, HALF_W-0.3);
      // The ball rides at FOOT height: when the carrier hops, the ball hops with
      // him instead of staying pinned to the ground (u = 0..1 through the air).
      const u = owner.jumpT / CONFIG.player.jumpAir;
      const lift = u > 0 && u < 1 ? CONFIG.player.jumpApex * 4 * u * (1 - u) : 0;
      const k = 1-Math.exp(-20*dt);
      const ox=ball.pos.x, oy=ball.pos.y, oz=ball.pos.z;
      ball.pos.x += (cx-ball.pos.x)*k; ball.pos.z += (cz-ball.pos.z)*k;
      ball.pos.y += ((CONFIG.ball.radius + lift) - ball.pos.y)*k;
      _v.set((ball.pos.x-ox)/dt, (ball.pos.y-oy)/dt, (ball.pos.z-oz)/dt);
      ball.vel.copy(_v);
      // owner shoves loose... n/a
      }
    } else {
      const be = stepBall(ball, dt);
      if(be.bounceVol > 0.04) ev.push({type:'bounce', vol:be.bounceVol, x:ball.pos.x, y:ball.pos.y, z:ball.pos.z});
      if(be.postHit) ev.push({type:'post', x:ball.pos.x, y:ball.pos.y, z:ball.pos.z});
      if(be.wallHit) ev.push({type:'wall', vol:be.bounceVol});
      if(be.goalTeam>=0){
        let scorer = ball.lastTouchId;
        if(scorer<0 || players[scorer].team !== be.goalTeam){
          // own goal / loose: credit nearest attacker of scoring team to ball
          let bd=1e9; for(const p of players){ if(p.team!==be.goalTeam) continue; const d=this.distXZ(p.pos,ball.pos); if(d<bd){bd=d; scorer=p.id;} }
        }
        ev.push({type:'goal', team:be.goalTeam as TeamId, scorerId: scorer});
        ball.ownerId=-1;
      }
    }
    for(const p of players) p.hasBall = ball.ownerId===p.id;
    return ev;
  }
}
export { headingTo };
