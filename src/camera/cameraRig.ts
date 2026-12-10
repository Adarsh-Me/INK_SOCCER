
/**
 * INK STRIKER — chase camera: PURE ORBIT rig (spec-exact).
 *
 * Data flow is ONE WAY ONLY: mouse delta -> yaw/pitch (plain variables)
 * -> camera position (spherical around player pivot) + player facing +
 * movement basis. The camera NEVER reads player rotation/velocity, so
 * there is no feedback loop to oscillate.
 *
 *  pivot = player.position + (0, PIVOT_HEIGHT, 0)
 *  pos   = pivot + spherical(DIST, yaw, pitch) + right * SHOULDER
 *  look  = pivot + (0, AIM_OFFSET_Y, 0)   (player sits bottom-centre)
 * Distance is CONSTANT (6m at every pitch/speed) — player size never changes.
 * Pitch clamped [-35deg, +60deg]; yaw unlimited (wrapped).
 * Smoothing: ONLY the final camera position, frame-rate independent
 * damp 1-exp(-25*dt). Yaw/pitch input itself is never smoothed or dt-scaled.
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

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class CameraRig {
  mode: CameraMode = 'chase';
  readonly camera: PerspectiveCamera;
  mouseLook = false;

  // plain input state — the ONLY source of camera rotation
  private yaw = -Math.PI / 2;   // behind player at kickoff (player faces +X)
  private pitch = 0.32;         // ~18deg above horizontal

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

  /** Mouse delta -> yaw/pitch. NOT multiplied by dt. Spikes >200px ignored per axis. */
  applyDelta(dxPx: number, dyPx: number): void {
    if (Math.abs(dxPx) <= 200) this.yaw = wrapAngle(this.yaw - dxPx * SENS);
    if (Math.abs(dyPx) <= 200) this.pitch = clamp(this.pitch + dyPx * SENS, PITCH_MIN, PITCH_MAX);
  }

  /** Spec yaw: forward = (-sin(yaw), 0, -cos(yaw)). Broadcast looks -Z => yaw 0. */
  yawValue(): number { return this.mode === 'broadcast' ? 0 : this.yaw; }
  pitchValue(): number { return this.pitch; }

  /** Next update() copies the desired position directly (kickoff/teleports). Yaw/pitch unchanged. */
  snap(): void { this.snapNext = true; }

  update(dt: number, ctx: CameraCtx): void {
    const step = dt > 0 ? Math.min(dt, 0.1) : 0;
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

  private updateChase(ctx: CameraCtx, _dt: number): number {
    const dt = _dt;
    const pivotY = ctx.playerPos.y + PIVOT_HEIGHT;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // spherical offset behind the player opposite the aim forward:
    // forward = (-sin yaw, 0, -cos yaw)  =>  behind = (sin yaw, 0, cos yaw)
    const ox = Math.sin(this.yaw) * cp * DIST;
    const oz = Math.cos(this.yaw) * cp * DIST;
    const oy = sp * DIST;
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
