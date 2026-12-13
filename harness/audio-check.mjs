import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 120)));
p.on('console', m => { if (m.type() === 'error' && !m.text().includes('CrazySDK')) errs.push('console: ' + m.text().slice(0, 100)); });
await p.goto('http://127.0.0.1:5173/?seed=3', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
// a real gesture unlocks the AudioContext
await p.mouse.click(450, 300);
await p.waitForTimeout(2500);
const st = await p.evaluate(() => window.__STRIKER__.audioState());
console.log('audio state:', JSON.stringify(st));
// fire every event that should make noise
const played = await p.evaluate(() => {
  const S = window.__STRIKER__;
  const out = {};
  S.setPhase('play');
  S.whistle && S.whistle();
  return out;
});
console.log('errors:', JSON.stringify(errs.slice(0, 5)));
await b.close();
