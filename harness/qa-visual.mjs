import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots/qa', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });

const sizes = [
  ['907x510', 907, 510], ['1280x720', 1280, 720], ['1920x1080', 1920, 1080],
  ['800x450', 800, 450], ['1080x607', 1080, 607], ['821x462', 821, 462],
];
const errors = [];
const shots = [];
for (const [name, w, h] of sizes) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  p.on('pageerror', e => errors.push(name + ': ' + String(e).slice(0, 120)));
  p.on('console', m => { if (m.type() === 'error' && !m.text().includes('CrazySDK')) errors.push(name + ' console: ' + m.text().slice(0, 120)); });
  await p.goto('http://127.0.0.1:5173/?seed=9', { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `shots/qa/menu-${name}.png` });
  // into play, striker
  await p.evaluate(() => { window.__STRIKER__.setPhase('play'); });
  await p.waitForTimeout(900);
  await p.screenshot({ path: `shots/qa/play-${name}.png` });
  shots.push(name);
  await p.close();
}
console.log(JSON.stringify({ shots, errors: errors.slice(0, 10) }));
await b.close();
