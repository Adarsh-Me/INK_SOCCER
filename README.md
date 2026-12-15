# INK STRIKER

A cel-shaded arcade soccer game on a snowy dusk pitch — built in the house style of
**BMX_Racer (DESCENT)** and **Wave-Racer (INK TIDE)**: hard colour bands, chromatic
violet shadows, constant-width ink outlines, quantised fog, a committed snow-dusk
world palette with a charcoal/ice/gold HUD and menu, procedural world geometry and
textures, a bundled UAL2 character rig, bundled fonts and recorded SFX, custom
fixed-step physics, and a deterministic Playwright capture/probe harness.

The scene and control language come from snowy Roblox soccer footage (red vs blue,
5:00 clock, Kick/Pass/Flick/Tackle/Lob/Dribble/Sprint); the rendering and feel come
from the two racers.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm run typecheck
```

## Controls

| Action | Keyboard/mouse | Gamepad | Touch |
|---|---|---|---|
| Move (camera-yaw-relative) | WASD / arrows | Left stick | Left joystick |
| Sprint (stamina) | Shift | LB | SPRINT |
| Dribble (tight touch) | Space (hold) | RB | DRIBBLE |
| Dodge / dodge shield (1.2 s) | Space (tap) | RB | DODGE chip |
| Jump (hop; pass becomes a volley in the air) | V | D-pad up | JUMP |
| Kick — hold to charge, release to shoot | LMB | RT | KICK (hold) |
| Pass | RMB | A | PASS |
| Flick (chip) | Q | X | FLICK |
| Lob (high ball) | F | Y | — |
| Tackle (slide) | E | B | TACKLE |
| Request ball | R | — | — |
| Camera: chase <-> broadcast | C | — | CAM |
| Pause | Esc / P | Start | pause button |
| Start / play again | Enter / Space / click | — | tap |

Mouse: click the game to pointer-lock — mouse movement rotates the orbit camera (yaw/pitch plain variables, 0.0022 rad/px, no dt scaling); the fixed `( )` bracket at screen centre is your aim pointer. Esc unlocks (no camera jump).

The bottom-right HUD ability chips mirror these actions and are pointer-operable; clicking **DODGE** fires the same dodge as tapping Space.

## The match

4v4 — you + three AI team-mates (keeper, two wingers) vs four AI (keeper, striker,
two wingers). Five-minute clock. Goals reset to a countdown kickoff. Arena
touchlines keep play flowing (no throw-ins). Slide tackles stun opponents for
~0.85s; sprinting drains a 4-segment stamina bar.

## Physics (custom, fixed 120 Hz + render interpolation)

- Gravity 20.4 m/s^2 (BMX arcade weight), ball/pitch-table in `src/core/config.ts`
- Player motor: accel toward desired velocity, speed-blended turn rate
  (Wave surf/sway lineage); sprint 11.6 m/s, dribble 6.9 m/s
- Ball: gravity, ground bounce/roll, analytic post/crossbar bounces, wall and net
  absorption, goal-plane detection inside posts/under bar
- Dribble: soft-touch spring to the right foot so the ball stays visible from chase cam
- Kicks: charge 0..1 maps to 13.5..31 m/s with rising elevation; pass leads the
  receiver; lob solves a fixed-time ballistic to the target
- AI writes the **same Intent struct** as the human — no special forces

## Art pipeline

- `src/render/celMaterial.ts` — four hard ramp bands (fwidth AA), chromatic violet
  shadow lean, warm/cool two-tone rim, banded spec, quantised 4-plateau fog, and an
  inverted-hull outline child displaced by **constant screen pixels**
- `src/render/palette.ts` — the single in-world palette (snow dusk: lavender pitch,
  violet shadows, dawn-pink horizon, deep faceted ridges); the HUD/menu palette is
  separate (charcoal, ice blue, gold)
- `src/render/sky.ts` — six hard sky bands, stepped sun afterglow, hard-dot stars,
  a low moon and cut-paper cloud billboards merged into one alpha-tested mesh
  (one draw call)
- `src/render/textures.ts` — canvas-generated pitch (markings, scuffs, tree shadows),
  a truncated-icosahedron ball panel map, net, blob shadow, glow. No
  `MeshStandardMaterial`, no tone mapping.
- Audio mixes Web Audio synth voices with seven bundled Mixkit samples (whistles,
  kick, bounce, tackle, crowd, goal, ambience); a sampled voice falls back to
  synthesis until its file has decoded.

## Visual systems

The current look (commit `2464a40`) is written up in
[docs/VISUAL-OVERHAUL.md](docs/VISUAL-OVERHAUL.md). In short: the UAL2 squad with
procedural faces, hair, kit numbers and keeper gloves; a four-stand snowbound
stadium with instanced crowd, ad boards, floodlights, scoreboard and snow banks;
snow-loaded goals and waving corner flags; a dusk sky (sun, moon, stars, cloud
billboards) and 2,000-flake weather; pooled cel FX and the ink ball ribbon; a
charcoal/ice/gold HUD and DOM menu; and the chase / keeper / broadcast / kickoff
camera and ball presentation work.

World colours come from `src/render/palette.ts`; front-end tokens live in
`src/ui/menu/menu.css` and are mirrored by `src/ui/hud.ts`. Display type is
**InkPixel** (Pixelify Sans) and body type is **InkDisplay** (Archivo), both
bundled in `src/assets/fonts/`. `docs/visual-review.md` and `docs/perf-audit.md`
are pre-fix snapshots, kept for history.

## Character & animation (Universal Animation Library 2)

Players are the **UAL2 mannequin** (`src/players/assets/ual-mannequin.glb`, CC0,
Quaternius): one skinned mesh on a 65-bone `Armature` plus 43 library clips at 30 fps.
`src/players/ualRig.ts` drives it; the boxy procedural rig in `playerMesh.ts` remains
as the no-asset fallback.

On top of the UAL2 body, `src/players/characterDetail.ts` builds a procedural face,
six hairstyles (short crop, side part, curls, buzz, headband, longer top), pixel
chest/back numerals, collar/sleeve/shorts/sock/boot trim, a captain armband and
goalkeeper sleeves + padded gloves. Detail meshes are parented to bones, share cel
materials, and LOD out beyond 24 m (returning inside 21 m); the base skinned body
stays drawn.

The Mixamo run cycle is **retargeted and baked onto this exact skeleton offline** in
Blender (`harness/ual/02_bake_run.py`) and ships as
`src/players/assets/ual-locomotion.glb`, so there is no Mixamo skeleton or runtime
retargeting in the game at all.

| State in game | Clips |
|---|---|
| Idle (kickoff, no ball) | `Idle_No_Loop` |
| Jog (slow move) | `Jog_Loop` — baked Mixamo run, damped to 73 % |
| Run / Sprint | `Run_Loop` — baked Mixamo run, distance-driven cadence |
| Slide tackle | `Slide_Start` → `Slide_Loop` → `Slide_Exit` |
| Stun / contact | `Hit_Knockback` |
| Getting up | `LayToIdle` |
| GK throw | `OverhandThrow` (release at 27 % of the clip) |
| GK jump | `NinjaJump_Start` → `NinjaJump_Idle_Loop` → `NinjaJump_Land` |
| Kick, Pass, GK dive, Celebrate | procedural bone deltas over the clip pose |

How it is put together:

- **Locomotion phase is driven by distance**, not time (`setPose({advance})` →
  `phase += metres / stride`), so the feet stay planted at any speed. Stride is measured
  from the bake: 3.25 m per cycle on the 1.83 m rig (2.98 m of Mixamo root travel × the
  1.091 leg-length ratio), 73 % of that for the jog.
- **Layer weights**: stun / recovery / slide / jump / throw are damped override layers
  that are normalised to at most 1; the idle/jog/run blend fills exactly the remainder
  (three's PropertyMixer blends any leftover share back to the bind pose, so the sum must
  be 1).
- **Procedural deltas** are authored about the character's own axes (X = left, Y = up,
  Z = forward) and applied as `Q' = (Rp⁻¹ · D · Rp) · Q`, where `Rp` is the parent bone's
  rest rotation. Conjugating with the *parent* frame (not the bone's own) keeps a kick a
  kick instead of leaking flexion into abduction once a clip poses the limb.

### Rebuilding the animation assets

```bash
# 1. audit the zip: rigs, clip inventory, root motion
blender --background --factory-startup --python harness/ual/01_audit.py
# 2. retarget + bake the Mixamo run onto the UAL skeleton -> harness/ual/out/
blender --background --factory-startup --python harness/ual/02_bake_run.py
# 3. verify (numeric comparison + renders) and inspect raw library clips
blender --background --factory-startup --python harness/ual/03_verify.py
blender --background --factory-startup --python harness/ual/05_clip_sheet.py -- OverhandThrow,Slide_Start
cp harness/ual/out/ual-locomotion.glb src/players/assets/
```

`harness/ual/out/metrics.json` records the measurements the game constants come from
(leg ratio, stride per cycle, hip bob, loop seam error).

## Rules (Illegal-Soccer pass)

- **4v4**: striker on the ball, two wingers left/right, keeper on the line (ids 0-7).
- **Space dodge** costs one of four stamina bars and buys **1.2 s of invincibility** —
  nobody can slide you or take the ball. Afterwards the key is frozen for **2.0 s**.
  The carrier slows to a shuffle (`shieldSpeed` 5.2 m/s) and the sprint ramp is forced
  down, so the body reads "not sprinting".
- **The dodge is visible in-world**: a gold ground ring that pulses faster as the timer
  runs out, a halo at waist height, and a shockwave ring on activation — all fading with
  the remaining time (`src/fx/aura.ts`).
- **V** jumps (d-pad up, or the on-screen JUMP button). Airborne players cannot be
  tackled and can strike a ball up to 2.4 m. Keepers leap and catch.
- **Volley**: while you are in the air, the pass button (and LMB) becomes a shot —
  `airShotMul 1.26` and a flatter arc (`airShotElev 0.62`), so a volley is ~26 m/s
  against ~17 m/s on the ground. The keeper still reads it and dives.
- **The human's ball is never auto-released.** A bot asking for it only records the
  request; you pass when you press something.
- **Every touch gathers the ball**: a pass or a shot that reaches a player's body is
  trapped and damped to a controllable ball at their feet instead of rebounding.

## Playing in goal

Pick **1 = STRIKER** or **2 = GOALKEEPER** on the menu (or add `?role=keeper` to the URL).
As the keeper the goal area is your world — the painted 9 m × 22 m box — and you cannot
leave it, with or without the ball.

| Key | Action |
|---|---|
| **SPACE** (or V) | jump |
| **A** | turn to face your left post |
| **D** | turn to face your right post |
| **A + left click** | dive left — with or without a jump |
| **D + right click** | dive right — with or without a jump |
| **LMB** | punch when an attacker is within 1.7 m (stuns him, ball goes opposite his run); otherwise the same click is a dive |
| **RMB** | throw, only while the ball is in your hands |

A ball that touches you during a jump or a dive ends up in your hands.
- **Ball trajectory** is drawn as an ink ribbon after every kick, for humans and bots,
  and only while the ball is actually airborne.
- **Targeted passing.** While *you* hold the ball, your team-mates get a ground ring:
  **green = an option, gold = the one a right-click will hit**. The pick is a look-cone
  score, not plain "nearest":
  `score = AIM_W*cos - DIST_W*d - LANE_W*opponentsInLane` over every team-mate within
  `PASS_AIM_COS` (0.55 ≈ 57° half-angle) of the camera line; if the cone is empty the
  nearest team-mate gets it. Pass pace scales with distance
  (`passSpeed * (0.72 + dist/30)`) and the loft rises with range, so a 22 m ball reaches
  the man you picked instead of dying in the grass.
- **Reception is a trap, not a bounce.** A ball played by a team-mate is always
  controllable — the receiver's trap volume is taller (2.2 m) and wider (+0.9 m) and the
  first touch kills 75 % of the pace, so it dies at their feet instead of pinging off
  their chest, whichever side it arrives from.

## Verification harness

```bash
npm run shots        # deterministic Playwright screenshots -> shots/round1/...
node harness/capture.mjs --out=shots/round2 --shots=chase_dribble,goal_moment
npm run probe        # numeric physics assertions (sprint speed, shot velocity, goal, ...)

node harness/riglab.mjs --out=shots/riglab            # every animation state, isolated
node harness/riglab.mjs --states=slide --out=shots/x  # just one state
node harness/poses.mjs --out=shots/poses              # the same states frozen inside the match
node harness/inspect-glb.mjs <file.glb> --anims       # GLB inventory: clips, skins, bones
```

`rig-lab.html?state=run&t=0.35&view=side` renders one animation state deterministically
(one page load per pose, stepped at a fixed 60 Hz), which is how each row of the table
above was checked: `idle`, `jog`, `run`, `sprint`, `slide`, `stun`, `recover`, `jump`,
`throw`, `kick`, `pass`, `dive`, `celebrate`.

Visual-overhaul harnesses (dev server running; stills go to `shots/game/`):

```bash
node harness/hud-check.mjs           # ability-chip paint/hit-test, ribbon, tags, live chip clicks
node harness/cam-check.mjs           # chase / broadcast / kickoff / keeper stills
node harness/goal-shots.mjs          # goals, nets, goal-mouth dressing, corner flags
node harness/fx-tune-shots.mjs       # sprint, dodge, charged shot, goal, snow frames
node harness/keeper-pelvis-check.mjs # keeper pelvis stays standing over 3 s
node harness/dodge-chip-check.mjs    # SPACE and the HUD DODGE chip both dodge
node harness/light-shots.mjs         # cel-lighting stills (chase, broadcast, close-up)
node harness/atmos-shots.mjs         # sky and snowfall stills
node harness/hud-shots.mjs           # HUD stills in every match state
```

`hud-check` asserts (21 checks: chip geometry/paint/hit agreement, ribbon lifecycle,
name-tag backing, menu fallback, live chip clicks, no page errors). `cam-check`, the
`*shots`, `goal-gameplay`, `beauty*` and `char-turn` scripts write reference frames
for human review; `light-shader-bench` and `_perf-audit.mjs` / `_perf-optimizer.mjs`
produce the numeric output quoted in the overhaul doc.

In-page debug API (`window.__STRIKER__`): `simulate(seconds)` fixed-step,
`setControls()`, `setPhase()`, `setCameraPreset('chase'|'broadcast'|'topdown'|'behindgoal')`,
`teleportBall/teleportPlayer/giveBall`, `setPaused(bool)` (freeze for an exact screenshot),
`stats()/probe()`. URL params: `?seed=1234`, `?phase=play`, `?preset=broadcast`.

## Structure

```
src/core     config, palette contracts, input, mathx (damp), rng, types
src/render   cel materials, sky + clouds, canvas textures, sprint snow clods
src/world    pitch, trees, mountains, banner flags; stadium bowl; goal/corner dressing; weather
src/players  UAL2 skinned rig + clip state machine, procedural faces/hair/kit detail, fallback rig
src/soccer   match/entities, player+ball physics, gameplay actions, AI
src/camera   spring chase + keeper stance, adaptive broadcast, kickoff broadcast→player intro
src/ui       canvas-2D HUD; DOM menu screens; touch controls
src/audio    Web Audio synth voices + bundled Mixkit samples
src/fx       pooled cel FX, ink ball ribbon, ball spin/squash, charge rings
src/rigLab   animation viewer used by harness/riglab.mjs (rig-lab.html)
src/main.ts  fixed-step loop, match flow, camera/HUD/FX wiring, harness API
```
