import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader'] });
for (const [w, h] of [[1920, 1080], [1280, 720], [390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: w < 500, isMobile: w < 500 });
  const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.setPhase('play');
    for (let i = 0; i < 30; i++) S.simulate(0.016);
  });
  await p.waitForTimeout(400);
  const r = await p.evaluate(() => {
    const el = document.getElementById('onboard');
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), hidden: el.classList.contains('hidden'), w: innerWidth, h: innerHeight };
  });
  console.log(w + 'x' + h, JSON.stringify(r));
  await p.screenshot({ path: `shots/qa/onboard-${w}x${h}.png`, timeout: 120000 });
  await ctx.close();
}
await b.close();
