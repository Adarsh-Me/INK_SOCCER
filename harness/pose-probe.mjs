import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1100, height: 700 } });
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(550, 350);
await p.waitForTimeout(300);
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
const rows = [];
const t0 = Date.now();
while (Date.now() - t0 < 8000) {
  rows.push(await p.evaluate(() => {
    const S = window.__STRIKER__;
    return { t: +S.stats().time.toFixed(1), y: S.pelvisY()[0], knock: S.rigWeights(0)?.knock, pose: S.rigPose(0) };
  }));
  await p.waitForTimeout(100);
}
const bad = rows.filter(r => r.y !== null && r.y < 0.5).slice(0, 3);
const good = rows.filter(r => r.y !== null && r.y > 0.7).slice(0, 1);
console.log(JSON.stringify({ bad, good }, null, 1));
await b.close();
