/**
 * INK STRIKER — sprint snow puffs.
 *
 * Small cel snow clumps kicked up at sprint speed: low-poly icosahedra with a
 * thin ink hull and a soft violet→snow ramp so they read as spray on the
 * lavender pitch rather than as rocks. They pop in fast, hold their shape,
 * then shrink out briskly (no soft alpha) — a short, low burst off the boot.
 *
 * Emission: two small clumps per foot strike while sprinting (stride-parity
 * side), plus a spray along the body while sliding. Purely cosmetic: seeded RNG,
 * no gameplay effect, no per-frame allocation (flat typed arrays, one pool).
 */
import { DynamicDrawUsage, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { applyCel } from './celMaterial';

const MAX = 320;
const UP_Y = new Vector3(0, 1, 0);
const DEAD_Y = -60;
const TAU = Math.PI * 2;

export class SprintPuffs {
  readonly mesh: InstancedMesh;
  private cursor = 0;
  private px = new Float32Array(MAX); private py = new Float32Array(MAX); private pz = new Float32Array(MAX);
  private vx = new Float32Array(MAX); private vy = new Float32Array(MAX); private vz = new Float32Array(MAX);
  private age = new Float32Array(MAX); private life = new Float32Array(MAX);
  private base = new Float32Array(MAX); private spin = new Float32Array(MAX); private rot = new Float32Array(MAX);
  private lastStride: number[] = [];
  private slideAcc: number[] = [];
  private rngState = 20261211;
  private _m = new Matrix4();
  private _p = new Vector3();
  private _q = new Quaternion();
  private _s = new Vector3();

  private rnd(): number {
    let a = (this.rngState = (this.rngState + 0x6d2b79f5) | 0);
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  constructor() {
    // detail 0 = 20 flat faces: chunky drawn snow clod, not a smooth ball
    const geo = new IcosahedronGeometry(1, 0);
    const mesh = new InstancedMesh(geo, new MeshBasicMaterial(), MAX);
    mesh.name = 'sprintPuffs';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // Soft snow ramp (violet shadow → lavender → cool white) with a 1.2 px ink
    // hull: at clump scale anything heavier turns them back into paper rocks.
    applyCel(mesh, {
      color: 0xdfe0f7,
      ramp: [0x8d86bc, 0xbdb6e2, 0xe4e3f8, 0xfbfbff],
      outlinePx: 1.2,
      rimStrength: 0.22,
      specStrength: 0.06,
      fog: false,
    });
    this.mesh = mesh;
    // all instances start dead (zero scale, parked below the pitch)
    this._m.makeScale(0, 0, 0);
    this._m.setPosition(0, DEAD_Y, 0);
    for (let i = 0; i < MAX; i++) { this.life[i] = 0; mesh.setMatrixAt(i, this._m); }
    mesh.instanceMatrix.needsUpdate = true;
  }

  private emit(x: number, y: number, z: number, heading: number, strength: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    // kicked back and out, with a small pop upward — kept low and tight so the
    // clumps stay a spray off the boot instead of littering the pitch
    const back = (0.34 + this.rnd() * 0.62) * strength;
    const lat = (this.rnd() - 0.5) * 0.55 * strength;
    this.px[i] = x + (this.rnd() - 0.5) * 0.12;
    this.py[i] = y + this.rnd() * 0.06;
    this.pz[i] = z + (this.rnd() - 0.5) * 0.12;
    this.vx[i] = -fx * back + rx * lat;
    this.vz[i] = -fz * back + rz * lat;
    this.vy[i] = 0.34 + this.rnd() * 0.42;
    this.age[i] = 0;
    this.life[i] = 0.22 + this.rnd() * 0.16;               // short: 0.22–0.38 s
    // Small snow clump, 13–23 cm across at full strength (halved from the
    // 0.20–0.50 m boulders that read as paper debris at chase distance).
    this.base[i] = (0.065 + this.rnd() * 0.05) * (0.72 + 0.28 * strength);
    this.spin[i] = (this.rnd() - 0.5) * 2.6;
    this.rot[i] = this.rnd() * TAU;
  }

  /** Per-player emission test, called from the render loop next to setPose. */
  updatePlayer(index: number, dt: number, x: number, z: number, heading: number,
               speed: number, sprintBlend: number, runPhase: number, sliding: boolean): void {
    while (this.lastStride.length <= index) { this.lastStride.push(-1); this.slideAcc.push(0); }
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    if (sprintBlend > 0.4 && speed > 9.0) {
      const strideIdx = Math.floor(runPhase / Math.PI);
      if (strideIdx !== this.lastStride[index]) {
        this.lastStride[index] = strideIdx;
        const side = strideIdx % 2 === 0 ? 1 : -1;
        // trailing foot: the bigger clump
        this.emit(x + rx * 0.17 * side - fx * 0.22, 0.08, z + rz * 0.17 * side - fz * 0.22, heading, 1);
        // second clump kicked out behind (opens the spray, stays near the boot)
        this.emit(x + rx * 0.09 * side - fx * 0.50, 0.10, z + rz * 0.09 * side - fz * 0.50, heading, 0.82);
      }
    }
    if (sliding) {
      this.slideAcc[index] += dt * 24;
      while (this.slideAcc[index] >= 1) {
        this.slideAcc[index] -= 1;
        const lat = (this.rnd() - 0.5) * 0.9;
        const side = lat >= 0 ? 1 : -1;
        this.emit(x + fx * 0.55 + rx * lat, 0.11, z + fz * 0.55 + rz * lat, heading, 1.05);
        this.emit(x + fx * 0.18 + rx * side * 0.3, 0.09, z + fz * 0.18 + rz * side * 0.3, heading, 0.85);
      }
    }
  }

  update(dt: number): void {
    const d = Math.min(dt, 0.05);
    let any = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.age[i] += d;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        this.life[i] = 0;
        this._m.makeScale(0, 0, 0);
        this._m.setPosition(0, DEAD_Y, 0);
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      // strong drag + gentle gravity: the clod kicks out, then hangs and settles
      const drag = Math.max(0, 1 - 2.6 * d);
      this.vx[i] *= drag; this.vz[i] *= drag;
      this.vy[i] += -0.9 * d;
      this.px[i] += this.vx[i] * d;
      this.py[i] += this.vy[i] * d;
      this.pz[i] += this.vz[i] * d;
      const floorY = this.base[i] * 0.42;
      if (this.py[i] < floorY) { this.py[i] = floorY; this.vy[i] *= -0.18; }
      this.rot[i] += this.spin[i] * d;

      // chunky pop-in (0.55 -> 1.05 over the first 14%), hold, then a brisk
      // shrink-out over the last 48% — solid, never a soft alpha fade.
      let g: number;
      if (t < 0.14) g = 0.55 + 0.5 * (t / 0.14);
      else if (t < 0.52) g = 1.05;
      else g = Math.max(0, (1 - t) / 0.48) * 1.05;
      const s = this.base[i] * g;
      this._p.set(this.px[i], this.py[i], this.pz[i]);
      this._q.setFromAxisAngle(UP_Y, this.rot[i]);
      this._s.set(s, s * 0.82, s);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
