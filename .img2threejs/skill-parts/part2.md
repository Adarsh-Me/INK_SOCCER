## 5. Characters by code (the core of the style)

Characters are **procedural jointed rigs on Groups** — no skeleton, no skinning,
no imported meshes. Every body part is a box, capsule, sphere, cylinder, torus
or lathe placed on a named joint group; animation is pure rotation math in
`setPose()`. Two proven variants exist and share the same pose system:

- **Boxy chunky (shipped in-game)**: Roblox-like proportions from tapered
  boxes, ~1.72 m to the crown, hair spike above. Reads instantly at gameplay
  distance and is the default for gameplay/video of matches.
- **Smooth capsule (hero/close-up)**: lathe torso, capsule limbs, sphere
  joints, real face. Use for character showcases, cutscenes, thumbnails.

Both expose the same interface:

```ts
export interface PlayerMeshOpts { kit: number; shorts: number; socks: number; skin: number; hair: number; gk?: boolean; style?: number }
export interface PlayerRig {
  group: Group;                                   // origin at ground; game positions/rotates it
  setPose(p: PoseParams): void;
  setKitColor(kit: number, shorts: number, socks: number): void; // team recolour
}
```

### 5.1 Rig anatomy and sign conventions (both variants)

```
group (ground origin, game owns pos/heading)
└─ body            (hip-height pivot; slide/stun pitch + roll live here)
   ├─ pelvis mesh, waistband
   ├─ torsoGroup  (torso/head/arm rotations pivot here)
   │   ├─ chest, trapezius, pectorals, collar, neck
   │   ├─ headGroup (head mesh, jaw, ears, hair, band, eyes/brows/nose/mouth)
   │   ├─ shoulderL/R ─ elbowL/R ─ hand
   │   └─ shoulderR/L ─ elbowR/L ─ hand
   ├─ hipL ─ kneeL ─ ankleL ─ shoe+sole
   └─ hipR ─ kneeR ─ ankleR ─ shoe+sole
```

Model faces **+Z**, up **+Y**, character-left = **+X**. All limb geometry is
hanging from its joint (origin at top, extends −Y). Verified rotation signs
(check by rotating (0,−1,0)/(0,1,0)/(0,0,1) axes):

- thigh/arm `rotation.x` **negative** swings the limb **forward** (+Z)
- knee bend is **positive** x (shin trails back); elbow bend is **negative** x
  (forearm folds forward)
- torso/head `rotation.x` **positive** leans/looks **down-forward**
- shoulder/hip `rotation.z`: left limb outward-up is **+z**, right limb **−z**
- body `rotation.x` negative = recline backward; `rotation.z` positive rolls
  the top of the body toward character-right (−X)

Grounding math (boxy): `HIP_Y = 0.92`; hip joint at body-local y −0.02;
thigh 0.42 + shin 0.40 → ankle at 0.08; foot box centre −0.03, half-height
0.05 → sole exactly at y=0 at rest. Smooth variant: body 0.95, hip −0.04,
same limb lengths, sole capsule bottom at ~0.004. Never hand-tune feet in the
air — derive them from limb lengths like this.

### 5.2 Helpers (exact shipped patterns)

```ts
import { BoxGeometry, BufferGeometry, CapsuleGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, SphereGeometry, TorusGeometry, Vector2 } from 'three';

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

/** Limb hanging from its joint: origin at top, extends -Y by `len`. */
function limbBox(w: number, len: number, d: number): BoxGeometry {
  const g = new BoxGeometry(w, len, d);
  g.translate(0, -len / 2, 0);
  return g;
}
function limbCapsule(r: number, len: number): CapsuleGeometry {
  const g = new CapsuleGeometry(r, Math.max(0.02, len - 2 * r), 6, 14);
  g.translate(0, -len / 2, 0);
  return g;
}

// Zone stores drive setKitColor: recolour = re-apply applyCel with the new hex
// (the cel ramp derives from base colour, so a uniform tint would no-op).
const kitMeshes: Mesh[] = [], shortsMeshes: Mesh[] = [], socksMeshes: Mesh[] = [];
function part(geo: BufferGeometry, hex: number, zone: Mesh[] | null, spec: number, outlinePx: number, name: string): Mesh {
  const m = new Mesh(geo);
  m.name = name;
  m.castShadow = true;
  m.userData.playerSpec = spec;
  applyCel(m, { color: hex, outlinePx, rimStrength: 0.4, specStrength: spec });
  if (zone !== null) zone.push(m);
  return m;
}
function setKitColor(kit: number, shorts: number, socks: number): void {
  const reapply = (list: Mesh[], hex: number) => {
    for (const m of list) applyCel(m, {
      color: hex,
      outlinePx: typeof m.userData.outlinePx === 'number' ? m.userData.outlinePx : 2.7,
      rimStrength: 0.4,
      specStrength: typeof m.userData.playerSpec === 'number' ? m.userData.playerSpec : 0.2,
    });
  };
  reapply(kitMeshes, kit); reapply(shortsMeshes, shorts); reapply(socksMeshes, socks);
}
```

### 5.3 Boxy character — complete construction (shipped gameplay look)

Chunky proportions (~1.72 m crown + hair spike). All dimensions in metres.

```ts
const group = new Group();
const body = new Group(); body.position.y = 0.92; group.add(body);

// pelvis + torso
const pelvis = part(taperedBox(0.44, 0.25, 0.30, 0.92, 1.0), opts.shorts, shortsMeshes, 0.18, 2.7, 'pelvis');
pelvis.position.set(0, -0.03, 0); body.add(pelvis);
const torsoGroup = new Group(); torsoGroup.position.set(0, 0.08, 0); body.add(torsoGroup);
const chest = part(taperedBox(0.55, 0.44, 0.31, 0.84, 1.03), opts.kit, kitMeshes, 0.22, 2.7, 'chest');
chest.position.set(0, 0.20, 0); torsoGroup.add(chest);
const neck = part(new BoxGeometry(0.16, 0.10, 0.16), opts.skin, null, 0.10, 2.7, 'neck');
neck.position.set(0, 0.43, 0); torsoGroup.add(neck);

// head (0.31 wide; top at local y +0.29, back at z −0.15)
const headGroup = new Group(); headGroup.position.set(0, 0.42, 0); torsoGroup.add(headGroup);
const head = part(taperedBox(0.31, 0.30, 0.30, 0.88, 1.0), opts.skin, null, style === 5 ? 0.32 : 0.12, 2.7, 'head');
head.position.set(0, 0.14, 0); headGroup.add(head);
```

Hair/headgear by `style` (0–5, one per player for silhouette variety):

```ts
if (style === 1) {           // mohawk fin front-to-back, bare sides
  const mohawk = part(new BoxGeometry(0.07, 0.18, 0.35), opts.hair, null, 0.16, 2.7, 'hairMohawk');
  mohawk.position.set(0, 0.325, -0.01); headGroup.add(mohawk);
} else if (style === 2) {    // flat cap + short front brim
  const capTop = part(new BoxGeometry(0.36, 0.07, 0.36), opts.hair, null, 0.16, 2.7, 'hairFlatCap');
  capTop.position.set(0, 0.315, -0.01); headGroup.add(capTop);
  const brim = part(new BoxGeometry(0.30, 0.035, 0.13), opts.hair, null, 0.16, 2.7, 'hairCapBrim');
  brim.position.set(0, 0.285, 0.205); headGroup.add(brim);
} else if (style === 3) {    // cap + round bun sphere at back-top
  const bunCap = part(new BoxGeometry(0.335, 0.10, 0.325), opts.hair, null, 0.16, 2.7, 'hairCap');
  bunCap.position.set(0, 0.28, -0.01); headGroup.add(bunCap);
  const bun = part(new SphereGeometry(0.105, 14, 10), opts.hair, null, 0.16, 2.7, 'hairBun');
  bun.position.set(0, 0.33, -0.16); headGroup.add(bun);
} else if (style === 4) {    // cap flowing into a long back panel
  const longCap = part(new BoxGeometry(0.335, 0.10, 0.325), opts.hair, null, 0.16, 2.7, 'hairCap');
  longCap.position.set(0, 0.28, -0.01); headGroup.add(longCap);
  const longBack = part(new BoxGeometry(0.34, 0.40, 0.08), opts.hair, null, 0.16, 2.7, 'hairLongBack');
  longBack.position.set(0, 0.13, -0.165); headGroup.add(longBack);
} else if (style !== 5) {    // style 0 default: cap + back + swept spike
  const hairCap = part(new BoxGeometry(0.335, 0.12, 0.325), opts.hair, null, 0.16, 2.7, 'hairCap');
  hairCap.position.set(0, 0.275, -0.01); headGroup.add(hairCap);
  const hairBack = part(new BoxGeometry(0.335, 0.22, 0.07), opts.hair, null, 0.16, 2.7, 'hairBack');
  hairBack.position.set(0, 0.18, -0.14); headGroup.add(hairBack);
  const spikeSide = (((opts.hair >> 16) & 7) - 3) * 0.016; // hash of hair colour sweeps it
  const spike = part(new BoxGeometry(0.17, 0.09, 0.19), opts.hair, null, 0.16, 2.7, 'hairSpike');
  spike.position.set(spikeSide, 0.355, -0.02); spike.rotation.z = spikeSide * 1.6; headGroup.add(spike);
}
// style 5: bald (shinier head spec set above), wide sweatband below
const bandH = style === 5 ? 0.095 : style === 2 ? 0.07 : 0.06;
const headband = part(new BoxGeometry(0.335, bandH, 0.325), opts.kit, kitMeshes, 0.22,
  style === 5 ? 2.7 : 2.2, style === 5 ? 'sweatband' : 'headband');
headband.position.set(0, style === 5 ? 0.235 : 0.22, 0); headGroup.add(headband);

// eyes: flat ink boxes, outline off (1.0px) so they stay graphic
const eyeGeo = new BoxGeometry(0.045, 0.06, 0.016);
for (const sx of [1, -1] as const) {
  const eye = part(eyeGeo, HEX.ink, null, 0.1, 1.0, sx > 0 ? 'eyeL' : 'eyeR');
  eye.position.set(0.075 * sx, 0.15, 0.152); headGroup.add(eye);
}
```

Arms and legs (GK gets long kit sleeves + white gloves; everyone else skin
forearms/hands):

```ts
function buildArm(side: 1 | -1, label: string) {
  const shoulder = new Group(); shoulder.position.set(0.32 * side, 0.37, 0); torsoGroup.add(shoulder);
  shoulder.add(part(limbBox(0.15, 0.27, 0.15), opts.kit, kitMeshes, 0.22, 2.7, label + 'UpperArm'));
  const elbow = new Group(); elbow.position.set(0, -0.27, 0); shoulder.add(elbow);
  elbow.add(part(limbBox(0.13, 0.25, 0.13), gk ? opts.kit : opts.skin, gk ? kitMeshes : null, gk ? 0.22 : 0.12, 2.7, label + 'Forearm'));
  const hand = gk
    ? part(new BoxGeometry(0.17, 0.16, 0.17), HEX.white, null, 0.3, 2.7, label + 'Glove')
    : part(new BoxGeometry(0.13, 0.12, 0.13), opts.skin, null, 0.12, 2.7, label + 'Hand');
  hand.position.set(0, -0.29, 0); elbow.add(hand);
  return { shoulder, elbow };
}
function buildLeg(side: 1 | -1, label: string) {
  const hip = new Group(); hip.position.set(0.14 * side, -0.02, 0); body.add(hip);
  hip.add(part(limbBox(0.20, 0.42, 0.215), opts.skin, null, 0.12, 2.7, label + 'Thigh'));
  const band = part(new BoxGeometry(0.235, 0.30, 0.245), opts.shorts, shortsMeshes, 0.18, 2.7, label + 'ShortsBand');
  band.position.set(0, -0.075, 0); hip.add(band);   // shorts sleeve over thigh top
  const knee = new Group(); knee.position.set(0, -0.42, 0); hip.add(knee);
  knee.add(part(limbBox(0.16, 0.40, 0.175), opts.socks, socksMeshes, 0.2, 2.7, label + 'Shin'));
  const ankle = new Group(); ankle.position.set(0, -0.40, 0); knee.add(ankle);
  const foot = part(new BoxGeometry(0.16, 0.10, 0.32), HEX.ink, null, 0.35, 2.7, label + 'Foot');
  foot.position.set(0, -0.03, 0.06); ankle.add(foot); // toe forward +Z, sole at y=0
  return { hip, knee, ankle };
}
const armL = buildArm(1, 'L'), armR = buildArm(-1, 'R');
const legL = buildLeg(1, 'L'), legR = buildLeg(-1, 'R'); // right leg = kicking leg
```

### 5.4 Smooth capsule variant (hero close-ups, showcases)

Same joint hierarchy and pose interface; geometry swaps boxes for capsules,
spheres, a lathe torso and a real face. Built at ~1.98 m local, root scaled
0.88 to match game height. Key deltas from the boxy build (everything else —
joint positions, limb lengths, pose math — is identical):

```ts
// Torso: lathe profile waist -> chest -> shoulder slope -> neck, flattened in Z.
const profile: Vector2[] = [
  new Vector2(0.03, -0.04), new Vector2(0.145, -0.02), new Vector2(0.16, 0.06),
  new Vector2(0.142, 0.18), new Vector2(0.15, 0.28), new Vector2(0.182, 0.4),
  new Vector2(0.205, 0.5), new Vector2(0.178, 0.6), new Vector2(0.12, 0.67),
  new Vector2(0.075, 0.71), new Vector2(0.06, 0.75),
];
const chest = part(new LatheGeometry(profile, 24), kit, kitMeshes, 0.22, 2.7, 'chest');
chest.scale.set(1.06, 1, 0.88); // breath animation: scale.set(1.06*breath, 1, 0.88*breath)
// Trapezius slope (neck->shoulder bridge) + subtle pectorals (keep spec low
// ~0.08 and sink them flush or they render as crescent decals):
const trap = part(new SphereGeometry(0.115, 18, 12), kit, kitMeshes, 0.2, 2.7, 'trapezius');
trap.scale.set(1.75, 0.55, 0.95); trap.position.set(0, 0.665, -0.012);
// pelvis: sphere r0.17 scale(1.28, 0.74, 0.86) + waistband cylinder; collar torus at neck.

// Head: sphere r0.132 scale(0.9, 1.12, 0.97) + jaw sphere; ears r0.03 at x±0.112.
// Hair: sphere-segment cap (thetaLength 1.72) + back mass + fringe sweep —
// NO cone spike (reads as a party hat). Face parts sit FLUSH (flattened z):
// eyes r0.0155 scale(1,1.15,0.55) at (±0.043, 0.157, 0.114), brows flattened
// spheres scale(1.7,0.5,0.45) at y+0.196, nose r0.016, mouth flattened dark
// rose sphere scale(1.5,0.42,0.5). Headband = torus r0.112 tube 0.02 at y+0.212.

// Arms: shoulder ball r0.062 (kit) at (±0.205, 0.595); bare upper-arm capsule
// r0.052 len 0.28 (skin); jersey sleeve capsule r0.067 len 0.185 (kit) over
// the top half + cuff torus (shorts colour) at y −0.185; elbow ball r0.05;
// forearm capsule r0.052 len 0.25; hand group at elbow (0,−0.26,0.01):
//   palm sphere r0.052 scale(0.85,1.1,0.5), finger block capsule r0.042 len 0.1
//   scale z 0.62, thumb capsule r0.016 len 0.055 angled in/up.
//   GK gloves = same shapes in paper-white at 1.35x scale.

// Legs: hip ball r0.088 (shorts); thigh capsule r0.088 len 0.42 (skin);
// shorts leg = tapered cylinder (rTop 0.096, rBottom 0.112, h 0.26) + hem torus;
// knee ball r0.062; shin capsule r0.064 len 0.40 (socks); ankle ball r0.048;
// shoe = capsule (r0.056, len 0.13) rotated X 90°, scale (1.08, 0.72, 1) at
// (0,−0.038,0.05); pale sole = flattened capsule under it at y −0.072.
```

Wave/BMX riders use the identical rig idea on their vehicles: boat hull /
bike frame as the "body" group, rider seated with hips/knees bent (thigh
forward −0.9 rad, knee +1.1, torso leaned into the turn, arms reaching the
controls), legs/arms pumping from the same phase curves as Section 6. The
character code is the character code — only the mount changes.
