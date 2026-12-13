import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
for (const [w,h] of [[800,450],[907,510],[1280,720],[821,462]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.goto('http://127.0.0.1:5173/?seed=9', { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  await p.evaluate(() => window.__STRIKER__.setPhase('play'));
  await p.waitForTimeout(700);
  await p.screenshot({ path: `shots/qa/fixed-play-${w}x${h}.png` });
  console.log('shot', w + 'x' + h);
  await p.close();
}
await b.close();
