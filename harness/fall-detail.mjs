import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(450, 300);
await p.waitForTimeout(400);
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
const hits = [];
const t0 = Date.now();
while (Date.now() - t0 < 70000 && hits.length < 3) {
  const s = await p.evaluate(() => {
    const S = window.__STRIKER__;
    const ys = S.pelvisY();
    const low = ys.filter(y => y !== null && y < 0.5).length;
    if (low < 3) return null;
    const st = S.stats();
    return {
      ys, phase: st.phase, time: Math.round(st.time),
      players: st.players.map(pl => ({ id: pl.id, slide: pl.slide, stun: pl.stun, jumpT: pl.jumpT, diveT: pl.diveT, shieldT: pl.shieldT, speed: pl.speed })),
    };
  });
  if (s) hits.push(s);
  await p.waitForTimeout(120);
}
console.log(JSON.stringify(hits, null, 1).slice(0, 3000));
await b.close();
