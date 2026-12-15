/**
 * INK STRIKER — hard "cel" debris pools for Fx.
 *
 * The glow-sprite pool gives soft sparks and dust; these two pools give the
 * arcade feedback its chunky, drawn shapes:
 *
 *   SnowChunks — low-poly icosahedra with the cel shader and an ink outline
 *                (applyCel), kicked up in rings on landings, dodges, tackles
 *                and ball impacts, then bouncing/settling in the snow.
 *   Confetti   — flat diamond paper pieces with a slightly larger ink underlay
 *                behind each one (hard ink rim, no soft alpha), used by the
 *                goal celebration in team colour + gold.
 *
 * Both use flat typed-array pools, fixed instance counts and zero per-frame
 * allocation; dead particles are parked at zero scale below the pitch.
 */
import * as THREE from 'three';
import { applyCel } from '../render/celMaterial';
import { HEX } from '../render/palette';

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _axis = new THREE.Vector3();
const _eul = new THREE.Euler();
const _col = new THREE.Color();

const DEAD_Y = -60;

// ─────────────────────────────────────────────────────────────────────────────
// Snow chunks
// ─────────────────────────────────────────────────────────────────────────────

const CHUNK_GRAV = 17;
const CHUNK_DRAG = 0.9;

export class SnowChunks {
  readonly mesh: THREE.InstancedMesh;
  readonly cap: number;
  private cursor = 0;
  private px: Float32Array; private py: Float32Array; private pz: Float32Array;
  private vx: Float32Array; private vy: Float32Array; private vz: Float32Array;
  private age: Float32Array; private life: Float32Array;
  private size: Float32Array;
  private ax: Float32Array; private ay: Float32Array; private az: Float32Array;
  private ang: Float32Array; private spin: Float32Array;
  private _m = new THREE.Matrix4();

  constructor(cap = 180) {
    this.cap = cap;
    this.px = new Float32Array(cap); this.py = new Float32Array(cap); this.pz = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap); this.vz = new Float32Array(cap);
    this.age = new Float32Array(cap); this.life = new Float32Array(cap);
    this.size = new Float32Array(cap);
    this.ax = new Float32Array(cap); this.ay = new Float32Array(cap); this.az = new Float32Array(cap);
    this.ang = new Float32Array(cap); this.spin = new Float32Array(cap);

    const geo = new THREE.IcosahedronGeometry(1, 0); // 20 flat faces: chunky cel rock
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), cap);
    mesh.name = 'fxSnowChunks';
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Snow-white with a violet shadow wedge and a crisp ink hull (2 px).
    applyCel(mesh, {
      color: 0xf6f3ff,
      ramp: [0x8f86c0, 0xc9c0ec, 0xf6f3ff, 0xffffff],
      outlinePx: 2.0,
      rimStrength: 0.22,
      specStrength: 0.10,
      fog: false,
    });
    this.mesh = mesh;
    this._m.makeScale(0, 0, 0);
    this._m.setPosition(0, DEAD_Y, 0);
    for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, this._m);
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Throw one snow chunk. `size` is the radius in metres (0.06–0.16 typical). */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.size[i] = size;
    // random spin axis
    let ax = Math.random() * 2 - 1, ay = Math.random() * 2 - 1, az = Math.random() * 2 - 1;
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    this.ax[i] = ax; this.ay[i] = ay; this.az[i] = az;
    this.ang[i] = Math.random() * Math.PI * 2;
    this.spin[i] = (Math.random() < 0.5 ? -1 : 1) * (2.5 + Math.random() * 7);
  }

  update(dt: number): void {
    const d = dt > 0.05 ? 0.05 : dt < 0 ? 0 : dt;
    let any = false;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.age[i] += d;
      if (this.age[i] >= this.life[i]) {
        this.life[i] = 0;
        this._m.makeScale(0, 0, 0);
        this._m.setPosition(0, DEAD_Y, 0);
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      let x = this.px[i], y = this.py[i], z = this.pz[i];
      let vx = this.vx[i], vy = this.vy[i], vz = this.vz[i];
      vy -= CHUNK_GRAV * d;
      const drag = Math.max(0, 1 - CHUNK_DRAG * d);
      vx *= drag; vz *= drag;
      x += vx * d; y += vy * d; z += vz * d;
      const r = this.size[i] * 0.72;
      if (y < r) {
        y = r;
        if (vy < 0) vy *= -0.34;
        vx *= 0.66; vz *= 0.66;
        if (Math.abs(vy) < 0.7) vy = 0;
      }
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;

      // pop in fast, hold, then shrink out over the last 0.14 s (hard cel pop)
      const t = this.age[i] / this.life[i];
      const pop = t < 0.12 ? 0.45 + 0.55 * (t / 0.12) : 1;
      const rem = this.life[i] - this.age[i];
      const out = rem < 0.14 ? rem / 0.14 : 1;
      const sc = this.size[i] * pop * out;
      if (sc <= 0.0008) {
        this.life[i] = 0;
        this._m.makeScale(0, 0, 0);
        this._m.setPosition(0, DEAD_Y, 0);
        this.mesh.setMatrixAt(i, this._m);
        continue;
      }
      this.ang[i] += this.spin[i] * d;
      _axis.set(this.ax[i], this.ay[i], this.az[i]);
      _q.setFromAxisAngle(_axis, this.ang[i]);
      _p.set(x, y, z);
      // slightly squashed chunks read as snow clods rather than ball bearings
      _s.set(sc, sc * 0.82, sc);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(i, _m);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }

  reset(): void {
    this._m.makeScale(0, 0, 0);
    this._m.setPosition(0, DEAD_Y, 0);
    for (let i = 0; i < this.cap; i++) {
      this.life[i] = 0;
      this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Confetti (goal celebration)
// ─────────────────────────────────────────────────────────────────────────────

const CONF_GRAV = 5.6;
const CONF_DRAG = 1.15;
const INK_SCALE = 1.34;                 // ink underlay size around each piece

export class Confetti {
  readonly group = new THREE.Group();
  readonly cap: number;
  private colorMesh: THREE.InstancedMesh;
  private inkMesh: THREE.InstancedMesh;
  private cursor = 0;
  private px: Float32Array; private py: Float32Array; private pz: Float32Array;
  private vx: Float32Array; private vy: Float32Array; private vz: Float32Array;
  private age: Float32Array; private life: Float32Array;
  private sx: Float32Array; private sy: Float32Array;
  private rx: Float32Array; private ry: Float32Array; private rz: Float32Array;
  private spx: Float32Array; private spy: Float32Array; private spz: Float32Array;
  private seed: Float32Array;
  private settled: Uint8Array;

  constructor(cap = 200) {
    this.cap = cap;
    this.px = new Float32Array(cap); this.py = new Float32Array(cap); this.pz = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap); this.vz = new Float32Array(cap);
    this.age = new Float32Array(cap); this.life = new Float32Array(cap);
    this.sx = new Float32Array(cap); this.sy = new Float32Array(cap);
    this.rx = new Float32Array(cap); this.ry = new Float32Array(cap); this.rz = new Float32Array(cap);
    this.spx = new Float32Array(cap); this.spy = new Float32Array(cap); this.spz = new Float32Array(cap);
    this.seed = new Float32Array(cap);
    this.settled = new Uint8Array(cap);

    // A 4-segment circle is a hard diamond: flat, drawn paper, no texture.
    const geo = new THREE.CircleGeometry(0.6, 4);
    const inkMat = new THREE.MeshBasicMaterial({
      color: HEX.ink, side: THREE.DoubleSide, toneMapped: false, depthWrite: false,
    });
    const colMat = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide, toneMapped: false, depthWrite: true,
    });
    this.inkMesh = new THREE.InstancedMesh(geo, inkMat, cap);
    this.inkMesh.name = 'fxConfettiInk';
    this.inkMesh.frustumCulled = false;
    this.inkMesh.renderOrder = 8;
    this.inkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.colorMesh = new THREE.InstancedMesh(geo, colMat, cap);
    this.colorMesh.name = 'fxConfetti';
    this.colorMesh.frustumCulled = false;
    this.colorMesh.renderOrder = 9;
    this.colorMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    _m.makeScale(0, 0, 0);
    _m.setPosition(0, DEAD_Y, 0);
    _col.setHex(0xffffff);
    for (let i = 0; i < cap; i++) {
      this.inkMesh.setMatrixAt(i, _m);
      this.colorMesh.setMatrixAt(i, _m);
      this.colorMesh.setColorAt(i, _col);
    }
    this.inkMesh.instanceMatrix.needsUpdate = true;
    this.colorMesh.instanceMatrix.needsUpdate = true;
    if (this.colorMesh.instanceColor) this.colorMesh.instanceColor.needsUpdate = true;
    this.group.add(this.inkMesh, this.colorMesh);
  }

  /** Launch one piece of hard paper confetti. */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, colorHex: number, width: number, life: number): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.sx[i] = width * (0.78 + Math.random() * 0.5);
    this.sy[i] = width * (1.05 + Math.random() * 0.8);
    this.rx[i] = Math.random() * Math.PI * 2;
    this.ry[i] = Math.random() * Math.PI * 2;
    this.rz[i] = Math.random() * Math.PI * 2;
    this.spx[i] = (Math.random() * 2 - 1) * 9;
    this.spy[i] = (Math.random() * 2 - 1) * 7;
    this.spz[i] = (Math.random() * 2 - 1) * 8;
    this.seed[i] = Math.random() * Math.PI * 2;
    this.settled[i] = 0;
    _col.setHex(colorHex);
    this.colorMesh.setColorAt(i, _col);
    if (this.colorMesh.instanceColor) this.colorMesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    const d = dt > 0.05 ? 0.05 : dt < 0 ? 0 : dt;
    let any = false;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.age[i] += d;
      if (this.age[i] >= this.life[i]) {
        this.life[i] = 0;
        _m.makeScale(0, 0, 0);
        _m.setPosition(0, DEAD_Y, 0);
        this.inkMesh.setMatrixAt(i, _m);
        this.colorMesh.setMatrixAt(i, _m);
        continue;
      }
      let x = this.px[i], y = this.py[i], z = this.pz[i];
      let vx = this.vx[i], vy = this.vy[i], vz = this.vz[i];
      if (this.settled[i] === 0) {
        vy -= CONF_GRAV * d;
        const drag = Math.max(0, 1 - CONF_DRAG * d);
        vx *= drag; vz *= drag;
        // paper flutter: side-to-side sway as it falls
        const ph = this.age[i] * 5.4 + this.seed[i];
        vx += Math.sin(ph) * 1.5 * d;
        vz += Math.cos(ph * 0.83) * 1.5 * d;
        x += vx * d; y += vy * d; z += vz * d;
        if (y <= 0.045) {
          y = 0.045;
          if (vy < -1.5) {
            vy = -vy * 0.26;
            vx *= 0.55; vz *= 0.55;
          } else {
            this.settled[i] = 1;
            vx = 0; vy = 0; vz = 0;
            this.rx[i] = -Math.PI / 2;
            this.ry[i] = 0;
          }
        }
        if (this.settled[i] === 0) {
          this.rx[i] += this.spx[i] * d;
          this.ry[i] += this.spy[i] * d;
          this.rz[i] += this.spz[i] * d;
        }
      }
      this.px[i] = x; this.py[i] = y; this.pz[i] = z;
      this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;

      const t = this.age[i] / this.life[i];
      const pop = t < 0.06 ? 0.5 + 0.5 * (t / 0.06) : 1;
      const rem = this.life[i] - this.age[i];
      const out = rem < 0.22 ? rem / 0.22 : 1;
      const s = pop * out;
      if (s <= 0.001) {
        this.life[i] = 0;
        _m.makeScale(0, 0, 0);
        _m.setPosition(0, DEAD_Y, 0);
        this.inkMesh.setMatrixAt(i, _m);
        this.colorMesh.setMatrixAt(i, _m);
        continue;
      }
      _eul.set(this.rx[i], this.ry[i], this.rz[i]);
      _q.setFromEuler(_eul);
      _p.set(x, y, z);
      // ink underlay: same pose, slightly larger; drawn first, no depth write
      _s.set(this.sx[i] * s * INK_SCALE, this.sy[i] * s * INK_SCALE, 1);
      _m.compose(_p, _q, _s);
      this.inkMesh.setMatrixAt(i, _m);
      // coloured paper on top
      _s.set(this.sx[i] * s, this.sy[i] * s, 1);
      _m.compose(_p, _q, _s);
      this.colorMesh.setMatrixAt(i, _m);
    }
    if (any) {
      this.inkMesh.instanceMatrix.needsUpdate = true;
      this.colorMesh.instanceMatrix.needsUpdate = true;
    }
  }

  reset(): void {
    _m.makeScale(0, 0, 0);
    _m.setPosition(0, DEAD_Y, 0);
    for (let i = 0; i < this.cap; i++) {
      this.life[i] = 0;
      this.settled[i] = 0;
      this.inkMesh.setMatrixAt(i, _m);
      this.colorMesh.setMatrixAt(i, _m);
    }
    this.inkMesh.instanceMatrix.needsUpdate = true;
    this.colorMesh.instanceMatrix.needsUpdate = true;
  }
}
