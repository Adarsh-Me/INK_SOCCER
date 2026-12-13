import { readFileSync, writeFileSync } from 'node:fs';
const p = process.argv[2];
let s = readFileSync(p, 'utf8');
function sliceReplace(startMarker, endMarker, replacement, label) {
  const a = s.indexOf(startMarker); const b = s.indexOf(endMarker);
  if (a < 0 || b < 0 || b <= a) throw new Error('markers not found: ' + label + ' a=' + a + ' b=' + b);
  s = s.slice(0, a) + replacement + s.slice(b);
}
const header = `/**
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

import { CapsuleGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, SphereGeometry, TorusGeometry, Vector2 } from 'three';
import { HEX } from '../render/palette';
import { applyCel } from '../render/celMaterial';

`;
sliceReplace('/**', 'export interface PlayerMeshOpts', header, 'header');
const helpers = `// ---------------------------------------------------------------------------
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
function limbGeo(r: number, len: number): CapsuleGeometry {
  const g = new CapsuleGeometry(r, Math.max(0.02, len - 2 * r), 6, 14);
  g.translate(0, -len / 2, 0);
  return g;
}

`;
sliceReplace('// ---------------------------------------------------------------------------\n// tiny number helpers', 'export function createPlayerMesh', helpers, 'helpers');
s = s.replace('  group.add(body);', '  group.add(body);\n  group.scale.setScalar(0.88); // demo-scale figure -> game crown height');
const figure = `  // ---- pelvis / torso ------------------------------------------------------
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
  chest.scale.set(1.06, 1, 0.88);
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
    pec.position.set(0.092 * sx, 0.49, 0.088);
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

  const head = part(new SphereGeometry(0.132, 24, 18), opts.skin, null, style === 5 ? 0.32 : 0.14, 2.7, 'head');
  head.scale.set(0.9, 1.12, 0.97);
  head.position.y = 0.155;
  headGroup.add(head);

  const jaw = part(new SphereGeometry(0.078, 16, 12), opts.skin, null, 0.14, 2.7, 'jaw');
  jaw.scale.set(0.92, 0.82, 0.88);
  jaw.position.set(0, 0.05, 0.032);
  headGroup.add(jaw);

  for (const sx of [-1, 1] as const) {
    const ear = part(new SphereGeometry(0.03, 12, 10), opts.skin, null, 0.14, 2.2, sx > 0 ? 'earL' : 'earR');
    ear.position.set(0.112 * sx, 0.155, 0);
    headGroup.add(ear);
  }

  // Per-player hair by style (0 swept cap, 1 mohawk crest, 2 flat cap, 3 bun,
  // 4 long back, 5 bald). All are smooth sphere volumes on the swept cap base.
  const hairCapGeo = new SphereGeometry(0.14, 24, 16, 0, Math.PI * 2, 0, 1.72);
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
    hair.position.set(0, 0.172, -0.018);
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
  const headband = part(new TorusGeometry(0.112, bandTube, 10, 22), opts.kit, kitMeshes, 0.22, 2.2, style === 5 ? 'sweatband' : 'headband');
  headband.rotation.x = Math.PI / 2;
  headband.scale.set(0.98, 1.08, 1);
  headband.position.set(0, 0.212, 0.004);
  headGroup.add(headband);

  // Face: flush eyes + brows, nose, mouth.
  for (const sx of [-1, 1] as const) {
    const eye = part(new SphereGeometry(0.0155, 12, 10), INK_HEX, null, 0.35, 1.2, sx > 0 ? 'eyeL' : 'eyeR');
    eye.scale.set(1, 1.15, 0.55);
    eye.position.set(0.043 * sx, 0.157, 0.114);
    headGroup.add(eye);
    const brow = part(new SphereGeometry(0.016, 10, 8), opts.hair, null, 0.1, 1.2, sx > 0 ? 'browL' : 'browR');
    brow.scale.set(1.7, 0.5, 0.45);
    brow.position.set(0.043 * sx, 0.196, 0.113);
    brow.rotation.z = -0.18 * sx;
    headGroup.add(brow);
  }
  const nose = part(new SphereGeometry(0.016, 12, 10), opts.skin, null, 0.14, 2.2, 'nose');
  nose.scale.set(0.8, 1.15, 0.75);
  nose.position.set(0, 0.122, 0.118);
  headGroup.add(nose);
  const mouth = part(new SphereGeometry(0.02, 12, 8), 0x9a5638, null, 0.1, 1.2, 'mouth');
  mouth.scale.set(1.5, 0.42, 0.5);
  mouth.position.set(0, 0.072, 0.104);
  headGroup.add(mouth);

  // ---- arms ----------------------------------------------------------------
  // Character-left sits at +X (facing +Z): shoulderL x=+0.205, shoulderR x=-0.205.
  function buildArm(side: 1 | -1, label: string): { shoulder: Group; elbow: Group } {
    const shoulder = new Group();
    shoulder.position.set(0.205 * side, 0.595, 0);
    torsoGroup.add(shoulder);

    const shoulderBall = part(new SphereGeometry(0.062, 16, 12), opts.kit, kitMeshes, 0.2, 2.7, label + 'ShoulderBall');
    shoulder.add(shoulderBall);
    const upperSkin = part(limbGeo(0.052, 0.28), opts.skin, null, 0.14, 2.7, label + 'UpperArmSkin');
    shoulder.add(upperSkin);
    const sleeve = part(limbGeo(0.067, 0.185), opts.kit, kitMeshes, 0.2, 2.7, label + 'Sleeve');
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
      limbGeo(0.052, 0.25),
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
    const fingers = part(limbGeo(0.042, 0.1), handHex, null, handSpec, 2.7, label + 'Fingers');
    fingers.scale.set(1, 1, 0.62);
    fingers.position.set(0, -0.045, 0.002);
    handG.add(fingers);
    const thumb = part(limbGeo(0.016, 0.055), handHex, null, handSpec, 2.7, label + 'Thumb');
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
    const thigh = part(limbGeo(0.088, 0.42), opts.skin, null, 0.14, 2.7, label + 'Thigh');
    hip.add(thigh);
    const shortLeg = part(new CylinderGeometry(0.096, 0.112, 0.26, 16), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'ShortsLeg');
    shortLeg.position.y = -0.12;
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
    const shin = part(limbGeo(0.064, 0.4), opts.socks, socksMeshes, 0.16, 2.7, label + 'Shin');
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

`;
sliceReplace('  // ---- pelvis / torso', '  // ---- smoothed pose weights', figure, 'figure');
const slideBlock = `    // -- sliding: SIDE slide tackle (reference pose: outer hip down, side twist,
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


`;
sliceReplace('    // -- sliding:', '    // -- GK side dive:', slideBlock, 'slide');
const oldScale = '    chest.scale.set(breath, 1, breath);';
if (!s.includes(oldScale)) throw new Error('chest scale line not found');
s = s.replace(oldScale, '    chest.scale.set(1.06 * breath, 1, 0.88 * breath);');
writeFileSync(p, s);
console.log('playerMesh patched, bytes=' + s.length);
