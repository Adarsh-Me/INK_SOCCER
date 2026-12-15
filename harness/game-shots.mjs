import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
await p.waitForTimeout(800);

// kick straight into a match, let the AI play, then freeze for clean shots
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.simulate(6);
});
await p.waitForTimeout(400);
await p.screenshot({ path: 'shots/game/play-chase.png' });

await p.evaluate(() => { const S = window.__STRIKER__; S.setCameraPreset('broadcast'); S.simulate(1.2); });
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/game/play-broadcast.png' });

await p.evaluate(() => { const S = window.__STRIKER__; S.setCameraPreset('topdown'); S.simulate(0.6); });
await p.waitForTimeout(300);
await p.screenshot({ path: 'shots/game/play-topdown.png' });
console.log('captured');
await b.close();
