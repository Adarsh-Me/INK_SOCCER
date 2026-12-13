import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=11', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
// pretend a 4-win season so every kit is unlocked
await p.evaluate(() => localStorage.setItem('ink.progress.v1', JSON.stringify({
  seasonMatch: 4, results: ['W','W','W','W'], wins: 4, dailyDate: '', dailyDone: false, equipped: 'ink'
})));
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.waitForTimeout(700);
await p.screenshot({ path: 'shots/qa/menu-season.png' });
const kits = [];
for (let i = 0; i < 4; i++) {
  await p.keyboard.press('k');
  await p.waitForTimeout(220);
  kits.push(await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1')).equipped));
  if (i === 0) { await p.screenshot({ path: 'shots/qa/menu-kit-frost.png' }); }
}
console.log(JSON.stringify({ kitCycle: kits }));
await b.close();
