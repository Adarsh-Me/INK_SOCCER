import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=11', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const waitPhase = (w) => p.waitForFunction(x => window.__STRIKER__.stats().phase === x, w, { timeout: 25000 });
const snap = () => p.evaluate(() => ({
  phase: window.__STRIKER__.stats().phase,
  title: document.getElementById('rc-title')?.textContent,
  body: document.getElementById('rc-body')?.textContent,
  hint: document.getElementById('rc-hint')?.textContent,
  prog: JSON.parse(localStorage.getItem('ink.progress.v1') || 'null'),
}));
const out = [];
await p.keyboard.press('d');
await waitPhase('play');
out.push({ step: 'daily play', ...(await snap()) });
await p.evaluate(() => { window.__STRIKER__.setScore(3, 0); window.__STRIKER__.setTime(0.02); });
await waitPhase('finished');
await p.waitForTimeout(500);
out.push({ step: 'daily finished', ...(await snap()) });
// second daily attempt the same day must be refused
await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
await p.waitForTimeout(400);
await p.keyboard.press('d');
await p.waitForTimeout(900);
out.push({ step: 'second daily attempt', ...(await snap()) });
console.log(JSON.stringify(out, null, 1));
await b.close();
