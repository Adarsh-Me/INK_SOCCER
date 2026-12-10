/**
 * TeamAI — formation anchors + per-team chaser lease for the AI bots.
 *
 * Anchors are home spots (kickoff positions in soccer/match.ts) shifted
 * toward the ball, so the team shape slides with play instead of the bots
 * pinning to fixed points. The chaser lease stops the old behaviour of
 * re-picking the nearest outfielder every step (which oscillated between
 * teammates near the ball): a holder keeps the role for 1.2 s unless a
 * teammate is more than 2.5 m closer to the ball, or the lease expires /
 * the holder is stunned.
 *
 * Pure + deterministic: no Math.random, no clock reads (t is supplied by
 * the caller). The returned TeamPlan and its anchors Map are reused across
 * calls (cleared + refilled in plan) so the fixed step allocates nothing
 * after warm-up; callers must not retain a plan across the next plan().
 */
import { HALF_L } from '../core/config';
import { clamp } from '../core/mathx';
import type { BallState, PlayerState, TeamId } from '../core/types';

export interface TeamPlan {
  anchors: Map<number, { x: number; z: number }>;
  chaserByTeam: [number, number];   // playerId of lease-holder chaser per team (0=blue,1=red), -1 if none
  presserByTeam: [number, number];  // second outfielder (cover/second press)
}

const TEAMS: readonly TeamId[] = [0, 1];
const LEASE_SECONDS = 1.2;
const SWITCH_MARGIN_M = 2.5;

// Home (kickoff) spots by player id - mirror of soccer/match.ts; GK rows overridden below.
const HOME_X: readonly number[] = [-12, -68.4, -28, 68.4, 12, 28];
const HOME_Z: readonly number[] = [0, 0, -14, 0, 5, 14];

interface LeaseState {
  holderId: number;
  leaseUntil: number;
}

function distToBall(p: PlayerState, bx: number, bz: number): number {
  const dx = p.pos.x - bx;
  const dz = p.pos.z - bz;
  return Math.sqrt(dx * dx + dz * dz);
}

function isEligible(p: PlayerState, team: TeamId): boolean {
  return p.team === team && p.role !== 'gk' && p.role !== 'player';
}

export class TeamAI {
  private readonly anchors = new Map<number, { x: number; z: number }>();
  private readonly anchorObjs = new Map<number, { x: number; z: number }>();
  private readonly lease: [LeaseState, LeaseState] = [
    { holderId: -1, leaseUntil: -Infinity },
    { holderId: -1, leaseUntil: -Infinity },
  ];
  private readonly planResult: TeamPlan = {
    anchors: this.anchors,
    chaserByTeam: [-1, -1],
    presserByTeam: [-1, -1],
  };

  plan(players: PlayerState[], ball: BallState, t: number): TeamPlan {
    const bx = ball.pos.x;
    const bz = ball.pos.z;

    // Formation anchors: one entry for every player id.
    this.anchors.clear();
    for (const p of players) {
      let ax: number;
      let az: number;
      if (p.role === 'gk') {
        const defX = p.team === 0 ? -HALF_L : HALF_L;
        ax = defX + (p.team === 0 ? 0.9 : -0.9);
        az = clamp(bz * 0.5, -3, 3);
      } else {
        // Unknown ids (should not happen in 3v3) fall back to current pos as home.
        const hx = HOME_X[p.id] ?? p.pos.x;
        const hz = HOME_Z[p.id] ?? p.pos.z;
        ax = clamp(hx + bx * 0.25, -32, 32);
        az = clamp(hz + bz * 0.2, -19, 19);
      }
      let a = this.anchorObjs.get(p.id);
      if (!a) {
        a = { x: ax, z: az };
        this.anchorObjs.set(p.id, a);
      } else {
        a.x = ax;
        a.z = az;
      }
      this.anchors.set(p.id, a);
    }

    // Chaser lease (hysteresis) + second presser, per team.
    for (const team of TEAMS) {
      const state = this.lease[team];

      let holder: PlayerState | null = null;
      if (state.holderId >= 0) {
        for (const p of players) {
          if (p.id === state.holderId) { holder = p; break; }
        }
      }
      const holderValid =
        holder !== null && isEligible(holder, team) && holder.stunTimer <= 0;

      let chaserId = -1;
      if (holder !== null && holderValid && t < state.leaseUntil) {
        // Keep the lease unless a teammate is >2.5 m closer to the ball.
        const holderDist = distToBall(holder, bx, bz);
        let challenger: PlayerState | null = null;
        let challengerDist = Infinity;
        for (const p of players) {
          if (p.id === holder.id || !isEligible(p, team) || p.stunTimer > 0) continue;
          const d = distToBall(p, bx, bz);
          if (d < challengerDist) { challengerDist = d; challenger = p; }
        }
        if (challenger !== null && holderDist - challengerDist > SWITCH_MARGIN_M) {
          state.holderId = challenger.id;
          state.leaseUntil = t + LEASE_SECONDS;
          chaserId = challenger.id;
        } else {
          chaserId = holder.id;
        }
      } else {
        // Lease expired or holder missing/stunned/ineligible: nearest eligible
        // wins a fresh 1.2 s lease. Stunned skipped while a non-stunned mate
        // exists; if everyone is stunned, nearest any eligible.
        let best: PlayerState | null = null;
        let bestDist = Infinity;
        let bestAny: PlayerState | null = null;
        let bestAnyDist = Infinity;
        for (const p of players) {
          if (!isEligible(p, team)) continue;
          const d = distToBall(p, bx, bz);
          if (d < bestAnyDist) { bestAnyDist = d; bestAny = p; }
          if (p.stunTimer <= 0 && d < bestDist) { bestDist = d; best = p; }
        }
        const chosen = best ?? bestAny;
        if (chosen !== null) {
          state.holderId = chosen.id;
          state.leaseUntil = t + LEASE_SECONDS;
          chaserId = chosen.id;
        } else {
          state.holderId = -1;
          state.leaseUntil = -Infinity;
          chaserId = -1;
        }
      }
      this.planResult.chaserByTeam[team] = chaserId;

      // Presser: nearest eligible (non-stunned preferred) who is not the chaser.
      let presser: PlayerState | null = null;
      let presserDist = Infinity;
      let presserAny: PlayerState | null = null;
      let presserAnyDist = Infinity;
      for (const p of players) {
        if (p.id === chaserId || !isEligible(p, team)) continue;
        const d = distToBall(p, bx, bz);
        if (d < presserAnyDist) { presserAnyDist = d; presserAny = p; }
        if (p.stunTimer <= 0 && d < presserDist) { presserDist = d; presser = p; }
      }
      this.planResult.presserByTeam[team] = (presser ?? presserAny)?.id ?? -1;
    }

    return this.planResult;
  }
}
