# INK STRIKER — independent visual review #2

**Reviewer:** art-review-2 (second-pass visual QA, read-only on `src/` and `index.html`)
**Snapshot:** 15 Dec 2026, ~21:07 IST (UTC+5:30), live dev server `http://127.0.0.1:5173`
**Final-build files:** `main.ts` 20:52:56 · `characterDetail.ts` 20:43:27 · `ualRig.ts` 20:44:50 · `hud.ts` 20:16:20 · `index.html` 21:13:28 (onboarding follow-up) · `cameraRig.ts` 19:46:08.
**Captured by me:** Chromium headless + SwiftShader, Playwright, at 1280×720@2x, 1920×1080@1x and 390×844@2x touch (Android UA + `hasTouch` + `body.touch`). Nothing in `src/` or `index.html` was modified by this review.

> **Snapshot note.** The tree was being edited while I started. The compact-touch HUD landed at 20:16–20:17, char-polish-2 at 20:43–20:44, and a name-tag HUD scaling fix in `main.ts` at 20:52:56 (a mid-edit `hudS` ReferenceError during a 20:51 capture was resolved; all final captures boot clean with **0 page errors**). Desktop shots were re-captured after the freeze, 20:56–21:06. Touch gameplay was re-captured 21:07. The lead's one follow-up `index.html` CSS tweak — moving/compacting the first-run `#onboard` strip — landed at 21:13:28; I re-verified it at 21:19 (see mobile section). All evidence below is from that final state. `shots/review2/_tmp` probe frames were removed.

---

## Verdict in one paragraph

**The two P0s from review 1 are genuinely fixed, and the visual direction is now coherent enough to ship — but I would hold one short final polish pass first.** Name tags no longer pile up or hide the far goal in chase, and the compact-touch phone layout has gone from unusable to clean (measured **0** pad/pad overlaps, **0** pad/HUD hits, **0** off-screen pads). The home hero is visible, the clods are now spray rather than rocks, the charged trail is slim, and the goal moment finally reads: no tags, real confetti, no medallion. **What still holds the sign-off is composition, not breakage:** broadcast is still a crowd wall over a near-empty snowfield with almost every player unlabelled; the eight saturated mint-green ability chips still own the right edge; the crowd/board mosaic is the loudest texture in the game and still sits under the kit wordmark; and the home hero is still visibly dimmer than the kit hero. On mobile, the goal banner and end-of-match scorecard still neglect the touch pads. None of these needs new art — the top fixes are constants, a palette/opacity pass, and two CSS rules.

**Overall: 7.3 / 10. Ready-to-ship answer: not as-is; yes after a focused 30–60 minute pass on the top five below.**

### Key evidence at a glance

![Chase after the fix: five clean tags, unobstructed goal, fewer/smaller clods](../shots/review2/r2-05-chase-settled-1280@2x.png)
*Chase 1280×720@2x — P0-1 fixed: five tags, zero overlaps, far goal clear.*

![Box attack with eight non-overlapping tags](../shots/review2/r2-06-chase-box-tags-1920.png)
*Box-attack stress 1920×1080 — eight tags, none overlapping; goal remains readable.*

![Mobile compact-touch chase, no overlaps](../shots/review2/r2-m05-touch-chase.png)
*390×844@2x touch — steady-state HUD/pad layout fixed: 0 overlaps, 0 HUD hits.*

![Broadcast 1920: crowd wall, empty pitch, only YOU labelled](../shots/review2/r2-07-broadcast-settled-1920.png)
*Broadcast 1920×1080 — still the weakest shot: crowd wall, no sky/roof, tiny play, one tag.*

![Goal moment 1920: tags gone, confetti reads](../shots/review2/r2-09-goal-moment-1920.png)
*Goal moment 1920×1080 — read fixed (no tags, real confetti); ECG/3-plate stack remains.*

![Home vs kit hero exposure crop](../shots/review2/crop-home-vs-kit-hero-1280.png)
*Home vs kit hero crop — readable now, but mean luminance 0.37 vs 0.63.*

---

## Score card

| Area | Score | One-line reason |
|---|---:|---|
| **Characters** | **7.5 / 10** | Faces, hair and kit finally read on the kit screen and in the box; new curl clumps work, but the silhouette is still torso-heavy / thin-calved, the turntable pose is a soft A-pose, and home is underlit. |
| **World** | **7 / 10** | Stadium, snow-loaded goals, snow banks, trees and floodlights are rich and coherent; the saturated fan mosaic and repeated ad boards still overpower the calm snow-dusk direction. |
| **Sky / atmosphere** | **8.5 / 10** | Dusk bands, cut-paper clouds, moon, mountains and the now-readable snowfall are the strongest asset and unify every chase / swoop frame — though broadcast throws most of it away. |
| **HUD** | **7 / 10** | Score bug, radar, meters and scorecard are crisp; the compact-touch HUD is a real success; the 8 ready chips are still the second-loudest thing in play and one tag still lands on the SPEED plate. |
| **FX** | **7.5 / 10** | Confetti, single-star goal pop, halved clods and slim trail are clear upgrades; slide/tackle bursts are still white polygon litter and the straight-away hot trail + star still reads as a gold lollipop. |
| **Menu** | **7.5 / 10** | Kit locker is the best screen in the game and home now shows the hero; home is measurably ~40% darker than kit and the title still competes with the INK STRIKER boards behind it. |
| **Mobile** | **7 / 10** | Steady-state touch play is clean and readable; the compact onboarding pill now clears the HUD; goal-moment overlays still collide with the pads, scorecard leaves touch controls visible, and portrait broadcast is an empty crop. |
| **Camera** | **6.5 / 10** | Chase, keeper and kickoff swoop are strong and readable; broadcast now shows the stadium but still crops the sky and leaves the play tiny, with the name-tag gate starving it of labels. |

---

## P0 — status vs review 1

### P0-1 · Name tags hiding the far goal / piling up — **FIXED**

- **Default chase, 1280 and 1920:** five pills on screen (`YOU`, `RAZ`, `lakshayghai`, `VEX`, `notAdarsh`), **no overlaps**, **no pill in front of the far goal**, **no pill under the radar or chip column**. The goal frame, net and keeper are completely clear. See `r2-05-chase-settled-1280@2x.png` and `r2-05-chase-settled-1920.png`.
- **Worst-case box attack, 1280 and 1920:** all eight players labelled (`ronny`, `ORIN`, `KOVAC`, `lakshayghai`, `VEX`, `RAZ`, `YOU`, `notAdarsh`), **none overlap**; `KOVAC` / `lakshayghai` and `notAdarsh` / `lakshayghai` stack cleanly. Labels sit over the net/crowd but the goal is still readable. See `r2-06-chase-box-tags-1280@2x.png` and `r2-06-chase-box-tags-1920.png`.
- **Goal / scorecard:** **zero name tags** in `r2-09-goal-moment-*`, `r2-10-goal-late-*`, `r2-m09-goal-moment-touch.png`; the old `YOU` + `ronny` pile on the GOAL plate is gone.
- **Mobile chase:** only `RAZ` and `YOU`; goal unobstructed; none touch the mini radar or pads. See `r2-m05-touch-chase.png`.
- **What made it work:** camera-distance gate (`src/main.ts:1003`, `< 30 m`), real-width de-overlap (`main.ts:1137–1156`), YOU-first ordering, `hudS`-scaled top margin (`main.ts:927, 1005–1010`), and no markers in `goal`/`finished`.

**Residuals (not a P0; see top issues):** the gate is camera-distance-only, so broadcast loses almost every tag; it still does not know about the bottom-left SPEED plate; the final `markers[mi].y < 124` drop (`main.ts:1155`) is still raw px while the top acceptance test is now `108*hudS+12`.

### P0-2 · Mobile 390×844 touch layout — **FIXED in steady state**

Measured live at 390×844@2x with `body.touch` (Android UA, `pointer:coarse`):

| Element | CSS rect (x, y, w, h) | Collision |
|---|---|---|
| Score bug | 10.4, 12.5, 369.2, 100.0 | — |
| Stamina strip | 103.3, 123.0, 183.4, 20.8 | clear (4 px below bug) |
| CAM / PAUSE | 16, 132, 46, 46 · 328, 132, 46, 46 | clear |
| Mini radar (104×72) | 270, 188, 104, 72 | clear; no longer covers far goal |
| Joystick | 16, 666, 112, 112 | clear |
| KICK / PASS / DRIBBLE | 302, 706, 76, 76 · 240, 728, 54, 54 · 186, 734, 48, 48 | clear |
| SPRINT / FLICK / JUMP / TACKLE | 244, 674, 46, 46 · 300, 648, 48, 48 · 246, 592, 48, 48 · 316, 592, 48, 48 | clear |

- **Pairwise pad overlaps: `[]`. Pad↔HUD hits: `[]`. Off-screen pads: `[]`.**
- SPEED plate is correctly removed; human is visible above the shrunk cluster; radar no longer covers the far goal; stamina is legible under the score bug. The old screenshot's failures are all gone. See `r2-m05-touch-chase.png` and `r2-m12-onboarding-firstrun-touch.png`.
- **First-run onboarding (follow-up tweak verified):** after the 21:13:28 CSS, the phone strip becomes a 115.4×29.3 pill at `(137.3, 148)` showing only **“TAP TO START”**; it clears score bug, stamina, CAM, PAUSE and radar (all hit tests `null`). The pre-tweak capture was 469.2 px wide at 390 px, clipped ±40 px and hit the score bug, stamina and CAM/PAUSE — that issue is fixed by the follow-up. Only copy nit remains: the line should read **“TAP TO DISMISS”**, not “TAP TO START” (you are already in play).
- **Remaining mobile work:** goal moment and scorecard (below), portrait broadcast. See top five / polish list.

---

## P1 verdicts vs review 1

| Review 1 item | Status in this build | Evidence / what changed |
|---|---|---|
| **#3 Broadcast framing** | **Partial — still the weakest camera** | Stadium is now in frame (was a cropped strip), but it is all crowd + ad boards: no roof, sky, moon or mountains; ~60% of the frame is empty snow; players are still tiny; the far goal is absent from the wide shot. `BC_LOOK_Y` is only 3.0, so the top ray is still ~3° below the horizon — the crowd wall fills the top band. Only 2 tags survive (one on an off-screen player). `r2-07-*`, `crop-broadcast-tag-speedplate-1280.png`. |
| **#4 Home hero too dark** | **Mostly fixed — still underlit** | Hero, face, hair, kit and gold ring now read; filter is `brightness(0.84)` instead of 0.58. But the hero crop still averages **0.37 luminance vs 0.63 in the kit showcase** (p90 0.47 vs 0.82); skin goes lavender-grey and the navy kit melts into the background. `r2-01-home-1280@2x.png`, `r2-01-home-1920.png`, `crop-home-vs-kit-hero-1280.png`. |
| **#5 Snow clods** | **Fixed in normal play; slide residual** | Sizes halved to 13–23 cm, 2 per stride, 1.2 px hull and a cooler ramp. Sprint shows small clumps around the boots, not scattered boulders (`r2-12-sprint-puffs-1920.png`, `crop-sprint-rings-clods-1920.png`). Slide still emits 2 per 1/24 s and leaves a ring of ~20 white polygons under the two sliding players (`r2-06-*`). |
| **#6 Charged trail** | **Mostly fixed** | Width is now `(0.055 + 0.075·sp)` (~0.26 m at full speed) with `LIFE_HOT 0.22`; it is a thin gold streak, not a 0.7 m pillar (`r2-13-charged-trail-1920.png`). Straight-away shots still read as a gold pole with a ball on top, and the large star at the foot is now the loudest part of the hit. |
| **#7 Goal moment** | **Read fixed; stack remains** | Tags hidden; the medallion is gone — one quick star, one bold ring + thin team echo; 150 + 110 confetti pieces now fill the goal mouth and read clearly at 1280/1920; scorer and keeper are visible on desktop (`r2-09-goal-moment-1920.png`, `r2-09-goal-moment-1280@2x.png`, `r2-10-goal-late-*`). Still a 3-plate stack (GOAL → scorer → unlabelled pink ECG) at `cy = 0.60h` (`hud.ts:2129, 2180–2182`), and on mobile it spans the width and runs under JUMP/TACKLE. |
| **#8 Ground markers** | **Open / unchanged** | Ball ring is still always drawn (`main.ts:108`, `ballVisual.ts:221–228`); with YOU on the ball there are two gold rings (player + ball, a visible figure-8); every mate still gets a pass-option ring whenever YOU carries (`main.ts:984–996`); ring scale cap is still 2.3 (`main.ts:975`). `crop-sprint-rings-clods-1920.png`. |
| **#9 Crowd + ad boards** | **Open / amplified by broadcast** | Fan palette still uses near-pure blues/reds and bright cream, gold, pink, teal (`stadium.ts:60–68`); `blueSeq` still has five INK STRIKER boards in fifteen (`stadium.ts:1134–1135`), with wordmark boards behind both goals. Kit screen still has no top-left scrim; the yellow title sits over INK STRIKER boards (`r2-02-kit-showcase-1280@2x.png`). The new broadcast top band is a wall of this mosaic. |
| **#10 HUD chips / small windows** | **Open on desktop** | Ready chips are still the same two-tone green plates (`hud.ts:1338–1344, 1453–1479`): 8 stacked × 122×30·s fill the right edge from mid-screen to the bottom. They still pull the eye from the ball and are the loudest colour after the score bug. Small-window variants (907×510 / 640×360) were not part of this round and were not re-tested. |
| **#11 Character polish** | **Improved, still P2** | Curls are now a big clumped mass instead of ~40 grape spheres (RAZ in `r2-06-chase-box-tags-1920.png`, `r2-m05-touch-chase.png`); face, brows, hairline and captain band are crisp in the kit hero. Torso/shoulder mass still outweighs calves/forearms, the turntable stance still reads slightly A-pose, and GK yellow still shares the gold YOU cue. |
| **#12 Atmosphere / oddities** | **Mostly unchanged** | Snowfall is readable at 1080p; ballistic ball is still 1.32× physics radius; ECG strip unchanged; onboarding copy unchanged; top-down halos not re-captured this round. Sky and snowfall look good wherever the camera lets them in. |

---

## New regressions / new ugliness caused by the fixes

1. **Broadcast name-tag starvation (new, caused by the 30 m camera gate).** `main.ts:1002–1003` measures distance from the camera. The broadcast camera sits ~23 m behind the ball, so most players are >30 m from the lens and lose their tags. In `r2-07-broadcast-settled-1920.png` and `...-1280@2x.png`, **five to six players are in frame and only `YOU` is labelled**; the other tag is `notAdarsh`, attached to an off-screen player clipped at the bottom-left. That is the opposite failure from review 1: the goal is readable because nobody is named. **Fix:** in broadcast measure from the ball (or allow a 55–60 m range), and always keep the ball carrier, the keeper and the nearest opponent.
2. **A tag now lands on the SPEED plate.** In broadcast, `notAdarsh` sits on the top edge of the bottom-left SPEED plate (the player is half off-screen behind it). `main.ts` still has no HUD exclusion rects. See `crop-broadcast-tag-speedplate-1280.png` (same at 1920).
3. **Mobile goal moment collides with touch controls.** The GOAL plate is clamped almost full-width (`hud.ts:2125–2129`), and the scorer strip + ECG run underneath JUMP / TACKLE; the scorer's body is completely hidden behind the banner while the pads stay live on top (`r2-m09-goal-moment-touch.png`). On desktop the stack clears the scorer, but the unlabelled ECG still reads like a debug widget.
4. **Mobile scorecard still shows the touch HUD behind it.** `#touch` is hidden only by `body.touch.menu-open` (`index.html:73`); `body.scorecard-open` has a background filter but no `#touch { display:none }`. With the scorecard open, `getComputedStyle(#touch).display === 'block'`; stick, KICK and CAM/PAUSE remain visible through the dim overlay (their `pointer-events` are still `auto`; I did not click-test behind the card). `r2-m11-scorecard-touch.png`.
5. **Portrait broadcast has no composition.** In 390×844 broadcast is a tall crop of a midfield camera: one tiny red player plus ball trail, empty snow for most of the height, ad boards at the top, far goal absent (`r2-m07-broadcast-touch.png`). It isn't broken, but it is the emptiest frame in the mobile game; consider a tighter/taller broadcast branch or simply keep chase for portrait touch.
6. **A 1920px label can still land under the score bug after a de-overlap push.** The acceptance test is `s.y > 108*hudS + 12`, but the final cull is still raw `y < 124` (`main.ts:1155`), and a marker pushed up by 30 px can end at 126–140 at 1080p. Not seen in the final stills, but the constants disagree.

*Not regressions:* home brightness (improved), kit hair (improved), clods (improved), goal readability (improved), mobile steady-state HUD (fixed).

---

## Top 5 remaining issues — priority order

### 1. Broadcast is still the weakest camera, and its tags now vanish — **P1**

**Files/constants:** `src/camera/cameraRig.ts:142–150`; `src/main.ts:1000–1016` (tag gate); `src/main.ts:1137–1156` (HUD exclusions).

**Evidence:** `r2-07-broadcast-settled-1280@2x.png`, `r2-07-broadcast-settled-1920.png`, `r2-07-broadcast-touch.png`, `crop-broadcast-tag-speedplate-1280.png`.

**Why it still fails:** the stadium is now in the frame, but only its lower bowl is: no roof, floodlights, sky, clouds, moon or mountains. The top third is a high-frequency fan mosaic; the middle and lower frame are mostly empty striped snow; the players are 30–40 CSS px tall at 1280 and ~50 px at 1920; the far goal isn't in the wide shot; and only `YOU` has a name tag. The frame reads "crowd wall + practice kickabout", not a TV camera.

**5-minute tune (then verify at 1280 + 1920 + mobile):**
- `BC_LOOK_Y 3.0 → 5.6–6.0` so the top ray clears the horizon and the roof/sky re-enter the frame.
- `BC_Z_WIDE 23 → 20–21`, `BC_FOV_WIDE 37 → 35–36`, `BC_H_WIDE 12 → 11` so players grow ~15–20% and the goal/penalty area comes into play. Keep the tight values (`16.5 / 9.5 / 34`) for the box.
- In `main.ts`, for broadcast gate labels by **distance from the ball** (or raise the range to ~55 m) and keep carrier / keeper / nearest opponent. Do not use `camera.position` for broadcast.
- Add HUD exclusion rects before drawing markers: bottom-left speed plate (`x < 175*s && y > h-92*s`), ability column, radar, score bug (`y < 108*hudS + 14`). Alternatively skip any marker whose projected point is outside the safe play rect (e.g. 5%..95% x, `108*s+16`..`h-96*s` y).

### 2. Eight saturated green ability chips still own the right edge — **P1 (unchanged)**

**File:** `src/ui/hud.ts:1338–1344` (geometry), `src/ui/hud.ts:1453–1479` (ready fill), `1453–1528` (label/key states).

**Evidence:** every chase / box / goal screenshot — `r2-05-chase-settled-1920.png`, `r2-06-chase-box-tags-1920.png`, `r2-09-goal-moment-1920.png`. At 1920 the column is ~162 px wide and 385 px tall, all mint-green.

**5-minute fix:** make the **ready** state a charcoal plate with a slim lime left keyline + small green ready dot (or green keycap only) and reserve the saturated green / gold / orange fill for **active, charging, live dodge**. If you also shave `w 122 → 104*s`, `gap 6 → 4*s`, the column shrinks ~15% without losing keycaps. This was already recommended in review 1 and is still the single easiest noise reduction left.

### 3. Crowd mosaic + repeated ad boards — and the kit wordmark clash — **P1 (unchanged, louder in broadcast)**

**Files:** `src/world/stadium.ts:60–68` (`FAN_SKIN`, `FAN_HAT`, `FAN_COLS`), `stadium.ts:712–717` (`addFan`), `stadium.ts:1134–1145` (`blueSeq` / `redSeq`); `src/ui/menu/menu.css` (hero-title scrim); `src/ui/hud.ts` `drawMiniRadar` is fine.

**Evidence:** `r2-07-broadcast-settled-1920.png` (the top band is now a wall of primary-colour fans), `r2-02-kit-showcase-1280@2x.png` (yellow INK STRIKER board directly behind the yellow STRIKER title), `r2-01-home-1280@2x.png`. The PC harness counts about 2.4k fans in pure blues/reds plus bright cream/gold/pink/teal; the stand has no calm band between boards, fans and roof.

**5-minute fix:**
- In `buildFanMesh`/`FAN_COLS`, desaturate and dim the fan colours ~20%/10% (e.g. lerp each toward a muted violet `#8f86b4` or multiply by 0.82); keep team-skewed blue/red but drop the pure `0xe23b3b` / `0x2b6fe4` and bright pink/gold to fewer seats. That alone calms broadcast and the kit screen.
- Reduce INK STRIKER repetition in `blueSeq`/`redSeq` (five of fifteen each; use the plain/checker/stripe styles 3/7 behind both goals and keep wordmark boards on the side touchlines). Longer runs (board width 4.2 → ~5 m) would also cut repetition.
- Add a `linear-gradient(90deg, rgba(10,7,24,.62), transparent 42%)` scrim behind the wordmark on menu screens, or shift the kit camera/look target so the board row is no longer directly under the title.

### 4. Home hero is visible but still underlit vs the kit hero — **P1 leftover**

**File:** `index.html:53–60` (`body.menu-showcase #gl` `brightness(1.17)` vs `body.menu-open:not(.menu-showcase) #gl` `brightness(0.84)`).

**Evidence:** `r2-01-home-1280@2x.png`, `r2-01-home-1920.png`, `crop-home-vs-kit-hero-1280.png`. Mean luminance of the hero crop: **0.37 home vs 0.63 kit**; p90 **0.47 vs 0.82**. Eyes/face are readable now (the original complaint), but skin goes grey-violet and the navy kit loses its cel bands; the first screen still undersells the character work compared to the locker.

**5-minute fix:** raise the home filter to `brightness(0.93–0.96) saturate(0.98)` (or add a `body.menu-open.home #gl` rule). If the right-hand card gets too bright, add the right-side scrim from review 1 rather than dimming the whole canvas. A warm rim/key accent on the hero would help, but the filter alone closes most of the gap.

### 5. Ground markers still double up — ball ring + pass-option rings — **P1 (unchanged)**

**Files:** `src/main.ts:108` (ball ring), `src/fx/ballVisual.ts:221–228` (always drives it), `src/main.ts:984–996` (all teammates get lime pass rings when YOU has the ball), `main.ts:975` (scale cap 2.3).

**Evidence:** `crop-sprint-rings-clods-1920.png` and full `r2-12-sprint-puffs-1920.png`: two gold rings form a figure-8 under YOU + ball, and the pass target adds a third gold ring at the far right while every mate carries a cyan ring.

**5-minute fix:** hide `ballRing` while `ball.ownerId >= 0` (show it only for a loose ball / first 0.12 s after a kick); when YOU is the carrier, show only the target's ring, not a ring on every mate; cap `clamp(dist/16, 1, 2.3)` at ~1.7.

---

## Also worth a 5-minute pass (below the top five)

- **Goal banner stack / ECG strip:** drop the pink waveform (`hud.ts:2180–2222`), or fold the scorer name into the GOAL plate and shrink `pw` (currently 384·s at `hud.ts:2125`). The plate is still at `cy = 0.60h` (`hud.ts:2129`); on compact touch move it to ~0.34h and either hide the action pads during the goal state or draw under the pads instead of over them. Also hide `#touch` for `body.scorecard-open` (`index.html`, add next to `body.touch.menu-open #touch`, line 73) — one CSS rule removes the faint controls behind the scorecard.
- **Onboarding copy:** `TAP TO START` / `TAP OR PRESS ANY KEY TO START` (`main.ts:440–441`, `index.html:189`) should be **“TAP TO DISMISS” / “PRESS ANY KEY TO DISMISS”**; you are already in play. The new mobile pill is clean now, just verbose copy; consider `TAP TO CONTINUE`.
- **Charged trail & star:** the hot ribbon is now slim, but `r2-13-charged-trail-1920.png` still has the full-size kick star at the foot and the ball straight overhead, reading as a golden lollipop. Reduce the hot star ~25–30% or fade it by 0.14 s; start the ribbon 0.2 m behind the ball so the contact point is not the widest part.
- **Slide puffs:** 2 per 1/24 s from two sliders is still ~20 visible white polygons around a slide. Emit 1 per tick or make slide clods smaller/lower (0.06–0.09 m) and add a glow puff so it reads as powder; sprint is now fine.
- **Kit turntable stance:** the character still stands with both arms out and feet offset as if caught mid-walk; a weight-on-one-leg / hand-on-hip pose would make the best screen even better. Low priority; hair/face are solid.
- **Broadcast portrait:** the mobile broadcast frame is a 390-wide crop of a 16:9 wide shot; one tiny player and empty snow (`r2-m07-broadcast-touch.png`). Either use a tighter taller mode for portrait or keep CHASE for touch.
- **Stale tag threshold:** replace the raw `if (markers[mi].y < 124)` (`main.ts:1155`) with the same HUD-aware threshold (`108*hudS + 12` plus pill height) so 1080p pushed-up labels cannot slip under the bug.
- **Ball size / snow:** ball still reads 1.32× physics radius (beach-ball-ish at the player's hip in `r2-12-sprint-puffs-1920.png`); 1.15–1.20× would sit better. Snowfall itself is fine now.

---

## Checked and OK — don't rework

- **Chase read:** far goal, keeper, net and snowfall are unobstructed; the HUD top row anchors cleanly at 1280, 1920 and 390 compact; brand, score bug and radar don't collide.
- **Kickoff swoop:** good at 1280, 1920 and mobile — wider/higher frame, countdown + GET READY, YOU tag, clean composition (`r2-08-kickoff-swoop-*`, `r2-m08-kickoff-swoop-touch.png`).
- **Scorecard:** clean and centred at 1280 and 1920 with HUD fully cleared after one `simulate(0)`; mobile card fits 390 px with 16 px margins (`r2-11-scorecard-1920.png`, `r2-11-scorecard-1280@2x.png`, `r2-m11-scorecard-touch.png` — the only mobile nit is the pads behind it).
- **Kit front + menu panels:** cards, swatches, tab bar, toggles and CTAs are sharp; stats and settings fit at both desktops and 390 px with no clipping (`r2-03-*`, `r2-04-*`, `r2-m03-*`, `r2-m04-*`).
- **Mobile steady-state touch play:** clean; every pad separated; 10 control elements accounted for; human visible; far goal clear. The compact-touch pass is a success.
- **Goal readability (desktop):** tags gone, single star + ring, confetti reads strongly in the net, scorer visible, score legs readable; the remaining issues are the 3-plate stack and ECG, not clutter of the play.
- **Puffs / trail in normal play:** sprint clods now read as snow spray; the charged trail is slimmer and short; no longer a screen-wide pillar.
- **Home / stats / settings hero:** face, hair, brows, captain band, sock trim and gold ring are now readable; no crushed-black silhouette (remaining complaint is exposure, not visibility).
- **Zero page errors** in every final capture batch (1280, 1920, mobile, onboarding). `hudS` ReferenceError was only in a mid-edit snapshot before 20:52:56.

Not re-tested this round: top-down / behind-goal debug cameras, 907×510 / 640×360 small-window HUD, keeper controls, full match playthrough. No claims are made on those.

---

## Capture log & method

All final evidence is in `shots/review2/`.

- **Desktop 1280×720@2x:** Chromium headless, SwiftShader, Playwright, viewport 1280×720, DSF 2 → 2560×1440 PNGs. `?seed=2247`; menu via `menu.open('home'|'kit'|'stats'|'settings')`; chase via `menu.close(); setPhase('play');` + **100 × `simulate(0.016)`**; broadcast via `reset(); setPhase('play'); setCameraPreset('broadcast'); simulate(0.9)`; kickoff swoop via `setCameraPreset('chase'); reset(); simulate(0.12)`; goal via a real `teleportBall(64, 0.6, 2.8, 22, 3, 0)` finish until `phase==='goal'`, then +0.14 s (moment) and +0.5 s (late); scorecard via `scorecard.show(); simulate(0)` (so the HUD clears); `#onboard` dismissed for steady-state frames. Kit front found by template-matching the live WebGL canvas against a known front turntable crop, then freezing with `simulate(0)`.
- **Desktop 1920×1080:** same flow, DSF 1. Extra captures: box-attack tag stress (teleport 8 players around the +X box, chase snap), sprint-puff FX (`setControls({sprint:true})` + 48 × 0.016), charged-shot trail (0.85 s charge, release, 0.10 s after contact).
- **Mobile 390×844@2x:** Android UA, `hasTouch`, `isMobile`, `body.classList.add('touch')`, `pointer:coarse` confirmed; home/kit/stats/settings, chase, goal, late goal, scorecard, kickoff swoop, broadcast, and the first-run onboarding pill. The onboarding pill was re-shown after the timer for measurement (it auto-hides after 7 s/tap); measured via `getBoundingClientRect` and HUD geometry constants; touch controls measured from live DOM. `r2-m12` is the post-21:13:28 tweak; the 21:07 pre-tweak measurement is cited in the text as history only.
- **Verification:** live DOM metrics for 390×844 (all pads, HUD rects, overlaps, overflow); hero luminance means from the 2D crops (`crop-home-vs-kit-hero-1280.png`); all final batches logged `errors: []`.

### Authoritative screenshots

1280×720@2x (`r2-*@2x.png`): `01-home`, `02-kit-showcase`, `03-stats`, `04-settings`, `05-chase-settled`, `06-chase-box-tags`, `07-broadcast-settled`, `08-kickoff-swoop`, `09-goal-moment`, `10-goal-late`, `11-scorecard`.
1920×1080: same `01`–`11`, plus `12-sprint-puffs`, `13-charged-trail`.
390×844@2x touch: `r2-m01-home-touch`, `m02-kit-touch`, `m03-stats-touch`, `m04-settings-touch`, `m05-touch-chase`, `m07-broadcast-touch`, `m08-kickoff-swoop-touch`, `m09-goal-moment-touch`, `m10-goal-late-touch`, `m11-scorecard-touch`, `m12-onboarding-firstrun-touch`.
Crops: `crop-home-vs-kit-hero-1280.png` · `crop-broadcast-tag-speedplate-1280.png` · `crop-sprint-rings-clods-1920.png`.

**Short answer to the lead:** both P0s are fixed and verifiable; the visual identity is strong. Hold one brief polish pass for broadcast framing + broadcast tags, the green chip column, crowd/board calm-down, home exposure and ground rings; mobile onboarding is fixed by your 21:13 tweak, but goal/scorecard overlays and portrait broadcast still need a look. After that, ship.
