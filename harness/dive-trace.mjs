import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const rows = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.reset(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.10);
  S.setControls({ tackle: true }); S.simulate(0.05); S.setControls({});
  const out = [];
  for (let i = 0; i < 16; i++) {
    S.simulate(0.05);
    const s = S.stats().players[1];
    out.push({ t: +((i + 1) * 0.05).toFixed(2), z: +s.z.toFixed(2), vz: +(s.vz ?? 0).toFixed(2), diveT: +s.diveT.toFixed(2) });
  }
  return out;
});
console.log('t     z     vz   diveT');
for (const r of rows) console.log(String(r.t).padStart(4), String(r.z).padStart(6), String(r.vz).padStart(6), String(r.diveT).padStart(6));
await b.close();
