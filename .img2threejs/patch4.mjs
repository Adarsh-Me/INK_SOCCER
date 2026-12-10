import { readFileSync, writeFileSync } from 'node:fs';
const sp = process.argv[2];
const spec = JSON.parse(readFileSync(sp, 'utf8'));
const byId = {}; for (const c of spec.componentTree) byId[c.id] = c;
const hair = byId['hair'];
hair.transform.position = [0, 0.085, -0.03];
hair.dimensions = { width: 0.225, height: 0.17, depth: 0.235, units: 'm', confidence: 0.75 };
hair.transform.scale = [0.225, 0.17, 0.235];
if (hair.attachment) { hair.attachment.localStart = [0, 0.085, -0.03]; hair.attachment.localEnd = [0, 0.085, -0.03]; }
writeFileSync(sp, JSON.stringify(spec, null, 2));
console.log('patch4 done');
