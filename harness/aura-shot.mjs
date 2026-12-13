import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const base = 'http://127.0.0.1:5173';
const out = 'shots/v4-aura';
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
p.on('pageerror', e => console.log('PAGEERROR', String(e).slice(0,200)));
await p.goto(base + '/?seed=2247&phase=play', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(300);
for (const t of [0.10, 0.55, 1.05]) {
  await p.evaluate((t) => {
    const S = window.__STRIKER__;
    S.setPaused(false);
    S.setPhase('play'); S.clearControls();
    S.teleportPlayer(0, -8, 0, Math.PI / 2); S.giveBall(0);
    S.setCameraPreset('chase');
    S.setControls({ moveX: 0.5, moveZ: 0, dribble: true });
    S.simulate(t);
    S.setPaused(true);
  }, t);
  await p.waitForTimeout(120);
  await p.screenshot({ path: `${out}/aura_${t.toFixed(2)}.png` });
  const st = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { shield:+s.players[0].shieldT.toFixed(2), draws:s.draws, speed:s.players[0].speed }; });
  console.log('shot', t, JSON.stringify(st));
}
await b.close();
