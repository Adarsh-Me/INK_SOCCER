import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
p.on('console', m => { if (m.text().includes('punch')) console.log(m.text()); });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const r = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.teleportPlayer(6, -66.1, 0, -Math.PI / 2);
  S.setControls({ kickReleased: true, kickHeld: true });
  S.simulate(0.02);
  S.setControls({ kickReleased: false, kickHeld: false });
  const a = S.stats();
  S.simulate(0.2);
  const b2 = S.stats();
  return { t6: a.players[6].team, t1: a.players[1].team, p1: [a.players[1].x.toFixed(1), a.players[1].z.toFixed(1)], p6: [a.players[6].x.toFixed(1), a.players[6].z.toFixed(1)], stunNow: +(a.players[6].stunTimer ?? 0).toFixed(2), stunAfter: +(b2.players[6].stunTimer ?? 0).toFixed(2),
           d: +Math.hypot(a.players[6].x - a.players[1].x, a.players[6].z - a.players[1].z).toFixed(2) };
});
console.log('RESULT', JSON.stringify(r));
await b.close();
