import type { Vector3 } from 'three';
/** Shared contracts. Subsystems communicate through these structs only (Wave ARCHITECTURE rule). */

/** Unified analogue intent. Human input AND AI write exactly this. Move is in WORLD XZ,
 *  already camera-relative for the human (Input converts using camera yaw). */
export interface Intent {
  moveX: number; moveZ: number;      // -1..1 world move vector (AI + mouse-look mode)
  turn?: number;                     // BMX heading controls: -1..1 steer (right +)
  /** Raw A/D (or touch stick X) before it is rotated into camera space:
   *  -1 = A (left), +1 = D (right). The keeper's dive reads this. */
  strafe?: number;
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
  jump: boolean;                     // edge (V / d-pad up) — hop into headers and volleys
}
export const emptyIntent = (): Intent => ({ moveX:0, moveZ:0, strafe:0, sprint:false, dribble:false, kickHeld:false, kickReleased:false, pass:false, flick:false, lob:false, tackle:false, requestBall:false, jump:false });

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
  passKick: boolean;                  // the current swing is a pass (lighter animation)
  jumpT: number;                      // seconds since jump started (9 = grounded) — every player
  jumpCd: number;                     // seconds until the next jump is allowed
  diveT: number;                      // seconds since GK side-dive started (9 = idle)
  diveDir: number;                    // local side of dive: -1 left, +1 right (heading-relative)
  faceSide: number;                   // keeper facing chosen with A/D: -1 left, 0 straight, +1 right
  throwT: number;                     // seconds since the GK throw windup began (-1 = none)
  throwDur: number;                   // windup length of that throw (ball leaves at the end)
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
  player: {
    stamina: number; charge: number; charging: boolean; speedKmh: number; hasBall: boolean; slideReady: boolean;
    // Ability column (bottom-right): every value is 0..1 "how ready", so the HUD
    // can draw a reload sweep. active > 0 means the ability is live right now.
    sprintReady: number; dodgeReady: number; dodgeActive: number;
    tackleReady: number; jumpReady: number;
    // Keeper-only chips (HUMAN.role === 'keeper'): GK punch (LMB) and GK throw
    // (RMB) cooldowns, 0..1 ready. main.ts fills these; the HUD falls back to
    // "ready" when they are absent.
    punchReady: number; throwReady: number;
  };
  ball: { x: number; z: number; ownerTeam: TeamId | -1 };
  players: { x: number; z: number; team: TeamId; isYou: boolean; hasBall: boolean }[];
  cameraMode: string;
  touch: boolean;
  goalFlash: number;                  // 0..1 celebration energy
  /** True while the DOM menu owns the screen, so the canvas menu plate is skipped. */
  menuOverlay?: boolean;
  /** Settings: draw the transient control hints (default on). */
  hints?: boolean;
  /** Meta progression, shown on the menu footer: season run + daily + kit. */
  meta?: {
    seasonMatch: number; seasonLength: number; wins: number;
    dailyReady: boolean; kitName: string;
  };
}

export interface CameraCtx {
  playerPos: Vector3; playerVel: Vector3; playerHeading: number;
  ballPos: Vector3; ballVel: Vector3;
  attackDirX: number;                 // +1 blue attacks +X
  countdown?: boolean;                // true while the kickoff countdown runs
}
