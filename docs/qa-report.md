# INK STRIKER — final QA verification report

**Verifier:** verifier-qa (read-only on `src/`; writes limited to `docs/qa-report.md` and `shots/qa/**`; no git commands run)
**Window:** 15 Dec 2026, 19:50–21:12 IST (UTC+5:30)
**Target:** dev server `http://127.0.0.1:5173` (already running; never restarted), page `/?seed=2247`
**Host:** Windows, Node v24.21.0, npm 11.19.0, Playwright 1.62.0, headless Chromium 159 (SwiftShader software GL)

## Verdict

**PASS on the final frozen tree (S5, see snapshots)** — `tsc` 0 errors, production build OK, `probe` 19/19, `keeper-check` 13/13, `keeper-pelvis-check` PASS, `hud-check` 21/21, kit checks pass, all five menu harnesses exit 0 with no overflows/errors, `cam-check` and `goal-gameplay` exit 0 with `page errors: none`, and a manual Playwright smoke at 1280×720 and 1920×1080 completes menu → PLAY → goal → scorecard → kickoff with **zero page errors, zero console errors and zero failed requests**.

**Caveats (read before shipping):**

1. **The tree moved a lot during QA and was only frozen at 20:52:56.** `hud.ts`/`index.html` changed at 20:16–20:17, `characterDetail.ts`/`ualRig.ts` at 20:30–20:44 (char-polish-2 declared frozen at 20:47), and an unidentified writer saved `main.ts` at 20:51:02 and 20:52:56. **The 20:51:02 save broke the build for ~2 minutes** (`hudS` undefined, TS2552 ×2 — F7), which was fixed at 20:52:56 (`const hudS` at `main.ts:927`). Everything in the S5 snapshot below was then re-run green: `tsc`, `build`, `probe` 19/19, `hud-check` 21/21, `keeper-check` 13/13, both-viewport smoke, clean stills, and `keeper-pelvis` at 20:49 on the final character files. **Any save after 20:52:56 invalidates S5** — re-run the quick gate (`tsc`, `build`, `hud-check`, smoke) if anything else changes. `cam-check`, the menu suite, kit checks and `goal-gameplay` were run on the S1 tree (before the HUD/character/name-tag edits described above); none of those edits touch the menu/kit/camera/goal code they exercise, but they were not repeated at S5.
2. **One real P1 visual defect is reproduced at 1920×1080:** the first-run `#onboard` strip (`index.html:20`, `top:106px`) overlaps the scaled score bug for the first 7 s of the first match on viewports taller than ~795 px. It is already tracked as **P1-1** in `docs/code-review.md:72–102`; evidence still: `shots/qa/smoke-1920x1080-06-chase.png` and `-07-broadcast.png` (re-captured 20:55, still overlapping). It does **not** overlap at 1280×720 and auto-hides after 7 s (verified: `onboardAutoHid:true` at both sizes).

### Verification snapshots (what was run against what)

| Snapshot | Time (IST) | `src/` state | Checks run |
|---|---|---|---|
| **S1** | 19:50–20:14 | initial tree: `cameraRig.ts` 19:46, `main.ts` 19:41; `hud.ts` pre-20:16; `characterDetail.ts` pre-20:30 | `tsc`, `build` (19:52), `probe`, `keeper-check`, `keeper-pelvis-check`, `hud-check` 21/21, `kit-check`/`kit-apply`, 5× menu suite (19:58–20:01), `cam-check` (20:04–20:11), `goal-gameplay` (20:12–20:14) |
| **S2** | 20:21–20:24 | + `src/ui/hud.ts` 20:16:20, `index.html` 20:17:16 (compact-touch HUD) | manual Playwright smoke, 1280×720 + 1920×1080 (21 stills; 4 clean stills added at S4) |
| **S3** | 20:31–20:33 | + `characterDetail.ts` 20:30:06, `ualRig.ts` 20:30:14 (char polish) | `tsc` 0 errors (17.5 s), `build` (20:32:32, 19.5 s), `probe` 19/19 (30.5 s), `hud-check` 21/21 (23.0 s) |
| **S4** | 20:35–20:45 | `characterDetail.ts` saved at 20:34:48, 20:35:32, 20:41:21, 20:43:27; `ualRig.ts` 20:44:50 — `char-polish-2` still editing, `mobile-hud` still validating | clean chase/broadcast stills at both sizes (20:39, 37 s, errors `[]`); `tsc` PASS at 20:44 (7.5 s); `build` at 20:44:04 hit a transient EPERM, **retry at 20:44:44 PASS** (`index-0Mo0aHT4.js` 351.09 kB, dist 8,780,567 B). **`ualRig.ts` 20:44:50 landed after that build and was not re-checked.** |
| **S4b** | 20:47–20:50 | + `characterDetail.ts` 20:43:27, `ualRig.ts` 20:44:50; `char-polish-2` reports edits done 20:47; `mobile-hud` frozen (edits 20:16/20:17) | `tsc` PASS, `build` PASS 20:48:28 (`index-yi-5q_-4.js` 351.13 kB); `keeper-pelvis-check` **PASS** 20:49 (57.2 s, identical 0.768–0.785 series) |
| **S5 (final)** | 20:51–20:57 | `main.ts` 20:51:02 (broken `hudS`, TS2552 ×2) → **20:52:56 fixed** (`const hudS` at `main.ts:927`); `hud.ts` 20:16:20, `index.html` 20:17:16, `characterDetail.ts` 20:43:27, `ualRig.ts` 20:44:50. Frozen from 20:52:56. | `tsc` PASS 20:53:04; `build` PASS 20:53:21 (`index-BO39tROL.js` 351.18 kB; rebuilt 20:56:56 to same files by another worker); `probe` **19/19** (50.7 s); `hud-check` **21/21** (44.0 s); full manual smoke **PASS** both viewports 20:53:47–20:56:11 (0 errors); clean stills refreshed 20:56–20:57 (70.4 s, errors `[]`); `keeper-check` **13/13** re-run on S5 (see §4) |

`tsc` history: PASS 19:50 (12.4 s), PASS 20:31 (17.5 s), PASS 20:47 (7.5 s), **FAIL 20:51:56 (TS2552 ×2, F7)**, PASS 20:53:04 and 20:53:21. `dist/` current for S5 (rebuilt 20:53:21, same files at 20:56:56).

**Peer corroboration on the frozen tree (post-20:52:56 fix; reported by the other agents, not independently repeated by me):** char-polish-2 reports `tsc` 0, `probe` 19/19, `keeper-check` 13/13 (20:56), `keeper-pelvis-check` PASS, `kit-check` cycle OK and a verified live kit recolour (swatch 22 → `customKit` + jersey recolour; `shots/game/char2-kit-recolour-check.png`, viewed: hero jersey turns green while shorts/socks stay ink blue; other stills `shots/game/char2-*.png`). mobile-hud reports `hud-check` 21/21, `probe` 19/19 and six-viewport touch-layout checks with zero overlaps / `debugAbilityRects()=[]` (`shots/game/mob-*.png`). These agree with my S5 numbers where they overlap.

---

## 1. Command → result table

| # | Check | Command (cwd = repo root unless noted) | Result | Time | Evidence |
|---|---|---|---|---|---|
| 1 | Typecheck | `npx tsc --noEmit` | **PASS (final tree)** — exit 0, 0 errors, no output. (Tree failed 20:51:56–20:52:56, F7; fixed.) | 12.4 s / 17.5 s / 7.5 s / 20:53 pass | S1, S3, S4b, S5 |
| 2 | Production build | `npm run build` | **PASS (final tree)** — exit 0; 64 modules; 15 dist files; **8,780,656 B** (8.37 MB); 1 chunk-size warning. History: 20:44 EPERM retry, 20:48 pass, 20:53 pass | 8.5 s / 19.5 s / 7.3 s | §2, F6, F7 |
| 3 | Physics / gameplay probe | `node harness/probe.mjs --url=http://127.0.0.1:5173` | **PASS** — `PROBE 19/19 passed` on S1, S3 and **S5** | 20.8 s / 30.5 s / 50.7 s | §3 |
| 4 | Keeper mechanics | `node harness/keeper-check.mjs --url=http://127.0.0.1:5173` | **PASS** — `KEEPER-CHECK 13/13 passed` on S1 and again on **S5** | 122.1 s / 165.1 s (re-run) | §4 |
| 5 | Keeper rig regression | `node harness/keeper-pelvis-check.mjs` | **PASS** — `PASS keeper-pelvis-stable`, pelvis 0.768–0.785 m (S1 and S4b final character files) | 23.3 s / 57.2 s | §5 |
| 6 | HUD layout / hit-test | `node harness/hud-check.mjs` | **PASS** — `HUD-CHECK 21/21 passed` on S1, S3 and **S5** | 23.9 s / 23.0 s / 44.0 s | §6 |
| 7a | Kit cycle (seeded 4-win save, `K`×4) | `node harness/kit-check.mjs` | **PASS** — exit 0, `{"kitCycle":["frost","gold","obsidian","ink"]}` | ~20 s | §7 |
| 7b | Kit swatch apply + reset | `node harness/kit-apply.mjs` | **PASS** — exit 0, custom tint set then cleared (no assertions; see §7) | ~20 s | §7 |
| 8a | Menu QA / tabs / scorecard / overflow | `node harness/menu-qa.mjs` | **PASS** — exit 0; all 4 cards `over:0`; `errs:[]` | 26.4 s | §8 |
| 8b | Menu journey (PLAY → finish → next → menu) | `node harness/menu-journey.mjs` | **PASS** — exit 0; all 5 state transitions correct; `errs:[]` | 46.5 s | §8 |
| 8c | Corrupt save / blocker guard | `node harness/menu-blockers.mjs` | **PASS** — exit 0; corrupt save recovers; tile/band clicks don't start; PLAY works; `errs:[]` | 18.5 s | §8 |
| 8d | Legacy save migration / role / settings | `node harness/menu-edge.mjs` | **PASS** — exit 0; migration, keeper role, persisted broadcast + hard; `errs:[]` | 21.3 s | §8 |
| 8e | Mobile-width menu fit (390×844) | `node harness/menu-mobile.mjs` | **PASS with caveat** — exit 0; all cards `over:0`, `errs:[]`; but harness reported `touch:false` (see §8 / F3) | 22.5 s | §8 |
| 9a | Camera review harness | `node harness/cam-check.mjs --url=http://127.0.0.1:5173` | **PASS** — exit 0; 22 stills; `page errors: none`; `GROUNDCLAMP ... okY=true`; no assertion failures | 418.1 s | §9 |
| 9b | Goal dressing through real cameras | `node harness/goal-gameplay.mjs --url=http://127.0.0.1:5173 --prefix=qa` | **PASS** — exit 0; `goal-gameplay done`; 4 stills (2560×1440); no page errors | ~2 min | §9 |
| 10 | Manual Playwright smoke, 1280×720 + 1920×1080 | custom script, `/?seed=2247` (see §10) | **PASS** on S2 and **S5 (final)** — full flow at both sizes; 0 page errors / 0 console errors / 0 failed requests | ~2.4 min | §10 |
| 11 | README / docs claims audit | manual read + `inspect-glb.mjs` + dist / zip listing | **Notes** — mostly current; 6 stale/inaccurate items listed | — | §11 |

Menu/cam/goal harnesses have **no `--url` flag** (they hardcode `http://127.0.0.1:5173`), so they were run from a QA working directory (`shots/qa/menu-suite`, `shots/qa/cam-suite`) so their `shots/...` stills landed inside `shots/qa/` rather than overwriting the main `shots/menu` / `shots/game` references. `goal-gameplay` stills were produced in `shots/game/qa-*.png` and moved to `shots/qa/goal-gameplay/`.

---

## 2. Build details

```
> ink-striker@1.0.0 build
> tsc --noEmit && vite build

vite v8.4.2 building client environment for production...
✓ 64 modules transformed.
dist/index.html                              9.93 kB │ gzip:   2.79 kB
dist/assets/pixelify-Cbhn5ptY.woff2         12.01 kB
dist/assets/bounce-CFvHAvun.mp3             18.21 kB
dist/assets/whistle-short-DkBpaTsr.mp3      23.22 kB
dist/assets/whistle-long-CgJ6TWqO.mp3       32.97 kB
dist/assets/archivo-var-E0tuGl4L.woff2      34.92 kB
dist/assets/tackle-C-qGnABi.mp3             43.53 kB
dist/assets/kick-DYpGBUKX.mp3               45.61 kB
dist/assets/crowd-ambience-CU4SjAes.m4a     87.44 kB
dist/assets/crowd-goal-D4tEVnmH.mp3         99.48 kB
dist/assets/ual-locomotion-B2MyCpv6.glb    217.70 kB
dist/assets/ual-mannequin-vRGtOOSd.glb   7,131.96 kB
dist/assets/index-t7-OBgKp.css              26.04 kB │ gzip:   6.18 kB
dist/assets/index-BO39tROL.js              351.18 kB │ gzip: 123.16 kB
dist/assets/three-DLhQmREZ.js              646.38 kB │ gzip: 164.30 kB
✓ built in 564ms

(!) Some chunks are larger than 500 kB after minification. Consider:
- Using dynamic import() to code-split the application
- Use build.rolldownOptions.output.codeSplitting to improve chunking
- Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
```

- Exit 0; `tsc` runs first as part of the script. **The only warning is the >500 kB chunk notice** (the `three` bundle, 646.38 kB / 164.30 kB gzip). No missing-asset, font, or dynamic-import warnings.
- `dist/`: 15 files, **8,780,656 bytes = 8.37 MB** (uncompressed). The 7.13 MB mannequin GLB dominates; without it the rest is ~1.6 MB.
- Build history: 19:52 (S1) 8,772,645 B, `index-DwZdrdXB.js` 346.36 kB, `index.html` 6.74 kB → 20:32 (S3) 8,780,843 B, `index-CqbrAuBS.js` 351.36 kB, `index.html` 9.93 kB → **20:44:04 FAIL EPERM** (F6) → 20:44:44 PASS `index-0Mo0aHT4.js` 351.09 kB, dist 8,780,567 B → 20:48:28 PASS `index-yi-5q_-4.js` 351.13 kB → **20:53:21 PASS `index-BO39tROL.js` 351.18 kB (quoted above; final S5 build)**. Another worker rebuilt the same S5 source at 20:56:56 to identical filenames/sizes. Current `dist/` is the S5 build (verified 8,780,656 B at 20:58).
- `npm run build` does not start a server; dev server on :5173 was untouched (still HTTP 200 afterwards).
- **Stale artifact:** `ink-striker-dist.zip` (repo root, 3,388,924 B, 14 Dec 07:49) is **not** the current build — it carries old JS hashes (`assets/index-jyZ05xst.js`, `assets/three-B0u48Cvp.js`) and no `.woff2` font assets. If that zip is the portal upload artifact it is two days and one visual overhaul stale.

---

## 3. `probe.mjs` — 19/19 PASS

`PROBE 19/19 passed` (exit 0). Both the S1 run (20.8 s) and the S3 re-run (30.5 s) passed every check with identical values:

| Check | Detail |
|---|---|
| sprint-top-speed | 11.59 m/s |
| charged-shot-velocity | 28.6 m/s, vy 12.52 |
| goal-detection | phase `goal`, score `[1,0]` |
| gk-jump-catch | owner 4, inHands true, gkJumpT 0.68 |
| camera-relative-run | run 11.58, turn 11.60, dz 5.4 |
| camera-stability | straightMaxJump 0.007, turnSettle 0.078 |
| kick-follows-camera | vx -24.81, vy 11.43 |
| tackle-wins-possession | shield 1.16 / afterFreeze owner 0, stun 0.56 |
| gk-dive-save | owner 4, gkDiveT 0.38, ballVx 0 |
| gk-chip-central-save | phase play, score [0,0] |
| gk-chip-dive-save | phase play, score [0,0] |
| stamina-drain-refill | 7 → 35 → 100 |
| dribble-shield-boost | shieldT 0.81, boostT 0.72, speedBoost 11.6 |
| gk-hands-immune-throw | catchOwner 4 → afterDeadline -1 |
| human-pass-to-aim | dot 1, vx -18.96, vz 2.14 |
| human-pass-nearest-fallback | dot -0.99, vx 15.55, vz -4.59 |
| bot-pass-under-pressure | owner -1, vx -13.6 |
| ball-bounce | y 1.37, vy 4.8 |
| full-match-clock | time 297, clock `4:58` |

---

## 4. `keeper-check.mjs` — 13/13 PASS

`KEEPER-CHECK 13/13 passed`, exit 0. Run at S1 (122.1 s) and **re-run on the final S5 tree at 20:58–21:01 (165.1 s) — 13/13 again, same values**. All 13: `human-drives-keeper`, `box-x-clamp`, `box-z-clamp`, `keeper-catches`, `box-holds-while-holding-ball`, `throw-on-rmb`, `box-return-after-release`, `punch-armed`, `punch-stuns-and-reverses`, `punch-blocked-while-holding`, `dive-left-from-jump`, `dive-right-from-jump`, `catch-during-dive`. Notable values: box clamp x −61, z ±11; throw speed 14.77 (S1) / 15.1 (S5); punch stun 0.73, dot 1; dives ±6.25 m; catch-during-dive at (−66.65, 1.83, −6.24), inHands true. No failures, no `[pageerror]` lines.

> Duration is dominated by SwiftShader (13 scenarios, each a fresh page). Not a timeout/flake risk on this host; just slow.

---

## 5. `keeper-pelvis-check.mjs` — PASS

```
{"check":"keeper-pelvis-stable","ok":true,"keeperPelvisSeries":[0.785,0.782,0.78,0.778,0.777,0.775,0.774,0.773,0.772,0.771,0.77,0.77,0.769,0.769,0.768],"tail":0.768,"min":0.768,"max":0.785,"lowestAnyPlayer":0.768,"idleOnly":true,"rigXform":{"gy":0,"s":1},"pageErrors":[]}
PASS keeper-pelvis-stable (3 s keeper mode, pelvis must stay > 0.5 m)
```

Matches the 0.768–0.785 m range quoted in `docs/VISUAL-OVERHAUL.md:195`. Re-run on the S4b final-character tree (20:49, 57.2 s, `ualRig.ts` 20:44:50 / `characterDetail.ts` 20:43:27) → identical series, `idleOnly:true`, `pageErrors:[]`. Not re-run after the 20:52:56 `main.ts` name-tag edit (it only changes the name-tag accept/half-width lines 927/1007/1010, not the rigs).

---

## 6. `hud-check.mjs` — 21/21 PASS

`HUD-CHECK 21/21 passed`. Run at S1 (23.9 s), re-run at S3 after the mobile-HUD edits (23.0 s) and **again at S5 on the final tree (20:54, 44.0 s)** — identical results all three times:

- `striker-chips-geometry` actions `shoot,pass,lob,flick,jump,tackle,dodge,sprint`, 8 chips, in viewport; `keeper-chips-geometry` 5 chips `punch,throw,jump,diveL,diveR`.
- Painted-inside / empty-outside / hit-test agreement all `bad: []` for both sets; ready fill RGB `[20,147,74,255]`.
- `ability-column-fits-all-sizes`: 1280×720, 1920×1080, 907×510, 800×450, 640×360 all 8 chips in viewport with correct right/bottom/centre-hit; 412×915 reported `compact:true, n:0, hiddenOk:true`.
- Ribbon: countdown 5120, early play 5120, afterMove 0, hintsOff 0, whileOnboarding 0, afterOnboarding 5120 (all five ribbon checks pass).
- Name-tag backing `[26,30,35,243]`; YOU tag gold `[255,212,97,255]`; menu-fallback hit regions `striker/keeper/outside:null/play:true/playOff:false`.
- Live chips: jump jumpT 0.09; flick releases ball; dodge → shieldT 1.11, stamina 75.
- `no-page-errors []`.

---

## 7. Kit checks

**`kit-check.mjs`** — exit 0, wrote `shots/qa/menu-season.png` + `shots/qa/menu-kit-frost.png`:

```
{"kitCycle":["frost","gold","obsidian","ink"]}
```

Seeds a 4-win save, reloads, then `K` cycles frost → gold → obsidian → ink. No assertions in the script; output is consistent with 4 unlocked kits.

**`kit-apply.mjs`** — exit 0 (approx.):

```
k0: { "id":"ink", "jersey":3104720, "shorts":1781611, "socks":3104720, "custom":null }
k1: { "id":"ink", "jersey":3104720, "shorts":1781611, "socks":3104720, "custom":{"j":9399295,"s":1781611,"k":3104720} }
k2: { "id":"ink", "jersey":3104720, "shorts":1781611, "socks":3104720, "custom":null }
```

Opens KIT, clicks the 9th COLOUR swatch (dark red) → `custom` changes from `null` to `{j:9399295,s:1781611,k:3104720}`; RESET clears it. **Observation (not a failure):** this script has no assertions, and `stats().kit.id/jersey/shorts/socks` stay at INK BLUE in `k1`; it proves the custom tint is saved/cleared but does **not** prove the 3D rig material changed. `src/main.ts:516-525` applies custom tints via `rigs[id].setKitColor(...)`, and `stats().kit` only reports the base `blueKit` + `customKit` (`src/main.ts:1232-1235`), so the "applied to rigs" claim rests on code reading, not on this harness. Worth adding an explicit `rigWeights`/material probe if this is meant as a regression gate.

---

## 8. Menu suite (5 scripts, all exit 0, no page errors)

All scripts hardcode :5173, write `shots/menu/...` relative to cwd (`shots/qa/menu-suite/shots/menu/*.png` here).

| Script | Exit | Key output | Errors |
|---|---|---|---|
| `menu-qa.mjs` | 0 | After `setPhase('finished')`: scorecard open `true`, menu `false`. Card fit: home 470/470, kit 495/495, stats 388/388, settings 475/475 → **over 0** on all 4. | `errs:[]` |
| `menu-journey.mjs` | 0 | menu→(PLAY click)→countdown→(finished)→finished/sc`true`→(scorecard primary)→countdown, sc closed→(finished→MENU)→menu true. Screenshots 06-scorecard-real / 07-next-match. | `errs:[]` |
| `menu-blockers.mjs` | 0 | Corrupt save → menu opens with clean defaults (master 0, camera chase, difficulty 1, hints true, equipped ink, customKit null, history []); `frameErrors:0`. Kit-tile click: phase `menu`, menu `true` (does not start). Old canvas band click: phase `menu`. PLAY: phase `countdown`, menu `false`. | `errs:[]` |
| `menu-edge.mjs` | 0 | Legacy save migrated: equipped frost, seasonMatch 2, history 0, default settings, dailyReady true. Role slot toggle: striker → keeper. Settings persist after reload: camera `broadcast`, difficulty **1.15**, `camMode:"broadcast"`. | `errs:[]` |
| `menu-mobile.mjs` | 0 | 390×844, DPR 2: home `over:0` w372 bottom628; kit `over:0` w348 bottom769; stats w346 bottom615; settings w346 bottom651 (vh 844). | `errs:[]` — **but `touch:false`**, see F3 |

**Menu layout tests are green** at 1280×720, 1920×1080 and 390×844 (no overflow; cards fully inside viewport). The 1920×1080 checks were added by the manual smoke (§10) because `menu-qa` only tests 1280: every card had `over:0`, `inViewport:true`.

**Caveat for `menu-mobile`:** `fit.touch` is `false`. Diagnostic on the same Playwright context (`isMobile:true, hasTouch:true, 390×844`):

```
bodyClassTouch:false, maxTouchPoints:1, ontouchstart:true, coarse:true, anyCoarse:true,
ua:"Mozilla/5.0 (Windows NT 10.0; Win64; x64) ... HeadlessChrome/159...",
CrazyGames SDK: { env:"local", hasUser:true, device:"desktop" }
```

`applyTouchClass()` (`src/ui/touch.ts:21-32`) lets the portal's `deviceType()` win; the CrazyGames SDK is loaded in this environment and classifies the desktop-UA Playwright window as `desktop`, so `.touch` is never set. **Therefore `menu-mobile.mjs` exercised a 390-px-wide desktop layout, not the touch layout** (the `.touch` cluster CSS / compact HUD path is not exercised). The menu cards still fit at that width; the mobile HUD/touch claims from `mobile-hud` need a real touch context or a mobile UA to be verified (see F3 / risks).

**Follow-up from mobile-hud (received 21:08, after the S5 runs):** mobile-hud reports it independently verified the mobile layout on the frozen tree — `tsc` exit 0, `hud-check` 21/21, `probe` 19/19, and at 390×844, 412×915, 800×450, 360×800, 844×390, 640×360: zero DOM-pad overlaps, zero pad↔HUD-rect overlaps, zero offscreen, and `debugAbilityRects()` = `[]` in compact touch. Its before/after and state stills remain in `shots/game/mob-*.png` (final files 20:59–21:07: `mob-final-p390.png`, `mob-final-d1280.png`, `mob-after-l800/l640/l844.png`). Its own temp scripts were removed. **I did not independently re-run those specific touch checks**; this mitigates the F3 coverage gap but the main-suite numbers above still come from the `touch:false` context.

---

## 9. `cam-check.mjs` and `goal-gameplay.mjs`

### `cam-check.mjs` — exit 0, 418.1 s, 22 stills, `page errors: none`

No pass/fail assertions in this script; exit 0, no page errors, plus these observed invariants held:

- Kickoff chase swoop settled: `mode:"chase"`, cam `[-17.7, 3.49, 0.35]`, camDist 6.69, fov 58, `swoopT:-1`; intermediate swoop frames 6.97 → 4.97 → 3.69 → 3.49 y.
- Chase sprint: `speedBlend:0.98`, camDist 7.32, fov 62.2; turn frames roll −0.017 → −0.032; zoom-in dist 3.3 / zoom 0.55 / camDist 4.11.
- **Ground clamp:** pitch −0.611, camera y **0.50** → `GROUNDCLAMP ... okY=true`.
- Goal-line orbit: cam lifts to y 10.99, camDist 12.38 (looks over the net); no page errors.
- Broadcast: midfield cam `[-1.12, 12, 23.96]` fov 37; box cam `[53.55, 9.65, 20.27]` fov **34.5** → late 34.2; kickoff settled `[0, 12.01, 23.02]` fov 37.1; mode `broadcast`.
- Keeper stance: `mode:"chase" keeper:true`, settled cam `[-71.7, 2.8, 0.35]` fov 62, camDist 4.34, dist 7.5; approach/move frames ran.

Stills: `shots/qa/cam-suite/shots/game/cam-*.png` (22; kickoff ×5, chase ×7, broadcast ×6, keeper ×4). Spot-checked `cam-kickoff-settled.png`, `cam-chase-sprint.png`, `cam-broadcast-midfield.png`, `cam-broadcast-box.png` — no blank/black frames, HUD + stadium + snow + shadows render.

### `goal-gameplay.mjs` — exit 0, `goal-gameplay done`

4 stills at 2560×1440: `qa-broadcast.png`, `qa-chase.png`, `qa-behindgoal.png`, `qa-broadcast-blue.png` → moved to `shots/qa/goal-gameplay/`. Logged camera states: broadcast (63.6, 9.5, 17.9) fov 34 / draws 246 / tris 394,651; chase (56.9, 3.49, 1.45) fov 58 / draws 237; behindgoal (78, 4.6, 0.36) fov 55 / draws 293; broadcast-blue (−63.6, 9.5, 17.9) fov 34 / draws 206. No `[pageerror]` lines. Spot-checked broadcast + chase: goal frame, net, snow-loaded goal, ad boards, crowd and HUD all render; name tags read `YOU`, `RAZ`, `ORIN`, `ronny`, `lakshayghai`, `notAdarsh`, `VEX` (matches `src/soccer/match.ts:22-35`).

---

## 10. Manual Playwright smoke (1280×720 and 1920×1080)

Script: fresh browser context per size (clean localStorage), `goto ?seed=2247`, wait `__STRIKER__.ready`, real DOM click on `.im-screen.active .im-cta` (PLAY SEASON), debug stepping via `window.__STRIKER__` as needed. No source edits.

| Step | 1280×720 | 1920×1080 |
|---|---|---|
| Load | ready true, phase `menu`, menuOpen true, home screen, draws 165 / tris 357,711 / dpr 1 / fps est 54 | ready true, phase `menu`, draws 166 / tris 357,712 / dpr 1 / fps est 52 |
| Tabs (kit, stats, settings, home) | each `activeScreens:1`; card fit **over 0**, `inViewport:true` at all four (home 470, kit 495, stats 388, settings 475) | each `activeScreens:1`; **over 0**, `inViewport:true` (home 470, kit 495, stats 388, settings 475; top 320–370, bottom 740–789) |
| Click PLAY | phase `countdown`, menu closed, scorecard closed, score [0,0], time 300 | same |
| Countdown → play | phase `play`, clock `4:45` (time 284.3) | same |
| Chase staging (sprint 1.5 s) | cameraMode `chase`, speed **11.6 m/s**, hasBall true, ball owner 0, draws 163 | same |
| Broadcast switch (2 s) | cameraMode `broadcast`, cam (−16.42, 12, 20.44) fov 37, draws 196 | same |
| Goal (`reset`; red GK moved off line; ball 64,0.6,2.8 → v 22,3,0; simulate 0.5 s) | phase **`goal`**, score **[1,0]**, clock 4:40; screenshot shows `GOAL!` banner + scorer `parvvvv` | same |
| After goal (simulate 7.6 s) | phase `play`, score [1,0], clock 4:39 (celebration → kickoff → play) | same |
| Finish | `setPhase('finished')` + `release()` → scorecard open true, menu false, phase finished; text `MATCH 1 OF 4  WIN  INK BLUE 1 – 0 RED  KIT UNLOCKED: FROST  SHOTS 0  PASSES 0  TACKLES 0  SAVES 0  NEXT MATCH  MENU` | same |
| Scorecard primary (`NEXT MATCH`) | phase `countdown`, scorecard closed, score reset [0,0], time 300, clock 5:00 | same |
| Kickoff → play (simulate 3.6 s) | phase `play`, clock 4:59 (time 298.3), scorecard closed | phase `play`, clock 4:59 (298.7) |
| Extra | — | broadcast after kickoff: cameraMode broadcast, cam (−6.36, 12, 27.26) fov 37, draws 233 |
| **page errors** | **[]** | **[]** |
| **console errors** | **[]** (only 4 WebGL driver *warnings*: “GPU stall due to ReadPixels”) | **[]** (no warnings) |
| **failed requests** | **[]** | **[]** |

Notes:
- `goal.scoreboard:false` in my JSON was a DOM-`innerText` probe; the HUD is canvas-drawn so that field is expected false. The goal is confirmed by `phase:"goal"`, `score:[1,0]` and the `GOAL!` banner in `smoke-1280x720-08-goal.png` / `smoke-1920x1080-08-goal.png`.
- The 0-0-0-0 scorecard stats are expected: the goal was staged by teleporting the ball, not by a counted shot; it still unlocked FROST (1 win) and the card correctly shows MATCH 1 OF 4 / WIN.
- **S5 re-run (final tree, 20:53:47–20:56:11):** both viewports completed the same flow with the same phases/scores/scorecard text/actions and **0 pageErrors / 0 consoleErrors / 0 failedRequests**. Differences vs the table (S2): afterCountdown time 284.2 (1280) / 284.3 (1920), kickoff 298.2 / 298.4, ready fps 52/52, draws 163/163 at chase; at 1280 the four ReadPixels warnings were the only console output, 1920 had none. An intermediate run at 20:51 was HMR-reloaded by the broken `main.ts` save (F7) and discarded.
- A repeat run from a clean context, run for clean stills after the first-run onboarding auto-hid, confirmed `onboardAutoHid:true` at both sizes, `phase:"play"` afterwards, chase speed 11.6 m/s, and `errors:[]`. Re-captured on the final tree 20:56–20:57 (70.4 s) → `smoke-1280x720-06b-chase-clean.png`, `-07b-broadcast-clean.png`, `smoke-1920x1080-06b-chase-clean.png`, `-07b-broadcast-clean.png`, same values, `errors:[]`.
- Note **first-run onboarding** appears for the first 7 s of the first match in a fresh profile (once per profile, `localStorage ink.onboarded`); it is the DOM `#onboard` strip, not the in-canvas CONTROLS ribbon. On 1280×720 it sits cleanly below the score bug; on 1920×1080 it overlaps the score bug (P1-1, see F4). After it hides, the in-canvas CONTROLS ribbon is visible (fading in the simulated frames — it fades fully after ~1 s of real movement).

### Smoke stills (both viewports)

`shots/qa/smoke-1280x720-01-home.png`, `-02-kit.png`, `-03-stats.png`, `-04-settings.png`, `-05-home-return.png`, `-06-chase.png` (onboarding visible), `-06b-chase-clean.png` (post-onboarding, in-canvas ribbon), `-07-broadcast.png` (onboarding visible), `-07b-broadcast-clean.png`, `-08-goal.png`, `-09-scorecard.png`, `-10-kickoff.png`; same set at 1920×1080 plus `-11-broadcast.png`. Spot-checked home, kit, stats, settings, chase (both sizes), broadcast, goal, scorecard, kickoff — all render correctly.

---

## 11. README / docs accuracy audit (not edited)

Re-read after the docs-writer update: `README.md` (14,660 B, 20:15), `docs/VISUAL-OVERHAUL.md` (new, 20:20), `docs/code-review.md` (new, 20:33). `docs/visual-review.md` and `docs/perf-audit.md` are explicitly historical snapshots (README:95–96, VISUAL-OVERHAUL known limitations) — not treated as current claims.

**Still accurate (spot-checked):**
- 4v4 roster (README:46) matches `src/soccer/match.ts:22–35` (striker + 2 wingers + GK per side, ids 0–7).
- `docs/VISUAL-OVERHAUL.md` re-run numbers match mine: keeper pelvis 0.768–0.785 m, `hud-check` 21/21. `harness/inspect-glb.mjs` confirms **43 animations, 65 nodes per clip** (README:100–101), and dist has 7 audio samples (README:77–79).
- README:84 link to `docs/VISUAL-OVERHAUL.md` now resolves (the file was created at 20:20; README edited 20:15 — both exist now).
- "stills go to `shots/game/`" is accurate for the listed visual harnesses (cwd = repo root).

**Stale / inaccurate:**
1. **`README.md:25–38` Controls table omits JUMP and DODGE and still says `Dribble (tight touch) | Space (hold)`.** Current code/HUD: SPACE = dodge (and hold for dribble), **V** = jump (`src/core/input.ts:121–134`; HUD chip list in `hud-check`: `shoot,pass,lob,flick,jump,tackle,dodge,sprint`; README itself says so at :42, :163, :170). Keep the table in sync — it is the first place a player looks.
2. **`package.json:6` description says “Zero external assets, everything generated in code.”** No longer true and contradicts README:3–9: the game bundles a 7.13 MB GLB, two woff2 fonts and 7 audio files (dist list above).
3. **`docs/VISUAL-OVERHAUL.md:117` says the `#onboard` strip is “tucked under the scoreboard (top 106 px, not over the play area)”.** At >~795 px viewport height the scaled score bug is taller than 106 px and the strip overlaps it — reproduced at 1920×1080 and already documented as **P1-1** in `docs/code-review.md:72–102`.
4. **`docs/VISUAL-OVERHAUL.md:3` snapshot caveat is now incomplete:** it says only the HUD working-tree edits are uncommitted; by the end of QA `characterDetail.ts` (20:30–20:35), `ualRig.ts` (20:30) and `README.md`/new docs had also changed after the commit. `docs/code-review.md:12–16` itself notes “working tree moved during this review”.
5. **`README.md:83` “commit `2464a40`”** is unverified here (no git commands allowed); fine as a label, but don't rely on it as a reproducibility hash while the working tree keeps moving.
6. **`ink-striker-dist.zip`** (root) is the 14 Dec build, missing the woff2 fonts and pre-dating this overhaul (see §2). Stale if it is the upload artifact.
7. Minor: README:42 mentions “DODGE fires the same dodge as tapping Space” but the table above has no DODGE row (same as #1). `README.md:188` “SPACE (or V) | jump” is keeper-only and correct for the keeper (`input.ts:131–134`), but reads as a contradiction next to the striker `V = jump / Space = dodge` rules.

`docs/code-review.md` was not independently re-verified except P1-1 (confirmed visually) and its P0-1 note (hidden desktop chips on touch; see risks).

---

## 12. Failures, flakes & non-command findings

### F1 — my first manual-smoke run timed out waiting for the scorecard (script bug, not product)

Exact output:

```
"errors": [
 "1280x720: TimeoutError: page.waitForFunction: Timeout 30000ms exceeded.",
 "1920x1080: TimeoutError: page.waitForFunction: Timeout 30000ms exceeded."
]
```

After `__STRIKER__.simulate(...)` the harness flag `scripted` stays `true`; the rAF `frame()` returns immediately (`src/main.ts:1182 if(scripted) return;` on the final tree — was 1176 at S1) so the **finished** phase transition handler (`src/main.ts:1213–1217`, `resolveRunEnd()`) never runs and the card never opens. `menu-qa`/`menu-journey` succeed because they never call `simulate()` before `setPhase('finished')`. **Fix in my script:** call `__STRIKER__.release()` before `setPhase('finished')` (it clears `scripted`, `main.ts:1307`; was 1301 at S1). Re-run: **PASS** at both viewports. No product bug; but any harness combining `simulate()` with the ended-match path must call `release()` first.

### F2 — clean-still run interrupted by an HMR reload (concurrent edit, not product)

While the clean-still script was running, `char-polish-2` saved `src/players/characterDetail.ts` at 20:34:48; Vite reloaded the page mid-scenario and the script died at:

```
page.evaluate: TypeError: Cannot read properties of undefined (reading 'clearControls')
    at .../Temp/ink-qa-clean.mjs:38
```

A 5,083-byte blank screenshot (`smoke-1280x720-06b-chase-clean.png`) was produced and **deleted**. Retried at 20:39 after the edit: **PASS**, exit 0, `errors: []`, 37 s. This is the same class of transient the lead warned about; an HMR reload resets `window.__STRIKER__` and any staged state.

### F3 — `menu-mobile.mjs` reports `touch:false` (environment quirk with coverage consequence)

Diagnostic output quoted in §8: the CrazyGames SDK is present with `{env:"local", hasUser:true, device:"desktop"}` because the Playwright UA is a desktop Windows UA even with `isMobile/hasTouch`; `applyTouchClass()` (`src/ui/touch.ts:21-32`) prefers the portal classification, so `.touch` stays off and the compact touch HUD is not exercised by this harness. Not a script crash and not a product failure on real mobile (the portal reports `mobile` there), but it means the "mobile menu" run above validates a narrow **non-touch** layout only. `hud-check`'s 412×915 `compact` case is synthetic (`makeState({touch: w < 500})`), not a device. **Mitigation:** mobile-hud separately reports six-viewport touch-layout verification on the frozen tree (zero pad/HUD overlaps, `debugAbilityRects()=[]`; stills `shots/game/mob-*.png`) — I did not independently reproduce those touch-context runs. A real-touch regression harness (mobile UA or forced touch classification) is still the durable fix.

### F4 — real P1 visual defect: `#onboard` overlaps the score bug at 1920×1080 (first 7 s of first match)

- `index.html:20`: `#onboard { position:absolute; left:50%; top:106px; ... z-index:25 }` (raw CSS px).
- HUD is scaled: `s = clamp(h/810, .62, 1.6)`; score bug = `12*s .. 108*s` → at 1080p: y 16–144 px. The strip occupies y 106–139.5 px and paints over the bottom of the score bug (covers the YOU/RED tags / lower plate).
- Evidence: `shots/qa/smoke-1920x1080-06-chase.png` and `-07-broadcast.png` (ribbon visible over the score bug at 4:44/4:48; **re-captured 20:55 on the final tree — still overlapping**); at 1280×720 the ribbon sits below the score bug (see `smoke-1280x720-06-chase.png`). After 7 s it auto-hides (verified `onboardAutoHid:true`; clean stills `06b`/`07b`).
- Tracked as **P1-1** in `docs/code-review.md:72–102` (with fix suggestions: set `top` from `Hud.resize()`/`108*s+8`, reuse the canvas ribbon, or CSS `calc(108px * clamp(100vh/810px, .62, 1.6) + 8px)`). Also affects `#t-cam`/`#t-pause` at `top:122px` on touch (radar bottom 148*s) per the same review.
- Impact: first match only (once per profile, 7 s), desktop tall viewports; not a blocker for logic, but it hides score/time during the opening countdown on 1080p.

### F5 — `kit-apply.mjs` has no assertion and does not prove the 3D apply (coverage gap)

Output in §7: `custom` toggles correctly, but `stats().kit` fields never change (`k1.id/jersey` still INK BLUE). The lightweight harness passes by convention (exit 0), not by a check. Fine as a smoke, but if it is meant as the "kit reaches the 3D scene" gate, add a probe on the rig material or make `stats().kit` include the applied tint.

**Mitigation (char-polish-2, 21:09):** it separately verified a live recolour — swatch 22 → `customKit` set, hero jersey recoloured (I viewed `shots/game/char2-kit-recolour-check.png`: jersey green, shorts/socks unchanged ink blue). So the tint does reach the 3D rig; the gap is only that `kit-apply.mjs` doesn't assert it.

### F6 — transient `npm run build` EPERM on `dist/assets` (concurrent writer; retry passed)

At 20:44:04 a rebuild failed during vite's `prepare-out-dir`:

```
✗ Build failed in 465ms
error during build:
  Build failed with 1 error:
  [plugin vite:prepare-out-dir]
  Error: EPERM, Permission denied: \\?\C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer\dist\assets
      at Object.rmSync (node:fs:1282:18)
      at emptyDir (.../vite/dist/node/chunks/node.js:3952:13)
```

`dist/` was left partially cleared (5 assets at 20:43:55), and a `node harness/keeper-check.mjs --url=...` process (PID 25348, not mine) plus fresh `dist/assets` files timestamped 20:43:55 showed another agent was building/running QA at the same time. **Retry at 20:44:44: exit 0**, 15 files, 8,780,567 B, same warning. Not a source regression — just avoid concurrent builds into `dist/` (the lead's other worker was rebuilding while I did).

### F7 — real (resolved) break: `main.ts` 20:51:02 save left `hudS` undefined; tsc/build/harnesses failed for ~2 min

An unidentified writer (not mobile-hud, not char-polish-2 — both explicitly denied editing `main.ts`; likely the lead's name-tag P1-3 fix) saved `src/main.ts` at 20:51:02 with a scaled name-tag layout that referenced `hudS` at lines 1003/1006 before defining it. `npx tsc --noEmit` at 20:51:56 exited **2**:

```
src/main.ts(1003,29): error TS2552: Cannot find name 'hudS'. Did you mean 'hud'?
src/main.ts(1006,65): error TS2552: Cannot find name 'hudS'. Did you mean 'hud'?
```

Effects: typecheck failed; the `main.ts` save HMR-reloaded the live page mid-run — my 1920 smoke died with `Execution context was destroyed, most likely because of a navigation` (and a `WebGL: CONTEXT_LOST_WEBGL` warning); char-polish-2 reported `keeper-check` crashing with `hudS is not defined`; mobile-hud's `hud-check` was killed at 8/8. The page was broken for ~2 min (any render of play state hits `ReferenceError: hudS is not defined` at main.ts:1003).

**Fixed at 20:52:56**: `const hudS = clamp(window.innerHeight / 810, 0.62, 1.6);` is now at `src/main.ts:927` (used at :1007 and :1010, matching `Hud`'s render scale). `npx tsc --noEmit` → 0; `npm run build` → 0; `hud-check` 21/21; `probe` 19/19; `keeper-check` 13/13; both-viewport smoke PASS (all S5). **No action left, but note for the lead:** the P1-3 name-tag fix landed in `main.ts`; re-verify that no third writer is still editing it. `docs/code-review.md:127–162` (P1-3) line numbers refer to the old file. Line numbers quoted elsewhere in this report from the S1 tree shifted by **+6** after the 20:51/20:52 edits: `if(scripted) return;` is now `main.ts:1182`, the finished handler `main.ts:1213–1217`, `release()` `main.ts:1307`; `resolveRunEnd()` definition stays at `main.ts:649`. The `hudS` definition is `main.ts:927` in the final tree.

### Warnings (not failures)

- Build: `(!) Some chunks are larger than 500 kB after minification...` (three bundle 646.38 kB). Expected for three.js; only warning.
- 1280×720 smoke: 4× `GL Driver Message (...): GPU stall due to ReadPixels` (headless SwiftShader **warnings** from `page.screenshot`); no console errors. The interrupted 20:51 run also logged one `WebGL: CONTEXT_LOST_WEBGL: loseContext: context lost` warning on reload; the S5 run did not.
- `hud-check.mjs` overwrites `shots/game/hud-menu-fallback.png` (harness side-effect; pre-existing path).
- `cam-check.mjs` and `goal-gameplay.mjs` write to `shots/game/` relative to cwd; I ran them from QA cwds / moved the `qa-*` stills so only `shots/qa/**` is mine.

---

## 13. Top risks (for the lead)

1. **Late, unowned `main.ts` edits broke the tree for ~2 min at 20:51:02 and the fix is only minutes old (S5, 20:52:56).** Both worker agents say they did not touch `main.ts`; someone else (likely the lead doing the code-review P1-3 name-tag fix) saved it at 20:51:02 with `hudS` undefined (F7) and fixed it at 20:52:56. S5 then re-passed `tsc`, `build`, `probe` 19/19, `hud-check` 21/21, `keeper-check` 13/13, `keeper-pelvis` (on S4b, 20:49), both-viewport smoke and clean stills. **Any further save to `main.ts` (or any src) invalidates S5** — re-run the quick gate first. Also: `cam-check`, the menu suite, kit checks and `goal-gameplay` were only run on S1, before the HUD/character/name-tag edits.
2. **1080p first-run onboarding overlaps the score bug (P1-1, real).** Reproduced visually; `docs/VISUAL-OVERHAUL.md:117` currently claims it does not. Fix `index.html:20` before shipping if 1080p/tall laptops matter; also audit `#t-cam`/`#t-pause` at `top:122px` against the scaled radar.
3. **Touch/mobile behaviour is not covered by my green suite.** `menu-mobile` ran with `touch:false`; the compact HUD path is synthetic in `hud-check`; `docs/code-review.md` P0-1 (desktop ability-chip hit rects eating taps on touch, e.g. KICK centre → `flick`) is reported fixed by the mobile-HUD pass, and mobile-hud reports six-viewport touch-layout checks with zero overlaps + `debugAbilityRects()=[]` (`mob-*.png`), but I could not independently confirm in a real touch context because of the SDK classification, and no durable touch-context harness exists yet. Also open from the review: P1-2 ball-texture boot cost (~207 ms); P1-3 name-tag scaling was addressed by the 20:52:56 `main.ts` `hudS` fix but has no dedicated 1080p tag-overlap assertion (only the smoke stills/typecheck cover it); plus the stale docs/zip items in §11. These are secondary to 1–2 but should be triaged.

---

## 14. Screenshot / artifact index (`shots/qa/**` created or refreshed by this QA run)

**Manual smoke — 1280×720** (`shots/qa/`):
`smoke-1280x720-01-home.png`, `-02-kit.png`, `-03-stats.png`, `-04-settings.png`, `-05-home-return.png`, `-06-chase.png` (first-run onboarding strip visible), `-06b-chase-clean.png` (after onboarding auto-hides; in-canvas CONTROLS ribbon fading), `-07-broadcast.png` (onboarding visible), `-07b-broadcast-clean.png`, `-08-goal.png` (GOAL! banner, score 1–0), `-09-scorecard.png` (MATCH 1 OF 4 / WIN / KIT UNLOCKED: FROST / NEXT MATCH / MENU), `-10-kickoff.png` (countdown 3 / GET READY / CONTROLS ribbon).

**Manual smoke — 1920×1080** (`shots/qa/`):
`smoke-1920x1080-01-home.png` … `-05-home-return.png`, `-06-chase.png`, `-06b-chase-clean.png`, `-07-broadcast.png`, `-07b-broadcast-clean.png`, `-08-goal.png`, `-09-scorecard.png`, `-10-kickoff.png`, `-11-broadcast.png` (post-kickoff broadcast). `-06-chase.png`/`-07-broadcast.png` are the F4 (onboarding overlap) evidence.

**Kit** (`shots/qa/`): `menu-season.png`, `menu-kit-frost.png` (from `kit-check.mjs`).

**Menu suite** (`shots/qa/menu-suite/shots/menu/`):
`01-home.png`, `02-kit.png`, `03-stats.png`, `04-settings.png`, `05-scorecard.png`, `06-scorecard-real.png`, `07-next-match.png`, `m-home.png`, `m-kit.png`, `m-settings.png`.

**Camera harness** (`shots/qa/cam-suite/shots/game/`, 22):
`cam-kickoff-0.05.png`, `cam-kickoff-0.35.png`, `cam-kickoff-0.75.png`, `cam-kickoff-1.25.png`, `cam-kickoff-settled.png`, `cam-chase-sprint.png`, `cam-chase-turn.png`, `cam-chase-turn-settled.png`, `cam-chase-ball-ahead.png`, `cam-chase-groundclamp.png`, `cam-chase-goalline.png`, `cam-chase-zoom-in.png`, `cam-broadcast-midfield.png`, `cam-broadcast-box.png`, `cam-broadcast-box-late.png`, `cam-broadcast-kickoff-0.05.png`, `cam-broadcast-kickoff-0.45.png`, `cam-broadcast-kickoff-settled.png`, `cam-keeper-kickoff-0.05.png`, `cam-keeper-settled.png`, `cam-keeper-approach.png`, `cam-keeper-move.png`.

**Goal gameplay** (`shots/qa/goal-gameplay/`, 2560×1440):
`qa-broadcast.png`, `qa-chase.png`, `qa-behindgoal.png`, `qa-broadcast-blue.png`.

All deliberate QA stills are under `shots/qa/**`. Harness side-effects outside it: `hud-check.mjs` overwrote `shots/game/hud-menu-fallback.png` (its hardcoded path), and `goal-gameplay.mjs` first wrote `shots/game/qa-*.png` (moved into `shots/qa/goal-gameplay/`). `dist/` was rebuilt by `npm run build`. No `src/` file, README, or existing doc was edited. `git` was not run.
