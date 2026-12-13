import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
p.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(500);
const waitGround = () => p.waitForFunction(() => { const s = window.__STRIKER__.stats().players[1]; return s.jumpT > 1.2 && s.diveT > 1.2; }, null, { timeout: 8000 });
const read = async () => p.evaluate(() => { const s = window.__STRIKER__.stats().players[1]; return { jumpT: +s.jumpT.toFixed(2), diveT: +s.diveT.toFixed(2), z: +s.z.toFixed(2) }; });

const trial = async (faceKey, mouseBtn) => {
  await waitGround();
  await p.evaluate(() => window.__STRIKER__.teleportPlayer(1, -67.5, 0, Math.PI / 2));
  await p.waitForTimeout(150);
  // 1. choose the facing with A or D
  await p.keyboard.down(faceKey); await p.waitForTimeout(140); await p.keyboard.up(faceKey);
  await p.waitForTimeout(80);
  const faced = await read();
  // 2. jump
  await p.keyboard.press('Space');
  await p.waitForFunction(() => window.__STRIKER__.stats().players[1].jumpT < 0.5, null, { timeout: 3000 });
  // 3. mouse click = dive
  await p.mouse.down({ button: mouseBtn });
  await p.waitForTimeout(120);
  await p.mouse.up({ button: mouseBtn });
  await p.waitForTimeout(430);
  const end = await read();
  return { faceKey, mouseBtn, faced, end };
};
const right = await trial('KeyD', 'right');
const left  = await trial('KeyA', 'left');
console.log(JSON.stringify({ right, left, goalHalfWidth: 6 }));
await b.close();
