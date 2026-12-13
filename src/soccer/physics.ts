import * as THREE from 'three';
import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp, clamp01, angDiff, moveTowards, damp, smooth01 } from '../core/mathx';
import type { BallState, Intent, PlayerState } from '../core/types';

export const fwdOf = (h:number)=>({ x: Math.sin(h), z: Math.cos(h) });
export const headingTo = (dx:number, dz:number)=> Math.atan2(dx, dz);

const _desired = new THREE.Vector3();

/** Arcade character motor (Wave surf/sway lineage): accel toward a desired velocity,
 *  heading chases travel direction with speed-blended turn rate. Flat pitch — XZ only. */
export function stepPlayerMotor(p: PlayerState, it: Intent, dt: number, canPlay: boolean){
  const C = CONFIG.player;
  p.kickCooldown = Math.max(0, p.kickCooldown-dt);
  p.slideCooldown = Math.max(0, p.slideCooldown-dt);
  p.kickAnim += dt;
  p.sinceSprint += dt;

  if(p.stunTimer > 0){
    p.stunTimer -= dt;
    const k = Math.exp(-6*dt); p.vel.x*=k; p.vel.z*=k; p.vel.y = 0;
    p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt;
    p.speed = Math.hypot(p.vel.x,p.vel.z);
    clampPlayerToPitch(p, dt);
    return;
  }
  if(p.slideTimer > 0){
    p.slideTimer -= dt;
    // smooth entry: accelerate INTO the slide (no instant velocity teleport)
    const tvx = p.slideDirX*C.slideSpeed, tvz = p.slideDirZ*C.slideSpeed;
    const dvx = tvx-p.vel.x, dvz = tvz-p.vel.z;
    const dv = Math.hypot(dvx,dvz), maxDv = 34*dt;
    if(dv > 0){ const s2 = Math.min(1, maxDv/dv); p.vel.x += dvx*s2; p.vel.z += dvz*s2; }
    const k = Math.exp(-1.5*dt); p.vel.x*=k; p.vel.z*=k;
    const targetH = headingTo(p.slideDirX, p.slideDirZ);
    p.heading += clamp(angDiff(p.heading, targetH), -6*dt, 6*dt);
    p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt;
    p.speed = Math.hypot(p.vel.x,p.vel.z);
    clampPlayerToPitch(p, dt);
    return;
  }

  const moveMag = clamp(Math.hypot(it.moveX,it.moveZ), 0, 1);
  const wantSprint = canPlay && it.sprint && !it.dribble && !p.sprintLockout && p.shieldT <= 0 && p.stamina >= (p.sprintLockUntil ?? 0) && p.stamina > 1 && moveMag > 0.1;
  // smooth sprint ramp: cap eases up over ~0.45s instead of snapping to sprint speed
  p.sprintBlend = damp(p.sprintBlend, wantSprint? 1: 0, wantSprint? 2.6: (p.sprintLockout? 2.0: 4.2), dt);
  let cap: number = C.topSpeed;
  // The dodge is a slow, deliberate shuffle — never a sprint. Forcing the sprint
  // ramp down here also drops the run clip back to a jog, so the legs agree with
  // the lower speed instead of sprinting on the spot.
  if(p.shieldT > 0) p.sprintBlend = damp(p.sprintBlend, 0, 12, dt);
  if(p.shieldT > 0) cap = C.shieldSpeed; else if(p.boostT > 0) cap = C.sprintSpeed; else if(it.dribble) cap = C.dribbleSpeed; else cap = C.topSpeed + (C.sprintSpeed - C.topSpeed) * smooth01(p.sprintBlend);
  if(!canPlay) cap = 0;

  // stamina (boost drain first — shield boost burns stamina while active)

  if(wantSprint){
    p.stamina = Math.max(0, p.stamina - C.sprintDrain*dt); p.sinceSprint = 0;
    if(p.stamina <= 0.5) p.sprintLockout = true;
  } else if(p.sinceSprint > C.staminaDelay && p.boostT <= 0 && !(it.sprint && moveMag > 0.1)){ // no refill while actively sprint-driving (kills lockout pulse / infinite sprint)
    p.stamina = Math.min(100, p.stamina + (moveMag < 0.05 ? C.staminaRegen*1.5 : C.staminaRegen)*dt); // standing still refills faster
    if(p.stamina > 25) p.sprintLockout = false;
    if(p.sprintLockUntil > 0 && p.stamina >= p.sprintLockUntil) p.sprintLockUntil = 0; // spent segment refilled -> sprint unlocked
  }

  const inv = moveMag > 0.001 ? 1/Math.max(moveMag, 1e-5) : 0;
  const dx = it.moveX*inv, dz = it.moveZ*inv;
  _desired.set(dx*cap*moveMag, 0, dz*cap*moveMag);
  // accelerate toward desired (linear accel cap — snappy but weighty)
  const dvx = _desired.x - p.vel.x, dvz = _desired.z - p.vel.z;
  const dv = Math.hypot(dvx,dvz), maxDv = C.accel*dt;
  if(dv > 0){ const s = Math.min(1, maxDv/dv); p.vel.x += dvx*s; p.vel.z += dvz*s; }
  if(moveMag < 0.02){ const k = Math.exp(-C.frictionExp*dt); p.vel.x*=k; p.vel.z*=k; }
  p.pos.x += p.vel.x*dt; p.pos.z += p.vel.z*dt;
  p.speed = Math.hypot(p.vel.x,p.vel.z);

  // heading chase: movement direction wins; when idle in mouse-look, face the aim (camera forward)
  if(moveMag > 0.08){
    const target = headingTo(dx,dz);
    const frac = clamp01(p.speed / C.sprintSpeed);
    const rate = C.turnLow + (C.turnHigh-C.turnLow)*frac;
    const d = angDiff(p.heading, target);
    const maxTurn = rate*dt;
    p.heading += clamp(d, -maxTurn, maxTurn);
  } else if(it.aimYaw !== undefined && canPlay){
    const d = angDiff(p.heading, it.aimYaw);
    const maxTurn = C.turnLow * dt;
    p.heading += clamp(d, -maxTurn, maxTurn);
  }
  clampPlayerToPitch(p, dt);
}

export function clampPlayerToPitch(p: PlayerState, _dt:number){
  const C = CONFIG; const r = C.player.radius;
  const gx = HALF_L, gw2 = C.pitch.goalWidth/2;
  // allow stepping slightly into goal recess in the mouth
  const inMouth = Math.abs(p.pos.z) < gw2 && Math.abs(p.pos.x) > gx - 0.5;
  const maxX = inMouth ? gx + C.pitch.goalDepth - r : gx - r;
  if(p.pos.x >  maxX){ p.pos.x =  maxX; if(p.vel.x>0) p.vel.x = 0; }
  if(p.pos.x < -maxX){ p.pos.x = -maxX; if(p.vel.x<0) p.vel.x = 0; }
  if(p.pos.z >  HALF_W-r){ p.pos.z =  HALF_W-r; if(p.vel.z>0) p.vel.z = 0; }
  if(p.pos.z < -HALF_W+r){ p.pos.z = -HALF_W+r; if(p.vel.z<0) p.vel.z = 0; }
  p.vel.y = 0; p.pos.y = 0;
}

/** Pairwise player separation (circles). */
export function collidePlayers(players: PlayerState[]){
  const minD = 1.0; // chunky bodies: keep visible separation in contests
  for(let i=0;i<players.length;i++) for(let j=i+1;j<players.length;j++){
    const a=players[i], b=players[j];
    let dx=b.pos.x-a.pos.x, dz=b.pos.z-a.pos.z; let d=Math.hypot(dx,dz);
    if(d < 1e-4){ dx=0.01; dz=0; d=0.01; }
    if(d < minD){
      const push = (minD-d)/2; const nx=dx/d, nz=dz/d;
      const am = a.stunTimer>0? 0.2 : 1, bm = b.stunTimer>0? 0.2 : 1, tot=am+bm;
      a.pos.x -= nx*push*(am/tot)*2*0.5*2/2; a.pos.z -= nz*push*(am/tot);
      b.pos.x += nx*push*(bm/tot); b.pos.z += nz*push*(bm/tot);
      // soft velocity exchange so bodies don't tunnel through each other
      const rvx=b.vel.x-a.vel.x, rvz=b.vel.z-a.vel.z; const vn=rvx*nx+rvz*nz;
      if(vn<0){ const imp=-vn*0.4; a.vel.x-=nx*imp*0.5; a.vel.z-=nz*imp*0.5; b.vel.x+=nx*imp*0.5; b.vel.z+=nz*imp*0.5; }
    }
  }
}

export interface BallEvents { bounceVol:number; postHit:boolean; wallHit:boolean; goalTeam: 0|1|-1; crossedPlane:boolean; saved:boolean }

/** Ball rigid-body-lite: gravity, ground bounce/roll, posts/bar capsule bounces, walls, net absorb.
 *  Goal return: team that SCORED (crossing +X goal = blue scores = 0). */
export function stepBall(b: BallState, dt:number): BallEvents {
  const C = CONFIG.ball, P = CONFIG.pitch;
  const ev: BallEvents = { bounceVol:0, postHit:false, wallHit:false, goalTeam:-1, crossedPlane:false, saved:false };
  const prevX = b.pos.x;
  b.vel.y -= C.gravity*dt;
  const sp = b.vel.length();
  const dragK = Math.exp(-(C.airDragLin + C.airDragQuad*sp)*dt);
  b.vel.multiplyScalar(dragK);
  b.pos.addScaledVector(b.vel, dt);
  const r = C.radius;

  // ground
  if(b.pos.y < r){
    b.pos.y = r;
    if(b.vel.y < 0){
      const impact = -b.vel.y;
      ev.bounceVol = clamp01(impact/14);
      if(impact > 1.1){
        b.vel.y = impact*C.groundRestitution;
        b.vel.x *= C.groundTangentRetention; b.vel.z *= C.groundTangentRetention;
      } else {
        b.vel.y = 0; // roll contact: tangent retention applies per BOUNCE, not per step (would kill rolling balls at 120Hz)
      }
    }
    if(b.vel.y === 0){
      const k = Math.exp(-C.rollFrictionExp*dt); b.vel.x*=k; b.vel.z*=k;
      if(Math.hypot(b.vel.x,b.vel.z) < 0.03){ b.vel.x=0; b.vel.z=0; }
    }
  }
  const gx = HALF_L, gw2 = P.goalWidth/2, gh = P.goalHeight;
  const inMouthX = Math.abs(b.pos.x) > gx && Math.abs(b.pos.x) < gx + P.goalDepth;
  const inMouthY = b.pos.y - r < gh && Math.abs(b.pos.z) < gw2;

  // posts (vertical cylinders at x=±gx, z=±gw2)
  for(const sx of [-1,1]) for(const sz of [-1,1]){
    const px = sx*gx, pz = sz*gw2;
    if(b.pos.y - r > gh) continue;
    const dx = b.pos.x-px, dz = b.pos.z-pz; const d2 = dx*dx+dz*dz; const rr = r+0.11;
    if(d2 < rr*rr && d2 > 1e-8){
      const d = Math.sqrt(d2), nx=dx/d, nz=dz/d;
      b.pos.x = px + nx*rr; b.pos.z = pz + nz*rr;
      const vn = b.vel.x*nx + b.vel.z*nz;
      if(vn < 0){ b.vel.x -= (1+C.postRestitution)*vn*nx; b.vel.z -= (1+C.postRestitution)*vn*nz; ev.postHit = true; ev.bounceVol = Math.max(ev.bounceVol, clamp01(-vn/18)); }
    }
  }
  // crossbar (horizontal cylinder along Z at x=±gx, y=gh)
  for(const sx of [-1,1]){
    const px = sx*gx;
    const dx = b.pos.x-px, dy = b.pos.y-gh; const d2 = dx*dx+dy*dy; const rr = r+0.11;
    if(d2 < rr*rr && d2 > 1e-8 && Math.abs(b.pos.z) < gw2+0.2){
      const d=Math.sqrt(d2), nx=dx/d, ny=dy/d;
      b.pos.x = px+nx*rr; b.pos.y = gh+ny*rr;
      const vn = b.vel.x*nx + b.vel.y*ny;
      if(vn < 0){ b.vel.x -= (1+C.barRestitution)*vn*nx; b.vel.y -= (1+C.barRestitution)*vn*ny; ev.postHit = true; ev.bounceVol = Math.max(ev.bounceVol, clamp01(-vn/18)); }
    }
  }

  // goal-line crossing (scoring)
  if(prevX < gx && b.pos.x >= gx && Math.abs(b.pos.z) < gw2 && b.pos.y - r < gh) ev.goalTeam = 0;       // into red goal (+X)
  if(prevX > -gx && b.pos.x <= -gx && Math.abs(b.pos.z) < gw2 && b.pos.y - r < gh) ev.goalTeam = 1;    // into blue goal (-X)
  if(ev.goalTeam >= 0) ev.crossedPlane = true;

  // net interior absorb
  if(inMouthX && inMouthY){
    const backX = gx + P.goalDepth - r;
    if(Math.abs(b.pos.x) > backX){ b.pos.x = Math.sign(b.pos.x)*backX; b.vel.x *= -C.netDamp; }
    if(Math.abs(b.pos.z) > gw2 - r){ b.pos.z = Math.sign(b.pos.z)*(gw2-r); b.vel.z *= -C.netDamp; }
    if(b.pos.y > gh - r){ b.pos.y = gh - r; if(b.vel.y>0) b.vel.y *= -C.netDamp; }
  } else {
    // boundary walls (opening only inside mouth region)
    if(b.pos.x >  gx - r && !(Math.abs(b.pos.z) < gw2 && b.pos.y - r < gh)){ if(b.vel.x>0){ b.vel.x = -b.vel.x*P.wallBounce; ev.wallHit=true; ev.bounceVol=Math.max(ev.bounceVol,0.25);} b.pos.x = Math.min(b.pos.x, gx-r); }
    if(b.pos.x < -gx + r && !(Math.abs(b.pos.z) < gw2 && b.pos.y - r < gh)){ if(b.vel.x<0){ b.vel.x = -b.vel.x*P.wallBounce; ev.wallHit=true; ev.bounceVol=Math.max(ev.bounceVol,0.25);} b.pos.x = Math.max(b.pos.x, -gx+r); }
  }
  if(b.pos.z >  HALF_W - r){ b.pos.z =  HALF_W-r; if(b.vel.z>0){ b.vel.z=-b.vel.z*P.wallBounce; ev.wallHit=true; } }
  if(b.pos.z < -HALF_W + r){ b.pos.z = -HALF_W+r; if(b.vel.z<0){ b.vel.z=-b.vel.z*P.wallBounce; ev.wallHit=true; } }
  // hard safety
  b.pos.x = clamp(b.pos.x, -gx-P.goalDepth-r, gx+P.goalDepth+r);
  b.pos.z = clamp(b.pos.z, -HALF_W, HALF_W);
  if(b.pos.y > 40) b.vel.y = Math.min(b.vel.y, 0);
  return ev;
}
