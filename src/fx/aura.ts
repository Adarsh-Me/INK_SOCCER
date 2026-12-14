/**
 * INK STRIKER — space-dodge aura.
 *
 * The invincibility window is 1.2 s and costs one stamina bar, so the player has
 * to be able to SEE it without looking at the HUD. Three cues, all gold:
 *
 *   1. a ground ring under the carrier that pulses faster as the timer runs out
 *      (the eye reads "hurry" before it reads a number),
 *   2. a thin halo at chest height that spins with the body,
 *   3. a one-shot shockwave ring that punches out at the moment the dodge fires.
 *
 * Everything is additive and depth-write-free, so it reads as light on top of the
 * cel shading instead of a solid object. All per-player meshes are pooled and
 * hidden while the shield is down — eight players cost nothing most of the time.
 */
import * as THREE from 'three';

const GOLD = 0xffd23c;
const GOLD_HOT = 0xfff4c2;

export const SHIELD_MAX = 1.2;      // matches CONFIG.player.dribbleShieldTime
const SHOCK_TIME = 0.26;            // seconds of the activation shockwave

interface Slot {
  ring: THREE.Mesh;
  wave: THREE.Mesh;
  halo: THREE.Mesh;
  shock: THREE.Mesh;
  wasActive: boolean;
  shockT: number;
  phase: number;
}

export class ShieldAura {
  readonly group = new THREE.Group();
  private slots: Slot[] = [];

  constructor(count: number) {
    const flat = -Math.PI / 2;
    const ringGeo = new THREE.RingGeometry(0.56, 0.74, 44);
    const waveGeo = new THREE.RingGeometry(0.74, 0.80, 44);
    const haloGeo = new THREE.TorusGeometry(0.33, 0.018, 8, 28);
    const shockGeo = new THREE.RingGeometry(0.20, 0.30, 40);

    const mat = (color: number, opacity: number) => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, toneMapped: false,
    });

    for (let i = 0; i < count; i++) {
      const ring = new THREE.Mesh(ringGeo, mat(GOLD, 0));
      ring.rotation.x = flat; ring.position.y = 0.045; ring.renderOrder = 6;
      const wave = new THREE.Mesh(waveGeo, mat(GOLD, 0));
      wave.rotation.x = flat; wave.position.y = 0.05; wave.renderOrder = 6;
      const halo = new THREE.Mesh(haloGeo, mat(GOLD, 0));
      halo.rotation.x = Math.PI / 2; halo.position.y = 1.12; halo.renderOrder = 6;
      const shock = new THREE.Mesh(shockGeo, mat(GOLD_HOT, 0));
      shock.rotation.x = flat; shock.position.y = 0.05; shock.renderOrder = 7;
      for (const m of [ring, wave, halo, shock]) { m.visible = false; this.group.add(m); }
      this.slots.push({ ring, wave, halo, shock, wasActive: false, shockT: SHOCK_TIME, phase: i * 0.7 });
    }
  }

  /**
   * @param shieldT seconds of invincibility left (0 = shield down)
   * @param heading  player heading, so the halo turns with the body
   */
  update(i: number, x: number, z: number, heading: number, shieldT: number, dt: number): void {
    const s = this.slots[i];
    if (!s) return;
    const active = shieldT > 0;
    const p = active ? Math.min(1, shieldT / SHIELD_MAX) : 0;   // 1 -> just fired, 0 -> expiring
    s.phase += dt;

    // rising edge: fire the shockwave once
    if (active && !s.wasActive) s.shockT = 0;
    s.wasActive = active;
    if (s.shockT < SHOCK_TIME) s.shockT += dt;

    if (!active && s.shockT >= SHOCK_TIME) {
      s.ring.visible = s.wave.visible = s.halo.visible = s.shock.visible = false;
      return;
    }

    // A slow pulse only. It used to run 5 -> 13 Hz, which read as the CHARACTER
    // flickering: the halo sits on his waist, and at 13 Hz the additive gold
    // strobes across the cel shading.
    const hz = 2.2 + 1.4 * (1 - p);
    const pulse = 0.5 + 0.5 * Math.sin(s.phase * Math.PI * 2 * hz);

    s.ring.visible = active;
    if (active) {
      s.ring.position.set(x, 0.045, z);
      s.ring.scale.setScalar(1 + 0.06 * pulse);
      (s.ring.material as THREE.MeshBasicMaterial).opacity = (0.22 + 0.26 * pulse) * p;
    }

    // expanding hoop that keeps sweeping outward while the shield is up
    s.wave.visible = active;
    if (active) {
      const sweep = (s.phase * 1.6) % 1;
      s.wave.position.set(x, 0.05, z);
      s.wave.scale.setScalar(1 + 0.85 * sweep);
      (s.wave.material as THREE.MeshBasicMaterial).opacity = 0.34 * p * (1 - sweep);
    }

    s.halo.visible = active;
    if (active) {
      // The halo is steady and dim: it marks the body without strobing it.
      s.halo.position.set(x + Math.sin(heading) * 0.02, 1.02, z + Math.cos(heading) * 0.02);
      s.halo.rotation.z = heading;
      s.halo.scale.setScalar(1 + 0.02 * pulse);
      (s.halo.material as THREE.MeshBasicMaterial).opacity = (0.12 + 0.06 * pulse) * p;
    }

    s.shock.visible = s.shockT < SHOCK_TIME;
    if (s.shock.visible) {
      const k = s.shockT / SHOCK_TIME;
      s.shock.position.set(x, 0.05, z);
      s.shock.scale.setScalar(1 + 3.2 * k);
      (s.shock.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k);
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    });
  }
}
