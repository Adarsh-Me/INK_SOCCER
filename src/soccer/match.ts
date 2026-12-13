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
    hasBall: false, kickAnim: 9, passKick: false, jumpT: 9, jumpCd: 0, diveT: 9, diveDir: 0, faceSide: 0, throwT: -1, throwDur: 0.45, slideDirX: 0, slideDirZ: 1, destX: x, destZ: z,
    wantShoot: false, wantPass: false, wantTackle: false, wantLob: false,
  };
}

/** 4v4 (Illegal-Soccer shape): striker in front of the two midfielders, one on
 *  each wing, keeper on the line. Blue attacks +X, red attacks -X.
 *  Ids are fixed — the capture/probe harness addresses players by id. */
export function createPlayers(): PlayerState[] {
  const toRight = Math.atan2(1,0); // heading +X
  const toLeft = Math.atan2(-1,0);
  return [
    // Blue team. Whoever the human controls is renamed "YOU" on the HUD, so the
    // name that follows you around the pitch is never a bot's.
    mkPlayer(0,0,'player','parvvvv',    -12,   0, toRight),  // striker, ball in front of him
    mkPlayer(1,0,'gk','ronny',          -HALF_L+1.6, 0, toRight),
    mkPlayer(2,0,'support','lakshayghai', -22, -13, toRight), // left wing
    mkPlayer(3,0,'support','notAdarsh',   -22,  13, toRight), // right wing
    mkPlayer(4,1,'gk','KOVAC',       HALF_L-1.6, 0, toLeft),
    mkPlayer(5,1,'chaser','RAZ',     12,   0, toLeft),    // striker
    mkPlayer(6,1,'support','ORIN',   22, -13, toLeft),
    mkPlayer(7,1,'support','VEX',    22,  13, toLeft),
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
  const place = (p:PlayerState, x:number, z:number, h:number)=>{ p.pos.set(x,0,z); p.prevPos.set(x,0,z); p.vel.set(0,0,0); p.heading=h; p.charge=0; p.slideTimer=0; p.slideCooldown=0; p.stunTimer=0; p.hasBall=false; p.kickCooldown=0; p.kickAnim=9; p.passKick=false; p.stamina=100; p.sprintLockout=false; p.jumpT=9; p.jumpCd=0; p.sprintBlend=0; p.diveT=9; p.diveDir=0; p.throwT=-1; p.throwDur=0.45; p.dribbleHoldT=0; p.shieldT=0; p.shieldCd=0; p.boostT=0; p.shieldChallenged=false; p.sprintLockUntil=0; p.dribbleWasHeld=false; };
  const hB = Math.atan2(s0,0), hR = Math.atan2(s1,0);
  // 4v4 shape: striker on the ball, two wingers behind/beside him, keeper on the line.
  const shape = (sign:number, h:number, per:PlayerState[]) => {
    per[0] && place(per[0], -12*sign, 0, h);        // striker, in front of the two mids
    per[1] && place(per[1], -HALF_L*sign + 1.6*sign * -1, 0, h); // GK — repositioned below
    per[2] && place(per[2], -22*sign, -13, h);      // left wing
    per[3] && place(per[3], -22*sign, 13, h);       // right wing
  };
  shape(s0, hB, [players[0], players[1], players[2], players[3]]);
  shape(s1, hR, [players[5], players[4], players[6], players[7]]);
  // keepers live on their own goal line
  players[1].pos.set(-HALF_L+1.6,0,0); players[1].prevPos.copy(players[1].pos);
  players[4].pos.set(HALF_L-1.6,0,0);  players[4].prevPos.copy(players[4].pos);
  ball.pos.set(0, CONFIG.ball.radius, 0); ball.prevPos.copy(ball.pos); ball.vel.set(0,0,0);
  const kicker = kickoffTeam===0 ? 0 : 5;
  ball.ownerId = kicker; ball.lastTouchId = kicker; ball.inHands = false;
  players[kicker].hasBall = true;
}
