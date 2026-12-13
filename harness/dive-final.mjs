import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots/final', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(500);

// dive right, capture the arc
const frames = [];
for (const u of [0.18, 0.40, 0.62]) {
  const st = await p.evaluate((target) => {
    const S = window.__STRIKER__;
    S.reset(); S.setPhase('play'); S.clearControls();
    S.setCameraPreset('broadcast');
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
    S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
    S.simulate(0.08);
    S.setControls({ tackle: true });            // E = dive right
    S.simulate(0.05); S.setControls({});
    S.simulate(0.72 * target);
    S.setPaused(true);
    const s = S.stats().players[1];
    return { diveT: +s.diveT.toFixed(2), z: +s.z.toFixed(2) };
  }, u);
  await p.waitForTimeout(120);
  const path = `shots/final/diveR_u${u.toFixed(2)}.png`;
  await p.screenshot({ path });
  frames.push({ u, path, ...st });
  await p.evaluate(() => window.__STRIKER__.setPaused(false));
}
console.log(JSON.stringify(frames));
await b.close();
