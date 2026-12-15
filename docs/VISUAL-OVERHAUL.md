# INK STRIKER — Visual overhaul

**Snapshot:** commit `2464a40` ("Visual overhaul checkpoint: characters, stadium, sky, HUD, FX, camera, ball"), 15 Dec 2026. Uncommitted working-tree edits present while this was written are called out in the addendum under [HUD](#hud); the rest of the tree is the commit.

This file describes the current visual systems as implemented in the source: `src/players/{characterDetail,ualRig}.ts`, `src/world/{stadium,goalDetail,weather,world}.ts`, `src/render/{sky,celMaterial,palette,textures,puffs}.ts`, `src/fx/{fx,ballTrail,ballVisual,debris}.ts`, `src/camera/cameraRig.ts`, `src/ui/hud.ts`, `src/ui/menu/menu.css`, `index.html`, `src/core/input.ts` and `src/main.ts`.

`docs/visual-review.md` and `docs/perf-audit.md` are earlier snapshots and are left untouched as history. Where a number comes from one of them, the snapshot is named. No file in `src/soccer` changed in this commit: physics, AI, scoring and rules are untouched. The only gameplay-path edit is the HUD DODGE chip feeding the existing dodge input (see [HUD](#hud)).

## Goals

The pass is presentation work in six parts:

- give the match a venue — a four-stand stadium and snow-banked perimeter instead of a bare touchline;
- give all eight UAL2 rigs an identity — procedural faces, hair, kit numbers and trim, a captain armband, keeper sleeves and gloves;
- unify the dusk look — six-band sky with sun/moon/stars, cloud billboards, snowfall, an authored snow ramp, two-tone rim and stepped fog;
- rebuild props and feedback — snow-loaded goals, waving flags, an ink ribbon, cel debris and confetti, a spinning/squashing ball;
- make the HUD and menu one charcoal/ice/gold system using the bundled **InkPixel** and **InkDisplay** faces;
- pay for it — batch and instance static geometry, pool FX, LOD the player detail, cache HUD text metrics, and add review harnesses.

Among the pre-fix items in `docs/visual-review.md`, the current code gates and de-overlaps name tags, moves the radar/chips into a compact layout on narrow HUDs, raises the broadcast look height so the stadium fills the frame, brightens the menu scrim, and halves the sprint-clod sizes.

## Character system

`src/players/characterDetail.ts` (new) dresses the existing UAL2 mannequin; `src/players/ualRig.ts` creates and drives it.

- **Replaced body parts.** The GLB's painted "swim-cap" hair shell (`K_Hair`) and buried eye patches (`K_Eyes`) are hidden. A head shell with ears, eyes (sclera, pupil, two highlight sparks, upper lash), tapered brows, a wedge nose and a mouth are built procedurally. Six face presets pair with six hairstyles:

| style | face | hair |
|---|---|---|
| 0 | hero — smirk | short crop |
| 1 | sharp — flat | side part |
| 2 | bright — grin | curls / afro |
| 3 | calm — flat | buzz |
| 4 | friendly — grin | headband |
| 5 | confident — smile | longer top |

The eight rigs use styles `[0, 5, 3, 1, 4, 2, 0, 5]` in `main.ts`.

- **Kit.** Collar roll and V-neck trim; pixel (5 × 7 bitmap) numerals on the chest and back; sleeve cuffs and sleeve stripes; shorts side stripe and hem cuff; sock turnover bands; boot side stripes and gold lace stripes. Squad numbers are `[7, 1, 4, 3, 1, 9, 5, 2]`; the first rig built (the default striker, id 0) is captain by default; the captain wears a gold armband with ink rims on the left upper arm. `opts.number` / `opts.captain` can override either.
- **Goalkeepers.** Long kit sleeves over the forearms; padded glove with mitten shell, thumb, two knuckle guards, trim ring, chunky cuff and wrist strap.
- **Attachment.** Geometry is authored in the GLB's bind-pose space and parented to the bones (`Head`, `spine_03`, arms, thighs, calves, feet, hands), so it rides the animation rigidly with zero per-frame work. Kit-colour parts re-tint in place through `setCelColor` (`setKitColor`), so the kit editor reaches the detail layer too.
- **Materials and caching.** Only the cel pipeline is used. Non-kit detail materials (ink, paper, spark, gold, glove, etc.) are shared through a parameter-keyed cache; kit slots stay per-player because they are mutated in place. Geometry plans are cached by `style|gk|captain|number`. Detail geometry adds 20–30 meshes per rig (180 across the eight rigs).
- **LOD.** All detail groups hide beyond 24 m from the camera and return inside 21 m (hysteresis). The camera position is captured from the skinned body's `onBeforeRender` (at most one frame stale). Detail meshes are rigid bone children and use `frustumCulled = true`; the skinned body stays always-drawn and is not LOD'd. In the restaged chase frame only 42 of the 180 detail meshes were submitted (0 in broadcast and top-down).
- **Idle life.** `ualRig` adds a standing-only layer: the library `Idle_No_Loop` looks at the floor and pins the arms to the ribs, so the head is lifted and breathing sway / soft elbows are applied while standing. It fades out for movement, kicks, slides, dives, celebrations, holding the ball, etc.
- **Mixer fix.** Before sampling a clip, the bones touched by procedural deltas are restored to the pure clip pose, then re-snapshotted after `mixer.update(0)`. This stops three's "skip unchanged bindings" optimisation from stacking the keeper's ready-stance hip offset under `simulate()` / paused frames. `harness/keeper-pelvis-check.mjs` guards it.

## Stadium & environment

`src/world/stadium.ts` (new) builds the bowl; `world.ts` calls `buildStadium()`, forwards `update()` and relocates seeded trees outside the stadium clear zones. The old floodlight poles and the dead cloud block were removed from `world.ts`.

- **Stands.** Four terraced bleachers: far touchline 116 m × 8 rows (roofed), near touchline 100 m × 3 rows (open terrace), both end stands 44 m × 8 rows (roofed). Team-tinted sections (blue / gold / red), steel roofs with posts, ribs and end frames, aisle stairs, snow on every tread lip and roof, roof banners and bunting swags.
- **Dugouts and snow.** Dugouts at x = ±36: 6.9 m frame, bench, team-colour backs, gold trim, snow roof and three seated substitutes each. Ploughed snow banks line the far touchline ridge (dugout bays left open), the near touchline, both ends, every mast plinth, the corners and the feet of the ad boards and flag poles.
- **Crowd.** About 2.4k fans in two `InstancedMesh`es (normal geometry + a "cheer" geometry with raised arms, ~11 % of seats). The perf audit counted 2,443 (2,180 + 263) on its snapshot. Per-instance body colour and skin/hat head; a custom shader does a per-instance-phase bob, one cel light step toward `SUN_DIR`, violet shade and 4-step fog. Only `uTime` changes per frame; no per-frame buffer upload. The crowd is ambient-only — it does not react to goals or play.
- **Advertising.** 72 double-sided boards: 30 per touchline plus 6 behind each goal. Eight designs (INK STRIKER / SNOW LEAGUE / DUSK CUP / stripes / checkers) come from one 2048² canvas atlas that also carries the scoreboard, ink/snow roof banners, lamp panel, glow sprite, 16 solid swatches, wall/fascia bands and bunting pennants.
- **Floodlights.** Four towers at (±86, ±54): concrete plinth, 20.6 m tapered dark mast, base braces, team band and gold collars; a 7.0 × 3.2 m hooded head aimed at the pitch with a snow cap, emissive lamp atlas, additive halo and ground-spill quad. Glow opacity breathes by ±0.07.
- **Scoreboard.** 15.2 × 3.8 m unlit panel at 12.4 m above the red end, with snow cap, posts and braces.
- **Budget.** The whole stadium is 10 draw calls — concrete, snow and steel (each main + outline hull), one atlas mesh, one additive glow, two crowd meshes — and 122,880 tris (84,488 of them crowd). It is fully merged/instanced; `update` sets `uTime` and glow opacity only.

## Sky & weather

`src/render/sky.ts`:

- **Dome.** An inverted sphere (r = 700) with six hard horizontal bands (deep below → below → horizon → mid → upper → zenith), stepped warm afterglow in three arcs on the sun side, sparse hard-dot twinkling stars above roughly 22° elevation, a low two-tone moon (10.5° elevation, opposite the sun, with craters and hard halo rings) and a cream sun disc with stepped halo rings, drawn last at `SUN_DIR` (24° elevation).
- **Clouds.** 22 flat billboards — 10 high banks around the horizon and 12 low far banks — built from eight painted cut-paper silhouettes in a 2048 × 512 atlas. Each has a violet underside, lilac body and cream lit top, with vertex colours warming toward the sun. They are merged into **one** alpha-tested (no blending) mesh at a 620 m radius: 44 tris, 1 draw. They drift around the vertical axis at 0.0016 rad/s (~0.09°/s); star twinkle and drift read `uTime` in `onBeforeRender`, so the game loop needs no extra sky update. The cloud sheet is parented to the dome and follows the camera.
- **Weather.** `src/world/weather.ts`: 2,000 soft round flakes in one `THREE.Points` draw (current default; the perf audit measured the earlier 1,500-flake setting at 0.22 ms/frame). Each flake has size, alpha, colour and phase; they fall at 0.95–2.35 m/s, are pushed by wind (0.42, 0.16) and a per-flake sinusoidal sway, and wrap inside a 40 × 24 × 40 m box that follows the camera. The 64 px radial sprite gives a soft white core and faint blue tint; flakes are depth-tested with depth-write off, grow near the lens and fade right at the camera. Typed arrays; no per-frame allocation.
- **Wiring.** `main.ts` copies the camera position onto the sky and calls `weather.update(dt, camera)` before rendering.

## Lighting & materials

- **One shader family.** `src/render/celMaterial.ts` is the only material factory for lit surfaces. There are no real light objects, no shadow maps (`renderer.shadowMap.enabled = false`), no tone mapping (`NoToneMapping`) and no post-processing. The key light is a constant 24° dusk sun (`SUN_DIR`), shared with the sky, crowd shader and contact-blob directions.
- **Four hard bands.** Half-lambert N·L with `fwidth` anti-aliased thresholds at 0.44 / 0.62 / 0.80. Snow/white-family bases use an authored ramp (`snowDeep` → `snowShade` → base × `snowLitSoft` → `snowHighlight`); coloured bases keep chroma on the lit side and pull their shadow bands toward `violetShadow`. The thresholds are tuned so flat pitch/snow (band 2) sits one step below sun-facing faces (band 3), which is what lifts characters off the snow.
- **Spec and rim.** Banded specular = hard core + 0.28 shoulder on `pow(N·H)`, gain 1.55, so a 0.2 kit/boot highlight still reads; two-tone stepped fresnel rim = warm sun-side edge (`HEX.sun` × 1.45) and cool sky-side edge (`HEX.rimCool` × 0.85), blended by the half-lambert term. The rim `smoothstep` also uses `fwidth` anti-aliasing.
- **Fog.** Quantised 4-plateau distance fog from 35 m to 260 m (0 / 0.22 / 0.50 / 0.82 toward `HEX.skyHorizon`), warmed slightly on the sun side. The crowd shader reproduces the same steps.
- **Outline.** Inverted-hull BackSide child expanded along the normal in constant *screen pixels* (depth / viewport / tan(fov)), with instancing and skinning paths. `applyCel()` adds the hull beside the main mesh; goals/ball and the procedural fallback rig use 2–2.7 px, the stadium masses 1.5–1.8 px. The UAL2 body and its detail meshes pass `outlinePx: 0` (no hull); their read comes from the cel bands and rim.
- **Palette.** `src/render/palette.ts` remains the single in-world palette. A later colour pass moved it from lavender dusk to **golden-hour alpine** (full research + before/after table in `docs/color-study.md`): `snowMid = #f7f2ea` equals the pitch texture base, `snowLitSoft = #fff8f1` gives warm cream-lit snow, snow shade/deep are azure (`#93aadf` / `#3a5798`, `violetShadow` now `#2f4c96`), the sky runs `#1a3fa8 → #2e78da → #6aa9ec → #ffab55`, clouds are peach-lit with violet-blue shade, pines/autumn trees/teams/crowd/ad boards are more saturated, pitch lines are royal blue (`linePurple = #2a4a8f`). The front-end has its own charcoal/ice/gold tokens in `menu.css` / `hud.ts`.
- **Shared uniforms.** `updateCelGlobals(camera, viewportHeight, time)` runs once per frame and feeds the shared sun, fog, violet-shadow, time, FOV-tangent and viewport-height uniforms used by every cel material.

## Goals & props

`src/world/goalDetail.ts` (new) owns the goal dressing and corner flags; `world.ts` adds the group and forwards `update(t)`. Every gameplay axis — posts at ±halfL, crossbar at `goalHeight`, net recess at `goalDepth` — is unchanged; the scoring and post-bounce code sees the same frame.

- **Frame.** Tapered posts (radius 0.185 at the base → 0.155 at the top) and a thicker crossbar (0.16, overhanging 0.14 each side) with larger corner joint spheres; team-colour sleeves, post sleeves, end caps and base collars; gold ferrule rings; a dark ink-violet back cage. Snow load is modelled: a lumpy ridge along the crossbar, caps on the joints and back posts, drifts at the front/back post feet, a snow-dusted bottom hem.
- **Nets.** Sagging segmented nets for the back, sloping top and both sides (sag 0.19 / 0.11 / 0.09) using the existing tiled net texture with a team tint; a translucent dark recess box behind the mesh gives the pocket depth; cream rim tape traces the net edges.
- **Goal mouth.** An additive team-coloured goal-line strip, crease arc and soft zone wash on the pitch (one texture, opacity pulses), plus a soft contact shadow under the frame.
- **Corner flags.** Four taller tapered poles with gold finials, team sleeves and snow mounds; each carries a vertex-animated pennant (12 × 3 cloth grid, travelling wave with phase). The cloths live at ±halfL, ±halfW, like before.
- **Budget.** Up to 22 draws across both ends (18 in a typical goal shot; the old flat goals and flags cost 14), roughly +27k tris. The only per-frame CPU is rewriting the four pennant position/normal buffers, their pivot sway, and one zone-opacity pulse. `waveCloth` still calls `computeVertexNormals()` per cloth per frame — a known micro-optimisation left open.

## FX

`src/fx/fx.ts` owns the pooled match effects; `ballTrail.ts`, `debris.ts` and `render/puffs.ts` hold the ribbon, hard debris and sprint clods.

- **Pool caps.** glow sprites 600, snow chunks 180, confetti 320, shock rings 8, impact flashes 6, charge rings 6; ball ribbon 48 samples. Everything is reset at kickoff; pools use flat typed arrays and no per-frame allocation.
- **Ink ribbon (`ballTrail.ts`).** A 10-row, 5-band strip — ink / accent / bright core / accent / ink — billboarded to the camera. Samples are taken at physics rate while the ball is ≥ 12 m/s; lifetime is 0.16–0.28 s (0.22 s when hot), speed scales width/opacity up to 17 m/s. Cool = ice-blue accent + white-blue core; hot (charged strike) = gold accent + cream core. A > 6 m per-sample jump clears the streak. One mesh, one draw.
- **Glow sprites.** One 600-instance `InstancedMesh` for soft snow dust and sparks; used by snow spray, impacts, tackle and goal lifts.
- **Snow chunks (`debris.ts`).** 20-face icosahedra with a cel ramp and 2 px ink hull; they bounce and settle. Used in rings at kick, landings, dodges, tackles and goals.
- **Confetti (`debris.ts`).** Flat hard diamonds with a slightly larger ink underlay behind each piece. A goal fires 150 + 110 pieces (second wave 0.18 s later) in team blue/red, gold, pink and paper.
- **Bursts.**
  - **Kick:** star flash + ring at contact, snow spray, embers for charged shots. A hot kick uses the star only (shorter) plus one slim gold ring; passes/flicks keep the star + ring.
  - **Landing:** 15–22 chunks, a low ice ring and snow dust.
  - **Dodge:** one thin gold accent ring, 12 chunks and gold/pink sparks — the shield aura itself is the state read.
  - **Tackle:** snow wave, clods, short ice ring, a few gold sparks.
  - **Goal:** clears any live kick/dodge hoops, then one bold gold ground ring, one slim team echo 90 ms later, one quick star, 12 chunks, 78 glow sprites and the two confetti waves.
  - **Sprint:** `render/puffs.ts` adds a 320-instance pool of 20-face cel clods (1.2 px ink hull) emitted two per foot strike while sprinting, plus slide spray; 0.22–0.38 s life and 13–23 cm across at full strength (the review's oversized "paper rocks" were halved).

## HUD

`src/ui/hud.ts` is a canvas-2D HUD in the same charcoal/ice/gold language as the menu, while keeping the slanted ink-plate silhouette.

- **Type and palette.** `InkPixel` (Pixelify Sans) for scores, clock, titles and the YOU pill; `InkDisplay` (Archivo) for labels and body. The constructor warms the two bundled fonts and clears metric caches when they arrive; fallbacks are system faces.
- **Score bug.** Top-centre slanted charcoal plate (392 × 96 logical units, scaled by viewport height) with gold trim, blue/red team end caps, InkPixel scores that pop on a goal, YOU/RED tags, MATCH TIME label and a 31-unit clock that flashes in the last 15 s; the whole plate pulses during the goal phase.
- **Brand plate.** Top-left wordmark (white INK, gold STRIKER) and a phase pill with status dot; hidden on compact layouts.
- **Bottom instruments.** Speed plate (km/h number, rail, POSSESSION pill); centred stamina pod with four slanted segments (red under 22 %) and a charge bar (blue → gold → orange → red) shown only while charging.
- **Ability column.** Bottom-right: eight striker chips (SHOOT, PASS, LOB, FLICK, JUMP, TACKLE, DODGE, SPRINT) or five keeper chips (PUNCH, THROW, JUMP, DIVE L, DIVE R). Ready = two-tone green plate with ice keyline and keycap; reloading = charcoal with a gold sweep; charging = hot orange; DODGE = gold while the shield is live. Layout comes from `abilityGeom`, the same data `debugAbilityRects()` returns, so paint and pointer hit-test agree. **The DODGE chip now fires:** `fireAbility('dodge')` calls `input.queueTouchDodge()`, which pulses the same `dribble` intent as SPACE for one input update; gameplay's rising-edge detector treats that as a dodge. `src/core/input.ts` clears the pulse after the update.
- **Radar.** Top-right plate with a dark pitch, markings, gold goal mouths, a pulsing attack chevron, a smoothed view cone from the human's running direction, and player/ball dots. On narrow/tall HUDs it drops below the score bug and the brand plate is hidden.
- **Name tags.** Projected pills: dark backing, team accent bar, gold YOU pill, gold corner brackets on the ball carrier. `main.ts` only emits tags for the human or players within 30 m, in play/countdown, and then de-overlaps them using per-label widths (YOU first, up to six passes) before dropping any pushed into the top band.
- **Controls ribbon.** In-canvas two-column strip under the score bug during countdown and the opening seconds (until 9 s elapsed or ~1 s of movement); hidden when the DOM onboarding is showing, on touch, or with hints off.
- **Onboarding (`index.html`).** The first-run `#onboard` strip is a slim charcoal/gold plate tucked under the score bug; its top is `calc(clamp(66.96px, 13.333vh, 172.8px) + 8px)` — the same `108·clamp(h/810, .62, 1.6)` rule the HUD uses for the score bug, so it clears it at 720p, 1080p and 1440p. On phones it collapses to the single "TAP OR PRESS ANY KEY TO START" line at top 148 px. It shows once (`localStorage ink.onboarded`), for 7 s or until any key/pointer; `#t-cam` and `#t-pause` sit lower to clear it.
- **Other states.** Countdown, goal banner, finished stats, paused, the canvas menu/role-picker fallback, aim reticle and goal flash vignette.
- **Performance.** Per-font `measureText` and tracked-layout caches plus cached charge/goal gradients removed all per-frame `measureText` calls in the measured run (375–411 → 0). The HUD still repaints every frame: the same staged run counted ~156–168 `fillText`, ~92–100 fill, ~98–100 stroke and 138 save/restore calls per frame. A static-layer cache is the remaining win.
- **Working-tree addendum — compact-touch HUD (uncommitted at time of writing).** A concurrent pass adds phone layouts on top of the HUD above. `touchCompactAt(st)` (touch device, viewport < 640 px wide and portrait) switches the HUD to a phone arrangement: no speed plate; a slim four-segment stamina strip (charge bar slots in below it) tucked under the score bug; a 104 × 72 mini radar under the CAM/PAUSE row in place of the full radar; no ability column (the DOM touch pads own the actions). `index.html` adds media queries: portrait ≤ 640 px shrinks and repositions the touch pads (CAM/PAUSE 46 px at top 132 px, joystick 112 px, KICK 76 px), landscape ≤ 520 px height shrinks and re-seats the right cluster, and a ≤ 420 px height tier tightens it again. The desktop/tabletop HUD is unchanged. `harness/_mob-hud.mjs` is the pass's before/after capture script. At the time of writing these edits were uncommitted — re-check `git status` and the final phone screenshots before treating this layout as shipped.

## Camera

`src/camera/cameraRig.ts` — `CameraMode` is `'chase' | 'broadcast'`; the keeper is a stance within chase, and the kickoff intro glides from the broadcast shot into either player camera.

- **Chase.** 6 m orbit, 58° FOV, shoulder offset 0.35 m, mouse look on the targets (0.0022 rad/px) with eased yaw/pitch. The position is a spring (damp 22) with 0.045 s velocity feed-forward; the look point leads the player's velocity and is pulled toward the ball. Speed feel: +12 % orbit radius and +4.5° FOV at sprint, bank up to ~3.2° plus strafe lean. Past the goal line the camera lifts up to 7.5 m to look over the net. Wheel zoom changes only the orbit radius (0.55–1.9× for the striker).
- **Keeper stance.** The camera sits *inside* the goal mouth, in front of the back net and under the roof: base distance 7.5 m (6.0–19.5 m over zoom 0.8–2.6), eye height 2.8 m (2.62–3.3, hard-capped at 3.45 under the ~3.9 m roof), FOV 62° (58–68), 3.3 m look-ahead and a small ball pull. The camera is clamped 0.4 m inside the back net. This is what stops the old behind-goal lens looking through the new net.
- **Broadcast.** High side-on TV camera panning with the ball. Wide in midfield / tight in the final third: FOV 35.5 → 34, Z offset 20.5 → 16.5 m, height 11 → 9.5 m, look height 5.8 m (raised so the sky, roof, crowd and scoreboard fill the top of frame above the play). Damped pan/position/look, ball-velocity lead, goal-mouth bias, no roll.
- **Kickoff intro — broadcast shot → player camera.** At every kickoff (start of match and after a goal) the lens opens on the broadcast TV framing of the centre circle — the exact wide shot the broadcast camera shows: `(ball.x, BC_H_WIDE, ball.z + BC_Z_WIDE)`, looking at `(ball.x, BC_LOOK_Y, ball.z)` with `BC_FOV_WIDE` — then glides for **1.65 s** into the player's own camera (chase, or the keeper's goal-mouth stance). Easing is **ease-out** (`1 − (1−u)^2.4`) so the move is already clearly visible while the "3" is on screen, then settles softly onto the player framing. Camera position, look target and FOV are all interpolated; a small arc (`sin(πk)·0.9 m`, keeper `3.4 m` to clear the crossbar) lifts the path so it flows over the pitch. Trigger: `startCountdown()` calls `kickoff()`, and `CameraCtx.countdown` (set by `renderFrame` while the countdown runs) is the authoritative trigger — armed once per countdown, and it starts the intro even if `kickoff()` or the kickoff-formation check was missed, so a match start from the menu can never cut straight to the chase view. Broadcast camera mode skips the intro (it already is the TV shot); `snap()`/teleport cancels a running intro. `harness/kickoff-intro.mjs` pins the clock and checks the pose sequence + settled chase/keeper pose and countdown→play hand-off; `harness/start-intro.mjs` does the real menu → KICK OFF click path; `harness/intro-shots.mjs` grabs real-time stills.
- **Harness hooks.** `setCameraPreset('chase' | 'broadcast' | 'topdown' | 'behindgoal')`; `topdown`/`behindgoal` are debug-only overrides. `cam-check.mjs` imports `CameraRig` to cut to fixed poses for stills.

## Ball

- **Panel map (`src/render/textures.ts`).** `makeBallTexture()` is a 768 × 384 equirect map built from a truncated icosahedron: 12 ink pentagons and 20 snow-white hexagons, every panel ringed by a bold ink seam. Each texel is shaded from its direction on the sphere (no pole pinch, seamless at u = 0/1, constant seam width), with a warm highlight on the upper front, cool shade toward the base and a soft cast shadow beside each ink pentagon.
- **Mesh.** `SphereGeometry(radius, 30, 22)` with the cel material, 2.6 px outline, rim 0.35 and spec 0.5/24; visually scaled 1.32× for readability while the physics radius stays 0.22 m.
- **Presentation (`src/fx/ballVisual.ts`).** Rolling spin is tied to ground travel (`ω = v / r_visual`) around the horizontal axis; airborne it keeps tumbling; held it turns slowly. A bounce triggers a damped half-sine squash-and-stretch along world up (press/squash ~3 frames, small overshoot, settles), with the underside anchored to the contact point. The existing gold ring and contact blob pulse with the bounce and track height. No extra draw calls, no per-frame allocation.

## Menu

- **Layer.** A DOM front-end (`src/ui/menu/*`, `menu.css`) over the live 3D pitch. Home is a hero shot: the menu camera orbits the human at 3.7 m, height 2.36 m (+0.20 m bob), FOV 47°, with the look target offset left so the card stays clear; the kit locker moves to a 4.3 m / FOV 42° shot and turns the human at 0.7 rad/s.
- **Palette.** Charcoal slate surfaces (`#07090d`, `#1b2129`, `#12171d`, `#2a323d`), ice-blue accent (`#1ba9f5` → `#5fd4ff`), gold for the single primary CTA and coins (`#ffc21e`), orange (`#f26522`) only on the daily-reward card. Cards have hard bottom edges, inner top highlights, icy rims and snow caps.
- **Type.** **InkPixel** (Pixelify Sans, 12 KB woff2) for the wordmark, CTAs, titles, tabs, pills and values; **InkDisplay** (Archivo variable, 35 KB woff2) for 10–13 px body copy. Both bundled; no network fetch.
- **Scrim / filter.** Menus dim and cool the pitch (`brightness(0.84) saturate(0.94) contrast(1.05) hue-rotate(-8deg)`), while the kit showcase lifts it (`brightness(1.17) saturate(1.06)`) and uses a lighter scrim so the face, hair and kit read.
- **Layout.** Header strip (profile avatar/name, level chip + XP bar, currency, mute, fullscreen), floating wordmark + tagline, bottom dock (daily reward, four tabs, kit-locker promo) and right-hand content cards. The old purple-on-dark tokens were replaced throughout the menu and scorecard; `#gl` filters in `index.html` were retuned to match.
- **Home — "MATCHDAY" hub (`src/ui/menu/home.ts`, `.im-home` / `.hm-*` in `menu.css`).** Redesigned from the old flat stack (mode pill → dots → two stat boxes → two white slots → CTA) into a game hub: a green pulsing `MATCHDAY` ribbon with the season counter, the `DUSK CUP` title (white + gold pixel type), a four-node season path (won ✓ / lost ✕ / drawn = / pulsing gold NEXT / upcoming number, each with its difficulty multiplier, linked by a progress line) whose last node is the next kit unlock (swatch + `KIT` tag + "at N wins"; trophy when the cup is done), one large gold `KICK OFF` CTA with the match / difficulty sub-label (becomes `NEW SEASON` after the cup), two mode tiles (orange `DAILY` target with READY/DONE chip, blue `QUICK PLAY`), a compact `LOADOUT` row (kit + role slots), a `CONTROLS` link and a career line. States covered: match 1, mid-season W/L, cup won. Home gets its own lighter, warm-spotlight scrim (`.im.home .im-scrim`), and the camera pulls in for a bigger hero. Fits at 720 p, 1080 p and 390 × 844 without card scroll; the tile grid collapses to one column on phones.

## Performance notes

Two measurement sets exist and they are not interchangeable:

1. **`docs/perf-audit.md` (hardware, pre-LOD / pre-HUD-cache).** RTX 4050 Laptop, ANGLE D3D11, 1280 × 720, DPR 1: GPU median **5.1–5.7 ms** (p95 9–10 ms), rAF callback median **9.5–15.1 ms** (p95 15.5–28 ms); physics 0.235 ms/frame; HUD ~2.5–3 ms/frame. Draws **305 (menu) → 352 (chase) → 362 (broadcast) → 384 (goal)**, 420.9k–427.0k tris, 363 materials, 22–28 programs. The 8 player rigs were 220 of the draws (180 `detail_*` + 40 visible skinned), and the HUD issued 445 `measureText` + ~1,200 Canvas2D ops per frame. CPU callback, not GPU, was the risk.
2. **`shots/perf/perf-optimizer-{before,after}-final.json` (SwiftShader, deterministic staged frames, 1280 × 720, 16 frames; draw/tri counts only).** These isolate the LOD + HUD-cache changes:

| staged frame | draws before | draws after | tris before | tris after |
|---|---:|---:|---:|---:|
| menu home | 303 | 193 | 421,233 | 369,637 |
| menu kit | 310 | 172 | 422,626 | 365,712 |
| chase | 341 | 203 | 424,987 | 362,473 |
| broadcast | 354 | 174 | 426,331 | 346,999 |
| top-down | 362 | 182 | 428,546 | 349,214 |
| chase (settled) | 369 | 251 | 426,526 | 371,440 |

What is now in the code:

- **Player-detail LOD** (`ualRig.ts`): detail hidden past 24 m and shown again inside 21 m; `detail_*` meshes are frustum-culled. Detail submits in the staged chase frame fell 180 → 42 (and 180 → 0 in broadcast/top-down); the skinned body (40 visible skinned meshes, ~14.8k tris/rig) is unchanged. The perf audit's after-audit (`shots/perf/perf-audit-after.json`) shows 333 unique materials (215 shader) vs 368 (250), 170–218 uploaded geometries, 52–53 textures, 24 programs.
- **Detail material / geometry sharing** (`characterDetail.ts`): non-kit materials shared, geometry plan cached per variant.
- **HUD text metrics** (`hud.ts`): per-font `measureText` and tracked-layout caches; staged `measureText` calls 375–411 → 0. The perf-optimizer profile's `measureText` time dropped 7.7 ms → 0 in its ~5 s window, and the tracked HUD frame cost fell 3.7 ms → 3.1 ms in its chase sample. (Both are SwiftShader-run numbers, not a hardware frame-time claim.)
- **Batching already in place:** stadium 10 draws / 122,880 tris; sky dome + 22 cloud billboards 2 draws / 2,252 tris; weather one `Points` draw; FX pools capped; shadows/post-processing/tone mapping disabled. The audit measured the then-1,500-flake weather at ~0.22 ms/frame; the current default is 2,000 flakes.
- **Not done / still open:** world/stadium material de-duplication (333 unique materials), banner flags still 24 separate meshes, HUD still fully repainted each frame, goal-pennant normal recompute, GLB clip stripping, DPR/touch tier.

**What is not known:** the hardware timing (GPU/CPU ms) has not been re-captured since the LOD/HUD changes; the only post-change numbers are draw/triangle counts on SwiftShader. DPR 2 / 1080p remains untested, and the pixel-ratio governor (max 2.0, min 0.75, 45-frame window) and `antialias` / `preserveDrawingBuffer: true` are unchanged.

## Verification

New review/QA harnesses in this commit (all are Playwright scripts; run with the dev server up; images go to `shots/game/`, perf JSON to `shots/perf/`):

| Harness | What it checks / captures |
|---|---|
| `harness/hud-check.mjs` | Ability-chip geometry vs painted pixels vs hit-test (`debugAbilityRects`), ready fill colour, keeper/striker sets, chip fit across 6 viewport sizes, controls-ribbon show/fade/yield rules, name-tag backing, menu-fallback hit regions, live chip clicks (jump, flick, dodge), no page errors |
| `harness/hud-shots.mjs` | HUD stills in every match state |
| `harness/cam-check.mjs` | Deterministic chase / broadcast / kickoff / keeper stills at 1280 × 720 |
| `harness/goal-shots.mjs` | Both goals, net depth, mouth dressing, corner flags from fixed camera poses |
| `harness/goal-gameplay.mjs` | Goals seen through the real chase / broadcast / behind-goal cameras with HUD on |
| `harness/fx-tune-shots.mjs` | Sprint, dodge, charged shot, goal (three times) and calm-snow frames |
| `harness/keeper-pelvis-check.mjs` | 3 s keeper step: pelvis stays at standing height (no mixer stacking / sinking) |
| `harness/dodge-chip-check.mjs` | SPACE and the HUD DODGE chip both produce `shieldT` |
| `harness/light-shots.mjs` | Cel-lighting captures: chase, broadcast, character close-up (1× and 2×) |
| `harness/light-shader-bench.mjs` | Old-vs-new cel-lighting block micro-benchmark on SwiftShader |
| `harness/atmos-shots.mjs`, `atmos-lab.mjs` + `atmos-lab.html` | Sky/snow stills on the live page and in an isolated lab (chase, moon, up, sun, broadcast) |
| `harness/char-turn.mjs` | Kit-turntable frames of the hero character |
| `harness/beauty.mjs`, `beauty-bc.mjs`, `beauty-mobile.mjs` | Final beauty stills: home, kit, chase, broadcast, mobile-touch |
| `harness/boot-check.mjs` | Page boots (`__STRIKER__.ready`) with no page/console errors |
| `harness/game-shots.mjs` | Quick chase / broadcast / top-down match stills |
| `harness/_perf-audit.mjs`, `_perf-optimizer.mjs` | Scene/materials/memory audit and deterministic before/after measurement behind the numbers above |

Re-run while writing this on commit `2464a40` (before the uncommitted compact-touch edits landed): `keeper-pelvis-check` **PASS** (keeper pelvis 0.768–0.785 m over 3 s, no errors), `dodge-chip-check` (Space → `shieldT` 1.11; DODGE chip → 0.21), `hud-check` **21/21 passed** (chips, ribbon, name tags, menu fallback, live chip clicks, no page errors).

Long-running checks and the existing `probe.mjs` / `capture.mjs` remain the functional and screenshot baselines; no harness asserts pixel similarity, so the stills are for human review.

## Known limitations / next steps

- **GLB payload (largest boot win).** `ual-mannequin.glb` is still 7,131,968 bytes and carries 43 animation clips; the rig uses 10 of them (0.84 MB). The other 31 clips are ~3.51 MB of the 4.35 MB animation payload (perf audit §8.2) and are parsed at boot. Re-exporting with only the ten used clips should roughly halve the file. `dist/` still ships the 7.13 MB copy; both GLBs are awaited before the scene builds.
- **Crowd is ambient only.** The two instanced meshes (~2.4k fans, 84,488 tris, ~11 % cheer geometry) bob in the vertex shader and never react to goals or play; they are the single largest triangle block. The perf audit suggests 24-tri fans or a reduced count on touch as the mobile lever. The header comment's "~2.6k" overstates the measured count (~2.44k).
- **Materials are not globally cached.** 333 unique materials (215 shader) remain after the character-detail sharing; `applyCel` still creates a material (and outline material) per mesh. World/stadium de-duplication and the 24 separate banner-flag meshes are open from the audit's R3.
- **HUD is still a full Canvas2D repaint.** Metrics are cached, but each frame still does ~156–168 `fillText`, ~92–100 fill, ~98–100 stroke and 138 save/restore (staged frames). An offscreen static-layer cache and a lower HUD canvas DPR (currently capped at 2) remain the obvious wins. There is no pixel-diff threshold in the harnesses.
- **Goal pennants** call `computeVertexNormals()` for all four cloths every frame (4 × 52 vertices, two attribute uploads). Small but avoidable.
- **Player LOD stops at detail groups.** The skinned body (14.8k tris per rig, 56 skinned meshes, `frustumCulled = false`) is always submitted and not decimated; the bind-pose bounds make culling unsafe. Merging detail buckets is also still open.
- **Renderer settings.** `antialias: true`, `preserveDrawingBuffer: true`, `maxPixelRatio: 2.0`, governor window 45 frames; no touch/low-end quality tier. Hardware timing after the LOD/HUD change has not been re-measured; DPR 2 and 1080p are the open GPU unknown.
- **Camera captures one frame stale** for the detail LOD (by design, absorbed by the 21–24 m hysteresis); this is fine for the current thresholds but worth knowing if they tighten.
- **Dead cloud block removed from `world.ts`**; sky clouds are 2D billboards at a fixed 620 m radius with no parallax beyond the dome/drift. Weather has no state variation (constant snowfall). Both are deliberate cost choices, not bugs.
- **The review docs are snapshots.** `docs/visual-review.md` still lists pre-fix P0/P1 defects (name-tag pile-up, mobile HUD collisions, broadcast framing, dark hero, oversized clods, golden pillar); those were the targets of this pass and should not be read as the current state. `docs/perf-audit.md` predates the LOD and HUD-cache changes.

## Source map

| File | Role |
|---|---|
| `src/players/characterDetail.ts` | Procedural face, six hairstyles, kit numerals/trim, armband, GK sleeves/gloves; plan/material caches; LOD toggle |
| `src/players/ualRig.ts` | UAL2 rig + clip state machine; builds/hides detail; LOD; standing-idle layer; mixer-pose snapshot fix |
| `src/world/stadium.ts` | Stands, crowd, ad boards, floodlights, scoreboard, dugouts, snow banks (10 draws) |
| `src/world/goalDetail.ts` | Goal frame, nets, snow load, goal-mouth zone, corner flags |
| `src/world/weather.ts` | 2,000-flake camera-following snowfall (one Points draw) |
| `src/world/world.ts` | Pitch, trees, mountains, banner flags, rocks; wires stadium and goal dressing |
| `src/render/sky.ts` | Dome shader (bands, stars, moon, sun) + 22 merged cloud billboards |
| `src/render/celMaterial.ts` | Cel shader: 4 bands, spec, two-tone rim, fog, outline, shared globals |
| `src/render/palette.ts` | In-world snow-dusk palette and sun direction |
| `src/render/textures.ts` | Pitch, ball panel map, net, blob, glow canvas textures |
| `src/render/puffs.ts` | Sprint/slide snow clod pool (320 instances) |
| `src/fx/fx.ts` | Pooled glow / chunks / confetti / rings / flashes / charge rings; burst recipes |
| `src/fx/ballTrail.ts` | 5-band ink ribbon (48 samples) |
| `src/fx/ballVisual.ts` | Ball rolling spin, bounce squash, ring/blob pulse |
| `src/fx/debris.ts` | Cel snow chunks + ink-rimmed confetti pools |
| `src/camera/cameraRig.ts` | Chase, keeper stance, broadcast, kickoff intro (broadcast→player glide), zoom |
| `src/ui/hud.ts` | Canvas HUD (score bug, brand, instruments, chips, radar, name tags, ribbon, screens) |
| `src/ui/menu/menu.css` | DOM menu tokens, InkPixel/InkDisplay, layout, scrim/showcase styles |
| `index.html` | Onboarding strip, touch-button offsets, menu backdrop filters; compact-touch media queries (working tree) |
| `src/core/input.ts` | `queueTouchDodge()` one-frame pulse used by the HUD DODGE chip |
| `src/main.ts` | Wires sky/weather/stadium/goal dressing, ball visual, FX, HUD, menu camera, dodge chip |
