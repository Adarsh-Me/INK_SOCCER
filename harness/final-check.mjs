import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=9', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(900);
await p.screenshot({ path: 'shots/qa/final-desktop-1280x720.png' });
const chk = await p.evaluate(() => ({
  touch: document.body.classList.contains('touch'),
  chips: window.__STRIKER__.abilityRects().length,
  lastBottom: Math.round(window.__STRIKER__.abilityRects().slice(-1)[0].y + window.__STRIKER__.abilityRects().slice(-1)[0].h),
  h: window.innerHeight,
}));
console.log(JSON.stringify(chk));
await b.close();
