
/**
 * INK STRIKER — chase camera: PURE ORBIT rig (spec-exact).
 *
 * Data flow is ONE WAY ONLY: mouse delta -> yaw/pitch (plain variables)
 * -> camera position (spherical around player pivot) + player facing +
 * movement basis. The camera NEVER reads player rotation/velocity, so
 * there is no feedback loop to oscillate.
 *
 *  pivot = player.position + (0, PIVOT_HEIGHT, 0)
 *  pos   = pivot + spherical(dist, yaw, pitch) + right * SHOULDER
 *  look  = pivot + (0, AIM_OFFSET_Y, 0)   (player sits bottom-centre)
 * dist = baseDist * zoomFactor (striker 6 m, keeper 7.5 m), eased at ZOOM_DAMP_K.
 * Zoom moves ONLY that radius: the pivot, SHOULDER and the look point are
 * identical at every zoom, so the player stays bottom-centre, the horizon stays
 * level and the shot never re-centres — it only gets closer/further.
 * Pitch clamped [-35deg, +60deg]; yaw unlimited (wrapped).
 * Smoothing: the final camera position (25/s) and the zoom distance (8/s),
 * both frame-rate independent damp 1-exp(-k*dt). Yaw/pitch input itself is
 * never smoothed or dt-scaled.
 * Forward (spec): (-sin(yaw), 0, -cos(yaw)); right: (cos(yaw), 0, -sin(yaw)).
 */
import { PerspectiveCamera, Vector3 } from 'three';
import { CONFIG } from '../core/config';
import { clamp, damp } from '../core/mathx';
import type { CameraCtx } from '../core/types';

export type CameraMode = 'chase' | 'broadcast';

const DIST = 6;
const PIVOT_HEIGHT = 1.6;
const AIM_OFFSET_Y = 0.85;
const SHOULDER = 0.35;
const SENS = 0.0022;                       // rad per pixel, both axes
const PITCH_MIN = -0.6109;                 // -35deg (looking up)
const PITCH_MAX = 1.0472;                  // +60deg (looking down)
const POS_DAMP_K = 25;                     // 1/s exp damp on final position only
const CHASE_FOV = 60;
const BROADCAST_HEIGHT = 24;
const BROADCAST_FOV = 46;
const BROADCAST_RATE = 3.5;
const FOV_RATE = 4;

// --- zoom (wheel / keeper) ---------------------------------------------------
// dist = baseDist * zoomFactor. Distance is the ONE thing zoom touches: the
// pivot, the shoulder offset and the look point are unchanged, so zooming never
// tilts, rolls or re-centres the shot.
const ZOOM_MIN = 0.55;          // striker: 6.0 * 0.55 = 3.3 m (tight on the shoulder)
const ZOOM_MAX = 1.9;           // striker: 6.0 * 1.9  = 11.4 m
const ZOOM_DEFAULT = 1;         // the framing each role starts on
const ZOOM_STEP = 0.1;          // zoomFactor per wheel notch
const ZOOM_STEPS_CAP = 10;      // ignore absurd deltaY bursts (trackpad spikes)
const ZOOM_DAMP_K = 8;          // 1/s ease of the effective distance (a spin never snaps)
const KEEPER_BASE_DIST = 7.5;   // keeper reads the whole approach, not the ball at their feet
const KEEPER_ZOOM_MIN = 0.8;    // keeper: 7.5 * 0.8 =  6.0 m
const KEEPER_ZOOM_MAX = 2.6;    // keeper: 7.5 * 2.6 = 19.5 m

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class CameraRig {
  mode: CameraMode = 'chase';
  readonly camera: PerspectiveCamera;
  mouseLook = false;

  // plain input state — the ONLY source of camera rotation
  private yaw = -Math.PI / 2;   // behind player at kickoff (player faces +X)
  private pitch = 0.32;         // ~18deg above horizontal

  // zoom state — the ONLY thing that changes the shot's distance
  private _zoom = ZOOM_DEFAULT; // target multiplier, clamped to the role's range
  private _dist = DIST;         // effective distance (m) this frame, eased
  private baseDist = DIST;      // 6 m striker / 7.5 m keeper
  private zoomMin = ZOOM_MIN;
  private zoomMax = ZOOM_MAX;
  private keeperMode = false;

  private posSmooth = new Vector3();
  private lookPoint = new Vector3();
  private snapNext = true;
  private desiredPos = new Vector3();

  constructor(camera: PerspectiveCamera) {
    this.camera = camera;
    this.posSmooth.copy(camera.position);
  }

  toggleMode(): void { this.mode = this.mode === 'chase' ? 'broadcast' : 'chase'; }
  setMode(m: CameraMode): void { this.mode = m; }

  /** Current zoom multiplier (1 = the active role's default framing). */
  get zoomFactor(): number { return this._zoom; }
  /** Effective chase distance in metres, as used by the last update(). */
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
   */
  setKeeperMode(on: boolean): void {
    if (on === this.keeperMode) return;
    this.keeperMode = on;
    this.baseDist = on ? KEEPER_BASE_DIST : DIST;
    this.zoomMin = on ? KEEPER_ZOOM_MIN : ZOOM_MIN;
    this.zoomMax = on ? KEEPER_ZOOM_MAX : ZOOM_MAX;
    this._zoom = ZOOM_DEFAULT;   // the new role always starts on its own default
  }
  getKeeperMode(): boolean { return this.keeperMode; }

  /** Mouse delta -> yaw/pitch. NOT multiplied by dt. Spikes >200px ignored per axis. */
  applyDelta(dxPx: number, dyPx: number): void {
    if (Math.abs(dxPx) <= 200) this.yaw = wrapAngle(this.yaw - dxPx * SENS);
    if (Math.abs(dyPx) <= 200) this.pitch = clamp(this.pitch + dyPx * SENS, PITCH_MIN, PITCH_MAX);
  }

  /** Spec yaw: forward = (-sin(yaw), 0, -cos(yaw)). Broadcast looks -Z => yaw 0. */
  yawValue(): number { return this.mode === 'broadcast' ? 0 : this.yaw; }
  pitchValue(): number { return this.pitch; }

  /** Next update() copies the desired position directly (kickoff/teleports). Yaw/pitch unchanged. */
  snap(): void {
    this.snapNext = true;
    this._dist = this.distTarget;   // a cut must not fly in from the old zoom
  }

  update(dt: number, ctx: CameraCtx): void {
    const step = dt > 0 ? Math.min(dt, 0.1) : 0;
    // Zoom: eased in ONE place, so the chase offset always sees a settled radius.
    // A snap lands on the target immediately (no kickoff fly-in from the old zoom).
    if (this.snapNext) this._dist = this.distTarget;
    else this._dist = damp(this._dist, this.distTarget, ZOOM_DAMP_K, step);

    let targetFov: number;
    if (this.mode === 'broadcast') targetFov = this.updateBroadcast(ctx, step);
    else targetFov = this.updateChase(ctx, step);

    const fovBefore = this.camera.fov;
    this.camera.fov = this.snapNext ? targetFov : damp(this.camera.fov, targetFov, FOV_RATE, step);
    if (Math.abs(this.camera.fov - fovBefore) > 1e-4) this.camera.updateProjectionMatrix();

    this.camera.position.copy(this.posSmooth);
    if (this.camera.position.y < 0.5) this.camera.position.y = 0.5;
    this.camera.lookAt(this.lookPoint);
    this.snapNext = false;
  }

  private updateChase(ctx: CameraCtx, dt: number): number {
    const pivotY = ctx.playerPos.y + PIVOT_HEIGHT;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // spherical offset behind the player opposite the aim forward:
    // forward = (-sin yaw, 0, -cos yaw)  =>  behind = (sin yaw, 0, cos yaw)
    // Zoom touches ONLY this radius: yaw/pitch/pivot/shoulder stay untouched.
    const d = this._dist;
    const ox = Math.sin(this.yaw) * cp * d;
    const oz = Math.cos(this.yaw) * cp * d;
    const oy = sp * d;
    // tiny right-shoulder offset: right = (cos yaw, 0, -sin yaw)
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    this.desiredPos.set(
      ctx.playerPos.x + ox + rx * SHOULDER,
      pivotY + oy,
      ctx.playerPos.z + oz + rz * SHOULDER,
    );
    this.lookPoint.set(ctx.playerPos.x, pivotY + AIM_OFFSET_Y, ctx.playerPos.z);

    if (this.snapNext) {
      this.posSmooth.copy(this.desiredPos);
    } else {
      // the ONLY smoothing in the rig: final position, frame-rate independent
      const f = 1 - Math.exp(-POS_DAMP_K * dt);
      this.posSmooth.x += (this.desiredPos.x - this.posSmooth.x) * f;
      this.posSmooth.y += (this.desiredPos.y - this.posSmooth.y) * f;
      this.posSmooth.z += (this.desiredPos.z - this.posSmooth.z) * f;
    }
    return CHASE_FOV;
  }

  private updateBroadcast(ctx: CameraCtx, dt: number): number {
    const anchor = clamp(ctx.ballPos.x * 0.45 + ctx.playerPos.x * 0.2, -22, 22);
    this.desiredPos.set(anchor, BROADCAST_HEIGHT, CONFIG.camera.broadcastDist);
    this.lookPoint.set(anchor * 0.6, 0, ctx.ballPos.z * 0.3);
    if (this.snapNext) this.posSmooth.copy(this.desiredPos);
    else {
      const f = 1 - Math.exp(-BROADCAST_RATE * dt);
      this.posSmooth.x += (this.desiredPos.x - this.posSmooth.x) * f;
      this.posSmooth.y += (this.desiredPos.y - this.posSmooth.y) * f;
      this.posSmooth.z += (this.desiredPos.z - this.posSmooth.z) * f;
    }
    return BROADCAST_FOV;
  }
}
