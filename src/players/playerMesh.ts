/**
 * INK STRIKER — player mesh + procedural pose.
 *
 * Refined smooth capsule-and-sphere figure (no boxes): lathe torso with waist
 * taper, trapezius slope, subtle pectorals, tapered capsule limbs with sphere
 * joints, palm+fingers+thumb hands, rounded shoes with pale soles, swept hair
 * cap + face (eyes/brows/nose/mouth/ears). Built at demo scale (~1.98 m local)
 * and uniformly scaled 0.88 on the root group so the crown matches the old
 * ~1.72 m proportion.
 *
 * Every limb geometry is translated so its origin sits at the JOINT;
 * rotations pivot at shoulder/elbow/hip/knee.
 *
 * Sign conventions (model faces +Z, up +Y, character-left = +X):
 *   thigh/arm rotation.x NEGATIVE swings the hanging limb FORWARD (+Z);
 *   knee bend is POSITIVE x (shin trails back), elbow bend NEGATIVE x;
 *   torso/head rotation.x POSITIVE leans/looks DOWN-forward;
 *   shoulder/hip rotation.z: left limb outward-up is +z, right limb is -z.
 *
 * Colour opts are sRGB hex numbers. setKitColor re-applies applyCel to the
 * stored zone meshes (cel ramp derives from base colour, so a tint would no-op).
 */

import { BufferGeometry, CapsuleGeometry, CylinderGeometry, Float32BufferAttribute, Group, LatheGeometry, Mesh, SphereGeometry, TorusGeometry, Vector2 } from 'three';
import { HEX } from '../render/palette';
import { applyCel } from '../render/celMaterial';

export interface PlayerMeshOpts { kit: number; shorts: number; socks: number; skin: number; hair: number; gk?: boolean; style?: number }

export interface PoseParams {
  speed01: number; runPhase: number; sprint: boolean; charging: boolean;
  kickT: number; sliding: boolean; stunned: boolean; celebrate: boolean;
  hasBall: boolean; idleT: number; jumpT?: number; sprintBlend?: number; diveT?: number; diveDir?: number; ready?: boolean; heldBall?: boolean; dt?: number;
}

export interface PlayerRig {
  group: Group;
  setPose(p: PoseParams): void;
  setKitColor(kit: number, shorts: number, socks: number): void;
}

// ---------------------------------------------------------------------------
// tiny number helpers (module scope: setPose must never allocate)
// ---------------------------------------------------------------------------
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** dt-correct exponential approach; poseDt is set per setPose call (default 1/60). At dt=1/60 the blend equals the legacy per-call k. */
let poseDt = 1 / 60;
const approach = (cur: number, target: number, k: number): number => cur + (target - cur) * (1 - Math.exp(-(-Math.log(1 - k) * 60) * poseDt));

const INK_HEX = HEX.ink;
const PAPER_HEX = HEX.white;
const SOLE_HEX = 0xd8d5e0;

const HIP_Y = 0.95; // body group height at rest (local, pre root scale); feet on y=0

/** Limb capsule hanging from its joint: origin at top, extends -Y by len. */
function loftLimb(len: number, profile: Array<[number, number]>, flatZ = 0.84, segs = 14): BufferGeometry {
  // BMX-style lofted limb: elliptical rings along -Y from the joint, radii from
  // a [t, rx] profile (t: 0 at joint -> 1 at free end), rounded shrink caps at
  // both ends. ry = rx * flatZ keeps the section oval, flat front-back.
  const rings: Array<[number, number]> = [[0.012, profile[0][1] * 0.55]];
  for (const [t, r] of profile) rings.push([-t * len, r]);
  rings.push([-len - 0.012, profile[profile.length - 1][1] * 0.55]);
  const pos: number[] = []; const uv: number[] = []; const idx: number[] = [];
  rings.forEach(([y, r], ri) => {
    for (let si = 0; si < segs; si++) {
      const a = (si / segs) * Math.PI * 2;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r * flatZ);
      uv.push(si / segs, ri / Math.max(1, rings.length - 1));
    }
  });
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let si = 0; si < segs; si++) {
      const s2 = (si + 1) % segs;
      const a = ri * segs + si, b = ri * segs + s2, c = (ri + 1) * segs + s2, d = (ri + 1) * segs + si;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createPlayerMesh(opts: PlayerMeshOpts): PlayerRig {
  const gk = opts.gk === true;
  const rawStyle = opts.style ?? 0;
  const style = Number.isFinite(rawStyle) ? Math.max(0, Math.min(5, Math.floor(rawStyle))) : 0;

  // Zone mesh stores for setKitColor (GK forearms + headband count as kit).
  // applyCel stamps userData.outlinePx; we stamp playerSpec alongside so a
  // recolour can rebuild each part's material with identical parameters.
  const kitMeshes: Mesh[] = [];
  const shortsMeshes: Mesh[] = [];
  const socksMeshes: Mesh[] = [];

  function part(geo: BufferGeometry, hex: number, zone: Mesh[] | null, spec: number, outlinePx: number, name: string): Mesh {
    const m = new Mesh(geo);
    m.name = name;
    m.castShadow = true;
    m.userData.playerSpec = spec;
    applyCel(m, { color: hex, outlinePx, rimStrength: 0.4, specStrength: spec });
    if (zone !== null) zone.push(m);
    return m;
  }

  // ---- skeleton groups -----------------------------------------------------
  const group = new Group();            // origin at ground, main places/rotates this
  const body = new Group();             // hip-height pivot; slide/stun pitch lives here
  body.position.y = HIP_Y;
  group.add(body);
  group.scale.setScalar(0.88); // demo-scale figure -> game crown height

  // ---- pelvis / torso ------------------------------------------------------
  const pelvis = part(new SphereGeometry(0.17, 20, 14), opts.shorts, shortsMeshes, 0.18, 2.7, 'pelvis');
  pelvis.scale.set(1.28, 0.74, 0.86);
  pelvis.position.set(0, -0.04, 0);
  body.add(pelvis);

  const waist = part(new CylinderGeometry(0.165, 0.185, 0.1, 18), opts.shorts, shortsMeshes, 0.18, 2.7, 'waistband');
  waist.scale.set(1.12, 1, 0.78);
  waist.position.set(0, 0.05, 0);
  body.add(waist);

  const torsoGroup = new Group();
  torsoGroup.position.set(0, 0.02, 0);
  body.add(torsoGroup);

  // Lathe torso: clear waist -> chest taper -> shoulder slope -> neck.
  const profile: Vector2[] = [
    new Vector2(0.03, -0.04), new Vector2(0.145, -0.02), new Vector2(0.16, 0.06),
    new Vector2(0.142, 0.18), new Vector2(0.15, 0.28), new Vector2(0.182, 0.4),
    new Vector2(0.205, 0.5), new Vector2(0.178, 0.6), new Vector2(0.12, 0.67),
    new Vector2(0.075, 0.71), new Vector2(0.06, 0.75),
  ];
  const chest = part(new LatheGeometry(profile, 24), opts.kit, kitMeshes, 0.22, 2.7, 'chest');
  chest.scale.set(0.92, 1, 0.58);
  torsoGroup.add(chest);

  // Trapezius slope: neck-to-shoulder mass so shoulders blend into the torso.
  const trap = part(new SphereGeometry(0.115, 18, 12), opts.kit, kitMeshes, 0.2, 2.7, 'trapezius');
  trap.scale.set(1.75, 0.55, 0.95);
  trap.position.set(0, 0.665, -0.012);
  torsoGroup.add(trap);

  // Subtle pectoral masses on the upper chest.
  const pecGeo = new SphereGeometry(0.09, 16, 12);
  for (const sx of [-1, 1] as const) {
    const pec = part(pecGeo, opts.kit, kitMeshes, 0.08, 2.7, sx > 0 ? 'pecL' : 'pecR');
    pec.scale.set(1.3, 0.88, 0.36);
    pec.position.set(0.092 * sx, 0.49, 0.075);
    pec.rotation.z = -0.28 * sx;
    pec.rotation.y = 0.35 * sx;
    torsoGroup.add(pec);
  }

  const collar = part(new TorusGeometry(0.072, 0.02, 10, 20), opts.shorts, shortsMeshes, 0.18, 2.7, 'collar');
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1, 0.82, 1);
  collar.position.y = 0.715;
  torsoGroup.add(collar);

  const neck = part(new CylinderGeometry(0.052, 0.062, 0.13, 12), opts.skin, null, 0.12, 2.7, 'neck');
  neck.position.set(0, 0.72, 0);
  torsoGroup.add(neck);

  // ---- head ----------------------------------------------------------------
  const headGroup = new Group();
  headGroup.position.set(0, 0.73, 0);
  torsoGroup.add(headGroup);

  const head = part(new SphereGeometry(0.105, 24, 18), opts.skin, null, style === 5 ? 0.32 : 0.14, 2.7, 'head');
  head.scale.set(0.92, 1.14, 0.98);
  head.position.y = 0.155;
  headGroup.add(head);

  const jaw = part(new SphereGeometry(0.068, 16, 12), opts.skin, null, 0.14, 2.7, 'jaw');
  jaw.scale.set(0.92, 0.82, 0.88);
  jaw.position.set(0, 0.05, 0.032);
  headGroup.add(jaw);

  for (const sx of [-1, 1] as const) {
    const ear = part(new SphereGeometry(0.03, 12, 10), opts.skin, null, 0.14, 2.2, sx > 0 ? 'earL' : 'earR');
    ear.position.set(0.09 * sx, 0.155, 0);
    headGroup.add(ear);
  }

  // Per-player hair by style (0 swept cap, 1 mohawk crest, 2 flat cap, 3 bun,
  // 4 long back, 5 bald). All are smooth sphere volumes on the swept cap base.
  const hairCapGeo = new SphereGeometry(0.112, 24, 16, 0, Math.PI * 2, 0, 1.72);
  function hairPart(name: string): Mesh {
    return part(name === 'hairCap' ? hairCapGeo : new SphereGeometry(0.1, 16, 12), opts.hair, null, 0.2, 2.7, name);
  }
  if (style === 1) {
    const crest = part(new SphereGeometry(0.1, 16, 12), opts.hair, null, 0.2, 2.7, 'hairMohawk');
    crest.scale.set(0.3, 1.05, 1.7);
    crest.position.set(0, 0.26, -0.01);
    headGroup.add(crest);
    const backHair = hairPart('hairBack');
    backHair.scale.set(1.0, 1.05, 0.85);
    backHair.position.set(0, 0.12, -0.045);
    headGroup.add(backHair);
  } else if (style !== 5) {
    const hair = hairPart('hairCap');
    hair.scale.set(0.94, style === 2 ? 0.72 : 1.14, 1.02);
    hair.position.set(0, 0.165, -0.016);
    headGroup.add(hair);
    const backHair = hairPart('hairBack');
    backHair.scale.set(1.0, style === 4 ? 1.55 : 1.05, 0.85);
    backHair.position.set(0, style === 4 ? 0.06 : 0.12, -0.045);
    headGroup.add(backHair);
    if (style === 2) {
      const brim = part(new SphereGeometry(0.09, 14, 10), opts.hair, null, 0.2, 2.7, 'hairCapBrim');
      brim.scale.set(1.15, 0.3, 0.85);
      brim.position.set(0, 0.215, 0.125);
      headGroup.add(brim);
    } else if (style === 3) {
      const bun = part(new SphereGeometry(0.055, 14, 10), opts.hair, null, 0.2, 2.7, 'hairBun');
      bun.position.set(0, 0.27, -0.115);
      headGroup.add(bun);
    } else {
      const fringe = part(new SphereGeometry(0.09, 16, 10), opts.hair, null, 0.17, 2.7, 'hairFringe');
      fringe.scale.set(1.0, 0.45, 0.7);
      fringe.position.set(0.01, 0.262, 0.038);
      fringe.rotation.z = -0.15;
      headGroup.add(fringe);
    }
  }
  // Style 5: bald (no hair geometry; shinier head spec set at creation).

  // Headband ring (kit colour; wider sweatband for the bald style).
  const bandTube = style === 5 ? 0.032 : 0.02;
  const headband = part(new TorusGeometry(0.09, bandTube, 10, 22), opts.kit, kitMeshes, 0.22, 2.2, style === 5 ? 'sweatband' : 'headband');
  headband.rotation.x = Math.PI / 2;
  headband.scale.set(0.98, 1.08, 1);
  headband.position.set(0, 0.212, 0.004);
  headGroup.add(headband);

  // Face: flush eyes + brows, nose, mouth.
  for (const sx of [-1, 1] as const) {
    const eye = part(new SphereGeometry(0.0155, 12, 10), INK_HEX, null, 0.35, 1.2, sx > 0 ? 'eyeL' : 'eyeR');
    eye.scale.set(1, 1.15, 0.55);
    eye.position.set(0.034 * sx, 0.157, 0.092);
    headGroup.add(eye);
    const brow = part(new SphereGeometry(0.016, 10, 8), opts.hair, null, 0.1, 1.2, sx > 0 ? 'browL' : 'browR');
    brow.scale.set(1.7, 0.5, 0.45);
    brow.position.set(0.034 * sx, 0.18, 0.09);
    brow.rotation.z = -0.18 * sx;
    headGroup.add(brow);
  }
  const nose = part(new SphereGeometry(0.016, 12, 10), opts.skin, null, 0.14, 2.2, 'nose');
  nose.scale.set(0.8, 1.15, 0.75);
  nose.position.set(0, 0.122, 0.096);
  headGroup.add(nose);
  const mouth = part(new SphereGeometry(0.02, 12, 8), 0x9a5638, null, 0.1, 1.2, 'mouth');
  mouth.scale.set(1.5, 0.42, 0.5);
  mouth.position.set(0, 0.078, 0.082);
  headGroup.add(mouth);

  // ---- arms ----------------------------------------------------------------
  // Character-left sits at +X (facing +Z): shoulderL x=+0.205, shoulderR x=-0.205.
  function buildArm(side: 1 | -1, label: string): { shoulder: Group; elbow: Group } {
    const shoulder = new Group();
    shoulder.position.set(0.205 * side, 0.595, 0);
    torsoGroup.add(shoulder);

    const shoulderBall = part(new SphereGeometry(0.062, 16, 12), opts.kit, kitMeshes, 0.2, 2.7, label + 'ShoulderBall');
    shoulder.add(shoulderBall);
    const upperSkin = part(loftLimb(0.28, [[0, 0.055], [0.5, 0.05], [1, 0.044]]), opts.skin, null, 0.14, 2.7, label + 'UpperArmSkin');
    shoulder.add(upperSkin);
    const sleeve = part(loftLimb(0.185, [[0, 0.071], [0.6, 0.066], [1, 0.06]]), opts.kit, kitMeshes, 0.2, 2.7, label + 'Sleeve');
    shoulder.add(sleeve);
    const cuff = part(new TorusGeometry(0.06, 0.014, 8, 16), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'Cuff');
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.185;
    shoulder.add(cuff);

    const elbow = new Group();
    elbow.position.set(0, -0.28, 0);
    shoulder.add(elbow);

    const elbowBall = part(new SphereGeometry(0.05, 14, 10), opts.skin, null, 0.14, 2.7, label + 'ElbowBall');
    elbow.add(elbowBall);
    // GK long sleeves: forearm wears the kit; everyone else shows skin.
    const fore = part(
      loftLimb(0.25, [[0, 0.044], [0.5, 0.038], [1, 0.032]]),
      gk ? opts.kit : opts.skin,
      gk ? kitMeshes : null,
      gk ? 0.22 : 0.14, 2.7, label + 'Forearm',
    );
    elbow.add(fore);

    // Hand: flattened palm + finger block + opposed thumb (GK gloves are a
    // larger white version of the same shapes).
    const handG = new Group();
    handG.position.set(0, -0.26, 0.01);
    if (gk) handG.scale.setScalar(1.35);
    elbow.add(handG);
    const handHex = gk ? PAPER_HEX : opts.skin;
    const handSpec = gk ? 0.3 : 0.14;
    const palm = part(new SphereGeometry(0.052, 14, 10), handHex, null, handSpec, 2.7, label + (gk ? 'Glove' : 'Hand'));
    palm.scale.set(0.85, 1.1, 0.5);
    palm.position.y = -0.02;
    handG.add(palm);
    const fingers = part(loftLimb(0.1, [[0, 0.042], [1, 0.034]], 0.62), handHex, null, handSpec, 2.7, label + 'Fingers');

    fingers.position.set(0, -0.045, 0.002);
    handG.add(fingers);
    const thumb = part(loftLimb(0.055, [[0, 0.016], [1, 0.013]], 0.9), handHex, null, handSpec, 2.7, label + 'Thumb');
    thumb.position.set(-0.042 * side, -0.015, 0.028);
    thumb.rotation.z = 0.75 * side;
    thumb.rotation.x = -0.45;
    handG.add(thumb);
    return { shoulder, elbow };
  }
  const armL = buildArm(1, 'L');
  const armR = buildArm(-1, 'R');

  // ---- legs ----------------------------------------------------------------
  // hip y=-0.04 in body space: 0.95-0.04-0.42(thigh)-0.40(shin)=ankle 0.09;
  // shoe/sole sit so the sole is flush with y=0 at rest (local, pre-scale).
  function buildLeg(side: 1 | -1, label: string): { hip: Group; knee: Group; ankle: Group } {
    const hip = new Group();
    hip.position.set(0.11 * side, -0.04, 0);
    body.add(hip);

    const hipBall = part(new SphereGeometry(0.088, 16, 12), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'HipBall');
    hip.add(hipBall);
    const thigh = part(loftLimb(0.42, [[0, 0.089], [0.35, 0.082], [0.7, 0.072], [1, 0.064]]), opts.skin, null, 0.14, 2.7, label + 'Thigh');
    hip.add(thigh);
    const shortLeg = part(loftLimb(0.26, [[0, 0.109], [0.5, 0.103], [1, 0.096]]), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'ShortsLeg');
    shortLeg.position.y = 0.01;
    hip.add(shortLeg);
    const hem = part(new TorusGeometry(0.108, 0.016, 8, 18), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'ShortsHem');
    hem.rotation.x = Math.PI / 2;
    hem.position.y = -0.245;
    hip.add(hem);

    const knee = new Group();
    knee.position.set(0, -0.42, 0);
    hip.add(knee);

    const kneeBall = part(new SphereGeometry(0.062, 16, 12), opts.skin, null, 0.14, 2.7, label + 'KneeBall');
    knee.add(kneeBall);
    const shin = part(loftLimb(0.4, [[0, 0.06], [0.4, 0.053], [0.75, 0.046], [1, 0.04]], 0.8), opts.socks, socksMeshes, 0.16, 2.7, label + 'Shin');
    knee.add(shin);

    const ankle = new Group();
    ankle.position.set(0, -0.4, 0);
    knee.add(ankle);

    const ankleBall = part(new SphereGeometry(0.048, 14, 10), opts.socks, socksMeshes, 0.16, 2.7, label + 'AnkleBall');
    ankle.add(ankleBall);
    const shoeGeo = new CapsuleGeometry(0.056, 0.13, 6, 12);
    shoeGeo.rotateX(Math.PI / 2);
    const shoe = part(shoeGeo, INK_HEX, null, 0.3, 2.7, label + 'Foot');
    shoe.scale.set(1.08, 0.72, 1);
    shoe.position.set(0, -0.038, 0.05);
    ankle.add(shoe);
    const soleGeo = new CapsuleGeometry(0.05, 0.14, 6, 12);
    soleGeo.rotateX(Math.PI / 2);
    const sole = part(soleGeo, SOLE_HEX, null, 0.2, 2.7, label + 'Sole');
    sole.scale.set(1.1, 0.28, 1);
    sole.position.set(0, -0.072, 0.05);
    ankle.add(sole);
    return { hip, knee, ankle };
  }
  const legL = buildLeg(1, 'L');
  const legR = buildLeg(-1, 'R'); // right leg = kicking leg (visual only)

  // ---- smoothed pose weights (closure state, damped per call) --------------
  let chargeW = 0, slideW = 0, stunW = 0, celebW = 0, ballW = 0, jumpW = 0, diveW = 0, readyW = 0;
  let smThighL = 0, smThighR = 0, smKneeL = 0, smKneeR = 0;

  function setPose(p: PoseParams): void {
    const rawDt = p.dt ?? 1 / 60;
    poseDt = Number.isFinite(rawDt) ? (rawDt < 0.0001 ? 0.0001 : rawDt > 0.05 ? 0.05 : rawDt) : 1 / 60;
    const s = clamp01(p.speed01);
    const sb = clamp01(p.sprintBlend ?? (p.sprint ? 1 : 0));
    const sprintAmp = 1 + 0.25 * sb;
    const phase = p.runPhase;
    const sinP = Math.sin(phase);
    const idleK = 1 - s;

    // -- base: run cycle blended into idle by speed01 -------------------------
    const thighAmp = 0.62 * clamp01(s * 4.64) * sprintAmp;
    let thighLx = -sinP * thighAmp;
    let thighRx = sinP * thighAmp;
    let thighLz = -0.05 * idleK;          // idle: feet together-ish
    let thighRz = 0.05 * idleK;

    const bendL = Math.max(0, Math.sin(phase + 2.0));        // peaks mid-swing-through
    const bendR = Math.max(0, Math.sin(phase + Math.PI + 2.0));
    let kneeLx = (0.05 + (0.85 + 0.55 * sb) * Math.pow(bendL, 1.5)) * s * sprintAmp; // sprint: deeper knee drive
    let kneeRx = (0.05 + (0.85 + 0.55 * sb) * Math.pow(bendR, 1.5)) * s * sprintAmp;

    { // low-pass leg swing so cadence changes ease in instead of snapping
      const lk = 1 - Math.exp(-16 * poseDt);
      smThighL += (thighLx - smThighL) * lk; thighLx = smThighL;
      smThighR += (thighRx - smThighR) * lk; thighRx = smThighR;
      smKneeL += (kneeLx - smKneeL) * lk; kneeLx = smKneeL;
      smKneeR += (kneeRx - smKneeR) * lk; kneeRx = smKneeR;
    }
    let ankleLx = -(thighLx + kneeLx) * 0.5 + 0.3 * bendL * bendL * s + 0.45 * Math.pow(Math.max(0, -sinP), 2) * s;                  // feet roughly level in swing
    let ankleRx = -(thighRx + kneeRx) * 0.5 + 0.3 * bendR * bendR * s + 0.45 * Math.pow(Math.max(0, sinP), 2) * s;

    let shLx = sinP * (0.55 + 0.3 * sb) * s * sprintAmp;                   // arms counter-swing legs
    let shRx = -sinP * (0.55 + 0.3 * sb) * s * sprintAmp;
    const idleSway = Math.sin(p.idleT * 1.7) * 0.045 * idleK; // breath sway at standstill
    shLx += idleSway;
    shRx += idleSway * 0.7;
    let shLz = 0.07 - 0.05 * sb + idleSway * 0.5; // arms tuck in when sprinting
    let shRz = -0.07 + 0.05 * sb - idleSway * 0.5;
    let elbLx = -(0.45 + 0.4 * s + 0.35 * sb + 0.45 * s * Math.max(0, -sinP)); // elbow pumps as arm drives forward
    let elbRx = -(0.45 + 0.4 * s + 0.35 * sb + 0.45 * s * Math.max(0, sinP));

    let torsoX = 0.08 + 0.22 * s + sb * 0.17 * s + 0.04 * Math.sin(2 * phase) * s + Math.sin(p.idleT * 1.7) * 0.012 * idleK;
    let torsoY = sinP * 0.07 * s;
    pelvis.rotation.y = sinP * 0.14 * s;
    let torsoZ = sinP * 0.045 * s;
    let bodyY = HIP_Y + Math.abs(sinP) * 0.05 * s * (1 + sb * 0.7) - 0.02 * s - sb * 0.02;
    let bodyPitch = 0;
    let bodyRoll = 0;
    let headX = -torsoX * 0.55;                               // eyes stay up while leaning
    let headY = -torsoY * 0.5;
    let headZ = 0;
    let breath = 1 + 0.028 * Math.sin(p.idleT * 1.7) * idleK;

    // -- GK ready stance: crouched on toes, arms out, knees bent ------------------
    readyW = approach(readyW, p.ready && !p.sliding && !p.stunned ? 1 : 0, 0.18);
    if (readyW > 0.001) {
      const w = readyW;
      kneeLx = mix(kneeLx, 0.55, w); kneeRx = mix(kneeRx, 0.55, w);
      thighLx = mix(thighLx, -0.28, w); thighRx = mix(thighRx, -0.28, w);
      shLz = mix(shLz, 0.42, w); shRz = mix(shRz, -0.42, w);
      elbLx = mix(elbLx, -0.55, w); elbRx = mix(elbRx, -0.55, w);
      torsoX = mix(torsoX, torsoX + 0.14, w);
      bodyY = mix(bodyY, bodyY - 0.09, w);
      headX = mix(headX, headX - 0.10, w);
    }

    // -- GK holding ball in hands: arms forward cradling at chest -----------------
    if (p.heldBall) {
      shLx = mix(shLx, -0.95, 0.85); shRx = mix(shRx, -0.95, 0.85);
      shLz = mix(shLz, 0.28, 0.85); shRz = mix(shRz, -0.28, 0.85);
      elbLx = mix(elbLx, -0.55, 0.85); elbRx = mix(elbRx, -0.55, 0.85);
      headX = mix(headX, headX + 0.22, 0.85);
    }

    // -- hasBall: arms out for balance, head down to the ball -----------------
    ballW = approach(ballW, p.hasBall ? 1 : 0, 0.30);
    if (ballW > 0.001) {
      const w = ballW;
      shLz = mix(shLz, 0.55, w); shRz = mix(shRz, -0.55, w);
      shLx = mix(shLx, shLx * 0.35, w); shRx = mix(shRx, shRx * 0.35, w);
      elbLx = mix(elbLx, -0.72, w); elbRx = mix(elbRx, -0.72, w);
      torsoX = mix(torsoX, torsoX + 0.06, w);
      headX = mix(headX, headX + 0.30, w);
      bodyY = mix(bodyY, bodyY - 0.03, w);
    }

    // -- kick envelope (computed; overrides charging while active) ------------
    const kickActive = p.kickT >= 0 && p.kickT < 0.32;

    // -- charging: windup, right leg cocked back, torso coiled ----------------
    chargeW = approach(chargeW, p.charging && !kickActive ? 1 : 0, 0.35);
    if (chargeW > 0.001) {
      const w = chargeW;
      torsoY = mix(torsoY, 0.38, w);
      torsoX = mix(torsoX, torsoX + 0.14, w);
      torsoZ = mix(torsoZ, 0.06, w);
      thighRx = mix(thighRx, 0.70, w); kneeRx = mix(kneeRx, 0.95, w);
      thighLx = mix(thighLx, -0.18, w); kneeLx = mix(kneeLx, 0.28, w);
      ankleRx = mix(ankleRx, 0.45, w);
      shRx = mix(shRx, 0.65, w); shLx = mix(shLx, -0.55, w);
      shRz = mix(shRz, -0.28, w); shLz = mix(shLz, 0.28, w);
      elbRx = mix(elbRx, -0.55, w); elbLx = mix(elbLx, -0.85, w);
      headY = mix(headY, -0.30, w); headX = mix(headX, -0.08, w);
      bodyY = mix(bodyY, bodyY - 0.05, w);
    }

    // -- kick: fast forward swing from windup, shin extends, decay out --------
    if (kickActive) {
      const t = p.kickT;
      let kthigh = -1.08, kknee = 0.35, ktorsoY = -0.50, kw = 1;
      if (t < 0.14) {
        const u = clamp01(t / 0.14);
        const e = u * u * (3 - 2 * u);                        // smoothstep to follow-through
        const wind = 0.25 + 0.45 * chargeW;                   // fuller windup when charged
        kthigh = wind + (-1.08 - wind) * e;
        kknee = 0.95 + (0.02 - 0.95) * Math.min(1, u * 1.45); // shin snaps straight
        ktorsoY = 0.38 * chargeW + (-0.50 - 0.38 * chargeW) * e;
      } else {
        kw = Math.exp(-(t - 0.14) * 10);                      // settle back to run/idle
      }
      thighRx = mix(thighRx, kthigh, kw);
      kneeRx = mix(kneeRx, kknee, kw);
      thighLx = mix(thighLx, -0.25, kw); kneeLx = mix(kneeLx, 0.35, kw);
      torsoY = mix(torsoY, ktorsoY, kw);
      torsoX = mix(torsoX, torsoX + 0.10, kw);
      shLx = mix(shLx, -0.75, kw); shRx = mix(shRx, 0.75, kw);
      shLz = mix(shLz, 0.35, kw); shRz = mix(shRz, -0.35, kw);
      elbLx = mix(elbLx, -0.65, kw); elbRx = mix(elbRx, -0.50, kw);
      ankleRx = mix(ankleRx, 0.35, kw);                       // toe points through contact
      headY = mix(headY, 0.12, kw); headX = mix(headX, -0.12, kw);
      bodyY = mix(bodyY, bodyY + 0.02, kw);
    }

    // -- celebrate: arms thrown up, fast bounce-jog ---------------------------
    celebW = approach(celebW, p.celebrate && !p.sliding && !p.stunned ? 1 : 0, 0.25);
    if (celebW > 0.001) {
      const w = celebW;
      const jog = p.idleT * 8.0;
      const sj = Math.sin(jog);
      const bj = Math.max(0, Math.sin(jog + 1.1));
      const bjr = Math.max(0, Math.sin(jog + Math.PI + 1.1));
      thighLx = mix(thighLx, -sj * 0.38, w); thighRx = mix(thighRx, sj * 0.38, w);
      kneeLx = mix(kneeLx, 0.25 + 0.55 * bj, w); kneeRx = mix(kneeRx, 0.25 + 0.55 * bjr, w);
      ankleLx = mix(ankleLx, 0.15 * sj, w); ankleRx = mix(ankleRx, -0.15 * sj, w);
      shLz = mix(shLz, 2.50 + 0.15 * sj, w); shRz = mix(shRz, -2.50 + 0.15 * sj, w);
      shLx = mix(shLx, -0.15 + 0.10 * sj, w); shRx = mix(shRx, -0.15 - 0.10 * sj, w);
      elbLx = mix(elbLx, -0.25, w); elbRx = mix(elbRx, -0.25, w);
      torsoX = mix(torsoX, -0.06, w); torsoY = mix(torsoY, 0, w); torsoZ = mix(torsoZ, 0.05 * sj, w);
      headX = mix(headX, -0.28, w); headY = mix(headY, 0, w);
      bodyY = mix(bodyY, HIP_Y + Math.abs(sj) * 0.13, w);
      breath = mix(breath, 1, w);
    }


    // -- GK jump catch: airborne, arms overhead together, legs trailing -------
    jumpW = approach(jumpW, (p.jumpT!==undefined && p.jumpT < 0.55 && !p.sliding && !p.stunned) ? 1 : 0, 0.4);
    if (jumpW > 0.001) {
      const w = jumpW;
      const jt = Math.min(1, Math.max(0, (p.jumpT ?? 9) / 0.55));
      const arc = Math.sin(jt * Math.PI);
      bodyY = mix(bodyY, bodyY + arc * 0.85, w);
      bodyPitch = mix(bodyPitch, -0.18, w);
      shLx = mix(shLx, -2.85, w); shRx = mix(shRx, -2.85, w);
      shLz = mix(shLz, 0.32, w); shRz = mix(shRz, -0.32, w);
      elbLx = mix(elbLx, -0.25, w); elbRx = mix(elbRx, -0.25, w);
      thighRx = mix(thighRx, 0.45, w); kneeRx = mix(kneeRx, 0.95, w);
      thighLx = mix(thighLx, 0.28, w); kneeLx = mix(kneeLx, 0.70, w);
      torsoX = mix(torsoX, -0.12, w); torsoY = mix(torsoY, 0, w);
      headX = mix(headX, -0.38, w); headY = mix(headY, 0, w);
      breath = mix(breath, 1, w);
    }

    // -- sliding: SIDE slide tackle (reference pose: outer hip down, side twist,
    //    LEFT leg speared forward blocking the ball, RIGHT leg tucked under,
    //    right arm planted, left arm raised for balance, head up on the ball) -----
    slideW = approach(slideW, p.sliding ? 1 : 0, 0.16); // ease into the slide, not instant prone
    if (slideW > 0.001) {
      const w = slideW;
      bodyPitch = mix(bodyPitch, -0.95, w);
      bodyY = mix(bodyY, 0.3, w);
      bodyRoll = mix(bodyRoll, 0.55, w);
      pelvis.rotation.y = mix(pelvis.rotation.y, 0.55, w);
      thighLx = mix(thighLx, -0.25, w); kneeLx = mix(kneeLx, 0.03, w); thighLz = mix(thighLz, 0.05, w);
      thighRx = mix(thighRx, -0.15, w); kneeRx = mix(kneeRx, 2.45, w); thighRz = mix(thighRz, -0.4, w);
      ankleLx = mix(ankleLx, -0.55, w); ankleRx = mix(ankleRx, -0.35, w);
      shRx = mix(shRx, 1.15, w); elbRx = mix(elbRx, -1.0, w); shRz = mix(shRz, -0.15, w);
      shLx = mix(shLx, -0.55, w); elbLx = mix(elbLx, -0.25, w); shLz = mix(shLz, 1.3, w);
      torsoX = mix(torsoX, 0.18, w); torsoY = mix(torsoY, -0.55, w); torsoZ = mix(torsoZ, 0.3, w);
      headX = mix(headX, 0.6, w); headY = mix(headY, 0.55, w); // head up against the recline, eyes on the ball
      breath = mix(breath, 1, w);
    }


    // -- GK side dive: body horizontal toward the ball side, arms extended -------
    diveW = approach(diveW, (p.diveT!==undefined && p.diveT < 0.5 && !p.stunned) ? 1 : 0, 0.45);
    if (diveW > 0.001) {
      const w = diveW;
      const side = p.diveDir ?? 1;
      const dt01 = Math.min(1, Math.max(0, (p.diveT ?? 9) / 0.5));
      const arcD = Math.sin(dt01 * Math.PI);
      bodyRoll = mix(bodyRoll, side * 1.15, w);
      bodyPitch = mix(bodyPitch, -0.15, w);
      bodyY = mix(bodyY, 0.55 + arcD * 0.35, w);
      shLx = mix(shLx, -2.2, w); shRx = mix(shRx, -2.2, w);
      shLz = mix(shLz, side > 0 ? 0.9 : 1.6, w); shRz = mix(shRz, side > 0 ? -1.6 : -0.9, w);
      elbLx = mix(elbLx, -0.15, w); elbRx = mix(elbRx, -0.15, w);
      thighLx = mix(thighLx, 0.35, w); kneeLx = mix(kneeLx, 0.65, w);
      thighRx = mix(thighRx, 0.5, w); kneeRx = mix(kneeRx, 0.8, w);
      headY = mix(headY, side * 0.3, w);
      breath = mix(breath, 1, w);
    }

    // -- stunned: prone sprawl, face down (highest priority) ------------------
    stunW = approach(stunW, p.stunned ? 1 : 0, 0.30);
    if (stunW > 0.001) {
      const w = stunW;
      bodyPitch = mix(bodyPitch, 1.45, w);
      bodyY = mix(bodyY, 0.18, w);
      bodyRoll = mix(bodyRoll, 0.18, w);
      thighLx = mix(thighLx, -0.15, w); thighLz = mix(thighLz, 0.42, w); kneeLx = mix(kneeLx, 0.85, w);
      thighRx = mix(thighRx, 0.38, w); thighRz = mix(thighRz, -0.38, w); kneeRx = mix(kneeRx, 0.55, w);
      ankleLx = mix(ankleLx, 0.40, w); ankleRx = mix(ankleRx, -0.20, w);
      shLx = mix(shLx, -1.15, w); shLz = mix(shLz, 0.95, w); elbLx = mix(elbLx, -0.50, w);
      shRx = mix(shRx, 0.75, w); shRz = mix(shRz, -1.15, w); elbRx = mix(elbRx, -1.10, w);
      torsoX = mix(torsoX, 0.12, w); torsoY = mix(torsoY, 0.25, w); torsoZ = mix(torsoZ, -0.10, w);
      headX = mix(headX, 0.35, w); headY = mix(headY, 0.75, w); headZ = mix(headZ, 0.30, w);
      breath = mix(breath, 1, w);
    }

    // -- write straight into the rig (numbers only, no allocation) ------------
    body.position.set(0, bodyY, 0);
    body.rotation.set(bodyPitch, 0, bodyRoll);
    torsoGroup.rotation.set(torsoX, torsoY, torsoZ);
    chest.scale.set(0.92 * breath, 1, 0.58 * breath);
    headGroup.rotation.set(headX, headY, headZ);

    armL.shoulder.rotation.set(shLx, 0, shLz);
    armR.shoulder.rotation.set(shRx, 0, shRz);
    armL.elbow.rotation.x = elbLx;
    armR.elbow.rotation.x = elbRx;

    legL.hip.rotation.set(thighLx, 0, thighLz);
    legR.hip.rotation.set(thighRx, 0, thighRz);
    legL.knee.rotation.x = kneeLx;
    legR.knee.rotation.x = kneeRx;
    legL.ankle.rotation.x = ankleLx;
    legR.ankle.rotation.x = ankleRx;
  }

  function setKitColor(kit: number, shorts: number, socks: number): void {
    const reapply = (list: Mesh[], hex: number): void => {
      for (const m of list) {
        const px = m.userData.outlinePx;
        const spec = m.userData.playerSpec;
        applyCel(m, {
          color: hex,
          outlinePx: typeof px === 'number' ? px : 2.7,
          rimStrength: 0.4,
          specStrength: typeof spec === 'number' ? spec : 0.2,
        });
      }
    };
    reapply(kitMeshes, kit);
    reapply(shortsMeshes, shorts);
    reapply(socksMeshes, socks);
  }

  // Rest pose so the figure is sane before the first setPose call.
  setPose({ speed01: 0, runPhase: 0, sprint: false, charging: false, kickT: 1, sliding: false, stunned: false, celebrate: false, hasBall: false, idleT: 0 });

  return { group, setPose, setKitColor };
}