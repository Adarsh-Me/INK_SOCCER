# SPEC — Illegal-Soccer pass over INK STRIKER (4v4, space-dodge, trajectories, jumps, smarter bots)

Single source of truth for every agent working in this repo. Read this before editing.
The game is a 3v3 arcade soccer prototype that now becomes a **4v4 Illegal-Soccer-style**
game. Everything below is already decided — implement it, don't redesign it.

---

## 0. Research: Roblox "Illegal Soccer" (TinyFish CLI, 2026-12)

Sources: `https://illegal-soccer.com`, `https://illegalsoccer.wiki/guides/how-to-play`,
`https://allthings.how/illegal-soccer-on-roblox-how-to-play-controls-and-item-boxes`,
`https://sportskeeda.com/roblox-news/illegal-soccer-a-beginner-s-guide`.

What the real game does that we are copying:

- **Two teams of up to FOUR players each**, one ball, timer, no referees. Tackling,
  punching and sabotage are legal, including against teammates.
- **Space = dribble dodge.** "Dribbling shifts you sideways at the moment an opponent
  commits to a hit" — it is an invincibility window, not a sprint. It is the defensive
  answer to a slide tackle.
- **Stamina is shown as bars/pips.** Sprinting drains them; you must "arrive with a bar".
  A gadget/dodge spends a whole pip.
- **Keeper is a role, not a position**: someone holds the box, catches, clears.
- **Trajectory readability matters**: curve shots are aimed by visibly bending the ball's
  path around the keeper; players read the flight line.
- First touch should be a pass or a controlled carry; passing still wins; no offside.

Our control set stays as-is (WASD / Shift sprint / LMB kick / RMB pass / F lob / Q flick /
E tackle / R request / Space dodge) plus the new **V = jump**.

---

## 1. Space-bar invincibility mode (the headline mechanic)

Numbers (all live in `src/core/config.ts` under `player`):

```
dribbleShieldTime : 1.2   // seconds of invincibility after pressing Space
dribbleShieldCd   : 2.0   // "freeze": Space is unusable for 2.0 s after the shield ends
staminaCost       : 25    // exactly one of the four stamina bars
```

Rules:

- Space press (edge) while holding the ball → **1.2 s invincible**: opponents cannot start a
  slide tackle on you, cannot land one, and cannot steal the ball from you.
- Costs 25 stamina. If stamina < 25 the dodge does **not** fire.
- After the 1.2 s ends the shield expires and a **2.0 s cooldown** starts: Space does
  nothing during it (this is the "freeze"). `dribbleShieldHold = shieldTime + shieldCd = 3.2 s`
  of total lockout from the press.
- A clean expiry (nobody challenged the shield) still grants the existing 1.2 s sprint
  boost — keep that.
- If an opponent *does* challenge (slide into the shield), the attacker is stunned briefly
  and the boost is denied — keep that too.

Existing state: `PlayerState.shieldT` (seconds of shield left), `shieldCd`, `boostT`,
`shieldChallenged`. The mechanic is already wired; this task is the timing/cost/gating pass.

---

## 2. Ball trajectory line — for every player, human and bot

- Whenever **any** player kicks the ball (shot, pass, flick, lob, GK throw), record the
  actual flight path of the ball and draw it as an ink line in the world.
- The line is only visible **while the ball is airborne** (`ball.pos.y > ball.radius + 0.05`).
  When the ball settles/rolls on the ground the line must disappear (fade out quickly).
- Colour by the kicking team (blue/red) with the player's own ring colour for the human.
- Bots get this too — same code path, no special-casing.
- The existing charge-aim preview (dotted arc while LMB is held) stays human-only.

---

## 3. Jumps

- **Every** player can jump: `V` on keyboard, D-pad up on a gamepad. `Intent.jump` edge.
- A jump is a short arc (~0.55 s airtime, ~0.9 m apex). It is *pose + gameplay state*, not
  a physics rewrite: the player keeps their ground position, `jumpT` drives the visual lift.
- While airborne: tackling/sliding is impossible, and the kick reach extends upward so a
  player can **head/volley a ball at up to ~2.4 m**. That is the point of jumping.
- **Goalkeeper**: jumping and catching must work — the GK leaps, catches a high ball with
  both hands, and comes down with it (`ball.inHands`). Already partly wired via
  `jumpT`/`diveT`; make the catch windows and the animation line up.

---

## 4. 4v4

- One more player per side. Eight players total.
- Blue kickoff shape: **you (striker) in front of the two balls/midfield**, one player left,
  one right, GK in the goal. Reds mirror it.
- Roster (ids fixed — the harness and probes reference them):

| id | team | role | name |
|----|------|------|------|
| 0 | 0 | player | YOU |
| 1 | 0 | gk | BRAM |
| 2 | 0 | support | NOVA |
| 3 | 0 | support | TALA |
| 4 | 1 | gk | KOVAC |
| 5 | 1 | chaser | RAZ |
| 6 | 1 | support | ORIN |
| 7 | 1 | support | VEX |

- `src/main.ts` arrays (`kits`, `rings`, `playerBlobs`, style list) must cover 8.

---

## 5. Smarter bots

Math, not vibes. Each bot should score candidate actions (pass / shoot / dribble / clear /
press / cover) with an explicit cost function and pick the best, with a reaction delay and
per-skill noise that already exist (`src/ai/SkillProfile.ts`). Required improvements:

- **Passing**: choose receivers by open-lane test (segment-vs-opponent distance), lead the
  receiver, prefer forward progress, penalise passes that land next to an opponent.
- **Shooting**: shoot when the predicted goal-plane crossing is inside the frame and the
  lane is clear; otherwise keep dribbling toward the higher expected-goal position.
- **Off-ball**: two support players hold left/right lanes with a spacing rule (min distance
  between teammates), offer a passing option, and drop into cover when the team loses it.
- **Pressing**: the nearest defender presses the carrier, the second cuts the pass lane
  instead of both chasing the same point.
- Use `jump` when a ball is above head height and reachable.

---

## 6. Ground rules for every agent

- Only edit the files assigned to you. Never touch another agent's files.
- `npm run typecheck` must pass before you report done.
- Keep the house style: comments explain *why*, numbers live in `config.ts`, no new deps.
- Don't change the physics tuning that the probe suite asserts unless the spec says so; if
  you must, update `harness/probe.mjs` in the same change and say so in your report.
- Report: what you changed, the exact numbers you added, what you verified, and anything you
  could not do. Never claim a check you did not run.
