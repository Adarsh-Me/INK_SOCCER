import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=31', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
// discover bone names through the rig of player 0 by probing candidates
const names = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const candidates = ['Hips','hips','Pelvis','pelvis','Spine','spine','Root','root','Head','head','LeftUpLeg','UpperLeg_L','mixamorigHips'];
  const found = {};
  for (const c of candidates) found[c] = !!S.rigProbe?.(c);
  return found;
});
console.log('rigProbe available:', JSON.stringify(names));
await b.close();
