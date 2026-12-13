## 6. Animation by code — pose system and tuned curves

No keyframe clips, no skeleton. Every frame the game computes target joint
angles from a small parameter struct, smooths them with a dt-correct
exponential approach, and writes rotations straight into the joint groups.
This is the whole animation system — copy it and any character built per
Section 5 animates correctly.

```ts
export interface PoseParams {
  speed01: number;      // 0..1 (speed / sprintSpeed)
  runPhase: number;     // stride phase radians, advanced by the caller (see cadence below)
  sprint: boolean;
  sprintBlend?: number; // 0..1 smoothed sprint ramp (damp 2.6 up / 4.2 down, 2.0 in lockout)
  charging: boolean;
  kickT: number;        // seconds since kick swing started (9 = idle)
  sliding: boolean; stunned: boolean; celebrate: boolean; hasBall: boolean;
  idleT: number;        // seconds, for sway/breath
  jumpT?: number; diveT?: number; diveDir?: number;   // GK (seconds since start, 9 = idle)
  ready?: boolean;      // GK set stance
  heldBall?: boolean;   // GK holding ball in hands
  dt?: number;
}
```

Smoothing (numbers only, no allocation per frame):

```ts
let poseDt = 1 / 60;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** dt-correct: at dt=1/60 the blend equals the legacy per-call k (0..1). */
const approach = (cur: number, target: number, k: number) =>
  cur + (target - cur) * (1 - Math.exp(-(-Math.log(1 - k) * 60) * poseDt));
// state: chargeW, slideW, stunW, celebW, ballW, jumpW, diveW, readyW (each approach(…, target, k))
// plus low-pass leg swing: sm += (target - sm) * (1 - exp(-16*dt)) so cadence changes ease, never snap.
```

### 6.1 Stride cadence (the bug that makes everything look wrong if missed)

The caller advances `runPhase` from actual ground speed so feet never skate:

```ts
// amp mirrors the thigh amplitude used inside setPose (keep them in sync!)
const amp = 0.62 * clamp01(speed / 2.5) * (1 + 0.25 * sprintBlend);
const stride = 2 * legLen * Math.sin(Math.min(amp, 1.35));   // legLen 0.82
if (stride > 0.06) runPhase += dt * Math.min(36, Math.PI * speed / stride);
```

**Cap warning:** sprint needs π·11.6/1.15 ≈ 31.7 rad/s. The original cap of 22
made feet slide backward 30% at full sprint and read as stiff gliding no
matter how good the curves were. Cap at 36 (or remove). At very low fps the
per-frame phase jump gets chunky — clamp dt to 0.05 in setPose.

### 6.2 Run / sprint cycle (tuned numbers — use exactly these)

```ts
const s = clamp01(p.speed01);
const sb = clamp01(p.sprintBlend ?? (p.sprint ? 1 : 0));
const sprintAmp = 1 + 0.25 * sb;
const phase = p.runPhase, sinP = Math.sin(phase), idleK = 1 - s;

// thighs: opposite swing, amplitude grows with speed and sprint
const thighAmp = 0.62 * clamp01(s * 4.64) * sprintAmp;
let thighLx = -sinP * thighAmp, thighRx = sinP * thighAmp;
let thighLz = -0.05 * idleK, thighRz = 0.05 * idleK;      // feet together-ish at idle

// knees: bend peaks in early swing (recovery fold), extends before strike.
// Offset 2.0 is tuned: peak fold ~0.8 rad after toe-off, straight at landing.
const bendL = Math.max(0, Math.sin(phase + 2.0));
const bendR = Math.max(0, Math.sin(phase + Math.PI + 2.0));
const kneeAmp = 0.85 + 0.55 * sb;                          // sprint: deeper knee drive
let kneeLx = (0.05 + kneeAmp * Math.pow(bendL, 1.5)) * s * sprintAmp;
let kneeRx = (0.05 + kneeAmp * Math.pow(bendR, 1.5)) * s * sprintAmp;
// (low-pass both with exp(-16*dt) as above)

// ankles: level in stance, toe flicks at toe-off (back extreme) + recovery point
let ankleLx = -(thighLx + kneeLx) * 0.5 + 0.3 * bendL * bendL * s
            + 0.45 * Math.pow(Math.max(0, -sinP), 2) * s;
let ankleRx = -(thighRx + kneeRx) * 0.5 + 0.3 * bendR * bendR * s
            + 0.45 * Math.pow(Math.max(0, sinP), 2) * s;

// arms counter-swing legs; bigger swing in sprint; elbows PUMP with phase
const shAmp = (0.55 + 0.3 * sb) * s * sprintAmp;
let shLx = sinP * shAmp, shRx = -sinP * shAmp;
const idleSway = Math.sin(p.idleT * 1.7) * 0.045 * idleK;
shLx += idleSway; shRx += idleSway * 0.7;
let shLz = 0.07 - 0.05 * sb + idleSway * 0.5;              // arms tuck in when sprinting
let shRz = -0.07 + 0.05 * sb - idleSway * 0.5;
let elbLx = -(0.45 + 0.4 * s + 0.35 * sb + 0.45 * s * Math.max(0, -sinP)); // fold as arm drives forward
let elbRx = -(0.45 + 0.4 * s + 0.35 * sb + 0.45 * s * Math.max(0, sinP));

// torso / pelvis / head
let torsoX = 0.08 + 0.22 * s + sb * 0.17 * s + 0.04 * Math.sin(2 * phase) * s
           + Math.sin(p.idleT * 1.7) * 0.012 * idleK;      // lean + per-step pulse
let torsoY = sinP * 0.07 * s;
pelvis.rotation.y = sinP * 0.14 * s;                        // hip counter-rotation
let torsoZ = sinP * 0.045 * s;
let bodyY = HIP_Y + Math.abs(sinP) * 0.05 * s * (1 + sb * 0.7) - 0.02 * s - sb * 0.02;
let headX = -torsoX * 0.55;                                 // eyes stay up while leaning
let headY = -torsoY * 0.5;
let breath = 1 + 0.028 * Math.sin(p.idleT * 1.7) * idleK;   // chest.scale (x,z) *= breath
```

### 6.3 Action poses (weights eased with `approach`, targets below)

**Charge (kick windup)** — torso coils (torsoY→0.38), right thigh back 0.70,
knee 0.95 cocked, ankle toe-down 0.45, arms counter-wound (shRx→0.65 back,
shLx→−0.55 fwd), head turns into the coil (headY→−0.30), body drops 0.05.

**Kick swing** (kickT 0→0.32 s) — smoothstep over 0.14 s from windup to
follow-through: thighRx→−1.08, knee snaps 0.95→0.02 in the first 70% of the
swing, torsoY→−0.50 uncoil, arms whip (shLx→−0.75, shRx→0.75), ankle toe
points through contact (0.35); then exponential decay `×exp(−(t−0.14)·10)`
back to the run cycle. Windup depth scales with charge held.

**Side slide tackle (canonical — use this exact pose)** — the player does NOT
fall backward. They slide on the outer hip, chest turned sideways, tackling
leg (left) speared forward at ball height, trailing leg (right) folded under:

```
bodyPitch −0.95 (recline ~55° total with roll), bodyRoll +0.55 (top toward
  character-right, right hip is the ground side), bodyY → 0.30 (hip height)
pelvis.rotation.y → 0.55 (hips twisted sideways)
torso: pitch → 0.18, yaw → −0.55 (chest faces three-quarter to the slide side),
  roll → 0.30
head: pitch counter +0.70 (stays level), yaw +0.55 (face back to travel/ball)
tackling leg (L): thigh −0.25, knee 0.03 (straight), ankle −0.55 (toe up,
  dorsiflexed, blocking foot). Foot lowest point ≈ 0.00–0.12 raised heel.
trailing leg (R): thigh −0.15, knee 2.45 (deep fold, shin flat back along the
  ground), hip abduction z −0.40, ankle −0.35 (toe pointed back continuing
  the shin). Knee joint sits ~+0.05 above ground.
support arm (R, ground side): shoulder +1.15 swung back-down, elbow −1.0,
  hand planted flush on the ground beside the hip (measured −0.045..0).
balance arm (L): shoulder −0.55 forward, elbow −0.25, shoulder z raised to
  +1.3 (arm flung up/out for counterbalance).
ball: at contact the ball squirts loose toward the extended-foot side
  (in the demo rig: from (0.18, 0.22, 0.60) to (0.55, 0.30, 1.45) over the slide).
```

Ground-contact targets measured on the shipped rig (local units, ground y=0):
pelvis lowest ≈ +0.06, support hand ≈ 0.00, extended foot ≈ 0.00–0.12,
trailing knee ≈ +0.05. Tune `bodyY` last, after the rotations, and verify
with bounding-box world-min-Y per part — never eyeball from one angle.

**GK ready** — knees bent 0.55, thighs −0.28, arms out (shLz→0.42, shRz→−0.42),
torso pitch +0.14 crouch, body −0.09, head up −0.10 counter.

**GK held ball** — both shoulders −0.95 (arms forward cradling), z ±0.28 in,
elbows −0.55, head down +0.22 to the ball at chest height.

**GK jump catch** (jumpT 0→0.55 s) — arc `sin(π·t)` lifts body +0.85, pitch
−0.18, both arms overhead (shoulder x −2.85, z ±0.32 together), elbows −0.25,
legs trail (thighR 0.45/kneeR 0.95, thighL 0.28/kneeL 0.70), head up −0.38.

**GK side dive** (diveT 0→0.5 s, dir = dive side ±1) — body roll
`dir·1.15` (horizontal), pitch −0.15, height `0.55 + sin(πt)·0.35`, arms
extended toward the ball side (shoulder x −2.2, z split by side: near arm
0.9 / far arm 1.6), legs trailing bent, head turned `dir·0.3` to the ball.

**Celebrate** — arms thrown up (shLz→2.50, shRz→−2.50 with jog bounce),
fast bounce-jog legs (sin at idleT·8), torso uprights (−0.06), head up −0.28,
body hops `HIP_Y + |sin|·0.13`.

**Stunned** (highest priority, overrides all) — prone sprawl: body pitch
+1.45 face-down, bodyY 0.18, legs splayed (thigh z ±0.42), arms sprawled
(shLx −1.15/z 0.95, shRx 0.75/z −1.15), head turned aside (0.75 yaw).

**Has ball (dribbling)** — arms out for balance (z ±0.55), swing damped
(×0.35), elbows −0.72, slight crouch, head down +0.30 watching the ball.

Rider variants (Wave/BMX) reuse the same branches with seated offsets:
thigh −0.9, knee +1.1 (boat/bike saddle), torso lean into turns
(`torsoZ` from steering), arms forward to controls (shoulder −0.7, elbow
−0.5), plus speed-reactive spray/lean layers on the vehicle group.
