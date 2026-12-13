import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
for (const [w,h] of [[907,510],[1280,720],[800,450],[1080,607]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.goto('http://127.0.0.1:5173/?seed=9', { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  await p.evaluate(() => window.__STRIKER__.setPhase('play'));
  await p.waitForTimeout(400);
  const r = await p.evaluate(() => {
    const rects = window.__STRIKER__.abilityRects();
    const last = rects[rects.length - 1];
    return { n: rects.length, firstY: Math.round(rects[0].y), lastBottom: Math.round(last.y + last.h), viewportH: window.innerHeight, firstX: Math.round(rects[0].x), right: Math.round(rects[0].x + rects[0].w) };
  });
  console.log(w + 'x' + h, JSON.stringify(r));
  await p.close();
}
await b.close();
