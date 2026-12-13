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

// NO JUMP: standing on the line, D + right click
await waitGround();
await p.evaluate(() => window.__STRIKER__.teleportPlayer(1, -67.5, 0, Math.PI / 2));
await p.waitForTimeout(150);
await p.keyboard.down('KeyD'); await p.waitForTimeout(140); await p.keyboard.up('KeyD');
const faced = await read();
await p.mouse.down({ button: 'right' }); await p.waitForTimeout(110); await p.mouse.up({ button: 'right' });
await p.waitForTimeout(450);
const noJumpRight = await read();

// NO JUMP, A + left click
await waitGround();
await p.evaluate(() => window.__STRIKER__.teleportPlayer(1, -67.5, 0, Math.PI / 2));
await p.waitForTimeout(150);
await p.keyboard.down('KeyA'); await p.waitForTimeout(140); await p.keyboard.up('KeyA');
await p.mouse.down({ button: 'left' }); await p.waitForTimeout(110); await p.mouse.up({ button: 'left' });
await p.waitForTimeout(450);
const noJumpLeft = await read();

// WITH JUMP still works
await waitGround();
await p.evaluate(() => window.__STRIKER__.teleportPlayer(1, -67.5, 0, Math.PI / 2));
await p.waitForTimeout(150);
await p.keyboard.down('KeyD'); await p.waitForTimeout(120); await p.keyboard.up('KeyD');
await p.keyboard.press('Space');
await p.waitForFunction(() => window.__STRIKER__.stats().players[1].jumpT < 0.5, null, { timeout: 3000 });
await p.mouse.down({ button: 'right' }); await p.waitForTimeout(110); await p.mouse.up({ button: 'right' });
await p.waitForTimeout(430);
const withJump = await read();
console.log(JSON.stringify({ faced, noJumpRight, noJumpLeft, withJump, goalHalfWidth: 6 }));
await b.close();
