# Code review — visual overhaul checkpoint (`2464a40`)

Reviewed: `git diff 2297dcc..2464a40 -- src/ index.html`, plus the working tree.
Method: full read of the changed hot paths (`main.ts`, `fx/*`, `cameraRig.ts`, `ualRig.ts`,
`characterDetail.ts`, `celMaterial.ts`, `textures.ts`, `hud.ts`, `stadium.ts`, `goalDetail.ts`,
`weather.ts`, `sky.ts`, `puffs.ts`, `world.ts`), `npx tsc --noEmit`, GLB animation-channel
inspection, and a few Playwright probes against the running dev server (1280×720 and
1920×1080 desktop, 844×390 touch) to confirm layout/hit-test claims.

> **Working tree moved during this review.** While I was reading, a mobile-HUD pass
> (and a keeper-kit pass) landed uncommitted edits to `index.html`, `src/ui/hud.ts`,
> `src/players/characterDetail.ts`, `src/players/ualRig.ts`, `README.md`, and added
> `docs/VISUAL-OVERHAUL.md` + `harness/_mob-*.mjs`. Line numbers below are for
> **commit `2464a40`** unless explicitly marked “WT”. Where the uncommitted tree has
> already fixed a finding I say so. Re-check `src/ui/hud.ts` / `index.html` line numbers
> before applying anything there.

## Totals

| Severity | Count |
|---|---|
| P0 | 1 (pre-existing, already fixed by the in-flight WT mobile pass — must be kept/committed) |
| P1 | 3 |
| P2 | 10 |

Typecheck is clean (`npx tsc --noEmit`, exit 0 at `2464a40` and on the current WT).
A scripted smoke run (`play → kick → goal → countdown → play → finished`) raised no
page errors.

---

## P0 — bugs / regressions

### P0-1. Hidden desktop ability chips still eat taps on touch devices (commit `2464a40`)

**Where:** `src/ui/hud.ts:1218-1235` (`abilityRects` / `hitAbility`), `src/ui/hud.ts:418`
(column is not painted when `st.touch`), `src/main.ts:316-337` (window `pointerdown`
listener, capture = true).

`render()` only paints the ability column when `!st.touch && !compact`
(`hud.ts:418`), but `abilityRects()` / `hitAbility()` only check `compactAt()`
(`hud.ts:1185-1188`). On a touch device in a **landscape viewport that is not compact**
(e.g. 844×390, 800×450, tablets) the 8 desktop chip rects are still returned and are hit-
testable. `main.ts:316` listens on `window` in the capture phase, so it runs *before*
the touch buttons; when `hitAbility()` matches it calls `e.preventDefault();
e.stopPropagation(); fireAbility(act)` and the tap never reaches the on-screen button.

Runtime evidence at 844×390, `hasTouch` + `isMobile` (pre-WT-fix `hud.ts`):

```
abilityRects() -> 8 rects, e.g. flick: x=752.24 y=237.48 w=75.64 h=18.6
#t-kick rect  -> x=734 y=206 w=88 h=88   (centre 778,250)
hit test at KICK centre -> "flick"
```

So tapping **KICK** (and PASS / TACKLE / the upper-right cluster) fires a hidden
**FLICK/SHOOT/…** action instead of setting the hold-to-kick touch state. This is
pre-existing logic, but it is live in the checkpoint build and the commit touched
exactly these paths.

**Fix (already in the current WT — keep it, and commit it):** `abilityGeom()` now returns
0 when `document.body.classList.contains('touch')` (WT `hud.ts`), which makes
`abilityRects()`, `debugAbilityRects()` and `hitAbility()` agree with the paint again.
A second, independent guard in `hitAbility()` (e.g. `if (!this.paintedAbilityColumn)
return null`) would make the contract harder to break again; the paint pass and hit
test should stay driven by one predicate.

---

## P1 — should fix

### P1-1. `#onboard` now overlaps the score bug on any viewport taller than ~795 px

**Where:** `index.html:20` (`#onboard { top:106px }`), `src/ui/hud.ts:751-755` and
`hud.ts:1146`.

The HUD is drawn in a scaled coordinate space: `s = clamp(h / 810, 0.62, 1.6)`
(`hud.ts:389`), the score bug is `py = 12*s`, `ph = 96*s` → bottom `108*s`, and the
in-canvas controls ribbon (which the onboarding strip replaces) starts at
`(12 + 96 + 9) * s = 117*s` (`hud.ts:1146`). The new DOM strip is pinned at a raw
`106px`, so it lands *inside* the scaled score bug above 1× and *above* where the
ribbon belongs on small screens.

Measured at 1920×1080 (`s = 1.333`): `#onboard` occupies y 106–139.5 px, the score bug
occupies y 16–144 px. It starts overlapping at `108*h/810 > 106` → `h > ~795 px`.
Because `#onboard` has `z-index:25` and `#hud` is unlayered, the strip paints over the
bottom of the score bug.

**Fix:** stop hard-coding CSS pixels against a scaled canvas. Either
- set the top from `Hud.resize()` together with the scale
  (`onboard.style.top = (108 * s + 8) + 'px'`, or a `--hud-s` custom property), or
- drop the DOM strip and reuse the existing canvas controls ribbon (it already yields
  when `onboardingVisible()`), or
- compute it in CSS with the same clamp:
  `top: calc(108px * clamp(calc(100vh / 810px), 0.62, 1.6) + 8px)` (and mirror the
  `compactAt` rule if needed).

Note the same class of bug for `#t-cam`/`#t-pause` at `top:122px`: the radar ends at
`(12 + 136)*s` = `148*s` (in ≥1.0 scaling), so on a touch viewport the PAUSE button can
overlap the radar's lower-right corner. It overlapped at the old `top:64px` too, so this
is not a new regression, but tying the buttons to `(148*s + 8)` while you are there
would fix both.

### P1-2. Ball texture costs ~207 ms on the main thread at boot (comment claims ~70 ms)

**Where:** `src/render/textures.ts:449-527` (`makeBallTexture`, 768×384, per-texel sphere
maths), called synchronously from `src/main.ts:135` during module evaluation.

Measured in the headless Chromium on this machine by wrapping
`createImageData`/`putImageData` for the 768×384 context: **207 ms** between
`createImageData` and `putImageData` (the comment at `textures.ts:450-452` says “~70 ms
one-off at boot”). It is a single blocking task before the first frame, on top of the
new per-texel atlas/stadium/character-detail work. On a mid/low-end phone that is a
visible extra hitch before play; the rest of the commit goes to lengths to keep frames
cheap, so this is the one place where boot was made heavier.

**Fix (cheap → bigger):**
- drop the map to 512×256 (still ~2–4× oversampled for the ball's on-screen size) or
  reduce the per-texel work (5-face/arc check only when inside a hex; the nearest-vertex
  + 5-face prefilter is already good, so measured cost scales linearly with W·H);
- or ship the generated texture as a static asset (`public/ball.webp/png`) —
  no JS at boot at all;
- or defer it: start with a flat white ball texture and swap in `makeBallTexture()`
  after the first rendered frame (or build it in an `OffscreenCanvas` worker).
- Update the comment to the real cost.

### P1-3. Name-tag layout is in raw CSS px while the HUD draws tags scaled by `s`; drop band also disagrees with the accept band

**Where:** `src/main.ts:1004` (clamp half-width), `src/main.ts:1131-1150` (de-overlap +
drop), `src/ui/hud.ts:1701-1712` (paint; HEAD line numbers).

`hud.drawMarkers` draws at scale `s` (or `0.84*s` in compact): `tagSize = 12*s`,
`padL/padR ≈ 8*s`, `pillH = 20*s`. `main.ts` models the pill with fixed constants
(`aw = max(56, label.length*9 + 30)`, 30 px vertical step) independent of `s`.
Consequences:

- `s = 1.333` (1080p): a 7-char name pill is ~1.33× wider than the model → overlapping
  pills are still possible at the large end. At `s = 1.6` the model is ~35–40% too
  narrow.
- The drop threshold `y < 124` is unscaled too. The score bug bottom is `108*s`
  (`hud.ts:751-755`): at 1080p that is **144 px**, so tags in y 124–144 are kept and
  still overlap the score bug.
- **Accept/drop band gap:** markers are accepted at `s.y > 118` (`main.ts:1001`) but
  dropped at `y < 124` (`main.ts:1149`). A marker with y ∈ (118, 124) — **including
  YOU** — is generated and then dropped. (YOU is sorted to index 0, so it is never
  *pushed* by the de-overlap loop; the loop starts at `mi = 1`. The 118–124 gap is the
  only way YOU can be lost today.)
- Dropped markers are removed only after the whole layout pass, so a tag that will be
  dropped still pushes later tags up (cascading drops).

**Fix:** do the layout in the same units the HUD paints in. Either
- pass `s` (and `compact`) into the marker-layout block and scale `aw/step/124`, compute
  the real pill width with the same metrics the HUD uses (or accept a small shared
  `markerPillWidth(label, s)` helper exported from `hud.ts`), and use
  `dropY = 108*s + 8`; or
- better, move the de-overlap into `Hud.drawMarkers` (it already has `s` and `measure`)
  and keep `main.ts` purely projecting positions. Keep `YOU` anchored and never drop it
  (clamp `y` to the drop line instead).
- Use one threshold for accept and drop (`s.y > dropY`).

---

## P2 — nits / cleanup

1. **`setCelColor()` drops an explicit ramp** — `src/players/characterDetail.ts:1161-1165`
   builds `trim` / `trimShorts` / `trimSocks` with the multiplier ramp
   `trimRamp = [0.64, 0.82, 0.94, 1.0]`; `setKitColor` (`:1192-1204`) calls
   `setCelColor()` (`src/render/celMaterial.ts:436-450`), which rebuilds with
   `buildRamp(hex, undefined)`. After the first kit change those slots silently switch to
   the derived violet-shadow ramp (noticeably darker in shadow) — and `uRampCount`
   changes. Store the original `opts.ramp` on the material (e.g.
   `mat.userData.rampOpt`) or add a `ramp` argument to `setCelColor` and pass it.
2. **Per-frame normal rebuild for the 4 pennants** — `src/world/goalDetail.ts:418-435`
   (`waveCloth`) calls `geometry.computeVertexNormals()` every frame for every cloth;
   three allocates ~5 `Vector3` per call and recomputes 13×4 verts. That is ~20 objects /
   frame of garbage + CPU for a decorative wave. The cloth is a cel-lit material, so
   normals are needed, but they can be computed analytically from the wave (or updated
   every other frame / only while on-screen). Low priority, but it's the only new
   per-frame allocation I found in the render loop.
3. **Dead identifiers added by the overhaul** — `src/ui/hud.ts:121,131-133`
   (`GOLD_DEEP`, `GREEN_HI`, `GREEN_DEEP`, `PINK_EKG` now unused), `src/ui/hud.ts:330`
   (`pw` unused in `hitPlay`), `src/world/stadium.ts:125` (`INK_SOFT` unused).
   Pre-existing: `src/world/world.ts:240-241` (`sunAwayX/Z`), `src/main.ts:5,18,45,52`
   (`damp`, `applyCel`, `isCrazyGames`, `app`), `src/core/input.ts:52` (`canvas` ctor
   param), `src/ui/hud.ts` `GOLD_DEEP` family. `--noUnusedLocals` reports ~30 of these;
   none are in the new modules' hot paths. The diff adds no `console.log`, `debugger`
   or new `as any` (only the pre-existing `window.__STRIKER__` harness hook).
4. **Keeper's pass-target preview uses the wrong aim** — `src/main.ts:927-929`:
   `gameplay.previewPassTarget(players, aims[0].x, aims[0].z)` should be
   `aims[HUMAN.id]` (or `aims[HUMAN.id] ?? aims[0]`). It is worse for `role=keeper`:
   the keeper's throw is auto-targeted by `chooseThrowTarget()` (gameplay.ts:600), not
   by `aims`, so the gold “this is who RMB hits” ring is misleading for a human keeper.
   Either use `chooseThrowTarget` for the gold ring when `HUMAN.role==='keeper'` or hide
   the pass-option rings for the keeper. (Pre-existing line, but a role=keeper edge case
   worth fixing while the HUD is being reworked.)
5. **FX / weather / world keep animating while `match.paused`** — `src/main.ts:1018`
   `fx.update(dt, camera)` and `weather.update(dt, camera)` (`main.ts:919`) receive the
   real frame `dt` even when paused, and `ballVisual.update(dt, _bp, ball.vel, …)` keeps
   spinning the ball from the frozen velocity. Snow/crowd continuing is arguably
   intentional ambience, but bursts, the ink trail and confetti ageing out behind the
   pause overlay is not. Pass `match.paused ? 0 : dt` to `fx.update`/`ballVisual.update`
   (or freeze only the transient FX).
6. **`chargeRing` only has 6 of 8 rings** — `src/fx/fx.ts:166` (`for i < 6`), while
   `main.ts:976` calls `fx.chargeRing(i, …)` for all 8 players (indices 6–7 no-op).
   Pre-existing, but now that `Fx` is otherwise pooled-for-8 (`Chunk`/`Confetti` etc.)
   it is an obvious off-by-two: create `players.length` rings (8).
7. **Glow colour buffer re-uploaded per emission** — `src/fx/fx.ts:237-238`: every
   `glow()` calls `mesh.setColorAt(i, …)` then sets `instanceColor.needsUpdate = true`;
   a `kickBurst` emits 30–45 in one physics step, so the whole 600×3 float buffer is
   marked dirty repeatedly per step. Set a `colorDirty` flag and flip
   `instanceColor.needsUpdate` once at the end of `update()` (or in `ballTrail`).
   Same pattern in `Confetti.emit` (`debris.ts:251-253`) — only 150 calls though.
8. **`ualRig` snapshot list is hand-maintained and narrower than `ANIMATED`** —
   `src/players/ualRig.ts:616-619` (`deltaBones`) covers every bone that `delta()` and
   the hips offsets touch *today* (I checked every `delta(...)` call site, and parsed
   `ual-locomotion.glb`: the only translation track among delta bones is `pelvis` and
   all rotation tracks of delta bones are covered → the fix is correct now). But
   `ANIMATED` (`:270-277`) contains `spine_01/02`, `neck_01`, hands, clavicles etc.
   that `delta()` *can* target (it only needs `parRestQ`), and none are in `deltaBones`.
   A future `delta(neck_01, …)` would silently reintroduce the stacking bug. Derive
   `deltaBones` from `ANIMATED` (or from a `Set<Bone>` touched by `delta()` +
   `hips.position`), or add a dev `console.assert(deltaBones.includes(bone))` inside
   `delta()`.
9. **Camera kickoff gate trusts formation, not phase** — `src/camera/cameraRig.ts:643-652`
   `kickoffFormation()` only checks the human's XY spot, ball-near-centre and speed;
   it does not know `match.phase` or that the other 7 players are at kickoff spots.
   Today it is only consulted on `snap()` / explicit `kickoff()` (startCountdown and
   the harness `setCameraPreset`), so it is safe; but any future `snap()` during play
   while the human happens to stand at (−12, 0) with the ball at centre will start a
   phantom 1.05 s swoop. Consider passing a `kickoff` flag in `CameraCtx` or checking
   `match.phase === 'countdown'` from the call site.
10. **Per-frame marker objects + a small `fixedStep` alloc (pre-existing)** —
    `src/main.ts:1005-1009` allocates a fresh marker object per player per frame, and
    `fixedStep` allocates `new Array(players.length)` + `players.map(() => emptyIntent())`
    every step in non-play phases (`main.ts:753,775`). Not introduced here (the marker
    object existed before), but the new de-overlap pass is now iterating on them; if
    you're touching the file, a fixed pool of 8 marker objects would remove the last
    obvious per-frame garbage.

---

## Verified OK (and the evidence)

- **`ualRig` PropertyMixer snapshot/restore is correct for the current clips.**
  Read three r185's `PropertyMixer.apply()`: it skips `binding.setValue()` when the two
  alternated accumulators are equal, which is exactly the repeat-frame case the comment
  describes. `ual-locomotion.glb` has rotation tracks on 65 nodes and translation/scale
  tracks on many; the procedural layer only writes `quaternion` of the 13 `deltaBones`
  plus `pelvis.position`/`hips.position` offset (jump, ready drop, dodge, dive) — all
  covered by the restore at `ualRig.ts:799-803`. `delta()` calls only ever target bones
  in that list. No per-frame allocation (13 quaternion copies in, 13 out per rig;
  13 clones at rig build). Snapshot is refreshed *after* `mixer.update(0)` and before
  the procedural deltas, which is the right order.
- **`main.ts` FX wiring/order.** `fx.ballTrail()` and `fx.playerBursts()` run in
  `fixedStep` after `handleEvents()` and after the physics step (so a kick step's
  samples and a dodge/shield rising edge are seen in the same step); they are after
  the `match.paused` early-return. `fx.reset()` + `clearFlightTrail()` +
  `ballVisual.reset()` all run in `startCountdown()`; `fx.reset()` also resets
  `prevJumpT`/`prevShieldT` so a kickoff can't fire a stale landing/dodge edge.
  `fx.update()` is now actually called each rendered frame — it was never called by
  the old `main.ts`, so this is a fix, not just a rename.
- **Jump-landing / dodge edge detection.** `jumpT` ticks upward from 0 and `jumpAir`
  is 0.55 (`gameplay.ts:253`, config), so the `prev < jumpAir && js >= jumpAir && js <
  jumpAir + 0.4` window fires once on the landing step; the kickoff reset to 9 is
  outside the window. `shieldT` is set once to 1.2 in `gameplay.ts:293`; the rising
  edge fires one `dodgeBurst` per activation.
- **`queueTouchDodge` pulse.** `input.update` ORs `touchDodgePulse` into
  `intent.dribble`, then clears it at the end of the *same* update; gameplay detects
  the press with `dribble && !dribbleWasHeld`, so the several 120 Hz steps a 30/60 Hz
  frame may run only trigger one dodge. It composes correctly with held Space /
  `touchDribble` / pad (it cannot release a held input) and with `clearEdges()`.
  `touchDodgePulse` is an instance field initialised at construction even though it is
  declared after the constructor (class-field order is fine with ES2022 semantics).
  No keeper path: `KEEPER_ABILITIES` has no `dodge`, and `dribble` on a keeper is the
  documented jump.
- **Markers: sort / splice / empty list.** The comparator
  `(b.you?1:0)-(a.you?1:0)` puts the one `you` marker first (stable sort for the
  rest); the splice loop walks downwards so removing during iteration is safe; an
  empty array is a no-op. YOU (index 0) is never pushed by the de-overlap loop; it can
  only be dropped by the 118–124 gap noted in P1-3. `Math.max` widths are consistent
  between the x-clamp and the de-overlap (`aw/2 = halfW`); the only mismatch is the
  missing `s` scale.
- **Ring / aura / pass-highlight gating.** `rg.visible` and
  `shieldAura.group.visible` are set to false in `goal`/`finished` (and set back in
  play/countdown); `showHi` is now gated to `phase==='play'`; `fx.chargeRing` still
  drives its own opacity/visibility; the HUD is skipped while the DOM menu / scorecard
  owns the screen.
- **`InkBallTrail`** (ballTrail.ts): ring-buffer index arithmetic is sound for
  wrap-around; index buffer capacity `47*9*6 = 2538` matches the maximum draw range;
  indices stay < 480 (Uint16 safe); draw range is in indices; `clear()` on a >6 m jump
  re-bases `head`; expiry removes oldest correctly; the RGBA vertex-colour attribute
  (`itemSize 4`, `transparent: true`) is supported by three's `USE_COLOR_ALPHA` path;
  no per-frame allocation (all scratch module-level, typed arrays reused).
- **`ballVisual`**: centre keeps the underside anchored
  (`pos.y - r + visualRadius*sy`), the manual `T·S·R` matrix is index-correct for
  world-up squash with a rolling quaternion, rolling axis `(vz,0,-vx)` is `up × v`, and
  `reset()` clears spin/squash/priming. No allocations per frame. `mesh.matrixAutoUpdate
  = false` is paired with an explicit `_mat` copy + `matrixWorldNeedsUpdate = true`.
- **`weather`**: 2 000 flakes in typed arrays, one draw; camera-follow modular wrap
  handles `dt <= 0`; the sprite is a 64 px canvas; `uHeightPx` refreshed in
  `onBeforeRender` from the real canvas height (handles the adaptive-resolution
  governor); box bounds exclude huge float drift via `floor` re-basing. No per-frame
  allocs.
- **Camera kickoff gate values match `resetKickoff()`** (match.ts:47-60):
  striker `(-12, 0)`, keeper `(-(HALF_L−1.6), 0)` = `(-68.4, 0)`, ball `(0, r, 0)`,
  `KICKOFF_KEEPER_X`/`KICKOFF_STRIKER_X` match; velocities are zeroed by the reset. The
  sweep finishes inside the 3.2 s countdown; `startSwoop` re-arms `snap`, resets
  `yawCur/pitchCur/roll/bcInitDone`; `setMode` cancels an in-flight swoop. Chase/broadcast/
  keeper controllers allocate nothing per frame.
- **HUD text caches** (hud.ts:585-642): `fontCaches` is keyed by the full
  `weight size px family` string and is cleared on `fonts.load(...)` / `fonts.ready` /
  `loadingdone`, so fallback-font metrics cannot stick; `trackedLayout` is keyed by
  `tracking|text` inside its per-font cache and `paintText`/`measure` both set
  `g.font` + `fontKey` before use; gradient caches are keyed by the layout span they
  were built for (`chargeGradKey = cx0|cw`, `flashGradKey = w|h`). No stale-cache bug
  found. `debugAbilityRects()` and `drawAbilityColumn` share `abilityGeom`, and the
  pointer hit test uses the same skew formula as `slantPath`, so hit rects match paint
  (on desktop / compact) — the touch gap is P0-1.
- **Cel material**: `uRimCoolColor` is added to `FRAG_MAIN`, the uniforms factory and
  the `CelOptions` interface consistently; default `HEX.rimCool` exists in the updated
  palette (and `PAL` is generated from it); pre-scaled rim gains (1.45× warm, 0.85×
  cool) match the shader's blending; `uRimPower` is clamped. The instanced outline path
  (`applyCel`) is unchanged by this commit and new instanced users (`SnowChunks`,
  `Confetti`, `SprintPuffs`, stadium crowd) keep fixed instance counts, so the shared
  `instanceMatrix` hull placeholder issue seen with `rocks.count = placedCount` is not
  re-introduced here.
- **`characterDetail`**: geometry plans are cached per variant; non-kit materials
  cached by a key including colour + ramp + rim/spec/unlit/side params; kit materials
  stay per-rig because `setKitColor` mutates them. No per-frame work at all (rigid bone
  children). `setDetailVisible` toggles the bone-local groups. `setKitColor` reaches
  both the ualRig body slots and `detail.setKitColor` (including the default boot
  `applyEquippedKit` and the kit-editor `setKitColors` path). Module-level caches are
  app-lifetime, bounded by the 8 rig variants — no leak in a single-page session.
- **LOD**: `_lodCam` is captured in `onBeforeRender` of the visible skinned meshes (one
  camera in this app), `updateDetailLod` runs at the top of `setPose` after the rig
  group has been positioned for the frame; hysteresis 21/24 m; never hides the human at
  chase/keeper/menu distances. Per-frame cost is one `getWorldPosition` per rig.
- **`index.html` / diff hygiene**: no new `console.log`, `debugger`, `@ts-ignore` or
  `as any` in the diff; no new harness files in `src` (`harness/_mob-hud.mjs` and
  `harness/_mob-states.mjs` are untracked scratch scripts from the concurrent mobile
  pass — decide whether they ship). `createObjectModel` is *used* by the pre-existing
  `human-demo.html`/`img2-demo.html` entry points and is not part of this commit.
