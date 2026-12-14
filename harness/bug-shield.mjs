import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots/bugs', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=31', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(450, 300);
await p.waitForTimeout(600);
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, 20, 0, Math.PI / 2);
  for (const [id,x,z] of [[1,-68,0],[2,-20,20],[3,-20,-20],[4,60,10],[5,30,10],[6,30,-10],[7,50,20]]) S.teleportPlayer(id, x, z, 0);
});
await p.waitForTimeout(700);
await p.screenshot({ path: 'shots/bugs/shield-off.png' });
// hold the shield and grab 6 frames quickly
await p.evaluate(() => window.__STRIKER__.shieldPlayer(0, 1.2));
for (let i = 0; i < 6; i++) {
  await p.waitForTimeout(55);
  await p.screenshot({ path: `shots/bugs/shield-${i}.png` });
}
const st = await p.evaluate(() => window.__STRIKER__.stats().players[0]);
console.log(JSON.stringify({ shieldT: st.shieldT }));
await b.close();
