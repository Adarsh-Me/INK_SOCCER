import { chromium } from 'playwright';
const URL = 'http://127.0.0.1:5173/?environment=local';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const say = (...a) => console.log(...a);
p.on('pageerror', e => say('PAGEERROR:', String(e).slice(0, 500)));
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') say('CONSOLE[' + m.type() + ']:', m.text().slice(0, 300)); });
p.on('crash', () => say('EVENT crash'));
p.on('close', () => say('EVENT close'));
p.on('framenavigated', f => { if (f === p.mainFrame()) say('EVENT nav', f.url()); });
await p.goto(URL, { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1500);
say('phase', await p.evaluate(() => window.__STRIKER__.stats().phase));

// step 1: role slot toggles striker -> keeper -> striker (no crash?)
await p.evaluate(() => window.__STRIKER__.menu.open('home'));
await p.waitForTimeout(300);
for (let i = 0; i < 2; i++) {
  const r = await p.evaluate(() => { const e = document.querySelectorAll('.im-slot')[1]; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
  await p.mouse.click(r.x, r.y);
  await p.waitForTimeout(500);
  say('role-click', i, JSON.stringify(await p.evaluate(() => ({ role: window.__STRIKER__.menu.model().role, phase: window.__STRIKER__.stats().phase }))));
}

// step 2: the chip-band click
say('--- chip band click (539,440) ---');
await p.mouse.click(539, 440);
for (let i = 0; i < 6; i++) {
  await new Promise(r => setTimeout(r, 400));
  try {
    const s = await p.evaluate(() => ({ phase: window.__STRIKER__.stats().phase, menu: window.__STRIKER__.menu.isOpen(), href: location.href, ready: document.readyState }));
    say('poll' + i, JSON.stringify(s));
  } catch (e) {
    say('poll' + i, 'THREW: ' + String(e).slice(0, 160));
    say('closed?', p.isClosed(), 'url', p.url());
  }
}
await b.close();
