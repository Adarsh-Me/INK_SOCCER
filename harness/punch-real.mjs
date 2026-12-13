import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(600);

const trial = async (placeAttacker) => {
  await p.waitForFunction(() => { const s = window.__STRIKER__.stats().players[1]; return s.jumpT > 1.2 && s.diveT > 1.2; }, null, { timeout: 8000 });
  await p.evaluate((place) => {
    const S = window.__STRIKER__;
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
    S.teleportPlayer(6, place ? -66.2 : 40, place ? 0 : 30, -Math.PI / 2);
  }, placeAttacker);
  await p.waitForTimeout(180);
  await p.mouse.move(450, 300);
  await p.mouse.down({ button: 'left' });
  await p.waitForTimeout(90);
  await p.mouse.up({ button: 'left' });
  await p.waitForTimeout(350);
  const s = await p.evaluate(() => { const q = window.__STRIKER__.stats(); return { diveT: +q.players[1].diveT.toFixed(2), z: +q.players[1].z.toFixed(2), stun6: +(q.players[6].stunTimer ?? 0).toFixed(2) }; });
  return { placeAttacker, ...s };
};
console.log(JSON.stringify({ punchCase: await trial(true), emptyCase: await trial(false) }));
await b.close();
