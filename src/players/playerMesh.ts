/**
 * INK STRIKER — player mesh + procedural pose.
 *
 * Chunky blocky cel figure (~1.72 m to the crown, hair spike above), Roblox-like
 * proportions built only from boxes. Every limb geometry is translated so its
 * origin sits at the JOINT (geometry.translate(0,-len/2,0)); rotations then
 * pivot at shoulder/elbow/hip/knee exactly like the Wave/BMX procedural rigs,
 * minus their skinning — boxes on Groups are enough at gameplay distance.
 *
 * Sign conventions (model faces +Z, up +Y, character-left = +X):
 *   thigh/arm rotation.x NEGATIVE swings the hanging limb FORWARD (+Z);
 *   knee/elbow bend is POSITIVE x for the knee (shin trails back) and
 *   NEGATIVE x for the elbow (forearm folds forward);
 *   torso/head rotation.x POSITIVE leans/looks DOWN-forward;
 *   shoulder/hip rotation.z: left limb outward-up is +z, right limb is -z.
 * Verified against Rx/Rz rotation of the (0,-1,0)/(0,1,0)/(0,0,1) axes.
 *
 * Colour opts are sRGB hex numbers (0xRRGGBB), straight from the palette.
 * setKitColor re-applies applyCel to the stored zone meshes, which rebuilds
 * each material including its derived ramp (the cel shader shades from the
 * ramp, not from a bare base-colour uniform, so a uniform tint would no-op).
 */

import { BoxGeometry, BufferGeometry, Euler, Group, Mesh, Quaternion, SphereGeometry } from 'three';
import { RUN_CLIP } from './runClip';
import { HEX, PAL } from '../render/palette';
import { applyCel, createCelMaterial } from '../render/celMaterial';
import { createUalRig, loadCharacterTemplate } from './ualRig';
import type { CharacterTemplate, PlayerMeshOpts, PlayerRig, PoseParams } from './rigTypes';

export type { CharacterTemplate, PlayerMeshOpts, PlayerRig, PoseParams };
export { loadCharacterTemplate };

// ---------------------------------------------------------------------------
// tiny number helpers (module scope: setPose must never allocate)
// ---------------------------------------------------------------------------
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** dt-correct exponential approach; poseDt is set per setPose call (default 1/60). At dt=1/60 the blend equals the legacy per-call k. */
let poseDt = 1 / 60;
const approach = (cur: number, target: number, k: number): number => cur + (target - cur) * (1 - Math.exp(-(-Math.log(1 - k) * 60) * poseDt));

/** FBX run cycle (Mixamo Running.fbx, sampled in Blender -> runClip.ts).
 * Local quaternions per joint, converted to Euler targets and blended over
 * the procedural run cycle by speed. Action branches (kick/slide/dive/stun)
 * run after the blend and still override. Scratch objects only — setPose
 * must never allocate. */
const _fq0 = new Quaternion(); const _fq1 = new Quaternion(); const _fq = new Quaternion(); const _fe = new Euler();
const FBX = { hipsX: 0, hipsY: 0, hipsZ: 0, hipsDy: 0, torsoX: 0, torsoY: 0, torsoZ: 0, headX: 0, headY: 0, headZ: 0,
  armLx: 0, armLz: 0, elbLx: 0, armRx: 0, armRz: 0, elbRx: 0, hipLx: 0, hipLz: 0, kneeLx: 0, ankLx: 0, hipRx: 0, hipRz: 0, kneeRx: 0, ankRx: 0 };
const mixAngle = (a: number, b: number, t: number): number => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
function sampleRunClip(phase01: number): void {
  const N = RUN_CLIP.frameCount;
  const u = (((phase01 % 1) + 1) % 1) * N;
  const i0 = Math.floor(u) % N, i1 = (i0 + 1) % N, f = u - Math.floor(u);
  const J = RUN_CLIP.joints;
  const put = (key: string, set: (x: number, y: number, z: number) => void): void => {
    const arr = J[key]; if (!arr) return;
    const a = arr[i0], b = arr[i1];
    _fq0.set(a[0], a[1], a[2], a[3]); _fq1.set(b[0], b[1], b[2], b[3]);
    _fq.slerpQuaternions(_fq0, _fq1, f);
    _fe.setFromQuaternion(_fq, 'XYZ');
    set(_fe.x, _fe.y, _fe.z);
  };
  put('Hips', (x, y, z) => { FBX.hipsX = x; FBX.hipsY = y; FBX.hipsZ = z; });
  put('Spine2', (x, y, z) => { FBX.torsoX = x; FBX.torsoY = y; FBX.torsoZ = z; });
  put('Head', (x, y, z) => { FBX.headX = x; FBX.headY = y; FBX.headZ = z; });
  put('LeftArm', (x, y, z) => { FBX.armLx = x; FBX.armLz = z; });
  put('LeftForeArm', (x) => { FBX.elbLx = x; });
  put('RightArm', (x, y, z) => { FBX.armRx = x; FBX.armRz = z; });
  put('RightForeArm', (x) => { FBX.elbRx = x; });
  put('LeftUpLeg', (x, y, z) => { FBX.hipLx = x; FBX.hipLz = z; });
  put('LeftLeg', (x) => { FBX.kneeLx = x; });
  put('LeftFoot', (x) => { FBX.ankLx = x; });
  put('RightUpLeg', (x, y, z) => { FBX.hipRx = x; FBX.hipRz = z; });
  put('RightLeg', (x) => { FBX.kneeRx = x; });
  put('RightFoot', (x) => { FBX.ankRx = x; });
  const dy = RUN_CLIP.hipsDy;
  FBX.hipsDy = Math.max(-0.08, Math.min(0.08, dy[i0] + (dy[i1] - dy[i0]) * f));
}

const INK_HEX = HEX.ink;
// PAL is palette-authoritative for Color consumers; numbers here go via HEX.
void PAL;
const PAPER_HEX = HEX.white;

/** Box whose width/depth taper between bottom and top (shoulders, jaw, pelvis). */
function taperedBox(w: number, h: number, d: number, bottomScale: number, topScale: number): BoxGeometry {
  const g = new BoxGeometry(w, h, d);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + h / 2) / h;
    const s = bottomScale + (topScale - bottomScale) * t;
    pos.setX(i, pos.getX(i) * s);
    pos.setZ(i, pos.getZ(i) * (1 - (1 - s) * 0.4));
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

/** Limb box hanging from its joint: origin at top, extends -Y by `len`. */
function limbBox(w: number, len: number, d: number): BoxGeometry {
  const g = new BoxGeometry(w, len, d);
  g.translate(0, -len / 2, 0);
  return g;
}

const HIP_Y = 0.92; // body group height at rest (feet exactly on y=0, see dims below)

function createBoxyRig(opts: PlayerMeshOpts): PlayerRig {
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

  // ---- pelvis / torso ------------------------------------------------------
  const pelvis = part(taperedBox(0.44, 0.25, 0.30, 0.92, 1.0), opts.shorts, shortsMeshes, 0.18, 2.7, 'pelvis');
  pelvis.position.set(0, -0.03, 0);
  body.add(pelvis);

  const torsoGroup = new Group();
  torsoGroup.position.set(0, 0.08, 0);
  body.add(torsoGroup);

  const chest = part(taperedBox(0.55, 0.44, 0.31, 0.84, 1.03), opts.kit, kitMeshes, 0.22, 2.7, 'chest');
  chest.position.set(0, 0.20, 0);
  torsoGroup.add(chest);

  const neck = part(new BoxGeometry(0.16, 0.10, 0.16), opts.skin, null, 0.10, 2.7, 'neck');
  neck.position.set(0, 0.43, 0);
  torsoGroup.add(neck);

  // ---- head ----------------------------------------------------------------
  const headGroup = new Group();
  headGroup.position.set(0, 0.42, 0);
  torsoGroup.add(headGroup);

  const head = part(taperedBox(0.31, 0.30, 0.30, 0.88, 1.0), opts.skin, null, style === 5 ? 0.32 : 0.12, 2.7, 'head');
  head.position.set(0, 0.14, 0);
  headGroup.add(head);

  // Per-player hair/headgear by style (0 = original spiky). Sizes suit the
  // chunkier 0.31-wide head (top at local y 0.29, back at z -0.15).
  if (style === 1) {
    // Mohawk: thin fin crest running front-to-back, bare sides.
    const mohawk = part(new BoxGeometry(0.07, 0.18, 0.35), opts.hair, null, 0.16, 2.7, 'hairMohawk');
    mohawk.position.set(0, 0.325, -0.01);
    headGroup.add(mohawk);
  } else if (style === 2) {
    // Flat cap top with a short front brim.
    const capTop = part(new BoxGeometry(0.36, 0.07, 0.36), opts.hair, null, 0.16, 2.7, 'hairFlatCap');
    capTop.position.set(0, 0.315, -0.01);
    headGroup.add(capTop);
    const brim = part(new BoxGeometry(0.30, 0.035, 0.13), opts.hair, null, 0.16, 2.7, 'hairCapBrim');
    brim.position.set(0, 0.285, 0.205);
    headGroup.add(brim);
  } else if (style === 3) {
    // Short cap plus a round bun sphere at the back-top.
    const bunCap = part(new BoxGeometry(0.335, 0.10, 0.325), opts.hair, null, 0.16, 2.7, 'hairCap');
    bunCap.position.set(0, 0.28, -0.01);
    headGroup.add(bunCap);
    const bun = part(new SphereGeometry(0.105, 14, 10), opts.hair, null, 0.16, 2.7, 'hairBun');
    bun.position.set(0, 0.33, -0.16);
    headGroup.add(bun);
  } else if (style === 4) {
    // Cap flowing into a long back panel down to neck level.
    const longCap = part(new BoxGeometry(0.335, 0.10, 0.325), opts.hair, null, 0.16, 2.7, 'hairCap');
    longCap.position.set(0, 0.28, -0.01);
    headGroup.add(longCap);
    const longBack = part(new BoxGeometry(0.34, 0.40, 0.08), opts.hair, null, 0.16, 2.7, 'hairLongBack');
    longBack.position.set(0, 0.13, -0.165);
    headGroup.add(longBack);
  } else if (style !== 5) {
    // Style 0 (default): cap + back + swept spike, as before.
    const hairCap = part(new BoxGeometry(0.335, 0.12, 0.325), opts.hair, null, 0.16, 2.7, 'hairCap');
    hairCap.position.set(0, 0.275, -0.01);
    headGroup.add(hairCap);

    const hairBack = part(new BoxGeometry(0.335, 0.22, 0.07), opts.hair, null, 0.16, 2.7, 'hairBack');
    hairBack.position.set(0, 0.18, -0.14);
    headGroup.add(hairBack);

    // Spike swept sideways by a hash of the hair colour — cheap silhouette variety.
    const spikeSide = (((opts.hair >> 16) & 7) - 3) * 0.016;
    const spike = part(new BoxGeometry(0.17, 0.09, 0.19), opts.hair, null, 0.16, 2.7, 'hairSpike');
    spike.position.set(spikeSide, 0.355, -0.02);
    spike.rotation.z = spikeSide * 1.6;
    headGroup.add(spike);
  }
  // Style 5: bald (no hair geometry above; shinier head spec set at creation).

  // Headband for most styles; style 2 gets a taller band, style 5 a wide sweatband.
  const sweatband = style === 5;
  const bandH = sweatband ? 0.095 : style === 2 ? 0.07 : 0.06;
  const headband = part(
    new BoxGeometry(0.335, bandH, 0.325), opts.kit, kitMeshes, 0.22,
    sweatband ? 2.7 : 2.2, sweatband ? 'sweatband' : 'headband',
  );
  headband.position.set(0, sweatband ? 0.235 : 0.22, 0);
  headGroup.add(headband);

  const eyeGeo = new BoxGeometry(0.045, 0.06, 0.016);
  const eyeL = part(eyeGeo, INK_HEX, null, 0.1, 1.0, 'eyeL');
  eyeL.position.set(0.075, 0.15, 0.152);
  headGroup.add(eyeL);
  const eyeR = part(eyeGeo, INK_HEX, null, 0.1, 1.0, 'eyeR');
  eyeR.position.set(-0.075, 0.15, 0.152);
  headGroup.add(eyeR);

  // ---- arms ----------------------------------------------------------------
  // Character-left sits at +X (facing +Z): shoulderL x=+0.32, shoulderR x=-0.32.
  function buildArm(side: 1 | -1, label: string): { shoulder: Group; elbow: Group } {
    const shoulder = new Group();
    shoulder.position.set(0.32 * side, 0.37, 0);
    torsoGroup.add(shoulder);

    const upper = part(limbBox(0.15, 0.27, 0.15), opts.kit, kitMeshes, 0.22, 2.7, label + 'UpperArm');
    shoulder.add(upper);

    const elbow = new Group();
    elbow.position.set(0, -0.27, 0);
    shoulder.add(elbow);

    // GK long sleeves: forearm wears the kit; everyone else shows skin.
    const fore = part(
      limbBox(0.13, 0.25, 0.13),
      gk ? opts.kit : opts.skin,
      gk ? kitMeshes : null,
      gk ? 0.22 : 0.12, 2.7, label + 'Forearm',
    );
    elbow.add(fore);

    const hand = gk
      ? part(new BoxGeometry(0.17, 0.16, 0.17), PAPER_HEX, null, 0.3, 2.7, label + 'Glove')
      : part(new BoxGeometry(0.13, 0.12, 0.13), opts.skin, null, 0.12, 2.7, label + 'Hand');
    hand.position.set(0, -0.29, 0);
    elbow.add(hand);
    return { shoulder, elbow };
  }
  const armL = buildArm(1, 'L');
  const armR = buildArm(-1, 'R');

  // ---- legs ----------------------------------------------------------------
  // hip y=-0.02 in body space: 0.92-0.02-0.42(thigh)-0.40(shin)=ankle 0.08,
  // foot box centre -0.03 half-height 0.05 -> sole exactly at ground y=0.
  function buildLeg(side: 1 | -1, label: string): { hip: Group; knee: Group; ankle: Group } {
    const hip = new Group();
    hip.position.set(0.14 * side, -0.02, 0);
    body.add(hip);

    const thigh = part(limbBox(0.20, 0.42, 0.215), opts.skin, null, 0.12, 2.7, label + 'Thigh');
    hip.add(thigh);

    const band = part(new BoxGeometry(0.235, 0.30, 0.245), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'ShortsBand');
    band.position.y = -0.13;
    band.position.set(0, -0.075, 0);
    hip.add(band);

    const knee = new Group();
    knee.position.set(0, -0.42, 0);
    hip.add(knee);

    const shin = part(limbBox(0.16, 0.40, 0.175), opts.socks, socksMeshes, 0.2, 2.7, label + 'Shin');
    knee.add(shin);

    const ankle = new Group();
    ankle.position.set(0, -0.40, 0);
    knee.add(ankle);

    const foot = part(new BoxGeometry(0.16, 0.10, 0.32), INK_HEX, null, 0.35, 2.7, label + 'Foot');
    foot.position.set(0, -0.03, 0.06); // toe forward +Z; centre raised so sole stays at y=0
    ankle.add(foot);
    return { hip, knee, ankle };
  }
  const legL = buildLeg(1, 'L');
  const legR = buildLeg(-1, 'R'); // right leg = kicking leg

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
    let kneeLx = (0.05 + (0.9 + 0.65 * sb) * Math.pow(bendL, 1.5)) * s * sprintAmp; // sprint: deeper knee drive
    let kneeRx = (0.05 + (0.9 + 0.65 * sb) * Math.pow(bendR, 1.5)) * s * sprintAmp;

    { // low-pass leg swing so cadence changes ease in instead of snapping
      const lk = 1 - Math.exp(-42 * poseDt); // was 16: at sprint cadence (~5 Hz) that halved knee/thigh amplitude — knees looked straight
      smThighL += (thighLx - smThighL) * lk; thighLx = smThighL;
      smThighR += (thighRx - smThighR) * lk; thighRx = smThighR;
      smKneeL += (kneeLx - smKneeL) * lk; kneeLx = smKneeL;
      smKneeR += (kneeRx - smKneeR) * lk; kneeRx = smKneeR;
    }
    let ankleLx = -(thighLx + kneeLx) * 0.5 + 0.3 * bendL * bendL * s + 0.45 * Math.pow(Math.max(0, -sinP), 2) * s; // toe flicks down in recovery                  // feet roughly level in swing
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

    // -- FBX run cycle blended over the procedural base by speed ----------------
    const fbw = clamp01(s * 2.2) * (p.sliding || p.stunned ? 0 : 1);
    if (fbw > 0.001) {
      sampleRunClip(p.runPhase / (Math.PI * 2));
      thighLx = mixAngle(thighLx, FBX.hipLx, fbw); thighRx = mixAngle(thighRx, FBX.hipRx, fbw);
      thighLz = mixAngle(thighLz, FBX.hipLz, fbw); thighRz = mixAngle(thighRz, FBX.hipRz, fbw);
      kneeLx = mixAngle(kneeLx, FBX.kneeLx, fbw); kneeRx = mixAngle(kneeRx, FBX.kneeRx, fbw);
      ankleLx = mixAngle(ankleLx, FBX.ankLx, fbw); ankleRx = mixAngle(ankleRx, FBX.ankRx, fbw);
      shLx = mixAngle(shLx, FBX.armLx, fbw); shRx = mixAngle(shRx, FBX.armRx, fbw);
      shLz = mixAngle(shLz, FBX.armLz, fbw); shRz = mixAngle(shRz, FBX.armRz, fbw);
      elbLx = mixAngle(elbLx, FBX.elbLx, fbw); elbRx = mixAngle(elbRx, FBX.elbRx, fbw);
      torsoX = mixAngle(torsoX, FBX.torsoX, fbw); torsoY = mixAngle(torsoY, FBX.torsoY, fbw); torsoZ = mixAngle(torsoZ, FBX.torsoZ, fbw);
      headX = mixAngle(headX, FBX.headX, fbw); headY = mixAngle(headY, FBX.headY, fbw); headZ = mixAngle(headZ, FBX.headZ, fbw);
      bodyPitch = mixAngle(bodyPitch, FBX.hipsX, fbw); bodyRoll = mixAngle(bodyRoll, FBX.hipsZ, fbw);
      pelvis.rotation.y = mixAngle(pelvis.rotation.y, FBX.hipsY, fbw);
      bodyY += FBX.hipsDy * fbw;
    }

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

    // -- sliding: reclined low, front leg speared forward, arm planted --------
    slideW = approach(slideW, p.sliding ? 1 : 0, 0.16); // ease into the slide, not instant prone
    if (slideW > 0.001) {
      const w = slideW;
      bodyPitch = mix(bodyPitch, -1.12, w);
      bodyY = mix(bodyY, 0.42, w);
      bodyRoll = mix(bodyRoll, 0.12, w);
      thighRx = mix(thighRx, -0.18, w); kneeRx = mix(kneeRx, 0.06, w); thighRz = mix(thighRz, -0.08, w);
      thighLx = mix(thighLx, 0.62, w); kneeLx = mix(kneeLx, 1.55, w); thighLz = mix(thighLz, 0.18, w);
      ankleRx = mix(ankleRx, -0.55, w); ankleLx = mix(ankleLx, 0.50, w);
      shRx = mix(shRx, 0.95, w); elbRx = mix(elbRx, -0.35, w); shRz = mix(shRz, -0.45, w);
      shLx = mix(shLx, 0.45, w); elbLx = mix(elbLx, -0.60, w); shLz = mix(shLz, 0.50, w);
      torsoX = mix(torsoX, 0.05, w); torsoY = mix(torsoY, -0.15, w); torsoZ = mix(torsoZ, 0.10, w);
      headX = mix(headX, -0.62, w); headY = mix(headY, 0.10, w); // head up against the recline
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
    chest.scale.set(breath, 1, breath);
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


// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------
//
// The skinned UAL2 character (players/ualRig.ts) is the real body; the boxy
// procedural figure above stays as the offline/no-asset fallback so the game
// still renders if the GLBs fail to load.

export function createPlayerMesh(opts: PlayerMeshOpts, template?: CharacterTemplate | null): PlayerRig {
  if (template) {
    try {
      return createUalRig(opts, template);
    } catch (e) {
      console.error('[playerMesh] skinned rig failed — falling back to the boxy rig', e);
    }
  }
  return createBoxyRig(opts);
}
