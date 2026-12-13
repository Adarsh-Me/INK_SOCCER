import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const rows = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, 0, 0, Math.PI / 2);
  S.setControls({ tackle: true }); S.simulate(0.02); S.setControls({});
  const out = [];
  for (let i = 0; i < 10; i++) { S.simulate(0.1); const s = S.stats().players[0]; out.push({ t: +((i+1)*0.1).toFixed(1), cd: s.slideCd, slide: s.slide }); }
  return out;
});
console.log('t  slideCd  slide');
for (const r of rows) console.log(String(r.t).padStart(3), String(r.cd).padStart(7), String(r.slide).padStart(6));
await b.close();
