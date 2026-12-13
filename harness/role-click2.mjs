import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=21', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.waitForTimeout(800);
const state = () => p.evaluate(() => ({
  phase: window.__STRIKER__.stats().phase,
  chips: window.__STRIKER__.abilityRects().length,   // 8 = striker, 5 = keeper
  labels: window.__STRIKER__.abilityRects().map(r => r.action).join(','),
}));
const out = [];
out.push({ step: 'menu default', ...(await state()) });
// click the GOALKEEPER chip (right side of the picker row)
await p.mouse.click(742, 438);
await p.waitForTimeout(1200);
out.push({ step: 'after clicking GOALKEEPER chip', ...(await state()) });
// back to menu, click the STRIKER chip
await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
await p.waitForTimeout(900);
await p.mouse.click(478, 438);
await p.waitForTimeout(1200);
out.push({ step: 'after clicking STRIKER chip', ...(await state()) });
// hover cursor over the chip
await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
await p.waitForTimeout(800);
await p.mouse.move(742, 438);
await p.waitForTimeout(200);
const cursorOnChip = await p.evaluate(() => document.body.style.cursor);
await p.mouse.move(120, 640);
await p.waitForTimeout(200);
const cursorOff = await p.evaluate(() => document.body.style.cursor);
console.log(JSON.stringify({ out, cursorOnChip, cursorOff }, null, 1));
await b.close();
