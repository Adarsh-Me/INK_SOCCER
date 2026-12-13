import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 140)));
await p.goto('http://127.0.0.1:5173/?seed=11', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
const phase = () => p.evaluate(() => window.__STRIKER__.stats().phase);
const waitPhase = (want) => p.waitForFunction(w => window.__STRIKER__.stats().phase === w, want, { timeout: 25000 });
const snap = async (label) => ({
  label,
  ...(await p.evaluate(() => ({
    phase: window.__STRIKER__.stats().phase,
    card: document.getElementById('runcard')?.classList.contains('show'),
    title: document.getElementById('rc-title')?.textContent,
    body: document.getElementById('rc-body')?.textContent,
    prog: JSON.parse(localStorage.getItem('ink.progress.v1') || 'null'),
  }))),
});
const out = [];
await p.keyboard.press('s');
await waitPhase('play');
out.push(await snap('season match 1 in play'));
// force a blue goal, then end the match
await p.evaluate(() => { const S = window.__STRIKER__; S.teleportBall(-66.5, 0.3, 0, -18, 0, 0); });
await p.waitForTimeout(700);
await p.evaluate(() => window.__STRIKER__.setTime(0.02));
await waitPhase('finished');
await p.waitForTimeout(500);
out.push(await snap('match 1 finished'));
await p.keyboard.press('Enter');
await waitPhase('play');
out.push(await snap('match 2 in play'));
// finish matches 2..4 quickly to reach the end of the season
for (let i = 0; i < 3; i++) {
  await p.evaluate(() => window.__STRIKER__.setTime(0.02));
  await waitPhase('finished');
  await p.waitForTimeout(400);
  if (i < 2) { await p.keyboard.press('Enter'); await waitPhase('play'); }
}
out.push(await snap('season end card'));
console.log(JSON.stringify({ out, errs: errs.slice(0,3) }, null, 1));
await b.close();
