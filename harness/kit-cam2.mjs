import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(900);
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(700);
// hide the menu visuals to see exactly what the camera frames
await p.addStyleTag({ content: '#menu-root .im-shell, #menu-root .im-scrim { visibility: hidden !important; }' });
await p.waitForTimeout(600);
await p.screenshot({ path: 'shots/menu/kit-cam-raw.png' });
console.log('ok');
await b.close();
