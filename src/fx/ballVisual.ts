/**
 * INK STRIKER — ball presentation: rolling spin, bounce squash & stretch, and
 * the two ground-contact cues (soft shadow blob + possession ring).
 *
 * The ball is the most-read object in the game, so it gets the animation
 * language of a hand-drawn ball:
 *
 *   - ROLL: angular speed is tied to ground travel (ω = v / r_visual), around
 *     the horizontal axis (up × v), so the seam pattern rolls with the ball
 *     instead of sliding. Airborne it keeps tumbling around the same axis
 *     (held in the keeper's hands it slows to a gentle turn).
 *   - SQUASH & STRETCH: the physics step only says "velocity flipped upward";
 *     we turn that into a short damped half-sine — y compresses and xz spreads
 *     for ~3 frames, then it overshoots into a small vertical stretch and
 *     settles. The squash is applied along WORLD up (matrix = T · S_world · R),
 *     never the mesh's spinning local Y, and the underside stays anchored to
 *     its contact point so the ball never sinks into the snow.
 *   - GROUND CUES: the shadow blob darkens/tightens while the ball is squashed
 *     and drifts/fades with height; the gold ring expands and flashes briefly
 *     on a bounce and grows/fades with height exactly like before.
 *
 * Free of per-frame allocations (all scratch is module-level) and adds no draw
 * calls: it only drives the ball mesh, the ring and the blob that main.ts
 * already owns. The flight-path ink ribbon is owned elsewhere (fx / main).
 *
 * Usage (see the wiring note in the task report):
 *   const ballVisual = createBallVisual({ mesh: ballMesh, ring: ballRing, blob: ballBlob });
 *   // per frame, after interpolating the ball position:
 *   ballVisual.update(dt, _bp, ball.vel, CONFIG.ball.radius);
 */
import * as THREE from 'three';
import { CONFIG } from '../core/config';
import { SUN_DIR } from '../render/palette';

export interface BallVisualOptions {
  /** The ball mesh: SphereGeometry(CONFIG.ball.radius), usually scaled 1.32. */
  mesh: THREE.Mesh;
  /** Gold ground ring already in the scene (optional). Base y is preserved. */
  ring?: THREE.Mesh | null;
  /** Soft contact-shadow plane already in the scene (optional). Base y is preserved. */
  blob?: THREE.Mesh | null;
  /** Sun shadow direction on the ground (XZ). Defaults to -SUN_DIR, the same
   *  offset main.ts uses for the player and ball blobs. */
  shadowOffset?: THREE.Vector3 | null;
  /** Physics radius (m). Defaults to CONFIG.ball.radius. */
  radius?: number;
  /** Visual scale baked into the mesh. Defaults to mesh.scale.x at creation. */
  baseScale?: number;
  /** Multiplier on rolling angular speed (1 = true rolling on the visual radius). */
  spinScale?: number;
  /** Multiplier on bounce squash/stretch (1 = full, 0 = off). */
  squashStrength?: number;
}

export interface BallVisualState {
  /** Signed squash: + = compressed (y down, xz up), − = stretched. */
  squash: number;
  /** Rolling angular speed this frame (rad/s). */
  spinSpeed: number;
  /** 0..1 bounce flash driving the ring/blob. */
  pulse: number;
}

export interface BallVisual {
  /** Advance spin + squash and place the mesh, ring and blob. */
  update(dt: number, pos: THREE.Vector3, vel: THREE.Vector3, radius?: number): void;
  /** Trigger squash + ring pulse explicitly (e.g. from a 'bounce' event). */
  bounce(impact: number): void;
  /** Clear squash / spin / pulse state (call on kickoff if a fresh ball is wanted). */
  reset(): void;
  /** Read-only debug view (harness / tuning). */
  state(): BallVisualState;
}

// ── Bounce spring ─────────────────────────────────────────────────────────────
// s(t) = A · e^(−t/τ) · sin(ωt): positive = squash, negative = stretch.
const SQ_OMEGA = 34;        // rad/s — first (compression) peak at ~0.046 s
const SQ_DECAY = 0.13;      // s — stretch peak ~0.14 s, visually gone by ~0.3 s
const SQ_DUR = 0.42;        // s — hard stop for the animation
const SQ_GAIN = 0.05;       // amplitude per m/s of impact
const SQ_MAX = 0.42;        // amplitude cap — peak squash ≈ 0.29 (y ≈ 0.71, xz ≈ 1.15)
const SQ_XZ = 0.5;          // xz grows by 0.5 × squash while y shrinks 1:1 (volume-ish)
const PULSE_DECAY = 3.4;    // 1/s — ring/blob bounce flash lasts ~0.3 s

// ── Shared scratch (single-threaded, used only inside update) ─────────────────
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _rot = new THREE.Matrix4();
const _mat = new THREE.Matrix4();

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export function createBallVisual(opts: BallVisualOptions): BallVisual {
  const mesh = opts.mesh;
  const ring = opts.ring ?? null;
  const blob = opts.blob ?? null;
  const ringMat = ring ? (ring.material as THREE.MeshBasicMaterial) : null;
  const blobMat = blob ? (blob.material as THREE.MeshBasicMaterial) : null;
  const ringY = ring ? ring.position.y : 0.035;
  const blobY = blob ? blob.position.y : 0.021;

  // Shadow drift: same direction main.ts derives for the blobs.
  const shadow = new THREE.Vector3();
  if (opts.shadowOffset) shadow.copy(opts.shadowOffset);
  else shadow.set(-SUN_DIR.x, 0, -SUN_DIR.z);
  shadow.y = 0;
  if (shadow.lengthSq() < 1e-8) shadow.set(0, 0, -1);
  shadow.normalize();

  const baseScale = Math.max(0.05, opts.baseScale ?? mesh.scale.x ?? 1);
  const defaultRadius = opts.radius ?? CONFIG.ball.radius;
  const spinScale = opts.spinScale ?? 1;
  const squashStrength = opts.squashStrength ?? 1;

  // The spin lives in our own quaternion and the mesh matrix is written directly
  // so squash can act along world up while the ball spins. Local position /
  // quaternion / scale are still kept in sync for anything that inspects them.
  mesh.matrixAutoUpdate = false;
  const spinQ = new THREE.Quaternion();

  let primed = false;
  let prevVy = 0;
  let wasAir = false;
  let sqT = SQ_DUR;    // age of the current squash (SQ_DUR = idle)
  let sqAmp = 0;
  let sNow = 0;        // signed squash currently applied
  let pulse = 0;
  let spinSpeed = 0;

  /** Start a squash + ground flash from an impact speed (m/s, pre-bounce). */
  function trigger(impact: number): void {
    const v = clamp(impact, 0, 22);
    if (v < 1.05) return; // touches and soft rolls do not squash
    const amp = Math.min(SQ_MAX, v * SQ_GAIN) * squashStrength;
    if (amp > 0.008) { sqT = 0; sqAmp = amp; }
    const p = clamp(v / 10, 0.35, 1);
    if (p > pulse) pulse = p;
  }

  function update(dtIn: number, pos: THREE.Vector3, vel: THREE.Vector3, radiusIn?: number): void {
    const dt = dtIn > 0 ? (dtIn > 0.05 ? 0.05 : dtIn) : 0;
    const radius = radiusIn ?? defaultRadius;
    const visualRadius = radius * baseScale;
    // Height of the physics contact point above the ground (0 = resting).
    const hgt = pos.y - radius;
    const airNow = hgt > 0.06;

    // ── Bounce detection on the raw physics state ────────────────────────────
    // A = the velocity flipped from falling to rising near the ground (a bounce
    // we actually witnessed this frame). B = the previous frame was airborne and
    // this one is grounded with upward speed (e.g. a skipped/coarse step).
    // A kick launched from the turf has vy > 0 but was not falling, and never
    // had wasAir, so it does not squash — only ground contact does.
    if (primed) {
      const vy = vel.y;
      const e = Math.max(0.05, CONFIG.ball.groundRestitution);
      if (prevVy < -0.8 && vy > 0.15 && hgt < 0.35) {
        trigger(Math.max(-prevVy, vy / e));
      } else if (!airNow && vy > 0.6 && wasAir && prevVy <= 0.2) {
        trigger(Math.max(vy / e, -prevVy));
      }
    }
    prevVy = vel.y;
    wasAir = airNow;
    primed = true;

    // ── Squash spring ────────────────────────────────────────────────────────
    if (sqT < SQ_DUR) sqT += dt;
    if (sqAmp > 0 && sqT < SQ_DUR) {
      sNow = sqAmp * Math.exp(-sqT / SQ_DECAY) * Math.sin(SQ_OMEGA * sqT);
    } else {
      sNow = 0;
      sqAmp = 0;
    }
    sNow = clamp(sNow, -0.2, 0.36);
    const sy = 1 - sNow;
    const sxz = 1 + sNow * SQ_XZ;

    // ── Rolling spin: ω = (up × v) / r_visual = (vz, 0, −vx) / r ─────────────
    // True rolling on the VISUAL radius (the ball is drawn 1.32× the physics
    // radius), so the seams travel with the ground instead of slipping.
    const vh = Math.hypot(vel.x, vel.z);
    if (dt > 0 && vh > 0.02) {
      // Held by the keeper (ball parked at ~1.05 m) or a high lob: slow tumble.
      const airSpin = pos.y > radius + 0.55 ? 0.25 : 1;
      spinSpeed = (vh / visualRadius) * spinScale * airSpin;
      _axis.set(vel.z, 0, -vel.x).multiplyScalar(1 / vh);
      _q.setFromAxisAngle(_axis, spinSpeed * dt);
      spinQ.premultiply(_q);
      spinQ.normalize();
    } else {
      spinSpeed = 0;
    }

    // ── Mesh transform: T · S_world · R ──────────────────────────────────────
    // The underside stays at (pos.y − radius) while the ball compresses; the
    // visual centre lifts by the visual radius, as in the original static lift.
    const wxz = baseScale * sxz;
    const wy = baseScale * sy;
    const centerY = pos.y - radius + visualRadius * sy;
    mesh.position.set(pos.x, centerY, pos.z);
    mesh.quaternion.copy(spinQ);
    mesh.scale.set(wxz, wy, wxz);

    _rot.makeRotationFromQuaternion(spinQ);
    const re = _rot.elements, me = _mat.elements;
    me[0] = re[0] * wxz; me[4] = re[4] * wxz; me[8] = re[8] * wxz;
    me[1] = re[1] * wy;  me[5] = re[5] * wy;  me[9] = re[9] * wy;
    me[2] = re[2] * wxz; me[6] = re[6] * wxz; me[10] = re[10] * wxz;
    me[3] = 0; me[7] = 0; me[11] = 0;
    me[12] = pos.x; me[13] = centerY; me[14] = pos.z; me[15] = 1;
    mesh.matrix.copy(_mat);
    mesh.matrixWorldNeedsUpdate = true;

    // ── Ground cues ──────────────────────────────────────────────────────────
    if (pulse > 0) {
      pulse -= dt * PULSE_DECAY;
      if (pulse < 0) pulse = 0;
    }
    const gh = hgt > 0 ? hgt : 0;
    if (ring && ringMat) {
      ring.position.set(pos.x, ringY, pos.z);
      // Height read + a brief outward "thump" on a bounce. Deliberately smaller
      // than Fx's own impact shock ring, which owns the big bounce ripple.
      ring.scale.setScalar(1 + gh * 0.18 + pulse * 0.35);
      const baseOp = clamp(0.9 - gh * 0.1, 0.35, 0.9);
      ringMat.opacity = Math.min(1, baseOp + pulse * 0.1);
    }
    if (blob && blobMat) {
      // Shadow tracks the ball, drifts with the sun as it rises, spreads and
      // fades with height, and darkens/tightens while the ball is compressed.
      const drift = gh * 0.75;
      blob.position.set(pos.x + shadow.x * drift, blobY, pos.z + shadow.z * drift);
      const sq01 = sNow > 0 ? Math.min(1, sNow / 0.3) : 0;
      const bs = (1 + gh * 0.16) * (1 - 0.1 * sq01);
      blob.scale.set(bs, bs, 1);
      blobMat.opacity = clamp(0.55 - gh * 0.05 + 0.18 * sq01, 0.15, 0.82);
    }
  }

  return {
    update,
    bounce(impact: number): void { trigger(impact); },
    reset(): void {
      spinQ.identity();
      sqT = SQ_DUR; sqAmp = 0; sNow = 0;
      pulse = 0; spinSpeed = 0;
      prevVy = 0; wasAir = false; primed = false;
    },
    state(): BallVisualState {
      return { squash: sNow, spinSpeed, pulse };
    },
  };
}
