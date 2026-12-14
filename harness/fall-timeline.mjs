import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(450, 300);
await p.waitForTimeout(400);
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
const rows = [];
const t0 = Date.now();
while (Date.now() - t0 < 25000) {
  const s = await p.evaluate(() => {
    const S = window.__STRIKER__; const st = S.stats();
    return { t: Math.round(st.time), phase: st.phase,
      stuns: st.players.map(pl => +pl.stun.toFixed(2)),
      slides: st.players.map(pl => +pl.slide.toFixed(2)),
      ys: S.pelvisY().map(y => y === null ? null : +y.toFixed(2)) };
  });
  rows.push(s);
  await p.waitForTimeout(100);
}
// print only the interesting frames: 2+ stunned or 2+ low pelvis
const interesting = rows.filter(r => r.stuns.filter(s => s > 0).length >= 2 || r.ys.filter(y => y !== null && y < 0.5).length >= 2);
console.log(JSON.stringify({ total: rows.length, interesting: interesting.slice(0, 12) }, null, 1));
await b.close();
