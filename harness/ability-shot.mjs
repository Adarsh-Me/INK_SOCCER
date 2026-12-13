import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
const base = 'http://127.0.0.1:5173';
const out = 'shots/abilities';
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2 });
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });

const grab = async (name) => {
  const url = await p.evaluate(() => document.getElementById('hud').toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  console.log('saved', name);
};

await p.evaluate(() => { const S = window.__STRIKER__; S.setPaused(false); S.setPhase('play'); S.giveBall(0); S.simulate(0.3); S.release(); });
await p.waitForTimeout(200);
await grab('hud-ready');

const state = await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setControls({ moveX: 1, moveZ: 0, sprint: true });
  for (let i = 0; i < 90; i++) S.simulate(0.05);      // drain most of the stamina
  S.setControls({ moveX: 0, moveZ: 0, sprint: false, dribble: true });
  S.simulate(0.10);                                    // spend the dodge
  S.setControls({ moveX: 0, moveZ: 0, dribble: false });
  S.simulate(0.40);                                    // mid freeze / reloading
  S.release();
  const s = S.stats().players[0];
  return { stamina: s.stamina, shieldT: +s.shieldT.toFixed(2), jumpT: +s.jumpT.toFixed(2) };
});
await p.waitForTimeout(150);
await grab('hud-reloading');
console.log('state', JSON.stringify(state));
await b.close();
