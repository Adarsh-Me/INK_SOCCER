import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1500);
const shot = async (n) => { await p.screenshot({ path: `shots/menu/m-${n}.png` }); };
await shot('home');
const fit = await p.evaluate(() => {
  const out = { touch: document.body.classList.contains('touch') };
  for (const id of ['home','kit','stats','settings']) {
    window.__STRIKER__.menu.open(id);
    const card = document.querySelector('.im-screen.active .im-card');
    const r = card?.getBoundingClientRect();
    out[id] = card ? { over: card.scrollHeight - card.clientHeight, w: Math.round(r.width), bottom: Math.round(r.bottom), vh: innerHeight } : 'none';
  }
  return out;
});
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(500); await shot('kit');
await p.evaluate(() => window.__STRIKER__.menu.open('settings'));
await p.waitForTimeout(500); await shot('settings');
console.log(JSON.stringify({ fit, errs: errs.slice(0,3) }, null, 1));
await b.close();
