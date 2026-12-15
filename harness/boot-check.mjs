import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 160)));
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 120)); });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
let ok = false;
try { await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 25000 }); ok = true; } catch {}
console.log(JSON.stringify({ booted: ok, errs: errs.slice(0, 5) }));
await b.close();
