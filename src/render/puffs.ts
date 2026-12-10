/**
 * Sprint dust puffs — chunky cel smoke balls kicked up at sprint speed,
 * in the BMX/Wave dust language: low-poly icosphere puffs, lavender-snow
 * cel material with ink outline, grown/faded by scale (no alpha — cel pops
 * read better solid). One InstancedMesh pool for the whole match.
 *
 * Emission: two puffs per foot strike while sprinting (stride-parity side),
 * plus a spray along the body while sliding. Purely cosmetic: seeded RNG,
 * no gameplay effect, no per-frame allocation (flat typed arrays).
 */
import { DynamicDrawUsage, Float32BufferAttribute, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { applyCel } from './celMaterial';

const MAX = 260;
const UP_Y = new Vector3(0, 1, 0);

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
    const geo = new IcosahedronGeometry(1, 1);
    const mesh = new InstancedMesh(geo, new MeshBasicMaterial(), MAX);
    applyCel(mesh, { color: 0xc9bce8, outlinePx: 2.2, rimStrength: 0.25, specStrength: 0.05 });
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.name = 'sprintPuffs';
    this.mesh = mesh;
    // all instances start dead (zero scale)
    this._m.makeScale(0, 0, 0);
    for (let i = 0; i < MAX; i++) { this.life[i] = 0; mesh.setMatrixAt(i, this._m); }
    mesh.instanceMatrix.needsUpdate = true;
    void Float32BufferAttribute;
  }

  private emit(x: number, y: number, z: number, heading: number, strength: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX;
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    const back = 0.9 + this.rnd() * 0.9;
    const lat = (this.rnd() - 0.5) * 0.7;
    this.px[i] = x + (this.rnd() - 0.5) * 0.12;
    this.py[i] = y + this.rnd() * 0.06;
    this.pz[i] = z + (this.rnd() - 0.5) * 0.12;
    this.vx[i] = -fx * back + rx * lat;
    this.vz[i] = -fz * back + rz * lat;
    this.vy[i] = 0.7 + this.rnd() * 0.7;
    this.age[i] = 0;
    this.life[i] = 0.85 + this.rnd() * 0.6;
    this.base[i] = (0.21 + this.rnd() * 0.19) * strength;
    this.spin[i] = (this.rnd() - 0.5) * 2.2;
    this.rot[i] = this.rnd() * Math.PI * 2;
  }

  /** Per-player emission test, called from the render loop next to setPose. */
  updatePlayer(index: number, dt: number, x: number, z: number, heading: number,
               speed: number, sprintBlend: number, runPhase: number, sliding: boolean): void {
    while (this.lastStride.length <= index) { this.lastStride.push(-1); this.slideAcc.push(0); }
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);
    if (sprintBlend > 0.45 && speed > 8) {
      const strideIdx = Math.floor(runPhase / Math.PI);
      if (strideIdx !== this.lastStride[index]) {
        this.lastStride[index] = strideIdx;
        const side = strideIdx % 2 === 0 ? 1 : -1;
        this.emit(x + rx * 0.14 * side - fx * 0.15, 0.12, z + rz * 0.14 * side - fz * 0.15, heading, 1);
        this.emit(x + rx * 0.22 * side - fx * 0.32, 0.16, z + rz * 0.22 * side - fz * 0.32, heading, 0.8);
        this.emit(x - fx * 0.1, 0.1, z - fz * 0.1, heading, 0.6);
      }
    }
    if (sliding) {
      this.slideAcc[index] += dt * 26;
      while (this.slideAcc[index] >= 1) {
        this.slideAcc[index] -= 1;
        const lat = (this.rnd() - 0.5) * 0.55;
        this.emit(x + fx * 0.5 + rx * lat, 0.12, z + fz * 0.5 + rz * lat, heading, 1.15);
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
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      const drag = Math.max(0, 1 - 1.5 * d);
      this.vx[i] *= drag; this.vz[i] *= drag;
      this.vy[i] += -0.55 * d; // snow dust settles back down
      this.px[i] += this.vx[i] * d;
      this.py[i] += this.vy[i] * d;
      if (this.py[i] < 0.05) { this.py[i] = 0.05; this.vy[i] *= -0.2; }
      this.pz[i] += this.vz[i] * d;
      this.rot[i] += this.spin[i] * d;
      const grow = t < 0.7 ? 0.45 + 0.8 * (t / 0.7) : Math.max(0, (1 - t) / 0.3) * 1.25;
      const s = this.base[i] * grow;
      this._p.set(this.px[i], this.py[i], this.pz[i]);
      this._q.setFromAxisAngle(UP_Y, this.rot[i]);
      this._s.set(s, s * 0.75, s);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}