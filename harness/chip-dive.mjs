import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(500);
const waitGround = () => p.waitForFunction(() => { const s = window.__STRIKER__.stats().players[1]; return s.jumpT > 1.2 && s.diveT > 1.2; }, null, { timeout: 8000 });
await waitGround();
await p.evaluate(() => window.__STRIKER__.teleportPlayer(1, -67.5, 0, Math.PI / 2));
await p.waitForTimeout(150);
// click the DIVE R chip: it must face right AND launch
const rects = await p.evaluate(() => {
  const s = Math.max(0.62, Math.min(1.6, window.innerHeight / 810));
  const w = 122 * s, h = 30 * s, gap = 6 * s, skew = 8 * s;
  const x = window.innerWidth - 18 * s - w - skew;
  const y0 = window.innerHeight - 14 * s - (5 * h + 4 * gap);
  return { diveR: { x: x + w / 2, y: y0 + 4 * (h + gap) + h / 2 } };
});
await p.keyboard.press('Space');
await p.waitForFunction(() => window.__STRIKER__.stats().players[1].jumpT < 0.5, null, { timeout: 3000 });
await p.mouse.click(rects.diveR.x, rects.diveR.y);
await p.waitForTimeout(400);
const s = await p.evaluate(() => { const q = window.__STRIKER__.stats().players[1]; return { diveT: +q.diveT.toFixed(2), z: +q.z.toFixed(2) }; });
console.log(JSON.stringify(s));
await b.close();
