import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
await p.waitForTimeout(700);
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
for (let i = 0; i < 6; i++) {
  await p.waitForTimeout(950);
  await p.screenshot({ path: `shots/game/turn-${i}.png`, clip: { x: 0, y: 90, width: 700, height: 560 } });
}
console.log('ok');
await b.close();
