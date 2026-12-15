import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const today = new Date(); const dk = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
const states = [
  ['mid', { seasonMatch: 2, results: ['W', 'L'], wins: 1, equipped: 'frost', dailyDate: dk, dailyDone: true, history: [{ r: 'W', gf: 3, ga: 1, d: '' }, { r: 'L', gf: 1, ga: 2, d: '' }] }],
  ['complete', { seasonMatch: 4, results: ['W', 'W', 'W', 'W'], wins: 4, equipped: 'obsidian', dailyDate: '', dailyDone: false }],
];
for (const [name, prog] of states) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.addInitScript((v) => { localStorage.setItem('ink.progress.v1', JSON.stringify(v)); }, prog);
  await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
  await p.waitForTimeout(1600);
  await p.screenshot({ path: `shots/menu/home-${name}.png` });
  const fit = await p.evaluate(() => { const c = document.querySelector('.im-screen.active .im-card'); return { over: c.scrollHeight - c.clientHeight, h: c.clientHeight }; });
  console.log(name, JSON.stringify(fit));
  await p.close();
}
await b.close();
