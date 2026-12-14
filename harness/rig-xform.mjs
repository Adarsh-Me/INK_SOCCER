import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1100, height: 700 } });
await p.goto('http://127.0.0.1:5173/?seed=41', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(550, 350);
await p.waitForTimeout(300);
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
const rows = [];
const t0 = Date.now();
while (Date.now() - t0 < 9000) {
  rows.push(await p.evaluate(() => ({
    t: +window.__STRIKER__.stats().time.toFixed(1),
    ys: window.__STRIKER__.pelvisY().map(y => y === null ? null : +y.toFixed(2)),
    x: window.__STRIKER__.rigXform().slice(0, 3),
  })));
  await p.waitForTimeout(150);
}
console.log(JSON.stringify(rows.filter((r,i)=> i%4===0), null, 0));
await b.close();
