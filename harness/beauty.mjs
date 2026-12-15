import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots/beauty', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
try {
  await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  await p.waitForTimeout(2500);
  // home menu
  await p.screenshot({ path: 'shots/beauty/01-menu-home.png', timeout: 120000 });
  // kit showcase
  await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
  await p.waitForTimeout(2200);
  await p.screenshot({ path: 'shots/beauty/02-kit-showcase.png', timeout: 120000 });
  // back to play
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.setPhase('play');
    for (let i = 0; i < 100; i++) S.simulate(0.016);
  });
  await p.waitForTimeout(600);
  await p.screenshot({ path: 'shots/beauty/03-chase.png', timeout: 120000 });
  const info = await p.evaluate(() => window.__STRIKER__.stats());
  console.log(JSON.stringify({ phase: info.phase, draws: info.draws, tris: info.tris, fps: info.fps, errs }));
} catch (e) {
  console.log('FAIL', String(e).slice(0, 200), JSON.stringify(errs));
}
await b.close();
