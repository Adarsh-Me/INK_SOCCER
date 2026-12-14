import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1100, height: 700 } });
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(550, 350);
await p.waitForTimeout(300);
// freeze right at kickoff to photograph the pose
await p.evaluate(() => { const S = window.__STRIKER__; S.setPhase('play'); });
await p.waitForTimeout(120);
const a = await p.evaluate(() => ({ ys: window.__STRIKER__.pelvisY(), t: window.__STRIKER__.stats().time }));
await p.screenshot({ path: 'shots/bugs/kickoff-fall.png' });
await p.waitForTimeout(2500);
const c = await p.evaluate(() => ({ ys: window.__STRIKER__.pelvisY(), t: window.__STRIKER__.stats().time }));
await p.screenshot({ path: 'shots/bugs/kickoff-after.png' });
console.log(JSON.stringify({ atKickoff: a, after2s: c }));
await b.close();
