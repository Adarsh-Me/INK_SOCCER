import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 140)));
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.waitForTimeout(1500);
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.menu.close(); S.setPhase('play');
  for (let i = 0; i < 90; i++) S.simulate(0.016);
  S.setCameraPreset('broadcast');
  for (let i = 0; i < 110; i++) S.simulate(0.016);
});
await p.waitForTimeout(500);
await p.screenshot({ path: 'shots/beauty/04-broadcast.png', timeout: 120000 });
console.log(JSON.stringify({ errs }));
await b.close();
