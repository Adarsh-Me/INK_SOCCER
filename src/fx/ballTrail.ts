/**
 * INK STRIKER — ball ink ribbon.
 *
 * A fast ball used to be a teleporting speck. This draws a hard-edged ink
 * ribbon behind it, sampled at physics rate and billboarded to the camera:
 *
 *   ink | accent | bright core | accent | ink
 *
 * Five flat colour bands with a duplicated boundary row between them, so the
 * strip has DRAWN ink outlines and cel colour bands instead of a soft glow
 * gradient. Gold when the strike is charged/hot, white-blue otherwise.
 *
 * Lifecycle: samples are recorded while the ball is fast (>= 12 m/s) and age
 * out over 0.16–0.28 s (0.22 s flat for a hot shot). When the ball slows or
 * stops no new samples are pushed, so the tail simply tapers and fades.
 * A teleport (> 6 m in one sample) clears the streak instead of drawing a
 * bogus line across the pitch.
 *
 * Cost: one Mesh, one BufferGeometry, zero per-frame allocation. The vertex
 * buffers are sized once for MAX samples; only the live prefix is rewritten.
 */
import * as THREE from 'three';
import { HEX } from '../render/palette';

const MAX = 48;                         // ring-buffer samples (~0.4 s at 120 Hz)
const ROWS = 10;                        // 5 bands * 2 rows (duplicated edges = hard colour seams)
const VERTS = MAX * ROWS;
const MAX_SEGS = MAX - 1;
const INDICES = MAX_SEGS * (ROWS - 1) * 6;

const SPEED_MIN = 12;                   // m/s: passes (19) & shots (13.5+) trail; sprint dribble (11.6) does not
const SPEED_FULL = 17;                  // m/s: full width / opacity (passes & shots)
const LIFE_HOT = 0.22;                  // s: a hot tail short enough to sit behind the ball
const LIFE_COOL_MIN = 0.16;             // s: slower balls leave a short tail
const LIFE_COOL = 0.28;                 // s: a full-speed pass/shot
const MAX_GAP_SQ = 36;                  // 6 m between samples = teleport, restart the streak

// Row layout across the ribbon: -1..1 is the half-width. The duplicated
// fractions (-0.84, -0.36, 0.36, 0.84) make each band a flat cel colour; the
// ink border is kept to 16% a side so a slim ribbon reads as ink, not a pipe.
const ROW_FRAC = [-1.0, -0.84, -0.84, -0.36, -0.36, 0.36, 0.36, 0.84, 0.84, 1.0] as const;
// Colour index per row: 0 = ink, 1 = accent, 2 = bright core.
const ROW_COL = [0, 0, 1, 1, 2, 2, 1, 1, 0, 0] as const;

// Linear working-space colours (THREE.Color(hex) converts sRGB -> linear).
const INK = new THREE.Color(HEX.ink);
const COOL_ACCENT = new THREE.Color(HEX.grassLineGlowBlue); // 0x4db8ff
const COOL_CORE = new THREE.Color(0xeaf8ff);                // white-blue
const HOT_ACCENT = new THREE.Color(HEX.gold);               // 0xf2c14e
const HOT_CORE = new THREE.Color(HEX.sun);                  // 0xfff3cf

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const _camPos = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _sA = new THREE.Vector3();
const _sB = new THREE.Vector3();
const _side = new THREE.Vector3();
const _pPrev = new THREE.Vector3();
const _pNext = new THREE.Vector3();

export class InkBallTrail {
  readonly mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private posArr: Float32Array;
  private colArr: Float32Array;

  // ring-buffer samples
  private sx = new Float32Array(MAX);
  private sy = new Float32Array(MAX);
  private sz = new Float32Array(MAX);
  private age = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private speed = new Float32Array(MAX);
  private hot = new Uint8Array(MAX);
  private head = 0;
  private count = 0;

  constructor() {
    this.posArr = new Float32Array(VERTS * 3);
    this.colArr = new Float32Array(VERTS * 4);

    const indices = new Uint16Array(INDICES);
    let ii = 0;
    for (let s = 0; s < MAX_SEGS; s++) {
      const a0 = s * ROWS;
      const b0 = (s + 1) * ROWS;
      for (let r = 0; r < ROWS - 1; r++) {
        const a = a0 + r, b = a0 + r + 1, c = b0 + r, d = b0 + r + 1;
        indices[ii++] = a; indices[ii++] = b; indices[ii++] = d;
        indices[ii++] = a; indices[ii++] = d; indices[ii++] = c;
      }
    }

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.posArr, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colArr, 4);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('color', this.colAttr);
    this.geo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geo.setDrawRange(0, 0);

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = 'inkBallTrail';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
  }

  /** Live sample count (debug / harness). */
  get sampleCount(): number { return this.count; }

  /** Drop the current streak (kickoff, teleport, reset). */
  clear(): void {
    this.count = 0;
    this.head = 0;
    this.mesh.visible = false;
    this.geo.setDrawRange(0, 0);
  }

  /**
   * Record one ball position. Call at physics rate (or every render frame —
   * both work; physics rate gives a smoother arc and survives `simulate()`).
   * @param pos   ball position
   * @param speed ball speed (m/s)
   * @param hot   charged/hot strike -> gold ribbon
   */
  push(pos: THREE.Vector3, speed: number, hot: boolean): void {
    if (!(speed > SPEED_MIN)) return;
    if (this.count > 0) {
      const last = (this.head - 1 + MAX) % MAX;
      const dx = pos.x - this.sx[last], dy = pos.y - this.sy[last], dz = pos.z - this.sz[last];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < 0.0016) return;          // < 4 cm: duplicate sample
      if (d2 > MAX_GAP_SQ) this.clear(); // teleport: do not connect the two spots
    }
    // Faster balls keep their ink longer; hot shots get the full ribbon.
    const sp = clamp01((speed - SPEED_MIN) / (SPEED_FULL - SPEED_MIN));
    const i = this.head;
    this.sx[i] = pos.x; this.sy[i] = pos.y; this.sz[i] = pos.z;
    this.speed[i] = speed;
    this.hot[i] = hot ? 1 : 0;
    this.age[i] = 0;
    this.life[i] = hot ? LIFE_HOT : LIFE_COOL_MIN + (LIFE_COOL - LIFE_COOL_MIN) * sp;
    this.head = (this.head + 1) % MAX;
    if (this.count < MAX) this.count++;
  }

  /** Age samples, rebuild the live ribbon for this frame, billboard to the camera. */
  update(dt: number, camera: THREE.Camera): void {
    if (this.count === 0) {
      if (this.mesh.visible) { this.mesh.visible = false; this.geo.setDrawRange(0, 0); }
      return;
    }

    // advance ages and expire from the tail (oldest sample first)
    const d = dt > 0.1 ? 0.1 : dt < 0 ? 0 : dt;
    for (let k = 0; k < this.count; k++) {
      const idx = (this.head - this.count + k + MAX) % MAX;
      this.age[idx] += d;
    }
    while (this.count > 0) {
      const tail = (this.head - this.count + MAX) % MAX;
      if (this.age[tail] <= this.life[tail]) break;
      this.count--;
    }
    if (this.count < 2) {
      this.mesh.visible = false;
      this.geo.setDrawRange(0, 0);
      return;
    }

    _camPos.copy(camera.position);
    _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

    const posArr = this.posArr;
    const colArr = this.colArr;
    let vi = 0;
    let ci = 0;

    for (let k = 0; k < this.count; k++) {
      const idx = (this.head - this.count + k + MAX) % MAX;
      const x = this.sx[idx], y = this.sy[idx], z = this.sz[idx];

      // tangent from the neighbours (one-sided at the ends)
      if (k > 0) {
        const p = (this.head - this.count + k - 1 + MAX) % MAX;
        _pPrev.set(this.sx[p], this.sy[p], this.sz[p]);
      } else {
        _pPrev.set(x, y, z);
      }
      if (k < this.count - 1) {
        const n = (this.head - this.count + k + 1 + MAX) % MAX;
        _pNext.set(this.sx[n], this.sy[n], this.sz[n]);
      } else {
        _pNext.set(x, y, z);
      }
      _tan.subVectors(_pNext, _pPrev);
      const tLen = _tan.length();
      if (tLen < 1e-5) {
        // almost stationary sample: use the chord to the next live sample or camera right
        _tan.copy(_camRight);
      } else {
        _tan.multiplyScalar(1 / tLen);
      }

      // camera-facing width: cross(tangent, toCamera), blended with the camera
      // right vector when the ball flies away from / toward the lens so the
      // ribbon never collapses edge-on or spins around its axis.
      _toCam.set(_camPos.x - x, _camPos.y - y, _camPos.z - z);
      const vLen = _toCam.length();
      if (vLen > 1e-5) _toCam.multiplyScalar(1 / vLen);
      _sA.crossVectors(_tan, _toCam);
      const lenA = _sA.length();
      _sB.copy(_camRight).addScaledVector(_tan, -_camRight.dot(_tan));
      let lenB = _sB.length();
      if (lenB < 1e-4) {
        _sB.copy(_camUp).addScaledVector(_tan, -_camUp.dot(_tan));
        lenB = _sB.length();
      }
      _side.set(0, 0, 0);
      if (lenB > 1e-4) {
        const w = clamp01((lenA - 0.10) / 0.35);
        _sB.multiplyScalar((1 - w) / lenB);
        if (lenA > 1e-4) _sA.multiplyScalar(w / lenA);
        _side.addVectors(_sA, _sB);
        const sl = _side.length();
        if (sl > 1e-5) _side.multiplyScalar(1 / sl);
      } else {
        _side.copy(_camRight);
      }

      const age = this.age[idx];
      const life = this.life[idx];
      const f = clamp01(1 - age / life);          // 1 = head, 0 = expired tail
      // Also taper by position along the strip: keeps the tail feathered even
      // when the sim is stepped without rendering every frame (harness simulate()).
      const idxT = this.count > 1 ? k / (this.count - 1) : 1;
      const shape = Math.min(f, 0.04 + 0.96 * idxT);
      const sp = clamp01((this.speed[idx] - SPEED_MIN) / (SPEED_FULL - SPEED_MIN));
      const hot = this.hot[idx] === 1;

      // Slim ribbon: 0.26–0.30 m wide at full speed, i.e. about half the ball
      // (the old 0.15 + 0.16*sp ≈ 0.69 m slab read as a golden pillar). Hot
      // shots stay slightly narrower than cool passes and taper to a point at
      // both ends, so the ribbon sits behind the ball and never around the foot.
      const halfW = (0.055 + 0.075 * sp) * (hot ? 1.05 : 1.15) * (0.26 + 0.74 * shape);
      // solid near the head, linear fade over the last ~55% of the life; hot
      // is pulled a touch off full opacity so it reads as ink, not a light beam
      const alpha = (shape >= 0.55 ? 1 : shape / 0.55) * (0.58 + 0.42 * sp) * (hot ? 0.86 : 1);

      // pick the 3 band colours for this sample (hot: gold, cool: white-blue)
      const inkR = INK.r, inkG = INK.g, inkB = INK.b;
      const accR = hot ? HOT_ACCENT.r : COOL_ACCENT.r;
      const accG = hot ? HOT_ACCENT.g : COOL_ACCENT.g;
      const accB = hot ? HOT_ACCENT.b : COOL_ACCENT.b;
      const corR = hot ? HOT_CORE.r : COOL_CORE.r;
      const corG = hot ? HOT_CORE.g : COOL_CORE.g;
      const corB = hot ? HOT_CORE.b : COOL_CORE.b;

      for (let r = 0; r < ROWS; r++) {
        const off = ROW_FRAC[r] * halfW;
        posArr[vi++] = x + _side.x * off;
        posArr[vi++] = y + _side.y * off;
        posArr[vi++] = z + _side.z * off;
        const band = ROW_COL[r];
        if (band === 0) {
          colArr[ci++] = inkR; colArr[ci++] = inkG; colArr[ci++] = inkB; colArr[ci++] = alpha;
        } else if (band === 1) {
          colArr[ci++] = accR; colArr[ci++] = accG; colArr[ci++] = accB; colArr[ci++] = alpha;
        } else {
          colArr[ci++] = corR; colArr[ci++] = corG; colArr[ci++] = corB; colArr[ci++] = alpha;
        }
      }
    }

    this.geo.setDrawRange(0, (this.count - 1) * (ROWS - 1) * 6);
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.mesh.visible = true;
  }
}
