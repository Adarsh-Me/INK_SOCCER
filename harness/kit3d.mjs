import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.removeItem('ink.progress.v1'));
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
// into the match, camera behind the human (blue kit)
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(1600);
await p.screenshot({ path: 'shots/menu/kit3d-before.png' });
// paint the shirt bright red through the locker
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(600);
await p.evaluate(() => {
  const sec = [...document.querySelectorAll('.im-section')].find(s => s.textContent.includes('COLOUR'));
  const sw = sec?.querySelectorAll('.im-swatch-btn');
  sw?.[22]?.click();
});
await p.waitForTimeout(600);
await p.evaluate(() => { window.__STRIKER__.menu.close(); window.__STRIKER__.setPhase('play'); });
await p.waitForTimeout(1800);
await p.screenshot({ path: 'shots/menu/kit3d-after.png' });
console.log(JSON.stringify({ kit: await p.evaluate(() => window.__STRIKER__.stats().kit) }));
await b.close();
