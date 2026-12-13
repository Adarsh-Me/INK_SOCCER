import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0,140)));
await p.goto('http://127.0.0.1:5173/?seed=11', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const waitPhase = (w) => p.waitForFunction(x => window.__STRIKER__.stats().phase === x, w, { timeout: 25000 });
const snap = () => p.evaluate(() => ({
  phase: window.__STRIKER__.stats().phase,
  card: document.getElementById('runcard')?.classList.contains('show'),
  title: document.getElementById('rc-title')?.textContent,
  body: document.getElementById('rc-body')?.textContent,
  hint: document.getElementById('rc-hint')?.textContent,
  prog: JSON.parse(localStorage.getItem('ink.progress.v1') || 'null'),
}));
const out = [];
// --- season with WINS so a kit unlocks -------------------------------------
await p.keyboard.press('s');
await waitPhase('play');
for (let i = 0; i < 4; i++) {
  await p.evaluate(() => { window.__STRIKER__.setScore(3, 1); window.__STRIKER__.setTime(0.02); });
  await waitPhase('finished');
  await p.waitForTimeout(500);
  out.push({ step: 'match ' + (i+1), ...(await snap()) });
  if (i < 3) { await p.keyboard.press('Enter'); await waitPhase('play'); }
}
// --- daily challenge -------------------------------------------------------
await p.keyboard.press('Enter');       // back to menu? (finished -> new match)
await waitPhase('play');
await p.evaluate(() => { window.__STRIKER__.setPhase('menu'); });
await p.waitForTimeout(400);
await p.keyboard.press('d');
await p.waitForTimeout(800);
out.push({ step: 'daily started', ...(await snap()) });
console.log(JSON.stringify({ out: out.map(o => ({ step:o.step, title:o.title, body:o.body, hint:o.hint, prog:o.prog })), errs: errs.slice(0,3) }, null, 1));
await b.close();
