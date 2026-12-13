import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0,140)));
await p.goto('http://127.0.0.1:5173/?seed=11', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.waitForTimeout(500);
const before = await p.evaluate(() => ({ phase: window.__STRIKER__.stats().phase, paused: window.__STRIKER__.stats().paused }));
await p.keyboard.press('d');
await p.waitForTimeout(1500);
const after = await p.evaluate(() => ({
  phase: window.__STRIKER__.stats().phase,
  paused: window.__STRIKER__.stats().paused,
  prog: JSON.parse(localStorage.getItem('ink.progress.v1') || 'null'),
}));
console.log(JSON.stringify({ before, after, errs }));
await b.close();
