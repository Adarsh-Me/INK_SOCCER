// throwaway: patch the snapshot copy in %TEMP%\soccer-before back to the
// PRE-CHANGE AI behaviour (same code paths, old numbers) so the eval script can
// measure before/after on the exact same frozen copy of the game.
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: node _oldmode.mjs <copyRoot>');

const edits = {
  'src/ai/TeamAI.ts': [
    ['const SUPPORT_AHEAD_M = 13;', 'const SUPPORT_AHEAD_M = 12;'],
    ['const SUPPORT_LANE_Z = 16;', 'const SUPPORT_LANE_Z = 14;'],
    ['const SUPPORT_TRACK_Z = 0.3;', 'const SUPPORT_TRACK_Z = 0.25;'],
    ['const SUPPORT_MIN_SEP_M = 12;', 'const SUPPORT_MIN_SEP_M = 9;'],
    ['const SUPPORT_STRIKER_SEP_M = 14;', 'const SUPPORT_STRIKER_SEP_M = 9;'],
    ['const SUPPORT_GOAL_GAP_M = 16;', 'const SUPPORT_GOAL_GAP_M = -4000;'],
    ['const OUTLET_AHEAD_M = 8;', 'const OUTLET_AHEAD_M = 6;'],
    ['const COVER_FRAC = 0.55;', 'const COVER_FRAC = 0.5;'],
    ['const COVER_TRACK_Z = 0.45;', 'const COVER_TRACK_Z = 0.55;'],
    ['const COVER_MAX_Z = 14;', 'const COVER_MAX_Z = 4000;'],
    ['const STRIKER_AHEAD_M = 18;', 'const STRIKER_AHEAD_M = 16;'],
    ['const STRIKER_BACK_AHEAD_M = 10;', 'const STRIKER_BACK_AHEAD_M = 8;'],
    ['const STRIKER_HOLD_F_M = 48;', 'const STRIKER_HOLD_F_M = -4000;'],
    ['const STRIKER_MAX_AHEAD_M = 34;', 'const STRIKER_MAX_AHEAD_M = 4000;'],
    ['const STRIKER_GOAL_GAP_M = 10;', 'const STRIKER_GOAL_GAP_M = -4000;'],
  ],
  'src/soccer/ai.ts': [
    ['const PASS_FWD_W = 4.0;', 'const PASS_FWD_W = 3.0;'],
    ['const PASS_FWD_SCALE = 32;', 'const PASS_FWD_SCALE = 40;'],
    ['const GIVE_GO_WINDOW = 1.1;', 'const GIVE_GO_WINDOW = 0;'],
    ['const GIVE_GO_RETURN_BONUS = 2.5;', 'const GIVE_GO_RETURN_BONUS = 0;'],
    ['const dist = Math.hypot(q.pos.x - ball.pos.x, q.pos.z - ball.pos.z);\n    if (dist < PASS_MIN_DIST',
      'const dist = Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z);\n    if (dist < PASS_MIN_DIST'],
    ['const progress = (q.pos.x - ball.pos.x) * s;\n    // Backward-safe rule',
      'const progress = (q.pos.x - p.pos.x) * s;\n    // Backward-safe rule'],
    ['const flightT = launch.flightT;', 'const flightT = dist / CONFIG.kick.passSpeed;'],
    ['const lane = laneClearanceMoving(ball.pos.x, ball.pos.z, lead.x, lead.z, players, p.team, flightT);',
      'const lane = laneClearance(ball.pos.x, ball.pos.z, lead.x, lead.z, players, p.team);'],
    ['Math.max(PASS_OPEN_LEAD_T, launch.leadT)', 'PASS_OPEN_LEAD_T'],
    ['if (opt.ownBox) {', 'if (opt.ownBox && false) {'],
    ['const threshold = PASS_THRESHOLD_PRESSED\n            + (PASS_THRESHOLD_OPEN - PASS_THRESHOLD_PRESSED) * Math.pow(1 - clamp01(pressure), PASS_THRESHOLD_CURVE)',
      'const threshold = PASS_THRESHOLD_OPEN\n            + (PASS_THRESHOLD_PRESSED - PASS_THRESHOLD_OPEN) * pressure'],
  ],
};

for (const [rel, list] of Object.entries(edits)) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of list) {
    const n = text.split(from).length - 1;
    if (n !== 1) throw new Error(`${rel}: expected 1 match, got ${n} for ${JSON.stringify(from.slice(0, 60))}`);
    text = text.replace(from, to);
  }
  fs.writeFileSync(file, text);
  console.log('patched', rel, list.length, 'replacements');
}
