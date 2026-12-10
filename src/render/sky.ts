/**
 * Dusk sky dome — inverted sphere (r=700) with a fully stepped shader: six
 * hard horizontal bands by direction height, a sun disc + halo drawn with
 * step() rings toward SUN_DIR, and two layers of flat cel clouds (fbm value
 * noise, hard coverage thresholds, lit core / shaded underside). No gradients
 * anywhere; every transition is a posterised step.
 *
 * Usage: the mesh is meant to follow the camera (main copies camera position
 * onto it each frame). The shader therefore uses the LOCAL normalised vertex
 * direction as the world direction — translation does not affect it, and the
 * mesh must not be rotated/scaled by the caller.
 */

import * as THREE from 'three';
import { PAL, SUN_DIR } from './palette';

const VERT = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uUpper;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uBelow;
uniform vec3 uDeepBelow;
uniform vec3 uSunColor;
uniform vec3 uSunGlow;
uniform vec3 uCloudLit;
uniform vec3 uCloudMid;
uniform vec3 uCloudShade;

varying vec3 vDir;

// Deterministic value-noise hash (no textures, no time) + 4-octave fbm.
float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    amp *= 0.5;
  }
  return v;
}

// One flat cloud layer: elongated horizontal strata (noise x compressed so
// features stretch sideways, y stretched so they stay flat). The body is the
// flat violet shade (underside); the lit top is the rim found by re-sampling
// toward up-sky (toward the projection origin = higher elevation). Hard
// steps only -- sparsity comes from the high threshold, not soft alpha.
vec3 cloudLayer(vec3 col, vec2 p, float thresh, float strength) {
  vec2 q = vec2(p.x * 0.35, p.y * 1.55);
  float n = fbm(q);
  float body = step(thresh, n);
  if (body < 0.5) return col;
  vec2 up2 = vec2(0.0, -1.0);
  float pl = length(p);
  if (pl > 0.0001) up2 = -p / pl;
  vec2 pTop = p + up2 * 0.18;
  float nTop = fbm(vec2(pTop.x * 0.35, pTop.y * 1.55));
  float topRim = body * (1.0 - step(thresh, nTop));
  vec3 layered = mix(col, uCloudShade, body);
  layered = mix(layered, uCloudLit, topRim);
  return mix(col, layered, strength);
}

void main() {
  vec3 dir = normalize(vDir);
  float y = dir.y;

  // Six hard horizontal bands (direction height), top to bottom.
  vec3 col = uDeepBelow;
  col = mix(col, uBelow, step(-0.35, y));
  // Narrow peach horizon band (0.07 tall in dir.y, was 0.12) so the sky
  // separates in value from peaks and pitch below it.
  col = mix(col, uHorizon, step(-0.02, y));
  col = mix(col, uMid, step(0.05, y));
  col = mix(col, uUpper, step(0.19, y));
  col = mix(col, uZenith, step(0.45, y));

  // Sun halo: two hard rings, then the disc (drawn last, over clouds).
  float sd = dot(dir, uSunDir);
  col = mix(col, uSunGlow, step(0.986, sd) * 0.45);
  col = mix(col, uSunGlow, step(0.996, sd) * 0.80);

  // Clouds are geometric flat silhouettes in the world (world.ts §12) —
  // shader fbm rim-sampling streaked vertically at grazing angles.
  // Sun disc on top of everything — a flat emblem, intentionally graphic.
  col = mix(col, uSunColor, step(0.9992, sd));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uZenith: { value: PAL.skyZenith.clone() },
      uUpper: { value: PAL.skyUpper.clone() },
      // Pale lilac step between upper blue and the pink horizon band.
      uMid: { value: PAL.skyUpper.clone().lerp(PAL.skyHorizon, 0.32) },
      uHorizon: { value: PAL.skyHorizon.clone() },
      uBelow: { value: PAL.skyBelow.clone() },
      uDeepBelow: { value: PAL.skyBelow.clone().lerp(PAL.violetShadow, 0.45) },
      uSunColor: { value: PAL.sun.clone() },
      uSunGlow: { value: PAL.sunGlow.clone() },
      uCloudLit: { value: PAL.cloudLit.clone() },
      uCloudMid: { value: PAL.cloudMid.clone() },
      uCloudShade: { value: PAL.cloudShade.clone() },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 16), mat);
  mesh.name = 'sky';
  // The dome follows the camera by translation; never cull it by its own
  // (camera-centred) bounds, and draw it behind opaque geometry via depth.
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}
