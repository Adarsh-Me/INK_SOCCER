import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(600);

// 1) locked kit must be inert
const before = await p.evaluate(() => window.__STRIKER__.menu.model().equippedKitId);
await p.evaluate(() => {
  const tiles = [...document.querySelectorAll('.im-kit-tile')];
  const frost = tiles.find(t => t.textContent.includes('FROST'));
  frost?.click();
});
await p.waitForTimeout(400);
const afterLocked = await p.evaluate(() => window.__STRIKER__.menu.model().equippedKitId);

// 2) paint the shirt red (2nd row, 5th swatch = #e03131)
await p.evaluate(() => {
  const grid = [...document.querySelectorAll('.im-section')].find(s => s.textContent.includes('COLOUR'));
  const sw = grid?.querySelectorAll('.im-swatch-btn');
  sw?.[22]?.click();
});
await p.waitForTimeout(700);
await p.screenshot({ path: 'shots/menu/08-kit-red.png' });
const custom = await p.evaluate(() => {
  const m = window.__STRIKER__.menu.model();
  return m;
});

// 3) back to home, check the kit slot swatch picked up the tint
await p.evaluate(() => window.__STRIKER__.menu.open('home'));
await p.waitForTimeout(500);
await p.screenshot({ path: 'shots/menu/09-home-tinted.png' });

// 4) reset
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(400);
await p.evaluate(() => {
  const btn = [...document.querySelectorAll('.im-cta.ghost')].find(b => b.textContent.includes('RESET'));
  btn?.click();
});
await p.waitForTimeout(500);
const afterReset = await p.evaluate(() => window.__STRIKER__.menu.model().equippedKitId);

console.log(JSON.stringify({ before, afterLocked, afterReset, customKit: custom, errs: errs.slice(0,3) }, null, 1));
await b.close();
