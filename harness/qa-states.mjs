import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
// keeper at QA size
let p = await b.newPage({ viewport: { width: 907, height: 510 } });
await p.goto('http://127.0.0.1:5173/?role=keeper&seed=5', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(800);
await p.screenshot({ path: 'shots/qa/keeper-907x510.png' });
// goal state
await p.evaluate(() => { const S = window.__STRIKER__; S.teleportBall(-69, 1.2, 0, -20, 0, 0); S.simulate(0.4); });
await p.waitForTimeout(500);
await p.screenshot({ path: 'shots/qa/goal-907x510.png' });
console.log('phase after shot:', await p.evaluate(() => window.__STRIKER__.stats().phase));
await p.close();

// mobile touch
p = await b.newPage({ viewport: { width: 800, height: 450 }, hasTouch: true, isMobile: true });
await p.goto('http://127.0.0.1:5173/?seed=5', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(800);
const touch = await p.evaluate(() => ({ touchClass: document.body.classList.contains('touch') }));
await p.screenshot({ path: 'shots/qa/mobile-800x450.png' });
console.log('touch:', JSON.stringify(touch));
await b.close();
