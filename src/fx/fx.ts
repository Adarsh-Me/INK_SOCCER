/**
 * INK STRIKER — pooled gameplay FX.
 *
 * One Fx owns every impact-effect in the match:
 *
 *   • InkBallTrail  — hard cel ribbon behind a fast ball (gold when hot). See ballTrail.ts.
 *   • glow sprites  — pooled soft sparks / snow dust (InstancedMesh, 600).
 *   • SnowChunks    — cel-shaded, ink-outlined snow clods (see debris.ts).
 *   • Confetti      — ink-rimmed hard paper pieces for goal celebrations (see debris.ts).
 *   • shock rings   — low expanding ground rings with an ink rim (landing, dodge, kick, goal).
 *   • impact flash  — billboarded ink-outlined 8-point star + ring at the kick contact point.
 *   • charge rings  — the gold LMB charge ring under each player (existing API).
 *
 * Everything is fixed-capacity and pooled; no per-frame allocation. All timing
 * is driven by `update(dt, camera)` — call it once per rendered frame. The
 * trail is sampled in `ballTrail(...)` (physics rate preferred) and drawn in
 * `update`; jump landings and dodge activations are edge-detected by
 * `playerBursts(players)` so main.ts needs no extra state for them.
 */
import * as THREE from 'three';
import { CONFIG } from '../core/config';
import type { PlayerState } from '../core/types';
import { HEX } from '../render/palette';
import { InkBallTrail } from './ballTrail';
import { Confetti, SnowChunks } from './debris';

const GLOW_CAP = 600;
const CHUNK_CAP = 180;
const CONFETTI_CAP = 320;            // holds both goal waves (150 + 110) without wrapping
const RING_CAP = 8;
const FLASH_CAP = 6;

const DEAD_Y = -60;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const TAU = Math.PI * 2;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

// Per-frame scratch — never read across calls, never allocated in the loop.
const dummy = new THREE.Object3D();
const col = new THREE.Color();
const _fq = new THREE.Quaternion();
const _fq2 = new THREE.Quaternion();

// Ring band styles. Thick = the bold cel hoop used for small impact rings.
// Thin = an accent ring whose band stays slim even when it sweeps out to 5 m
// (dodge, hot kick, the second goal pulse) so it never reads as a second hoop.
const RING_THICK_INK = new THREE.RingGeometry(0.72, 1.06, 44);
const RING_THICK_COL = new THREE.RingGeometry(0.80, 0.98, 44);
const RING_THIN_INK = new THREE.RingGeometry(0.895, 1.025, 56);
const RING_THIN_COL = new THREE.RingGeometry(0.925, 0.995, 56);

interface ShockSlot {
  ink: THREE.Mesh;
  col: THREE.Mesh;
  age: number;
  life: number;
  delay: number;
  x: number;
  y: number;
  z: number;
  r0: number;
  r1: number;
  thin: boolean;
  active: boolean;
}

interface FlashSlot {
  star: THREE.Mesh;
  starInk: THREE.Mesh;
  ring: THREE.Mesh;
  ringInk: THREE.Mesh;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  power: number;
  active: boolean;
}

/** 8-point hard star with an ink-outlined copy slightly larger behind it. */
function makeStarGeo(outer: number, inner: number, spikes: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  const n = spikes * 2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

export class Fx {
  group = new THREE.Group();

  // ── glow sprites ──────────────────────────────────────────────────────────
  private mesh: THREE.InstancedMesh;
  private cap = GLOW_CAP;
  private px = new Float32Array(GLOW_CAP * 3); private vx = new Float32Array(GLOW_CAP * 3);
  private life = new Float32Array(GLOW_CAP); private maxLife = new Float32Array(GLOW_CAP);
  private size = new Float32Array(GLOW_CAP); private grav = new Float32Array(GLOW_CAP);
  private cursor = 0;

  // ── hard-shape pools ──────────────────────────────────────────────────────
  private trail: InkBallTrail;
  private chunks: SnowChunks;
  private confetti: Confetti;
  private shock: ShockSlot[] = [];
  private shockCursor = 0;
  private flashes: FlashSlot[] = [];
  private flashCursor = 0;
  private trailSparkT = 0;

  // ── charge rings (existing API) ───────────────────────────────────────────
  private rings: THREE.Mesh[] = [];

  // ── goal celebration second wave ──────────────────────────────────────────
  private goalSecondT = -1;
  private goalTeam = 0;
  private goalX = 0;
  private goalZ = 0;

  // ── landing / dodge edge detection ────────────────────────────────────────
  private prevJumpT = new Float32Array(8).fill(9);
  private prevShieldT = new Float32Array(8);

  constructor(glowTex: THREE.Texture) {
    // 1. Glow sprites (soft sparks, snow dust) — one instanced draw.
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex, transparent: true, depthWrite: false, opacity: 0.88, toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, GLOW_CAP);
    this.mesh.name = 'fxGlow';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
    for (let i = 0; i < GLOW_CAP; i++) {
      dummy.position.set(0, DEAD_Y, 0); dummy.scale.setScalar(0.001);
      dummy.quaternion.identity(); dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);
      this.mesh.setColorAt(i, col.setHex(0xffffff));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.group.add(this.mesh);

    // 2. Ink ribbon behind the ball.
    this.trail = new InkBallTrail();
    this.group.add(this.trail.mesh);

    // 3. Snow chunks (cel icosahedra + ink hull).
    this.chunks = new SnowChunks(CHUNK_CAP);
    this.group.add(this.chunks.mesh);

    // 4. Confetti (hard ink-rimmed paper).
    this.confetti = new Confetti(CONFETTI_CAP);
    this.group.add(this.confetti.group);

    // 5. Charge rings under players (kept from the original API).
    const chargeGeo = new THREE.RingGeometry(0.55, 0.72, 40);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.MeshBasicMaterial({
        color: 0xffd23c, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      });
      const r = new THREE.Mesh(chargeGeo, m);
      r.rotation.x = -Math.PI / 2; r.position.y = 0.03; r.renderOrder = 4;
      this.rings.push(r); this.group.add(r);
    }

    // 6. Low expanding shock rings — ink rim + bright hard ring, one pair per slot.
    for (let i = 0; i < RING_CAP; i++) {
      const inkMat = new THREE.MeshBasicMaterial({
        color: HEX.ink, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      });
      const colMat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      });
      const ink = new THREE.Mesh(RING_THICK_INK, inkMat);
      ink.rotation.x = -Math.PI / 2; ink.position.y = 0.04; ink.renderOrder = 4; ink.visible = false;
      const ring = new THREE.Mesh(RING_THICK_COL, colMat);
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.045; ring.renderOrder = 5; ring.visible = false;
      this.group.add(ink, ring);
      this.shock.push({ ink, col: ring, age: 0, life: 1, delay: 0, x: 0, y: 0.045, z: 0, r0: 1, r1: 2, thin: false, active: false });
    }

    // 7. Impact flash — billboarded ink-outlined star (+ optional ring). The
    // star is sized as a punchy contact pop; the hot kick and the goal use the
    // star alone so it never turns into a ringed sun-medallion on top of the
    // ground rings. Cool kicks keep the original star + ring impact.
    const starGeo = makeStarGeo(0.32, 0.115, 8);
    const starInkGeo = makeStarGeo(0.42, 0.165, 8);
    const flashRingGeo = new THREE.RingGeometry(0.56, 0.74, 36);
    const flashRingInkGeo = new THREE.RingGeometry(0.46, 0.86, 36);
    const flatMat = (color: number): THREE.MeshBasicMaterial => {
      return new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0, depthWrite: false, depthTest: false,
        side: THREE.DoubleSide, toneMapped: false,
      });
    };
    for (let i = 0; i < FLASH_CAP; i++) {
      const ringInk = new THREE.Mesh(flashRingInkGeo, flatMat(HEX.ink));
      const ring = new THREE.Mesh(flashRingGeo, flatMat(0x8fdcff));
      const starInk = new THREE.Mesh(starInkGeo, flatMat(HEX.ink));
      const star = new THREE.Mesh(starGeo, flatMat(0xfff4b8));
      ringInk.renderOrder = 10; ring.renderOrder = 11; starInk.renderOrder = 12; star.renderOrder = 13;
      for (const m of [ringInk, ring, starInk, star]) { m.visible = false; m.frustumCulled = false; this.group.add(m); }
      this.flashes.push({
        star, starInk, ring, ringInk,
        age: 0, life: 0.28, x: 0, y: 0, z: 0, power: 1, active: false,
      });
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Glow pool primitives
  // ═══════════════════════════════════════════════════════════════════════════

  /** Emit one glow sprite. Internal fast path; never allocates. */
  private glow(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, size: number, colorHex: number, gravity: number,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % GLOW_CAP;
    const o = i * 3;
    this.px[o] = x; this.px[o + 1] = y; this.px[o + 2] = z;
    this.vx[o] = vx; this.vx[o + 1] = vy; this.vx[o + 2] = vz;
    this.life[i] = this.maxLife[i] = life;
    this.size[i] = size;
    this.grav[i] = gravity;
    this.mesh.setColorAt(i, col.setHex(colorHex));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Generic radial glow burst — public API used by main.ts for blocked tackles / posts. */
  burst(x: number, y: number, z: number, count: number, speed: number, life: number, size: number, colorHex: number, gravity = 6, upBias = 0.5): void {
    for (let n = 0; n < count; n++) {
      const a = Math.random() * TAU, r = Math.random();
      const sp = speed * (0.35 + 0.65 * r);
      this.glow(
        x + (Math.random() - 0.5) * 0.12, y, z + (Math.random() - 0.5) * 0.12,
        Math.cos(a) * sp, speed * (0.3 + Math.random() * upBias), Math.sin(a) * sp,
        life * (0.55 + Math.random() * 0.65), size * (0.6 + Math.random() * 0.8), colorHex, gravity,
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Hard-shape emitters
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Low expanding ring on the snow with an ink rim. `thin` picks the slim
   * accent band (for dodge / hot kick / the second goal pulse); `delay` lets a
   * follow-up ring start a beat after the first instead of stacking on it.
   */
  private ring(x: number, z: number, r0: number, r1: number, life: number, colorHex: number, y = 0.045, thin = false, delay = 0): void {
    let slot: ShockSlot | null = null;
    for (let i = 0; i < this.shock.length; i++) {
      const s = this.shock[i];
      if (!s.active) { slot = s; break; }
    }
    if (!slot) {
      slot = this.shock[this.shockCursor];
      this.shockCursor = (this.shockCursor + 1) % this.shock.length;
    }
    slot.active = true;
    slot.age = 0; slot.life = life; slot.delay = delay; slot.thin = thin;
    slot.x = x; slot.z = z; slot.y = y;
    slot.r0 = r0; slot.r1 = r1;
    (slot.col.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    slot.ink.geometry = thin ? RING_THIN_INK : RING_THICK_INK;
    slot.col.geometry = thin ? RING_THIN_COL : RING_THICK_COL;
    slot.ink.position.set(x, y - 0.005, z);
    slot.col.position.set(x, y, z);
    const show = delay <= 0;
    slot.ink.visible = show; slot.col.visible = show;
  }

  /**
   * Drop every live ring + flash. The goal takes over the frame: kick/dodge
   * hoops and stars from a beat earlier must not pile on top of its own ring.
   */
  private clearTransientShapes(): void {
    for (const s of this.shock) {
      s.active = false; s.delay = 0;
      s.ink.visible = false; s.col.visible = false;
    }
    for (const f of this.flashes) {
      f.active = false;
      f.star.visible = f.starInk.visible = f.ring.visible = f.ringInk.visible = false;
    }
  }

  /** Star (+ optional ring) flash at a contact point (billboarded to the camera). */
  private flash(x: number, y: number, z: number, power: number, hot: boolean, withRing = true, lifeMul = 1): void {
    let slot: FlashSlot | null = null;
    for (let i = 0; i < this.flashes.length; i++) {
      if (!this.flashes[i].active) { slot = this.flashes[i]; break; }
    }
    if (!slot) {
      slot = this.flashes[this.flashCursor];
      this.flashCursor = (this.flashCursor + 1) % this.flashes.length;
    }
    slot.active = true;
    slot.age = 0;
    slot.life = (0.17 + 0.085 * clamp(power, 0.4, 1.5)) * lifeMul;
    slot.x = x; slot.y = y; slot.z = z;
    slot.power = clamp(power, 0.4, 1.6);
    (slot.star.material as THREE.MeshBasicMaterial).color.setHex(hot ? 0xfff4b8 : 0xf4fcff);
    (slot.ring.material as THREE.MeshBasicMaterial).color.setHex(hot ? 0xffd23c : 0x8fdcff);
    slot.star.visible = slot.starInk.visible = true;
    slot.ring.visible = slot.ringInk.visible = withRing;
  }

  /** Throw a ring of snow chunks outward at ground level. */
  private chunkRing(x: number, z: number, count: number, speed: number, up: number, sizeMin: number, sizeMax: number, lifeMin: number, lifeMax: number, radius = 0.2): void {
    for (let k = 0; k < count; k++) {
      const a = (k / count) * TAU + (Math.random() - 0.5) * 0.4;
      const sp = speed * (0.72 + Math.random() * 0.55);
      const rd = radius * (0.7 + Math.random() * 0.6);
      this.chunks.emit(
        x + Math.cos(a) * rd, 0.1 + Math.random() * 0.14, z + Math.sin(a) * rd,
        Math.cos(a) * sp, up * (0.65 + Math.random() * 0.8), Math.sin(a) * sp,
        sizeMin + Math.random() * (sizeMax - sizeMin), lifeMin + Math.random() * (lifeMax - lifeMin),
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Gameplay events
  // ═══════════════════════════════════════════════════════════════════════════

  /** Snow spray for running / sliding / kicking. Keeps its original call signature. */
  snowKick(x: number, y: number, z: number, dirX: number, dirZ: number, power = 1): void {
    const p = clamp(power, 0.2, 1.5);
    const dl = Math.hypot(dirX, dirZ);
    const dx = dl > 0.01 ? dirX / dl : 0, dz = dl > 0.01 ? dirZ / dl : 0;
    const gy = Math.max(y, 0.12);
    // soft snow dust
    const n = Math.round(7 + p * 10);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * TAU;
      const sp = (1.5 + Math.random() * 2.2) * (0.6 + p * 0.8);
      this.glow(
        x + (Math.random() - 0.5) * 0.14, gy + Math.random() * 0.08, z + (Math.random() - 0.5) * 0.14,
        Math.cos(a) * sp + dx * sp * 0.7, 0.9 + Math.random() * (1.2 + p * 1.1), Math.sin(a) * sp + dz * sp * 0.7,
        0.26 + Math.random() * (0.2 + p * 0.14), 0.16 + p * 0.09 + Math.random() * 0.08, 0xeaf3ff, 8,
      );
    }
    // small snow bits — fewer on the high-frequency spray calls; the soft dust
    // carries the spray read while the foot puffs carry the hard shapes
    const cn = Math.round(0.5 + p * 2.2);
    for (let k = 0; k < cn; k++) {
      const a = Math.random() * TAU;
      const sp = (1.8 + Math.random() * 2.2) * (0.55 + p * 0.8);
      this.chunks.emit(
        x + Math.cos(a) * 0.12, 0.1 + Math.random() * 0.1, z + Math.sin(a) * 0.12,
        Math.cos(a) * sp + dx * sp * 0.6, 1.4 + Math.random() * (1.4 + p * 1.2), Math.sin(a) * sp + dz * sp * 0.6,
        0.04 + Math.random() * 0.05, 0.32 + Math.random() * 0.22,
      );
    }
  }

  /**
   * KICK IMPACT — star + ring flash at the ball contact point, directional snow
   * spray, a low ground ring and (for a charged strike) gold/pink embers.
   * Call from the shoot/pass/flick/lob events; pass the ball velocity direction.
   * @param power 0.35 pass … 1.0 full charged shot (same value as the event's power)
   */
  kickBurst(x: number, y: number, z: number, dirX: number, dirZ: number, power = 1): void {
    const p = clamp(power, 0.25, 1.4);
    const hot = p > 0.72;
    const gy = Math.max(y, 0.12);
    const dl = Math.hypot(dirX, dirZ);
    const dx = dl > 0.01 ? dirX / dl : 0, dz = dl > 0.01 ? dirZ / dl : 0;

    // Hot: star only, and a shorter pop (0.8x life) — its billboard ring was
    // stacking on the slim gold ground ring + the player's own marker at the
    // foot, and the star must be gone before the ribbon is at full length.
    // Cool kicks keep the original star + ring.
    if (hot) this.flash(x, gy + 0.06, z, 0.65 + 0.3 * p, true, false, 0.8);
    else this.flash(x, gy + 0.06, z, 0.7 + 0.5 * p, false, true);
    // A hot strike gets one slim gold accent ring; passes/flicks keep the bold
    // ice hoop. (A thick 2.6 m gold hoop on top of the player's own marker was
    // what made the charged kick look like a pillar with a pedestal.)
    this.ring(x, z, 0.4, 1.35 + p * 0.95, 0.32, hot ? HEX.gold : 0x8fdcff, 0.045, hot);

    // snow + spark spray, biased along the strike direction
    const gn = Math.round(14 + p * 18);
    for (let k = 0; k < gn; k++) {
      const a = Math.random() * TAU;
      const sp = (2.0 + Math.random() * 2.6) * (0.6 + p * 0.8);
      const ember = k < gn * 0.26;
      const c = ember ? (Math.random() < 0.55 ? HEX.gold : HEX.pinkTrail) : 0xeef6ff;
      this.glow(
        x + (Math.random() - 0.5) * 0.16, gy + Math.random() * 0.12, z + (Math.random() - 0.5) * 0.16,
        Math.cos(a) * sp * 0.7 + dx * sp * 1.25, 1.0 + Math.random() * (1.6 + p * 1.6), Math.sin(a) * sp * 0.7 + dz * sp * 1.25,
        0.26 + Math.random() * 0.28, (0.16 + p * 0.12) * (0.7 + Math.random() * 0.6), c, 6.5,
      );
    }
    if (hot) {
      // embers thrown along the shot line — the "hot" read
      for (let k = 0; k < 9; k++) {
        const sp = 3.2 + Math.random() * 4.0;
        this.glow(
          x, gy + 0.12, z,
          dx * sp + (Math.random() - 0.5) * 2.2, 1.8 + Math.random() * 3.0, dz * sp + (Math.random() - 0.5) * 2.2,
          0.28 + Math.random() * 0.22, 0.19 + Math.random() * 0.12,
          Math.random() < 0.55 ? HEX.gold : HEX.pinkTrail, 5,
        );
      }
    }
    // snow clods thrown out of the contact patch
    const cn = Math.round(6 + p * 10);
    for (let k = 0; k < cn; k++) {
      const a = Math.random() * TAU;
      const sp = (2.2 + Math.random() * 2.6) * (0.55 + p * 0.8);
      this.chunks.emit(
        x + Math.cos(a) * 0.15, gy + Math.random() * 0.12, z + Math.sin(a) * 0.15,
        Math.cos(a) * sp * 0.8 + dx * sp * 1.1, 1.6 + Math.random() * (2.0 + p * 1.5), Math.sin(a) * sp * 0.8 + dz * sp * 1.1,
        0.06 + Math.random() * 0.075, 0.4 + Math.random() * 0.28,
      );
    }
  }

  /** Jump landing: a ring of snow chunks + a low expanding ice ring. */
  landingBurst(x: number, z: number, power = 1): void {
    const p = clamp(power, 0.5, 1.8);
    // One bold ice ring (the old inner white ring stacked directly on top of it).
    this.ring(x, z, 0.35, 1.55 + p * 0.65, 0.36, 0xbfe6ff);
    this.chunkRing(x, z, Math.round(15 + p * 7), 2.4 + p * 0.9, 2.0 + p * 0.9, 0.06, 0.135, 0.42, 0.72, 0.2);
    // low snow dust kicked out around the feet
    const gn = Math.round(12 + p * 6);
    for (let k = 0; k < gn; k++) {
      const a = Math.random() * TAU;
      const sp = (1.4 + Math.random() * 2.2) * (0.7 + p * 0.4);
      this.glow(
        x + Math.cos(a) * 0.2, 0.1 + Math.random() * 0.14, z + Math.sin(a) * 0.2,
        Math.cos(a) * sp, 0.5 + Math.random() * 1.2, Math.sin(a) * sp,
        0.32 + Math.random() * 0.2, 0.2 + Math.random() * 0.1, 0xeaf3ff, 5.5,
      );
    }
  }

  /**
   * Space-dodge activation: ONE thin gold accent ring + a compact snow kick +
   * gold/pink sparks. The shield aura already draws the dodge state, so this
   * stays an accent instead of adding a second thick gold hoop.
   */
  dodgeBurst(x: number, z: number): void {
    this.ring(x, z, 0.45, 1.85, 0.34, HEX.gold, 0.045, true);
    this.chunkRing(x, z, 12, 2.6, 1.6, 0.055, 0.115, 0.36, 0.6, 0.22);
    for (let k = 0; k < 11; k++) {
      const a = Math.random() * TAU;
      const sp = 2.0 + Math.random() * 2.6;
      this.glow(
        x + Math.cos(a) * 0.2, 0.2 + Math.random() * 0.5, z + Math.sin(a) * 0.2,
        Math.cos(a) * sp, 0.9 + Math.random() * 2.2, Math.sin(a) * sp,
        0.3 + Math.random() * 0.24, 0.2 + Math.random() * 0.12,
        Math.random() < 0.6 ? HEX.gold : HEX.pinkTrail, 4.5,
      );
    }
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * TAU;
      const sp = 1.2 + Math.random() * 1.6;
      this.glow(
        x + Math.cos(a) * 0.15, 0.12 + Math.random() * 0.1, z + Math.sin(a) * 0.15,
        Math.cos(a) * sp, 0.5 + Math.random(), Math.sin(a) * sp,
        0.3 + Math.random() * 0.18, 0.2 + Math.random() * 0.08, 0xeaf3ff, 5.5,
      );
    }
  }

  /** Slide / punch win: snow wave + clods + a short ice ring + a few gold sparks. */
  tackleBurst(x: number, z: number): void {
    this.ring(x, z, 0.35, 1.9, 0.38, 0xbfe6ff);
    this.chunkRing(x, z, 13, 2.8, 2.0, 0.06, 0.13, 0.4, 0.68, 0.2);
    this.burst(x, 0.25, z, 22, 4.2, 0.5, 0.24, 0xdfe9ff, 8, 0.5);
    this.burst(x, 0.5, z, 6, 3.2, 0.4, 0.24, HEX.gold, 5, 0.7);
  }

  /** Ball ground bounce: dust + a few clods, with a small ring for a hard bounce. */
  bouncePuff(x: number, z: number, vol: number): void {
    if (vol <= 0.12) return;
    const p = clamp(vol, 0.12, 1.3);
    const gy = 0.12;
    const n = Math.round(4 + p * 7);
    for (let k = 0; k < n; k++) {
      const a = Math.random() * TAU;
      const sp = (1.2 + Math.random() * 1.8) * (0.6 + p * 0.7);
      this.glow(
        x + (Math.random() - 0.5) * 0.16, gy + Math.random() * 0.1, z + (Math.random() - 0.5) * 0.16,
        Math.cos(a) * sp, 0.5 + Math.random() * (0.7 + p * 0.8), Math.sin(a) * sp,
        0.28 + Math.random() * 0.16, 0.16 + p * 0.08, 0xe8e2ff, 6,
      );
    }
    const cn = Math.round(p * 5);
    for (let k = 0; k < cn; k++) {
      const a = Math.random() * TAU;
      const sp = (1.2 + p * 1.6) * (0.7 + Math.random() * 0.5);
      this.chunks.emit(
        x + Math.cos(a) * 0.12, 0.1, z + Math.sin(a) * 0.12,
        Math.cos(a) * sp, 1.0 + Math.random() * (1.1 + p), Math.sin(a) * sp,
        0.05 + Math.random() * 0.05, 0.34 + Math.random() * 0.22,
      );
    }
    if (vol > 0.5) this.ring(x, z, 0.25, 0.9 + p * 0.6, 0.26, 0xdff2ff);
  }

  /**
   * Goal celebration: dense hard-ink confetti in team colour + gold is the
   * read. Live kick/dodge hoops and stars are cleared first; the goal then
   * draws one bold gold ground ring, one slim team-colour echo 90 ms later,
   * and a single quick star at the goal mouth — no double-ring medallion.
   */
  goalBurst(x: number, z: number, team: number): void {
    const teamCol = team === 0 ? 0x4db8ff : 0xff5a5a;

    // Start the celebration on a clean frame: drop any kick/dodge ring + flash
    // still live from the play that produced the goal.
    this.clearTransientShapes();

    this.emitGoalConfetti(x, z, team, 150);
    this.goalSecondT = 0.18;               // second wave lands inside the first 0.5 s
    this.goalTeam = team; this.goalX = x; this.goalZ = z;

    // restrained glow lift behind the paper (team + gold + a little white) —
    // was 174 sprites, now 78 so the confetti is what the eye lands on
    this.burst(x, 2.0, z, 38, 8.0, 1.15, 0.30, teamCol, 5, 1.3);
    this.burst(x, 2.0, z, 24, 6.0, 1.0, 0.26, HEX.gold, 5, 1.3);
    this.burst(x, 0.5, z, 16, 4.0, 0.8, 0.32, 0xffffff, 7, 0.9);

    // hard shapes: one bold gold ring + one slim delayed team echo; one star.
    this.ring(x, z, 0.65, 5.0, 0.56, HEX.gold);
    this.ring(x, z, 0.45, 4.1, 0.44, teamCol, 0.05, true, 0.09);
    this.flash(x, 2.2, z, 0.8, true, false, 0.8);  // single quick star, no medallion ring
    for (let k = 0; k < 12; k++) {
      const a = Math.random() * TAU;
      const sp = 2.6 + Math.random() * 3.4;
      this.chunks.emit(
        x + (Math.random() - 0.5) * 1.4, 0.2 + Math.random() * 0.5, z + (Math.random() - 0.5) * 3.0,
        Math.cos(a) * sp, 2.4 + Math.random() * 3.4, Math.sin(a) * sp,
        0.07 + Math.random() * 0.08, 0.55 + Math.random() * 0.4,
      );
    }
  }

  /**
   * One wave of goal confetti. Hard diamonds, team colour + gold + pink + paper.
   * Bigger pieces, wider spread and a stronger up-bias so the shower reads from
   * the chase camera instead of vanishing into 12-pixel specks at the goal mouth.
   */
  private emitGoalConfetti(x: number, z: number, team: number, count: number): void {
    const cTeam = team === 0 ? 0x4db8ff : 0xff5a5a;
    const cTeam2 = team === 0 ? 0x2b6fe4 : 0xe23b3b;
    const sign = x >= 0 ? -1 : 1; // drift back toward the pitch
    for (let k = 0; k < count; k++) {
      const ox = x + sign * (0.15 + Math.random() * 1.9);
      const oy = 1.0 + Math.random() * 2.5;
      const oz = z + (Math.random() - 0.5) * 6.4;
      const r = Math.random();
      const c = r < 0.40 ? cTeam : r < 0.58 ? cTeam2 : r < 0.80 ? HEX.gold
        : r < 0.90 ? HEX.pinkTrail : r < 0.96 ? HEX.paper : 0xffffff;
      this.confetti.emit(
        ox, oy, oz,
        sign * (1.0 + Math.random() * 5.5) + (Math.random() - 0.5) * 2.0,
        6.2 + Math.random() * 7.8,
        (Math.random() - 0.5) * 8.0,
        c, 0.21 + Math.random() * 0.20, 1.9 + Math.random() * 1.0,
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Ball trail (kickoff hook + per-step ribbon sampling)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Feed the ball trail one sample. Call once per physics step (preferred:
   * 120 Hz samples, complete under simulate()) or once per render frame.
   * The ribbon is aged and drawn inside `update(dt, camera)`.
   */
  ballTrail(dt: number, pos: THREE.Vector3, speed: number, hot: boolean): void {
    this.trail.push(pos, speed, hot);

    // A fast ball sheds a few hard little sparks: gold/pink when hot, ice-blue otherwise.
    this.trailSparkT -= dt;
    if (speed > 12 && this.trailSparkT <= 0) {
      this.trailSparkT = hot ? 0.042 : 0.05;
      const a = Math.random() * TAU;
      const sp = 0.4 + Math.random() * 1.3;
      this.glow(
        pos.x + (Math.random() - 0.5) * 0.14, pos.y + (Math.random() - 0.5) * 0.14, pos.z + (Math.random() - 0.5) * 0.14,
        Math.cos(a) * sp, 0.4 + Math.random() * 0.9, Math.sin(a) * sp,
        0.22 + Math.random() * 0.14,
        hot ? 0.16 + Math.random() * 0.09 : 0.14 + Math.random() * 0.07,
        hot ? (Math.random() < 0.5 ? HEX.gold : HEX.pinkTrail) : 0xbfe9ff,
        3,
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Player edge detection (jump landing + dodge activation)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Call once per physics step (or frame) with the players array. Watches
   * `jumpT` for the landing edge (crossing CONFIG.player.jumpAir) and `shieldT`
   * for the dodge rising edge, and emits the snow bursts itself — no extra
   * bookkeeping needed in main.ts.
   */
  playerBursts(players: readonly PlayerState[]): void {
    const n = players.length;
    if (this.prevJumpT.length < n) {
      const nj = new Float32Array(n).fill(9);
      nj.set(this.prevJumpT);
      this.prevJumpT = nj;
      const ns = new Float32Array(n);
      ns.set(this.prevShieldT);
      this.prevShieldT = ns;
    }
    const jumpAir = CONFIG.player.jumpAir;
    const sprintSpeed = CONFIG.player.sprintSpeed;
    for (let i = 0; i < n; i++) {
      const p = players[i];
      const js = p.jumpT;
      const pj = this.prevJumpT[i];
      // land: jumped from below jumpAir to at/above it. A kickoff reset snaps
      // jumpT to 9, which is outside the window and never fires.
      if (pj < jumpAir && js >= jumpAir && js < jumpAir + 0.4) {
        this.landingBurst(p.pos.x, p.pos.z, 1 + 0.3 * Math.min(1, p.speed / sprintSpeed));
      }
      this.prevJumpT[i] = js;

      const sh = p.shieldT;
      if (sh > 0 && this.prevShieldT[i] <= 0) this.dodgeBurst(p.pos.x, p.pos.z);
      this.prevShieldT[i] = sh;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Charge ring (existing API, unchanged behaviour)
  // ═══════════════════════════════════════════════════════════════════════════

  chargeRing(idx: number, x: number, z: number, active: boolean, frac: number, t: number): void {
    const r = this.rings[idx]; if (!r) return;
    const m = r.material as THREE.MeshBasicMaterial;
    const target = active ? 0.85 : 0;
    m.opacity += (target - m.opacity) * 0.35;
    const pul = 1 + Math.sin(t * 18) * 0.06 + frac * 0.35;
    r.scale.setScalar(pul); r.position.x = x; r.position.z = z;
    m.color.setHSL(0.13 - frac * 0.10, 1, 0.55);
    r.visible = m.opacity > 0.02;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Per-frame update
  // ═══════════════════════════════════════════════════════════════════════════

  update(dt: number, camera: THREE.Camera): void {
    const d = dt > 0.05 ? 0.05 : dt < 0 ? 0 : dt;

    // 1. Ball ribbon (ages samples, rebuilds the strip, billboards to camera).
    this.trail.update(dt, camera);

    // 2. Glow sprites.
    {
      let any = false;
      for (let i = 0; i < this.cap; i++) {
        if (this.life[i] <= 0) continue;
        any = true;
        this.life[i] -= d;
        const o = i * 3;
        if (this.life[i] <= 0) {
          dummy.position.set(0, DEAD_Y, 0); dummy.scale.setScalar(0.001); dummy.quaternion.identity();
        } else {
          this.vx[o + 1] -= this.grav[i] * d;
          const drag = Math.max(0, 1 - 0.9 * d);
          this.vx[o] *= drag; this.vx[o + 2] *= drag;
          this.px[o] += this.vx[o] * d; this.px[o + 1] += this.vx[o + 1] * d; this.px[o + 2] += this.vx[o + 2] * d;
          if (this.px[o + 1] < 0.05) { this.px[o + 1] = 0.05; this.vx[o + 1] *= -0.25; }
          const f = this.life[i] / this.maxLife[i];
          dummy.position.set(this.px[o], this.px[o + 1], this.px[o + 2]);
          dummy.quaternion.copy(camera.quaternion);
          dummy.scale.setScalar(Math.max(0.001, this.size[i] * (0.4 + 0.6 * Math.sqrt(f))));
        }
        dummy.updateMatrix();
        this.mesh.setMatrixAt(i, dummy.matrix);
      }
      if (any) this.mesh.instanceMatrix.needsUpdate = true;
    }

    // 3. Snow chunks + confetti.
    this.chunks.update(dt);
    this.confetti.update(dt);

    // 4. Low expanding shock rings.
    for (const s of this.shock) {
      if (!s.active) continue;
      if (s.delay > 0) {
        s.delay -= d;
        if (s.delay > 0) continue;
        s.ink.visible = true; s.col.visible = true;
      }
      s.age += d;
      if (s.age >= s.life) {
        s.active = false; s.ink.visible = false; s.col.visible = false;
        continue;
      }
      const k = s.age / s.life;
      const ease = 1 - (1 - k) * (1 - k);
      const r = s.r0 + (s.r1 - s.r0) * ease;
      s.ink.scale.setScalar(r);
      s.col.scale.setScalar(r);
      // hard cel hold, then a quick fade over the last half
      const op = k < 0.5 ? 1 : clamp01((1 - k) / 0.5);
      // thin accent rings hold a softer fill + rim so they stay an accent
      (s.col.material as THREE.MeshBasicMaterial).opacity = (s.thin ? 0.86 : 0.94) * op;
      (s.ink.material as THREE.MeshBasicMaterial).opacity = (s.thin ? 0.62 : 0.86) * op;
    }

    // 5. Impact flashes (billboarded star + ring).
    for (const f of this.flashes) {
      if (!f.active) continue;
      f.age += d;
      if (f.age >= f.life) {
        f.active = false;
        f.star.visible = f.starInk.visible = f.ring.visible = f.ringInk.visible = false;
        continue;
      }
      const k = f.age / f.life;
      const ease = 1 - (1 - k) * (1 - k);
      const aStar = k < 0.55 ? 1 : (1 - k) / 0.45;
      const aRing = k < 0.35 ? 1 : (1 - k) / 0.65;

      // star: pops out and spins around the view axis
      const ss = (0.7 + 1.25 * ease) * (0.72 + 0.38 * f.power);
      _fq.setFromAxisAngle(Z_AXIS, 0.35 + k * 1.15);
      _fq2.copy(camera.quaternion).multiply(_fq);
      f.star.quaternion.copy(_fq2); f.starInk.quaternion.copy(_fq2);
      f.star.position.set(f.x, f.y, f.z); f.starInk.position.copy(f.star.position);
      f.star.scale.setScalar(ss); f.starInk.scale.setScalar(ss);
      (f.star.material as THREE.MeshBasicMaterial).opacity = aStar;
      (f.starInk.material as THREE.MeshBasicMaterial).opacity = 0.95 * aStar;

      // ring: opens faster than the star
      const rs = (0.55 + 1.45 * ease) * (0.72 + 0.36 * f.power);
      f.ring.quaternion.copy(camera.quaternion); f.ringInk.quaternion.copy(camera.quaternion);
      f.ring.position.set(f.x, f.y, f.z); f.ringInk.position.copy(f.ring.position);
      f.ring.scale.setScalar(rs); f.ringInk.scale.setScalar(rs);
      (f.ring.material as THREE.MeshBasicMaterial).opacity = aRing;
      (f.ringInk.material as THREE.MeshBasicMaterial).opacity = 0.9 * aRing;
    }

    // 6. Second confetti wave, 0.3 s after the goal.
    if (this.goalSecondT >= 0) {
      this.goalSecondT -= d;
      if (this.goalSecondT <= 0) {
        this.goalSecondT = -1;
        this.emitGoalConfetti(this.goalX, this.goalZ, this.goalTeam, 110);
      }
    }
  }

  /** Clear every pool and the ribbon (optional kickoff hook). */
  reset(): void {
    this.trail.clear();
    for (let i = 0; i < this.cap; i++) {
      this.life[i] = 0;
      dummy.position.set(0, DEAD_Y, 0); dummy.scale.setScalar(0.001); dummy.quaternion.identity(); dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.chunks.reset();
    this.confetti.reset();
    for (const s of this.shock) { s.active = false; s.delay = 0; s.ink.visible = false; s.col.visible = false; }
    for (const f of this.flashes) {
      f.active = false;
      f.star.visible = f.starInk.visible = f.ring.visible = f.ringInk.visible = false;
    }
    for (const r of this.rings) {
      (r.material as THREE.MeshBasicMaterial).opacity = 0;
      r.visible = false;
    }
    this.goalSecondT = -1;
    this.trailSparkT = 0;
    this.prevJumpT.fill(9);
    this.prevShieldT.fill(0);
  }

  /** Live counts for the FX lab / harness. */
  debugState(): { trailSamples: number; glowLife: number; goalSecond: number } {
    let glow = 0;
    for (let i = 0; i < this.cap; i++) if (this.life[i] > 0) glow++;
    return { trailSamples: this.trail.sampleCount, glowLife: glow, goalSecond: this.goalSecondT };
  }
}
