/**
 * BallPrediction — forecasts by CLONE-STEPPING the authoritative stepBall at
 * the fixed 120 Hz timestep. Because the predictor runs the identical
 * integrator and analytic contacts (drag, bounces, posts/bar, walls, net),
 * forecasts match the real ball exactly for loose balls. Owned balls are not
 * forecastable from ball state alone (dribble glue); predict from carrier
 * state instead.
 */
import * as THREE from 'three';
import { CONFIG, HALF_L } from '../core/config';
import { stepBall } from '../soccer/physics';
import type { BallState } from '../core/types';

const DT = 1 / 120;

export interface GoalPlaneHit { t: number; z: number; y: number; side: 1 | -1; onTarget: boolean }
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

/** Earliest point reachable by a player at from moving at speed (0.6 m ankle grace). */
export function interceptPoint(ball: BallState, from: THREE.Vector3, speed: number): { x: number; z: number; t: number } {
  const sim = cloneBall(ball);
  let best = { x: ball.pos.x, z: ball.pos.z, t: 0 };
  const steps = Math.round(3 / DT);
  for (let i = 0; i < steps; i++) {
    stepBall(sim, DT);
    const t = (i + 1) * DT;
    best = { x: sim.pos.x, z: sim.pos.z, t };
    const d = Math.hypot(sim.pos.x - from.x, sim.pos.z - from.z);
    if (d <= speed * t + 0.6) return best;
    if (sim.pos.y <= CONFIG.ball.radius + 0.01 && sim.vel.length() < 0.15) break;
  }
  return best;
}

/** Predicted crossing of a specific goal plane (defSign = own goal side), or null. */
export function goalPlanePrediction(ball: BallState, defSign: 1 | -1): GoalPlaneHit | null {
  const f = forecastBall(ball, 2.5, false);
  return f.goalPlane && f.goalPlane.side === defSign ? f.goalPlane : null;
}