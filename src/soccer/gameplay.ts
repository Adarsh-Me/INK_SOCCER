import * as THREE from 'three';
import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp, clamp01 } from '../core/mathx';
import type { BallState, Intent, PlayerState, TeamId } from '../core/types';
import { collidePlayers, fwdOf, headingTo, stepBall, stepPlayerMotor } from './physics';

export type GameEvent =
  | { type:'shoot'; playerId:number; power:number }
  | { type:'pass'; playerId:number }
  | { type:'flick'; playerId:number }
  | { type:'lob'; playerId:number }
  | { type:'tackleStart'; playerId:number }
  | { type:'tackleWin'; playerId:number; victimId:number }
  | { type:'steal'; playerId:number; fromId:number }
  | { type:'save'; playerId:number }
  | { type:'bounce'; vol:number; x:number; y:number; z:number }
  | { type:'post'; x:number; y:number; z:number }
  | { type:'wall'; vol:number }
  | { type:'goal'; team:TeamId; scorerId:number }
  | { type:'request'; playerId:number };

const KC = CONFIG.kick;
const _v = new THREE.Vector3();

export class Gameplay {
  private captureCd = new Map<number, number>();
  private slideHitCd = new Map<string, number>();
  private requestT = new Map<number, number>();
  private pendingShots = new Map<number, { t:number; ax:number; az:number; power:number }>();

  reset(){ this.captureCd.clear(); this.slideHitCd.clear(); this.requestT.clear(); this.pendingShots.clear(); }
  requestTime(id:number){ return this.requestT.get(id) ?? 0; }

  private distXZ(a:{x:number,z:number}, b:{x:number,z:number}){ return Math.hypot(a.x-b.x, a.z-b.z); }
  private canKickBall(p:PlayerState, ball:BallState){
    return (ball.ownerId===p.id || (this.distXZ(p.pos,ball.pos) < 1.35 && ball.pos.y < 1.15)) && p.stunTimer<=0 && p.slideTimer<=0;
  }
  private releaseBall(ball:BallState, id:number){ ball.ownerId=-1; ball.lastTouchId=id; for(const f of [id]) void f; }

  findPassTarget(p:PlayerState, players:PlayerState[], aimX:number, aimZ:number, specificId=-1): PlayerState | null {
    let best: PlayerState|null=null, bestScore=-1e9;
    const al = Math.hypot(aimX,aimZ) || 1; const ax=aimX/al, az=aimZ/al;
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

  step(dt:number, players:PlayerState[], ball:BallState, intents:Intent[], aims:{x:number,z:number}[], canPlay:boolean): GameEvent[] {
    const ev: GameEvent[] = [];
    const C = CONFIG.player;
    for(const [k,v] of this.requestT){ const n=v-dt; if(n<=0) this.requestT.delete(k); else this.requestT.set(k,n); }
    for(const [k,v] of this.captureCd){ const n=v-dt; if(n<=0) this.captureCd.delete(k); else this.captureCd.set(k,n); }
    for(const [k,v] of this.slideHitCd){ const n=v-dt; if(n<=0) this.slideHitCd.delete(k); else this.slideHitCd.set(k,n); }

    // pending shot execution at swing contact (~0.105s after release trigger)
    for(const [pid, sh] of this.pendingShots){
      sh.t -= dt;
      if(sh.t > 0) continue;
      this.pendingShots.delete(pid);
      const pp = players[pid];
      if(!pp || !this.canKickBall(pp, ball)) continue;
      const spd = KC.shootMin + (KC.shootMax-KC.shootMin)*sh.power;
      const elv = KC.shootElevMin + (KC.shootElevMax-KC.shootElevMin)*sh.power;
      const ce2 = Math.cos(elv);
      ball.vel.set(sh.ax*spd*ce2, spd*Math.sin(elv), sh.az*spd*ce2);
      ball.pos.x += sh.ax*0.3; ball.pos.z += sh.az*0.3;
      this.releaseBall(ball, pid); this.captureCd.set(pid, 0.3);
      ev.push({type:'shoot', playerId:pid, power:sh.power});
    }

    // ---- actions (before motors so tackles/kicks use current heading)
    for(const p of players){
      const it = intents[p.id]; const aim = aims[p.id] ?? fwdOf(p.heading);
      const aimLen = Math.hypot(aim.x,aim.z);
      const ax = aimLen>0.05? aim.x/aimLen : Math.sin(p.heading);
      const az = aimLen>0.05? aim.z/aimLen : Math.cos(p.heading);
      p.hasBall = ball.ownerId===p.id;

      // tackle start
      if(canPlay && it.tackle && p.slideCooldown<=0 && p.stunTimer<=0 && p.slideTimer<=0){
        const mvMag = Math.hypot(it.moveX,it.moveZ);
        const dx = mvMag>0.12 ? it.moveX/mvMag : Math.sin(p.heading);
        const dz = mvMag>0.12 ? it.moveZ/mvMag : Math.cos(p.heading);
        p.slideDirX=dx; p.slideDirZ=dz; p.slideTimer=C.slideTime; p.slideCooldown=C.slideCooldown;
        p.vel.x += dx*4; p.vel.z += dz*4; p.charge=0; // motor ramps into slide speed smoothly
        if(ball.ownerId===p.id){ this.releaseBall(ball,p.id); ball.vel.set(dx*5, 1.2, dz*5); }
        this.captureCd.set(p.id, 0.3);
        ev.push({type:'tackleStart', playerId:p.id});
      }

      // charge
      if(canPlay && it.kickHeld && this.canKickBall(p,ball) && p.kickCooldown<=0){
        p.charge = Math.min(1, p.charge + dt/KC.chargeTime);
      } else if(!it.kickHeld){ p.charge = Math.max(0, p.charge - dt*3); }

      // shoot on release -> windup: impulse lands at swing contact (~0.105s), pose swing starts now
      if(canPlay && it.kickReleased && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const power = Math.max(p.charge, 0.22);
        this.pendingShots.set(p.id, { t: 0.105, ax, az, power });
        p.kickCooldown = C.kickCooldown; p.kickAnim = 0; p.charge = 0;
      }
      // pass
      if(canPlay && it.pass && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const t = this.findPassTarget(players.find(q=>q.id===p.id)!, players, ax, az);
        if(t){
          const dist = Math.hypot(t.pos.x-ball.pos.x, t.pos.z-ball.pos.z);
          const lead = dist/KC.passSpeed;
          const tx = t.pos.x + t.vel.x*lead*0.75, tz = t.pos.z + t.vel.z*lead*0.75;
          const dx=tx-ball.pos.x, dz=tz-ball.pos.z, d=Math.hypot(dx,dz)||1;
          ball.vel.set(dx/d*KC.passSpeed, 1.1, dz/d*KC.passSpeed);
          this.releaseBall(ball,p.id); this.captureCd.set(p.id,0.22);
          p.kickCooldown=0.22; p.kickAnim=0;
          ev.push({type:'pass', playerId:p.id});
        }
      }
      // flick
      if(canPlay && it.flick && this.canKickBall(p,ball) && p.kickCooldown<=0){
        ball.vel.set(ax*KC.flickSpeed, KC.flickUp, az*KC.flickSpeed);
        this.releaseBall(ball,p.id); this.captureCd.set(p.id,0.28);
        p.kickCooldown=0.3; p.kickAnim=0; ev.push({type:'flick', playerId:p.id});
      }
      // lob
      if(canPlay && it.lob && this.canKickBall(p,ball) && p.kickCooldown<=0){
        const t = this.findPassTarget(p, players, ax, az);
        const tx = t? t.pos.x : clamp(ball.pos.x+ax*28, -HALF_L+2, HALF_L-2);
        const tz = t? t.pos.z : clamp(ball.pos.z+az*28, -HALF_W+2, HALF_W-2);
        const tFly = KC.lobTime;
        ball.vel.set((tx-ball.pos.x)/tFly, 0.5*CONFIG.ball.gravity*tFly, (tz-ball.pos.z)/tFly);
        this.releaseBall(ball,p.id); this.captureCd.set(p.id,0.3);
        p.kickCooldown=0.35; p.kickAnim=0; ev.push({type:'lob', playerId:p.id});
      }
      // request ball -> teammate in possession passes to you
      if(canPlay && it.requestBall && p.stunTimer<=0){
        this.requestT.set(p.id, 3);
        ev.push({type:'request', playerId:p.id});
        if(ball.ownerId>=0 && ball.ownerId!==p.id){
          const owner = players[ball.ownerId];
          if(owner.team===p.team){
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

    // ---- slide tackle hits
    for(const p of players){
      if(p.slideTimer<=0) continue;
      for(const o of players){
        if(o.team===p.team || o.stunTimer>0) continue;
        const key = p.id+'>'+o.id;
        if(this.slideHitCd.has(key)) continue;
        const d = this.distXZ(p.pos,o.pos);
        const ballClose = this.distXZ(p.pos,ball.pos) < 1.5 && ball.pos.y < 1.3;
        if(d < 1.15 || ballClose){
          this.slideHitCd.set(key, 0.7);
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

    // ---- GK jump + catch/deflect (high balls toward goal) ----
    for(const p of players){
      p.jumpT += dt; p.diveT += dt;
      if(p.role!=='gk' || p.stunTimer>0 || ball.ownerId>=0) continue;
      const defSign = p.team===0? -1: 1; // own goal x sign
      const hd = this.distXZ(p.pos, ball.pos);
      const towardGoal = ball.vel.x*defSign > 4;

      // --- shot prediction: dive to the side the ball is heading
      {
        const defSign2 = p.team===0? -1: 1;
        const bvx = ball.vel.x;
        if(bvx*defSign2 > 4){
          const tPlane = (defSign2*HALF_L - ball.pos.x) / bvx;
          if(tPlane > 0 && tPlane < 1.3){
            const zP = ball.pos.z + ball.vel.z*tPlane;
            const yP = ball.pos.y + ball.vel.y*tPlane - 0.5*CONFIG.ball.gravity*tPlane*tPlane;
            const hd2 = this.distXZ(p.pos, ball.pos);
            const lateral = Math.abs(zP - p.pos.z);
            if(Math.abs(zP) < CONFIG.pitch.goalWidth/2 + 0.9 && yP > -0.2 && yP < CONFIG.pitch.goalHeight + 0.7 && hd2 < 4.6 && lateral > 0.85 && p.diveT > 0.6 && p.slideTimer <= 0 && p.stunTimer <= 0){
              const rx2 = -Math.cos(p.heading), rz2 = Math.sin(p.heading);
              p.diveDir = Math.sign((zP-p.pos.z)*rz2 + (ball.pos.x-p.pos.x)*rx2) || 1;
              p.diveT = 0;
              p.vel.z += Math.sign(zP - p.pos.z) * 8.5;
              p.vel.x += Math.sign(ball.pos.x - p.pos.x) * 2;
              p.heading = headingTo(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
            }
          }
        }
        // dive catch window: extended reach point ahead of the diving body
        if(p.diveT < 0.5 && ball.ownerId < 0 && ball.pos.y > 0.15 && ball.pos.y < 2.7){
          const hl = Math.hypot(p.vel.x, p.vel.z) || 1;
          const cxp = p.pos.x + (p.vel.x/hl)*1.1, czp = p.pos.z + (p.vel.z/hl)*1.1;
          if(Math.hypot(ball.pos.x-cxp, ball.pos.z-czp) < 1.6){
            const bsx = ball.vel.length();
            if(bsx < 26){
              ball.ownerId = p.id; ball.lastTouchId = p.id;
              ev.push({type:'save', playerId:p.id});
            } else {
              const away = -defSign2;
              ball.vel.set(away*7 - ball.vel.x*0.25, Math.max(ball.vel.y*0.3, 3.5), ball.vel.z*0.3 + Math.sign(czp-p.pos.z)*3);
              this.captureCd.set(p.id, 0.45);
              ev.push({type:'save', playerId:p.id});
            }
          }
        }
      }
      if(p.jumpT>0.55 && hd<3.4 && ball.pos.y>0.85 && ball.pos.y<3.0 && towardGoal){
        p.jumpT = 0; p.heading = headingTo(ball.pos.x-p.pos.x, ball.pos.z-p.pos.z);
      }
      if(p.jumpT<0.55 && hd<1.45 && ball.pos.y>0.3 && ball.pos.y<3.0){
        const bs = ball.vel.length();
        if(bs < 24){
          ball.ownerId = p.id; ball.lastTouchId = p.id;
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
      if(owner.stunTimer>0 || this.distXZ(owner.pos,ball.pos) > 2.6){ ball.ownerId=-1; owner.hasBall=false; } // sliding owner keeps the ball at his feet
    }
    if(ball.ownerId<0 && canPlay && ball.pos.y < 1.05){
      let best: PlayerState|null=null, bestD=1e9;
      for(const p of players){
        if(p.stunTimer>0 || p.slideTimer>0) continue;
        if((this.captureCd.get(p.id)??0) > 0) continue;
        const d = this.distXZ(p.pos,ball.pos);
        if(d<bestD){ bestD=d; best=p; }
      }
      if(best && bestD < C.radius + CONFIG.ball.radius + 0.34){
        const bs = Math.hypot(ball.vel.x,ball.vel.z);
        const wasSpeed = bs;
        const prevOwner = ball.lastTouchId;
        const isGkSave = best.role==='gk' && wasSpeed > 8 && Math.abs(best.pos.x) > HALF_L-17;
        if(bs < 9.5 || isGkSave){
          ball.ownerId = best.id; ball.lastTouchId = best.id;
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
      const it = intents[owner.id];
      const f = fwdOf(owner.heading);
      const touch = it.dribble ? 0.30 : 0.55 + Math.min(0.32, owner.speed*0.028);
      const sideTouch = 0.38; // ball rides to the right foot so the chase cam can SEE it (not hidden behind the torso)
      const tx = owner.pos.x + f.x*(C.radius+CONFIG.ball.radius+touch) - f.z*sideTouch;
      const tz = owner.pos.z + f.z*(C.radius+CONFIG.ball.radius+touch) + f.x*sideTouch;
      // keep dribble point inside pitch
      const cx = clamp(tx, -HALF_L+0.3, HALF_L-0.3), cz = clamp(tz, -HALF_W+0.3, HALF_W-0.3);
      const k = 1-Math.exp(-20*dt);
      const ox=ball.pos.x, oy=ball.pos.y, oz=ball.pos.z;
      ball.pos.x += (cx-ball.pos.x)*k; ball.pos.z += (cz-ball.pos.z)*k;
      ball.pos.y += (CONFIG.ball.radius-ball.pos.y)*k;
      _v.set((ball.pos.x-ox)/dt, (ball.pos.y-oy)/dt, (ball.pos.z-oz)/dt);
      ball.vel.copy(_v);
      // owner shoves loose... n/a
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
