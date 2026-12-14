import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR: ' + String(e).slice(0, 300)));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 200)); });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1500);
const shot = async (n) => { await p.screenshot({ path: `shots/menu/${n}.png` }); };
await shot('01-home');
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(700); await shot('02-kit');
await p.evaluate(() => window.__STRIKER__.menu.open('stats'));
await p.waitForTimeout(700); await shot('03-stats');
await p.evaluate(() => window.__STRIKER__.menu.open('settings'));
await p.waitForTimeout(700); await shot('04-settings');
// real end-of-match path: the frame's phase change drives resolveRunEnd()
await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
await p.waitForTimeout(1200); await shot('05-scorecard');
const st = await p.evaluate(() => ({ open: window.__STRIKER__.scorecard.isOpen(), menu: window.__STRIKER__.menu.isOpen() }));
// overflow check on every screen at 720p
const fit = await p.evaluate(() => {
  const out = {};
  for (const id of ['home','kit','stats','settings']) {
    window.__STRIKER__.menu.open(id);
    const card = document.querySelector('.im-screen.active .im-card');
    if (card) out[id] = { scroll: card.scrollHeight, client: card.clientHeight, over: card.scrollHeight - card.clientHeight };
  }
  return out;
});
console.log(JSON.stringify({ st, fit, errs: errs.slice(0, 5) }, null, 1));
await b.close();
