import { readFileSync, writeFileSync } from 'node:fs';
const sp = process.argv[2];
const spec = JSON.parse(readFileSync(sp, 'utf8'));
const byId = {}; for (const c of spec.componentTree) byId[c.id] = c;
const ZERO = ['torso','collar','head','hair','ear-l','ear-r','eye-l','eye-r','brow-l','brow-r','nose','mouth','shoulder-l','shoulder-r','hand-l','hand-r','hip-l','hip-r','knee-l','knee-r','ankle-l','ankle-r'];
for (const id of ZERO) { const c = byId[id]; const p = c.transform.position; const r = Math.max(0.01, Math.min(c.dimensions.width, c.dimensions.height, c.dimensions.depth) / 2); c.attachment = { parentSocket: c.parent + '-socket', localStart: p, localEnd: p, contactType: 'socket-overlap', baseRadius: r, endRadius: r, embedDepth: 0.02, gapTolerance: 0.01, evidenceRefs: ['full-object'] }; }
writeFileSync(sp, JSON.stringify(spec, null, 2));
console.log('patch3 done');
