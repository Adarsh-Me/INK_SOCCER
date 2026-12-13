import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 300)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(400);

// click the DIVE L chip straight through the page (real pointer event)
const before = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { jumpT: +s.players[1].jumpT.toFixed(2), diveT: +s.players[1].diveT.toFixed(2) }; });
// jump first so the dive has an airborne keeper to act on
await p.keyboard.press('Space');
await p.waitForTimeout(90);
// chip geometry: right column, 5 rows, last two are DIVE L / DIVE R
const rects = await p.evaluate(() => {
  const c = document.getElementById('hud');
  const s = Math.max(0.62, Math.min(1.6, window.innerHeight / 810));
  const w = 122 * s, h = 30 * s, gap = 6 * s, skew = 8 * s;
  const x = window.innerWidth - 18 * s - w - skew;
  const y0 = window.innerHeight - 14 * s - (5 * h + 4 * gap);
  return { diveL: { x: x + w / 2, y: y0 + 3 * (h + gap) + h / 2 }, diveR: { x: x + w / 2, y: y0 + 4 * (h + gap) + h / 2 } };
});
await p.mouse.click(rects.diveL.x, rects.diveL.y);
await p.waitForTimeout(120);
const afterL = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { jumpT: +s.players[1].jumpT.toFixed(2), diveT: +s.players[1].diveT.toFixed(2), z: +s.players[1].z.toFixed(2) }; });
console.log(JSON.stringify({ before, rects: { l: rects.diveL, r: rects.diveR }, afterClickDiveL: afterL }));
await b.close();
