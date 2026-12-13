import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('shots/hud', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(400);
const grab = async (name) => {
  const url = await p.evaluate(() => document.getElementById('hud').toDataURL('image/png'));
  writeFileSync(`shots/hud/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
};
await grab('tackle-ready');
// tackle: the chip must show the 1.2 s reload straight after
await p.evaluate(() => { const S = window.__STRIKER__; S.setControls({ tackle: true }); S.simulate(0.02); S.clearControls(); S.simulate(0.45); });
await p.waitForTimeout(120);
await grab('tackle-reloading');
const cd = await p.evaluate(() => window.__STRIKER__.stats().players[0].slideCd);
console.log(JSON.stringify({ slideCdAtCapture: cd }));
await b.close();
