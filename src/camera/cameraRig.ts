/**
 * INK STRIKER — camera rig: spring-damped chase + adaptive broadcast.
 *
 * CHASE (player follow)
 *  - Mouse-look (applyDelta) only moves the yaw/pitch TARGETS. The orbit the
 *    camera actually uses eases toward them at YAW_DAMP_K / PITCH_DAMP_K, so a
 *    flick of the mouse swings the shot round instead of teleporting it.
 *    yawValue()/pitchValue() still report the TARGETS: aim and camera-relative
 *    movement must be exact the instant the mouse moves (fixed-step physics
 *    reads them before the render even runs, e.g. under simulate()).
 *  - The camera position is a damped spring behind the player with a little
 *    velocity feed-forward, so running feels weighted without dragging.
 *  - The look point leads the player's velocity and is pulled toward the ball,
 *    so the player sits low in frame and you see where you are going / where
 *    the ball is.
 *  - Speed feel: orbiting radius stretches ~12% at full sprint and the FOV
 *    kicks a few degrees; the camera banks subtly into turns (roll from yaw
 *    rate + a little lean from sideways run). The ground clamp keeps the
 *    camera above the pitch; near the goal line the striker camera lifts to
 *    look over the net instead of clipping it.
 *  - Zoom (wheel / zoomBy / setZoom) still touches ONLY the orbit radius, and
 *    the keeper rig keeps its own base distance / range.
 *  - KEEPER: its own stance (chaseKeeper) — a low, wide camera INSIDE the goal
 *    mouth looking up-field over the keeper's shoulder. The goal net is a real
 *    mesh + roof in this build, so the old behind-goal camera looked through
 *    it; inside the mouth the net is behind/above the lens, the keeper reads
 *    big in the lower centre and the whole approach stays in the upper frame.
 *
 * BROADCAST
 *  - High side-on TV camera that pans with the ball (damped, with a small
 *    velocity lead). Adaptive framing: wide in midfield, tight near either
 *    goal / in the box, plus a small bias toward the goal mouth. Damped camera
 *    + look so the shot never jitters.
 *
 * KICKOFF INTRO — broadcast TV shot → player camera
 *  - When a match kicks off the lens opens on the broadcast view (the wide
 *    side-on TV framing of the centre circle) and glides smoothly into the
 *    player's own camera (chase, or the keeper's goal-mouth view), with a
 *    small arc over the pitch so it flows instead of sliding along a chord.
 *    Fires for every kickoff countdown: startCountdown() calls kickoff(), and
 *    the `countdown` flag on CameraCtx (set while match.phase === 'countdown')
 *    is the authoritative trigger — armed once per countdown, it starts the
 *    intro even if kickoff() or the kickoff-formation check was missed. It
 *    never fires while the menu is open (snapNext alone no longer starts it).
 *
 * Data flow for rotation stays one-way: mouse delta -> yaw/pitch targets ->
 * applied orbit (yawCur/pitchCur) -> camera position. No feedback loop.
 */
import { PerspectiveCamera, Vector3 } from 'three';
import { CONFIG, HALF_L } from '../core/config';
import { clamp, clamp01, damp, dampAngle, lerp, smooth01 } from '../core/mathx';
import type { CameraCtx } from '../core/types';

export type CameraMode = 'chase' | 'broadcast';

// ---- shared / chase geometry (spec) ----------------------------------------
const DIST = 6;
const PIVOT_HEIGHT = 1.6;
const AIM_OFFSET_Y = 0.85;
const SHOULDER = 0.35;
const SENS = 0.0022;                       // rad per pixel, both axes
const PITCH_MIN = -0.6109;                 // -35deg (looking up)
const PITCH_MAX = 1.0472;                  // +60deg (looking down)
const STRIKER_PITCH = 0.32;                // ~18deg above horizontal
const CHASE_FOV = CONFIG.render.fov;       // 58 (global FOV from CONFIG)
const FOV_RATE = 4;
const MIN_CAM_Y = 0.5;                     // never dip under the pitch

// ---- chase feel -------------------------------------------------------------
const POS_DAMP_K = 22;                     // 1/s spring on the camera position
const YAW_DAMP_K = 20;                     // 1/s ease of the applied orbit yaw
const PITCH_DAMP_K = 20;                   // 1/s ease of the applied pitch
const LOOK_DAMP_K = 8.5;                   // 1/s ease of the look point
const ROLL_DAMP_K = 6.5;                   // 1/s ease of the bank
const ROLL_GAIN = 0.03;                    // rad of bank per rad/s of orbit yaw
const ROLL_MAX = 0.055;                    // ~3.2deg cap
const ROLL_LEAN = 0.0028;                  // rad of lean per m/s of sideways run
const ROLL_LEAN_MAX = 0.038;               // strafe lean cap
const SPEED_LOW = 4.5;                     // m/s where the speed feel starts
const SPEED_HIGH = 11.6;                   // m/s full sprint (CONFIG.player.sprintSpeed)
const SPEED_DAMP_K = 3.4;                  // 1/s ease of the speed blend
const SPRINT_STRETCH = 0.12;               // +12% orbit radius at full sprint
const SPRINT_FOV_KICK = 4.5;               // +4.5deg FOV at full sprint
const FOLLOW_LEAD = 0.045;                 // s of velocity feed-forward on the spring
const LOOK_VEL_TIME = 0.20;                // s of run velocity used as look-ahead
const LOOK_VEL_FWD_MAX = 1.85;
const LOOK_VEL_FWD_MIN = -0.35;
const LOOK_VEL_LAT = 0.125;
const LOOK_VEL_LAT_MAX = 0.85;
const LOOK_BALL_FWD = 0.085;               // fraction of ball distance when ahead
const LOOK_BALL_FWD_MAX = 0.9;
const LOOK_BALL_LAT = 0.10;
const LOOK_BALL_LAT_MAX = 0.7;
const LOOK_LAT_CAP = 1.25;                 // total sideways look-ahead cap
const LOOK_FWD_CAP = 2.6;                  // total forward look-ahead cap
const LOOK_BALL_Y = 0.10;                  // look up a little for a lofted ball
const GOAL_CLEAR_X = HALF_L - 1.0;         // past here the striker camera lifts
const GOAL_CLEAR_GAIN = 1.7;               // +m height per m behind the goal line
const GOAL_CLEAR_MAX = 7.5;

// ---- zoom (wheel / keeper) --------------------------------------------------
// dist = baseDist * zoomFactor. Zoom touches ONLY this radius: the pivot, the
// shoulder offset and the look point are unchanged, so zooming never tilts,
// rolls or re-centres the shot.
const ZOOM_MIN = 0.55;          // striker: 6.0 * 0.55 = 3.3 m (tight on the shoulder)
const ZOOM_MAX = 1.9;           // striker: 6.0 * 1.9  = 11.4 m
const ZOOM_DEFAULT = 1;         // the framing each role starts on
const ZOOM_STEP = 0.1;          // zoomFactor per wheel notch
const ZOOM_STEPS_CAP = 10;      // ignore absurd deltaY bursts (trackpad spikes)
const ZOOM_DAMP_K = 8;          // 1/s ease of the effective distance (a spin never snaps)
const KEEPER_BASE_DIST = 7.5;   // keeper reads the whole approach, not the ball at their feet
const KEEPER_ZOOM_MIN = 0.8;    // keeper: 7.5 * 0.8 =  6.0 m
const KEEPER_ZOOM_MAX = 2.6;    // keeper: 7.5 * 2.6 = 19.5 m

// ---- keeper stance ----------------------------------------------------------
// The goal in this build is a real net (mesh + roof + crossbar), so the old
// eye-level camera behind the goal looked straight THROUGH the net and the
// keeper disappeared behind the roof. The keeper rig now sits INSIDE the goal
// mouth — low under the roof, in front of the back net — looking up-field over
// the keeper's shoulder with a wide lens: the keeper reads big in the lower
// centre and the whole approach + far goal stay in the upper frame. Zoom maps
// to how far back / high / wide the lens is, always kept inside the mouth.
const KEEPER_PITCH = STRIKER_PITCH; // default vertical look for the keeper lens
const KEEPER_BACK = 3.3;            // m behind the keeper at zoom 1
const KEEPER_BACK_TIGHT = 2.9;      // at zoom 0.8
const KEEPER_BACK_WIDE = 4.2;       // at zoom 2.6 (still in front of the back net)
const KEEPER_HEIGHT = 2.8;          // eye height (m) at zoom 1
const KEEPER_H_TIGHT = 2.62;
const KEEPER_H_WIDE = 3.3;          // still under the net roof (~3.9 m)
const KEEPER_MIN_H = 2.2;
const KEEPER_MAX_H = 3.45;          // stays under the net roof (~3.9 m)
const KEEPER_FOV = 62;
const KEEPER_FOV_TIGHT = 58;
const KEEPER_FOV_WIDE = 68;
const KEEPER_LOOK_AHEAD = 3.3;      // look target ahead of the keeper at zoom 1
const KEEPER_AHEAD_TIGHT = 2.23;
const KEEPER_AHEAD_WIDE = 5.25;
const KEEPER_LOOK_Y = 1.15;
const KEEPER_BALL_FWD = 0.035;      // small pull toward the ball up-field
const KEEPER_BALL_LAT = 0.18;       // look toward the ball's side...
const KEEPER_BALL_LAT_MAX = 2.0;    // ...capped so the keeper stays framed
const KEEPER_BALL_Y = 0.12;
const KEEPER_NET_CLEAR = 2.6;       // camera x >= -(HALF_L + 2.6): 0.4 m inside the back net

// ---- broadcast --------------------------------------------------------------
const BC_FOV_WIDE = 35.5;
const BC_FOV_TIGHT = 34;
const BC_Z_WIDE = 20.5;         // camera offset on the +Z side of the ball (m)
const BC_Z_TIGHT = 16.5;
const BC_H_WIDE = 11;           // camera height (m)
const BC_H_TIGHT = 9.5;
// Raised from 1.35 so the top ray clears the horizon: the broadcast frame now
// shows sky, roof and crowd above the play instead of a wall of fans over an
// empty snowfield (review 2, top issue).
const BC_LOOK_Y = 5.8;
const BC_PAN_K = 6.5;           // 1/s pan anchor follow
const BC_POS_K = 6.5;           // 1/s camera position follow
const BC_LOOK_K = 9;            // 1/s look point follow
const BC_GOAL_NEAR = 27;        // |ball.x| where the tight framing starts
const BC_GOAL_FAR = 58;         // |ball.x| where the tight framing is full
const BC_LEAD_X = 0.26;         // s of ball velocity used to anticipate the play
const BC_LEAD_X_MAX = 5.5;
const BC_LEAD_Z = 0.16;
const BC_LEAD_Z_MAX = 3.0;
const BC_GOAL_BIAS_X = 2.4;     // look a little toward the goal mouth when near it
const BC_GOAL_BIAS_Z = 0.22;
const BC_CAM_Z_MIN = -16;       // keep the camera over / around the pitch
const BC_CAM_Z_MAX = 52;

// ---- kickoff intro: broadcast TV shot -> player camera ----------------------
const INTRO_DUR = 1.65;          // seconds for the whole broadcast -> chase move
const INTRO_ARC_H = 0.9;         // extra metres of height at the middle of the glide
const INTRO_KEEPER_ARC_H = 3.4;  // keeper: lift over the crossbar on the way in

// Kickoff formation spots (see resetKickoff() in soccer/match.ts): blue striker
// at (-12, 0), blue keeper at (-HALF_L + 1.6, 0), ball on the centre mark.
const KICKOFF_STRIKER_X = -12;
const KICKOFF_KEEPER_X = -(HALF_L - 1.6);
const KICKOFF_SPOT_R = 2.4;
const KICKOFF_BALL_R = 1.6;
const KICKOFF_STILL = 0.8;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const _introLook = new Vector3();

export class CameraRig {
  mode: CameraMode = 'chase';
  readonly camera: PerspectiveCamera;
  mouseLook = false;

  // plain input state — the ONLY source of camera rotation
  private yaw = -Math.PI / 2;   // target orbit yaw (behind player at kickoff; player faces +X)
  private pitch = STRIKER_PITCH; // target pitch (~18deg above horizontal)

  // applied orbit rotation (eased toward the targets; a snap lands on them)
  private yawCur = -Math.PI / 2;
  private pitchCur = STRIKER_PITCH;

  // zoom state — the ONLY thing that changes the shot's zoom radius
  private _zoom = ZOOM_DEFAULT; // target multiplier, clamped to the role's range
  private _dist = DIST;         // effective zoom distance (m) this frame, eased
  private baseDist = DIST;      // 6 m striker / 7.5 m keeper
  private zoomMin = ZOOM_MIN;
  private zoomMax = ZOOM_MAX;
  private keeperMode = false;
  // per-role vertical-look memory: mouse-look pitch is kept separately per role
  private strikerPitch = STRIKER_PITCH;
  private keeperPitch = KEEPER_PITCH;

  // spring state (preallocated — update() allocates nothing)
  private posSmooth = new Vector3();
  private lookPoint = new Vector3();
  private desiredPos = new Vector3();
  private desiredLook = new Vector3();
  private snapNext = true;
  private roll = 0;
  private prevYawUsed = -Math.PI / 2;
  private speedBlend = 0;       // 0..1 sprint blend for stretch + FOV kick
  private bcX = 0;
  private bcZ = 0;
  private bcInitDone = false;

  // kickoff intro (broadcast shot -> player camera)
  private swoopT = -1;          // elapsed seconds, -1 = inactive (name kept: cam-check reads it)
  private swoopQueued = false;  // explicit kickoff() request for the next update
  private countdownIntroArmed = false; // intro already triggered for this countdown
  private introHasFrom = false; // broadcast start pose captured for this intro
  private introFromPos = new Vector3();
  private introFromLook = new Vector3();
  private introFromFov = BC_FOV_WIDE;

  constructor(camera: PerspectiveCamera) {
    this.camera = camera;
    this.posSmooth.copy(camera.position);
    this.lookPoint.set(0, 1, 0);
    this.bcInitDone = false;
  }

  toggleMode(): void { this.setMode(this.mode === 'chase' ? 'broadcast' : 'chase'); }
  setMode(m: CameraMode): void {
    if (m === this.mode) return;
    this.mode = m;
    // a mode switch is a shot change: don't carry a half-played kickoff intro over
    this.swoopT = -1;
    this.swoopQueued = false;
    this.introHasFrom = false;
    if (m === 'broadcast') this.bcInitDone = false;   // pan anchor re-seats on the ball
  }

  /** Current zoom multiplier (1 = the active role's default framing). */
  get zoomFactor(): number { return this._zoom; }
  /** Zoom-eased base distance in metres (before the sprint stretch / keeper stance). */
  get dist(): number { return this._dist; }
  /** Distance the zoom is currently easing toward (metres). */
  get distTarget(): number { return this.baseDist * this._zoom; }

  /** Wheel notches -> zoom. Positive = zoom IN. Clamped, then eased at ZOOM_DAMP_K. */
  zoomBy(steps: number): void {
    if (!Number.isFinite(steps)) return;
    this.setZoom(this._zoom + clamp(steps, -ZOOM_STEPS_CAP, ZOOM_STEPS_CAP) * ZOOM_STEP);
  }
  /** Absolute zoom (1 = default framing). Clamped to the active role's range. */
  setZoom(f: number): void {
    if (Number.isFinite(f)) this._zoom = clamp(f, this.zoomMin, this.zoomMax);
  }
  getZoom(): number { return this._zoom; }

  /**
   * Keeper rig: 7.5 m base and a range that reaches much further out
   * (0.8..2.6 => 6.0..19.5 m), because the keeper reads the whole approach
   * rather than the ball at their feet. Leaving it restores striker defaults.
   * The keeper also gets its own stance (see chaseKeeper): low inside the goal
   * mouth looking up-field, so the view is not blocked by the goal net.
   */
  setKeeperMode(on: boolean): void {
    if (on === this.keeperMode) return;
    this.keeperMode = on;
    this.baseDist = on ? KEEPER_BASE_DIST : DIST;
    this.zoomMin = on ? KEEPER_ZOOM_MIN : ZOOM_MIN;
    this.zoomMax = on ? KEEPER_ZOOM_MAX : ZOOM_MAX;
    this._zoom = ZOOM_DEFAULT;   // the new role always starts on its own default
    // remember the pitch each role was last looking at, restore the other's
    if (on) { this.strikerPitch = this.pitch; this.pitch = this.keeperPitch; }
    else { this.keeperPitch = this.pitch; this.pitch = this.strikerPitch; }
  }
  getKeeperMode(): boolean { return this.keeperMode; }

  /** Mouse delta -> yaw/pitch targets. NOT multiplied by dt. Spikes >200px ignored per axis. */
  applyDelta(dxPx: number, dyPx: number): void {
    if (Math.abs(dxPx) <= 200) this.yaw = wrapAngle(this.yaw - dxPx * SENS);
    if (Math.abs(dyPx) <= 200) this.pitch = clamp(this.pitch + dyPx * SENS, PITCH_MIN, PITCH_MAX);
  }

  /**
   * Aim / movement yaw. This is the mouse TARGET (not the eased orbit) so a
   * kick or camera-relative step is exact the moment the mouse moves, even
   * before the render pass has swung the camera round. Broadcast looks -Z => 0.
   */
  yawValue(): number { return this.mode === 'broadcast' ? 0 : this.yaw; }
  pitchValue(): number { return this.pitch; }

  /**
   * Next update() cuts straight to the desired pose (kickoff/teleports). Also
   * ends any swoop in progress; if this cut lands on the kickoff formation the
   * kickoff swoop starts automatically (see update()).
   */
  snap(): void {
    this.snapNext = true;
    this._dist = this.distTarget;   // a cut must not fly in from the old zoom
    this.yawCur = this.yaw;
    this.pitchCur = this.pitch;
    this.roll = 0;
    this.prevYawUsed = this.yaw;
    this.swoopT = -1;
    this.introHasFrom = false;
    this.bcInitDone = false;
  }

  /**
   * Start the kickoff swoop on the next update: ~1 s ease from a wider, higher,
   * slightly side-on angle into the normal framing. startCountdown() calls it
   * right after snap(); a snap() into the kickoff formation also triggers the
   * same swoop on its own, so the call is a convenience (and a clear intent).
   * Either way the swoop only fires if the scene still IS a kickoff on the next
   * update — ball on the centre mark, human on their kickoff spot, both still —
   * so a harness that teleports players/ball away before the first frame never
   * gets a swoop it did not ask for.
   */
  kickoff(): void {
    this.swoopQueued = true;
    this.snapNext = true;
    this._dist = this.distTarget;
  }

  update(dt: number, ctx: CameraCtx): void {
    const step = dt > 0 ? Math.min(dt, 0.1) : 0;

    // Kickoff intro trigger. startCountdown() calls kickoff() right after it
    // resets the sides, so the explicit request is the normal path; it only
    // fires while the scene still IS a kickoff (harness teleports drop it).
    if (this.swoopQueued) {
      this.swoopQueued = false;
      // Broadcast mode already IS the TV shot — nothing to glide from.
      if (this.mode === 'chase' && this.kickoffFormation(ctx)) this.startSwoop();
    }
    // The countdown flag is the authoritative trigger: whenever a kickoff
    // countdown is running in chase mode the intro MUST play. If kickoff() was
    // missed or the formation check above said no (e.g. the first frame after
    // the menu click saw a slightly drifted ball), this fallback starts it, so
    // match start can never cut straight to the chase view. Armed once per
    // countdown so an intro that has finished does not restart.
    if (ctx.countdown && this.mode === 'chase') {
      if (!this.countdownIntroArmed) {
        this.countdownIntroArmed = true;
        if (this.swoopT < 0) this.startSwoop();
      }
    } else {
      this.countdownIntroArmed = false;
    }

    // Kickoff intro: the lens opens on the broadcast TV shot (captured on the
    // first frame) and glides to the player camera. swoopT counts 0 → INTRO_DUR;
    // introK is a 0..1 blend (0 = broadcast pose, 1 = normal player pose).
    let introActive = false;
    let introK = 0;
    if (this.swoopT >= 0) {
      introActive = true;
      if (!this.introHasFrom) this.captureIntroFrom(ctx);
      const u = clamp01(this.swoopT / INTRO_DUR);
      // Ease-out: the lens is already sweeping in while "3" is on screen (a
      // slow-start ease read as "camera did not move at match start"), then
      // settles softly onto the player framing.
      introK = 1 - Math.pow(1 - u, 2.4);
      this.swoopT += step;
      if (this.swoopT >= INTRO_DUR) this.swoopT = -1;
    }

    // Zoom: eased in ONE place, so the chase offset always sees a settled radius.
    // A snap lands on the target immediately (no kickoff fly-in from the old zoom).
    if (this.snapNext) this._dist = this.distTarget;
    else this._dist = damp(this._dist, this.distTarget, ZOOM_DAMP_K, step);

    let targetFov: number;
    if (this.mode === 'broadcast') targetFov = this.updateBroadcast(ctx, step);
    else targetFov = this.updateChase(ctx, step);

    const fovBefore = this.camera.fov;
    let camFov = this.snapNext ? targetFov : damp(this.camera.fov, targetFov, FOV_RATE, step);

    if (introActive) {
      // Blend the broadcast start pose → the live player pose. A small arc over
      // the glide keeps the move flowing; the keeper path lifts higher so it
      // clears the crossbar on the way into the goal mouth.
      const arc = Math.sin(Math.PI * introK) * (this.keeperMode ? INTRO_KEEPER_ARC_H : INTRO_ARC_H);
      this.camera.position.set(
        lerp(this.introFromPos.x, this.posSmooth.x, introK),
        Math.max(MIN_CAM_Y, lerp(this.introFromPos.y, this.posSmooth.y, introK) + arc),
        lerp(this.introFromPos.z, this.posSmooth.z, introK),
      );
      _introLook.lerpVectors(this.introFromLook, this.lookPoint, introK);
      this.camera.lookAt(_introLook);
      camFov = lerp(this.introFromFov, targetFov, introK);
    } else {
      this.camera.position.copy(this.posSmooth);
      if (this.camera.position.y < MIN_CAM_Y) this.camera.position.y = MIN_CAM_Y;
      this.camera.lookAt(this.lookPoint);
    }
    this.camera.fov = camFov;
    if (Math.abs(camFov - fovBefore) > 1e-4) this.camera.updateProjectionMatrix();

    // subtle bank into turns (chase only; rotateZ happens in camera space so
    // the aim direction / position probe are untouched)
    if (this.mode === 'chase' && !introActive && Math.abs(this.roll) > 1e-5) this.camera.rotateZ(this.roll);
    this.snapNext = false;
  }

  // ---------------------------------------------------------------------------
  // CHASE
  // ---------------------------------------------------------------------------
  private updateChase(ctx: CameraCtx, dt: number): number {
    const snap = this.snapNext;

    // 1) applied orbit rotation chases the mouse targets
    if (snap) {
      this.yawCur = this.yaw;
      this.pitchCur = this.pitch;
    } else {
      this.yawCur = dampAngle(this.yawCur, this.yaw, YAW_DAMP_K, dt);
      this.pitchCur = damp(this.pitchCur, this.pitch, PITCH_DAMP_K, dt);
    }

    // 2) velocity read + speed blend (0 jogging .. 1 full sprint)
    const vx = ctx.playerVel.x, vz = ctx.playerVel.z;
    const speed = Math.hypot(vx, vz);
    const sprintTarget = clamp01((speed - SPEED_LOW) / (SPEED_HIGH - SPEED_LOW));
    this.speedBlend = snap ? sprintTarget : damp(this.speedBlend, sprintTarget, SPEED_DAMP_K, dt);
    const sprint = this.speedBlend;

    // 3) target pose + FOV: keeper stance or striker orbit
    const targetFov = this.keeperMode
      ? this.chaseKeeper(ctx, dt, snap)
      : this.chaseStriker(ctx, dt, snap, sprint);

    // 4) bank subtly into turns: orbit yaw rate + a little lean from strafing
    const yawOrbit = this.yawCur;
    if (snap) {
      this.roll = 0;
      this.prevYawUsed = yawOrbit;
    } else {
      const rate = dt > 1e-4 ? (yawOrbit - this.prevYawUsed) / dt : 0;
      this.prevYawUsed = yawOrbit;
      const rtx = Math.cos(this.yawCur), rtz = -Math.sin(this.yawCur);
      const latVel = vx * rtx + vz * rtz;
      const bank = clamp(rate * ROLL_GAIN, -ROLL_MAX, ROLL_MAX);
      const lean = this.keeperMode ? 0 : clamp(-latVel * ROLL_LEAN, -ROLL_LEAN_MAX, ROLL_LEAN_MAX);
      const rollTarget = clamp(bank + lean, -ROLL_MAX, ROLL_MAX);
      this.roll = damp(this.roll, rollTarget, ROLL_DAMP_K, dt);
    }
    return targetFov;
  }

  /** Striker chase: spring orbit behind the player, lead-the-run look, speed stretch. */
  private chaseStriker(ctx: CameraCtx, dt: number, snap: boolean, sprint: number): number {
    const vx = ctx.playerVel.x, vz = ctx.playerVel.z;

    // orbit radius: zoom distance, speed stretch
    const d = this._dist * (1 + SPRINT_STRETCH * sprint);
    const cp = Math.cos(this.pitchCur), sp = Math.sin(this.pitchCur);
    const sy = Math.sin(this.yawCur), cy = Math.cos(this.yawCur);
    // right = (cos yaw, 0, -sin yaw), behind = (sin yaw, 0, cos yaw)
    const rx = cy, rz = -sy;

    // damped spring follow: player position + velocity feed-forward
    const targetX = ctx.playerPos.x + vx * FOLLOW_LEAD;
    const targetZ = ctx.playerPos.z + vz * FOLLOW_LEAD;
    const pivotY = ctx.playerPos.y + PIVOT_HEIGHT;
    this.desiredPos.set(
      targetX + sy * cp * d + rx * SHOULDER,
      pivotY + sp * d,
      targetZ + cy * cp * d + rz * SHOULDER,
    );
    // if the orbit would sit behind the goal frame (player on the goal line
    // with their back to the pitch), lift the camera so it looks over the net
    // instead of clipping through it
    const over = Math.abs(this.desiredPos.x) - GOAL_CLEAR_X;
    if (over > 0) this.desiredPos.y += Math.min(over * GOAL_CLEAR_GAIN, GOAL_CLEAR_MAX);

    if (snap) this.posSmooth.copy(this.desiredPos);
    else {
      const f = 1 - Math.exp(-POS_DAMP_K * dt);
      this.posSmooth.x += (this.desiredPos.x - this.posSmooth.x) * f;
      this.posSmooth.y += (this.desiredPos.y - this.posSmooth.y) * f;
      this.posSmooth.z += (this.desiredPos.z - this.posSmooth.z) * f;
    }

    // look point: lead the run and keep the ball framed
    // axes of the smooth orbit yaw (not the swoop-skewed one) so look-ahead
    // stays in the player's own aiming frame
    const fyaw = this.yawCur;
    const fx = -Math.sin(fyaw), fz = -Math.cos(fyaw);
    const rtx = Math.cos(fyaw), rtz = -Math.sin(fyaw);
    const fwdVel = vx * fx + vz * fz;
    const latVel = vx * rtx + vz * rtz;
    const bx = ctx.ballPos.x - ctx.playerPos.x;
    const bz = ctx.ballPos.z - ctx.playerPos.z;
    const bFwd = bx * fx + bz * fz;
    const bLat = bx * rtx + bz * rtz;

    let leadFwd = clamp(fwdVel * LOOK_VEL_TIME, LOOK_VEL_FWD_MIN, LOOK_VEL_FWD_MAX)
      + Math.min(clamp(bFwd, 0, 12) * LOOK_BALL_FWD, LOOK_BALL_FWD_MAX);
    let leadLat = clamp(latVel * LOOK_VEL_LAT, -LOOK_VEL_LAT_MAX, LOOK_VEL_LAT_MAX)
      + clamp(clamp(bLat, -8, 8) * LOOK_BALL_LAT, -LOOK_BALL_LAT_MAX, LOOK_BALL_LAT_MAX);
    if (leadFwd > LOOK_FWD_CAP) leadFwd = LOOK_FWD_CAP;
    if (leadLat > LOOK_LAT_CAP) leadLat = LOOK_LAT_CAP;
    else if (leadLat < -LOOK_LAT_CAP) leadLat = -LOOK_LAT_CAP;
    const lookY = pivotY + AIM_OFFSET_Y + clamp((ctx.ballPos.y - 0.22) * LOOK_BALL_Y, 0, 0.9);

    this.desiredLook.set(
      ctx.playerPos.x + fx * leadFwd + rtx * leadLat,
      lookY,
      ctx.playerPos.z + fz * leadFwd + rtz * leadLat,
    );

    if (snap) this.lookPoint.copy(this.desiredLook);
    else {
      const lf = 1 - Math.exp(-LOOK_DAMP_K * dt);
      this.lookPoint.x += (this.desiredLook.x - this.lookPoint.x) * lf;
      this.lookPoint.y += (this.desiredLook.y - this.lookPoint.y) * lf;
      this.lookPoint.z += (this.desiredLook.z - this.lookPoint.z) * lf;
    }

    return CHASE_FOV + SPRINT_FOV_KICK * sprint;
  }

  /**
   * Keeper stance: a low, wide camera INSIDE the goal mouth looking up-field
   * over the keeper's shoulder. The net (mesh + roof + crossbar) is behind and
   * above the lens, so the view is clean; the keeper sits big in the lower
   * centre and the whole approach + far goal stay in the upper frame. Zoom maps
   * to how far back / high / wide the lens is, always kept inside the mouth.
   */
  private chaseKeeper(ctx: CameraCtx, dt: number, snap: boolean): number {
    const z = this._zoom;
    const tight = clamp01((z - KEEPER_ZOOM_MIN) / (1 - KEEPER_ZOOM_MIN)); // 1 at zoom 1.0, 0 at min
    const wide = clamp01((z - 1) / (KEEPER_ZOOM_MAX - 1));                // 0 at zoom 1.0, 1 at max
    const back = KEEPER_BACK + (KEEPER_BACK_TIGHT - KEEPER_BACK) * (1 - tight)
      + (KEEPER_BACK_WIDE - KEEPER_BACK) * wide;
    const pitchOff = this.pitchCur - KEEPER_PITCH;
    const height = clamp(
      KEEPER_HEIGHT + (KEEPER_H_TIGHT - KEEPER_HEIGHT) * (1 - tight) + (KEEPER_H_WIDE - KEEPER_HEIGHT) * wide
      + pitchOff * 1.2,
      KEEPER_MIN_H, KEEPER_MAX_H);
    const fov = KEEPER_FOV + (KEEPER_FOV_TIGHT - KEEPER_FOV) * (1 - tight) + (KEEPER_FOV_WIDE - KEEPER_FOV) * wide;
    const ahead = KEEPER_LOOK_AHEAD + (KEEPER_AHEAD_TIGHT - KEEPER_LOOK_AHEAD) * (1 - tight)
      + (KEEPER_AHEAD_WIDE - KEEPER_LOOK_AHEAD) * wide;

    const sy = Math.sin(this.yawCur), cy = Math.cos(this.yawCur);
    const rx = cy, rz = -sy;
    const px = ctx.playerPos.x + ctx.playerVel.x * FOLLOW_LEAD;
    const pz = ctx.playerPos.z + ctx.playerVel.z * FOLLOW_LEAD;
    // sit behind the keeper, inside the goal mouth: never through the back net
    const camX = Math.max(px + sy * back + rx * SHOULDER, -(HALF_L + KEEPER_NET_CLEAR));
    const camZ = pz + cy * back + rz * SHOULDER;
    this.desiredPos.set(camX, height, camZ);
    if (snap) this.posSmooth.copy(this.desiredPos);
    else {
      const f = 1 - Math.exp(-POS_DAMP_K * dt);
      this.posSmooth.x += (this.desiredPos.x - this.posSmooth.x) * f;
      this.posSmooth.y += (this.desiredPos.y - this.posSmooth.y) * f;
      this.posSmooth.z += (this.desiredPos.z - this.posSmooth.z) * f;
    }

    // look up-field over the keeper, pulled toward the ball's side / height
    const fx = -Math.sin(this.yawCur), fz = -Math.cos(this.yawCur);
    const rtx = Math.cos(this.yawCur), rtz = -Math.sin(this.yawCur);
    const bx = ctx.ballPos.x - ctx.playerPos.x;
    const bz = ctx.ballPos.z - ctx.playerPos.z;
    const bFwd = bx * fx + bz * fz;
    const bLat = bx * rtx + bz * rtz;
    let leadLat = clamp(bLat, -10, 10) * KEEPER_BALL_LAT;
    if (leadLat > KEEPER_BALL_LAT_MAX) leadLat = KEEPER_BALL_LAT_MAX;
    else if (leadLat < -KEEPER_BALL_LAT_MAX) leadLat = -KEEPER_BALL_LAT_MAX;
    const leadFwd = ahead + clamp(bFwd, 0, 25) * KEEPER_BALL_FWD;
    const lookY = clamp(
      KEEPER_LOOK_Y - pitchOff * 3.0 + clamp((ctx.ballPos.y - 0.22) * KEEPER_BALL_Y, 0, 1.4),
      0.3, 6);
    this.desiredLook.set(
      ctx.playerPos.x + fx * leadFwd + rtx * leadLat,
      lookY,
      ctx.playerPos.z + fz * leadFwd + rtz * leadLat,
    );
    if (snap) this.lookPoint.copy(this.desiredLook);
    else {
      const lf = 1 - Math.exp(-LOOK_DAMP_K * dt);
      this.lookPoint.x += (this.desiredLook.x - this.lookPoint.x) * lf;
      this.lookPoint.y += (this.desiredLook.y - this.lookPoint.y) * lf;
      this.lookPoint.z += (this.desiredLook.z - this.lookPoint.z) * lf;
    }
    return fov;
  }

  // ---------------------------------------------------------------------------
  // BROADCAST
  // ---------------------------------------------------------------------------
  private updateBroadcast(ctx: CameraCtx, dt: number): number {
    const snap = this.snapNext;
    const bx = ctx.ballPos.x, bz = ctx.ballPos.z, by = ctx.ballPos.y;

    // pan anchor: follows the ball without copying every bounce
    if (snap || !this.bcInitDone) {
      this.bcInitDone = true;
      this.bcX = bx;
      this.bcZ = bz;
    } else {
      this.bcX = damp(this.bcX, bx, BC_PAN_K, dt);
      this.bcZ = damp(this.bcZ, bz, BC_PAN_K, dt);
    }

    // adaptive framing: wide in midfield, tight in the final third / box
    const goalProx = smooth01((Math.abs(this.bcX) - BC_GOAL_NEAR) / (BC_GOAL_FAR - BC_GOAL_NEAR));
    const zOff = lerp(BC_Z_WIDE, BC_Z_TIGHT, goalProx);
    const height = lerp(BC_H_WIDE, BC_H_TIGHT, goalProx);
    const fov = lerp(BC_FOV_WIDE, BC_FOV_TIGHT, goalProx);

    // anticipate fast ball travel so the ball stays near the middle of the frame
    const leadX = clamp(ctx.ballVel.x * BC_LEAD_X, -BC_LEAD_X_MAX, BC_LEAD_X_MAX);
    const leadZ = clamp(ctx.ballVel.z * BC_LEAD_Z, -BC_LEAD_Z_MAX, BC_LEAD_Z_MAX);
    const signX = this.bcX >= 0 ? 1 : -1;

    this.desiredPos.set(
      this.bcX + leadX * 0.5,
      height,
      clamp(this.bcZ + leadZ * 0.35 + zOff, BC_CAM_Z_MIN, BC_CAM_Z_MAX),
    );
    this.desiredLook.set(
      this.bcX + leadX * 0.85 + signX * BC_GOAL_BIAS_X * goalProx,
      BC_LOOK_Y + clamp((by - 0.22) * 0.5, 0, 4.5),
      this.bcZ + leadZ * 0.7 - this.bcZ * BC_GOAL_BIAS_Z * goalProx,
    );

    if (snap) {
      this.posSmooth.copy(this.desiredPos);
      this.lookPoint.copy(this.desiredLook);
    } else {
      const pf = 1 - Math.exp(-BC_POS_K * dt);
      this.posSmooth.x += (this.desiredPos.x - this.posSmooth.x) * pf;
      this.posSmooth.y += (this.desiredPos.y - this.posSmooth.y) * pf;
      this.posSmooth.z += (this.desiredPos.z - this.posSmooth.z) * pf;
      const lf = 1 - Math.exp(-BC_LOOK_K * dt);
      this.lookPoint.x += (this.desiredLook.x - this.lookPoint.x) * lf;
      this.lookPoint.y += (this.desiredLook.y - this.lookPoint.y) * lf;
      this.lookPoint.z += (this.desiredLook.z - this.lookPoint.z) * lf;
    }

    // broadcast never banks; ease any residual chase roll out
    this.roll = snap ? 0 : damp(this.roll, 0, ROLL_DAMP_K, dt);
    return fov;
  }

  // ---------------------------------------------------------------------------
  // KICKOFF
  // ---------------------------------------------------------------------------
  private startSwoop(): void {
    this.swoopQueued = false;
    this.swoopT = 0;
    this.introHasFrom = false;
    this.snapNext = true;
    this._dist = this.distTarget;
    this.yawCur = this.yaw;
    this.pitchCur = this.pitch;
    this.roll = 0;
    this.prevYawUsed = this.yaw;
    this.bcInitDone = false;
  }

  /**
   * The pose the broadcast camera itself shows at kickoff: ball on the centre
   * mark → the wide TV framing (BC_Z_WIDE / BC_H_WIDE / BC_FOV_WIDE), look on
   * the centre circle at BC_LOOK_Y. Mirrors updateBroadcast's kickoff branch
   * on purpose — the intro must start exactly on that shot, then blend away
   * from it frame by frame.
   */
  private captureIntroFrom(ctx: CameraCtx): void {
    this.introHasFrom = true;
    const bx = ctx.ballPos.x, bz = ctx.ballPos.z;
    this.bcInitDone = true;
    this.bcX = bx;
    this.bcZ = bz;
    this.introFromPos.set(bx, BC_H_WIDE, clamp(bz + BC_Z_WIDE, BC_CAM_Z_MIN, BC_CAM_Z_MAX));
    this.introFromLook.set(bx, BC_LOOK_Y, bz);
    this.introFromFov = BC_FOV_WIDE;
  }

  /** True while the human is parked on their kickoff spot and the ball is on the centre mark. */
  private kickoffFormation(ctx: CameraCtx): boolean {
    const b = ctx.ballPos;
    if (Math.abs(b.x) > KICKOFF_BALL_R || Math.abs(b.z) > KICKOFF_BALL_R) return false;
    const p = ctx.playerPos;
    const atStrikerSpot = Math.abs(p.x - KICKOFF_STRIKER_X) < KICKOFF_SPOT_R && Math.abs(p.z) < KICKOFF_SPOT_R;
    const atKeeperSpot = Math.abs(p.x - KICKOFF_KEEPER_X) < KICKOFF_SPOT_R && Math.abs(p.z) < KICKOFF_SPOT_R;
    if (!atStrikerSpot && !atKeeperSpot) return false;
    return Math.hypot(ctx.playerVel.x, ctx.playerVel.z) < KICKOFF_STILL
      && Math.hypot(ctx.ballVel.x, ctx.ballVel.z) < KICKOFF_STILL;
  }
}
