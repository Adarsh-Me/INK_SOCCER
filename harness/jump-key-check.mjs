import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 40000 });
// enter play WITHOUT simulate() (that would lock the harness loop)
await p.evaluate(() => { const S = window.__STRIKER__; S.setPhase('play'); S.giveBall(0); });
await p.waitForTimeout(400);
const before = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { phase: s.phase, jumpT: +s.players[0].jumpT.toFixed(2), ballY: +s.ball.y.toFixed(2), owner: s.ball.owner }; });
await p.keyboard.down('KeyV');
await p.waitForTimeout(120);
const during = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { jumpT: +s.players[0].jumpT.toFixed(2), ballY: +s.ball.y.toFixed(2), owner: s.ball.owner }; });
await p.keyboard.up('KeyV');
await p.waitForTimeout(800);
const after = await p.evaluate(() => { const s = window.__STRIKER__.stats(); return { jumpT: +s.players[0].jumpT.toFixed(2), ballY: +s.ball.y.toFixed(2) }; });
console.log(JSON.stringify({ before, during, after }));
await b.close();
