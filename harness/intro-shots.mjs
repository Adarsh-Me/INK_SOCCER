// Real-time beauty stills of the kickoff intro (broadcast shot -> player view).
// No pause and no clock pinning: just start the countdown and burst screenshots
// while the camera glides. SwiftShader is slow, so the burst spans the whole
// countdown; the camera log says which frame is which.
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await page.waitForTimeout(800);

await page.evaluate(() => { window.__STRIKER__.setPhase('countdown'); });

const rows = [];
for (let i = 0; i < 9; i++) {
  const s = await page.evaluate(() => {
    const st = window.__STRIKER__.stats();
    return { cam: st.camera, phase: st.phase };
  });
  await page.screenshot({ path: `shots/game/intro-live-${i}.png`, timeout: 120000 });
  rows.push({ i, ...s });
  await page.waitForTimeout(120);
}
console.log(rows.map((r) => `${r.i}: cam=(${r.cam.x},${r.cam.y},${r.cam.z}) fov=${r.cam.fov} ${r.phase}`).join('\n'));
await browser.close();
