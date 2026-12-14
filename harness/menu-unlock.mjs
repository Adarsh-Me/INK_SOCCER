import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.removeItem('ink.progress.v1'));
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
// press S on the menu = start the season run (the real shortcut)
await p.keyboard.press('KeyS');
await p.waitForTimeout(1000);
const started = await p.evaluate(() => window.__STRIKER__.stats().phase);
await p.evaluate(() => { window.__STRIKER__.setScore(3, 0); window.__STRIKER__.setPhase('finished'); });
await p.waitForTimeout(1500);
const res = await p.evaluate(() => ({
  ribbon: document.querySelector('.im-score .im-pill')?.textContent ?? null,
  title: document.querySelector('.im-score .ft')?.textContent ?? null,
  seasonWins: window.__STRIKER__.menu.model().season.wins,
  frostUnlocked: window.__STRIKER__.menu.model().kits.find(k => k.id === 'frost')?.unlocked,
}));
await p.screenshot({ path: 'shots/menu/11-unlock.png' });
console.log(JSON.stringify({ started, ...res }, null, 1));
await b.close();
