/**
 * INK STRIKER — falling snow (weather).
 *
 * A self-contained snowfall system: one THREE.Points draw call, 2,000 soft
 * round flakes in a 40 x 24 x 40 m box that follows the camera (horizontally
 * and vertically) and wraps flakes around its edges, so the fall is endless
 * from any camera position (chase, broadcast, top-down, menu orbit).
 *
 * Rendering: a single canvas radial-gradient sprite (soft round dot, white
 * core -> transparent edge) on a tiny custom point shader so each flake can
 * carry its own size, alpha, colour (soft white with a faint blue tint) and
 * gentle flutter. Proofed against the cel look: soft, translucent, slightly
 * blue-white — never hard additive sparkles. Points draw after opaque world
 * geometry (depth-tested, depth-write off) so flakes behind the stands ridge
 * are occluded and flakes in the air sit in front of players and the ball.
 *
 * Performance: one geometry, one material, one draw call; the update loop
 * writes into pre-allocated Float32Arrays and allocates nothing per frame.
 *
 * Wiring (done by main.ts):
 *   const weather = createWeather(); scene.add(weather.group);
 *   ... inside renderFrame, before renderer.render: weather.update(dt, camera);
 */

import * as THREE from 'three';

export interface WeatherOptions {
  /** Number of flakes (default 2000). */
  count?: number;
  /** Half-width / half-depth of the camera-following box in metres (default 20, 20). */
  halfW?: number;
  halfD?: number;
  /** Vertical span of the box: from camera.y - yLow to camera.y + (spanY - yLow). */
  spanY?: number;
  yLow?: number;
}

const _FALL_MIN = 0.95;
const _FALL_MAX = 2.35;
const WIND_X = 0.42;
const WIND_Z = 0.16;

/** Seeded mulberry32 — deterministic flake layout, no dependency on the game RNG. */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Soft round flake sprite: bright core, feathered rim, transparent outside. */
export function makeSnowSpriteTexture(): THREE.CanvasTexture {
  const S = 64;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('weather: 2D canvas unavailable for snow sprite');
  ctx.clearRect(0, 0, S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.36, 'rgba(255,255,255,0.94)');
  g.addColorStop(0.68, 'rgba(255,255,255,0.46)');
  g.addColorStop(0.88, 'rgba(255,255,255,0.12)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(canvas);
  tex.name = 'snow-flake-sprite';
  tex.colorSpace = THREE.NoColorSpace; // alpha-only sprite; RGB is pure white
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const SNOW_VERT = /* glsl */ `
uniform float uHeightPx;
uniform float uTime;
attribute float aSize;
attribute float aAlpha;
attribute float aPhase;
attribute vec3 aColor;

varying vec3 vColor;
varying float vAlpha;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = max(-mv.z, 0.05);
  gl_Position = projectionMatrix * mv;

  // World-metre size -> device pixels (the same perspective rule as
  // THREE.Points sizeAttenuation), per flake, floored at ~1.6 px so far
  // flakes stay visible and capped so a flake at the lens never fills the view.
  float px = aSize * uHeightPx * 0.5 / dist;
  gl_PointSize = clamp(px, 1.9, uHeightPx * 0.030);

  // Slow flutter (two-step-free, gentle) + fade right at the lens.
  float flutter = 0.88 + 0.12 * sin(uTime * (1.6 + aPhase * 1.8) + aPhase * 37.0);
  float nearFade = smoothstep(0.40, 1.50, dist);
  vAlpha = aAlpha * flutter * nearFade;
  vColor = aColor;
}
`;

const SNOW_FRAG = /* glsl */ `
uniform sampler2D uMap;

varying vec3 vColor;
varying float vAlpha;

void main() {
  float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
  if (a < 0.012) discard;
  gl_FragColor = vec4(vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Snowfall {
  /** Add this to the scene (contains the single Points mesh). */
  readonly group: THREE.Group;
  /** The one and only draw call. */
  readonly mesh: THREE.Points;

  private readonly mat: THREE.ShaderMaterial;
  private readonly geo: THREE.BufferGeometry;
  private readonly attr: THREE.BufferAttribute;
  private readonly sprite: THREE.CanvasTexture;

  // Per-flake state, allocated once (no per-frame allocations).
  private readonly pos: Float32Array;
  private readonly fall: Float32Array;
  private readonly swayAmp: Float32Array;
  private readonly swayFreq: Float32Array;
  private readonly phase: Float32Array;

  private readonly count: number;
  private readonly halfW: number;
  private readonly halfD: number;
  private readonly spanY: number;
  private readonly yLow: number;
  private time = 0;

  constructor(opts: WeatherOptions = {}) {
    this.count = Math.max(1, Math.min(4096, Math.floor(opts.count ?? 2000)));
    this.halfW = opts.halfW ?? 20;
    this.halfD = opts.halfD ?? 20;
    this.spanY = opts.spanY ?? 24;
    this.yLow = opts.yLow ?? 8; // box runs camera.y-8 .. camera.y+16

    const n = this.count;
    const rand = mulberry32(0x5eed5f0a);

    const pos = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const alpha = new Float32Array(n);
    const phase = new Float32Array(n);
    const color = new Float32Array(n * 3);
    this.fall = new Float32Array(n);
    this.swayAmp = new Float32Array(n);
    this.swayFreq = new Float32Array(n);
    this.phase = phase;

    // Cooler, whiter snow so flakes separate from the lavender pitch and the
    // cream dusk clouds instead of dissolving into both (kept just off pure
    // white so they still read as snow, not HUD specks).
    // Mixed in linear working space, then written as vertex colours; the
    // fragment shader's colorspace_fragment keeps the final sRGB output right.
    const snowWhite = new THREE.Color(0xfbfbff);
    const snowBlue = new THREE.Color(0xc4d6ff);
    const c = new THREE.Color();

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      // Start in a box around the origin; the first update() wraps it around
      // the live camera position, so initial placement never matters.
      pos[i3] = (rand() * 2 - 1) * this.halfW;
      pos[i3 + 1] = rand() * this.spanY;
      pos[i3 + 2] = (rand() * 2 - 1) * this.halfD;

      // Size in metres: 12–36 cm, ~1.25x the old range, plus a handful of
      // deliberately chunky near-camera flakes (top ~4%) so the field has
      // depth in chase view without becoming a blizzard.
      const sr = rand();
      const near = sr > 0.955 ? 1.3 : 1.0;
      size[i] = (0.12 + sr * sr * 0.24) * near; // 12 .. 36 cm, near ones to ~47 cm
      // Brighter floor than the old 0.64 so flakes read against snow at 1080p;
      // per-flake variation keeps the field from reading as a flat sheet.
      alpha[i] = near > 1 ? 1.0 : 0.74 + rand() * 0.26;
      phase[i] = rand() * Math.PI * 2;
      this.fall[i] = _FALL_MIN + rand() * (_FALL_MAX - _FALL_MIN);
      this.swayAmp[i] = 0.22 + rand() * 0.5;
      this.swayFreq[i] = 0.55 + rand() * 1.15;

      c.copy(snowWhite).lerp(snowBlue, rand() * 0.28);
      // A touch of value variation: some flakes read as nearer/brighter snow.
      c.multiplyScalar(0.94 + rand() * 0.06);
      color[i3] = c.r;
      color[i3 + 1] = c.g;
      color[i3 + 2] = c.b;
    }

    this.pos = pos;
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    // The box follows the camera and wraps every frame; a static bounding
    // volume would be wrong, so skip culling entirely (it's always on screen).
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;
    this.attr = posAttr;

    this.sprite = makeSnowSpriteTexture();
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.sprite },
        uHeightPx: { value: 720 },
        uTime: { value: 0 },
      },
      vertexShader: SNOW_VERT,
      fragmentShader: SNOW_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      fog: false,
    });

    const mesh = new THREE.Points(geo, this.mat);
    mesh.name = 'snowfall';
    mesh.frustumCulled = false;
    // After the world and the low-renderOrder ground FX, so flakes sit in the
    // air in front of players/ball while still depth-testing behind the ridge.
    mesh.renderOrder = 20;
    // Keep point sizes correct in device pixels for this renderer's buffer
    // (pixel ratio can change mid-match via the adaptive resolution governor).
    mesh.onBeforeRender = (renderer) => {
      this.mat.uniforms.uHeightPx.value = renderer.domElement.height;
    };
    this.mesh = mesh;

    this.group = new THREE.Group();
    this.group.name = 'weather';
    this.group.add(mesh);
  }

  /** Advance the snow and keep the flake box centred on the camera. */
  update(dt: number, camera: THREE.PerspectiveCamera): void {
    // Clamp big hitches (tab switch / breakpoint) so flakes never teleport.
    const step = dt > 0.05 ? 0.05 : dt;
    if (!(step > 0)) return;
    this.time += step;
    const t = this.time;

    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;

    const n = this.count;
    const pos = this.pos;
    const fall = this.fall;
    const amp = this.swayAmp;
    const freq = this.swayFreq;
    const phase = this.phase;

    const halfW = this.halfW;
    const halfD = this.halfD;
    const spanX = halfW * 2;
    const spanZ = halfD * 2;
    const spanY = this.spanY;
    const yLow = this.yLow;

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const ph = phase[i];
      const sf = freq[i];
      const sa = amp[i];

      // Integrate: steady fall + wind, plus a sinusoidal sway that differs per
      // flake so the field drifts and curls instead of sliding as one sheet.
      let x = pos[i3] + (WIND_X + Math.sin(t * sf + ph) * sa) * step;
      let y = pos[i3 + 1] - fall[i] * step;
      let z = pos[i3 + 2] + (WIND_Z + Math.cos(t * sf * 0.83 + ph * 1.7) * sa * 0.72) * step;

      // Wrap into the camera-centred box. Modular re-basing (floor instead of
      // %) maps any displaced flake back to [-half, half) without branches.
      let rx = x - cx;
      rx -= spanX * Math.floor((rx + halfW) / spanX);
      let rz = z - cz;
      rz -= spanZ * Math.floor((rz + halfD) / spanZ);
      // y: box runs [cam.y - yLow, cam.y - yLow + spanY) -> ry in [-yLow, spanY - yLow)
      let ry = y - cy;
      ry -= spanY * Math.floor((ry + yLow) / spanY);

      pos[i3] = cx + rx;
      pos[i3 + 1] = cy + ry;
      pos[i3 + 2] = cz + rz;
    }

    this.attr.needsUpdate = true;
    this.mat.uniforms.uTime.value = t;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.sprite.dispose();
  }
}

/** Factory used by main.ts: `const weather = createWeather(); scene.add(weather.group);` */
export function createWeather(opts: WeatherOptions = {}): Snowfall {
  return new Snowfall(opts);
}
