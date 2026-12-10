# INK STRIKER

A cel-shaded arcade soccer game on a snowy dusk pitch — built in the house style of
**BMX_Racer (DESCENT)** and **Wave-Racer (INK TIDE)**: hard colour bands, chromatic
violet shadows, constant-width ink outlines, quantised fog, one committed palette,
100% procedural assets (no models/textures/fonts/audio files), custom fixed-step
physics, and a deterministic Playwright capture/probe harness.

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

## The match

3v3 — you + two AI teammates (GK Bram, support Nova) vs three AI (GK Kovac,
chaser Raz, support Orin). Five-minute clock. Goals reset to a countdown kickoff.
Arena touchlines keep play flowing (no throw-ins). Slide tackles stun opponents
for ~0.85s; sprinting drains a 4-segment stamina bar.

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

- `src/render/celMaterial.ts` — band-ramp cel materials (3-4 hard bands, fwidth AA),
  chromatic violet shadow lean, banded spec/rim, quantised 4-plateau fog, and an
  inverted-hull outline child displaced by **constant screen pixels**
- `src/render/palette.ts` — the single palette (snow dusk: lavender pitch, violet
  shadows, dawn-pink horizon, deep faceted ridges)
- `src/render/sky.ts` — six hard sky bands + graphic sun; clouds are flat geometric
  silhouettes in `src/world/world.ts`
- `src/render/textures.ts` — canvas-generated pitch (markings, scuffs, tree shadows),
  ball, net, blob shadow, glow. No `MeshStandardMaterial`, no tone mapping.
- Players are procedural articulated rigs (chunky blocky proportions, 6 hair styles,
  run/kick-charge/slide/prone/celebrate poses). Audio is 100% Web Audio synthesis.

## Verification harness

```bash
npm run shots        # deterministic Playwright screenshots -> shots/round1/...
node harness/capture.mjs --out=shots/round2 --shots=chase_dribble,goal_moment
npm run probe        # numeric physics assertions (sprint speed, shot velocity, goal, ...)
```

In-page debug API (`window.__STRIKER__`): `simulate(seconds)` fixed-step,
`setControls()`, `setPhase()`, `setCameraPreset('chase'|'broadcast'|'topdown'|'behindgoal')`,
`teleportBall/teleportPlayer/giveBall`, `stats()/probe()`. URL params: `?seed=1234`,
`?phase=play`, `?preset=broadcast`.

## Structure

```
src/core     config, palette contracts, input, mathx (damp), rng, types
src/render   cel materials, sky, canvas textures
src/world    pitch, goals, trees, mountains, clouds, floodlights
src/players  procedural player rigs + poses
src/soccer   match/entities, player+ball physics, gameplay actions, AI
src/camera   spring chase rig + broadcast camera
src/ui       canvas-2D ink HUD, screens, touch controls
src/audio    synthesized Web Audio (kick/whistle/crowd/...)
src/fx       pooled particles, ball trail, charge rings
src/main.ts  fixed-step loop, match flow, harness API
```
