// Isolated atmosphere-lab shots: sky + snow without the rest of the game.
// Usage: node harness/atmos-lab.mjs [views...]
import { chromium } from 'playwright';

const views = process.argv.slice(2).length ? process.argv.slice(2) : ['chase', 'up', 'sun', 'level', 'sunlevel'];
const BASE = 'http://127.0.0.1:5173/harness/atmos-lab.html';

const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
// Other agents edit the live checkout in parallel; swallow Vite's HMR
// WebSocket so their saves never reload this page mid-capture.
await p.routeWebSocket(/.*/, () => {});
const errs = [];
p.on('pageerror', (e) => { errs.push(e.message); console.log('PAGEERROR:', e.message); });
p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text()); });

async function load(view, snow) {
  await p.goto(`${BASE}?view=${view}&snow=${snow ? 1 : 0}&ui=0`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.__LAB__?.ready, null, { timeout: 30000 });
  await p.waitForTimeout(1500);
}

for (const view of views) {
  await load(view, true);
  const stats = await p.evaluate(() => window.__LAB__.stats());
  await p.screenshot({ path: `shots/game/atmos-lab-${view}.png` });
  console.log(`${view}:`, JSON.stringify(stats));
  if (view === 'chase') {
    await p.waitForTimeout(650);
    await p.screenshot({ path: 'shots/game/atmos-lab-chase-b.png' });
  }
}

// draw-call audit: snow off vs snow on
await load('chase', false);
const callsOff = await p.evaluate(() => window.__LAB__.stats());
await p.screenshot({ path: 'shots/game/atmos-lab-nosnow.png' });
await load('chase', true);
const callsOn = await p.evaluate(() => window.__LAB__.stats());
console.log('snow OFF:', JSON.stringify(callsOff));
console.log('snow ON :', JSON.stringify(callsOn));
console.log('errors:', errs.length);
await b.close();
