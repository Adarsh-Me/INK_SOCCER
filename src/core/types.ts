import type { Vector3 } from 'three';
/** Shared contracts. Subsystems communicate through these structs only (Wave ARCHITECTURE rule). */

/** Unified analogue intent. Human input AND AI write exactly this. Move is in WORLD XZ,
 *  already camera-relative for the human (Input converts using camera yaw). */
export interface Intent {
  moveX: number; moveZ: number;      // -1..1 world move vector (AI + mouse-look mode)
  turn?: number;                     // BMX heading controls: -1..1 steer (right +)
  throttle?: number;                 // BMX heading controls: -1..1 run fwd/back
  aimYaw?: number;                   // mouse-look: camera forward yaw the player should face when idle
  sprint: boolean;
  dribble: boolean;                  // tight-touch hold
  kickHeld: boolean;                 // LMB / RT held -> charge
  kickReleased: boolean;             // edge, consumed once
  pass: boolean;                     // edge
  flick: boolean;                    // edge
  lob: boolean;                      // edge
  tackle: boolean;                   // edge
  requestBall: boolean;              // edge (R)
}
export const emptyIntent = (): Intent => ({ moveX:0, moveZ:0, sprint:false, dribble:false, kickHeld:false, kickReleased:false, pass:false, flick:false, lob:false, tackle:false, requestBall:false });

export type TeamId = 0 | 1;           // 0 = blue (player, attacks +X), 1 = red (attacks -X)
export type Role = 'player' | 'gk' | 'chaser' | 'support';
export type BotStateKind = 'positioning'|'chase'|'intercept'|'dribble'|'support'|'defend'|'tackle'|'recover';
export type MatchPhase = 'menu' | 'countdown' | 'play' | 'goal' | 'finished';

export interface PlayerState {
  id: number; team: TeamId; role: Role; name: string;
  pos: Vector3; prevPos: Vector3; vel: Vector3;
  heading: number;                    // atan2 style: dir = (sin h, 0, cos h)? -> we use h = atan2(dx, dz); forward=(sin,0,cos)
  speed: number;
  stamina: number; sprintLockout: boolean; sinceSprint: number; sprintBlend: number; // 0..1 smooth sprint ramp
  charge: number;                     // 0..1 kick charge while held
  kickCooldown: number; slideTimer: number; slideCooldown: number;
  stunTimer: number;                 // >0 = prone/stunned
  hasBall: boolean;
  kickAnim: number;                   // seconds since kick swing started (for pose)
  jumpT: number;                      // seconds since GK jump started (9 = idle)
  diveT: number;                      // seconds since GK side-dive started (9 = idle)
  diveDir: number;                    // local side of dive: -1 left, +1 right (heading-relative)
  slideDirX: number; slideDirZ: number;
  destX: number; destZ: number;      // AI target (debug/probe)
  aimErrorOffset: number;           // sampled per-shot aim error (rad), set by BotBrain
  dribbleHoldT: number; shieldT: number; shieldCd: number; boostT: number; shieldChallenged: boolean; sprintLockUntil: number; dribbleWasHeld: boolean;
  wantShoot: boolean; wantPass: boolean; wantTackle: boolean; wantLob: boolean;
}

export interface BallState {
  pos: Vector3; prevPos: Vector3; vel: Vector3;
  ownerId: number;                   // -1 loose, else player id dribbling
  inHands: boolean;                 // GK caught ball in hands (immune, timed throw)
  lastTouchId: number; spinAxis: Vector3; spinAngle: number;
}

export interface MatchState {
  phase: MatchPhase;
  time: number;                       // seconds remaining in play
  countdownT: number;                 // counts down from CONFIG.match.countdown
  goalT: number;                      // celebration timer
  score: [number, number];
  scorerId: number; scorerTeam: TeamId; scorerName: string;
  lastEvent: string;
  kickoffTeam: TeamId;
  paused: boolean;
  stats: { shots: number; passes: number; tacklesWon: number; saves: number };
}

export interface HudState {
  phase: MatchPhase; time: number; countdownT: number;
  score: [number, number]; scorerName: string; lastEvent: string;
  paused: boolean; alpha: number;    // 0..1 fade
  player: { stamina: number; charge: number; charging: boolean; speedKmh: number; hasBall: boolean; slideReady: boolean };
  ball: { x: number; z: number; ownerTeam: TeamId | -1 };
  players: { x: number; z: number; team: TeamId; isYou: boolean; hasBall: boolean }[];
  cameraMode: string;
  touch: boolean;
  goalFlash: number;                  // 0..1 celebration energy
}

export interface CameraCtx {
  playerPos: Vector3; playerVel: Vector3; playerHeading: number;
  ballPos: Vector3; ballVel: Vector3;
  attackDirX: number;                 // +1 blue attacks +X
}
