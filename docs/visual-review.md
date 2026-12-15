# INK STRIKER — independent visual review

**Reviewer:** art-director (independent visual QA, read-only on source)
**Snapshot:** 15 Dec 2026, ~03:15 IST (UTC+5:30) against the live dev server `http://127.0.0.1:5173`
**Captured by me:** Chromium headless + SwiftShader, Playwright, current build. Nothing in `src/` was modified.

> Other agents were still editing during the review. The **authoritative set is `shots/review/v2-*`**, captured 03:13–03:15 IST on the build that includes the chunky goal dressing, the new sky, and the onboarding/ribbon fix. `goalDetail.ts` was touched again at 03:18 (goal mesh only), so re-judge goal shape against the live app; the HUD, name-tag, camera and FX code quoted below was unchanged at snapshot. Earlier `shots/review/0*–30*` shots are marked where used. The pre-rebuild baseline is `shots/game/play-chase.png` (00:40).

---

## Verdict in one paragraph

This pass is a real art-direction upgrade: the dusk sky/clouds/moon, the terraced stands and crowd, the chunky snow-loaded goal frame, the new faces / hair / kit numbers, the bolder score bug and the scorecard all read as one world now, and the kit locker is the best-looking screen in the game. **But the presentation got busier faster than it got cleaner.** Three things currently sabotage the read: (1) a pile of nameplates that literally hides the far goal and each other, in every camera, (2) a portrait/mobile HUD that collides with its own touch controls and swallows the pitch, and (3) the broadcast camera showing 85% empty snow and cropping the new stadium off the top. After those: the home hero is too dark to show the new character work, and two new FX (snow clods, hot trail) read as white rocks and a golden pillar rather than snow and speed. The remaining P1/P2 items are layout/legibility and character polish.

---

## Priority summary

| # | Pri | Defect | Authoritative evidence |
|---|---|---|---|
| 1 | **P0** | Name tags pile up, cover the far goal / keeper, and disappear under the HUD | `v2-01`, `v2-10`, `v2-03`, `v2-05`, `v2-12`, `_crop-v2-fargoal`, `_crop-v2-10-labels` |
| 2 | **P0** | Mobile 390×844: CAM/PAUSE sit on the score bug, radar covers the far half, all touch buttons sit on the STAMINA pod | `v2-12`, `30-mobile-touch-play@2x`, `_crop-v2-12-mobile-bottom`, `_crop-v2-12-mobile-top` |
| 3 | **P1** | Broadcast framing = empty snowfield; new stadium cropped to a 100 px strip under the HUD | `v2-03`, `v2-11`, `07-broadcast@2x` |
| 4 | **P1** | Home hero is nearly black; new faces/hair/kit invisible on the first screen | `v2-13`, `_crop-01-hero`, `_crop-01-hero-face` |
| 5 | **P1** | Sprint snow "clods" read as scattered white hexagon rocks / paper litter | `v2-01`, `v2-02`, `16-sprint-puffs`, `_crop-04-raz-ball` |
| 6 | **P1** | Charged-kick trail becomes a 0.7 m-wide golden pillar instead of a ball trail | `15-kick-trail` |
| 7 | **P1** | Goal moment is over-stacked (banner + tags + starburst + ECG bar); confetti barely reads | `v2-04`, `v2-05`, `12-goal-c@2x` |
| 8 | **P1** | Ground markers overloaded: two gold hoops around YOU, lime rings on every mate, ×2.3 scaling | `v2-02`, `v2-01`, `16-sprint-puffs`, `30-mobile-touch-play@2x` |
| 9 | **P1** | Crowd is high-frequency noise and ad boards repeat "INK STRIKER" every ~2–3 m; boards also fight the menu wordmark | `v2-01`, `v2-03`, `v2-14`, `v2-07` |
| 10 | **P1** | 8 bright-green chips own the right 40% of the screen; HUD text falls to 6–8 px at 907×510 / 640×360 | `v2-01`, `28-907x510`, `29-640x360` |
| 11 | **P2** | Character close-up polish: ~40-ball "grape" curls, top-heavy torso vs thin calves, A-pose turntable, GK yellow = gold cue | `v2-02`, `25-kit-spin-1..4@2x`, `_crop-02-kit-char` |
| 12 | **P2** | Atmosphere/read polish: snowfall too faint at 1080p, ball drawn 1.32× (beach-ball), top-down floodlight halo blobs, scorer ECG bar, copy | `v2-10`, `v2-02`, `v2-08`, `v2-05` |

---

# P0 — fix before anything else

## 1. Name tags pile up, cover the far goal, and vanish under the HUD

![v2-01 chase with nameplate pile over the far goal](../shots/review/v2-01-chase@2x.png)
![crop of far goal hidden behind four nameplates](../shots/review/_crop-v2-fargoal.png)

**What / where**
- At 1280×720 chase the far goal + keeper are behind **four** stacked labels (`KOVAC`, `ORIN`, `notAdarsh`, `lakshayghai`). You can only see the left post, right post and a sliver of crossbar; net, keeper and goal mouth are hidden. See `_crop-v2-fargoal.png`.
- The labels collide with **each other**: `notAdarsh` overlays `lakshayghai`'s top border; `KOVAC` and `ORIN` merge; at 1920 the `C` in KOVAC is cut by the ORIN pill, and `notAdarsh`/`lakshayghai` overlap twice as badly (`_crop-v2-10-labels.png`). Same in top-down (`v2-08`), mobile (`v2-12`), keeper chase (`21-keeper.png`), and the goal moment (`v2-05`).
- Labels are also **obscured by HUD**: in broadcast `VEX` is half under the chip column and another player's tag is a single visible `h` behind PASS/LOB (`v2-03`, `v2-11`). At the left edge, `ronny`'s pill ink stroke is clipped by the screen edge (pill is clamped to `5*s`, but its 4.2*s ink stroke is not accounted for).
- During the goal the `ronny` + `YOU` tags overlap each other and sit on the GOAL banner (`v2-05`).

**Why it hurts**
The far goal and keeper are the target of the game; in the default chase view they are the most important 3D read after the player. The current tags make the goal nearly invisible at exactly the moment it matters and turn the only "where is everyone" signal into unreadable noise. This is the single biggest visual regression of the rebuild.

**Root cause (current code)**
- `src/main.ts:987–994` pushes a marker for every player whose screen point passes a broad test; no distance, no priority, no HUD awareness.
- `src/main.ts:1110` tries to de-overlap: `if (|dx| < 58 && |dy| < 26) markers[mi].y = markers[mj].y - 26`. It uses a **fixed 58×26 px** box regardless of label width, only pushes straight up in index order, and never checks the new position against older pills or the HUD. `notAdarsh` (9 chars, ~118 px wide at 1920) vs `lakshayghai` (11 chars, ~130 px) is far wider than 58 px, so they never resolve. It also only runs when centres are within 58 px, so a 60 px offset already overlaps.
- Pills are issued in `src/ui/hud.ts:1593` (`drawMarkers`), which has `measure()` available; the pill clamp at `hud.ts:1639` uses `5*s` margin.

**Suggested fix (implement in `main.ts`, or move the de-overlap into `hud.drawMarkers` where real widths are known)**
1. **Distance gate** in `main.ts:988`: compute `dist = camera.position.distanceTo(_rp)` (or XZ distance to the human). Hide non-human players' labels beyond **28–30 m**; fade 20→30 m. Always keep `YOU`, the ball carrier, the keeper and the nearest opponent. `KOVAC` (keeper) only needs a label when within ~22 m, i.e. near the box.
2. **Real AABB collision**: for each candidate, compute pill width `tw = measure(label, 12*s, 800, 'body', 0.3*s) + 17*s` (+ `'YOU'` variant) and `pillH = 20*s`. Sort by screen Y ascending (far first) or depth; keep a `placed[]` list. If the pill (expanded 6*s) intersects any placed pill, try shifting it up by `pillH + 6*s` up to 3 times, or skip that label. In `hud.drawMarkers`, you already have `this.measure`, so the cleanest place is a pre-pass there or a new `HudMarker` field carrying `tw`.
3. **HUD exclusion rects**: skip any label whose pill intersects the score bug (`y < (12+96+10)*s`), radar (`topRightLayout`), the right ability column (from `abilityGeom`: `x > w-150*s && y > 0.47h`), bottom plates (`y > h-110*s`), or the GOAL plate during `phase==='goal'`. This removes the `VEX`/`...h`-behind-chips case for good. If hiding is too aggressive, fade labels that intersect HUD instead.
4. **Goal phase**: skip all labels except (optionally) the scorer; the banner already names the scorer. Kills the `ronny`/`YOU`/`KOVAC` pile on the goal FX.
5. **Edge clamp**: in `hud.ts:1639`, clamp `pillX` to `7.5*s` (ink half-stroke) instead of `5*s`, so edge labels are not clipped. (Or drop labels for off-screen players beyond 40 px from the edge.)
6. Remove or replace the 58×26 loop at `main.ts:1110` once the above is in place.

**Verification:** after the fix, `v2-01`-equivalent framing should show ≤3 labels near the far goal, none overlapping, the goal frame/net/keeper unobstructed, and no label under the chip column or radar at 1280×720 and 1920×1080.

---

## 2. Mobile portrait (390×844, touch): HUD and touch controls collide and swallow the pitch

![mobile touch play](../shots/review/v2-12-mobile-touch.png)
![mobile bottom cluster: stamina pod under joystick and buttons](../shots/review/_crop-v2-12-mobile-bottom.png)

**What / where** (measured in a real touch-classified context: Android UA + hasTouch + 390×844 @2x; `body.touch` verified; rects from the live DOM)

| Element | Rect (CSS px) | Collides with |
|---|---|---|
| CAM button (`#t-cam`, `top:64px;left:16px;52×52`) | 16–68 × 64–116 | **score bug** 16–374 × 12.5–112.5 → covers half of "0" and "YOU" |
| Pause (`#t-pause`, `top:64px;right:16px`) | 322–374 × 64–116 | **score bug** → covers "0"/"RED" |
| RADAR (`MAP_W=196, MAP_H=136`, ×s=1.042, compact) | 171–375 × 121–263 | far goal + keeper + half the top scene; also covers the stand banner |
| STAMINA pod (`podW=288*s`, `podY = h-40s-16s-58s-10s`) | 45–345 × 715–757 | **joystick** (22–140 × 640–758), **KICK** (280–368 × 660–748), **PASS** (202–266 × 714–778), **DRIBBLE** (136–194 × 690–748), **SPRINT** (214–272 × 618–676, overlaps top row) → the meter is completely unreadable |
| JUMP/TACKLE/FLICK/SPRINT | cluster 140–368 × 508–676 | covers the human's ring and the ball; the only clean pitch band is y≈263–508 (245 px = 29% of the screen) |

**Why it hurts**
On a phone, the first thing a new player sees is controls on top of the score, a radar board over the goal, and a hidden stamina bar — and the bottom 40% of the screen is buttons over the player. This is the platform where the game most needs to read instantly because the controls are already abstract. It also makes stamina/sprint un-taught (the meter is invisible).

**Root cause**
- `index.html:90–91` pins `#t-cam` / `#t-pause` at `top:64px`, a value from the old, shorter score bug. The new bug is `96*s` tall starting at `12*s` (`hud.ts:683–686`), so at 390 px it ends at 112.5 px.
- Compact radar (`hud.ts:1328–1338`) is still full-size (`MAP_W 196`, `MAP_H 136` × s=1.042) and simply moves under the score bug. 204×142 CSS is 52% of a 390 px screen.
- `drawStaminaCharge` (`hud.ts:912–928`) moves the pod up only 58*s + 10*s to clear the speed plate — the comment explicitly says it is for the speed plate; it does not know about the touch cluster. `st.touch` is never consulted there.
- Touch buttons are 88/64/58 px at `bottom:66–272` (`index.html:70–91`) — huge against a 390 px width.

**Suggested fix**
1. **Move CAM/PAUSE off the score bug**: `#t-cam, #t-pause { top: 120px }` and shrink to 44×44; or better, move CAM to top-left at `top:120px`, PAUSE to top-right at `top:120px` **and** shrink the radar or hide it on portrait touch. (At minimum `top: 120px` clears 112.5.)
2. **Radar on compact/touch**: either `if (st.touch && compact) return;` in `drawMinimap` (simplest; mobile doesn't need a mini-map with a full pitch view), or make the radar a 104×72 corner widget at top-left under the score bug at 0.78 alpha. Do not leave a 204×142 opaque box over the upper-right quadrant.
3. **Stamina on touch**: in `drawStaminaCharge`, add `if (st.touch && this.compactAt(s)) return;` and draw a slim stamina bar (e.g. `220×8`, gold/green) immediately under the score bug (y≈122–130, centred), above the radar/CAM row. Hide the SPEED plate on touch/portrait (`drawBottomLeft` early return) so the bottom-left is free for the stick.
4. **Touch cluster**: shrink and tighten — KICK 88→70 at `right:16px;bottom:84px`, PASS 64→54 at `right:104px;bottom:58px`, JUMP 64→52 at `right:20px;bottom:196px`, TACKLE 64→52 at `right:20px;bottom:262px`(watch gap), DRIBBLE 58→48, FLICK 54→46, SPRINT 58→48; move the whole cluster down so it stops at ~y=720 rather than 600. Keep a 12 px gap from the bottom.
5. **Portrait camera**: the human fills ~54% of the 844 px height because FOV 58 is vertical (narrow horizontal). In `cameraRig`, when `innerWidth < 520 && innerHeight > innerWidth` add ~+6–8° FOV or +12–15% chase distance (`DIST` ×1.15) so the player and his ring sit above the control cluster instead of under it.
6. Add a quick 390×844 `touch` check to the QA harness (`body.touch` via Android UA, as done here) — the desktop-UA 390 px capture does not show the touch cluster, so this collision is easy to miss.

**Evidence:** `v2-12-mobile-touch.png`, `30-mobile-touch-play@2x.png`, `_crop-v2-12-mobile-bottom.png`, `_crop-v2-12-mobile-top.png`, `19-mobile-menu@2x.png`.

---

# P1 — should-fix this pass

## 3. Broadcast camera = an empty snowfield; the new stadium is cropped off the top

![broadcast framing](../shots/review/v2-03-broadcast@2x.png)

**What / where**
- At 1280×720 (`v2-03`, `07`) and 1920×1080 (`v2-11`, `18`) the settled midfield broadcast shot is ~80–85% flat lavender pitch. The only stadium in frame is a ~100 px band of lower crowd rows + ad boards right at the top edge, half of it under the score bug; roof, floodlights, sky, mountains and the rest of the stand are above the frame. Players are ~25–35 px tall. In the 1280 shot the far-right name tags (`VEX`) and a hidden tag (`...h`) collide with the chip column; in `v2-11` `YOU`/`ORIN`/`lakshayghai`/`VEX` cluster at the right edge.
- Geometry check: camera sits at ball.z + **28.5 m** and **15.5 m** high, looking at y=1.35; that is a 26.4° downward pitch with a 40° vertical FOV → the top of the frame is ~6.4° **below** the horizon. Only the bottom rows of the far stand can ever be visible. That is exactly what the screenshots show.

**Why it hurts**
Broadcast is the "look at our stadium" camera and the mode that sells the new crowd/stands/sky work. Right now it's the emptiest frame in the game and reads as a framing bug. (It was also empty before the rebuild — `shots/game/play-broadcast.png` — but there was no stadium to crop; now the crop looks accidental and the new art is wasted.)

**Fix — `src/camera/cameraRig.ts:141–161`**
- Raise the look target for the wide shot so the horizon comes into frame: `BC_LOOK_Y 1.35 → ~6.0–7.5` (with camera y 15.5 / z 28.5, look y 7.0 puts the horizon near the top 12%; the stand then fills roughly 10–35% of the frame while the ball sits ~75–80% down the frame).
- Tighten the wide framing so players read: `BC_Z_WIDE 28.5 → 22–24`, `BC_H_WIDE 15.5 → 12.5–13.5`, `BC_FOV_WIDE 40 → 36–38`. (If you lower the camera to ~13 m, look y ~6–7 still works; verify.)
- Keep the tight final-third values (`BC_Z_TIGHT 18.5`, `BC_H_TIGHT 10.5`, `BC_FOV_TIGHT 36`) — the box shot is better; only the midfield wide needs it.
- Verify at both 1280 and 1920 that the far stand + roof occupies the band between the score bug bottom and the pitch without colliding with the HUD. Optionally bring a near touchline ad board / snowbank into the bottom edge for depth.
- This also helps item 1, because the far-stand labels no longer sit in an otherwise empty field.

---

## 4. Home hero is nearly black — the new face/hair/kit work is invisible on the first screen

![home menu hero](../shots/review/v2-13-menu-home@2x.png)
![crop of hero: face is present but crushed by the filter](../shots/review/_crop-01-hero.png)

**What / where**
- On `v2-13` (and `01-menu-home@2x`), the hero is a dark-navy silhouette on a dark-navy pitch. The face, hairline, collar, armband, kit blue and the gold ring are all present but sit at maybe 20–30% luminance. You have to zoom 3× (crop) to see the eyes and brows. Compare the kit locker (`v2-14`, `25-kit-spin-*`), where the exact same model at `brightness(1.17)` looks great — that's the character work the user should see on the title screen.
- Root: `index.html:46–52`:
  - `body.menu-showcase #gl { filter: brightness(1.17) saturate(1.06) }` (kit only)
  - `body.menu-open:not(.menu-showcase) #gl { filter: brightness(0.58) saturate(0.84) contrast(1.06) hue-rotate(-11deg) }` (home, stats, settings)
  - Home is not `menu-showcase`, so the hero gets the dim + cool + hue-rotate recipe intended for the background behind panels. The face's skin (`0xf8bd92`) goes purple-grey.
- Also on the kit screen: the yellow "INK STRIKER" wordmark sits over a row of "INK STRIKER"/"DUSK CUP" ad boards of the same yellow/red/cream — the title's bottom edges blend into the boards (`v2-14`, `25-kit-spin-1`). That is a legibility, not a character, problem; a scrim fixes both.

**Why it hurts**
The home hero is the first frame of the game and the one place the new faces/hair/kit are actually visible at a readable size (in gameplay you see backs of heads). Spending that effort and then crushing it to a silhouette is the biggest missed opportunity on the menu.

**Fix**
- In `index.html`, either add `menu-showcase` for the home screen or add a home rule: `body.menu-open.home #gl { filter: brightness(0.82) saturate(0.95) contrast(1.04) }` (kit stays at 1.17). To keep the right-hand card readable, add a soft scrim that only covers the card side: e.g. `body.menu-open:not(.menu-showcase)::after { content:''; position:absolute; inset:0; background: linear-gradient(90deg, rgba(10,7,24,0) 35%, rgba(10,7,24,.55) 62%, rgba(10,7,24,.72) 100%); pointer-events:none; z-index:2; }` (or put it on the menu root, under the card). Do not dim the whole canvas below ~0.78.
- If lighting alone isn't enough, add a small warm key on the hero in the home camera branch (`main.ts` ~904–910) — e.g. a `DirectionalLight`/`PointLight` at camera-left, or simply reuse the kit's "showcase" brightness for home and rely on the scrim.
- Add a top-left gradient scrim behind the hero wordmark on the kit screen (`menu.css` `.hero-title` wrapper) — from `rgba(10,7,24,.65)` at top-left to transparent at 45% width. That also fixes the wordmark-on-ad-boards clash in `v2-14`.

---

## 5. Sprint snow clods read as scattered white hexagon rocks / paper litter

![sprint puffs at 1280](../shots/review/16-sprint-puffs.png)
![close-up: the white clods beside RAZ and around YOU](../shots/review/v2-02-chase-closeup@2x.png)

**What / where**
- In every chase frame (`v2-01`, `v2-02`, `v2-06`) there are 10–20 opaque white faceted polyhedra scattered across the pitch at boot/lining-up time and streaming behind every running player. At 1280 they are ~15–30 px across, the size of a boot; in the close-up they are bigger than the player's hand. They read as crumpled paper / ice cubes / popcorn, not as snow spray. Combined with the snow clods from goal celebrations and the white ball, "white stuff on the pitch" is noisy.
- `src/render/puffs.ts`:
  - `IcosahedronGeometry(1, 0)` (20 flat faces) with **outlinePx 2.2** and a hard white rim (`puffs.ts:45–61`) — literally a faceted crystal look.
  - `base[i] = (0.145 + rnd*0.105) * (0.72 + 0.28*strength)` → **0.10–0.25 m radius**, i.e. 0.20–0.50 m diameter (a football is 0.44 m). `puffs.ts:86`.
  - **3 clods per foot strike per player** (`puffs.ts:103–107`) — 8 players × 3 = up to 24 live clods; plus slides emit 2 per 1/24 s (`puffs.ts:110–118`). Life 0.26–0.44 s, so they are always on screen during a sprint.
- They are the most noticeable moving FX after the ball, so they set the "snow" impression more than the actual snowfall (item 12).

**Why it hurts**
It makes the feet look like they're kicking up gravel/paper, undermines the soft "snow dusk" art direction, and adds constant high-contrast clutter to the lower third where the player and ball need to read.

**Fix — `src/render/puffs.ts`**
- Halve the scale: `base` 0.145–0.25 → **0.065–0.115** (still visible at 720p, reads as clumps not bricks).
- Emit **2** per stride (drop the third, `puffs.ts:106–107`); keep 3 only for `sliding`/tackle where a bigger burst is earned.
- Lower the ink hull: `outlinePx 2.2 → 1.2`; tint the ramp slightly cooler/lower contrast (`0xf4f1ff` base → `0xdfe0f7`); optionally fade scale/alpha in the last 40% of life (the instance matrix already scales per age — shrink to 0 at the end).
- Consider replacing the single icosahedron with 2 overlapping smaller icosahedra per clod (same instance budget, irregular silhouette) so it doesn't read as a die.
- Keep the goal-mouth chunks (`fx.ts:489–497`, 0.07–0.15 m) — those are small enough.

**Evidence:** `v2-01-chase@2x.png`, `v2-02-chase-closeup@2x.png`, `16-sprint-puffs.png`, `_crop-04-raz-ball.png` (earlier build, same FX).

---

## 6. Charged-kick trail is a 0.7 m-wide golden pillar, not a ball trail

![hot kick trail](../shots/review/15-kick-trail.png)

**What / where**
- After a charged shot, `15-kick-trail.png` shows a thick opaque gold beam rising from the player's feet to the top of the screen, with a grey outline; the ball has already left the frame, so there's no ball at the tip. It reads as a light-sabre / flagpole / rocket flame bolted to the player, and it covers the player's torso for the whole 0.34 s.
- The cool pass trail (`v2-03`, the cyan ribbon) actually reads nicely as a pass line — the problem is specifically the hot/gold head width.
- `src/fx/ballTrail.ts:259`:
  `const halfW = (0.15 + 0.16 * sp) * (hot ? 1.12 : 1) * (0.26 + 0.74 * shape);`
  at full speed → 0.31 m half-width = **0.69 m wide** (the visual ball is 0.58 m diameter); `LIFE_HOT 0.34 s` (`:33`); the ribbon is drawn toward the camera via the camera-right blend, so when the shot flies away it stands up in screen space.
- The trail is sampled at the ball; because the head fades over the last 55% (`:261`) and the trail starts at the foot, the near end is at its widest right on top of the player.

**Why it hurts**
It's the signature power-shot moment; the current shape hides the kick pose and reads as a UI beam rather than ink speed. It also adds a huge gold shape exactly when the name tags are already gold.

**Fix — `src/fx/ballTrail.ts`**
- Half width: `(0.15 + 0.16*sp)` → **`(0.055 + 0.075*sp)`** (0.26 m total at full speed) and `hot ? 1.12` → **1.05**; or max ~0.34 m total. Cool pass ribbon can keep a bit more (e.g. ×1.15) since it reads well.
- Shorten the hot tail: `LIFE_HOT 0.34 → 0.22–0.24`; keep `LIFE_COOL 0.28`.
- Taper the head too: change `shape = Math.min(f, 0.10 + 0.90*idxT)` → `Math.min(f, 0.04 + 0.96*idxT)` so the base at the foot is a point, not a 0.7 m slab; or start the trail 0.25 m behind the ball.
- Lower hot alpha to ~0.85 and skip the heavy ink border on the outer band when hot (use ink only on the base colour, 1 row each side) so it looks like ink arc, not a grey pipe.
- Optional: draw the hot trail as 2–3 slim parallel speed lines instead of a solid ribbon; and make sure the ball stays visible at the tip (it currently leaves the frame before the trail disappears).

---

## 7. Goal moment is over-stacked, and the confetti barely reads

![goal moment](../shots/review/v2-04-goal-a@2x.png)
![goal moment 0.3s later](../shots/review/v2-05-goal-b@2x.png)

**What / where**
- Stacked in the lower-centre of `v2-04`/`v2-05`: gold GOAL! plate → scorer strip (`parvvvv`) → an unlabeled pink ECG/waveform strip covering full width; on top of them the `YOU` and `ronny` tags collide with the plate's right edge and sit on the celebrating keeper's arms. Players (blue scorer, keeper, RAZ) are partly hidden behind the banner. `v2-04` also has `KOVAC` on top of the starburst and the net.
- The goal FX at the net is a big circular emblem (two gold/blue rings + 8-point star on a pale disc) that reads like a sun medallion/lifebuoy, not an explosion, and it stays ~0.9 s later (`12-goal-c`).
- Confetti: at 0.42 s and 0.72 s after the goal (`v2-04`, `v2-05`) only ~12–18 small diamonds are visible, all clustered at the goal mouth; at 1280 it reads as a few pixels near the starburst. `fx.ts`: 110 diamonds then 72 at +0.3 s (`goalBurst` at `fx.ts:472–520`), speed 5.5–13 m/s, gravity 5, size 0.17–0.34 m, drift sign pushes back toward the pitch from the goal line — but the chase camera is at the centre, so most of the burst happens far up-screen and behind the KOVAC label.
- The confetti cap is 200 (`fx.ts:29`) — plenty of room to add more.

**Why it hurts**
The goal is the emotional peak of the game and the one moment the camera is mostly static; right now the screen is a stack of three plates + labels + a star, while the celebratory payload (confetti) is barely visible and the actual celebration pose is covered.

**Fix**
- **Hide all name tags during `phase==='goal'`** (see item 1.4) — immediate cleanup; the scoreboard and GOAL plate already identify you and the scorer.
- **`src/ui/hud.ts:1751–1766` (`drawGoal`)**: move the plate up/left out of the players: e.g. `cy` 0.60h → **0.33h** (or pin it to top-centre under the score bug at `y=(12+96+8)*s`) and shrink `pw` 384→330*s. Drop the pink waveform strip and either remove the scorer strip or fold the name into the plate ("GOAL! · parvvvv"). If it's meant to be crowd noise, label it "CROWD" — right now it reads like debug.
- **`src/fx/fx.ts`**:
  - More confetti: 110 → **150**, second wave 72 → **110**, `CONFETTI_CAP 200 → 320`; slightly larger `0.17–0.34 → 0.20–0.40`; up bias 5.5–13 → **7–16**; spread `oz ±4.6 → ±7`.
  - Add a **camera-facing wave**: spawn ~60–80 diamonds in the top third around the camera's forward point (2–6 m in front of the lens, ±5 m lateral) drifting down for 1.2–1.6 s, so the shower is visible regardless of shot size. Cap total ~320.
  - Reduce the starburst: scale down / fade the `flash` star by 0.45 s; make the two rings thinner or turn the star into an asymmetric ink-splat or a ground ring pulse under the scorer. At the very least, stop drawing it over the keeper: move it to the goal-line centre and shrink ~25%.
- After the change verify at 1280×720 chase: the scorer's celebration should be visible, banner not covering any player, at least 40–60 confetti pieces in the frame for the first second.

**Also note:** the goal banner's placement at `cy=0.60h, cx=w/2-248*s` may collide with the foreground player depending on where the goal is; moving it to y≈0.3h solves the `v2-04`/`v2-05` collisions.

---

## 8. Ground markers: too many rings, two gold hoops around YOU

![close-up: two gold rings under YOU + a pink ring](../shots/review/v2-02-chase-closeup@2x.png)

**What / where**
- In chase whenever YOU has the ball there are **two gold rings** around the player — the human's ring (`main.ts:129–133`, gold, 0.50–0.62 m) and the ball ring (`main.ts:108`, gold, 0.38–0.50 m) — because the dribble point is 0.55–0.9 m in front/right (`gameplay.ts:763–766`). `v2-02` shows the two overlapping gold circles as a figure-8; `v2-01`, `16`, `v2-12` show the same.
- Other players all carry cyan/pink rings; while YOU has the ball, pass-target rings (`main.ts:118–127`) put a lime ring on each of the 3 teammates, and the chosen target gets a second gold ring (1.42× scale). Plus charge ring and dodge aura. Result: 8–10 rings on screen, with gold used for YOU + ball + target.
- The ring scale `sc = (p.hasBall?1.3:1.0) * clamp(cameraDist/16, 1, 2.3)` (`main.ts:969`) makes them up to 2.3× in broadcast (0.62 m × 2.3 = 1.43 m radius for the human). In `v2-03` the two gold hoops at right are almost as big as the players.
- Ball ring is drawn at 0.9 opacity, 0.125 m band, on every ball contact — it's very persistent.

**Why it hurts**
The rings are supposed to tell you who is who; with two golds for YOU, gold also for pass target and green/cyan/pink for everyone else, they instead read as hula-hoops and compete with the players' feet and the ball. The "who has the ball" signal (ball ring) is visually merged with "who is YOU" (gold human ring) precisely when they coincide.

**Fix**
- **Drop the ball ring when the ball is owned** (or always): in `main.ts` around the `ballVisual.update(...)`/ring block, hide `ballRing` when `ball.ownerId >= 0`; keep it only for a loose ball and for the first 0.12 s after a kick if you want the thump. Then "YOU has ball" = one gold ring.
- Or differentiate: ball ring → 4 short gold corner arcs (like the carrier brackets) instead of a full circle; human ring stays a full ring.
- **Pass rings**: only show the target ring (gold) while RMB is held / during a pass preview window (`showHi = carrierIsHuman && i===passTargetId`), not lime rings on every mate for the whole possession. If you want to keep options visible, use tiny chevrons above boots, not full rings.
- **Cap ring scale**: `clamp(dist/16, 1, 2.3)` → `clamp(dist/16, 0.9, 1.7)`; reduce carrier ring scale 1.3→1.15. Thin the geometry slightly (0.50–0.62 → 0.50–0.575 for human; 0.59→0.57 for others) and drop opacity 0.85→0.75.
- Palette: lime + cyan + pink + gold + blue + red on snow is a lot; removing the lime "option" rings brings it back to blue/red/gold.

**Evidence:** `v2-02-chase-closeup@2x.png`, `v2-01-chase@2x.png`, `16-sprint-puffs.png`, `30-mobile-touch-play@2x.png`, `v2-03-broadcast@2x.png`.

---

## 9. Crowd and ad boards: high-frequency noise and obvious repetition (plus the wordmark/board clash)

![kit screen: wordmark over repeated INK STRIKER/DUSK CUP boards](../shots/review/v2-14-menu-kit@2x.png)
![chase: far stand + ad strip](../shots/review/v2-01-chase@2x.png)

**What / where**
- The crowd is made of 2–4 px saturated tiles in ~8 colours (red, orange, pink, teal, blue, cream). At gameplay distance it reads as confetti static; behind the goal it is the highest-contrast thing in the frame and competes with the net/keeper. In the kit screen the top third is a wall of the same mosaic plus boards.
- Ad-board strip: "INK STRIKER" appears on 5 of the 15 blue-side boards (styles 0, 2, 5 are all INK STRIKER variants, plus style 5 is a stripe variant) and the sequences put 0/1 at high frequency. At 4.2 m per board it becomes a visible repeated wordmark ("INK STRIKER · SNOW LEAGUE · DUSK CUP · INK STRIKER …"). `stadium.ts:1135–1157` (`blueSeq`/`redSeq`).
- Behind the goal there are 6 boards per end `[1,7,6,3,1,6]` / `[0,2,5,3,0,2]` (`stadium.ts:1151–1154`) right at the goal mouth, directly behind the net. With the new goal frame they fight the net instead of framing it.
- Left end of the far stand has a plain dark-red box (dugout?) with no label/bench, reads like a hole (`_crop-05-leftstand.png`, `v2-01` far left).
- Kit screen: the yellow "INK STRIKER" wordmark sits directly on top of a yellow "INK STRIKER"/"DUSK CUP" board band; the bottom of the title merges with the boards (`v2-14`, `25-kit-spin-1..3`). The "snow" boxed sub-word is also very small against the same band.

**Why it hurts**
The new stands are an asset and read as "stadium" at a glance, but the dot-mosaic style is the only element in the game with no hard ink shapes and no calm areas; it flattens depth (crowd reads as texture) and makes the goal and menu wordmark harder to read. The board repetition shows the seams of the texture atlas.

**Fix**
- **Crowd**: in the crowd material/instance colours, desaturate ~20–25% and dim value ~10%; widen the palette a little toward creams/violets/ice blues so red no longer dominates 50%; skip the brightest tiles behind the goals. If cheap, scale the dot quads slightly (e.g. 1.15×) with larger gaps/aisles so they read as rows instead of pixels. `stadium.ts` crowd build (~lines 700–900) + instance colours. Also darken the wall band immediately behind the net (the goal's dark recess helps; add a mid-violet hoarding strip behind the goal mouth so the white net/frame separate).
- **Boards**: reduce INK STRIKER share — e.g. `blueSeq = [0, 2, 5, 3, 0, 4, 2, 6, 5, 1, 0, 3, 2, 6, 4]` still has 5 but spread; or use the 8 atlas designs 3,4,6,7 (blue gold/sparkle, teal SNOW LEAGUE, red/white checker, deep violet) for 2 of every 5. Increase board width 4.2 → 5.2 m (fewer boards, longer runs) or add 2–3 plain-colour boards as visual rest. Behind-goal seq: put plain/team boards behind the net (`[3,7,3,7,...]`) rather than wordmarks so the goal separates.
- **Dugout**: add two rows of seated sub silhouettes or a team-colour banner/snow roof so the red box reads as a dugout, not a missing texture (`stadium.ts` around the bench bays).
- **Kit screen**: add the top-left scrim described in item 4, and/or change the kit camera's look target/z so the board band is not directly under the wordmark.

---

## 10. HUD: 8 bright green chips dominate the right edge; small-window text collapses to 6–8 px

![desktop HUD](../shots/review/v2-01-chase@2x.png)
![907×510 HUD](../shots/review/28-907x510.png)
![640×360 HUD](../shots/review/29-640x360.png)

**What / where**
- The ability column (`hud.ts:1114` `abilityGeom`, `hud.ts:1176` `drawAbilityColumn`) draws **8 identical 122×30*s rounded green plates**, 6*s gap, ending 18*s from the right, starting at `h-72*s - (8*30*s+7*6*s)` → at 1280×720 they occupy x≈1148–1264, y≈405–690. Every ready chip is a saturated mint/teal fill with a white gloss edge. At 1920 the column is 162 px wide and 385 px tall. Visually it is the second loudest object after the score bug and it hides labels/players underneath (item 1). `29-640x360` shows all 8 chips at 75×19 px with ~6 px text — not legible; `28-907x510` at ~7 px.
- `compactAt(s)` = `w < max(780*s, 560)` (`hud.ts:439–440`). At 907×510, s=0.63 → threshold 560 → not compact, so chips + brand + reticle all draw tiny; at 640×360, s=0.62, threshold 560 → 640 ≥ 560 → still not compact. The scale floor `s = clamp(h/810, 0.62, 1.6)` (`hud.ts:357`) is what makes the text sub-9 px.
- The brand + score bug + radar fill the whole top band; in chase the score bug is 392*s = 348 px wide and 96*s = 85 px tall at 720 — big, but readable and good-looking. Fine at 1280/1920.
- The radar uses tiny 4–5 px dots and no legend; acceptable, but at compact sizes the radar is huge (item 2).

**Why it hurts**
The column is a control legend, not the game; 8 equal-weight mint-green plates pull the eye from the snow, the ball and the goal, and are the reason labels vanish under the right side. At small desktop windows the HUD becomes decorative rather than usable (6 px labels).

**Fix**
- **Quieter ready state**: ready chips → dark ink plate with a slim team-green left keyline and a small green ready dot/keycap; reserve the strong green/orange fill for *active/charging* states (`drawAbilityColumn` `hud.ts:1176+`). This alone cuts the right-edge mass by ~60% without changing layout.
- **Small-screen legibility**: change `compactAt` to something like `this.w < 980 || this.h < 560` (or `w < Math.max(900*s, 760)`) so 907×510 / 640×360 use the reduced HUD (no chips/brand; radar under score bug; keep reticle if mouse). Alternatively raise the scale floor to ~0.72 and let top bar cap widths shrink. Also make the chip label font grow with a floor (e.g. `max(11, 11.5*s)` CSS) if chips remain.
- **Footprint**: widest quick win is 2 columns × 4 rows (bottom-right block ~2×104*s wide, 4×30*s high = 138 px tall instead of 280) — less vertical occlusion of the right side; or keep the column but drop width 122→104*s and gap 6→4*s. If you do the label-exclusion in item 1, the overlap is solved even without resizing.
- Top row is otherwise good: brand, score bug, radar anchored and don't collide at 1280/1920 (verified).

---

# P2 — polish

## 11. Character close-up polish

![RAZ curls close-up](../shots/review/v2-02-chase-closeup@2x.png)
![kit turntable back/side](../shots/review/25-kit-spin-3@2x.png)
![kit screen](../shots/review/v2-14-menu-kit@2x.png)

**What's good first:** faces read at 1–2 m — big white eyes with black pupils, thick brows, a small friendly smirk, gold-tinted cheek highlight; the blue #7 kit with pixel number, armband, collar and sock trim is genuinely charming; red vs blue vs yellow GK read instantly; hair styles do vary. The kit locker profile shot (`25-kit-spin-4`) is a good character.

**What's off, in order**
1. **Curly hair = bunch of grapes.** `characterDetail.ts:692–718` builds the `case 2` curls from **~40 small spheres** in four perfectly concentric rings (radius 0.044–0.050). On RAZ in `v2-02` the result reads as a blackberry/grape cluster with a hard spherical outline rather than an afro. Fix: 12–16 larger irregular clumps (r 0.07–0.10) placed with jitter, 1–2 asymmetric fringe clumps; drop the concentric ring regularity; let 2–3 tufts break the silhouette. Same budget, much better read.
2. **Top-heavy silhouette.** In the hero crop and kit back view the delts/upper arms balloon (shoulder span ≈3 head widths) while the calves and forearms are thin tubes; the shorts taper to a hard V. It's a deliberate arcade look, but it reads slightly action-figure. Suggest `ualRig`/`characterDetail` deltoid radius −10–15%, calf radius +10%, and check the shoulder seam in the back view (`_crop-02-kit-char.png`): the sleeve cap has a visible hard ridge where it meets the torso.
3. **Kit showcase idle is an A-pose mid-stride.** The locker spins the player on the spot (`main.ts:938–940`, 0.7 rad/s) while the idle pose keeps arms abducted and one foot forward — it reads like a mannequin caught walking (`25-kit-spin-1..4`). Add a dedicated hero pose for the kit showcase (weight on one leg, hand on hip / ball under arm, other arm relaxed) and slow the turntable to ~0.35–0.45 rad/s. Also check the hand/finger shape (small amber blobs, mitten-like at distance) — fine, but the arm splay is the bigger tell.
4. **GK yellow shares the gold "YOU" cue.** The keeper kit is `gkYellow 0xffc22e`; the YOU ring, ball ring, carrier brackets and pass-target ring are all gold. In `21-keeper.png` the keeper's "you" ring almost disappears against his own kit. Consider a small accessory change (white/teal gloves) or make the keeper's own ring white + gold double-stroke; or shift GK to lime/teal.
5. **Numbers read only on YOU/GK at chase distance**; other backs' numbers (RAZ has some on the front) are not legible. That's fine — hair/skin silhouette carries identity. If cheap, +15% back-number size.

**Do not over-invest in faces at gameplay distance:** at chase you almost never see them (backs of heads). The current budget is right; just make the home hero bright enough to show them (item 4) and consider using a face-on reaction in the goal moment instead of adding more detail.

---

## 12. Atmosphere / read polish (and small oddities)

![1920 chase: snowfall](../shots/review/v2-10-1920-chase.png)
![top-down: white floodlight halo body at top-left](../shots/review/v2-08-topdown.png)

- **Snowfall is too faint at 1080p.** 1,500 flakes in a 40×40×24 m box, sizes 0.095–0.295 m, alpha 0.64–0.97 (`weather.ts:155, 189–193`). In `v2-01`/`v2-10` I can find flakes if I look, but they read as 3–5 px specks; most of the "snow" impression comes from the clods (item 5). If snowfall is meant to be part of the new atmosphere: raise count to **2,200**, scale sizes ~1.25×, add a handful of deliberate near-camera flakes, and push the alpha floor to 0.72. (Do not overdo — it should not obscure the ball.) The sky itself (clouds, moon halo, pink horizon, cobalt zenith) is the strongest new element — no notes.
- **Ball drawn 1.32× physics radius** (`main.ts:136`, 0.29 m visual radius = 0.58 m diameter vs 1.84 m player). In the chase close-up (`v2-02`) and mobile (`30`) it reads like a beach ball at the player's hip. Reduce to **1.12–1.18**; keep the real physics radius. The contact shadow (`ballBlob` 0.95) is subtle — slightly stronger/lower will ground it while the size comes down.
- **Top-down floodlight halos**: in `v2-08` a huge white translucent disc sits on the pitch at top-left (plus one at bottom-left and top-right) — it's the additive floodlight glow billboard seen from directly above. Also present pre-rebuild (`play-topdown.png`), so not a regression. Fix: in the `topdown` branch (`main.ts:873–876`) hide the glow/sky billboards or fade them when camera.y > 40 (they're only meant to read from ground level).
- **Scorer "ECG" strip**: the pink waveform below the scorer name in the goal banner (`v2-04`, `v2-05`) has no label or legend; it reads as a debug/audio-monitor artifact. Either label it CROWD and use a soft filled area, or remove it — the GOAL plate + score bug + confetti are enough.
- **Onboarding copy**: the first-run strip (now correctly alone — the controls ribbon yields to it, `hud.ts:451–461, 1029`; verified in `23-onboard-firstrun.png`) still ends with "TAP OR PRESS ANY KEY TO START" while you're already in play; change to "TAP / PRESS ANY KEY TO DISMISS". The strip sits at y=106–139.5 at 1280×720 (2 px under score bug shadow) — fine.
- **Goal-detail note:** the chunky frame/snow-load/team wraps (from `goalDetail.ts`, 03:03) are a clear improvement over the 02:33 shot — keep. The remaining goal-read problem is labels (item 1) and the backdrop crowd (item 9), not the frame.
- **`behindgoal` debug preset**: camera sits behind the red net so the net grid covers the whole screen (`v2-09`). Not reachable from the UI as far as I can tell (`main.ts:1250` only), so not user-facing — flagging only in case it's used for a replay/cinematic.
- **One transient page error** (`ReferenceError: quadGeometry is not defined`) appeared once during concurrent edits (batch B); later batches were clean. Probably an HMR mid-edit artifact — worth a one-line check that the current build doesn't log it.

---

## Regression check vs the pre-rebuild build (`shots/game/play-chase.png`, 00:40)

| | Verdict |
|---|---|
| **Sky / clouds / moon / horizon** | **Big improvement.** The flat lavender band is replaced by layered pastel cel clouds, a cratered moon with ring halo, warm horizon and dark mountain ridge. Keep. |
| **Stadium / crowd / ad boards** | **Big improvement** in world-building; ad boards are legible and snow-topped; goal dressing is now chunky and team-wrapped. See item 9 for noise/repetition. |
| **Characters (faces, hair, numbers, accessories)** | **Big improvement** in close-up and menu. Gameplay still only shows backs, so the gain is mostly menu/kit + goal close-ups; hero is dim (item 4). |
| **HUD redesign (score bug, radar, pills)** | **Improved readability** (better contrast, score caps, YOU/RED tags, status line). But the score bug grew (~1.3×), the 8 green chips are louder and taller, and pills are bigger → more occlusion (items 1, 10). |
| **Name labels** | **Regression.** Old plain-text labels were small and mostly non-overlapping in the old shot (KOVAC, notAdarsh only); the new pills are bigger, there are more on screen, and they pile up over the far goal and each other. De-overlap added at `main.ts:1110` is inadequate (item 1). |
| **New FX — sprint snow clods (`SprintPuffs`)** | **New regression.** Opaque 0.2–0.5 m faceted white icosahedra with 2.2 px ink outline, 3 per foot strike from all 8 players → reads as paper/ice litter across the pitch (item 5). |
| **New FX — charged-kick gold trail** | **New issue.** Wide opaque gold ribbon = 0.69 m wide pillar from the player's feet, ball gone from tip (item 6). |
| **New FX — cool pass trail, kick burst, goal star** | Pass ribbon reads well; the kick-burst starburst is okay; the goal medallion + banner stack needs work (item 7). |
| **Broadcast camera** | Old was also an empty pitch (`play-broadcast.png`), but with a clean mountain horizon. Now the new stadium is cut at the top by a taller HUD while 85% of the frame is still empty snow → reads as a broken crop. Fix in item 3. |
| **Onboarding** | **Fixed.** Old was a giant centre plate over the pitch; new is a slim top strip and the canvas CONTROLS ribbon now yields to it (verified). Only the "TAP OR PRESS ANY KEY TO START" copy is stale. |
| **Scorecard** | Clean and good (`24b-scorecard-live@2x.png`): centred, readable, scrim dims the pitch, HUD hidden. (A snapshot taken under the scripted debug API can leave the last HUD frame frozen under the scrim — that is a harness artifact, not real gameplay; natural finish clears it.) |
| **Kit locker** | Best-looking screen; character is well lit, swatches read, panels sharp. Only the wordmark/board clash and the idle A-pose (items 4, 11). |
| **Mobile 390×844** | New overlaps / overwhelm: CAM+pause on score bug, radar over the far half, stamina pod under the touch cluster (item 2). |

---

## Checked and OK — don't spend time here

- **Onboarding vs controls ribbon**: no longer collides — `hud.ts:451–461, 1029` suppresses the in-canvas ribbon while the DOM strip is visible. Verified: `23-onboard-firstrun.png` shows the strip alone in the score-bug band. (Strip itself: 296–983 × 106–139.5 at 720p.)
- **Scorecard**: `24b-scorecard-live@2x.png` — clean, HUD gone, readable; mobile `27-mobile-scorecard@2x.png` fits 390 px with 16 px margins. The HUD visible under the card in `24-scorecard@2x`/`27` is a debug-`simulate()` freeze artifact only.
- **1280/1920 top-row anchoring**: brand, score bug, radar, bottom-left speed, stamina pod all positioned correctly, no collisions at 1280×720 or 1920×1080 in chase; 1920 scales uniformly (s=1.333) — no stretching.
- **GK readability**: yellow keeper is instantly distinct from red and blue; keeper chase framing (camera inside goal mouth) works; chips swap to PUNCH/THROW/JUMP/DIVE L/DIVE R correctly.
- **Score bug legibility on snow**: dark plate + gold keyline reads great at every size tested; score caps, YOU/RED pills, clock all clear.
- **Kit locker panel**: colours, kit cards, equipped state, buttons all clean.
- **Menu (mobile)**: 4-tab bottom nav fits; the panel is readable; the top-left "STRIKER" is partly covered by the Lv.1 pill at 390 px (`19-mobile-menu@2x.png`) — small P3; the hero is off-screen behind the card (acceptable, but you could drop the 3D character on portrait and use a banner).
- **Goal frame / snow load / team wraps**: improved at 03:03 — keep.

---

## Smaller polish backlog (P3, 1-line each)

1. Mobile menu: `P STRIKER` wordmark is overlapped by the `Lv.1` XP pill at 390 px (`19-mobile-menu@2x.png`); reduce brand width or hide the wordmark on portrait.
2. Onboarding copy "TAP OR PRESS ANY KEY TO START" → "…TO DISMISS" (in play).
3. `LIVE · TOPDOWN` / `LIVE · BEHINDGOAL` brand pill: fine for a debug view; don't ship topdown as a user camera without addressing the halo blobs.
4. Ad-boards: style 0 and 2 are both blue/cream "INK STRIKER" — merging look-alike styles would cut perceived repetition more than adding new ones.
5. The `POSSESSION` pill on the speed plate duplicates the gold carrier brackets/ring; consider choosing one.
6. Menu mobile: kit hero transition — the 3D player is nearly in the right-hand ad boards in the home orbit; a subtle depth-of-field would help, but the scrim is the cheap fix.

---

## Capture log / method

All shots live in `shots/review/`. Live app: `http://127.0.0.1:5173`, Chromium headless with `--use-gl=swiftshader --enable-unsafe-swiftshader`, Playwright; `page.screenshot({ timeout: 90000 })`; state driven through `window.__STRIKER__` (`menu.close()`, `setPhase('play')`, `simulate(...)`, `teleportPlayer/Ball`, `giveBall`, `setCameraPreset`, `menu.open('kit')`, `scorecard.show()`), with 1280×720@2x, 1920×1080@1x, 390×844@2x touch (Android UA so `body.touch` is set), 907×510 and 640×360.

**Authoritative (`v2-*`, 03:13–03:15 IST):**
`v2-01-chase@2x.png` · `v2-02-chase-closeup@2x.png` · `v2-03-broadcast@2x.png` · `v2-04-goal-a@2x.png` · `v2-05-goal-b@2x.png` · `v2-06-chase.png` · `v2-07-broadcast.png` · `v2-08-topdown.png` · `v2-09-behindgoal.png` · `v2-10-1920-chase.png` · `v2-11-1920-broadcast.png` · `v2-12-mobile-touch.png` · `v2-13-menu-home@2x.png` · `v2-14-menu-kit@2x.png`

**Supporting / earlier in this session (use where noted):**
`23-onboard-firstrun.png` (onboarding fix, 03:02) · `24b-scorecard-live@2x.png` (clean scorecard, 03:02) · `25-kit-spin-1..4@2x.png` (turntable, menu unchanged since 00:55) · `30-mobile-touch-play@2x.png` (390×844@2x touch, 03:08 — best for zooming the mobile overlaps) · `16-sprint-puffs.png`, `15-kick-trail.png`, `14-kick-burst.png` (FX, 02:46) · `21-keeper.png` (keeper, 02:43; camera was tweaked 03:01) · `28-907x510.png`, `29-640x360.png` (HUD, 02:57) · crops: `_crop-v2-fargoal.png`, `_crop-v2-10-labels.png`, `_crop-v2-12-mobile-top.png`, `_crop-v2-12-mobile-bottom.png`, `_crop-01-hero.png`, `_crop-01-hero-face.png`, `_crop-02-kit-char.png`, `_crop-05-leftstand.png`.

**Commands used for evidence:** live DOM `getBoundingClientRect()` on the touch cluster (`30`), `getComputedStyle` on `#onboard`/`#touch`, `body.className`, plus the HUD source constants cited above. No console errors in the v2 batches (one transient `quadGeometry` error during concurrent edits in an earlier batch).
