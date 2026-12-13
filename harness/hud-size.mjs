import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
for (const [w,h] of [[907,510],[1280,720],[1920,1080],[800,450]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await p.goto('http://127.0.0.1:5173/?seed=9', { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  const info = await p.evaluate(() => {
    const c = document.getElementById('hud');
    return { canvasW: c.width, canvasH: c.height, cssW: c.clientWidth, cssH: c.clientHeight, dpr: window.devicePixelRatio };
  });
  console.log(w + 'x' + h, JSON.stringify(info));
  await p.close();
}
await b.close();
