/**
 * INK STRIKER — rig contracts shared by the procedural fallback and the
 * UAL2 skinned character.
 *
 * PoseParams is the ONLY channel between the sim and the rig: the simulation
 * writes numbers in here (timers, speeds, flags), the rig turns them into
 * animation weights. No rig ever reads PlayerState directly.
 */

/** Colour + style options for one player's body. sRGB hex (0xRRGGBB). */
export interface PlayerMeshOpts {
  kit: number; shorts: number; socks: number; skin: number; hair: number;
  gk?: boolean; style?: number;
}

export interface PoseParams {
  speed01: number;              // ground speed / sprintSpeed, 0..1
  runPhase: number;             // radians; procedural cycle (fallback rig)
  sprint: boolean;
  charging: boolean;
  kickT: number;                // seconds since the kick/pass swing started (9 = none)
  sliding: boolean;
  stunned: boolean;
  celebrate: boolean;
  hasBall: boolean;
  idleT: number;                // free-running seconds (idle clip phase + facade)
  jumpT?: number;               // seconds since a jump began (9 = grounded) — every player
  sprintBlend?: number;         // 0..1 smoothed sprint ramp
  diveT?: number;               // seconds since a GK side dive began (9 = none)
  diveDir?: number;             // -1 left, +1 right (heading-relative)
  ready?: boolean;              // GK owns the goal: crouched, on the balls of his feet
  heldBall?: boolean;           // GK has the ball in hands
  dodge?: boolean;              // space-dodge (dribble shield) is live
  dodgeDir?: number;            // -1 left, +1 right (heading-relative); rig alternates when absent
  dt?: number;
  simTime?: number;             // physics-clock seconds (deterministic under simulate())

  // ---- added for the UAL2 rig (all optional: the fallback ignores them) ----
  speedMps?: number;            // ground speed in m/s
  advance?: number;             // metres travelled since the previous setPose call
  slideElapsed?: number;        // seconds into the current slide, -1 when not sliding
  stunElapsed?: number;         // seconds into the current stun, -1 when not stunned
  throwT?: number;              // seconds since the GK throw windup began, -1 when none
  throwDur?: number;            // windup seconds of that throw (when the ball leaves)
  passKick?: boolean;           // the current swing is a pass, not a shot
}

export interface PlayerRig {
  group: import('three').Group;
  setPose(p: PoseParams): void;
  setKitColor(kit: number, shorts: number, socks: number): void;
  /** Debug only: effective weight of each clip slot. */
  debugWeights?: () => Record<string, number>;
  /** Debug only: the last PoseParams this rig received. */
  debugPose?: () => Record<string, unknown>;
  /** Debug only (rig lab): world quaternion + position of a bone. */
  debugBoneWorld?: (name: string) => { q: [number, number, number, number]; p: [number, number, number] } | null;
}

/** Everything the game needs to instance a character from one GLB. */
export interface CharacterTemplate {
  scene: import('three').Group;
  clips: Map<string, import('three').AnimationClip>;
  /** model units -> metres to make the character 1.74 m tall */
  scale: number;
  /** asset-space lift so the soles sit on y = 0 */
  groundOffset: number;
  /** asset-space standing height */
  height: number;
}
