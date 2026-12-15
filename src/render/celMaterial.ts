/**
 * Cel material factory — the one material every solid surface in INK STRIKER
 * is built from. Custom ShaderMaterial (GLSL1 style, three converts it for
 * WebGL2), ending each fragment with tonemapping + colorspace includes.
 *
 * Look:
 *  - 4 hard ramp bands on half-lambert NdotL, edges anti-aliased with fwidth.
 *    Thresholds are tuned against the 24-degree dusk sun so the flat pitch
 *    (band 2) sits below faces that turn into the key light (band 3): that
 *    value step is what lifts characters off the snow.
 *  - white/snow-family bases use an authored violet→snow→cream ramp; coloured
 *    bases keep their chroma on the lit side and pull their shadow bands into
 *    violetShadow (never to grey/black)
 *  - banded specular (hard core + soft shoulder on pow(NdotH))
 *  - two-tone stepped fresnel rim: warm sun-side edge (rimColor) and cool
 *    sky-side edge (rimCoolColor), plus a small cool sky fill on up-facing
 *    surfaces
 *  - quantised 4-plateau fog by camera distance (near 35, far 260;
 *    strengths 0 / 0.22 / 0.50 / 0.82 toward skyHorizon) — stacked-paper depth
 *
 * Instancing: the vertex shader guards instanceMatrix with USE_INSTANCING for
 * both the main pass and the outline hull, so a material works unchanged on
 * Mesh and InstancedMesh. Camera position comes from three's built-in
 * cameraPosition uniform in the fragment shader.
 *
 * Usage is deliberately trivial:
 *   applyCel(mesh, { color: HEX.teamBlue, outlinePx: 2.4, rimStrength: 0.5 });
 *   applyCel(pitchMesh, { map: makePitchTexture(), fog: true });
 *   createCelMaterial({ color: HEX.pine, unlit: true });
 *
 * Ramp option: either explicit band colours shadow->lit as hex numbers
 * (3 or 4 entries, taken from HEX/PAL authoring), or scalar multipliers
 * 0..1 of the base color (auto-detected when every entry is <= 1; each
 * multiplier is floored so a band can never crush to black). With no ramp,
 * bands are derived from the base color, leaning toward violetShadow.
 */

import * as THREE from 'three';
import { HEX, PAL, SUN_DIR } from './palette';

export interface CelOptions {
  color?: number;
  ramp?: number[];
  outlinePx?: number;
  rimStrength?: number;
  rimColor?: number;
  /** Cool sky-side rim colour (paired with the warm sun-side rimColor). */
  rimCoolColor?: number;
  /** Fresnel exponent for the stepped rim; lower = wider edge. Default 3.0. */
  rimPower?: number;
  specStrength?: number;
  specPower?: number;
  map?: THREE.Texture | null;
  fog?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  unlit?: boolean;
  alphaTest?: number;
  depthWrite?: boolean;
}

// ── Shared uniforms (one object per name, referenced by every material) ──────
const shared = {
  uSunDir: { value: SUN_DIR.clone() },
  uTanFov: { value: Math.tan(THREE.MathUtils.degToRad(29)) },
  uViewportH: { value: 800 },
  uTime: { value: 0 },
  uVioletShadow: { value: PAL.violetShadow.clone() },
  uFogColor: { value: PAL.skyHorizon.clone() },
};

/** 1x1 white texture bound when a material has no map (keeps the sampler valid). */
const WHITE_TEX = ((): THREE.Texture => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
})();

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * sRGB-space saturation / luma of an authored hex colour. Used only to pick
 * the ramp family: near-neutral bright bases (white, snow, paper...) ride the
 * authored snow ramp, everything else gets the chroma-preserving colour ramp.
 */
function rampFamily(hex: number): { neutral: boolean; luma: number } {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const sat = mx > 0 ? (mx - mn) / mx : 0;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { neutral: sat < 0.3 && luma > 0.62, luma };
}

/**
 * Build the 4-entry band ladder (deep shadow -> shadow -> lit -> key) plus
 * the count actually used. Entry colors are linear-working-space THREE.Color
 * (plain new Color(hex)).
 *
 * The thresholds in the shader (0.44 / 0.62 / 0.80) sit on half-lambert:
 *   0.44 -> NdotL -0.12 (surfaces turned away from the sun)
 *   0.62 -> NdotL  0.24 (shadow side -> lit side)
 *   0.80 -> NdotL  0.60 (lit -> warm key highlight)
 * The flat pitch / snowfield (NdotL ~0.41, band 2) therefore sits one step
 * below a sun-facing character face (band 3), which is the value separation
 * the old ramp lacked. Band 1 is a readable half-shadow, band 0 the deep
 * chromatic wedge.
 */
function buildRamp(baseHex: number, rampOpt: number[] | undefined): { colors: THREE.Color[]; count: number } {
  const base = new THREE.Color(baseHex);
  const violet = PAL.violetShadow;
  const sun = PAL.sun;
  const { neutral, luma } = rampFamily(baseHex);
  const derived = (): THREE.Color[] => {
    if (neutral) {
      // Authored snow/white ladder: deep violet → violet → lit snow → warm key.
      // Band 2 multiplies the base by snowLitSoft: a mapped surface (the pitch
      // texture, ball) and a flat snow colour (snowMid far field) stay matched
      // because snowMid was chosen to equal the pitch texture's base snow.
      return [
        PAL.snowDeep.clone(),
        PAL.snowShade.clone(),
        base.clone().multiply(PAL.snowLitSoft),
        PAL.snowHighlight.clone(),
      ];
    }
    // Coloured surfaces: keep chroma when lit, push shadow into violet.
    // Light lift toward the warm sun is scaled by base luma so dark colours
    // (ink, hair, deep blue) keep their hue instead of going muddy brown.
    const warm = Math.min(1, luma * 2.5);
    const b0 = base.clone().lerp(violet, 0.62).multiplyScalar(0.40).add(violet.clone().multiplyScalar(0.12));
    const b1 = base.clone().lerp(violet, 0.34).multiplyScalar(0.62);
    const b2 = base.clone().multiplyScalar(0.94).lerp(sun, 0.02 * warm);
    const b3 = base.clone().multiplyScalar(1.12).lerp(sun, 0.05 * warm);
    return [b0, b1, b2, b3];
  };

  if (!rampOpt || rampOpt.length === 0) return { colors: derived(), count: 4 };

  // Scalar-multiplier form: every entry in 0..1 (hex colours are >> 1).
  const isMultiplier = rampOpt.every((v) => v <= 1 && v >= 0);
  if (isMultiplier) {
    const cols = derived().map((c, i) => {
      const m = rampOpt[Math.min(i, rampOpt.length - 1)] ?? 1;
      return base.clone().multiplyScalar(Math.max(m, 0.14));
    });
    return { colors: cols, count: Math.min(Math.max(rampOpt.length, 1), 4) };
  }

  // Explicit hex bands, shadow -> lit.
  const hexes = rampOpt.slice(0, 4);
  const cols = hexes.map((h) => new THREE.Color(h));
  const d = derived();
  while (cols.length < 4) {
    // Pad missing bands: darker derived shades at the front, a sun-warmed
    // copy of the last supplied band at the top.
    if (cols.length < 3) cols.unshift(d[cols.length].clone());
    else cols.push(cols[cols.length - 1].clone().lerp(PAL.sun, 0.35));
  }
  return { colors: cols, count: Math.min(Math.max(hexes.length, 1), 4) };
}

// ── Shaders ───────────────────────────────────────────────────────────────────

const VERT_MAIN = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec2 vUv;

#ifdef USE_SKINNING
uniform mat4 bindMatrix;
uniform mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;
mat4 getBoneMatrix(const in float i) {
  int size = textureSize(boneTexture, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  vec4 v1 = texelFetch(boneTexture, ivec2(x, y), 0);
  vec4 v2 = texelFetch(boneTexture, ivec2(x + 1, y), 0);
  vec4 v3 = texelFetch(boneTexture, ivec2(x + 2, y), 0);
  vec4 v4 = texelFetch(boneTexture, ivec2(x + 3, y), 0);
  return mat4(v1, v2, v3, v4);
}
#endif

void main() {
  vUv = uv;
  vec4 transformed = vec4(position, 1.0);
  vec3 objNormal = normal;

  #ifdef USE_SKINNING
    mat4 boneMatX = getBoneMatrix(skinIndex.x);
    mat4 boneMatY = getBoneMatrix(skinIndex.y);
    mat4 boneMatZ = getBoneMatrix(skinIndex.z);
    mat4 boneMatW = getBoneMatrix(skinIndex.w);
    vec4 skinVertex = bindMatrix * transformed;
    vec4 skinned = vec4(0.0);
    skinned += boneMatX * skinVertex * skinWeight.x;
    skinned += boneMatY * skinVertex * skinWeight.y;
    skinned += boneMatZ * skinVertex * skinWeight.z;
    skinned += boneMatW * skinVertex * skinWeight.w;
    transformed = bindMatrixInverse * skinned;
    mat4 skinMatrix = mat4(0.0);
    skinMatrix += skinWeight.x * boneMatX;
    skinMatrix += skinWeight.y * boneMatY;
    skinMatrix += skinWeight.z * boneMatZ;
    skinMatrix += skinWeight.w * boneMatW;
    skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
    objNormal = vec4(skinMatrix * vec4(objNormal, 0.0)).xyz;
  #endif
  vec4 worldPos = transformed;
  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
    objNormal = mat3(instanceMatrix) * objNormal;
  #endif
  worldPos = modelMatrix * worldPos;
  vWorldPos = worldPos.xyz;
  vNormalW = normalize(mat3(modelMatrix) * objNormal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const FRAG_MAIN = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uRamp[4];
uniform int uRampCount;
uniform vec3 uSunDir;
uniform vec3 uVioletShadow;
uniform vec3 uFogColor;
uniform vec3 uRimColor;
uniform vec3 uRimCoolColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform vec3 uSpecColor;
uniform float uSpecStrength;
uniform float uSpecPower;
uniform sampler2D uMap;
uniform float uHasMap;
uniform float uOpacity;
uniform float uAlphaTest;
uniform float uUnlit;
uniform float uFogEnabled;

varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec2 vUv;

float celLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec3 texRgb = vec3(1.0);
  float texA = 1.0;
  if (uHasMap > 0.5) {
    vec4 tx = texture2D(uMap, vUv);
    texRgb = tx.rgb;
    texA = tx.a;
  }
  float alpha = uOpacity * texA;
  if (uAlphaTest > 0.001 && alpha < uAlphaTest) discard;

  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 lit = uColor;

  if (uUnlit < 0.5) {
    // Half-lambert key light: terminator sits just past geometric so the
    // shadow reads as a drawn wedge. Thresholds are tuned to the 24-degree
    // dusk sun: the flat pitch (~0.70) lands in band 2, while faces that turn
    // toward the sun (~0.75-0.95) reach band 3 — the value step that lifts
    // characters off the snow. Faces turned away (~0.25) drop to band 0.
    float nl = dot(N, uSunDir);
    float ndl = nl * 0.5 + 0.5;
    float aa = max(fwidth(ndl), 0.0015);

    float t1; float t2; float t3;
    if (uRampCount >= 4) { t1 = 0.44; t2 = 0.62; t3 = 0.80; }
    else { t1 = 0.44; t2 = 0.68; t3 = 2.0; }

    vec3 band = uRamp[0];
    band = mix(band, uRamp[1], smoothstep(t1 - aa, t1 + aa, ndl));
    band = mix(band, uRamp[2], smoothstep(t2 - aa, t2 + aa, ndl));
    if (uRampCount >= 4) band = mix(band, uRamp[3], smoothstep(t3 - aa, t3 + aa, ndl));

    // Chromatic shadow: lean the dark band toward violetShadow at the
    // band's own luminance, so shadow shifts hue instead of crushing.
    float shAmt = 1.0 - smoothstep(t1 - aa, t1 + aa, ndl);
    float bl = max(celLuma(band), 0.001);
    float vl = max(celLuma(uVioletShadow), 0.001);
    band = mix(band, uVioletShadow * (bl / vl), shAmt * 0.34);

    lit = band * texRgb;

    // Banded specular: a crisp drawn highlight (hard core + soft shoulder on
    // pow(NdotH)). The 1.55 gain keeps a 0.2 kit/boot spot readable against
    // the snow; the ball's 0.5 saturates at a clean warm core.
    if (uSpecStrength > 0.001) {
      vec3 H = normalize(uSunDir + V);
      float sp = pow(max(dot(N, H), 0.0), max(uSpecPower, 1.0));
      float saa = max(fwidth(sp), 0.0025);
      float core = smoothstep(0.42 - saa, 0.42 + saa, sp);
      float shoulder = smoothstep(0.13 - saa, 0.13 + saa, sp) * 0.28;
      lit += uSpecColor * (uSpecStrength * 1.55) * clamp(core + shoulder, 0.0, 1.15);
    }

    // Two-tone stepped fresnel rim. The hard fresnel band marks the
    // silhouette; it turns warm where the edge catches the sun and cool on
    // the shadow side, so a character carries a cream edge on the lit turn
    // and a periwinkle edge on the dark one. The two rim colours are
    // pre-scaled at material creation (warm 1.45x, cool 0.85x) so the
    // per-pixel path is one fresnel band + one linear sun-edge blend.
    if (uRimStrength > 0.001) {
      float fres = 1.0 - clamp(dot(N, V), 0.0, 1.0);
      float rp = pow(fres, uRimPower);
      float raa = max(fwidth(rp), 0.0025);
      float rimBand = smoothstep(0.40 - raa, 0.40 + raa, rp);
      float sunEdge = clamp(nl * 1.8 + 0.05, 0.0, 1.0);
      float rim = rimBand * uRimStrength;
      lit += uRimColor * (rim * sunEdge);
      lit += uRimCoolColor * (rim * (1.0 - sunEdge));
    }
  } else {
    lit = uColor * texRgb;
  }

  // Quantised fog: four flat plateaus by camera distance. Plateau 0 is
  // exactly zero so nothing near the lens gets hazed. The fog colour warms
  // slightly on the sun side of the view.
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
}
`;

const VERT_OUTLINE = /* glsl */ `
uniform float uOutlinePx;
uniform float uTanFov;
uniform float uViewportH;

#ifdef USE_SKINNING
uniform mat4 bindMatrix;
uniform mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;
mat4 getBoneMatrix(const in float i) {
  int size = textureSize(boneTexture, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  vec4 v1 = texelFetch(boneTexture, ivec2(x, y), 0);
  vec4 v2 = texelFetch(boneTexture, ivec2(x + 1, y), 0);
  vec4 v3 = texelFetch(boneTexture, ivec2(x + 2, y), 0);
  vec4 v4 = texelFetch(boneTexture, ivec2(x + 3, y), 0);
  return mat4(v1, v2, v3, v4);
}
#endif

void main() {
  vec4 transformed = vec4(position, 1.0);
  vec3 objNormal = normal;

  #ifdef USE_SKINNING
    mat4 boneMatX = getBoneMatrix(skinIndex.x);
    mat4 boneMatY = getBoneMatrix(skinIndex.y);
    mat4 boneMatZ = getBoneMatrix(skinIndex.z);
    mat4 boneMatW = getBoneMatrix(skinIndex.w);
    vec4 skinVertex = bindMatrix * transformed;
    vec4 skinned = vec4(0.0);
    skinned += boneMatX * skinVertex * skinWeight.x;
    skinned += boneMatY * skinVertex * skinWeight.y;
    skinned += boneMatZ * skinVertex * skinWeight.z;
    skinned += boneMatW * skinVertex * skinWeight.w;
    transformed = bindMatrixInverse * skinned;
    mat4 skinMatrix = mat4(0.0);
    skinMatrix += skinWeight.x * boneMatX;
    skinMatrix += skinWeight.y * boneMatY;
    skinMatrix += skinWeight.z * boneMatZ;
    skinMatrix += skinWeight.w * boneMatW;
    skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
    objNormal = vec4(skinMatrix * vec4(objNormal, 0.0)).xyz;
  #endif
  vec4 worldPos = transformed;
  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
    objNormal = mat3(instanceMatrix) * objNormal;
  #endif
  worldPos = modelMatrix * worldPos;
  vec3 worldNormal = normalize(mat3(modelMatrix) * objNormal);
  vec4 mvPosition = viewMatrix * worldPos;
  float depth = max(-mvPosition.z, 0.001);
  float unitsPerPixel = 2.0 * depth * uTanFov / max(uViewportH, 1.0);
  vec3 displaced = worldPos.xyz + worldNormal * (uOutlinePx * unitsPerPixel);
  gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
}
`;

const FRAG_OUTLINE = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;

void main() {
  gl_FragColor = vec4(uColor, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ── Factory ───────────────────────────────────────────────────────────────────

/**
 * Recolour an existing cel material in place.
 *
 * The bands are baked into `uRamp` when the material is created (see
 * buildRamp), so setting only `uColor` would keep the old shading — a team kit
 * would stay the previous colour in shadow. This rebuilds the ramp from the new
 * hex as well, which is what a live kit change needs.
 *
 * Only for materials this module created with derived bands; a material built
 * with an explicit `ramp` should be recreated instead.
 */
export function setCelColor(mat: THREE.ShaderMaterial, hex: number): void {
  const u = mat.uniforms;
  const base = u['uColor']?.value as THREE.Color | undefined;
  if (!base) return;
  base.setHex(hex);
  const ramp = buildRamp(hex, undefined);
  const slot = u['uRamp']?.value as THREE.Color[] | undefined;
  if (Array.isArray(slot)) {
    for (let i = 0; i < slot.length; i++) {
      const src = ramp.colors[i];
      if (src) slot[i]!.copy(src);
    }
  }
  if (u['uRampCount']) u['uRampCount'].value = ramp.count;
}

export function createCelMaterial(opts: CelOptions = {}): THREE.ShaderMaterial {
  const colorHex = opts.color ?? HEX.white;
  const base = new THREE.Color(colorHex);
  const ramp = buildRamp(colorHex, opts.ramp);

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT_MAIN,
    fragmentShader: FRAG_MAIN,
    uniforms: {
      uSunDir: shared.uSunDir,
      uVioletShadow: shared.uVioletShadow,
      uFogColor: shared.uFogColor,
      uColor: { value: base },
      uRamp: { value: ramp.colors },
      uRampCount: { value: ramp.count },
      // Warm / cool rim colours carry their gains here (1.45x sun-side,
      // 0.85x sky-side) so the fragment shader only blends two pre-scaled
      // colours; option values stay in the documented 0..1 colour space.
      uRimColor: { value: new THREE.Color(opts.rimColor ?? HEX.sun).multiplyScalar(1.45) },
      uRimCoolColor: { value: new THREE.Color(opts.rimCoolColor ?? HEX.rimCool).multiplyScalar(0.85) },
      uRimStrength: { value: clamp01(opts.rimStrength ?? 0) },
      uRimPower: { value: Math.max(opts.rimPower ?? 3.0, 0.5) },
      uSpecColor: { value: PAL.sun.clone() },
      uSpecStrength: { value: clamp01(opts.specStrength ?? 0.2) },
      uSpecPower: { value: Math.max(opts.specPower ?? 28, 1) },
      uMap: { value: opts.map ?? WHITE_TEX },
      uHasMap: { value: opts.map ? 1 : 0 },
      uOpacity: { value: clamp01(opts.opacity ?? 1) },
      uAlphaTest: { value: opts.alphaTest ?? 0 },
      uUnlit: { value: opts.unlit ? 1 : 0 },
      uFogEnabled: { value: (opts.fog ?? true) ? 1 : 0 },
    },
    side: opts.side ?? THREE.FrontSide,
    transparent: opts.transparent ?? false,
    depthWrite: opts.depthWrite ?? !(opts.transparent ?? false),
  });
  return mat;
}

function createOutlineMaterial(outlinePx: number, opts: CelOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT_OUTLINE,
    fragmentShader: FRAG_OUTLINE,
    uniforms: {
      uTanFov: shared.uTanFov,
      uViewportH: shared.uViewportH,
      uOutlinePx: { value: Math.max(outlinePx, 0) },
      uColor: { value: PAL.ink.clone() },
      uOpacity: { value: clamp01(opts.opacity ?? 1) },
    },
    side: THREE.BackSide,
    transparent: opts.transparent ?? false,
    depthWrite: opts.transparent ? false : (opts.depthWrite ?? true),
  });
}

/**
 * Assign the cel material to a mesh and, when outlinePx > 0, add an inverted
 * hull outline child sharing the same geometry (BackSide, ink, pushed along
 * the normal by a constant screen-pixel width). Re-applying replaces any
 * previous outline child. Returns the main material.
 *
 * userData: the mesh gets `userData.cel` = main material; the outline child
 * gets `userData.skipOutline = true` (so traversals/raycast code can ignore
 * it) and its raycast is disabled.
 */
export function applyCel(mesh: THREE.Mesh, opts: CelOptions = {}): THREE.ShaderMaterial {
  const mat = createCelMaterial(opts);
  mesh.material = mat;
  mesh.userData.cel = mat;

  // Remove a previous outline child (re-apply must not stack hulls).
  const stale: THREE.Object3D[] = [];
  for (const child of mesh.children) {
    if (child.userData.isCelOutline) stale.push(child);
  }
  for (const child of stale) mesh.remove(child);

  const px = opts.outlinePx ?? 0;
  mesh.userData.outlinePx = px;
  if (px > 0) {
    const outlineMat = createOutlineMaterial(px, opts);
    let outline: THREE.Mesh;
    if (mesh instanceof THREE.InstancedMesh) {
      const inst = new THREE.InstancedMesh(mesh.geometry, outlineMat, mesh.count);
      inst.instanceMatrix = mesh.instanceMatrix; // SHARE attribute: placements set after applyCel must move the hull too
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

/**
 * Per-frame global update: sun direction, outline pixel scale and time.
 * Camera position is read from three's built-in cameraPosition in shaders,
 * so only fov / viewport height / time need pushing here.
 */
export function updateCelGlobals(camera: THREE.PerspectiveCamera, viewportHeightPx: number, time: number): void {
  shared.uTime.value = time;
  shared.uViewportH.value = Math.max(viewportHeightPx, 1);
  shared.uTanFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  shared.uSunDir.value.copy(SUN_DIR);
}
