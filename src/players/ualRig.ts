/**
 * INK STRIKER — UAL2 mannequin rig (Universal Animation Library 2, CC0 / Quaternius).
 *
 * The body is ual-mannequin.glb: one skinned Mannequin mesh, a 65-bone
 * `Armature` (pelvis / spine_01..03 / neck_01 / Head / clavicle+arm+hand+fingers /
 * thigh/calf/foot/ball) and 43 library clips at 30 fps.
 *
 * The Mixamo run cycle was retargeted onto THIS skeleton in Blender
 * (harness/ual/02_bake_run.py: hierarchical world-delta retarget, root motion
 * stripped, vertical bob kept, leg lengths preserved) and ships as
 * ual-locomotion.glb, so run and jog are already in this rig's bone space —
 * there is no runtime retargeting and no Mixamo skeleton in the game.
 *
 *   measurements (harness/ual/out/metrics.json):
 *     UAL / Mixamo leg length ratio      1.0910
 *     Mixamo cycle travel                2.9785 m per 0.700 s
 *     baked Run_Loop stride              3.2496 m per cycle on the 1.829 m rig
 *     baked Jog_Loop stride              73 % of the run (damped amplitudes)
 *     loop seam error                    8.6e-5 quaternion units
 *
 * Clip map (the design's table, one line each):
 *   Idle        Idle_No_Loop                                      2.500 s
 *   Jog         Jog_Loop             Mixamo run, damped down      0.700 s
 *   Run/Sprint  Run_Loop             Mixamo run, baked on UAL     0.700 s
 *   Slide       Slide_Start -> Slide_Loop -> Slide_Exit   0.833 / 2.000 / 0.500 s
 *   Stun        Hit_Knockback                                     0.833 s
 *   Recovery    LayToIdle                                         1.533 s
 *   Jump        NinjaJump_Start -> NinjaJump_Idle_Loop -> NinjaJump_Land
 *   GK Throw    OverhandThrow                                     1.333 s
 *   Kick / Pass / Celebrate: procedural bone deltas on top.
 *   GK Dive     procedural and KEYFRAMED (DIVE_DURATION): coil, launch, airborne
 *               extension, landing and a blend-out, six keys over 0.72 s.
 *   Jump: the same NinjaJump chain for EVERY player (the keeper is just the one
 *         whose leap also catches); the lift itself is procedural.
 *   Ready / Dodge: procedural deltas on top of Idle / the locomotion layer.
 *
 * Layer arithmetic: every clip contributes a weight. Override layers (stun,
 * recovery, slide, jump, throw) are damped and, if they ever overlap, scaled so
 * they never exceed 1; the locomotion layer fills exactly the remainder. three's
 * PropertyMixer blends any leftover share back toward the bind pose, so the sum
 * must be exactly 1 — `over + locoW` is that identity by construction.
 */

import {
  AnimationAction, AnimationClip, AnimationMixer, Bone, Box3, Color, Euler, Group, LoopRepeat,
  Material, Quaternion, SkinnedMesh, Vector3,
} from 'three';
import type { Camera } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from '../core/config';
import { clamp, clamp01, damp, smooth01 } from '../core/mathx';
import { createCelMaterial, setCelColor } from '../render/celMaterial';
import { buildCharacterDetail, gkKitTint, SKIN_RAMP } from './characterDetail';
import type { CharacterTemplate, PlayerMeshOpts, PlayerRig, PoseParams } from './rigTypes';

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------

/** Clip names as they appear in the two GLBs. */
const CLIP = {
  idle: 'Idle_No_Loop',
  jog: 'Jog_Loop',
  run: 'Run_Loop',
  slideStart: 'Slide_Start',
  slideLoop: 'Slide_Loop',
  slideExit: 'Slide_Exit',
  knockback: 'Hit_Knockback',
  getUp: 'LayToIdle',
  throw: 'OverhandThrow',
  jumpStart: 'NinjaJump_Start',
  jumpAir: 'NinjaJump_Idle_Loop',
  jumpLand: 'NinjaJump_Land',
} as const;

/** Stride of baked Run_Loop on the 1.829 m rig: 2.9785 m source travel x 1.0910. */
const RUN_STRIDE_ASSET = 3.2496;
/** Jog amplitudes were damped to 73 %, so it covers 73 % of the ground per cycle. */
const JOG_STRIDE_RATIO = 0.73;
/** Ceiling on locomotion cadence (cycles/s) so extreme speeds never strobe. */
const CADENCE_MAX = 2.70;

const SLIDE_START_VIS = 0.26;   // seconds the Slide_Start clip is fitted into
const SLIDE_EXIT_VIS = 0.30;    // seconds the Slide_Exit clip is fitted into
const RECOVER_TIME = 0.55;      // LayToIdle compressed into this window

// ---- jump (every player, not just the keeper) ------------------------------
// The airtime is the physical number from config: CONFIG.player.jumpAir is also
// the window the sim calls "airborne" (the jumpReach bonus and the GK catch both
// end at jumpT = jumpAir), so the visual arc has to be back on the ground exactly
// when that window closes. The lift is pose only — the body keeps its ground
// position; jumpT drives the hips.
const JUMP_AIR = CONFIG.player.jumpAir;        // 0.55 s, ground to ground
/** Peak hip lift (m). Hip +0.92 m puts the head at ~2.37 m, i.e. the ball height
 *  CONFIG.player.jumpReach is tuned for. */
const JUMP_APEX = CONFIG.player.jumpApex;      // 0.92 m
const JUMP_START_VIS = 0.30;                   // launch clip (crouch -> extend) window
const JUMP_AIR_VIS = Math.max(0.05, JUMP_AIR - JUMP_START_VIS);   // hover clip fills the rest
const JUMP_LAND_VIS = 0.40;                    // landing clip time before the layer lets go
const JUMP_TOTAL = JUMP_AIR + JUMP_LAND_VIS;   // 0.95 s — the whole chain window

// ---- GK ready stance ------------------------------------------------------
// Idle_No_Loop stands bolt upright; a keeper on his line is on the balls of his
// feet and slightly squared. Keep it small — Idle must still read underneath —
// and let the knee bend and the hip sink be one motion.
const READY_HIP = -0.22;        // rad on thigh_l/r, hip flexion (knees track forward)
const READY_KNEE = 0.46;        // rad on calf_l/r, knee bend
const READY_DROP = 0.055;       // m the hips sink (keeps the feet planted with the bend)
const READY_SPINE = 0.15;       // rad, lean over the toes
const READY_ARM_OUT = 0.30;     // rad, hands off the ribs
const READY_ARM_FWD = -0.20;    // rad, hands in front of the body
const READY_ELBOW = -0.40;      // rad, elbows soft
const READY_HEAD = -0.28;       // rad, chin up: the Idle clip looks at the floor, a keeper watches the ball

// ---- GK side dive ---------------------------------------------------------
// Q/E out of a hop is a full-stretch save, so it cannot be one static lean: the
// body has to coil, launch, hang horizontal with the leading arm punched out,
// come down on the turf and then hand the body back to the idle layer. That is
// a keyframed performance, sampled from the eight keys below and applied as
// ordinary bone deltas (the same `delta` channel as the kick and the ready
// stance), so it composes with whichever clip the mixer is playing:
//
//   u 0.00-0.14  LOAD      coil: hips sink 0.14 m, knees bend, arms wind back
//   u 0.14-0.42  LAUNCH    roll whips to 1.18 rad, lead arm punches out at 0.26,
//                          the lead leg tucks under the body, the trail leg trails
//   u 0.42-0.62  AIRBORNE  full extension: body horizontal, both arms reaching,
//                          head turned to the ball, legs straighten and spread
//   u 0.62-0.86  LAND      hips drop 0.55 m to the turf, arms fold to cushion,
//                          knees bend, and the shoulder keeps rolling
//   u 0.86-1.00  RECOVER   knees come under the body and it climbs back into a
//                          crouch; the dive weight then fades over ~0.2 s and
//                          hands the body to the idle/locomotion layer
//
// Lateral channels are authored for a RIGHT-hand dive (side = +1) and are
// multiplied by `side` where they are applied, so the left dive is the exact
// mirror; the leading/trailing arm and leg slots swap with it.
const DIVE_DURATION = 0.72;     // s, the whole performance (diveT 0 .. 0.72)
/** The key columns, as fractions of DIVE_DURATION. */
const DIVE_KU: readonly number[] = [0.00, 0.14, 0.26, 0.42, 0.62, 0.86, 0.93, 1.00];
/** Hop height of the dive (m). The body leaves the ground from the load and is
 *  back down by u = 0.75, so the landing never fights the lift. */
const DIVE_HOP = 0.24;

/**
 * The dive keys, one channel per row, one column per key:
 *   [ stand, LOAD end, PUNCH, LAUNCH end, AIRBORNE end, LAND end, TUCK, hand-back ]
 * Everything is in the character's own frame: roll/yaw are lateral (x side),
 * `drop` is metres the hips sink, `shift` is metres the hips slide toward the
 * dive side. Values are the RIGHT-hand dive; the left one mirrors them.
 *
 * TUCK is a real get-up key, not padding: the body is lying at 82 deg of roll
 * with the hips 0.55 m low, and if the torso simply un-rolled the boots would
 * sweep through the pitch (a leg only reaches the ground while the body is
 * still tipped). So the knees come under the body FIRST, the roll comes out of
 * the hips second, and only then does the body stand up.
 *
 * The last column is a crouch, NOT the standing pose: the damped dive weight
 * releases it over the next ~0.2 s, so the recovery is the authored get-up PLUS
 * the weight fade. Both are continuous, which is what keeps the hand-back to
 * the idle/locomotion layer invisible.
 */
const DIVE = {
  //                        stand  load  punch  launch  air    land  tuck  hand-back
  hipRoll:     [0.00, 0.34, 0.86, 1.18, 1.38, 1.44, 0.55, 0.06],       // rad, the body tips toward the ball
  hipPitch:    [0.00, 0.18, 0.02, -0.10, -0.16, 0.12, 0.30, 0.32],      // rad, coil -> arch -> curl in
  hipYaw:      [0.00, 0.10, 0.16, 0.20, 0.24, 0.10, 0.05, 0.02],        // rad, hips open toward the dive
  spinePitch:  [0.00, 0.22, 0.14, 0.10, 0.04, 0.30, 0.45, 0.40],        // rad, fold at the load, reach in the air
  spineRoll:   [0.00, 0.14, 0.18, 0.18, 0.16, 0.16, 0.08, 0.03],        // rad, shoulders keep rolling
  spineYaw:    [0.00, 0.12, 0.18, 0.20, 0.22, 0.08, 0.03, 0.01],        // rad
  headPitch:   [0.00, 0.08, -0.10, -0.18, -0.12, 0.14, 0.22, 0.18],     // rad, chin up to the ball
  headYaw:     [0.00, 0.10, 0.22, 0.28, 0.32, 0.22, 0.10, 0.05],        // rad, look at the ball
  headRoll:    [0.00, -0.12, -0.30, -0.45, -0.50, -0.38, -0.15, -0.06], // rad, give the body roll back
  // The arm channel that matters is leadArmZ: ~pi is "straight overhead in the
  // body's own frame", and once the torso has rolled that is exactly the
  // direction of the ball, so the reach is authored as a sweep toward pi rather
  // than as a sideways spread (a sideways spread rolls UNDER the body).
  leadArmX:    [0.00, 0.60, -0.60, -0.55, -0.75, -0.10, 0.10, 0.05],   // rad, wind back -> punch forward
  leadArmZ:    [0.00, 0.20, 2.55, 2.75, 3.05, 2.35, 0.40, 0.55],       // rad, 0.26 punch, 0.62 full reach
  leadFore:    [0.00, -0.20, -0.15, -0.12, -0.05, -1.45, -0.55, -0.40],// rad, elbow: straight when reaching
  trailArmX:   [0.00, 0.70, -0.25, -0.30, -0.45, -0.05, 0.15, 0.10],
  trailArmZ:   [0.00, 0.12, 1.85, 2.15, 2.80, 2.15, 0.35, 0.50],       // rad, tucked at the launch, opens in the air
  trailFore:   [0.00, -0.30, -0.90, -0.75, -0.50, -1.65, -0.60, -0.45],// rad, stays bent (elbow folded to the ribs)
  leadThighX:  [0.00, -0.44, -0.62, -0.72, -0.10, -0.40, -0.62, -0.58],// rad, tuck the lead leg, then extend it
  leadThighZ:  [0.00, 0.05, 0.18, 0.26, 0.36, 0.22, 0.10, 0.04],       // rad, abduct on the dive side
  leadKnee:    [0.00, 1.15, 1.30, 1.35, 0.12, 1.15, 1.30, 1.22],       // rad, knee under the body -> straight
  trailThighX: [0.00, -0.30, 0.20, 0.36, 0.10, -0.25, -0.55, -0.52],   // rad, the trail leg streams behind
  trailThighZ: [0.00, 0.03, 0.10, 0.14, 0.22, 0.12, 0.06, 0.03],
  trailKnee:   [0.00, 1.00, 0.60, 0.52, 0.20, 1.00, 1.25, 1.18],
  // Toes point in the air, then dorsiflex as the knees come under the body:
  // with the shin at h + k the boot has to give that angle back or the toe
  // sweeps through the turf while the keeper is still climbing to his feet.
  leadFoot:    [0.00, 0.08, 0.20, 0.28, 0.34, 0.10, -0.45, -0.55],     // rad
  trailFoot:   [0.00, 0.06, 0.18, 0.24, 0.30, 0.08, -0.40, -0.50],
  drop:        [0.00, 0.14, 0.05, 0.02, 0.00, 0.55, 0.24, 0.20],       // m the hips sink
  shift:       [0.00, 0.03, 0.07, 0.10, 0.14, 0.07, 0.02, 0.01],       // m the hips slide toward the dive side
} as const;

/**
 * Cubic Hermite through the dive keys. Interior tangents are the average of the
 * two neighbouring slopes, so the body whips through a key instead of stalling
 * on it, while the first and last keys keep a zero tangent: the pose leaves the
 * standing stance and arrives at the hand-back crouch with zero speed, which is
 * what makes the swap to the idle/locomotion layer invisible.
 */
function diveKey(row: readonly number[], u: number): number {
  const n = DIVE_KU.length;
  if (u <= DIVE_KU[0]) return row[0];
  if (u >= DIVE_KU[n - 1]) return row[n - 1];
  let i = 1;
  while (i < n - 1 && u > DIVE_KU[i]) i++;
  const u0 = DIVE_KU[i - 1], u1 = DIVE_KU[i];
  const span = u1 - u0;
  const t = (u - u0) / span;
  const p0 = row[i - 1], p1 = row[i];
  // Catmull-Rom style slope, zero on the two end keys.
  const slope = (k: number): number => (k <= 0 || k >= n - 1)
    ? 0
    : (row[k + 1] - row[k - 1]) / (DIVE_KU[k + 1] - DIVE_KU[k - 1]);
  const m0 = slope(i - 1) * span, m1 = slope(i) * span;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0
    + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1;
}

/**
 * The dive's own vertical arc (m above the standing hips): off the ground from
 * the load, apex at u = 0.45, grounded again by u = 0.75. Two ballistic
 * parabolas joined at the apex, so the take-off already has real upward speed
 * and the body falls into the landing instead of easing down flat.
 */
function diveHop(u: number): number {
  const takeoff = 0.14, apex = 0.45, grounded = 0.75;
  if (u <= takeoff || u >= grounded) return 0;
  const t = (u - apex) / (u < apex ? apex - takeoff : grounded - apex);
  const h = DIVE_HOP * (1 - t * t);
  return h > 0 ? h : 0;
}

// ---- space dodge ----------------------------------------------------------
// The dribble shield grants 1.2 s of invincibility; the body has to show it.
// A lateral weight shift over legs that keep cycling (the legs are NOT touched),
// so it reads on top of both the run and the kick rather than fighting them.
const DODGE_ROLL = 0.30;        // rad, hips roll about the character's forward axis
const DODGE_SHIFT = 0.10;       // m, hips slide toward the dodging side
const DODGE_DIP = 0.02;         // m the weight sinks into the lead leg
const DODGE_LEAN = 0.16;        // rad, extra spine roll on top of the hips
const DODGE_YAW = 0.10;         // rad, shoulders open toward the dodge
const DODGE_ARM_OUT = 0.55;     // rad, lead arm out from the body
const DODGE_ARM_FWD = -0.18;    // rad, lead arm slightly forward
const DODGE_TRAIL_ARM = 0.20;   // rad, trailing arm crosses in for balance
const DODGE_HEAD_ROLL = 0.60;   // fraction of the lean the neck does NOT inherit
/** OverhandThrow releases the ball here. Measured on the clip (30 fps, 40 frames):
 *  the throwing hand rises to head height and cocks back by frame 8, whips
 *  1.5 m forward between frames 8 and 12, then the pitcher's follow-through
 *  (torso collapses forward) runs to frame 24 and recovers by frame 40.
 *  Release is therefore at frame 11/40 = 0.27, not the middle of the clip. */
const THROW_RELEASE_P = 0.27;

const CHARACTER_HEIGHT_M = 1.74;

// Squad numbers in creation order (rigs 0..7 = home outfield, home GK, away
// outfield, away GK). characterDetail.ts prints them on the chest and back.
// A caller may override with opts.number / opts.captain; the first rig built
// (the human player) is the captain by default.
const SQUAD_NUMBERS = [7, 1, 4, 3, 1, 9, 5, 2];
let rigSerial = 0;

/** Bones the procedural delta layer can drive. */
const ANIMATED = [
  'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
  'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l',
  'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
  'thigh_l', 'calf_l', 'foot_l', 'ball_l',
  'thigh_r', 'calf_r', 'foot_r', 'ball_r',
] as const;

// ---------------------------------------------------------------------------
// template loading (one shared promise for all six players)
// ---------------------------------------------------------------------------

let templatePromise: Promise<CharacterTemplate | null> | null = null;

export function loadCharacterTemplate(mannequinUrl: string, locomotionUrl: string): Promise<CharacterTemplate | null> {
  if (templatePromise) return templatePromise;
  templatePromise = (async () => {
    try {
      const loader = new GLTFLoader();
      const mani = await loader.loadAsync(mannequinUrl);
      let loco: { animations: AnimationClip[] } | null = null;
      try {
        loco = await loader.loadAsync(locomotionUrl);
      } catch (e) {
        console.warn('[ualRig] locomotion GLB missing — run/jog unavailable', e);
      }
      const scene = mani.scene as Group;
      scene.updateMatrixWorld(true);
      const box = new Box3().setFromObject(scene);
      const height = Math.max(0.1, box.max.y - box.min.y);
      const clips = new Map<string, AnimationClip>();
      for (const c of mani.animations) clips.set(c.name, c);
      for (const c of loco?.animations ?? []) clips.set(c.name, c);
      const missing = Object.values(CLIP).filter((n) => !clips.has(n));
      if (missing.length) console.warn('[ualRig] clips not found:', missing.join(', '));
      console.info('[ualRig] character ready — %d clips, height %s m, stride run %s m',
        clips.size, height.toFixed(3), (RUN_STRIDE_ASSET * (CHARACTER_HEIGHT_M / height)).toFixed(3));
      return {
        scene,
        clips,
        scale: CHARACTER_HEIGHT_M / height,
        groundOffset: -box.min.y,
        height,
      };
    } catch (e) {
      console.error('[ualRig] character template load failed', e);
      return null;
    }
  })();
  return templatePromise;
}

// ---------------------------------------------------------------------------
// scratch objects (setPose must never allocate)
// ---------------------------------------------------------------------------
const _qDelta = new Quaternion();
const _qWorld = new Quaternion();
const _qIn = new Quaternion();
const _eul = new Euler();
const _v3 = new Vector3();

// ---------------------------------------------------------------------------
// detail LOD — distance-to-camera culling of the procedural detail meshes
// ---------------------------------------------------------------------------
// setPose has no camera argument and main.ts is not ours to edit, so the
// always-drawn skinned body meshes capture the camera in onBeforeRender (three
// passes the active camera to every renderable). setPose then reads that
// position; it is at most one frame stale, which the hysteresis band below
// absorbs. The details are 180 tiny rigid meshes in total, 20-30 per rig (face,
// hair, kit trim, numbers, boots): they read at showcase/chase range and are
// sub-pixel at 25 m+, so rigs beyond DETAIL_HIDE_DIST fall back to the base
// skinned body only.
// Chase framing keeps details out to ~24 m; the human (6-8 m from the camera,
// or 4.3 m in the kit showcase) is never anywhere near the threshold.
const DETAIL_HIDE_DIST = 24;
const DETAIL_SHOW_DIST = 21;
const DETAIL_HIDE_DIST2 = DETAIL_HIDE_DIST * DETAIL_HIDE_DIST;
const DETAIL_SHOW_DIST2 = DETAIL_SHOW_DIST * DETAIL_SHOW_DIST;
const _lodCam = new Vector3();
let _lodCamValid = false;
const _lodRigPos = new Vector3();
const captureLodCamera = (_renderer: unknown, _scene: unknown, camera: Camera): void => {
  _lodCam.copy(camera.position);
  _lodCamValid = true;
};

interface Slot { a: AnimationAction; d: number; w: number }

// ---------------------------------------------------------------------------
// rig
// ---------------------------------------------------------------------------

export function createUalRig(opts: PlayerMeshOpts, tpl: CharacterTemplate): PlayerRig {
  const root = new Group();
  const wrapper = new Group();
  const inner = cloneSkeleton(tpl.scene) as Group;
  inner.position.y = tpl.groundOffset;
  wrapper.scale.setScalar(tpl.scale);
  wrapper.add(inner);
  root.add(wrapper);

  // ---- bones -------------------------------------------------------------
  const bones = new Map<string, Bone>();
  inner.traverse((o) => { if ((o as Bone).isBone) bones.set(o.name, o as Bone); });
  const B = (n: string): Bone | null => bones.get(n) ?? null;

  const hips = B('pelvis');
  const spine = B('spine_03');
  const armL = B('upperarm_l'), foreL = B('lowerarm_l');
  const armR = B('upperarm_r'), foreR = B('lowerarm_r');
  const thighL = B('thigh_l'), calfL = B('calf_l'), footL = B('foot_l');
  const thighR = B('thigh_r'), calfR = B('calf_r'), footR = B('foot_r');
  const head = B('Head');
  const clavL = B('clavicle_l'), clavR = B('clavicle_r');

  // ---- rest orientations of the PARENT frames ----------------------------
  // A delta authored about the character's own axes (X = left, Y = up,
  // Z = forward) must be applied in the PARENT's frame:
  //     Q' = (R_parent^-1 * D * R_parent) * Q
  // With R_parent the parent bone's rest world rotation this is exact for any
  // clip pose, and because the axis lives in the parent's frame it follows the
  // parent's own animation (a knee bend stays a knee bend while the hip swings).
  // Using the bone's own rest frame instead leaks flexion into abduction as
  // soon as the clip poses the limb.
  inner.updateMatrixWorld(true);
  const parRestQ = new Map<Bone, Quaternion>();
  const parRestQi = new Map<Bone, Quaternion>();
  {
    const wq = new Quaternion();
    for (const n of ANIMATED) {
      const b = B(n);
      if (!b) continue;
      const p = b.parent as Bone | null;
      if (p && (p as Bone).isBone) p.getWorldQuaternion(wq);
      else wq.identity();
      parRestQ.set(b, wq.clone());
      parRestQi.set(b, wq.clone().invert());
    }
  }

  // World "up" expressed in the hips' parent frame — the clips move the pelvis
  // along its own axes, so an airborne lift has to be pushed along this vector.
  // The same frame gives the character's own RIGHT (world -X: the mannequin faces
  // +Z), so a side-step can slide the hips sideways whatever the clip is doing.
  const hipsUpLocal = new Vector3(0, 1, 0);
  const hipsRightLocal = new Vector3(-1, 0, 0);
  if (hips?.parent) {
    hips.parent.getWorldQuaternion(_qIn);
    _qIn.invert();
    hipsUpLocal.applyQuaternion(_qIn).normalize();
    hipsRightLocal.applyQuaternion(_qIn).normalize();
  }

  // ---- cel skin ----------------------------------------------------------
  // The character ships one material slot per body part (K_Skin, K_Jersey,
  // K_Shorts, K_Socks, K_Boots, K_Hair, K_Trim, K_Eyes). Each slot becomes its
  // own cel material, and the kit slots are tinted with the team colours, so a
  // dressed footballer reads as "blue team / red team" instead of one pale blob.
  // Anything unrecognised (e.g. the old bare mannequin's M_Main/M_Joints) falls
  // back to the per-player skin tone, which is exactly the old behaviour.
  const shadeHex = new Color(opts.skin).multiplyScalar(0.86).getHex();
  // Keepers wear the lime keeper kit instead of the old amber yellow that sat
  // next to the gold YOU/ball/target cues (see gkKitTint in characterDetail).
  const isGk = opts.gk === true;
  const kitHex = new Color(isGk ? gkKitTint(opts.kit) : opts.kit).getHex();
  const shortsHex = new Color(opts.shorts).getHex();
  const socksHex = new Color(opts.socks).getHex();
  const hairHex = new Color(opts.hair).getHex();
  const partColor = (name: string, fallback: number): number => {
    switch (name) {
      case 'K_Skin': return new Color(opts.skin).getHex();
      case 'K_Jersey': return kitHex;
      case 'K_Shorts': return shortsHex;
      case 'K_Socks': return socksHex;
      case 'K_Hair': return hairHex;
      case 'K_Trim': return 0xf2f2f2;
      case 'K_Boots':
      case 'K_Eyes': return 0x141018;
      default: return fallback;
    }
  };
  const kitSlots = new Set<string>();
  const kitMats = new Map<string, Material[]>();
  inner.traverse((o) => {
    const mesh = o as SkinnedMesh;
    if (!(o as { isMesh?: boolean }).isMesh) return;
    const orig: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    // The painted mannequin ships a tall "swim-cap" hair shell and two eye
    // patches buried inside it. Both are replaced by the procedural face and
    // hairstyles in characterDetail.ts, so hide those skinned meshes.
    const slot0 = (orig[0] as (Material & { name?: string }) | undefined)?.name ?? '';
    if (slot0 === 'K_Hair' || slot0 === 'K_Eyes') mesh.visible = false;
    const cel = orig.map((m, i) => {
      const src = m as Material & { color?: Color };
      const fallback = i === 0 ? opts.skin : shadeHex;
      const named = partColor(src?.name ?? '', fallback);
      // unknown slots keep whatever colour the GLB actually carried
      const color = (src?.name && src.name.startsWith('K_')) ? named
        : (src?.color ? src.color.getHex() : fallback);
      const mat = createCelMaterial({
        color,
        // Face-skin ramp for the body skin slots too, so the procedural head
        // and the neck / arms / legs shade as one material.
        ramp: src?.name === 'K_Skin' ? SKIN_RAMP : undefined,
        outlinePx: 0,
        rimStrength: 0.42,
        specStrength: i === 0 ? 0.13 : 0.11,
        specPower: 30,
      });
      if (src?.name === 'K_Jersey' || src?.name === 'K_Shorts' || src?.name === 'K_Socks') {
        kitSlots.add(src.name);
        const arr = kitMats.get(src.name) ?? [];
        arr.push(mat);
        kitMats.set(src.name, arr);
      }
      return mat;
    });
    mesh.material = (cel.length === 1 ? cel[0] : cel) as unknown as Material | Material[];
    mesh.castShadow = true;
    // A posed limb leaves the bind-pose bounds far behind during a slide or a
    // knockback; six characters is cheap to always submit.
    mesh.frustumCulled = false;
    // The always-drawn skinned body is also the LOD's camera feed: one hook on
    // each visible body mesh records where the camera is for the next setPose.
    if (mesh.visible) mesh.onBeforeRender = captureLodCamera;
  });

  // ---- procedural face / hair / kit detail ---------------------------------
  // Parented to the bones (Head, spine_03, arms, thighs, calves, feet) in the
  // GLB's bind-pose space; see characterDetail.ts for the coordinate trick.
  const rawStyle = opts.style ?? 0;
  const style = Number.isFinite(rawStyle) ? Math.max(0, Math.min(5, Math.floor(rawStyle))) : 0;
  const serial = rigSerial++;
  const detailOpts = opts as PlayerMeshOpts & { captain?: boolean; number?: number };
  const detail = buildCharacterDetail({
    opts,
    style,
    gk: opts.gk === true,
    captain: detailOpts.captain ?? serial === 0,
    number: detailOpts.number ?? SQUAD_NUMBERS[Math.min(serial, SQUAD_NUMBERS.length - 1)]!,
    bones,
    root,
    scale: tpl.scale,
    groundOffset: tpl.groundOffset,
  });

  // ---- detail LOD state ---------------------------------------------------
  // The 180 detail meshes (20-30 per rig) are the bulk of the scene's draw
  // calls. Hide them when the rig is far from the camera; show them again
  // inside the hysteresis band.
  let detailVisible = true;
  const updateDetailLod = (): void => {
    if (!_lodCamValid) return;
    root.getWorldPosition(_lodRigPos);
    const dx = _lodRigPos.x - _lodCam.x;
    const dy = _lodRigPos.y + 1.0 - _lodCam.y; // chest height, not the feet
    const dz = _lodRigPos.z - _lodCam.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (detailVisible) {
      if (d2 > DETAIL_HIDE_DIST2) { detailVisible = false; detail.setDetailVisible(false); }
    } else if (d2 < DETAIL_SHOW_DIST2) {
      detailVisible = true; detail.setDetailVisible(true);
    }
  };

  // ---- mixer + clip slots ------------------------------------------------
  let lastPose: Record<string, unknown> = {};
  const mixer = new AnimationMixer(inner);

  function slot(name: string): Slot | null {
    const clip = tpl.clips.get(name);
    if (!clip) return null;
    const a = mixer.clipAction(clip);
    a.setLoop(LoopRepeat, Infinity);
    a.clampWhenFinished = false;
    a.enabled = true;
    a.setEffectiveTimeScale(1);
    a.setEffectiveWeight(0);
    a.time = 0;
    a.play();
    return { a, d: Math.max(1e-3, clip.duration), w: 0 };
  }

  const S_idle = slot(CLIP.idle);
  const S_jog = slot(CLIP.jog);
  const S_run = slot(CLIP.run);
  const S_slideStart = slot(CLIP.slideStart);
  const S_slideLoop = slot(CLIP.slideLoop);
  const S_slideExit = slot(CLIP.slideExit);
  const S_knock = slot(CLIP.knockback);
  const S_getUp = slot(CLIP.getUp);
  const S_throw = slot(CLIP.throw);
  const S_jStart = slot(CLIP.jumpStart);
  const S_jAir = slot(CLIP.jumpAir);
  const S_jLand = slot(CLIP.jumpLand);

  /** Debug: effective weight of every clip slot (test hook for pose bugs). */
  const debugWeights = (): Record<string, number> => {
    const out: Record<string, number> = {};
    const put = (k: string, v: Slot | null) => { if (v) out[k] = +v.a.getEffectiveWeight().toFixed(3); };
    put('idle', S_idle); put('jog', S_jog); put('run', S_run);
    put('slideStart', S_slideStart); put('slideLoop', S_slideLoop); put('slideExit', S_slideExit);
    put('knock', S_knock); put('getUp', S_getUp); put('throw', S_throw);
    put('jumpStart', S_jStart); put('jumpAir', S_jAir); put('jumpLand', S_jLand);
    return out;
  };

  /** Debug: the pose params this rig last received. */
  const debugPose = (): Record<string, unknown> => lastPose;

  const STRIDE_RUN = RUN_STRIDE_ASSET * tpl.scale;
  const STRIDE_JOG = STRIDE_RUN * JOG_STRIDE_RATIO;

  const GETUP_RATE = S_getUp ? S_getUp.d / RECOVER_TIME : 1;
  const SLIDE_START_RATE = S_slideStart ? S_slideStart.d / SLIDE_START_VIS : 1;
  const SLIDE_EXIT_RATE = S_slideExit ? S_slideExit.d / SLIDE_EXIT_VIS : 1;
  const THROW_REL_T = S_throw ? S_throw.d * THROW_RELEASE_P : 0.8;

  // ---- smoothed state ----------------------------------------------------
  const S = {
    phase: 0,
    lastSim: Number.NaN,
    wasStunned: false,
    wasSliding: false,
    recoverStart: Number.NaN,
    exitStart: Number.NaN,
    chargeW: 0,
    ballW: 0,
    celebW: 0,
    diveW: 0,
    holdW: 0,
    readyW: 0,
    dodgeW: 0,
    dodgeSide: 1,     // +1 right, -1 left; flipped on every fresh dodge
    wasDodge: false,
    kickW: 0,         // smoothed "the swing owns the body" factor
    standW: 0,        // smoothed "standing still" weight for the idle-life layer
  };

  // ---- additive layers vs. three's "skip unchanged bindings" optimisation ---
  // PropertyMixer.apply() only writes a property when the blended clip value
  // differs from the value it applied last time. The procedural layers below
  // sit ON TOP of the clip pose (quaternion premultiply + hips offset), so when
  // a clip is re-sampled at an unchanged time (a paused frame, or a harness
  // `simulate()` that only renders once) the mixer leaves the modified pose in
  // place and the delta stacks every call: the GK ready-stance hip drop sank
  // the keeper through the pitch. Restore the pure clip pose of every bone the
  // deltas touch before sampling, then re-snapshot it: if the clip moves, the
  // mixer overwrites the pose anyway; if it does not, the restored pose is the
  // correct clip pose.
  const deltaBones: Bone[] = [hips, spine, head, armL, armR, foreL, foreR, thighL, thighR, calfL, calfR, footL, footR]
    .filter((b): b is Bone => b != null);
  const clipQ = deltaBones.map((b) => b.quaternion.clone());
  const clipHips = hips ? hips.position.clone() : null;

  /** Damped weight for an override slot (no side effect on the mixer). */
  function dampW(s: Slot | null, target: number, dt: number, rate: number): number {
    if (!s) return 0;
    s.w = damp(s.w, target, rate, dt);
    if (s.w < 1e-4) s.w = 0;
    return s.w;
  }
  /** Push a weight + clip time into the mixer. */
  function put(s: Slot | null, w: number, time: number): void {
    if (!s) return;
    s.a.setEffectiveWeight(w);
    if (w > 1e-4) s.a.time = clamp(time, 0, s.d - 1e-4);
  }

  /** Rotate a bone by (rx,ry,rz) about the character's own axes, scaled by w. */
  function delta(bone: Bone | null, rx: number, ry: number, rz: number, w: number): void {
    if (!bone || w <= 1e-4) return;
    const ax = rx * w, ay = ry * w, az = rz * w;
    if (Math.abs(ax) + Math.abs(ay) + Math.abs(az) < 1e-4) return;
    const R = parRestQ.get(bone);
    const Ri = parRestQi.get(bone);
    if (!R || !Ri) return;
    _eul.set(ax, ay, az, 'XYZ');          // rotation expressed in the character frame
    _qWorld.setFromEuler(_eul);
    _qDelta.copy(Ri).multiply(_qWorld).multiply(R);   // same rotation, parent frame
    bone.quaternion.premultiply(_qDelta);
  }

  function setPose(p: PoseParams): void {
    updateDetailLod();
    lastPose = { dt: p.dt, simTime: p.simTime, sliding: p.sliding, stunned: p.stunned, slideElapsed: p.slideElapsed, stunElapsed: p.stunElapsed, jumpT: p.jumpT, diveT: p.diveT, celebrate: p.celebrate, dodge: p.dodge, speed01: p.speed01 };
    const rawDt = p.dt ?? 1 / 60;
    const dt = Number.isFinite(rawDt) ? clamp(rawDt, 1e-4, 0.05) : 1 / 60;
    const simRaw = p.simTime;
    const sim = Number.isFinite(simRaw) ? (simRaw as number) : (Number.isFinite(S.lastSim) ? S.lastSim + dt : 0);
    const simDt = Number.isFinite(S.lastSim) ? clamp(sim - S.lastSim, 0, 0.5) : dt;
    S.lastSim = sim;

    const speed = Math.max(0, p.speedMps ?? p.speed01 * 11.6);

    // ---- locomotion: phase advanced by DISTANCE, so feet stay planted -----
    const moveRaw = smooth01(clamp01((speed - 0.35) / 1.30));
    const runT = smooth01(clamp01((speed - 4.40) / 2.90));
    const stride = STRIDE_JOG + (STRIDE_RUN - STRIDE_JOG) * runT;
    const adv = Math.max(0, p.advance ?? speed * Math.max(dt, simDt));
    S.phase += Math.min(adv / stride, CADENCE_MAX * Math.max(simDt, dt));
    if (S.phase >= 1) S.phase -= Math.floor(S.phase);

    // ---- slide chain: Slide_Start -> Slide_Loop -> Slide_Exit -------------
    const slideEl = p.slideElapsed ?? (p.sliding ? 0 : -1);
    const sliding = slideEl >= 0;
    if (sliding) S.exitStart = Number.NaN;
    else if (S.wasSliding) S.exitStart = sim;
    S.wasSliding = sliding;
    const exitEl = Number.isFinite(S.exitStart) ? Math.max(0, sim - S.exitStart) : -1;
    if (exitEl > SLIDE_EXIT_VIS) S.exitStart = Number.NaN;

    // ---- stun -> recovery chain ------------------------------------------
    const stunEl = p.stunElapsed ?? (p.stunned ? 0 : -1);
    const stunned = stunEl >= 0;
    if (stunned) S.recoverStart = Number.NaN;
    else if (S.wasStunned) S.recoverStart = sim;
    S.wasStunned = stunned;
    const recEl = Number.isFinite(S.recoverStart) ? Math.max(0, sim - S.recoverStart) : -1;
    if (recEl > RECOVER_TIME) S.recoverStart = Number.NaN;
    const recP = recEl >= 0 ? clamp01(recEl / RECOVER_TIME) : 0;

    // ---- jump chain (every player) ----------------------------------------
    // jumpT is the sim's clock and keeps running after the chain window, so all
    // three clip times are derived from it directly: a clip can then HOLD its
    // last frame while the layer fades out instead of snapping back to its first
    // pose on the frame the window closes.
    const jt = p.jumpT ?? 9;
    const jumping = jt >= 0 && jt < JUMP_TOTAL;

    // ---- GK throw ---------------------------------------------------------
    const thrT = p.throwT ?? -1;
    const throwing = thrT >= 0;
    const throwDur = Math.max(0.05, p.throwDur ?? 0.45);

    // ---- GK side dive clock -----------------------------------------------
    // A dive owns the body for DIVE_DURATION. This is computed before the
    // override weights because the dive takes the hop that launched it over:
    // the jump clips yield their mixer weight to it (see jumpYield below).
    const diveOn = p.diveT !== undefined && p.diveT < DIVE_DURATION && !p.stunned;
    S.diveW = damp(S.diveW, diveOn ? 1 : 0, diveOn ? 30 : 10, dt);

    // =====================================================================
    // 1. override-layer weights (damped, then normalised)
    // =====================================================================
    const wKnockRaw = dampW(S_knock, stunned ? 1 : 0, dt, stunned ? 26 : 14);
    const wGetUpRaw = dampW(S_getUp, recEl >= 0 ? 1 - smooth01(recP) : 0, dt, 20);

    let wSlideStartRaw = 0, wSlideLoopRaw = 0, wSlideExitRaw = 0;
    if (sliding) {
      wSlideStartRaw = dampW(S_slideStart, slideEl < SLIDE_START_VIS ? 1 : 0, dt, 22);
      const loopEl = slideEl - SLIDE_START_VIS;
      wSlideLoopRaw = dampW(S_slideLoop, loopEl > 0 ? 1 : 0, dt, 20);
      wSlideExitRaw = dampW(S_slideExit, 0, dt, 20);
    } else if (exitEl >= 0) {
      const k = 1 - smooth01(clamp01(exitEl / SLIDE_EXIT_VIS));
      wSlideStartRaw = dampW(S_slideStart, 0, dt, 20);
      wSlideLoopRaw = dampW(S_slideLoop, 0, dt, 20);
      wSlideExitRaw = dampW(S_slideExit, k, dt, 26);
    } else {
      wSlideStartRaw = dampW(S_slideStart, 0, dt, 20);
      wSlideLoopRaw = dampW(S_slideLoop, 0, dt, 20);
      wSlideExitRaw = dampW(S_slideExit, 0, dt, 20);
    }

    // A dive is always triggered OUT OF a hop, so the hop owns the body when it
    // starts. Unless the jump layer hands its weight over, `over` stays at 1
    // for the whole dive and the procedural dive below is multiplied by
    // dw ~ 0 — which is exactly why the old static lean never showed on screen.
    // The dive therefore takes the jump clips over as it takes the pose over.
    const jumpYield = 1 - 0.92 * S.diveW;
    let wJStartRaw = 0, wJAirRaw = 0, wJLandRaw = 0;
    if (jumping) {
      const airStart = JUMP_START_VIS;
      const landStart = JUMP_START_VIS + JUMP_AIR_VIS;
      wJStartRaw = dampW(S_jStart, jt < airStart ? 1 : 0, dt, 26) * jumpYield;
      wJAirRaw = dampW(S_jAir, jt >= airStart && jt < landStart ? 1 : 0, dt, 24) * jumpYield;
      wJLandRaw = dampW(S_jLand, jt >= landStart ? 1 : 0, dt, 26) * jumpYield;
    } else {
      wJStartRaw = dampW(S_jStart, 0, dt, 22) * jumpYield;
      wJAirRaw = dampW(S_jAir, 0, dt, 22) * jumpYield;
      wJLandRaw = dampW(S_jLand, 0, dt, 22) * jumpYield;
    }

    let wThrowRaw = 0;
    if (throwing && S_throw) {
      const t = thrT < throwDur
        ? (thrT / throwDur) * THROW_REL_T
        : THROW_REL_T + (thrT - throwDur) * 1.60;
      const fade = clamp01((S_throw.d - t) / 0.18);
      wThrowRaw = dampW(S_throw, fade, dt, 26);
    } else {
      wThrowRaw = dampW(S_throw, 0, dt, 20);
    }

    const wSlideRaw = Math.max(wSlideStartRaw, wSlideLoopRaw, wSlideExitRaw);
    const wJumpRaw = Math.max(wJStartRaw, wJAirRaw, wJLandRaw);
    let over = wKnockRaw + wGetUpRaw + wSlideRaw + wJumpRaw + wThrowRaw;
    const kOver = over > 1 ? 1 / over : 1;
    over = Math.min(1, over);

    put(S_knock, wKnockRaw * kOver, Math.max(0, stunEl));
    put(S_getUp, wGetUpRaw * kOver, Math.max(0, recEl) * GETUP_RATE);
    put(S_slideStart, wSlideStartRaw * kOver, Math.max(0, slideEl) * SLIDE_START_RATE);
    put(S_slideLoop, wSlideLoopRaw * kOver, Math.max(0, slideEl - SLIDE_START_VIS));
    put(S_slideExit, wSlideExitRaw * kOver, Math.max(0, exitEl) * SLIDE_EXIT_RATE);
    put(S_jStart, wJStartRaw * kOver, Math.max(0, jt) * (S_jStart ? S_jStart.d / JUMP_START_VIS : 1));
    put(S_jAir, wJAirRaw * kOver, (S_jAir ? S_jAir.d * 0.22 : 0) + clamp01((jt - JUMP_START_VIS) / JUMP_AIR_VIS) * (S_jAir ? S_jAir.d * 0.40 : 0));
    put(S_jLand, wJLandRaw * kOver, clamp01((jt - JUMP_START_VIS - JUMP_AIR_VIS) / JUMP_LAND_VIS) * (S_jLand ? S_jLand.d : 0));
    if (throwing && S_throw) {
      const t = thrT < throwDur ? (thrT / throwDur) * THROW_REL_T : THROW_REL_T + (thrT - throwDur) * 1.60;
      put(S_throw, wThrowRaw * kOver, t);
    } else put(S_throw, 0, 0);

    // =====================================================================
    // 2. locomotion layer fills exactly the remainder
    // =====================================================================
    const locoW = 1 - over;
    // The keeper is carried by the dive impulse, not by footfalls: let the
    // run/jog blend fall back to the idle clip while the dive owns the body, so
    // the dive is not layered on top of a sprint cycle at 10 m/s.
    const moveW = moveRaw * (1 - 0.9 * S.diveW);
    const idleW = locoW * (1 - moveW);
    const jogW = locoW * moveW * (1 - runT);
    const runW = locoW * moveW * runT;
    if (S_idle) {
      const d = S_idle.d;
      put(S_idle, idleW, d > 0.01 ? ((p.idleT % d) + d) % d : 0);
    }
    if (S_jog) put(S_jog, jogW, S.phase * S_jog.d);
    if (S_run) put(S_run, runW, S.phase * S_run.d);

    // ---- sample (times were assigned by hand, no time advance) ------------
    for (let i = 0; i < deltaBones.length; i++) deltaBones[i]!.quaternion.copy(clipQ[i]!);
    if (hips && clipHips) hips.position.copy(clipHips);
    mixer.update(0);
    for (let i = 0; i < deltaBones.length; i++) clipQ[i]!.copy(deltaBones[i]!.quaternion);
    if (hips && clipHips) clipHips.copy(hips.position);

    // =====================================================================
    // 3. airborne lift — every player's jump (clips pose, physics-free)
    // =====================================================================
    if (jumping && hips) {
      // Ballistic arc over the airtime: h = apex * 4u(1-u). It is zero at the
      // press and zero exactly when the sim's airborne window closes, so the
      // feet are back down for the landing clip that starts at jumpT = jumpAir.
      const u = clamp01(jt / JUMP_AIR);
      // The dive's own arc (diveHop) replaces this once the dive owns the body,
      // so the two never stack into a metre-and-a-half leap.
      const lift = JUMP_APEX * 4 * u * (1 - u) * jumpYield;
      if (lift > 1e-4) hips.position.addScaledVector(hipsUpLocal, lift / tpl.scale);
    }

    // =====================================================================
    // 4. procedural deltas — kick / pass / GK dive / celebrate / held ball
    //    authored about the character's own axes, over the clip pose
    // =====================================================================
    const dw = clamp01(locoW + wKnockRaw * kOver * 0.15);

    S.chargeW = damp(S.chargeW, p.charging && !(p.kickT >= 0 && p.kickT < 0.34) ? 1 : 0, 14, dt);
    S.celebW = damp(S.celebW, p.celebrate && !p.sliding && !p.stunned ? 1 : 0, 9, dt);
    S.ballW = damp(S.ballW, p.hasBall && !p.heldBall ? 1 : 0, 10, dt);
    S.holdW = damp(S.holdW, p.heldBall ? 1 : 0, 16, dt);
    // GK ready stance: on when the keeper owns the goal, fading out as soon as
    // he is asked to move, dive or throw (his clip then owns the body).
    S.readyW = damp(S.readyW, p.ready && !sliding && !stunned ? 1 : 0, p.ready ? 9 : 6, dt);
    // Space dodge: a fresh press flips the weight to the other side unless the
    // sim tells us which way it went, so a second dodge never repeats the first.
    const dodgeLive = p.dodge === true && !sliding && !stunned;
    if (dodgeLive && !S.wasDodge) {
      const dir = p.dodgeDir ?? 0;
      S.dodgeSide = dir !== 0 ? Math.sign(dir) : -S.dodgeSide;
    }
    S.wasDodge = dodgeLive;
    S.dodgeW = damp(S.dodgeW, dodgeLive ? 1 : 0, dodgeLive ? 26 : 9, dt);
    S.kickW = damp(S.kickW, p.kickT >= 0 && p.kickT < 0.34 ? 1 : 0, 30, dt);

    // Standing-idle life: the library Idle clip stares at the floor (head
    // pitched 16-38 deg down) and pins the arms to the ribs, which made the
    // menu showcase read as a lifeless mannequin. Whenever the player is
    // standing still and not in an action, lift the gaze and add a little
    // breathing sway / soft elbows so the face is visible and the pose is alive.
    const standOk = speed < 0.6 && !p.sliding && !p.stunned && !p.celebrate && !p.charging
      && !(p.kickT >= 0 && p.kickT < 0.34)
      && !(p.jumpT !== undefined && p.jumpT >= 0 && p.jumpT < JUMP_TOTAL)
      && !p.ready && !p.dodge && !p.heldBall && !throwing;
    S.standW = damp(S.standW, standOk ? 1 : 0, standOk ? 5 : 10, dt);

    // The jump layer owns the limbs during a leap, but the ball does not leave
    // the keeper's hands: the cradle rides whichever of the two owns the body
    // (loco + jump = 1), so it is already at full strength when the landing
    // frame hands the body back — no snap as the jump weight drains.
    const armW = Math.min(1, dw + wJumpRaw * kOver);

    if (dw > 0.001 || S.holdW > 0.001) {
      // -- standing idle: confident, relaxed athletic stand -----------------
      // Runs underneath everything else (standW drops to 0 as soon as the body
      // runs, kicks, slides, dives, celebrates or holds the ball).
      // The old symmetric ±0.09 arm spread matched the Idle clip's abducted
      // arms and gave the kit showcase its stiff A-pose. Now the arms hang
      // closer to the ribs, the character-left elbow bends a little more (hand
      // resting near the hip) while the right arm stays loose, and the hips are
      // quarter-turned a few degrees so the stance reads staggered/weighted
      // instead of square-on — the chest counter-rotates so he still faces you.
      const wStand = S.standW * dw;
      if (wStand > 0.001) {
        const br = Math.sin(p.idleT * 1.35);
        const sw = Math.sin(p.idleT * 0.62);
        const gl = Math.sin(p.idleT * 0.44 + 0.7);
        delta(head, -0.42 + 0.018 * br, gl * 0.11, sw * 0.035, wStand);
        delta(armL, -0.16 + 0.025 * br, 0.04, 0.015 + 0.012 * sw, wStand);
        delta(armR, 0.02 + 0.022 * br, -0.03, -0.020 - 0.010 * sw, wStand);
        delta(foreL, -0.46, 0, -0.10, wStand);
        delta(foreR, -0.14, 0, 0.05, wStand);
        delta(hips, 0, 0.055, 0.012, wStand);
        delta(spine, 0.004 + 0.012 * br, -0.035 + 0.020 * sw, -0.012 + 0.010 * sw, wStand);
      }
      // -- GK cradling the ball -------------------------------------------
      // The hands have to meet ON the ball: the Idle clip leaves them a metre
      // apart, so the upper arms swing forward and inward and the elbows fold
      // until the wrist bones sit either side of the ball. Measured on the
      // mannequin: 0.41 m apart, 1.05 m up, 0.35 m in front — exactly where the
      // sim parks the held ball (y = 1.05, 0.45 m ahead of the keeper).
      if (S.holdW > 0.001 && wThrowRaw < 0.5) {
        const w = S.holdW * armW * (1 - wThrowRaw);
        // The Idle clip does not pose the arms symmetrically, and the delta is
        // applied in the parent's frame, so the two sides are tuned separately:
        // same world pose, different numbers (measured on the mannequin).
        delta(armL, -1.10, 0, -0.25, w); delta(armR, -1.10, 0, 0.85, w);
        delta(foreL, -1.05, 0, 0, w); delta(foreR, -1.05, 0, 0, w);
        delta(head, 0.14, 0, 0, w);
      }
      // -- ball at the feet: watch the ball, keep the sprint arm swing -----
      // (the old "arms out for balance" delta shoved the hands sideways the
      // moment possession changed, which read as a twitch — the clip's own
      // arm swing is the right pose while dribbling, so only the head moves.)
      if (S.ballW > 0.001) {
        const w = S.ballW * dw;
        delta(head, 0.12, 0, 0, w);
      }
      // -- charging a shot: cock the right leg, coil the spine -------------
      if (S.chargeW > 0.001) {
        const w = S.chargeW * dw;
        delta(thighR, 0.70, 0, 0, w); delta(calfR, 0.95, 0, 0, w);
        delta(thighL, -0.18, 0, 0, w); delta(calfL, 0.28, 0, 0, w);
        delta(spine, 0.14, 0.38, 0.06, w);
        delta(armR, 0.55, 0, -0.20, w); delta(armL, -0.50, 0, 0.20, w);
        delta(foreR, -0.50, 0, 0, w); delta(foreL, -0.80, 0, 0, w);
        delta(head, -0.06, -0.30, 0, w);
      }
      // -- celebrate: arms up in a V, bouncing jog -------------------------
      if (S.celebW > 0.001) {
        const w = S.celebW * dw;
        const jog = p.idleT * 8.0;
        const sj = Math.sin(jog);
        const bj = Math.max(0, Math.sin(jog + 1.1));
        const bjr = Math.max(0, Math.sin(jog + Math.PI + 1.1));
        delta(thighL, -sj * 0.34, 0, 0, w); delta(thighR, sj * 0.34, 0, 0, w);
        delta(calfL, 0.20 + 0.50 * bj, 0, 0, w); delta(calfR, 0.20 + 0.50 * bjr, 0, 0, w);
        delta(armL, -0.10, 0, 2.35 + 0.12 * sj, w);
        delta(armR, -0.10, 0, -2.35 + 0.12 * sj, w);
        delta(foreL, -0.20, 0, 0, w); delta(foreR, -0.20, 0, 0, w);
        delta(spine, -0.10, 0, 0.05 * sj, w);
        delta(head, -0.24, 0, 0, w);
      }
      // -- GK ready stance: crouched on the balls of his feet --------------
      // Small on purpose: Idle has to stay readable underneath, so the delta is
      // a knee bend + hip sink + soft elbows rather than a second clip. It rides
      // `dw`, so a run, a leap, a dive or a throw fades it out automatically.
      const wReady = S.readyW * dw * (1 - S.diveW) * (1 - clamp01(wThrowRaw * kOver * 2));
      if (wReady > 0.001) {
        delta(thighL, READY_HIP, 0, 0.05, wReady);
        delta(thighR, READY_HIP, 0, -0.05, wReady);
        delta(calfL, READY_KNEE, 0, 0, wReady);
        delta(calfR, READY_KNEE, 0, 0, wReady);
        delta(spine, READY_SPINE, 0, 0, wReady);
        delta(armL, READY_ARM_FWD, 0, READY_ARM_OUT, wReady);
        delta(armR, READY_ARM_FWD, 0, -READY_ARM_OUT, wReady);
        delta(foreL, READY_ELBOW, 0, 0, wReady);
        delta(foreR, READY_ELBOW, 0, 0, wReady);
        delta(head, READY_HEAD, 0, 0, wReady);
        // lowering the hips with the knees is what plants the feet
        if (hips) hips.position.addScaledVector(hipsUpLocal, (-READY_DROP * wReady) / tpl.scale);
      }
      // -- space dodge: lateral weight shift over cycling legs -------------
      // Deliberately leaves the legs alone (the run cycle keeps its phase) and
      // steps aside for the swing (S.kickW), so it never fights either.
      const wDodge = S.dodgeW * dw * (1 - 0.85 * S.kickW);
      if (wDodge > 0.001) {
        const side = S.dodgeSide;
        const lead = side > 0 ? armR : armL;
        const trail = side > 0 ? armL : armR;
        delta(hips, 0, 0, side * DODGE_ROLL, wDodge);
        delta(spine, 0, side * DODGE_YAW, side * DODGE_LEAN, wDodge);
        delta(lead, DODGE_ARM_FWD, 0, -side * DODGE_ARM_OUT, wDodge);
        delta(trail, DODGE_ARM_FWD * 0.5, 0, -side * DODGE_TRAIL_ARM, wDodge);
        // eyes stay level: the neck gives back most of the torso roll
        delta(head, 0, -side * DODGE_YAW, -side * (DODGE_LEAN + DODGE_ROLL) * DODGE_HEAD_ROLL, wDodge);
        // the hips sink a little: the weight goes onto the lead leg, and the
        // trailing foot keeps contact instead of floating with the roll
        if (hips) {
          hips.position.addScaledVector(hipsRightLocal, (side * DODGE_SHIFT * wDodge) / tpl.scale);
          hips.position.addScaledVector(hipsUpLocal, (-DODGE_DIP * wDodge) / tpl.scale);
        }
      }
      // -- kick / pass swing ------------------------------------------------
      const KT = p.kickT;
      if (KT >= 0 && KT < 0.34) {
        const pass = p.passKick === true;
        const amp = pass ? 0.62 : 1;
        const swingT = pass ? 0.10 : 0.14;
        let kThigh = -1.10, kKnee = 0.05, kTorsoY = -0.46, kw = 1;
        if (KT < swingT) {
          const u = clamp01(KT / swingT);
          const e = u * u * (3 - 2 * u);
          const wind = 0.22 + 0.48 * S.chargeW;
          kThigh = wind + (-1.10 - wind) * e;
          kKnee = 0.90 + (0.05 - 0.90) * Math.min(1, u * 1.45);
          kTorsoY = 0.34 * S.chargeW + (-0.46 - 0.34 * S.chargeW) * e;
        } else {
          kw = Math.exp(-(KT - swingT) * 9);
        }
        const w = kw * amp * dw;
        delta(thighR, kThigh, 0, 0, w); delta(calfR, kKnee, 0, 0, w);
        delta(thighL, -0.22, 0, 0, w); delta(calfL, 0.32, 0, 0, w);
        delta(spine, 0.10, kTorsoY, 0, w);
        delta(armL, -0.70, 0, 0.30, w); delta(armR, 0.68, 0, -0.30, w);
        delta(foreL, -0.60, 0, 0, w); delta(foreR, -0.45, 0, 0, w);
        delta(footR, 0.32, 0, 0, w);
        delta(head, -0.10, 0.12, 0, w);
      }
      // -- GK side dive: keyed load -> launch -> extension -> land -> recover --
      // `u` is the pose clock (diveT / DIVE_DURATION). Every channel is read
      // from the DIVE table at the same u, so the body is one continuous
      // performance instead of a set of independent leans. `side` mirrors every
      // lateral channel and swaps the leading arm/leg with the trailing one.
      if (S.diveW > 0.001) {
        const side = (p.diveDir ?? 1) >= 0 ? 1 : -1;
        const u = clamp01((p.diveT ?? DIVE_DURATION) / DIVE_DURATION);
        const w = S.diveW * dw;
        const leadArm = side > 0 ? armR : armL;
        const trailArm = side > 0 ? armL : armR;
        const leadForearm = side > 0 ? foreR : foreL;
        const trailForearm = side > 0 ? foreL : foreR;
        const leadThigh = side > 0 ? thighR : thighL;
        const trailThigh = side > 0 ? thighL : thighR;
        const leadShin = side > 0 ? calfR : calfL;
        const trailShin = side > 0 ? calfL : calfR;
        const leadToe = side > 0 ? footR : footL;
        const trailToe = side > 0 ? footL : footR;

        // torso: the roll toward the ball is the spine of the whole dive
        delta(hips, diveKey(DIVE.hipPitch, u), side * diveKey(DIVE.hipYaw, u), side * diveKey(DIVE.hipRoll, u), w);
        delta(spine, diveKey(DIVE.spinePitch, u), side * diveKey(DIVE.spineYaw, u), side * diveKey(DIVE.spineRoll, u), w);
        // the head turns to the ball and gives most of the body roll back
        delta(head, diveKey(DIVE.headPitch, u), side * diveKey(DIVE.headYaw, u), side * diveKey(DIVE.headRoll, u), w);

        // arms: the leading one punches out to the ball, the trailing one is
        // tucked at the launch and opens into the reach once airborne
        delta(leadArm, diveKey(DIVE.leadArmX, u), 0, -side * diveKey(DIVE.leadArmZ, u), w);
        delta(trailArm, diveKey(DIVE.trailArmX, u), 0, side * diveKey(DIVE.trailArmZ, u), w);
        delta(leadForearm, diveKey(DIVE.leadFore, u), 0, 0, w);
        delta(trailForearm, diveKey(DIVE.trailFore, u), 0, 0, w);

        // legs: scissor at the launch (lead tucks, trail trails), then spread
        // and straighten in the air, then bend again to take the landing
        delta(leadThigh, diveKey(DIVE.leadThighX, u), 0, -side * diveKey(DIVE.leadThighZ, u), w);
        delta(trailThigh, diveKey(DIVE.trailThighX, u), 0, side * diveKey(DIVE.trailThighZ, u), w);
        delta(leadShin, diveKey(DIVE.leadKnee, u), 0, 0, w);
        delta(trailShin, diveKey(DIVE.trailKnee, u), 0, 0, w);
        delta(leadToe, diveKey(DIVE.leadFoot, u), 0, 0, w);
        delta(trailToe, diveKey(DIVE.trailFoot, u), 0, 0, w);

        // the body: a lateral slide into the dive and the vertical arc — the
        // hop off the load plus the drop to the turf. Both are pushed along the
        // rig's own up/right axes, exactly like the jump lift and the dodge.
        if (hips) {
          const sink = diveKey(DIVE.drop, u) - diveHop(u);
          if (Math.abs(sink) > 1e-4) {
            hips.position.addScaledVector(hipsUpLocal, (-sink * w) / tpl.scale);
          }
          const slide = side * diveKey(DIVE.shift, u);
          if (Math.abs(slide) > 1e-4) {
            hips.position.addScaledVector(hipsRightLocal, (slide * w) / tpl.scale);
          }
        }
      }
    }

    // ---- proportions (presentation only) ----------------------------------
    // The mannequin reads a little top-heavy and short next to the reference
    // sporty build: smaller head, broader shoulders, longer legs. The clips
    // carry scale tracks (all 1), so the mixer would undo these every frame —
    // re-apply them here after sampling. Legs are 5% longer; the hips rise by
    // the extra leg length so the feet stay planted on the turf.
    if (head) head.scale.setScalar(0.90);
    if (clavL) clavL.scale.set(1, 1.10, 1);
    if (clavR) clavR.scale.set(1, 1.10, 1);
    if (thighL) thighL.scale.set(1, 1.05, 1);
    if (thighR) thighR.scale.set(1, 1.05, 1);
    if (calfL) calfL.scale.set(1, 1.05, 1);
    if (calfR) calfR.scale.set(1, 1.05, 1);
    if (hips) hips.position.addScaledVector(hipsUpLocal, 0.0415 / tpl.scale);
  }

  function setKitColor(kit: number, shorts: number, socks: number): void {
    // With a dressed character the kit slots are real materials, so a team change
    // (or a colour swap at kickoff) retints the jersey, shorts and socks in place.
    //
    // These are cel ShaderMaterials: they carry the colour in the `uColor`
    // uniform and the shading bands in `uRamp`, NOT in a `.color` property. The
    // old `.color?.setHex()` was a silent no-op, which is why a kit change never
    // reached the pitch.
    const apply = (slotName: string, hex: number) => {
      for (const m of kitMats.get(slotName) ?? []) {
        const cel = m as unknown as { uniforms?: Record<string, unknown>; color?: Color };
        if (cel.uniforms && cel.uniforms['uColor']) setCelColor(m as never, hex);
        else cel.color?.setHex(hex);
      }
    };
    apply('K_Jersey', isGk ? gkKitTint(kit) : kit);
    apply('K_Shorts', shorts);
    apply('K_Socks', socks);
    detail.setKitColor(kit, shorts, socks);
  }

  setPose({
    speed01: 0, runPhase: 0, sprint: false, charging: false, kickT: 9,
    sliding: false, stunned: false, celebrate: false, hasBall: false, idleT: 0,
  });
  return {
    group: root,
    setPose,
    setKitColor,
    debugWeights,
    debugPose,
    // rig-lab probe: exact world rotation + head position of a bone
    debugBoneWorld: (name: string) => {
      const b = bones.get(name);
      if (!b) return null;
      root.updateMatrixWorld(true);
      b.getWorldQuaternion(_qIn);
      const w = b.getWorldPosition(_v3);
      return { q: [_qIn.x, _qIn.y, _qIn.z, _qIn.w], p: [w.x, w.y, w.z] };
    },
  };
}
