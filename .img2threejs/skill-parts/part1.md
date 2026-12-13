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
