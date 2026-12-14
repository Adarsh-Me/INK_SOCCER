import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR: ' + String(e).slice(0, 160)));
const out = {};

// ---------- B2: corrupt but parseable save must not brick the loop ----------
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded' });
await p.evaluate(() => localStorage.setItem('ink.progress.v1',
  JSON.stringify({ seasonMatch: 0, results: [], wins: 0, equipped: 'nope',
    settings: { master: null, cameraMode: 42, difficulty: 'x', hints: 'yes' },
    customKit: { j: 'NaN', s: null, k: -5 }, history: [{ r: 'Z' }, null] })));
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1500);
out.corruptSave = await p.evaluate(() => ({
  menuOpen: window.__STRIKER__.menu.isOpen(),
  model: window.__STRIKER__.menu.model(),
}));
out.frameErrors = errs.length;

// ---------- B1: a real mouse click on a kit tile must equip, not start ----------
await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
await p.waitForTimeout(600);
const tile = await p.$('.im-kit-tile');
const box = await tile.boundingBox();
await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
await p.waitForTimeout(700);
out.tileClick = await p.evaluate(() => ({
  phase: window.__STRIKER__.stats().phase,
  menu: window.__STRIKER__.menu.isOpen(),
  equipped: window.__STRIKER__.menu.model().equippedKitId,
}));

// ---------- B1b: clicking the old canvas role band must do nothing ----------
await p.mouse.click(501, 434);
await p.waitForTimeout(600);
out.bandClick = await p.evaluate(() => ({ phase: window.__STRIKER__.stats().phase, menu: window.__STRIKER__.menu.isOpen() }));

// ---------- B1c: PLAY still works ----------
await p.evaluate(() => window.__STRIKER__.menu.open('home'));
await p.waitForTimeout(500);
await p.click('.im-screen.active .im-cta');
await p.waitForTimeout(900);
out.play = await p.evaluate(() => ({ phase: window.__STRIKER__.stats().phase, menu: window.__STRIKER__.menu.isOpen() }));

out.errs = errs.slice(0, 5);
console.log(JSON.stringify(out, null, 1));
await b.close();
