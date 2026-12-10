import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp, clamp01 } from '../core/mathx';
import type { BallState, Intent, PlayerState } from '../core/types';
import { emptyIntent } from '../core/types';
import { ATTACK_SIGN } from './match';
import { headingTo } from './physics';

/** AI drivers write the SAME Intent struct as the human (Wave rule 1) — no special forces.
 *  Player 0 is human; everyone else runs through here at the fixed step, plans staggered. */
export class AiController {
  private planT = new Map<number, number>();
  private chargeT = new Map<number, number>();   // seconds still holding kick charge
  private pendingRelease = new Set<number>();
  private requestCd = new Map<number, number>();

  reset(){ this.planT.clear(); this.chargeT.clear(); this.pendingRelease.clear(); this.requestCd.clear(); }

  compute(p: PlayerState, players: PlayerState[], ball: BallState, canPlay: boolean, dt: number, requestTimeOf: (id:number)=>number): Intent {
    const it = emptyIntent();
    if(p.role==='player' || !canPlay) return it;
    const s = ATTACK_SIGN[p.team];               // attack direction sign (+1 blue -> +X)
    const atkX = s*HALF_L, defX = -s*HALF_L;
    const A = CONFIG.ai;
    this.requestCd.set(p.id, Math.max(0,(this.requestCd.get(p.id)??0)-dt));

    // --- pending shot release (charge then fire)
    if(this.pendingRelease.has(p.id)){
      this.pendingRelease.delete(p.id);
      it.kickReleased = true; this.chargeT.delete(p.id);
    } else if((this.chargeT.get(p.id)??0) > 0){
      this.chargeT.set(p.id, (this.chargeT.get(p.id)??0)-dt);
      it.kickHeld = true;
      if((this.chargeT.get(p.id)??0) <= 0) this.pendingRelease.add(p.id);
    }

    const startCharge = (dur:number)=>{ if(!this.chargeT.has(p.id) && !this.pendingRelease.has(p.id)){ this.chargeT.set(p.id,dur); it.kickHeld=true; } };

    const hasBall = ball.ownerId===p.id;
    const ballOwner = ball.ownerId>=0 ? players[ball.ownerId] : null;
    const myTeamHas = ballOwner?.team===p.team;
    const oppHas = !!ballOwner && ballOwner.team!==p.team;

    // nearest-of-team helper (excluding GK unless specified)
    const nearestToBall = (team:number, includeGk=false): PlayerState|null=>{
      let best:PlayerState|null=null, bd=1e9;
      for(const q of players){ if(q.team!==team) continue; if(!includeGk && q.role==='gk') continue; if(q.role==='player') continue;
        const d=Math.hypot(q.pos.x-ball.pos.x,q.pos.z-ball.pos.z); if(d<bd){bd=d;best=q;} }
      return best;
    };
    const amNearest = nearestToBall(p.team)===p;

    // ---- GK behaviour
    if(p.role==='gk'){
      if(hasBall){
        // clear it: pass if a mate is open ahead, else lob upfield
        const mateOpen = players.some(q=>q.team===p.team && q.id!==p.id && q.role!=='gk' && Math.sign(q.pos.x)===s || q.team===p.team && q.id!==p.id && q.pos.x*s>0);
        p.destX = atkX*0.4; p.destZ = ball.pos.z>0? -14: 14;
        if(mateOpen && Math.random()<0.5+dt*0) { /* pass handled by intent below once */ }
        // decide once per plan tick
        if((this.planT.get(p.id)??0)<=0){
          this.planT.set(p.id, 0.5);
          const fwdMate = players.filter(q=>q.team===p.team&&q.id!==p.id&&q.pos.x*s>-5).sort((a,b)=>(b.pos.x*s)-(a.pos.x*s))[0];
          if(fwdMate && Math.hypot(fwdMate.pos.x-ball.pos.x, fwdMate.pos.z-ball.pos.z) < 36) it.pass = true;
          else it.lob = true;
        }
        p.wantPass = it.pass; p.wantLob = it.lob;
        // stand still holding ball briefly then clear (intent pass/lob consumed by gameplay on this step via flags next steps too due planT)
        it.moveX=0; it.moveZ=0;
        return it;
      }
      // shot-stopper positioning: creep off line toward ball, track predicted z at goal plane
      let tz = clamp(ball.pos.z*0.78, -3.4, 3.4);
      const vx = ball.vel.x, vz = ball.vel.z;
      const towardMe = Math.sign(defX) * vx > 6; // ball velocity toward my goal
      if(towardMe && Math.abs(ball.pos.x-defX) > 2){
        const tHit = (defX - ball.pos.x)/vx;
        if(tHit>0 && tHit<2.5) tz = clamp(ball.pos.z + vz*tHit, -3.6, 3.6);
      }
      const shotPower = Math.sign(defX) * vx > 14;
      const distGoal = Math.abs(ball.pos.x - defX);
      let stepOut = clamp01((30 - distGoal) / 30) * 2.6 + 0.6; // narrow the angle as the shooter closes in
      if (shotPower) stepOut *= 0.55; // powerful shot: hold the line instead of charging out
      const tx = defX + s*stepOut;
      let mateCloser = false;
      for (const q of players) { if (q.team===p.team && q.id!==p.id && Math.hypot(q.pos.x-ball.pos.x, q.pos.z-ball.pos.z) < Math.hypot(p.pos.x-ball.pos.x, p.pos.z-ball.pos.z) - 1) mateCloser = true; }
      const rush = !oppHas && !myTeamHas && Math.abs(ball.pos.x-defX) < 12 && Math.abs(ball.pos.z) < 11 && !mateCloser;
      const gx = rush ? ball.pos.x : tx, gz = rush ? ball.pos.z : tz;
      this.moveToward(it,p,gx,gz, A.gkSpeed, 0.6, true);
      p.destX=gx; p.destZ=gz;
      // smother a loose ball arriving
      if(!hasBall && Math.hypot(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z)<1.1 && ball.pos.y<1.2 && p.slideCooldown<=0 && ball.ownerId<0){ /* dribble capture handles */ }
      return it;
    }

    // ---- possession play
    if(hasBall){
      const goalDist = Math.hypot(atkX-ball.pos.x, ball.pos.z);
      // nearest opponent pressure
      let opp:PlayerState|null=null, od=1e9;
      for(const q of players){ if(q.team===p.team) continue; const d=Math.hypot(q.pos.x-p.pos.x,q.pos.z-p.pos.z); if(d<od){od=d;opp=q;} }
      // lane choice: run at goal, bend away from nearest opponent
      const laneZ = opp ? clamp(ball.pos.z + (ball.pos.z>=opp.pos.z? 9:-9), -HALF_W+4, HALF_W-4)*0.55 : ball.pos.z*0.4;
      const wx = atkX, wz = clamp(laneZ, -16, 16);
      p.destX = wx; p.destZ = wz;
      it.dribble = od < 4.2;
      this.moveToward(it,p,wx,wz, od<4.5? A.chaserSpeed*0.82 : A.supportSpeed+0.6, 2.2, od>7);

      // decisions on a staggered plan tick
      const pt = (this.planT.get(p.id)??0)-dt; this.planT.set(p.id, pt);
      if(pt<=0){
        this.planT.set(p.id, 0.18);
        const inFront = (atkX-ball.pos.x)*s > 0;
        if(goalDist < A.shootRange && inFront && Math.abs(ball.pos.z) < 15){
          startCharge(0.22 + clamp01(goalDist/A.shootRange)*0.25);
        } else if(od < A.passThreatDist){
          // pass away from pressure to best mate ahead
          it.pass = true;
        } else if(goalDist > 42 && Math.abs(ball.pos.z) > 13){
          it.lob = true;
        }
      }
      p.wantShoot = this.chargeT.has(p.id); p.wantPass = it.pass; p.wantLob = it.lob;
      return it;
    }

    // ---- off-ball
    if(!ballOwner){
      // loose: nearest chases, other makes support run
      if(amNearest){
const distB = Math.hypot(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
        const tHit = clamp(distB/11, 0, 1.1);
        const px = ball.pos.x + ball.vel.x*tHit*0.85 + ((p.id%3)-1)*1.3, pz = ball.pos.z + ball.vel.z*tHit*0.85 + (((p.id+1)%3)-1)*1.1;
        p.destX=px; p.destZ=pz;
        this.moveToward(it,p,px,pz, A.chaserSpeed, 1.2, true);
      } else {
        this.supportRun(it,p,ball,s,players);
      }
    } else if(myTeamHas){
      // teammate has it: support run ahead into space; ask for ball when open ahead
      this.supportRun(it,p,ball,s,players);
      const carrier = ballOwner;
      const openAhead = (p.pos.x*s) > (carrier.pos.x*s) + 4;
      if(openAhead && (this.requestCd.get(p.id)??0)<=0 && this.planT.get(p.id)!==undefined){
        it.requestBall = true; this.requestCd.set(p.id, 7);
      }
      if(requestTimeOf(p.id)>0){ /* carrier AI/human notices request through gameplay */ }
    } else if(oppHas){
      if(amNearest){
const distC = Math.hypot(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
        const tHitC = clamp(distC/11, 0, 1.0);
        const bx = ball.pos.x + ball.vel.x*tHitC*0.8, bz = ball.pos.z + ball.vel.z*tHitC*0.8;
        p.destX=bx; p.destZ=bz;
        this.moveToward(it,p,bx,bz, A.chaserSpeed, 1.0, true);
        // tackle when close and roughly facing carrier
        const d = Math.hypot(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
        const carrier = ballOwner!;
        const want = headingTo(carrier.pos.x-p.pos.x, carrier.pos.z-p.pos.z);
        const facing = Math.abs(((want-p.heading+Math.PI*3)%(Math.PI*2))-Math.PI) < 1.1;
        if(d < A.tackleRange && facing && p.slideCooldown<=0){ it.tackle = true; p.wantTackle=true; }
      } else {
        // goal-side cover between ball and own goal, offset wide
        const gx = clamp((ball.pos.x+defX)/2 + s*4, -HALF_L+4, HALF_L-4);
        const gz = clamp(ball.pos.z*0.55, -HALF_W+5, HALF_W-5);
        p.destX=gx; p.destZ=gz;
        this.moveToward(it,p,gx,gz, A.supportSpeed, 2.5, Math.hypot(gx-p.pos.x,gz-p.pos.z)>9);
      }
    }
    return it;
  }

  private supportRun(it:Intent, p:PlayerState, ball:BallState, s:number, players:PlayerState[]){
    const A = CONFIG.ai;
    // find farthest opponent (avoid packing same side)
    let oppFarZ = 0, bd = -1;
    for(const q of players){ if(q.team!==p.team){ const d=Math.abs(q.pos.z-ball.pos.z); if(d>bd){bd=d;oppFarZ=q.pos.z;} } }
    const tx = clamp(ball.pos.x + s*15, -HALF_L+6, HALF_L-6);
    let tz = clamp(-oppFarZ*0.55 + ball.pos.z*0.25, -HALF_W+4, HALF_W-4);
    // don't run into a crowd: shift lane away from nearest opponent to the target point
    let nearOpp: PlayerState|null=null, nearD=1e9;
    for(const q of players){ if(q.team!==p.team){ const d=Math.hypot(q.pos.x-tx, q.pos.z-tz); if(d<nearD){nearD=d;nearOpp=q;} } }
    if(nearOpp && nearD < 4.5) tz = clamp(tz + (tz>=nearOpp.pos.z? 5:-5), -HALF_W+4, HALF_W-4);
    p.destX=tx; p.destZ=tz;
    const sprint = Math.hypot(tx-p.pos.x,tz-p.pos.z) > 10;
    this.moveToward(it,p,tx,tz, sprint? A.supportSpeed+0.8 : A.supportSpeed*0.8, 2.4, sprint);
  }

  private moveToward(it:Intent, p:PlayerState, tx:number, tz:number, speed:number, arriveDist:number, sprint:boolean){
    void speed;
    const dx = tx-p.pos.x, dz = tz-p.pos.z; const d = Math.hypot(dx,dz);
    const mag = d < 0.01 ? 0 : clamp01(d/Math.max(arriveDist,0.01));
    it.moveX = dx/(d||1)*mag; it.moveZ = dz/(d||1)*mag;
    it.sprint = sprint && mag > 0.25;
  }
}
