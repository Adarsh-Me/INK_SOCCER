---
name: ink-artstyle
description: The shared cel-shaded "INK" art style of Ink Striker (3v3 snow soccer), BMX Racer and Wave Racer — one custom toon shader, one palette discipline, procedural box/capsule characters and low-poly diorama worlds, all built in code with Three.js. Use whenever creating, animating or rendering anything in this look: characters, vehicles/riders, arenas/courses, props, sky, or video captures of them. Includes the complete shader, palette tables and character/world construction code.
---

# INK Art Style — cel-shaded code-built worlds (Three.js)

One renderer, three games. **Wave Racer** (water, boats+riders), **BMX Racer**
(dirt track, bikes+riders) and **INK STRIKER** (snow soccer, players) share the
exact same material pipeline, outline system, palette discipline and procedural
character construction. Only the palette constants and the prop builders change
(water bands vs snow bands, hulls vs boots). If you learn the system in this
file you can rebuild any of the three looks — or a new arena in the same style —
from scratch, in code only. No downloaded models, no textures from disk: every
surface is a hard-banded cel shader and every texture is a canvas drawn at boot.

## 1. The look in one paragraph

High-saturation, limited-palette, deliberately anime. Everything is lit by a
custom shader that posterises diffuse into 3–4 hard bands, shifts shadow
chromatic violet instead of black, adds a drawn banded specular and a stepped
fresnel rim, and wraps every mesh in a constant-screen-pixel ink outline.
Surfaces are low-poly chunky dioramas (boxes, capsules, cones, lathes) with
flat colours; gradients exist only as hard steps. Fog is quantised into four
flat plateaus so distance reads like stacked paper. The sky is a banded dome
with a graphic sun disc; clouds are flat geometric silhouettes. Nothing is
photoreal, nothing uses PBR, nothing uses a gradient texture.

## 2. Non-negotiable rules

1. **One palette file per game, no colour literals elsewhere.** Every colour in
   every subsystem comes from the palette table. Need a new tone? Add it to the
   table with a comment saying why (the Wave water-shadow and suit-mid entries
   below exist because captures proved the naive colour failed).
2. **Colour management done once.** Author colours as sRGB hex. Convert with
   plain `new THREE.Color(hex)` — three's ColorManagement (on by default)
   converts sRGB → linear working space at construction. Never call
   `convertSRGBToLinear()` on top: that double-decodes and crushes mid-tones
   (this exact bug shipped once in Wave Racer and the palette file exists to
   prevent ever reintroducing it). Renderer: `outputColorSpace = SRGBColorSpace`,
   `toneMapping = NoToneMapping` — flat posterised colour is the point; filmic
   tone mapping would mush the bands.
3. **Shadows are chromatic, never grey/black.** The shader leans the dark band
   toward a violet shadow colour at the band's own luminance. Backgrounds that
   go near-black read as holes; lift the shadow side with its own committed
   tone (see `waterShadow`, `suitMid*`).
4. **Outlines are constant screen pixels, not world units.** Inverted hull
   (BackSide) pushed along the normal by `outlinePx * 2 * depth * tan(fov/2) / viewportHeight`.
   Heroes: 2.4–2.7 px. Small props/eyes: 1.0–2.2 px. Outline colour is always
   the palette ink, never pure black.
5. **Bands are hard steps with fwidth AA.** Thresholds at NdotL 0.30 / 0.56 /
   0.84 (4-band) with `smoothstep(t-aa, t+aa, ndl)`, `aa = max(fwidth(ndl), 0.0015)`.
   No soft gradients anywhere — sky, water, fog, specular and rim are all steps.
6. **Geometry is joint-at-origin.** Every limb geometry is translated so its
   origin sits at the joint (`geometry.translate(0,-len/2,0)`); rotations pivot
   exactly at shoulder/elbow/hip/knee/ankle. This is what makes procedural
   animation (Section 6) trivial and readable.
7. **Deterministic scatter.** World dressing uses a seeded RNG (`mulberry32`
   style, fixed seeds in code). No `Math.random()`, no `Date.now()` in scene or
   animation code — video renders must be reproducible frame-for-frame.
8. **Flat colours per part, 2–3 hues per object.** A character is ink + kit +
   kit-dark + skin + hair. A tree is trunk + pine + pine-dark. If a part needs
   a fourth tone, it is probably the wrong part.

## 3. Palettes

### INK STRIKER (snow dusk) — `src/render/palette.ts`

```ts
export const HEX = {
  ink: 0x1d1626, inkSoft: 0x2f2540, violetShadow: 0x4a3f6b,
  paper: 0xf6ead2, snowLit: 0xf4f1ff, snowMid: 0xdcd6f2, snowShade: 0xb3a8d9,
  linePurple: 0x4a3670, stripePurple: 0xb9a9dc,
  skyZenith: 0x4a6cb0, skyUpper: 0x6f9fd0, skyHorizon: 0xf2b8c6, skyBelow: 0x8f7fb8,
  sun: 0xfff3cf, sunGlow: 0xffcf8a,
  cloudLit: 0xfff5e2, cloudMid: 0xe8d8ec, cloudShade: 0x9d92c4,
  pine: 0x2f6047, pineDark: 0x1f3a3c, autumn: 0xe07840, autumnRed: 0xc24a3a,
  rock: 0x6a6180, rockDark: 0x3e3854, trunk: 0x5a4230,
  teamBlue: 0x2b6fe4, teamBlueDark: 0x1d3fae, teamRed: 0xe23b3b, teamRedDark: 0x9e2430,
  gkYellow: 0xffc93c, skin: 0xf5c39c, skinShade: 0x8a5560, hairDark: 0x2a2136,
  white: 0xffffff, black: 0x241a2e, gold: 0xf2c14e, pinkTrail: 0xff5fa8, warn: 0xff5a5a,
} as const;
export const PAL = Object.fromEntries(Object.entries(HEX).map(([k, v]) => [k, new THREE.Color(v)]));
// Sun: direction TO the sun, 24° elevation, azimuth from behind-left of the
// typical chase view so long shadows rake toward camera-right/front.
export const SUN_DIR = new THREE.Vector3(-0.55, 0, -0.35).normalize()
  .multiplyScalar(Math.cos(THREE.MathUtils.degToRad(24)))
  .setY(Math.sin(THREE.MathUtils.degToRad(24))).normalize();
```

Note the snow is lavender-lit (`snowLit #f4f1ff`, `snowMid #dcd6f2`), never
white-grey: the whole ground lives in the violet family, and the pink sky
horizon (`#f2b8c6`) is the warm accent. Team colours are the only saturated
accents on the pitch.

### INK TIDE / Wave Racer (water day) — same system, different constants

Water is four committed bands deep→crest (`waterDeep #0b2f6e`,
`waterShadow #11487f`, `waterMid #1667c8`, `waterShallow #35a8e8`,
`waterCrest #7fe0f5`), foam `#f2fbff/#c2e4f5`, sky
`#12489e → #3d97e0 → #a8e8ff → #d9f4ff`, sun `#fff6c2` disc + `#ffd86b` flare,
ink `#0a1a2e` (deep blue-black, never pure black — pure black reads as a hole
in a cel image). Hull identity colours are a fixed 4-cycle (vermilion player,
yellow, violet, aqua) with paired suit tones plus committed `suitMid*`
mid-values so dark suits still have a lit band for the cel bands to land on.
BMX Racer reuses the soccer palette structure with dirt/track browns swapped
in for snow/water; the shader code below is byte-identical across games.

## 4. The cel material (complete, copy-paste ready)

The one material every solid surface is built from. Custom ShaderMaterial
(GLSL1 style; three converts for WebGL2). Features: half-lambert banded ramp
derived from the base colour leaning into violet shadow, chromatic shadow
shift, hard-step banded specular, stepped fresnel rim, quantised 4-plateau
fog, optional canvas map multiplied through the bands, constant-pixel outline
hull child (BackSide, ink). Instancing is guarded with `USE_INSTANCING` in
both passes so `InstancedMesh` works unchanged.

```ts
import * as THREE from 'three';

export interface CelOptions {
  color?: number; ramp?: number[]; outlinePx?: number;
  rimStrength?: number; rimColor?: number; specStrength?: number; specPower?: number;
  map?: THREE.Texture | null; fog?: boolean;
  transparent?: boolean; opacity?: number; side?: THREE.Side;
  unlit?: boolean; alphaTest?: number; depthWrite?: boolean;
}

const shared = {
  uSunDir: { value: SUN_DIR.clone() },
  uTanFov: { value: Math.tan(THREE.MathUtils.degToRad(29)) },
  uViewportH: { value: 800 },
  uTime: { value: 0 },
  uVioletShadow: { value: PAL.violetShadow.clone() },
  uFogColor: { value: PAL.skyHorizon.clone() },
};
const WHITE_TEX = (() => {
  const t = new THREE.DataTexture(new Uint8Array([255,255,255,255]), 1, 1);
  t.needsUpdate = true; return t;
})();
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 4-entry band ladder (shadow -> lit). No ramp opt = derived from base colour
 *  leaning into violetShadow; scalar ramp (all entries <= 1) = multipliers of
 *  base, floored at 0.14 so a band can never crush to black. */
function buildRamp(baseHex: number, rampOpt: number[] | undefined) {
  const base = new THREE.Color(baseHex);
  const violet = PAL.violetShadow;
  const derived = () => {
    const b0 = base.clone().lerp(violet, 0.62).multiplyScalar(0.52).add(violet.clone().multiplyScalar(0.12));
    const b1 = base.clone().lerp(violet, 0.30).multiplyScalar(0.78);
    const b2 = base.clone().lerp(PAL.sun, 0.03);
    const b3 = base.clone().lerp(PAL.sun, 0.10);
    return [b0, b1, b2, b3];
  };
  if (!rampOpt || rampOpt.length === 0) return { colors: derived(), count: 4 };
  const isMultiplier = rampOpt.every(v => v <= 1 && v >= 0);
  if (isMultiplier) {
    const cols = derived().map((c, i) => {
      const m = rampOpt[Math.min(i, rampOpt.length - 1)] ?? 1;
      return base.clone().multiplyScalar(Math.max(m, 0.14));
    });
    return { colors: cols, count: Math.min(Math.max(rampOpt.length, 1), 4) };
  }
  const hexes = rampOpt.slice(0, 4);
  const cols = hexes.map(h => new THREE.Color(h));
  const d = derived();
  while (cols.length < 4) {
    if (cols.length < 3) cols.unshift(d[cols.length].clone());
    else cols.push(cols[cols.length - 1].clone().lerp(PAL.sun, 0.35));
  }
  return { colors: cols, count: Math.min(Math.max(hexes.length, 1), 4) };
}

const VERT_MAIN = /* glsl */ `
varying vec3 vNormalW; varying vec3 vWorldPos; varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 worldPos = vec4(position, 1.0);
  vec3 objNormal = normal;
  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
    objNormal = mat3(instanceMatrix) * objNormal;
  #endif
  worldPos = modelMatrix * worldPos;
  vWorldPos = worldPos.xyz;
  vNormalW = normalize(mat3(modelMatrix) * objNormal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}`;

const FRAG_MAIN = /* glsl */ `
uniform vec3 uColor; uniform vec3 uRamp[4]; uniform int uRampCount;
uniform vec3 uSunDir; uniform vec3 uVioletShadow; uniform vec3 uFogColor;
uniform vec3 uRimColor; uniform float uRimStrength; uniform float uRimPower;
uniform vec3 uSpecColor; uniform float uSpecStrength; uniform float uSpecPower;
uniform sampler2D uMap; uniform float uHasMap;
uniform float uOpacity; uniform float uAlphaTest; uniform float uUnlit; uniform float uFogEnabled;
varying vec3 vNormalW; varying vec3 vWorldPos; varying vec2 vUv;
float celLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec3 texRgb = vec3(1.0); float texA = 1.0;
  if (uHasMap > 0.5) { vec4 tx = texture2D(uMap, vUv); texRgb = tx.rgb; texA = tx.a; }
  float alpha = uOpacity * texA;
  if (uAlphaTest > 0.001 && alpha < uAlphaTest) discard;
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 lit = uColor;
  if (uUnlit < 0.5) {
    // Half-lambert: terminator pushed past geometric so the lit band owns
    // most of the form and the shadow reads as a drawn wedge.
    float ndl = dot(N, uSunDir) * 0.5 + 0.5;
    float aa = max(fwidth(ndl), 0.0015);
    float t1; float t2; float t3;
    if (uRampCount >= 4) { t1 = 0.30; t2 = 0.56; t3 = 0.84; }
    else { t1 = 0.36; t2 = 0.66; t3 = 2.0; }
    vec3 band = uRamp[0];
    band = mix(band, uRamp[1], smoothstep(t1 - aa, t1 + aa, ndl));
    band = mix(band, uRamp[2], smoothstep(t2 - aa, t2 + aa, ndl));
    if (uRampCount >= 4) band = mix(band, uRamp[3], smoothstep(t3 - aa, t3 + aa, ndl));
    // Chromatic shadow: lean dark band toward violet at its own luminance.
    float shAmt = 1.0 - smoothstep(t1 - aa, t1 + aa, ndl);
    float bl = max(celLuma(band), 0.001);
    float vl = max(celLuma(uVioletShadow), 0.001);
    band = mix(band, uVioletShadow * (bl / vl), shAmt * 0.45);
    lit = band * texRgb;
    // Banded specular: drawn highlight shape, hard steps on pow(NdotH).
    if (uSpecStrength > 0.001) {
      vec3 H = normalize(uSunDir + V);
      float sp = pow(max(dot(N, H), 0.0), uSpecPower);
      float saa = max(fwidth(sp), 0.002);
      float core = smoothstep(0.38 - saa, 0.38 + saa, sp);
      float shoulder = smoothstep(0.12 - saa, 0.12 + saa, sp) * 0.30;
      lit += uSpecColor * uSpecStrength * clamp(core + shoulder, 0.0, 1.0);
    }
    // Stepped fresnel rim.
    if (uRimStrength > 0.001) {
      float fres = 1.0 - max(dot(N, V), 0.0);
      float rp = pow(fres, uRimPower);
      float raa = max(fwidth(rp), 0.002);
      float rimBand = smoothstep(0.40 - raa, 0.40 + raa, rp);
      lit += uRimColor * rimBand * uRimStrength;
    }
  } else {
    lit = uColor * texRgb;
  }
  // Quantised fog: four flat plateaus by camera distance (near 35, far 260;
  // strengths 0 / 0.22 / 0.50 / 0.82). Plateau 0 is exactly zero so nothing
  // near the lens hazes. Fog warms slightly on the sun side of the view.
  if (uFogEnabled > 0.5) {
    vec3 toFrag = vWorldPos - cameraPosition;
    float dist = length(toFrag);
    float ft = clamp((dist - 35.0) / (260.0 - 35.0), 0.0, 1.0);
    float amt = 0.0;
    amt = mix(amt, 0.22, step(0.30, ft));
    amt = mix(amt, 0.50, step(0.60, ft));
    amt = mix(amt, 0.82, step(0.88, ft));
    float sunSide = pow(max(dot(normalize(toFrag), uSunDir), 0.0), 3.0);
    vec3 fogCol = mix(uFogColor, uFogColor * 1.18 + vec3(0.06, 0.02, 0.0), sunSide * 0.35);
    lit = mix(lit, fogCol, amt);
  }
  gl_FragColor = vec4(lit, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const VERT_OUTLINE = /* glsl */ `
uniform float uOutlinePx; uniform float uTanFov; uniform float uViewportH;
void main() {
  vec4 worldPos = vec4(position, 1.0);
  vec3 objNormal = normal;
  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
    objNormal = mat3(instanceMatrix) * objNormal;
  #endif
  worldPos = modelMatrix * worldPos;
  vec3 worldNormal = normalize(mat3(modelMatrix) * objNormal);
  // Constant screen-pixel push: unitsPerPixel = 2 * depth * tan(fov/2) / viewportHeight.
  vec4 mvPosition = viewMatrix * worldPos;
  float depth = max(-mvPosition.z, 0.001);
  float unitsPerPixel = 2.0 * depth * uTanFov / max(uViewportH, 1.0);
  vec3 displaced = worldPos.xyz + worldNormal * (uOutlinePx * unitsPerPixel);
  gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
}`;

const FRAG_OUTLINE = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity;
void main() {
  gl_FragColor = vec4(uColor, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createCelMaterial(opts: CelOptions = {}): THREE.ShaderMaterial {
  const colorHex = opts.color ?? HEX.white;
  const ramp = buildRamp(colorHex, opts.ramp);
  return new THREE.ShaderMaterial({
    vertexShader: VERT_MAIN, fragmentShader: FRAG_MAIN,
    uniforms: {
      uSunDir: shared.uSunDir, uVioletShadow: shared.uVioletShadow, uFogColor: shared.uFogColor,
      uColor: { value: new THREE.Color(colorHex) },
      uRamp: { value: ramp.colors }, uRampCount: { value: ramp.count },
      uRimColor: { value: new THREE.Color(opts.rimColor ?? HEX.sun) },
      uRimStrength: { value: clamp01(opts.rimStrength ?? 0) }, uRimPower: { value: 3.0 },
      uSpecColor: { value: PAL.sun.clone() },
      uSpecStrength: { value: clamp01(opts.specStrength ?? 0.2) },
      uSpecPower: { value: Math.max(opts.specPower ?? 28, 1) },
      uMap: { value: opts.map ?? WHITE_TEX }, uHasMap: { value: opts.map ? 1 : 0 },
      uOpacity: { value: clamp01(opts.opacity ?? 1) }, uAlphaTest: { value: opts.alphaTest ?? 0 },
      uUnlit: { value: opts.unlit ? 1 : 0 }, uFogEnabled: { value: (opts.fog ?? true) ? 1 : 0 },
    },
    side: opts.side ?? THREE.FrontSide,
    transparent: opts.transparent ?? false,
    depthWrite: opts.depthWrite ?? !(opts.transparent ?? false),
  });
}

/** Assign cel material + optional inverted-hull outline child (BackSide ink,
 *  constant-pixel push). Re-applying replaces the previous hull, never stacks.
 *  Stores userData.outlinePx / userData.cel for recolours. */
export function applyCel(mesh: THREE.Mesh, opts: CelOptions = {}): THREE.ShaderMaterial {
  const mat = createCelMaterial(opts);
  mesh.material = mat;
  mesh.userData.cel = mat;
  const stale: THREE.Object3D[] = [];
  for (const child of mesh.children) if (child.userData.isCelOutline) stale.push(child);
  for (const child of stale) mesh.remove(child);
  const px = opts.outlinePx ?? 0;
  mesh.userData.outlinePx = px;
  if (px > 0) {
    const outlineMat = new THREE.ShaderMaterial({
      vertexShader: VERT_OUTLINE, fragmentShader: FRAG_OUTLINE,
      uniforms: {
        uSunDir: shared.uSunDir, uTanFov: shared.uTanFov, uViewportH: shared.uViewportH,
        uOutlinePx: { value: px }, uColor: { value: PAL.ink.clone() },
        uOpacity: { value: clamp01(opts.opacity ?? 1) },
      },
      side: THREE.BackSide, transparent: opts.transparent ?? false,
      depthWrite: opts.transparent ? false : (opts.depthWrite ?? true),
    });
    let outline: THREE.Mesh;
    if (mesh instanceof THREE.InstancedMesh) {
      const inst = new THREE.InstancedMesh(mesh.geometry, outlineMat, mesh.count);
      inst.instanceMatrix = mesh.instanceMatrix; // shared: placements set after applyCel move the hull too
      inst.frustumCulled = mesh.frustumCulled;
      outline = inst;
    } else {
      outline = new THREE.Mesh(mesh.geometry, outlineMat);
      outline.frustumCulled = mesh.frustumCulled;
    }
    outline.name = mesh.name ? mesh.name + '_outline' : 'cel_outline';
    outline.userData.isCelOutline = true;
    outline.userData.skipOutline = true;
    outline.userData.cel = mat;
    outline.raycast = () => {};
    mesh.add(outline);
  }
  return mat;
}

/** Per frame: push fov/viewport so outline pixel width stays constant. */
export function updateCelGlobals(camera: THREE.PerspectiveCamera, viewportHeightPx: number, time: number): void {
  shared.uTime.value = time;
  shared.uViewportH.value = Math.max(viewportHeightPx, 1);
  shared.uTanFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  shared.uSunDir.value.copy(SUN_DIR);
}
```

Usage pattern (every part in every game):

```ts
function part(geo: BufferGeometry, hex: number, spec = 0.2, outlinePx = 2.7): Mesh {
  const m = new Mesh(geo);
  m.castShadow = true;
  applyCel(m, { color: hex, outlinePx, rimStrength: 0.4, specStrength: spec });
  return m;
}
// hero parts: part(geo, kit, 0.22, 2.7); skin: spec 0.12-0.14; glossy/shoe: spec 0.3-0.35
// textured ground/ball: applyCel(mesh, { map: canvasTex, fog: true }) — bands multiply through the map
```

Renderer setup that makes this look right: `antialias: true`,
`outputColorSpace = SRGBColorSpace`, `toneMapping = NoToneMapping`, and call
`updateCelGlobals(camera, renderer.domElement.height, t)` every frame before
render. Acne/shadow strategy: the cel bands carry the form; real shadow maps
are optional — the shipped games keep castShadow on meshes but rely on the
banded shadow wedge + blob shadows under characters.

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

## 6. Animation by code — pose system and tuned curves

No keyframe clips, no skeleton. Every frame the game computes target joint
angles from a small parameter struct, smooths them with a dt-correct
exponential approach, and writes rotations straight into the joint groups.
This is the whole animation system — copy it and any character built per
Section 5 animates correctly.

```ts
export interface PoseParams {
  speed01: number;      // 0..1 (speed / sprintSpeed)
  runPhase: number;     // stride phase radians, advanced by the caller (see cadence below)
  sprint: boolean;
  sprintBlend?: number; // 0..1 smoothed sprint ramp (damp 2.6 up / 4.2 down, 2.0 in lockout)
  charging: boolean;
  kickT: number;        // seconds since kick swing started (9 = idle)
  sliding: boolean; stunned: boolean; celebrate: boolean; hasBall: boolean;
  idleT: number;        // seconds, for sway/breath
  jumpT?: number; diveT?: number; diveDir?: number;   // GK (seconds since start, 9 = idle)
  ready?: boolean;      // GK set stance
  heldBall?: boolean;   // GK holding ball in hands
  dt?: number;
}
```

Smoothing (numbers only, no allocation per frame):

```ts
let poseDt = 1 / 60;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** dt-correct: at dt=1/60 the blend equals the legacy per-call k (0..1). */
const approach = (cur: number, target: number, k: number) =>
  cur + (target - cur) * (1 - Math.exp(-(-Math.log(1 - k) * 60) * poseDt));
// state: chargeW, slideW, stunW, celebW, ballW, jumpW, diveW, readyW (each approach(…, target, k))
// plus low-pass leg swing: sm += (target - sm) * (1 - exp(-16*dt)) so cadence changes ease, never snap.
```

### 6.1 Stride cadence (the bug that makes everything look wrong if missed)

The caller advances `runPhase` from actual ground speed so feet never skate:

```ts
// amp mirrors the thigh amplitude used inside setPose (keep them in sync!)
const amp = 0.62 * clamp01(speed / 2.5) * (1 + 0.25 * sprintBlend);
const stride = 2 * legLen * Math.sin(Math.min(amp, 1.35));   // legLen 0.82
if (stride > 0.06) runPhase += dt * Math.min(36, Math.PI * speed / stride);
```

**Cap warning:** sprint needs π·11.6/1.15 ≈ 31.7 rad/s. The original cap of 22
made feet slide backward 30% at full sprint and read as stiff gliding no
matter how good the curves were. Cap at 36 (or remove). At very low fps the
per-frame phase jump gets chunky — clamp dt to 0.05 in setPose.

### 6.2 Run / sprint cycle (tuned numbers — use exactly these)

```ts
const s = clamp01(p.speed01);
const sb = clamp01(p.sprintBlend ?? (p.sprint ? 1 : 0));
const sprintAmp = 1 + 0.25 * sb;
const phase = p.runPhase, sinP = Math.sin(phase), idleK = 1 - s;

// thighs: opposite swing, amplitude grows with speed and sprint
const thighAmp = 0.62 * clamp01(s * 4.64) * sprintAmp;
let thighLx = -sinP * thighAmp, thighRx = sinP * thighAmp;
let thighLz = -0.05 * idleK, thighRz = 0.05 * idleK;      // feet together-ish at idle

// knees: bend peaks in early swing (recovery fold), extends before strike.
// Offset 2.0 is tuned: peak fold ~0.8 rad after toe-off, straight at landing.
const bendL = Math.max(0, Math.sin(phase + 2.0));
const bendR = Math.max(0, Math.sin(phase + Math.PI + 2.0));
const kneeAmp = 0.85 + 0.55 * sb;                          // sprint: deeper knee drive
let kneeLx = (0.05 + kneeAmp * Math.pow(bendL, 1.5)) * s * sprintAmp;
let kneeRx = (0.05 + kneeAmp * Math.pow(bendR, 1.5)) * s * sprintAmp;
// (low-pass both with exp(-16*dt) as above)

// ankles: level in stance, toe flicks at toe-off (back extreme) + recovery point
let ankleLx = -(thighLx + kneeLx) * 0.5 + 0.3 * bendL * bendL * s
            + 0.45 * Math.pow(Math.max(0, -sinP), 2) * s;
let ankleRx = -(thighRx + kneeRx) * 0.5 + 0.3 * bendR * bendR * s
            + 0.45 * Math.pow(Math.max(0, sinP), 2) * s;

// arms counter-swing legs; bigger swing in sprint; elbows PUMP with phase
const shAmp = (0.55 + 0.3 * sb) * s * sprintAmp;
let shLx = sinP * shAmp, shRx = -sinP * shAmp;
const idleSway = Math.sin(p.idleT * 1.7) * 0.045 * idleK;
shLx += idleSway; shRx += idleSway * 0.7;
let shLz = 0.07 - 0.05 * sb + idleSway * 0.5;              // arms tuck in when sprinting
let shRz = -0.07 + 0.05 * sb - idleSway * 0.5;
let elbLx = -(0.45 + 0.4 * s + 0.35 * sb + 0.45 * s * Math.max(0, -sinP)); // fold as arm drives forward
let elbRx = -(0.45 + 0.4 * s + 0.35 * sb + 0.45 * s * Math.max(0, sinP));

// torso / pelvis / head
let torsoX = 0.08 + 0.22 * s + sb * 0.17 * s + 0.04 * Math.sin(2 * phase) * s
           + Math.sin(p.idleT * 1.7) * 0.012 * idleK;      // lean + per-step pulse
let torsoY = sinP * 0.07 * s;
pelvis.rotation.y = sinP * 0.14 * s;                        // hip counter-rotation
let torsoZ = sinP * 0.045 * s;
let bodyY = HIP_Y + Math.abs(sinP) * 0.05 * s * (1 + sb * 0.7) - 0.02 * s - sb * 0.02;
let headX = -torsoX * 0.55;                                 // eyes stay up while leaning
let headY = -torsoY * 0.5;
let breath = 1 + 0.028 * Math.sin(p.idleT * 1.7) * idleK;   // chest.scale (x,z) *= breath
```

### 6.3 Action poses (weights eased with `approach`, targets below)

**Charge (kick windup)** — torso coils (torsoY→0.38), right thigh back 0.70,
knee 0.95 cocked, ankle toe-down 0.45, arms counter-wound (shRx→0.65 back,
shLx→−0.55 fwd), head turns into the coil (headY→−0.30), body drops 0.05.

**Kick swing** (kickT 0→0.32 s) — smoothstep over 0.14 s from windup to
follow-through: thighRx→−1.08, knee snaps 0.95→0.02 in the first 70% of the
swing, torsoY→−0.50 uncoil, arms whip (shLx→−0.75, shRx→0.75), ankle toe
points through contact (0.35); then exponential decay `×exp(−(t−0.14)·10)`
back to the run cycle. Windup depth scales with charge held.

**Side slide tackle (canonical — use this exact pose)** — the player does NOT
fall backward. They slide on the outer hip, chest turned sideways, tackling
leg (left) speared forward at ball height, trailing leg (right) folded under:

```
bodyPitch −0.95 (recline ~55° total with roll), bodyRoll +0.55 (top toward
  character-right, right hip is the ground side), bodyY → 0.30 (hip height)
pelvis.rotation.y → 0.55 (hips twisted sideways)
torso: pitch → 0.18, yaw → −0.55 (chest faces three-quarter to the slide side),
  roll → 0.30
head: pitch counter +0.70 (stays level), yaw +0.55 (face back to travel/ball)
tackling leg (L): thigh −0.25, knee 0.03 (straight), ankle −0.55 (toe up,
  dorsiflexed, blocking foot). Foot lowest point ≈ 0.00–0.12 raised heel.
trailing leg (R): thigh −0.15, knee 2.45 (deep fold, shin flat back along the
  ground), hip abduction z −0.40, ankle −0.35 (toe pointed back continuing
  the shin). Knee joint sits ~+0.05 above ground.
support arm (R, ground side): shoulder +1.15 swung back-down, elbow −1.0,
  hand planted flush on the ground beside the hip (measured −0.045..0).
balance arm (L): shoulder −0.55 forward, elbow −0.25, shoulder z raised to
  +1.3 (arm flung up/out for counterbalance).
ball: at contact the ball squirts loose toward the extended-foot side
  (in the demo rig: from (0.18, 0.22, 0.60) to (0.55, 0.30, 1.45) over the slide).
```

Ground-contact targets measured on the shipped rig (local units, ground y=0):
pelvis lowest ≈ +0.06, support hand ≈ 0.00, extended foot ≈ 0.00–0.12,
trailing knee ≈ +0.05. Tune `bodyY` last, after the rotations, and verify
with bounding-box world-min-Y per part — never eyeball from one angle.

**GK ready** — knees bent 0.55, thighs −0.28, arms out (shLz→0.42, shRz→−0.42),
torso pitch +0.14 crouch, body −0.09, head up −0.10 counter.

**GK held ball** — both shoulders −0.95 (arms forward cradling), z ±0.28 in,
elbows −0.55, head down +0.22 to the ball at chest height.

**GK jump catch** (jumpT 0→0.55 s) — arc `sin(π·t)` lifts body +0.85, pitch
−0.18, both arms overhead (shoulder x −2.85, z ±0.32 together), elbows −0.25,
legs trail (thighR 0.45/kneeR 0.95, thighL 0.28/kneeL 0.70), head up −0.38.

**GK side dive** (diveT 0→0.5 s, dir = dive side ±1) — body roll
`dir·1.15` (horizontal), pitch −0.15, height `0.55 + sin(πt)·0.35`, arms
extended toward the ball side (shoulder x −2.2, z split by side: near arm
0.9 / far arm 1.6), legs trailing bent, head turned `dir·0.3` to the ball.

**Celebrate** — arms thrown up (shLz→2.50, shRz→−2.50 with jog bounce),
fast bounce-jog legs (sin at idleT·8), torso uprights (−0.06), head up −0.28,
body hops `HIP_Y + |sin|·0.13`.

**Stunned** (highest priority, overrides all) — prone sprawl: body pitch
+1.45 face-down, bodyY 0.18, legs splayed (thigh z ±0.42), arms sprawled
(shLx −1.15/z 0.95, shRx 0.75/z −1.15), head turned aside (0.75 yaw).

**Has ball (dribbling)** — arms out for balance (z ±0.55), swing damped
(×0.35), elbows −0.72, slight crouch, head down +0.30 watching the ball.

Rider variants (Wave/BMX) reuse the same branches with seated offsets:
thigh −0.9, knee +1.1 (boat/bike saddle), torso lean into turns
(`torsoZ` from steering), arms forward to controls (shoulder −0.7, elbow
−0.5), plus speed-reactive spray/lean layers on the vehicle group.

## 7. Backgrounds and world by code

The world is a chunky low-poly diorama ring around flat ground, all cel
materials, all scatter placement from a seeded RNG. Build order (the shipped
`buildWorld()` sections — reproduce in this order):

1. **Far snowfield** — one huge circle (r≈400) in snowMid under everything.
2. **Pitch plane** (176×116 m) with the canvas texture below, slight y offset.
3. **Glowing touchlines** — thin box/plane strips (h≈0.06) along all
   boundaries in glow blue/pink (`grassLineGlowBlue #4db8ff` /
   `grassLineGlowPink #ff7ac2` alternating), MeshBasicMaterial.
4. **Goals** — posts+crossbar cylinders (soccer scale 12 m wide × 4 m high ×
   3 m deep), white; net = planes with canvas net texture, `alphaTest 0.5`,
   DoubleSide.
5. **Snow banks** — half-buried spheres scaled (2–4, 0.6, 1) in snowLit
   along both sidelines, seeded jitter.
6. **Trees in clustered groves** (recipe below).
7. **Mountains** — big faceted cones on an ellipse ring (recipe below).
8. **Corner flags** — thin pole (h 1.6) + small triangle flag plane, team colour.
9. **Sideline banners** — posts every ~12 m with hanging colour strips
   (solid team/palette colours; painted text only if the video is about it).
10. **Floodlights** — pole h≈14, head box with 2×3 emissive lamp planes,
    glow sprite (radial canvas texture) at the head; positions 4 corners
    (±86, ±54) for a 140×80 pitch. Purely emissive — the cel shader sun does
    the lighting; floodlights are set dressing.
11. **Rocks** — dodecahedrons half-buried, rock/rockDark, random seeded
    scale/rotation, kept off the pitch and out of mountain footprints.
12. **Geometric cel clouds** — flat silhouette groups (below), drifting.

### 7.1 Sky dome (complete)

Inverted sphere r=700, `BackSide`, `depthWrite:false`, `renderOrder −10`,
`frustumCulled:false`. The mesh **follows the camera by translation every
frame** (local vertex direction is the sky direction — never rotate/scale it).
Six hard bands by direction height, sun halo rings, graphic sun disc last.
No gradients anywhere.

```glsl
varying vec3 vDir; // vertex: vDir = normalize(position);
uniform vec3 uSunDir, uZenith, uUpper, uMid, uHorizon, uBelow, uDeepBelow,
             uSunColor, uSunGlow;
void main() {
  vec3 dir = normalize(vDir);
  float y = dir.y;
  vec3 col = uDeepBelow;
  col = mix(col, uBelow,   step(-0.35, y));
  col = mix(col, uHorizon, step(-0.02, y));  // narrow pink horizon band
  col = mix(col, uMid,     step( 0.05, y));  // lilac step blue->pink
  col = mix(col, uUpper,   step( 0.19, y));
  col = mix(col, uZenith, step( 0.45, y));
  float sd = dot(dir, uSunDir);
  col = mix(col, uSunGlow, step(0.986, sd) * 0.45);  // halo rings
  col = mix(col, uSunGlow, step(0.996, sd) * 0.80);
  col = mix(col, uSunColor, step(0.9992, sd));        // flat sun disc, over everything
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

Uniforms: zenith `#4a6cb0`, upper `#6f9fd0`, mid = upper lerped 0.32 toward
horizon, horizon `#f2b8c6`, below `#8f7fb8`, deepBelow = below lerped 0.45
toward violetShadow, sun `#fff3cf`, glow `#ffcf8a`. Wave variant: zenith
`#12489e`, mid `#3d97e0`, horizon `#a8e8ff`, haze `#d9f4ff` — same shader,
different constants.

**Clouds are geometry, not shader noise** (the shader-fbm version streaked
vertically at grazing angles and was removed): each cloud is 3–5 flattened
spheres merged in a Group, two materials only — shade body (`cloudShade`)
with a smaller lit-top copy offset up (`cloudLit`) — MeshBasicMaterial
(unlit flat), slow +x drift, wrap at bounds. Silhouette first, colour second.

### 7.2 Procedural canvas textures (drawn at boot, seeded)

No image files. All textures are `CanvasTexture` from 2D canvas code with a
seeded `mulberry32` RNG. Two patterns cover almost everything:

**Pitch/ground (2048×1480 canvas mapped to metres):**

```ts
const W = 2048, H = 1480, PW = 176, PD = 116;          // plane metres
const sx = W / PW, sz = H / PD;
const X = (x: number) => (x + PW / 2) * sx;            // world -> canvas
const Y = (z: number) => (z + PD / 2) * sz;
ctx.fillStyle = '#ddd5f2'; ctx.fillRect(0, 0, W, H);   // snow base (never white)
// mowing stripes: ~2.9 m bands along X, alternating across Z, one centred z=0
ctx.fillStyle = '#bfb1e4';
for (let k = -20; k <= 20; k++) { if (k % 2) continue;
  ctx.fillRect(0, Y(k * 2.9 - 1.45), W, 2.9 * sz + 1); }
// speckle: 9000 seeded 1-3px dots, whites + violet alpha 0.10-0.12
// worn halos: radial violet gradients (alpha .20 -> 0) at centre spot and
//   both goal mouths, drawn BEFORE markings so lines stay crisp
// scuff arcs: ~170 short seeded alpha strokes clustered in wear zones
//   (centre circle, boxes, goal mouths), sparse elsewhere
// markings LAST: boundary, halfway line, centre circle+spot, penalty boxes,
//   arcs — stroked in linePurple with round joins, widths in metres via X/Y scale
```

**Ball (1024×512 equirect):** white fill; 12 large pure-ink pentagons
(r=68 px) in three latitude rows (55°/8°/−55°, 4 per row), each drawn at
cx−W/cx/cx+W so the seam tiles; bowed seam arcs outside each edge plus a
short radial tick at every vertex. Bigger-and-fewer beats small-and-many:
the ball must read at 30+ metres.

**Net:** transparent canvas, white diagonal grid lines every ~32 px,
`alphaTest: 0.5`, DoubleSide. **Blob shadow:** radial gradient canvas
(ink-violet centre → transparent), plane slightly above ground under every
character (position copied from the character each frame, offset opposite
the sun azimuth a touch). **Glow sprite:** radial white→transparent for
floodlights/sun glints. **Checker (kit fabric when needed):** 128 px canvas,
4×4 checks of two greys, repeat-wrapped, used as cel `map` with white base
colour so bands multiply through it.

### 7.3 Trees, mountains, scatter (recipes)

Seeded placement only (`mulberry32(seed)`, helpers `rng.range(a,b)` /
`rng.next()`). Keep-out rules: nothing spawns on the pitch (|x|<78 and
|z|<48), near floodlight bases, or inside mountain footprint ellipses
(inflated by 1.15×). Groves: ~26 cluster centres (outer ring rx 90–175 /
rz 66–140, plus a few just outside sidelines and behind goals), 4–9 trees
per grove with gaussian-ish jitter `(range(-1,1)+range(-1,1))/2 * spread`.

```ts
// Pine: trunk + 2-3 stacked cones, alternating pine/pineDark tiers.
const trunk = part(new CylinderGeometry(0.09, 0.13, 1.1, 8), HEX.trunk, null, 0.12, 2.2, 'trunk');
const tiers = [[1.05, 2.2, 1.9], [0.72, 1.7, 3.1]]; // [radius, height, centreY] at scale 1
for (const [r, h, y] of tiers) {
  const cone = part(new ConeGeometry(r, h, 10), HEX.pine, null, 0.14, 2.2, 'pineTier');
  cone.position.y = y; group.add(cone);
}
// optional snow tip: small white cone at the apex, 30% of trees
// Autumn: trunk + 2-3 icosphere blobs (autumn / autumnRed), no cones.
// Scale whole tree group 0.8-1.9 by distance ring. Bucket placements by
// builder (pineA/pineB/autumn/snowTips) if using InstancedMesh.

// Mountain: faceted cone (7-9 radial segments), elliptical footprint
// (scale x = elong 1.2-1.8, z = depth 0.7-1.0), rockDark body + smaller
// snowLit cone cap at apex (top ~25%). Main peaks ring r 180-260 tall
// 60-110, near peaks r 110-150 tall 25-45. Flat shading is free: the cel
// shader bands the cone facets into drawn wedges by itself.
```

Rocks/banner posts/corner flags follow the same pattern: one builder
function per prop (`part()` silhouette + cel colours), seeded placement with
keep-out checks, merged or instanced by bucket. Density sells the world —
the shipped pitch has ~150 trees, ~90 rocks, continuous snow banks; sparse
scatter reads as empty grey, dense scatter reads as a diorama.

### 7.4 Lighting and camera (video setup)

- **Light**: one direction only, baked into the shader (`SUN_DIR`, elevation
  24°, azimuth (−0.55, 0, −0.35) normalised-horizontal). No THREE lights are
  needed for cel meshes; add a soft ambient/hemisphere only if you mix in
  MeshStandardMaterial props (they will fight the bands — avoid).
- **Renderer**: `antialias: true`, `outputColorSpace = SRGBColorSpace`,
  `toneMapping = NoToneMapping`, pixelRatio ≤ 2. Call
  `updateCelGlobals(camera, canvas.height, t)` per frame.
- **Chase camera** (gameplay): pivot = player pos + (0, 1.6, 0); yaw/pitch
  from pointer-lock mouse delta (sensitivity 0.0022, spike clamp |Δ|>200
  ignored); constant distance 6; pitch clamp −35°…+60°; position-only damp
  `1−exp(−25·dt)`; never below y=0.5. Movement is camera-yaw-relative:
  forward `(−sin yaw, 0, −cos yaw)`, right `(cos yaw, 0, −sin yaw)`.
- **Video cameras**: slow orbit (turntable) for character showcases;
  fixed side/three-quarter for action poses (see the `?view=side&t=…`
  frozen-pose trick in Section 8); broadcast = elevated side tracking shot.
  Lock the camera for pose stills; move it slowly for video.

## 8. Making videos in this style (render recipe)

1. **Scene**: one HTML page, Three.js (pinned version, e.g. 0.185.x), module
   script. Import the Section 4 shader + Section 3 palette verbatim.
2. **Determinism**: fixed-step simulation (120 Hz physics if moving bodies,
   else pose time `t` fed directly), seeded RNG, no wall-clock in animation.
   A pose at time `t` must be identical every run — this is what makes
   frame-sequence capture possible.
3. **Frozen-pose stills**: support `?t=<seconds>&view=<name>` URL params —
   when `t` is present, pose(t) uses it instead of the clock and the camera
   uses the named fixed view. Instant, reproducible hero frames.
4. **Frame capture**: drive headless Chromium (Playwright, swiftshader GL),
   step the timeline frame by frame (30 or 60 fps), screenshot each frame
   at 1280×720 or 1920×1080, deviceScaleFactor 1–2 for crisp outlines
   (outline width is in device pixels — pick one and keep it).
5. **Encode**: `ffmpeg -framerate 30 -i frame%04d.png -c:v libx264
   -pix_fmt yuv420p -crf 16 out.mp4`. No post grade — the posterised look is
   finished in-shader; grading would only soften the bands.
6. **Motion grammar for video**: anticipation (charge windup) → action
   (kick/slide/dive) → follow-through with decay → settle. Ease pose weights
   with the Section 6 `approach()` (k 0.16–0.45 by action), never hard cuts.
   Hold hero poses 0.3–0.6 s. Camera moves slower than the action.

Minimal starter scene (complete skeleton — extend with Sections 5–7):

```ts
import * as THREE from 'three';
import { applyCel, updateCelGlobals } from './celMaterial'; // Section 4
import { HEX, PAL } from './palette';                        // Section 3

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 900);
// ... sky dome (Section 7.1) follows camera.position each frame ...
// ... ground plane with canvas texture, character rig (Section 5) ...
const clock = new THREE.Clock();
function frame() {
  const t = clock.getElapsedTime();
  setPose(poseAt(t));                       // Section 6 curves
  const a = t * 0.35;                       // slow turntable for showcases
  camera.position.set(Math.sin(a) * 3.1, 1.5, Math.cos(a) * 3.1);
  camera.lookAt(0, 0.95, 0);
  sky.position.copy(camera.position);
  updateCelGlobals(camera, renderer.domElement.height, t);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
```

## 9. Do / Don't checklist

**Do**
- Posterise everything: bands, sky, fog, specular, rim — hard `step()`s with
  `fwidth` AA only.
- Keep every mesh outlined (heroes 2.4–2.7 px, props ~2.2 px, eyes 1.0–1.2 px)
  and verify outline width at the actual delivery resolution.
- Put shadow hue into violet/palette shadow tones at matched luminance.
- Derive feet/ground contact from limb lengths; measure world-min-Y per part
  for slides and dives instead of eyeballing.
- Match run cadence to ground speed (`π·speed/stride`, no low cap) — skating
  feet are the #1 stiffness tell.
- Phase-offset the joints: knee fold peaks mid-swing, toes flick at toe-off,
  elbows fold as arms drive forward. Straight constant bends = mannequin.
- Scatter with seeded RNG + keep-out rules; cluster, don't sprinkle evenly.
- One sun direction for the whole world (shader uniform), long dusk shadows.

**Don't**
- No PBR/standard materials mixed into hero shots (bands will clash), no
  gradients, no pure-black shadows or outlines, no smooth fog.
- No `convertSRGBToLinear` on top of `new Color(hex)` (double-decode crush).
- No floating appendages: every part needs a socket (a joint ball, an overlap
  embed, or a cuff/hem ring hiding the seam).
- No camera-facing tricks for volume (flat cards for bodies) — the multi-angle
  test will catch a collapsing silhouette; forms must hold from ≥2 angles.
- No per-frame allocations in pose code and no wall-clock/random in animation
  if you intend to capture frames.
