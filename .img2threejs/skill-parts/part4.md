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
