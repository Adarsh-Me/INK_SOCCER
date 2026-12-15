# INK STRIKER — Performance audit (boot → gameplay → 60 s soak)

**Auditor:** perf-auditor (delegated, read-only on `src/`)
**Measured:** 2026-12-15 02:38–03:20 IST · dev server `http://127.0.0.1:5173`
**Deliverables written:** this file + `shots/perf/*.png` only. No source files were modified; no `git` was run.

> **Snapshot warning.** Other agents were editing the tree throughout the audit (`hud.ts`, `cameraRig.ts`, `ualRig.ts`, `main.ts`, `world.ts`, new `world/goalDetail.ts`). Phase numbers and screenshots were re-captured on the last settled snapshot (03:17–03:20). Timing / attribution / soak runs were taken on slightly earlier snapshots and are labelled accordingly. File hashes of the final snapshot are in §9. Re-run the phase capture after the tree stops changing before shipping.

---

## TL;DR — verdict

**60 fps is reached on the test machine, but the CPU-side headroom is thin and the frame is dominated by draw-call count, not by GPU work.**

- **GPU:** RTX 4050 Laptop (ANGLE D3D11), 1280×720, DPR 1 → `EXT_disjoint_timer_query_webgl2` GPU time **median 5.1–5.7 ms** (p95 9–10 ms) during play/broadcast/goal. GPU is *not* the bottleneck at this resolution.
- **CPU:** rAF-callback time (JS + WebGL submission) in play **median 9.5–15.1 ms**, p95 15.5–28 ms. `Performance.getMetrics` over a 6 s play window: **ScriptDuration 3.62 s = 60 % of wall time (~10.2 ms/frame)**. Many frames are one missed vsync (gap p95 = 33 ms) and there are occasional 150–550 ms spikes.
- **Where the CPU goes** (hardware CPU profile, 6.26 s play): three.js renderer 57.6 % of JS self-time, Canvas2D + browser-native text/GL calls 25.0 %, `hud.ts` 9.3 %, `main.ts` 2.4 %, weather 2.2 %, rig 1.1 %, gameplay/AI < 1 %. Physics `fixedStep` is only **0.1175 ms/step → 0.235 ms/frame** at 120 Hz — do not optimise physics first.
- **Draw calls:** 305 (menu) → 321 (countdown) → 352 (chase) → 362 (broadcast) → 384 (goal) on the final snapshot. **The 8 player rigs are 220 of those 333–352 draws (≈63 %)**: 180 tiny `detail_*` meshes + 40 visible skinned meshes, all `frustumCulled = false`. Cutting player-detail draws is the single highest-value change.
- **HUD:** **445 `measureText`, 177 `fillText`, 22 `strokeText`, 100 fill, 107 stroke, 157 save/restore calls per frame** (≈1,200 Canvas2D ops/frame). It is the #2 CPU cost (~2–3 ms/frame). Per-character measuring in `hud.ts paintText` is the main culprit.
- **No leak found.** `renderer.info.memory` is flat over 4 full match cycles (geometries 260 → 260, textures 50 → 50, programs 22 → 22) and over a 63.7 s soak (geo 274, textures 53, programs 28 after first-use shader compiles, mesh count 445). Heap after GC: 37.8 → 38.9 MB over 4 match loops; 38.1 → 39.9 MB over the soak (warm-up then flat). FX pools are hard-capped and reset at kickoff. **No blocker / no unbounded growth.**
- **Two non-perf bugs surfaced that matter for the perf budget / mobile gate:**
  1. **Clouds are dead code.** `world.ts:621–648` builds 14 clusters × 3 puffs × 2 layers = **84 cloud meshes + 84 materials** but never calls `cloudGroup.add(...)`. `cloudGroup` is empty → 0 draws today. Do *not* simply attach them: that would add ~84 draws / ~30 k tris. Use 2 `InstancedMesh`es or delete the block. (The `sky.ts` cloud billboards, 1 mesh / 44 tris, *do* render.)
  2. **The GLB that is 82 % of the download is mostly unused animation.** `ual-mannequin.glb` is 6.80 MB (7,131,968 bytes; MB = MiB in §8); 4.35 MB of its 4.99 MB binary chunk is 43 animation clips, and the rig uses only **10** of them (**0.84 MB**). **≈3.51 MB of unused animation data** (plus its metadata in the 1.81 MB JSON chunk) can be stripped — see §8. `dist/` is also stale (built 17:52 UTC, source is newer) and must be rebuilt.

**Ranked short list (details §7):** R1 player-draw LOD/merge · R2 HUD text caching · R3 material de-dup + merge banner flags/blobs · R4 cap pixel ratio / AA / drop `preserveDrawingBuffer` · R5 strip unused GLB animations + rebuild dist · R6 fix/remove cloud block · R7 glow-pool compaction · R8 reuse per-step intent arrays · R9 minor (cloth normals, weather frequency).

---

## 1. Method & environment

| | |
|---|---|
| Browser | Playwright 1.65.2 `chromium`, **headless**, 1280×720, DPR 1 |
| Hardware path | `--use-angle=d3d11 --ignore-gpu-blocklist --enable-gpu` → `ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU, Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| Software path | `--use-gl=swiftshader --enable-unsafe-swiftshader` → SwiftShader Vulkan (headless software raster — **not** GPU-representative) |
| App | Vite dev server, unminified (`npm run build` dist is stale, see §8) |
| Extra flags | `--enable-precise-memory-info` for `performance.memory` |

**How the numbers were obtained (all read-only, no source edits):**

- `window.__STRIKER__.stats()` → `draws` / `tris` (these are `renderer.info.render.calls` / `.triangles`), `phase`, `fps`, etc. The debug API does **not** expose `renderer.info.memory`, so I paused the page *inside* `stats()` with CDP `Debugger.setBreakpointOnFunctionCall` and evaluated module-scope `renderer`, `scene`, `camera`, `fx`, `rigs`, … from the paused call frame. That gave `renderer.info.memory`, scene-graph audits, hide-to-measure draw attribution, and stub-based CPU decomposition. Nothing was written back to the app.
- Frame timing: wrapped `requestAnimationFrame` at init → `dur` (callback time = JS + `renderer.render` command submission) and `gap` (start-to-start, i.e. real frame period).
- GPU time: `EXT_disjoint_timer_query_webgl2` around `renderer.render` (available on the D3D11 path).
- JS attribution: CDP `Profiler` (0.5 ms sampling) during a 6 s live play window and during `simulate(8)`; `Performance.getMetrics` for `ScriptDuration` / `TaskDuration`.
- Draw attribution: with the sim paused and camera fixed, hide one subtree at a time and read `stats()` before/after (`detail_*` meshes, skinned meshes, rigs, world, stadium, sky, weather, fx, sprint puffs).
- Memory: `HeapProfiler.collectGarbage` + `performance.memory.usedJSHeapSize`, `renderer.info.memory`, unique scene geometry uuids. Match loops driven with `__STRIKER__` debug hooks (`reset`, `setPhase`, `teleportBall` → real `onGoal` path, `simulate`, `setControls`, `scorecard.show`).
- **Host noise:** the machine is shared (other agents ran SwiftShader captures/builds during this audit). Run-to-run frame rate varied (≈45–59 fps play); treat hardware medians as best-case on this machine, and re-measure on an idle host. GPU numbers were stable; CPU numbers less so.

Raw logs are kept outside the repo (`%TEMP%\ink-perf-audit\`); all figures used here are inline.

---

## 2. Render stats by phase (1280×720, DPR 1)

Final snapshot, re-captured 03:17–03:20 via `setPhase` / `simulate` / `setCameraPreset` / a real goal → `onGoal`:

| Phase | draws | tris | `renderer.info.memory` geo / tex | programs | notes |
|---|---:|---:|---:|---:|---|
| menu (DOM menu, camera orbit) | 305 | 420,882 | 239 / 52 | 22 | HUD suppressed; menu DOM overlay |
| countdown | 321 | 422,663 | 256 / 53 | 22 | 3.2 s countdown, HUD visible |
| **play — chase** | **352** | **425,112** | 265 / 53 | 24 | 6 s simulated play, ball in flight, 320 glow sprites, trail 48 |
| play — broadcast | 362 | 426,846 | 261 / 53 | 24 | `setCameraPreset('broadcast')` |
| **goal moment** | **384** | **427,048** | 262 / 53 | 24 | real goal, 480 glow sprites + 2nd confetti wave pending |
| finished | 384 | 427,048 | 262 / 53 | 24 | full-time HUD |
| scorecard | 384 | 427,048 | 262 / 53 | 24 | DOM scorecard (HUD hidden) |

Screenshots: [`shots/perf/01-menu.png`](../shots/perf/01-menu.png) · [`02-countdown.png`](../shots/perf/02-countdown.png) · [`03-play-chase.png`](../shots/perf/03-play-chase.png) · [`04-broadcast.png`](../shots/perf/04-broadcast.png) · [`05-goal.png`](../shots/perf/05-goal.png) · [`06-finished.png`](../shots/perf/06-finished.png) · [`07-scorecard.png`](../shots/perf/07-scorecard.png).

Notes:
- `draws` in live play fluctuates with active FX/camera (`stats()` reads the last render): the hardware runs measured live medians 302–308 on their snapshot (436–438 k tris); the frozen frames above hold a specific FX state (goal burst, 480 glow sprites, etc.) on the newer snapshot. Treat **300–384** as the working range and re-read `stats()` per state rather than expecting one number.
- An earlier snapshot (02:44, before goal dressing landed) was **292 / 393,827** menu → **340 / 397,987** chase → **362 / 398,851** broadcast → **356 / 398,924** goal. Goal dressing added ~+12 draws and ~+27 k tris. The growth is from `world/goalDetail.ts` (+8 meshes, +4 outline hulls).
- `tris` excludes the 1,500 snowfall points (`renderer.info.render.points = 1500` is counted separately).
- `renderer.info.render.calls` agrees with a direct `WebGL2RenderingContext.draw*` wrapper count (within 0–1), so the statistic is not under-reporting.
- No shadows (`renderer.shadowMap.enabled = false`, `main.ts:61`), no tone mapping (`NoToneMapping`), no post-processing passes, `sortObjects = true`, `autoReset = true`.

---

## 3. Frame timing

### 3.1 Hardware GPU path — RTX 4050 Laptop, 1280×720

**Instrumented run** (rAF + GL draw counting + GPU timer queries; 03:08 snapshot, 436–438 k tris, 302–322 draws):

| Phase | frames / window | gap median (p95) | rAF callback median (p95) | **GPU median (p95)** | draws median | tris median |
|---|---:|---:|---:|---:|---:|---:|
| menu | 130 / 3.0 s | 16.7 (66.7) | 8.6 (22.5) | 3.12 (9.37) | 307 | 436,398 |
| countdown | 69 / 2.5 s | 16.7 (166.6) | 16.0 (166.5) | 5.74 (11.6) | 322 | 438,096 |
| play — chase | 185 / 6.0 s | 16.7 (116.7) | 15.1 (73.7) | 5.55 (9.83) | 308 | 437,653 |
| play — chase (2nd) | 302 / 6.0 s | 16.7 (33.4) | 14.1 (22.3) | 5.70 (9.36) | 302 | 437,582 |
| broadcast | 205 / 4.0 s | 16.7 (33.3) | 13.7 (28.0) | 5.38 (9.41) | 322 | 438,337 |
| goal | 141 / 2.8 s | 16.7 (33.4) | 12.5 (23.8) | 5.12 (9.76) | 300 | 437,480 |
| finished | 114 / 2.5 s | 16.7 (66.7) | 8.6 (18.0) | 3.29 (7.11) | 296 | 436,090 |

*ms unless noted. gap = `performance.now()` between consecutive rAF starts (vsync period 16.7 ms). rAF callback = the game's whole `frame()` body incl. `renderer.render` (JS + driver submission).*

**Quiet run, minimal instrumentation** (only an rAF wrapper; 6 s with sprint + ball): **354 frames / 6.0 s = 59 fps**, gap median **16.7 ms**, p95 16.7, max 250; rAF callback **median 9.5 ms, p95 15.5, max 22.6**; `Performance.getMetrics`: **ScriptDuration 3.623 s (60 % of wall)**, TaskDuration 4.288 s (71 %), Layout 0, RecalcStyle 6, JSHeapUsed 42 MB. Not a single gap >16.7 except one 250 ms hitch in that window.

**Uncapped probe** (`--disable-gpu-vsync --disable-frame-rate-limit`, 5 s play): 44.8 fps average, rAF callback median 14.1 ms (p95 29.3) — i.e. even with vsync off the loop does not exceed ~60–70 fps on this machine. (Flags are non-standard; treat as indicative only.)

**Reading the budget:** GPU ≈ 5.5 ms median; CPU callback 9.5–15.1 ms. With vsync at 16.7 ms, the median frame fits, but:
- p95 callback 15.5–28 ms → **many frames miss the 16.7 ms deadline** (gap p95 = 33.3 ms in the quieter runs; 33–116 ms in the loaded run).
- On a mid laptop (CPU slower than this host) a 10–15 ms callback will exceed 16.7 ms regularly → expect 30–50 fps. This is a **CPU-bound** frame, so the fix list is about draw-call/material/HUD CPU cost, not shader math.
- `stats().fps` is a 20-frame EWMA of raw rAF dt; it reported 54–60 in the quiet runs, 36–40 under load. It is a reasonable smoke signal, not a benchmark.

**Caveats:** the host was shared during these runs (occasional 150–550 ms spikes; one run had gap median 33 ms). Spikes were not attributed — candidates are shader compile on first effect, GC, and other processes. Re-run on an idle machine and capture a Chrome trace if spikes persist.

### 3.2 CPU/JS decomposition

**(a) Stub decomposition** (scripted play, 1280×720, medians of 7; renderer.render replaced by no-op to separate JS from GL submission; SwiftShader driver):

| component | ms / frame |
|---|---:|
| `renderFrame` incl. GL submission (as measured) | **12.2** |
| — JS only, `renderer.render` stubbed | **3.9** |
| &nbsp;&nbsp;· `hud.render` (Canvas2D) | 2.0 |
| &nbsp;&nbsp;· `rig.setPose` × 8 | 1.2 |
| &nbsp;&nbsp;· `fx.update` | 0.3 |
| &nbsp;&nbsp;· `world.update` | ≈0.1 |
| &nbsp;&nbsp;· `weather.update` | <0.1 |
| &nbsp;&nbsp;· camera, interpolation, trails, ball, markers, etc. (residual) | ≈0.3 |
| `fixedStep` × 2 (120 Hz physics) | **0.235** (0.1175 / step) |
| `renderer.render` incl. GL command submission (derived) | 8.3 |

`simulate(8)` = 960 fixedSteps + 1 renderFrame took **127.4 ms** wall (≈0.118 ms/step). Menu/countdown/goal also run the full 120 Hz physics + AI loop (`frame()` always calls `fixedStep`, `main.ts:1143-1149`), so the 0.235 ms/frame applies in all phases.

**(b) Hardware CPU profile** — 6.26 s live chase play, 354 frames, 0.5 ms samples (JS self = 3,509 ms of 6,257 ms wall; idle 2,112 ms, "program" 636 ms):

| file | self ms | share of JS |
|---|---:|---:|
| `three.module` (renderer internals, render lists, matrices, program cache, uniforms) | 2,020.5 | 57.6 % |
| browser-native Canvas2D / WebGL calls (attributed to `: -1`) | 877.3 | 25.0 % |
| `src/ui/hud.ts` | 324.7 | 9.3 % |
| `src/main.ts` | 85.9 | 2.4 % |
| `src/world/weather.ts` | 78.2 | 2.2 % |
| `src/players/ualRig.ts` | 37.4 | 1.1 % |
| `src/render/sky.ts` | 17.5 | 0.5 % |
| `src/fx/fx.ts` | 16.5 | 0.5 % |
| `src/soccer/gameplay.ts` | 6.1 | 0.2 % |
| GC `(garbage collector)` | 22.6 | 0.6 % |

→ **9.9 ms JS self per frame** (3,509 / 354). Top self-time functions (ms over 6.26 s; divide by 354 for ms/frame):

| # | function | ms | # | function | ms |
|---:|---|---:|---:|---|---:|
| 1 | `measureText` (native) | 175.5 | 11 | `hud.ts text` | 63.4 |
| 2 | `multiplyMatrices` (three) | 150.6 | 12 | `bindVertexArray` (native) | 62.0 |
| 3 | `setProgram` (three) | 147.2 | 13 | `setFromRotationMatrix` (three) | 57.9 |
| 4 | `fillText` (native) | 145.6 | 14 | `updateMatrixWorld` (three) | 57.8 |
| 5 | `WebGLRenderer.renderBufferDirect` | 136.5 | 15 | `needsUpdate` (three textures/uniforms) | 57.1 |
| 6 | `projectObject` (three) | 107.8 | 16 | `hud.ts paintText` | 56.0 |
| 7 | `weather.update` | 78.2 | 17 | `getBindingState` (three) | 54.5 |
| 8 | `flatten` (three uniform cache) | 78.1 | 18 | `main.ts renderFrame` | 42.4 |
| 9 | `getParameters` (three program cache) | 69.0 | 19 | `drawAbilityColumn` | 40.6 |
| 10 | `texSubImage2D` (native) | 67.2 | 20 | `uniformMatrix4fv` (native) | 39.1 |
| | `upload` (three uniforms) | 64.6 | | `getProgram` / `renderObject` | 38.7 / 38.9 |

**Reading:** three.js per-object/per-material state work (`setProgram`, `projectObject`, `renderBufferDirect`, `getParameters`, `flatten`, `upload`, `needsUpdate`, `getBindingState`, `getProgram`) is the single biggest block — caused by **300+ draw calls and 363 unique materials**. HUD text measurement is second. Neither weather (0.22 ms/frame) nor the character animation (setPose 29 ms / 6 s ≈ 0.08 ms/frame) nor AI/physics is significant.

### 3.3 HUD Canvas2D operations per frame (measured, live play, 174 frames / 3 s)

| op | calls / frame | op | calls / frame |
|---|---:|---|---:|
| **`measureText`** | **445.2** | `fill` | 100.5 |
| **`fillText`** | **177.4** | `stroke` | 107.5 |
| `strokeText` | 22.0 | `save` / `restore` | 157.4 each |
| `clip` | 23.3 | `clearRect` | 1.0 |
| `createLinearGradient` / `createRadialGradient` | 0 (cached) | | |

Menu phase (DOM menu open): only `clearRect` — 1/frame, no text (HUD returns early on `menuOverlay`). So the ~1,200 ops/frame cost is entirely in-match. `hud.ts` + native text/canvas ≈ **2.5–3 ms/frame** (~25 % of JS) — on a slower laptop CPU this alone is a sixth of the 16.7 ms budget. Main causes: tracked text is measured and drawn **per character** (`hud.ts:552-580`), and the whole HUD is repainted every frame (plates, labels, 8 ability chips, radar, markers, stamina, reticle).

### 3.4 SwiftShader vs hardware — do not read absolute fps from it

SwiftShader (the default headless path, template `harness/game-shots.mjs`) is CPU-rasterised: gap was **340–580 ms** per frame (fpsEst 14–38) while the **rAF callback was still 12–18 ms** — i.e. the JS stays the same, the raster/GPU wait explodes. The callback duration (median 13.8 ms in play) matched the hardware callback (9.5–15 ms) plus GL-submission differences. Use SwiftShader only for draw/tri stats, screenshots and logic; **frame times and GPU time must come from the hardware launch** (`--use-angle=d3d11 --ignore-gpu-blocklist --enable-gpu` on this host).

---

## 4. What is being drawn

### 4.1 Draw attribution (chase play, sim paused, 1280×720, 02:56 snapshot; baseline 333 draws / 397,765 tris)

| source | draws | tris | note |
|---|---:|---:|---|
| **8 player rigs (all)** | **220** | **194,172** | 66 % of draws |
| — `detail_*` meshes | 180 | 79,332 | 23 per player, ~441 tris each; **79 % of the rig draw count** |
| — visible skinned meshes | 40 | 114,840 | 5 per player (2 more per rig `K_Hair`/`K_Eyes` are hidden) |
| world + stadium (in chase view) | 57 | 174,169 | includes 122,880 stadium + goal dressing |
| fx group (active pools; variable) | ~9 (9–39) | ~10,352 | rises at goals (2 meshes per shock ring, 4 per impact flash) |
| sky (dome + cloud billboards) | 2 | 2,252 | 1 canvas-atlas cloud mesh, 44 tris |
| weather | 1 | 0 (1,500 points) | `THREE.Points` |
| sprintPuffs (main + outline) | 2 | 12,800 | 320 quads |
| everything else (8 blobs + ball blob, 8 rings, 8 passHi, ball mesh/ring, head trail, charge, aura, trajectory…) | ~42 | small | separate meshes, all visible-only-when-needed |

Check-sum 220 + 57 + 9 + 2 + 1 + 2 + 42 = 333 (the "other" ~42 draws carry ~4.4 k tris: rings, blobs, ball, trail, aura, trajectory). In the stable top-down view the world+stadium drops to 47 draws (frustum culling) and player rigs stay at **220** — i.e. **they never cull** (every `detail_*` mesh and skinned mesh sets `frustumCulled = false`: `characterDetail.ts:1153`, `ualRig.ts:461`).

### 4.2 Player rigs (the dominant cost)

Per player: **7 skinned meshes** (5 visible; 14,783 tris, incl. one 11,229-tri `Mannequin_1`; 56 skinned meshes / 118,264 tris for 8 players) + **23 `detail_*` rigid meshes** (9,917 tris; 180 meshes / 79,332 tris for 8). Total **30 meshes and ~24.7 k tris per player → 236 meshes and ~197.6 k tris for 8** = 54 % of the 437 scene meshes and ~48 % of all scene triangles (411,416); in draw calls 220/333 = 66 %.

Character-detail parts are bucketed by `(bone, material)` in `characterDetail.ts:1034-1042` and one `Mesh` is made per bucket (`1145-1157`): e.g. per player — hair 1, head skin 1, skinShade 1, ink 2, paper 1, spark 1, brow 1, spine trim/numeral/ink 3, upper-arm trim 2, thighs 2, calves 2(kit+trimSocks), feet 2, gloves 2-3, etc. Most are **< 300 tris** — at ~300 draws/frame and 9–10 ms of CPU per frame, each draw costs on the order of 20–30 µs of CPU before its triangles matter. All are tiny face/kit details.

### 4.3 Stadium (`stadium.ts`, 10 meshes / 122,880 tris, 10 draws)

| part | tris | draws |
|---|---:|---:|
| crowd (2 InstancedMesh, custom shader, 2,180 + 263 = **2,443 fans**, 32 tris/fan solid, 56 cheer) | 69,760 + 14,728 = **84,488** | 2 |
| snow (merged) main + inverted-hull outline | 12,088 × 2 | 2 |
| steel main + outline | 5,156 × 2 | 2 |
| concrete main + outline | 1,460 × 2 | 2 |
| unlit atlas (boards, scoreboard, banners, lamps…) 2048² canvas | 968 | 1 |
| additive glow | 16 | 1 |

The stadium is already well batched: `stadium.update` only sets `uTime` and glow opacity (`stadium.ts:1363-1366`); the fan bob is a vertex shader. No per-frame buffer uploads. 84 k tris for the crowd is acceptable on desktop; it could be halved on mobile (32→24 tri fan or 1,500 fans). The header comment says "10 draw calls"; the actual count is 10 (7 nodes + 3 outline hulls).

### 4.4 World (`world.ts`, excl. stadium: 72 meshes / 53,496 tris at 02:44)

- 9 instanced sets: trunks (187), tree contact shadows (187), pine A/B/C (60/46/53), snow tips (66), autumn A/B (14/14), rocks (90); foliage/trunks have outlines (instanced hulls).
- merged: mountains (4), goal frames/wraps/nets (6), corner poles/tops, banner posts, lines (6), snowfield, pitch (2 tris), plus 4 corner pennants + **24 banner flags as 24 separate `Mesh` + material** (`world.ts:544-574`) = 28 draws for ~30 tris total.
- **Clouds: 14 clusters × 3 puffs × 2 layers = 84 `Mesh`es created at `world.ts:621–648` (shared `SphereGeometry(1,18,10)`, 84 fresh `ShaderMaterial`s, no outlines), but never added to `cloudGroup`.** `cloudGroup.add(...)` does not exist anywhere; `cloudGroup` is an empty `Group` added to the scene. Result: **0 draws / 0 tris** today, 84 materials + 84 meshes allocated and dropped at boot; `world.update` still rotates the empty group. If someone "restores" the obvious line naively that is +84 draws and ~30 k tris. **Use 2 InstancedMeshes (shade/lit, 42 instances each) → 2 draws, or delete the block.** (The sky's canvas cloud billboards in `sky.ts` render fine: 1 mesh, 44 tris.)
- Goal dressing (`world/goalDetail.ts`, new): 8 more meshes (+4 outline hulls), ~+27 k tris, 4 waving cloth pennants. `waveCloth` rewrites 52 verts × 4 and calls `computeVertexNormals()` per frame (`goalDetail.ts:417-432`) — small but wasteful.

### 4.5 Materials / programs / geometry

| metric | value |
|---|---:|
| unique materials in scene | **363** (248 `ShaderMaterial` + 115 `MeshBasicMaterial`) |
| WebGL programs | 22 (menu) → **24** (play) → 28 after first kick/dodge/confetti shader variants compile (soak) |
| unique scene geometries | 274–282 (plus effects not in scene) |
| `renderer.info.memory.geometries` | 239 (menu) → 265 (play, final); textures 52 → 53 |
| outline hull meshes | 19 (02:44) → 23 (final) |
| instanced meshes | 30 |
| skinned meshes | 56 (40 visible) |

363 materials for ~300 visible draws is high: `createCelMaterial` (`celMaterial.ts:452`) and `createOutlineMaterial` (`491`) allocate a fresh `ShaderMaterial` for every `applyCel` (material + outline material per mesh), even when parameters repeat (mountains, trees, goals, flags, snow, etc.). `applyCel` also builds a new outline material per call. Three.js still pays program/state/uniform-setup per material (`setProgram`, `upload`, `needsUpdate` in the profile). A small parameter-keyed cache in `celMaterial.ts` would cut the count several-fold (keep kit materials uncached — `setCelColor` mutates them in place).

---

## 5. Memory & leak check

### 5.1 Full match loop — 4 cycles × (play, 2 real goals + celebrations, 2 kickoffs, finish, scorecard)

Heap after `HeapProfiler.collectGarbage`, 02:45 snapshot:

| point | geometries | textures | programs | scene geo uuids | meshes | heap (MB) |
|---|---:|---:|---:|---:|---:|---:|
| pre-loop | 260 | 50 | 22 | 275 | 437 | 37.77 |
| after cycle 1 | 260 | 50 | 22 | 275 | 437 | 38.39 |
| after cycle 2 | 260 | 50 | 22 | 275 | 437 | 38.66 |
| after cycle 3 | 260 | 50 | 22 | 275 | 437 | 38.71 |
| after cycle 4 | 260 | 50 | 22 | 275 | 437 | 38.85 |

**Flat GPU counts; +1.08 MB heap over 4 cycles (warm-up, decelerating).** `draws` 344–356 and `tris` 398,924–399,630 vary only with live FX.

### 5.2 60 s soak — 12 chunks × ~5 s, real controls + 4 goals + 5 dodges + charged shots + jumps + slides

(03:06 snapshot; `setControls` with `moveX`, `sprint`, `dribble`, `kickHeld/Released`, `jump`, `tackle`; goals by `teleportBall` across the goal line → real `onGoal`; verified: sprint 11.58 m/s, dodge `shieldT = 1.11`, stamina 100→55, shots 6/6, match 294 → 230.3 s = **63.7 s of play**, score 2–2.)

| chunk | draws | tris | geometries | textures | programs | heap (MB) | glow live | trail |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 (start) | 348 | 440,355 | 257 | 52 | 24 | 38.1 | 265 | 48 |
| 1 | 340 | 438,634 | 271 | 53 | 28 | 38.7 | 600 | 3 |
| 2 | 345 | 440,452 | 271 | 53 | 28 | 38.9 | 600 | 48 |
| 3 (+goal) | 324 | 438,275 | 274 | 53 | 28 | 38.9 | 0 | 0 |
| 4 | 364 | 442,452 | 274 | 53 | 28 | 39.4 | 600 | 48 |
| 5 | 356 | 441,050 | 274 | 53 | 28 | 39.3 | 600 | 48 |
| 6 (+goal) | 322 | 438,115 | 274 | 53 | 28 | 39.5 | 0 | 0 |
| 7 | 364 | 442,452 | 274 | 53 | 28 | 39.5 | 600 | 48 |
| 8 | 356 | 441,050 | 274 | 53 | 28 | 39.5 | 600 | 48 |
| 9 (+goal) | 322 | 438,115 | 274 | 53 | 28 | 39.8 | 0 | 0 |
| 10 | 364 | 442,452 | 274 | 53 | 28 | 39.8 | 600 | 48 |
| 11 | 352 | 440,698 | 274 | 53 | 28 | 39.6 | 600 | 48 |
| 12 (+goal) | 322 | 438,115 | 274 | 53 | 28 | 39.9 | 0 | 0 |

- `meshN` = 445 every sample, `sceneGeos` = 282 every sample. Geometries 257→274 (lazy upload only), textures 52→53, programs 24→28 (first-time effect shader compiles, then flat).
- Heap after GC 38.1 → 39.9 MB: +1.8 MB over ~70 s, mostly in the first 3 chunks, then flat (39.5–39.9). Consistent with warm-up/caches, **not an unbounded leak**. Heap *before* GC during play is ~60 MB; GC is only 0.6 % of sampled JS time (22.6 ms / 6.26 s).
- FX pool peaked at **600/600 glow sprites** during sprint; chunks end with 0 glow after a kickoff (`startCountdown` → `fx.reset()`), confirming reset works. Chunk-boundary draw counts 322–364 are stable (no accumulation of visible FX).
- The earlier loop test + soak together cover **12 goals, 12 kickoffs and ~125 s of simulated play**.

### 5.3 Pool / cache review

- **FX hardened caps** (`fx.ts:27-31`): glow 600, chunks 180, confetti 200, shock rings 8, flashes 6, charge rings 6. Pool writes wrap with `cursor = (cursor + 1) % cap`; `reset()` zeroes life + hides meshes at kickoff. No growth. Trail has fixed 48 samples (`TRAIL_MAX`). `fx.debugState()` after soak: trail 48, glow 0 after reset.
- **`glow()` sets `instanceColor.needsUpdate = true` per emission** (`fx.ts:227`) — a full 7.2 KB color buffer upload for each emitted sprite; with `snowKick` emitting 10–25 sprites per call this is frequent but cheap; could set once per frame. `fx.update` uploads the whole 600-instance matrix buffer whenever any sprite is alive (`fx.ts:618-639`) even if 5 are alive.
- **Caches are bounded:** `PLAN_CACHE` (`characterDetail.ts:1045`) keyed by `style|gk|captain|number` (≤ 8 variants for the roster); per-rig `kitMats` maps (`ualRig.ts:422`); AI/Gameplay maps keyed by player id 0–7 with `.delete` on expiry; audio `buffers` map keyed by sample name. No global geometry/texture cache that grows per goal.
- **No geometry/material creation per frame or per goal** found; memory loop confirms it. `startCountdown` → `fx.reset()`, `ballVisual.reset()`, `clearFlightTrail()` — all reuse pools.
- **Per-frame/per-step allocations (source-level, low severity — GC 0.6 %):**
  - `fixedStep`: `new Array(players.length)` (`main.ts:751`), `evs = []` (`769`); in menu/countdown/goal/finished `players.map(() => emptyIntent())` creates 8 objects + array **every 1/120 s** (`773`).
  - `renderFrame`: `ctx` object (`872`), `hs` HudState + `players.map(...)` (`1070-1098` → 9 objects), `markers.push({...})` up to 8 (`992`), `rig.setPose` sets `lastPose = {...}` per rig per frame (`ualRig.ts:602` → 8 objects).
  - AI `BallPrediction.forecastBall` / `interceptPoint` return fresh arrays/objects (`BallPrediction.ts:33-77`), `TeamAI` state objects — small; AI did not show in the top profile.

**Verdict: no leak, no blocker.** The only memory-adjacent nit is the dead cloud block (creates and drops 84 meshes/materials at boot) and the +1–2 MB warm-up heap, both harmless.

---

## 6. Hot-path review (is there a heavy JS loop hidden anywhere?)

| path | cost | verdict / notes |
|---|---|---|
| `fixedStep` (`main.ts:745-821`) | **0.1175 ms/step → 0.235 ms/frame** | Profiles fine: `stepBall` 66 ms / 960 steps, `gameplay.step` 9 ms, `BallPrediction` 8.6 ms, AI 5.8 ms in a 960-step `simulate(8)` (0.127 s total). No hot loop, no O(n²). Optional: reuse intent arrays. |
| `stadium.update` | negligible | sets one uniform + one opacity; crowd bob in vertex shader (per-instance phase from `instanceMatrix` translation). |
| `weather.update` (`weather.ts:257-311`) | **0.22 ms/frame** (78 ms / 354 frames) | 1,500 flakes × (2 sin + 2 cos + 3 floor + 9 float writes) + upload 18 KB. Fine; could tick at 30 Hz or 1,000 flakes on mobile. |
| `fx.update` (`fx.ts:609-706`) | ~0.3 ms/frame | 600-slot scan, 8 shock + 6 flash slot loops; particles only write while alive. Second confetti wave is a single timed emit. Fine. |
| `hud.render` (`hud.ts:323-401`) | **~2–3 ms/frame** | The real JS cost after three.js. 445 `measureText` + 1,200 Canvas2D ops/frame; per-char measure/draw for tracked text; full repaint every frame; DPR up to 2 (`main.ts:833`). **Optimise (R2).** |
| `ualRig.setPose` (`ualRig.ts:601-978`) | 1.2 ms/frame for 8 rigs (stub test, includes `mixer.update(0)` × 8); profile self-time of `setPose` 29 ms / 6.26 s | Uses module scratch objects; only `lastPose = {...}` allocates. `mixer.update(0)` × 8 is the main cost; fine. |
| `main.renderFrame` (`main.ts:868-1113`) | 3.9 ms JS total incl. HUD/rigs/fx; 8.3 ms more in `renderer.render` | Per-player loop is simple; the cost is draw submission inside `renderer.render` (300+ draws, 363 materials). |
| `goalDetail.waveCloth` (`goalDetail.ts:417-432`) | small | 4 cloths × 52 verts, but calls `computeVertexNormals()` and re-uploads each frame. Skip normal recompute or do it once. |
| `sprintPuffs` (`puffs.ts`) | small | 320 instanced quads ×2 (main + outline) = 12,800 tris; updates only active. |
| `cameraRig.update` | small | pre-allocated vectors (`cameraRig.ts:212-215`); no per-frame new objects found. |

Also verified: `renderer.shadowMap.enabled=false`; outline hulls are a second BackSide draw on the shared geometry (only 23 of them); `antialias:true`; `preserveDrawingBuffer:true`; tone mapping off; `sortObjects:true`; `autoReset:true`.

---

## 7. Recommendations — ranked by impact / effort

Impact = expected effect on the 60 fps CPU budget (or mobile gate). Effort = implementation + QA risk. File references are to the 03:18 snapshot.

| # | Change | Impact | Effort | Evidence |
|---|---|---:|---:|---|
| **R1** | **Cut player-rig draw calls (LOD / merge detail)** | **High** | Low–Med | 220/333 draws, 54 % of meshes; 180 detail draws average ~440 tris |
| **R2** | **HUD text caching (kill per-char `measureText`/`fillText`)** | **High** | Low | 445 measureText + 177 fillText / frame; ~2.5–3 ms/frame |
| **R3** | **De-dup cel materials + merge banner flags + instance blobs/rings/passHi** | Med–High | Med (materials) / Low (flags, rings) | 363 materials / 248 shader; three.js 58 % of JS; 24 flag draws for ~24 tris; 24 small ring/blob draws |
| **R4** | **Cap initial pixel ratio (~1.5) / consider AA off at high DPR / drop `preserveDrawingBuffer`** | Med (mobile & DPR≥2 laptops) | Low | 1280×720 DPR1 only tested; 2× DPR = 4× pixels + MSAA; governor lags 45 frames |
| **R5** | **Strip unused GLB animation clips; rebuild `dist/`** | High for mobile boot / gate | Low–Med | 3.51 of 4.35 MB animation data unused; 6.80 MB = 82 % of dist; dist stale |
| **R6** | **Cloud block: delete or convert to 2 InstancedMeshes** | Bug / prevents a future +84-draw regression | Low | `world.ts:621-648`, no `cloudGroup.add`; empty group |
| R7 | FX glow pool compaction (`mesh.count`, per-frame needsUpdate flags) | Low | Low | 600-slot scan + full matrix upload; pool saturates at 600 |
| R8 | Reuse per-step intent arrays / zero-intent pool; reuse HudState & ctx; drop `lastPose` object | Low (GC hygiene) | Low | `main.ts:751,769,773`, `1070-1098`, `ualRig.ts:602`; GC only 0.6 % |
| R9 | Skip `computeVertexNormals` in `waveCloth`; 30 Hz snow or 1,000 flakes on mobile; consider fewer crowd tris | Low | Low | 4×52 verts normals/frame; weather 0.22 ms/frame; crowd 84 k tris |
| R10 | Do **not** optimise physics/AI | — | — | fixedStep 0.235 ms/frame; AI < 1 % |

### R1 — Player rigs: 220 draws → target < 80 (biggest single lever)

Evidence: `detail_*` = 180 draws / 79,332 tris (23 per player); skinned visible = 40 draws / 114,840 tris; all `frustumCulled = false`.

1. **Cheap LOD (do this first):** hide `detail_*` meshes when a rig is far away / off-role. Details are sub-pixel at distance. Suggest: full detail for the human + any rig within ~16–20 m of the camera; hide `detail_*` for the rest (chase cam normally sees 3–5 players; broadcast sees all 8 → keep detail for the 2–3 nearest or for the human only). Implementation: `buildCharacterDetail` (`characterDetail.ts:1067-1157`) already creates `detail_*` groups parented under bones — exposing a `setDetailVisible(v)` on `CharacterDetail`/`PlayerRig` and calling it in `main.ts` renderFrame per rig (around `main.ts:945`) is a small change. Saves up to ~115–160 draws in chase, up to ~160 in broadcast. QA: check the human's face/hair/kit detail never drops at normal chase distance.
2. **`frustumCulled = true` on the rigid `detail_*` meshes** (`characterDetail.ts:1153`): their bounding volumes are correct (rigid bone children), so off-screen rigs stop submitting ~180 tiny draws. Skinned meshes must stay un-culled (bind-pose bounds can be wrong when posed). One-line change; small win in chase/broadcast. (Measure first: three.js bounding-sphere checks on 180 meshes also cost a little.)
3. **Merge per-bone detail buckets** into one mesh per bone using a single cel material with vertex colours (or bake colour into attributes) → ~23 → ~8–10 meshes/player. Bigger refactor (~100 fewer draws), no look change if colours are moved to vertex colours (the cel shader would need a `USE_COLOR`-style path; rim/spec are per-material today, so this is the medium-effort option).
4. **Decimate the mannequin** (11,229 tris × 8 = 89,832): an LOD skinned mesh or a 30–40 % lighter main mesh would cut the 114,840 skinned tris. GPU-side only; low priority on desktop (GPU 5.5 ms), useful for mobile.
5. If nothing else: **only build detail for the human** (or 2 nearest) — cut 180 → ~25–45.

### R2 — HUD text: cache measurements / letterSpacing; cache the static layer

Evidence: 445 `measureText`, 177 `fillText`, 22 `strokeText` per frame; `measureText` 175 ms + `fillText` 146 ms + HUD code 325 ms + strokeText 26 ms per 6.26 s ≈ **~2.5–3 ms/frame** (≈25 % of JS).

- **Cheapest fix:** `hud.ts paintText` (`561-...`) and `measure` (`552-559`) fall back to per-character loops whenever `tracking !== 0` (`for (let i=0; i<txt.length; i++) measureText(txt.charAt(i))` at `557` and `568`, then per-char `fillText`). Cache widths in a `Map<string, number>` keyed by `font|tracking|text` (labels are static: READY/SHOOT/PASS/…), or use `ctx.letterSpacing = tracking + 'px'` (Chrome 99+, Safari 17.4+) and measure/draw the whole string once. This alone removes most of the 445 measureText calls.
- **Static-layer cache:** the plates/panels/labels/ability chips change rarely; draw them once into an offscreen canvas per layout+role (or `Path2D`s) and `drawImage` it each frame, repainting only dynamic pieces (clock, score, stamina, charge, reload sweeps, radar, markers, reticle, goal flash). Cuts ~1,200 Canvas2D ops, 157 save/restore pairs and 23 clips per frame.
- **Cap HUD canvas DPR** at 1.5 (currently `Math.min(dpr, 2)` at `main.ts:833`, so a DPR-2 laptop gets a 2560×1440 2D canvas cleared/repainted every frame). The HUD is chunky pixel type; 1.0–1.5 is enough.
- The ability column uses a reused `abBuf` (`hud.ts:1181`), good; `abilityRects()` allocates but is only used by hit tests/debug.

### R3 — Materials, flags, small rigs

- **Material cache in `celMaterial.ts`:** add a module-level `Map` keyed by the normalised `CelOptions` (color, ramp identity, outlinePx, unlit, rim/spec, fog, map, side, alphaTest, transparent). `applyCel` (`518-552`) creates 2 materials per call and each `createCelMaterial` (`452`) / `createOutlineMaterial` (`491`) has its own uniform block. 363 materials → likely ~50–80 for world/stadium/goals; cuts per-draw `setProgram`/uniform upload overhead. Keep kit/`setCelColor` materials uncached (mutated in place) and materials whose uniforms are animated (`uColor`/`uOpacity` reused) — cache only immutable world pieces.
- **Banner flags:** 24 `Mesh`es (12 per side, `world.ts:560-575`), each its own `ShapeGeometry` + material + pivot → 24 draws (~24 tris total) + 24 pivots updated every frame (`flutters`). Either merge each side into one merged shape mesh (lose flutter), or use a single `InstancedMesh` of the flag quad with per-instance rotation (1 draw), or halve the count (1 per 24 m). The 4 corner pennants are another 4 draws + 4 materials.
- **Instance the 8 player blobs, 8 rings and 8 pass-highlight rings** (`main.ts:101-133`): 24 separate `Mesh`+material draws → 3 `InstancedMesh` (set instance colours/matrices per frame). Saves ~21 draws + 21 materials, in every gameplay frame. (The shadow blobs all share `blobTex` already.)
- `shieldAura` creates 8 × 4 = 32 dormant meshes; only the dodging player's 4 become visible (4 extra draws for 1.2 s) — fine, no change needed.

### R4 — Pixel ratio, AA, preserveDrawingBuffer (high-DPR laptops & mobile)

Measured at 1280×720, DPR 1 (1× pixels, MSAA on). A mid laptop at 1920×1080 with devicePixelRatio 1.5–2 renders **2–4× the pixels**; GPU is 5.5 ms now → could become 12–22 ms. Current settings: `antialias: true` + `maxPixelRatio: 2.0` (`main.ts:58,62`, `config.ts:3`), governor reacts only after 45 frames and never goes below 0.75 (`main.ts:837-844`). Recommendations:
- Lower `CONFIG.render.maxPixelRatio` to **1.5** (or 1.25 on touch) and let the governor raise to 2 on fast machines; or disable AA when pixelRatio ≥ 1.5 (the cel look has hard edges and 2× supersampling without MSAA is fine).
- `preserveDrawingBuffer: true` (`main.ts:58`) forces an extra buffer copy/present path and memory; keep it only if a capture/recording path needs it. If harnesses need screenshots, Playwright can still capture a normal canvas — test before flipping.
- Verify the governor: its window is 45 frames (~0.75 s at 60 fps); with a slow start the first second can be at 2× DPR. Consider an immediate first-step clamp on boot (e.g. start at 1.0–1.25) or a shorter window.
- Test at DPR 1.5 and 2 (and 1920×1080) on the hardware path: the frame budget at DPR 2 is the main open unknown.

### R5 — Mobile / CrazyGames download

See §8. Short list: strip 3.51 MB unused animation from the mannequin GLB; rebuild `dist/` (stale); then recheck sizes. Current payload is comfortably under the 20 MB gate (3.42 MB gzip total). Additional mobile considerations: R4 (DPR/AA), R2 (HUD canvas DPR 2 → cap), crowd tris 84 k, 300+ draws & 363 materials, `await` of the 6.80 MB GLB before the scene starts.

### R6 — Clouds

Delete `world.ts:621-648` or replace with 2 `InstancedMesh` (one per material: 42 shade + 42 lit, using the same shared sphere geometry) — 2 draws, ~30 k tris. **Do not** add 84 separate meshes; see the header comment claims vs the actual 2 crowd draws. Also remove `cloudGroup.rotation.y` in `world.update` if deleted.

### R7 — FX glow pool

`fx.update` (616-640) loops all 600 slots every frame and, if any is alive, uploads the full 600-instance matrix buffer (`needsUpdate=true`). During sprint the pool is saturated (600/600) so this is the worst case; outside sprints most are dead but still uploaded. Optional compaction: move alive instances to the front, set `mesh.count = alive`, only upload when alive > 0. Also move the per-emission `instanceColor.needsUpdate = true` (`227`) to one flag per frame. Expected saving ≤ 0.2–0.3 ms/frame.

### R8 — Allocation hygiene

Reuse module-level arrays/objects: intent array and zero-intent pool in `fixedStep`; HudState & player sub-array in `renderFrame`; `ctx`; marker objects; `lastPose` in `ualRig.setPose` (put its fields into a preallocated object). Also avoids the `players.map(() => emptyIntent())` during the 120 Hz menu/countdown/goal loop. Low measured impact (GC 0.6 %), but free and reduces jitter.

### R9 — Micro

- `goalDetail.ts waveCloth` (`417-432`): drop per-frame `computeVertexNormals()` (either recompute only z derivative analytically or accept flat normals); saves 4 × (52-vert normal pass + 2 attribute uploads)/frame.
- Weather: 1,500 flakes at 0.22 ms/frame is fine; on mobile consider 1,000 or 30 Hz update (still uploads the same buffer).
- Crowd 84,488 tris: optional fan geometry simplification (head icosahedron 20 tris + torso 12 = 32; a 24-tri variant saves ~20 k tris) or fewer fans on `touch` devices.
- `stadium.update` per frame is just a uniform — good.
- Keep `renderer.shadowMap.enabled = false` — nothing currently requests shadows (cost 0) and the art direction depends on it.

---

## 8. Mobile / CrazyGames risk & dist

*Sizes below use 1 MB = 1,048,576 bytes (as printed by the size script).*

### 8.1 `dist/` (measured 03:04, before the latest source edits)

| file | raw | gzip | brotli |
|---|---:|---:|---:|
| `assets/ual-mannequin-vRGtOOSd.glb` | **7,131,968** | 2,789 KB | 2,387 KB |
| `assets/three-B0u48Cvp.js` | 648,538 | 159 KB | 148 KB |
| `assets/index-CaxJS7Rv.js` | 226,367 | 78 KB | 75 KB |
| `assets/ual-locomotion-B2MyCpv6.glb` | 217,708 | 84 KB | 69 KB |
| `assets/crowd-goal-*.mp3` | 99,485 | 95 KB | 96 KB |
| `assets/crowd-ambience-*.m4a` | 87,443 | 82 KB | 83 KB |
| 4 more mp3 (kick/tackle/whistles/bounce) | 155,922 | ~140 KB | ~141 KB |
| fonts (archivo 34.9 KB + pixelify 12 KB) | 46,944 | 46 KB | 46 KB |
| `index-*.css` | 25,984 | 6 KB | 6 KB |
| `index.html` | 6,646 | 2 KB | 2 KB |
| **total (15 files)** | **8.25 MB** | **3.42 MB** | **3.00 MB** |

- **20 MB gate:** ~3.4 MB compressed / 8.25 MB uncompressed — **well under**. No risk from the current build. (If the portal counts uncompressed, still < 10 MB.)
- **However:** the dist is **stale** — built 17:52 UTC, newest `src/` at 21:33 UTC at the time of measurement (221 min older), and several files changed after that (`goalDetail.ts`, `world.ts`, `hud.ts`, `main.ts`). **Rebuild (`npm run build`) and re-measure** before any submission. New goal dressing adds meshes and (already included in the 8.25 MB? No — dist predates it) likely a little JS/CSS.
- Zip `ink-striker-dist.zip` is 3.23 MB from an even older build — ignore.
- **Initial download in dev is 16 MB / 67 requests** (unminified three.module 5.9 MB, Vite client, 2.6 MB of TS modules…). Production is the 3.4 MB figure; do not compare dev numbers to the gate.
- Audio samples are fetched lazily on demand (`samples.ts:86`), not upfront — good.

### 8.2 The 6.80 MB mannequin GLB — 3.51 MB is unused animation

Parsed from the GLB JSON chunk: 1 mesh with 7 primitives, 67 nodes, 1 skin, 43 animations, **no images/textures**, 8,314 accessors. The file is 1,896,676 B JSON chunk + 5,235,264 B binary chunk.

| payload | MB |
|---|---:|
| binary chunk: animation accessors (43 clips, unique) | **4.35** |
| binary chunk: mesh (positions/normals/skin weights/indices) | 0.64 |
| JSON chunk (accessors / bufferViews / node+skin metadata) | 1.81 |
| **total** | **6.80** |

The rig uses 12 clip names (`ualRig.ts:61-73`): 10 from the mannequin (`Idle_No_Loop`, `Slide_Start`, `Slide_Loop`, `Slide_Exit`, `Hit_Knockback`, `LayToIdle`, `OverhandThrow`, `NinjaJump_*` ×3) = **0.84 MB** of unique accessor bytes, plus `Jog_Loop`/`Run_Loop` from the 218 KB `ual-locomotion.glb`. The other **31 mannequin clips = 3.51 MB** (`Sword_Heavy_Combo`, `Farm_Watering`, `Idle_TalkingPhone_Loop`, `A_TPose`, …) are loaded, parsed and then never referenced. **Re-export the GLB with only the 10 clips**: animation binary drops 4.35 → 0.84 MB plus its JSON metadata, i.e. the mannequin GLB should shrink from 7.13 MB to roughly 2.5–3 MB raw (gzip 2.79 → ~1.0–1.3 MB est.), with less parse time at boot. This is the single best mobile/boot fix.

Boot: `await loadCharacterTemplate(...)` at `main.ts:94` is a top-level await that blocks scene construction until both GLBs are parsed; dev-server boot measured 6–13 s on the hardware path (domContentLoaded 6.6 s, responseEnd 1.6 s) — production minified will be faster, but the 7 MB GLB is on the critical path.

### 8.3 Other mobile flags

- 400 k+ tris, 305–384 draws, 363 materials → on a low-end phone the CPU draw-call overhead (~10–15 ms here) would be the limiter. R1/R2 are not just desktop wins.
- `antialias:true` + DPR ≤ 2 + `preserveDrawingBuffer:true` (R4); HUD 2D canvas at DPR 2.
- 56 skinned meshes (8 skinned characters × 7 primitives) + 180 detail meshes: mobile skinned-vertex cost + draw overhead.
- 84 k-tri crowd on a custom `ShaderMaterial` (2 draws) — fine on GPU but expensive on low-end fill; consider skipping outline hulls on touch.
- No touch-specific quality tier exists yet; `applyTouchClass()` only changes UI.

---

## 9. Snapshot, limitations

**Final snapshot (03:17–03:20; SHA-256 prefix, mtime):**

```
main.ts             D7174005BF21  03:02:03      hud.ts              1D05705E8D58  02:45:20
world.ts            B81EBD9C63F9  02:55:14      ualRig.ts           AE6F0BFD13B3  02:48:37
stadium.ts          9606387D5F1B  02:20:38      characterDetail.ts  4F14C4973FBA  02:34:42
goalDetail.ts       81D70DD9A0FA  03:18:32      celMaterial.ts      A427C8DBD371  02:08:27
weather.ts          904DA665749F  02:29:58      sky.ts              B5D41437AD3E  02:29:56
fx.ts               DF205B346C93  01:32:25      puffs.ts            6AC8177B7553  02:09:09
debris.ts           4E05DCBD222E  01:10:12      cameraRig.ts        C278D9B0B5D7  03:01:05
ballTrail.ts        E620CB83E592  01:32:19      gameplay.ts         C4A100684B2F  07:43:18
physics.ts          2CB7814BF845  03:05:26      ai.ts               AD9AC07DBBC4  03:41:19
```

The tree may keep changing after this report — re-run the phase table after the remaining edits. The phase capture script is the pattern in `harness/game-shots.mjs` + `__STRIKER__` debug hooks: `setPhase('countdown')` → `simulate`, `setPhase('play')` → `simulate(6)`, `setCameraPreset('broadcast')`, `teleportBall(69,0.3,0,22,1,0)` → `simulate(0.25)` → real `onGoal`, `setPhase('finished')`, `scorecard.show()`, reading `stats()` after each; `simulate()` leaves the loop scripted so the frame is frozen for a screenshot.

**Not measured / open items:**
- No production-build timing (`npm run build` + preview): dist is stale; dev-server JS is 2.6 MB of TS modules and three.js is unminified. JS self-time measured here is dev-code; minification will reduce parse/compile, not the per-frame work.
- DPR 2 / 1920×1080 especially: GPU time is only 5.5 ms at 1×; a 2× panel + MSAA is the main GPU risk. Recommend one run at DPR 2 (Playwright `deviceScaleFactor: 2`) on the hardware path before declaring 60 fps safe for high-DPI laptops.
- Long-run soak was *simulated* (`simulate()` chunks, 5 s each), not 60 s of wall-clock live play; it exercises all gameplay/event/FX paths deterministically. rAF live play was sampled in 3–6 s windows. A 10-minute live-loop soak on an idle machine would be the final confidence check.
- The 150–550 ms spikes in two hardware runs were not root-caused (host contention, first-use shader compile, GC are candidates). Re-run on an idle machine with a Chrome trace.
- `fpsEst`/`stats().fps` is an EWMA; trust rAF gaps + CDP metrics.
- I did not inspect `audioSynth`/decoded audio memory beyond noting buffers are keyed and fetched lazily; audio was muted/absent in headless runs.

---

## 10. Appendix — quick re-measure recipe

```js
// in page (Playwright evaluate), after window.__STRIKER__.ready
const S = window.__STRIKER__;
S.menu.close(); S.setPhase('play'); S.simulate(6);          // freezes rAF loop -> one rendered frame
S.stats();                                                    // { draws, tris, phase, fps, ... }
S.setCameraPreset('broadcast'); S.simulate(1.2); S.stats();
S.teleportBall(69, 0.3, 0, 22, 1.0, 0); S.simulate(0.25);     // real onGoal -> phase 'goal'
S.setPhase('finished'); S.simulate(0.05); S.stats();
S.scorecard.show(); S.simulate(0.05);                         // DOM scorecard, HUD hidden
// live timing: S.release(); wrap requestAnimationFrame before load and record {t0, dur, gap}
// hardware: chromium.launch({ headless:true, args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu'] })
// renderer.info.memory: break on __STRIKER__.stats via Debugger.setBreakpointOnFunctionCall,
//   evaluateOnCallFrame "renderer.info.memory" (the API does not expose it).
```

**Artifacts:** `docs/perf-audit.md`, `shots/perf/01-menu.png` … `07-scorecard.png` (1280×720, final snapshot). An older `shots/perf/00-menu-probe.png` (first boot probe) can be ignored.
