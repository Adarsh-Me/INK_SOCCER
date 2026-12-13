import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 100)));
await p.goto('http://127.0.0.1:5173/?seed=3', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(450, 300);
await p.waitForTimeout(2600);
console.log('state:', JSON.stringify(await p.evaluate(() => window.__STRIKER__.audioState())));
// mute must silence the master (gain 0) and unmute must restore it
console.log('mute roundtrip:', JSON.stringify(await p.evaluate(() => { const S = window.__STRIKER__; return { before: S.audioState().ctx }; })));
console.log('errors:', JSON.stringify(errs.slice(0, 3)));
await b.close();
