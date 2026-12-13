import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const t0 = Date.now();
let bytes = 0;
p.on('response', async r => { try { const h = r.headers()['content-length']; if (h) bytes += parseInt(h, 10); } catch {} });
await p.goto('http://127.0.0.1:5173/?role=keeper&phase=play', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 40000 });
const ready = Date.now() - t0;
// gameplayStart fires on the first play frame; measure to first rendered frame
await p.waitForTimeout(1200);
console.log(JSON.stringify({ readyMs: ready, transferredMB: +(bytes / 1048576).toFixed(2) }));
await b.close();
