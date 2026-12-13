import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(500);
const info = await p.evaluate(() => {
  const el = document.elementFromPoint(640, 360);
  return { tag: el?.tagName, id: el?.id, locked: !!document.pointerLockElement };
});
// dispatch a synthetic RMB on gl and read the intent immediately via a temp hook
await p.evaluate(() => {
  window.__seen = [];
  const gl = document.getElementById('gl');
  gl.addEventListener('mousedown', (e) => window.__seen.push('gl-mousedown-' + e.button), true);
  window.addEventListener('mousedown', (e) => window.__seen.push('win-mousedown-' + e.button), true);
});
await p.mouse.move(640, 400);
await p.mouse.down({ button: 'right' });
await p.waitForTimeout(80);
const r = await p.evaluate(() => ({ seen: window.__seen, pass: window.__STRIKER__.humanIntentState().pass, locked: !!document.pointerLockElement }));
await p.mouse.up({ button: 'right' });
console.log(JSON.stringify({ info, r }));
await b.close();
