# INK STRIKER — Performance verification (post-optimisation)

**Verifier:** `perf-verify` (delegated; read-only on `src/`)
**Measured:** 2026-12-15, 20:12–21:07 IST · dev server `http://127.0.0.1:5173` (already running; never started a second server)
**Deliverables written:** this file + `shots/perf-verify/*.png`; `npm run build` refreshed `dist/` (requested). No source or harness files were edited. Read-only `git status/diff/log` was used to attribute late edits; nothing was staged, checked out or committed.

> **Snapshot warning.** The tree moved while I was measuring. `src/ui/hud.ts` + `index.html` changed at 20:16–20:17 (mobile-HUD pass), `src/players/characterDetail.ts` / `ualRig.ts` were rewritten 20:30–20:47 (character polish: hair, keeper lime kit, idle pose), and `src/main.ts` got the marker-scale fix in two patches at 20:51–20:52. All numbers below are from the **final frozen tree** unless labelled "audit baseline" (03:18 snapshot) or "optimiser before-final" (04:12). The perf-critical code (LOD, material cache, HUD text cache, cloud removal, `celMaterial.ts`) did not change after 04:10; the late edits were geometry/pose, mobile-HUD layout and marker layout only. Final hashes are in §8.

**Headline:** the perf-optimizer's changes are present and effective. Same-protocol A/B (the optimiser's own harness, same seed/camera): **chase 341 → 203 draws (−40.5 %) / 424,987 → 362,473 tris (−14.7 %); broadcast 354 → 174 (−50.8 %) / −18.6 % tris; topdown 362 → 182; menu 303/310 → 193/172 transient (165/152 once the LOD settles)**. Materials **368 → 333** (ShaderMaterial 250 → 215). HUD `measureText` **375 → 0 per frame** (audit baseline 445). Close-up visuals, kit recolour and all four required harnesses pass on the frozen tree.

---

## 1. What the optimiser actually changed (and what it did not)

`git diff HEAD~1` also contains the whole visual overhaul, so attribution below comes from the code (comments match the optimiser's "before this cache…" notes) and from its `shots/perf/perf-optimizer-*` before/after artifacts. Files touched for perf: `src/players/ualRig.ts`, `src/players/characterDetail.ts`, `src/ui/hud.ts`, `src/world/world.ts`. **`celMaterial.ts` was not touched.**

### 1.1 Player-detail LOD + frustum culling — LANDED (audit R1)

- `src/players/ualRig.ts:344-354, 520-533, 653`: distance LOD for the procedural detail meshes.
  `DETAIL_HIDE_DIST = 24 m`, `DETAIL_SHOW_DIST = 21 m` (3 m hysteresis), measured from the rig root (feet) to the camera with a +1 m chest offset. No `setPose` signature change: `mesh.onBeforeRender = captureLodCamera` on the visible skinned meshes (`:493`) records the active camera, and `updateDetailLod()` runs at the top of `setPose`.
- `src/players/characterDetail.ts:1239-1247`: `setDetailVisible(v)` toggles the bone-local `detail_*` groups, so all 20–30 detail draws of a rig leave in one assignment.
- `src/players/characterDetail.ts:1210`: every rigid `detail_*` mesh is now `frustumCulled = true` (was false). Skinned body meshes stay `frustumCulled = false` (posed limbs are not safe to bound).
- Effect: of **180 detail meshes**, only those on rigs inside 21–24 m are submitted. Chase: 102 shown / 42 in frustum; broadcast: 40 shown / **0** in frustum; topdown: 0 shown; human at 6.7 m: 22/22.

### 1.2 Shared detail materials — LANDED, non-kit only (audit R3 partial)

- `characterDetail.ts:1079-1080, 1147-1172`: non-kit detail materials are cached in `SHARED_DETAIL_MATS`, keyed by colour + ramp + rim/spec/specPower + unlit + double-side. `KIT_MATERIAL_KEYS` (`kit, trim, trimShorts, trimSocks, numeral`) are deliberately **not** cached, because `setKitColor` mutates them in place.
- Result: 11 material instances are shared across ≥ 2 rigs; the 5 kit materials stay per rig. Scene materials **368 → 333 (−35)**, ShaderMaterial **250 → 215**. The −35 comes from this shared-detail cache (no other material change was made); there is still no `celMaterial` cache (R3 not done).

### 1.3 HUD text-metric cache — LANDED, measurement only (audit R2 partial)

- `src/ui/hud.ts:217-221, 260-269, 603-670`: `FontTextCache` per full font string with `texts`, `chars` and `layouts` maps. `measure()` caches plain widths; `trackedLayout()` caches per-glyph offsets + total for tracked text (key `tracking|text`); `paintText()` reuses that layout instead of re-measuring per character in each of its shadow/ink/fill passes. The caches clear on `fonts.load(...)`, `fonts.ready` and `loadingdone` (`:287-291`). `chargeGrad` / `flashGrad` gradients are also cached by layout span.
- Effect: `measureText` **375 → 0 / frame** in steady chase/broadcast (5 on the first goal frame for new strings, then 0). Per-character `fillText` drawing is **unchanged** (156 chase, 177 broadcast); save/restore 147 → 138. See §2.3.

### 1.4 Dead cloud block removed — LANDED (audit R6)

- `src/world/world.ts:621-628`: the 14 × 3 × 2 = **84 never-added cel-cloud meshes + 84 ShaderMaterials** are deleted. They used to be constructed and dropped at boot; the visible cloud layer is `src/render/sky.ts` and still draws (confirmed in every still). No `cloudGroup` reference remains, and `world.update` no longer rotates an empty group. The historical rng draws were kept so seeded props do not move.

### 1.5 Not done — still open

- **No `celMaterial` cache** (`src/render/celMaterial.ts` mtime 02:08, sha prefix `A427C8DBD371` = audit baseline): 333 materials remain; 24 banner flags and the 24 blob/ring/passHi draws are still separate.
- **No FX/weather micro-optimisation:** `weather.ts` still updates 1,500 flakes; `fx.ts` still scans 600 glow slots and uploads the full instance matrix while any sprite is alive; `goalDetail.waveCloth` still calls `computeVertexNormals()` per frame (`goalDetail.ts:433-434`).
- **No GLB strip:** `ual-mannequin.glb` is still 7,131,968 B in `dist/`; the audit's ~3.51 MB of unused animation clips is still shipped.
- **No pixel-ratio / AA / `preserveDrawingBuffer` change** (audit R4): untouched.

---

## 2. Measurements — before → after

**Method.** Playwright 1.65.2 Chromium, headless, 1280×720, DPR 1, `--use-gl=swiftshader --enable-unsafe-swiftshader`, `/?seed=2247`; `requestAnimationFrame` suspended so every `simulate()` call renders one deterministic frame — the same protocol as `harness/_perf-optimizer.mjs`. `draws` / `tris` are `window.__STRIKER__.stats()` = `renderer.info.render.calls` / `.triangles`; the scene audits pause inside `stats()` via a CDP breakpoint and evaluate module-scope `renderer` / `scene` / `camera` / `rigs` (the `harness/_perf-audit.mjs` technique). **SwiftShader frame times are NOT representative** (the audit measured 340–580 ms/frame there vs 16.7 ms on the RTX 4050), so I make **no fps or ms claim** — only draw / triangle / material / Canvas2D-op counts, which are GPU-independent. A hardware re-profile is the one open timing item.

### 2.1 Draws & triangles, same protocol

Before = `shots/perf/perf-optimizer-before-final.json` (its own harness, identical seed/cameras). After = my `verify4` on the frozen tree. I reproduced the optimiser's after numbers to the digit (203 / 362,473 chase; 174 / 346,999 broadcast; 182 / 349,214 topdown), so the A/B is apples-to-apples.

| Phase (state) | Before draws | After draws | Δ draws | Before tris | After tris | Δ tris |
|---|---:|---:|---:|---:|---:|---:|
| menuHome (1 frame after open) | 303 | 193 | −110 (−36.3 %) | 421,233 | 369,637 | −51,596 (−12.2 %) |
| menuHome settled (1 more frame) | — | 165 | — | — | 357,711 | — |
| menuKit (1 frame after open) | 310 | 172 | −138 (−44.5 %) | 422,626 | 360,912 | −61,714 (−14.6 %) |
| menuKit settled | — | 152 | — | — | 351,970 | — |
| **chase** (6 s simulated, seed 2247) | **341** | **203** | **−138 (−40.5 %)** | **424,987** | **362,473** | **−62,514 (−14.7 %)** |
| **broadcast** | **354** | **174** | **−180 (−50.8 %)** | **426,331** | **346,999** | **−79,332 (−18.6 %)** |
| topdown | 362 | 182 | −180 (−49.7 %) | 428,546 | 349,214 | −79,332 (−18.5 %) |
| chaseSettled (after topdown → chase) | 369 | 251 | −118 (−32.0 %) | 426,526 | 371,440 | −55,086 (−12.9 %) |
| goal (real onGoal via teleport across the line) | — | 177 | — | — | 356,440 | — |
| finished | — | 177 | — | — | 356,440 | — |

- **Audit §2 baseline** (03:18 snapshot, slightly older tree): menu 305 / 420,882 · countdown 321 / 422,663 · **chase 352 / 425,112** · **broadcast 362 / 426,846** · **goal 384 / 427,048** · finished 384 / 427,048. vs that snapshot: chase **−149 draws (−42.3 %) / −62,639 tris (−14.7 %)**; broadcast −51.9 % draws / −18.7 % tris; goal −53.9 % draws / −16.5 % tris.
- **Goal/finished** have no before-final number (the optimiser's run had no goal phase). Against the audit's 384 / 427,048 it is −207 draws. A second run on the same geometry gave 188 / 364,628 → treat goal as ≈ **177–188 draws** (FX/LOD frame state varies by a little); either way it is ~50 % fewer draws than the audit.
- **Transient vs settled menu:** LOD uses the previous frame's camera (see §4.1), so the first frame after opening a menu still uses the home/previous camera's visibility set: 193 / 172. One more frame settles to 165 / 152. The optimiser's before/after were both single-frame, so 303→193 / 310→172 is a fair like-for-like; steady state is a further −28 / −20 draws.
- **Live range:** chase draw count varies with how many rigs are inside 24 m: 203 at the scripted moment, 251 after settling from broadcast (4 rigs near instead of 3). Working range is **174–251** vs baseline **333–384**.
- 1-frame lag also gives the odd per-rig `vis` at chase: rig3 (25.24 m) is still shown from the menu camera and rig6 (21.94 m) is hidden; next frame flips. The count stays 102 shown in both states.

### 2.2 Scene audit on the frozen tree (verify4)

| audit | materials | shaderMats | detail shown | detail in frustum | skinned pass | visible meshes culled | geo / tex / programs |
|---|---:|---:|---:|---:|---:|---:|---|
| menuHome | 333 | 215 | 180* | 70 | 40 | 153 | 126 / 52 / 22 |
| menuHome settled | 333 | 215 | 82 | 42 | 40 | 83 | 126 / 52 / 22 |
| menuKit | 333 | 215 | 82 | 42 | 40 | 77 | 158 / 53 / 22 |
| menuKit settled | 333 | 215 | 62 | 22 | 40 | 77 | 158 / 53 / 22 |
| **chase** | **333** | **215** | **102** | **42** | **40** | **96** | **193 / 53 / 24** |
| broadcast | 333 | 215 | 40 | 0 | 40 | 79 | 214 / 53 / 24 |
| topdown | 333 | 215 | 0 | 0 | 40 | 35 | 237 / 53 / 24 |
| chaseSettled | 333 | 215 | 82 | 62 | 40 | 55 | 237 / 53 / 24 |
| goal / finished | 333 | 215 | 82 | 38 | 40 | 71 | 237 / 53 / 24 |

\* First frame after boot: no camera captured yet, so all details keep their initial `visible=true`; the next `setPose` hides the far ones. That is also why menuHome is 193 transient / 165 settled.

- 446 scene meshes; **180 `detail_*`** total; 40 visible skinned meshes (56 skinned incl. K_Hair / K_Eyes hidden as before). `detail` per-rig totals: 22 / 28 / 20 / 20 / 30 / 20 / 20 / 20.
- Chase per-rig (distance → shown / in-frustum): rig0 6.69 m 22/22 · rig1 49.37 m 0/0 · rig2 9.79 m 20/0 · rig3 25.24 m 20/20 (stale camera; hides next frame) · rig4 84.65 m 0/0 · rig5 15.83 m 20/0 · rig6 21.94 m 0/0 (shows next frame) · rig7 12.22 m 20/0.
- `renderer.info.memory`: geometries **193** at chase vs 265 in audit §2 (hidden details are never uploaded), textures 53, programs 24 — same programs/textures as the audit. (Not a leak test; this is one snapshot.) Memory was flat in the audit's 4-loop / 60 s soak and the caches added are bounded by the 8 rig variants; no new per-frame allocations were introduced by these changes.
- Materials: **333** (368 optimiser-before / 363 audit) / **215 shader** (250). Verified live: 11 shared material UUIDs; unchanged by a kit swap.

### 2.3 HUD Canvas2D operations per frame

| op | audit baseline | optimiser before-final | verify4 chase | verify4 broadcast |
|---|---:|---:|---:|---:|
| `measureText` | 445.2 | 375 | **0** | **0** |
| `fillText` | 177.4 | 156 | 156 | 177 |
| `strokeText` | 22.0 | 16 | 16 | 16 |
| `save` / `restore` | 157.4 | 147 | 138 | 142 |
| `fill` | 100.5 | 94 | 94 | 96 |
| `stroke` | 107.5 | 98 | 98 | 103 |
| `clip` | 23.3 | 22 | 22 | 22 |

- chase total ≈ **663** counted ops vs 1,056 before-final / ~1,190 in the audit. `measureText` is gone in steady state; **5** appear on the first goal frame (new strings, cached after): `goal: measureText=5, fillText=146`.
- The optimiser's own HUD timings (SwiftShader, noisy): chase `Hud.render` 1.9–2.7 ms before → 1.1–2.4 ms after (5 frames). Indicative only; no hardware HUD/profiler re-run here. `fillText` / `strokeText` / save-restore are still per frame — static-layer caching is not implemented.

---

## 3. Visual verification

All stills: 1280×720, DPR 1, `?seed=2247`, SwiftShader; full frames inspected with the image reader, plus the crops. They are from the frozen tree (verify4, 20:58; kit front/recolor 21:01).

| file | state | observation |
|---|---|---|
| [01-menu-home.png](../shots/perf-verify/01-menu-home.png) · [01b-menu-home-settled.png](../shots/perf-verify/01b-menu-home-settled.png) | menu home, first frame / LOD settled | hero, crowd, sky cloud billboards, trees, flags all render; no hole from the deleted cloud block |
| [02-menu-kit.png](../shots/perf-verify/02-menu-kit.png) · [02b-menu-kit-settled.png](../shots/perf-verify/02b-menu-kit-settled.png) | kit locker, first frame / settled | hero at 4.9 m; kit UI and kick-off ring fine |
| [10-menu-kit-front.png](../shots/perf-verify/10-menu-kit-front.png) · [11-menu-kit-front-crop.png](../shots/perf-verify/11-menu-kit-front-crop.png) | kit locker, front-facing (deterministically stepped to rotation 5.84 rad vs camera-facing −0.579; 7.8° off) | **full front detail at 4.9 m**: both eyes, brows, mouth, hair, chest number + badge, captain armband, sleeve / shorts / sock trim, boots. Human: 22/22 detail meshes visible & in frustum |
| [03-chase.png](../shots/perf-verify/03-chase.png) · [13-chase-close-crop.png](../shots/perf-verify/13-chase-close-crop.png) | chase, 6 s simulated, human 6.69 m | **full detail**: back number 7, armband, sleeve/shorts/sock trim, boots, hair; 22/22 detail meshes shown & passing. Other visible players at 12–22 m keep their 20 details |
| [04-broadcast.png](../shots/perf-verify/04-broadcast.png) · [14-broadcast-far-crop.png](../shots/perf-verify/14-broadcast-far-crop.png) | broadcast (camera 12 m high / 22.5 m out; on-screen players 25–41 m) | far players render as complete base bodies at 25–41 m; details dropped as designed (in-frustum detail pass = 0 — the only 2 rigs inside 24 m are off-screen). Limbs, kit colours, silhouettes, name tags intact; no visible hole or pop |
| [05-topdown.png](../shots/perf-verify/05-topdown.png) | topdown (y = 74) | 0 details shown; figures read fine at distance |
| [06-chase-settled.png](../shots/perf-verify/06-chase-settled.png) | chase settled after camera switches | 4 rigs inside 24 m → 82 details shown / 62 passing; human still 22/22; 251 draws (live max) |
| [07-goal.png](../shots/perf-verify/07-goal.png) · [08-finished.png](../shots/perf-verify/08-finished.png) | real goal → finished | GOAL banner, confetti, scorer card, goal + snow FX normal; near-rig details intact |
| [12-menu-kit-recolor-frost.png](../shots/perf-verify/12-menu-kit-recolor-frost.png) | kit locker after real `K` key on a 4-win save | blue → FROST recolours the hero's jersey, trims, chest number and shorts; UI updates; no bleed to red / keeper rigs |

**Visual bottom line:** close-up LOD correctness is verified both by counts and by eye: the human at chase and kit distance keeps all 22 detail meshes including face, number and kit details. There is no face/number/glove loss at close range. ("Gloves" are keeper-only detail meshes; the human in the showcase is an outfield player with bare hands. Keepers have 14 detail meshes/rig incl. gloves and sleeves.) At 24 m a character is ~45 px tall at 720p, so far-player detail removal is not noticeable in the broadcast/topdown stills (those figures are 15–30 px).

---

## 4. Correctness review — risks and what was verified

### 4.1 LOD

- **No wrong hide at close range.** Chase human 22/22; menu hero 22/22; `detailPass` matches the visible rigs. Hysteresis 21/24 m prevents boundary flicker.
- **Camera capture is implicit and one frame stale.** `_lodCam` comes from `onBeforeRender` of the skinned meshes, so `setPose` uses the *previous* frame's camera. After a cut (menu home→kit, broadcast/topdown presets, goal camera) the first frame uses the old visibility set; it settles next frame. Measured: menuKit first frame 82 shown → 62 settled; menuHome 180 → 82. In chase the lag merely swaps which rig is shown (rig3 at 25.24 m still shown from the menu camera; rig6 at 21.94 m not yet) — the count is 102 either way; the `chaseSettled` camera state (82 shown / 62 passing) is the settled reading for its own positions. No visible artefact in any still (one 16 ms frame at most); continuous chase movement stays inside the 3 m band. **Coupling to watch:** if skinned meshes are ever hidden/skipped, or a second camera/viewport is added, `_lodCam` goes stale/ambiguous. `frustumCulled = false` on the skinned meshes is what guarantees the hook runs.
- **`frustumCulled = true` on rigid details is safe:** each is a bone child with its own merged geometry; three computes the bounding sphere and transforms it by matrixWorld. The 42 in-frustum details in chase match the visible rigs; human never culled. Skinned meshes correctly stay unculled.
- **First frame after boot:** details start visible until a camera is captured (menu transient 193 vs 165); self-corrects on the next `setPose`.

### 4.2 Shared detail materials / kit recolour

- Verified live through the real `K` key handler on a 4-win save (so frost is unlocked). Before: `kit.id=ink`; blue rigs 0,2,3 detail `kit=2f5fd0`, `numeral/trim/shorts=f7efdc`; keepers 1,4 `b4f22a`; away 5–7 `ea3338`. After: `frost`; rigs 0,2,3 `kit=e8eefc`, `numeral/trim/shorts=17121f`; keepers and away unchanged; **shared-material count stays 11**. No cross-player leak. `setKitColor` reaches both body slots and `detail.setKitColor`.
- **Risk:** the 11 shared materials are immutable *today*; any future per-player uniform change (hit flash, opacity, tint) done by traversing a rig would now affect every rig sharing that material. Keep the cache key exhaustive if a new `make()` option is added (currently colour, ramp, rim/spec/specPower, unlit, double-side).

### 4.3 HUD caches

- **No stale-width path found.** Key = full `weight roundedPx family` font string; `chars`, `texts`, `layouts` live inside that per-font cache; the layout key includes tracking; caches clear on font load / ready / `loadingdone`; both `measure()` and `text()` set `g.font` + `fontKey` before `paintText`, which is the only painter; no other `g.font =` or `paintText` caller exists. Dynamic strings that miss are measured once and cached (5 on the first goal frame). Gradients are keyed by layout span.
- Minor: `fontCaches` is a `Map` keyed by font string and is not cleared on `resize()`; dragging a window across a pixel can add a font-size entry (each map is bounded at 1,024 texts/layouts). Not a practical leak; clearing it in `resize()` would be tidier.
- Per-character `fillText` / `strokeText` still runs for tracked text (156 / 16 in chase) — measurement was optimised, drawing was not; no correctness effect.

### 4.4 Other

- **Cloud removal:** no `cloudGroup` references remain; sky cloud billboards still draw (visible in all stills); trees / rocks / flags / stadium present. The historical rng draws were kept, so seeded props are unchanged.
- **Not from the perf optimiser — `src/main.ts` marker-scale fix (20:51–20:52).** The intermediate save used `hudS` before defining it: `TS2552` ×2 and `ReferenceError: hudS is not defined` on every rendered frame (confirmed by pageerror and a keeper-check run). Fixed at 20:52:56 by `const hudS = clamp(window.innerHeight / 810, 0.62, 1.6)` (`main.ts:927`, matching `hud.ts:389`); `tsc` is 0 and all final runs pass. **Any capture taken 20:51:02–20:52:56 is invalid.** This also moves name tags to the scaled layout, visible in the final broadcast crop.
- `celMaterial.ts` untouched; 333 materials remains high (perf, not correctness).

---

## 5. Harnesses — final frozen tree

| Check | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | **0 errors** (exit 0; also inside `npm run build`) |
| Physics / gameplay probe | `node harness/probe.mjs --url=http://127.0.0.1:5173` | **PROBE 19/19 passed** (21:04) |
| Keeper mechanics | `node harness/keeper-check.mjs --url=http://127.0.0.1:5173` | **KEEPER-CHECK 13/13 passed** (20:55, 136 s) |
| HUD layout / hit tests | `node harness/hud-check.mjs` | **HUD-CHECK 21/21 passed** (21:05) |
| Kit cycle (4-win save, `K` ×4) | `node harness/kit-check.mjs` | exit 0, `{"kitCycle":["frost","gold","obsidian","ink"]}` (21:05) |
| Production build | `npm run build` | exit 0, 64 modules, 15 files (§7) |

**About the keeper-check interruptions (environment, not a failure):** before the freeze I ran `keeper-check.mjs` three times; each was cut off by a Vite full-page reload caused by a concurrent source save (`characterDetail.ts` 20:29:20 / 20:35:32 / 20:41:04, `ualRig.ts` 20:44:50). The failures were `page.evaluate: Execution context was destroyed, most likely because of a navigation`; every assertion that executed had passed (9/13, 8/13, 12/13 reached). A copy of the identical harness with only the Vite HMR WebSocket stubbed (to hold one snapshot) reached **13/13** at 20:50. After the tree froze, the **unmodified** harness ran clean: **13/13** at 20:55. `docs/qa-report.md` independently reports 13/13 as well.

---

## 6. Build & bundle size — rebuilt 20:56 on the frozen tree

`npm run build` → **exit 0**, `tsc --noEmit` clean, 64 modules, 15 dist files, one informational >500 kB chunk warning (three). `dist` is current for the frozen tree (no source change after 20:52:56).

| file | raw bytes | gzip -9 |
|---|---:|---:|
| `assets/ual-mannequin-vRGtOOSd.glb` | **7,131,968** | 2,705,026 |
| `assets/three-DLhQmREZ.js` | 646,384 | 161,809 |
| `assets/index-BO39tROL.js` | 351,180 | 121,309 |
| `assets/ual-locomotion-B2MyCpv6.glb` | 217,708 | 82,476 |
| crowd-goal mp3 | 99,485 | 97,317 |
| crowd-ambience m4a | 87,443 | 84,126 |
| kick / tackle / whistle-long / whistle-short / bounce mp3 | 163,562 | 159,893 |
| archivo-var + pixelify fonts | 46,944 | 47,000 |
| index css | 26,049 | 6,079 |
| index.html | 9,933 | 2,770 |
| **TOTAL (15 files)** | **8,780,656 B = 8.37 MiB** | **3,467,805 B = 3.31 MiB** |

- vs the audit's stale dist (8.25 MB raw / 3.42 MB gzip): raw grew +0.12 MiB (visual-overhaul JS), **gzip is slightly lower** (3.31 vs 3.42 MiB). `index-*.js` 226,367 → 351,180 B; `three` 648,538 → 646,384; CSS 25,984 → 26,049; `index.html` 6,646 → 9,933.
- **`ual-mannequin.glb` is 81.3 % of raw dist and ~78 % of the gzipped total; it is unchanged (7,131,968 B).** The audit's ~3.51 MB of unused animation clips is still there — the single biggest download/boot win remains open. Everything is comfortably under the 20 MB gate.

---

## 7. Verdict & what is still worth fixing

**Verdict: yes, the optimisation helped — substantially for draw submission — and I found no correctness regression in the optimiser's changes.** Same-protocol: chase **−138 draws (−40.5 %)**, broadcast **−180 (−50.8 %)**, topdown **−180 (−49.7 %)**, tris **−14.7 % / −18.6 %**, materials **−35**, HUD `measureText` **375 → 0 / frame**. That attacks exactly what the audit identified as the CPU bottleneck (300+ draws, 363 materials, 445 `measureText`). Close-up detail and kit recolour are intact. I did **not** re-measure hardware frame time (SwiftShader timing is invalid); the audit's "60 fps with thin headroom" baseline needs a hardware re-profile to convert these counts into an fps number. Expect a real but not 2× win.

### Top 3 still worth fixing

1. **Skinned rig bodies are now the dominant player cost and never cull.** 40 visible skinned draws / **114,840 tris** in every phase (5 per rig, `frustumCulled = false`) — 40/203 = 20 % of chase draws, 40/174 = 23 % of broadcast draws, ~32 % of chase triangles. Add a per-rig world-bounds test (hide the whole rig / its skinned meshes when its sphere is outside the frustum) and/or a lighter far skinned mesh. That is the next draw-count lever after detail LOD.
2. **HUD static-layer cache.** `measureText` is solved, but every frame still issues 156–177 `fillText`, 16 `strokeText`, 138–142 `save/restore`, 22 `clip` — ~660 Canvas2D ops for mostly static plates, labels and ability chips. Paint the static chrome once per layout/role into an offscreen canvas (or Path2Ds) and redraw only clock/score/stamina/charge/radar/markers. (Audit R2's second half; not done.)
3. **Material cache + remaining small draws.** 333 materials (215 ShaderMaterial) for 174–251 draws; add the parameter-keyed `celMaterial` cache for immutable world materials (keep kit/mutated ones out), then merge/instance the 24 banner flags and the 24 blob/ring/passHi draws (audit R3). FX glow-pool compaction is a small bonus.

**Also open (lower priority / mobile):** strip the ~3.5 MB unused mannequin animation clips (still 81 % of raw dist); try the LOD hide threshold at 18–20 m for further detail savings (24 m is conservative); cap pixel ratio / consider AA off at DPR ≥ 1.5 / drop `preserveDrawingBuffer` (untested at DPR 2); `goalDetail.waveCloth` per-frame `computeVertexNormals()`; 1,500 snow points; clear `hud.fontCaches` on resize.

### Correctness risks to carry forward

- **LOD camera capture:** one-frame lag + hidden dependency on a visible skinned mesh's `onBeforeRender` + single-camera assumption. Add a comment/guard if cameras or mesh visibility change.
- **Shared detail materials:** safe today (verified via kit swap) but must stay immutable; any future per-rig material mutation by traversal would leak across rigs.
- **HUD caches:** no stale-width path found; only theoretical font-size-map growth on resize.
- **`main.ts` `hudS` fix:** verified on the frozen tree (main.ts:927 + uses at 1007/1010); the 20:51 intermediate save broke runtime and tsc — make sure the final two-part patch is what is committed.
- **No hardware timing / no soak re-run** on the post-optimisation tree. The audit's hardware numbers remain the only timing evidence; the caches added are bounded by 8 rig variants, and the changes add no per-frame allocations.

---

## 8. Snapshot, evidence, reproducibility

**Frozen tree verified (SHA-256 prefix, mtime; `src` newest = 20:52:56, no edits during the final runs):**

```
main.ts             CE43577EAD10  20:52:56    characterDetail.ts  8A6C327BF64C  20:43:27
ualRig.ts           C4AB61FDCD02  20:44:50    hud.ts              D19EA78F6E36  20:16:20
world.ts            0AE938C35C35  03:46:50    weather.ts          0E0874853F18  03:42:26
fx.ts               F98B880C29F5  04:00:38    goalDetail.ts       77C25CBFD2ED  03:45:16
ballTrail.ts        B5FA9191D005  03:40:13    puffs.ts            650F773E3552  03:39:53
cameraRig.ts        9A93DF98539D  19:46:08    celMaterial.ts      A427C8DBD371  02:08:27
index.html          7D4051AC5AA3  20:17:16
```

**Runs (all final, frozen tree unless noted):** `verify4` — phase stats + CDP scene audits + stills (20:58); `kitlive3` — deterministic front-facing + real-`K` recolour with detail-material audit (21:01); `quickstats` — second stats pass on the 20:44:50 geometry before the marker fix (20:48); `npm run build` (20:56); `tsc` (20:53, 20:56); `keeper-check` 13/13 (20:55); `probe` 19/19, `hud-check` 21/21, `kit-check` (21:04–21:06). Raw JSON/logs live outside the repo at `%TEMP%\ink-perf-verify\` (`verify4.json`, `kitlive3.json`, `quickstats.json`, `build-final.log`, `harnesses-final.log`, `keeper-final2.log`); the temp scripts were not committed.

**Repo evidence:** optimiser artifacts `shots/perf/perf-optimizer-before-final.json`, `perf-optimizer-after-final.json`, `perf-audit-before.json`, `perf-audit-after.json`; harnesses `harness/_perf-optimizer.mjs`, `harness/_perf-audit.mjs`; QA cross-check `docs/qa-report.md` (its own keeper 13/13 / probe 19/19 / hud 21/21 / 8.37 MiB build agree); audit baseline `docs/perf-audit.md` §2–§4.

**Screenshots (`shots/perf-verify/`):** `01-menu-home.png`, `01b-menu-home-settled.png`, `02-menu-kit.png`, `02b-menu-kit-settled.png`, `03-chase.png`, `04-broadcast.png`, `05-topdown.png`, `06-chase-settled.png`, `07-goal.png`, `08-finished.png`, `10-menu-kit-front.png`, `11-menu-kit-front-crop.png`, `12-menu-kit-recolor-frost.png`, `13-chase-close-crop.png`, `14-broadcast-far-crop.png`.
