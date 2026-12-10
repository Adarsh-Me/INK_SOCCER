import * as THREE from 'three';
import { CONFIG, HALF_L } from '../core/config';
import type { BallState, MatchState, PlayerState, TeamId } from '../core/types';

export const ATTACK_SIGN: Record<TeamId, number> = { 0: 1, 1: -1 }; // blue attacks +X, red attacks -X

function mkPlayer(id:number, team:TeamId, role:PlayerState['role'], name:string, x:number, z:number, heading:number): PlayerState {
  return {
    id, team, role, name,
    pos: new THREE.Vector3(x,0,z), prevPos: new THREE.Vector3(x,0,z), vel: new THREE.Vector3(),
    heading, speed: 0, stamina: 100, sprintLockout: false, sinceSprint: 9, sprintBlend: 0,
    charge: 0, aimErrorOffset: 0, dribbleHoldT: 0, shieldT: 0, shieldCd: 0, boostT: 0, shieldChallenged: false, sprintLockUntil: 0, dribbleWasHeld: false, kickCooldown: 0, slideTimer: 0, slideCooldown: 0, stunTimer: 0,
    hasBall: false, kickAnim: 9, jumpT: 9, diveT: 9, diveDir: 0, slideDirX: 0, slideDirZ: 1, destX: x, destZ: z,
    wantShoot: false, wantPass: false, wantTackle: false, wantLob: false,
  };
}

/** 3v3: YOU + GK + support vs GK + chaser + support. Forward dir = (sin h, 0, cos h). */
export function createPlayers(): PlayerState[] {
  const toRight = Math.atan2(1,0); // heading +X
  const toLeft = Math.atan2(-1,0);
  return [
    mkPlayer(0,0,'player','YOU', -12, 0, toRight),
    mkPlayer(1,0,'gk','BRAM', -HALF_L+1.6, 0, toRight),
    mkPlayer(2,0,'support','NOVA', -28, -14, toRight),
    mkPlayer(3,1,'gk','KOVAC', HALF_L-1.6, 0, toLeft),
    mkPlayer(4,1,'chaser','RAZ', 12, 5, toLeft),
    mkPlayer(5,1,'support','ORIN', 28, 14, toLeft),
  ];
}
export function createBall(): BallState {
  return { pos: new THREE.Vector3(0, CONFIG.ball.radius, 0), prevPos: new THREE.Vector3(0, CONFIG.ball.radius, 0),
    vel: new THREE.Vector3(), ownerId: -1, inHands: false, lastTouchId: -1, spinAxis: new THREE.Vector3(1,0,0), spinAngle: 0 };
}
export function createMatch(): MatchState {
  return { phase:'menu', time: CONFIG.match.duration, countdownT: 0, goalT: 0, score:[0,0], scorerId:-1, scorerTeam:0, scorerName:'', lastEvent:'', kickoffTeam:0, paused:false, stats:{shots:0,passes:0,tacklesWon:0,saves:0} };
}

/** Kickoff formation. Conceding team gets the ball at centre with their chaser. */
export function resetKickoff(players: PlayerState[], ball: BallState, kickoffTeam: TeamId){
  const s0 = ATTACK_SIGN[0], s1 = ATTACK_SIGN[1];
  const place = (p:PlayerState, x:number, z:number, h:number)=>{ p.pos.set(x,0,z); p.prevPos.set(x,0,z); p.vel.set(0,0,0); p.heading=h; p.charge=0; p.slideTimer=0; p.slideCooldown=0; p.stunTimer=0; p.hasBall=false; p.kickCooldown=0; p.kickAnim=9; p.stamina=100; p.sprintLockout=false; p.jumpT=9; p.sprintBlend=0; p.diveT=9; p.diveDir=0; p.dribbleHoldT=0; p.shieldT=0; p.shieldCd=0; p.boostT=0; p.shieldChallenged=false; p.sprintLockUntil=0; p.dribbleWasHeld=false; };
  const hB = Math.atan2(s0,0), hR = Math.atan2(s1,0);
  place(players[0], -12*s0, 0, hB);
  place(players[1], -HALF_L+1.6>0? HALF_L-1.6: -HALF_L+1.6, 0, hB); // blue GK at -X: computed below directly
  players[1].pos.set(-HALF_L+1.6,0,0); players[1].prevPos.copy(players[1].pos);
  place(players[2], -28*s0, -14, hB);
  place(players[3], HALF_L-1.6, 0, hR);
  place(players[4], 9*s1*-1, 3, hR); // red chaser near centre on red side (+X side is red half? red defends +X, stands +X of centre)
  players[4].pos.set(12,0,5); players[4].prevPos.copy(players[4].pos);
  place(players[5], 28, 14, hR);
  ball.pos.set(0, CONFIG.ball.radius, 0); ball.prevPos.copy(ball.pos); ball.vel.set(0,0,0);
  ball.ownerId = kickoffTeam===0 ? 0 : 4; ball.lastTouchId = ball.ownerId; ball.inHands = false;
  players[ball.ownerId].hasBall = true;
}
