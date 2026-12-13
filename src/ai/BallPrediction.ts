/**
 * BallPrediction — forecasts by CLONE-STEPPING the authoritative stepBall at
 * the fixed 120 Hz timestep. Because the predictor runs the identical
 * integrator and analytic contacts (drag, bounces, posts/bar, walls, net),
 * forecasts match the real ball exactly for loose balls. Owned balls are not
 * forecastable from ball state alone (dribble glue); predict from carrier
 * state instead.
 *
 * The geometry helpers (laneClearance / leadSpot) and the shot forecast are
 * what the SPEC §5 bot scoring is built on: "is the lane open" must mean the
 * same thing for a pass, a shot and a press cut, so it lives here once.
 */
import * as THREE from 'three';
import { CONFIG, HALF_L, HALF_W } from '../core/config';
import { clamp } from '../core/mathx';
import { stepBall } from '../soccer/physics';
import type { BallState, PlayerState } from '../core/types';

const DT = 1 / 120;
/** Gameplay puts the ball 0.3 m ahead of the body at swing contact
 *  (gameplay.ts pendingShots); the shot forecast starts from the same spot. */
const SHOT_MUZZLE_M = 0.3;

export interface GoalPlaneHit { t: number; z: number; y: number; side: 1 | -1; onTarget: boolean }
export interface ShotCrossing extends GoalPlaneHit { marginZ: number; marginY: number }
export interface BallForecast {
  points: THREE.Vector3[];
  landing: { x: number; z: number; t: number } | null;
  goalPlane: GoalPlaneHit | null;
}

function cloneBall(ball: BallState): BallState {
  return {
    pos: ball.pos.clone(), prevPos: ball.prevPos.clone(), vel: ball.vel.clone(),
    ownerId: -1, inHands: false, lastTouchId: ball.lastTouchId,
    spinAxis: new THREE.Vector3(1, 0, 0), spinAngle: 0,
  };
}

/** Simulate a loose ball forward. Points sampled every 0.05 s. */
export function forecastBall(ball: BallState, maxTime = 2.5, collectPoints = true): BallForecast {
  const sim = cloneBall(ball);
  const points: THREE.Vector3[] = [];
  let landing: BallForecast['landing'] = null;
  let goalPlane: GoalPlaneHit | null = null;
  const steps = Math.round(maxTime / DT);
  const r = CONFIG.ball.radius;
  for (let i = 0; i < steps; i++) {
    const prevX = sim.pos.x, prevY = sim.pos.y;
    stepBall(sim, DT);
    const t = (i + 1) * DT;
    if (collectPoints && i % 6 === 0) points.push(sim.pos.clone());
    if (!landing && prevY > r && sim.pos.y <= r + 0.001) {
      landing = { x: sim.pos.x, z: sim.pos.z, t };
    }
    if (!goalPlane) {
      if (prevX < HALF_L && sim.pos.x >= HALF_L) {
        goalPlane = { t, z: sim.pos.z, y: sim.pos.y, side: 1, onTarget: Math.abs(sim.pos.z) < CONFIG.pitch.goalWidth / 2 && sim.pos.y - r < CONFIG.pitch.goalHeight };
      } else if (prevX > -HALF_L && sim.pos.x <= -HALF_L) {
        goalPlane = { t, z: sim.pos.z, y: sim.pos.y, side: -1, onTarget: Math.abs(sim.pos.z) < CONFIG.pitch.goalWidth / 2 && sim.pos.y - r < CONFIG.pitch.goalHeight };
      }
    }
    if (sim.pos.y <= r + 0.01 && sim.vel.length() < 0.15) break;
  }
  return { points, landing, goalPlane };
}

/** Earliest point reachable by a player at from moving at speed (0.6 m ankle
 *  grace). `y` is the ball height at that moment — the jump decision needs it. */
export function interceptPoint(ball: BallState, from: THREE.Vector3, speed: number): { x: number; z: number; y: number; t: number } {
  const sim = cloneBall(ball);
  let best = { x: ball.pos.x, z: ball.pos.z, y: ball.pos.y, t: 0 };
  const steps = Math.round(3 / DT);
  for (let i = 0; i < steps; i++) {
    stepBall(sim, DT);
    const t = (i + 1) * DT;
    best = { x: sim.pos.x, z: sim.pos.z, y: sim.pos.y, t };
    const d = Math.hypot(sim.pos.x - from.x, sim.pos.z - from.z);
    if (d <= speed * t + 0.6) return best;
    if (sim.pos.y <= CONFIG.ball.radius + 0.01 && sim.vel.length() < 0.15) break;
  }
  return best;
}

/** Pass launch model — the ONE place that mirrors how gameplay.ts actually
 *  kicks a bot pass. gameplay.ts (owned by the gameplay lane) does:
 *      speed = clamp(passSpeed*(0.72 + dist/30), passSpeed*0.72, passSpeed*1.45)
 *      lead  = dist/speed          // real flight time of THAT pass
 *      aim   = receiver.pos + receiver.vel*lead*0.75
 *  A bot that plans with a fixed `dist/passSpeed` flight time — the old
 *  behaviour — overestimates the lead by up to 45% on a long ball, so it checks
 *  the lane at a spot the ball never travels through and mis-times the
 *  receiver's run. These three numbers are the contract with gameplay.ts; if
 *  the launch model there changes, they must change here too. */
const PASS_PACE_BASE = 0.72;      // fraction of passSpeed at zero range
const PASS_PACE_SPAN = 30;        // metres of range that add one more passSpeed
const PASS_PACE_MIN = 0.72;       // floor of the pace clamp (short passes)
const PASS_PACE_MAX = 1.45;       // ceiling of the pace clamp (long passes)
export const PASS_LEAD_FRAC = 0.75; // gameplay only leads the receiver this far

export interface PassLaunch { speed: number; flightT: number; leadT: number }

/** Real speed / flight time / receiver lead of a pass of length `dist`. */
export function passLaunch(dist: number): PassLaunch {
  const KC = CONFIG.kick;
  const speed = clamp(
    KC.passSpeed * (PASS_PACE_BASE + dist / PASS_PACE_SPAN),
    KC.passSpeed * PASS_PACE_MIN,
    KC.passSpeed * PASS_PACE_MAX,
  );
  const flightT = dist / Math.max(speed, 1e-3);
  return { speed, flightT, leadT: flightT * PASS_LEAD_FRAC };
}

/** Minimum distance from ANY OPPONENT BODY to the straight segment a->b.
 *  This is the "lane clearance" of SPEC §5: pass lanes, shot lanes and press
 *  cuts are all scored with it. Players on `team` are skipped — the segment
 *  usually ENDS on a teammate (the receiver's lead spot), so the passer and
 *  receiver must not count as blockers of their own lane. Distances are
 *  measured to the body surface (player radius subtracted), so a lane through
 *  a body reads negative. Infinity means nobody is anywhere near the lane. */
export function laneClearance(
  ax: number, az: number, bx: number, bz: number,
  players: readonly PlayerState[], team: number,
): number {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let min = Infinity;
  for (const o of players) {
    if (o.team === team) continue;
    const t = len2 > 1e-6 ? clamp(((o.pos.x - ax) * dx + (o.pos.z - az) * dz) / len2, 0, 1) : 0;
    const d = Math.hypot(o.pos.x - (ax + dx * t), o.pos.z - (az + dz * t)) - CONFIG.player.radius;
    if (d < min) min = d;
  }
  return min;
}

/** FLIGHT-AWARE lane clearance for a pass of real flight time `flightT`.
 *
 *  laneClearance() above measures where the defenders ARE. A pass is intercepted
 *  by where they WILL BE, so for every opponent this samples the body twice —
 *  now, and at the moment the ball passes his closest approach
 *  (t = projection * flightT) — and keeps the smaller distance. A defender
 *  running into the lane therefore closes it, and one running out of it does
 *  not scare the passer off a ball that is actually on. Only two samples are
 *  used: more would cost O(n*samples) every decision tick for a marginal gain,
 *  and taking the min keeps the estimate CONSERVATIVE (a marker already in the
 *  lane still counts). */
export function laneClearanceMoving(
  ax: number, az: number, bx: number, bz: number,
  players: readonly PlayerState[], team: number, flightT: number,
): number {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  let min = Infinity;
  const r = CONFIG.player.radius;
  for (const o of players) {
    if (o.team === team) continue;
    const t = len2 > 1e-6 ? clamp(((o.pos.x - ax) * dx + (o.pos.z - az) * dz) / len2, 0, 1) : 0;
    const px = ax + dx * t, pz = az + dz * t;
    let d = Math.hypot(o.pos.x - px, o.pos.z - pz) - r;
    const tt = t * flightT;
    if (tt > 1e-3) {
      const dMove = Math.hypot(o.pos.x + o.vel.x * tt - px, o.pos.z + o.vel.z * tt - pz) - r;
      if (dMove < d) d = dMove;
    }
    if (d < min) min = d;
  }
  return min;
}

/** Where a moving target will be after t seconds (clamped inside the pitch so
 *  a scorer never aims at a spot outside the walls). */
export function leadSpot(x: number, z: number, vx: number, vz: number, t: number): { x: number; z: number } {
  return {
    x: clamp(x + vx * t, -HALF_L + 1, HALF_L - 1),
    z: clamp(z + vz * t, -HALF_W + 1, HALF_W - 1),
  };
}

/** Where a shot would cross a goal plane. Runs the real stepBall with the
 *  real launch velocity (gameplay's shoot power/elevation model), so drag,
 *  gravity and bar/post contacts are all accounted for. Returns null when the
 *  simulated ball never reaches a goal plane inside maxTime (short, or it hit
 *  a wall/post first). marginZ/marginY are metres INSIDE the frame:
 *  positive = inside, negative = wide/over. */
export function predictShot(
  ball: BallState, ax: number, az: number, speed: number, elev: number, maxTime = 1.8,
): ShotCrossing | null {
  const sim = cloneBall(ball);
  const ce = Math.cos(elev);
  sim.vel.set(ax * speed * ce, speed * Math.sin(elev), az * speed * ce);
  sim.pos.x += ax * SHOT_MUZZLE_M;
  sim.pos.z += az * SHOT_MUZZLE_M;
  const gw2 = CONFIG.pitch.goalWidth / 2;
  const gh = CONFIG.pitch.goalHeight;
  const r = CONFIG.ball.radius;
  const steps = Math.round(maxTime / DT);
  for (let i = 0; i < steps; i++) {
    const prevX = sim.pos.x;
    stepBall(sim, DT);
    const t = (i + 1) * DT;
    let side: 1 | -1 | 0 = 0;
    if (prevX < HALF_L && sim.pos.x >= HALF_L) side = 1;
    else if (prevX > -HALF_L && sim.pos.x <= -HALF_L) side = -1;
    if (side === 0) continue;
    const marginZ = gw2 - Math.abs(sim.pos.z);
    const marginY = gh - (sim.pos.y - r);
    return { t, z: sim.pos.z, y: sim.pos.y, side, onTarget: marginZ > 0 && marginY > 0, marginZ, marginY };
  }
  return null;
}

/** Predicted crossing of a specific goal plane (defSign = own goal side), or null. */
export function goalPlanePrediction(ball: BallState, defSign: 1 | -1): GoalPlaneHit | null {
  const f = forecastBall(ball, 2.5, false);
  return f.goalPlane && f.goalPlane.side === defSign ? f.goalPlane : null;
}