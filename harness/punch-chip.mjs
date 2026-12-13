import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(600);
await p.waitForFunction(() => { const s = window.__STRIKER__.stats().players[1]; return s.jumpT > 1.2 && s.diveT > 1.2; }, null, { timeout: 8000 });
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.teleportPlayer(4, -66.0, 0, -Math.PI / 2);
});
await p.waitForTimeout(200);
// click the PUNCH chip (top row of the keeper column)
const rect = await p.evaluate(() => {
  const s = Math.max(0.62, Math.min(1.6, window.innerHeight / 810));
  const w = 122 * s, h = 30 * s, skew = 8 * s;
  const x = window.innerWidth - 18 * s - w - skew;
  const y0 = window.innerHeight - 14 * s - (5 * h + 4 * 6 * s);
  return { x: x + w / 2, y: y0 + h / 2 };
});
await p.mouse.click(rect.x, rect.y);
await p.waitForTimeout(250);
const s = await p.evaluate(() => { const q = window.__STRIKER__.stats(); return { stun4: +(q.players[4].stunTimer ?? 0).toFixed(2), diveT: +q.players[1].diveT.toFixed(2), z: +q.players[1].z.toFixed(2) }; });
console.log(JSON.stringify({ chipPunch: s, rect }));
await b.close();
