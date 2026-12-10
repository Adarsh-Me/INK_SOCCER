import { readFileSync, writeFileSync } from 'node:fs';
const sp = process.argv[2];
const spec = JSON.parse(readFileSync(sp, 'utf8'));
const byId = {}; for (const c of spec.componentTree) byId[c.id] = c;
function ep(parent, sx, sy, sz, ex, ey, ez, br, er) { return { parentSocket: parent + '-socket', localStart: [sx, sy, sz], localEnd: [ex, ey, ez], contactType: 'socket-overlap', baseRadius: br, endRadius: er, embedDepth: 0.02, gapTolerance: 0.01, evidenceRefs: ['full-object'] }; }
function set(id, patch) { Object.assign(byId[id], patch); }
function att(id, value) { byId[id].attachment = value; }
function pos(id, p) { byId[id].transform.position = p; }
set('root', {}); byId['root'].dimensions = { width: 0.01, height: 0.01, depth: 0.01, units: 'm', confidence: 0.75 }; byId['root'].transform.scale = [0.01, 0.01, 0.01]; pos('root', [0, 0, 0]); att('root', null);
byId['torso'].primitive = 'capsule'; pos('torso', [0, 0.30, 0]); att('torso', null);
byId['torso'].geometryDescriptor.topologyIntent = 'stylized smooth capsule torso, flattened in z (waist-to-shoulder mass)';
pos('collar', [0, 0.28, 0]); att('collar', null);
att('neck', ep('torso', 0, 0.24, 0, 0, 0.36, 0, 0.055, 0.05)); pos('neck', [0, 0.24, 0]);
pos('head', [0, 0.18, 0]); att('head', null);
for (const id of ['hair','ear-l','ear-r','eye-l','eye-r','brow-l','brow-r','nose','mouth','hand-l','hand-r','hip-l','hip-r','knee-l','knee-r','ankle-l','ankle-r']) att(id, null);
pos('shoulder-l', [0.205, 0.20, 0]); pos('shoulder-r', [-0.205, 0.20, 0]); att('shoulder-l', null); att('shoulder-r', null);
att('upper-arm-l', ep('shoulder-l', 0, 0, 0, 0, -0.30, 0, 0.056, 0.047)); pos('upper-arm-l', [0, 0, 0]);
att('upper-arm-r', ep('shoulder-r', 0, 0, 0, 0, -0.30, 0, 0.056, 0.047)); pos('upper-arm-r', [0, 0, 0]);
att('forearm-l', ep('upper-arm-l', 0, -0.30, 0, 0, -0.58, 0, 0.047, 0.04)); pos('forearm-l', [0, -0.30, 0]);
att('forearm-r', ep('upper-arm-r', 0, -0.30, 0, 0, -0.58, 0, 0.047, 0.04)); pos('forearm-r', [0, -0.30, 0]);
pos('hand-l', [0, -0.34, 0.005]); pos('hand-r', [0, -0.34, 0.005]);
att('thigh-l', ep('hip-l', 0, 0, 0, 0, -0.42, 0, 0.082, 0.06)); pos('thigh-l', [0, 0, 0]);
att('thigh-r', ep('hip-r', 0, 0, 0, 0, -0.42, 0, 0.082, 0.06)); pos('thigh-r', [0, 0, 0]);
pos('knee-l', [0, -0.42, 0]); pos('knee-r', [0, -0.42, 0]);
att('shin-l', ep('knee-l', 0, 0, 0, 0, -0.40, 0, 0.058, 0.045)); pos('shin-l', [0, 0, 0]);
att('shin-r', ep('knee-r', 0, 0, 0, 0, -0.40, 0, 0.058, 0.045)); pos('shin-r', [0, 0, 0]);
pos('ankle-l', [0, -0.40, 0]); pos('ankle-r', [0, -0.40, 0]);
att('foot-l', ep('ankle-l', 0, 0, 0, 0, -0.03, 0.22, 0.052, 0.042)); pos('foot-l', [0, 0, 0]);
att('foot-r', ep('ankle-r', 0, 0, 0, 0, -0.03, 0.22, 0.052, 0.042)); pos('foot-r', [0, 0, 0]);
writeFileSync(sp, JSON.stringify(spec, null, 2));
console.log('spec v2 patched');
