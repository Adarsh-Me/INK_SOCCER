import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=2247&role=keeper', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(600);
// warm-up click: the first LMB is spent on pointer lock
await p.mouse.move(450, 300);
await p.mouse.down({ button: 'left' }); await p.waitForTimeout(50); await p.mouse.up({ button: 'left' });
await p.waitForTimeout(300);
const waitGround = () => p.waitForFunction(() => { const s = window.__STRIKER__.stats().players[1]; return s.jumpT > 1.2 && s.diveT > 1.2; }, null, { timeout: 8000 });

// punch: attacker 1.4 m in front, click LMB in the SAME frame the teleport lands
await waitGround();
await p.evaluate(() => {
  const S = window.__STRIKER__;
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.teleportPlayer(6, -66.1, 0, -Math.PI / 2);
});
await p.mouse.move(450, 300);
await p.mouse.down({ button: 'left' }); await p.waitForTimeout(60); await p.mouse.up({ button: 'left' });
await p.waitForTimeout(120);
const punch = await p.evaluate(() => { const q = window.__STRIKER__.stats(); return { stun6: +(q.players[6].stun ?? 0).toFixed(2), diveT: +q.players[1].diveT.toFixed(2), z: +q.players[1].z.toFixed(2) }; });

// dive: no attacker, D + right click
await p.waitForFunction(() => { const s = window.__STRIKER__.stats().players[1]; return s.diveT > 1.2; }, null, { timeout: 8000 });
await p.evaluate(() => { const S = window.__STRIKER__; S.teleportPlayer(1, -67.5, 0, Math.PI / 2); S.teleportPlayer(6, 40, 30, 0); });
await p.waitForTimeout(120);
await p.keyboard.down('KeyD'); await p.waitForTimeout(120); await p.keyboard.up('KeyD');
await p.mouse.down({ button: 'right' }); await p.waitForTimeout(60); await p.mouse.up({ button: 'right' });
await p.waitForTimeout(400);
const dive = await p.evaluate(() => { const q = window.__STRIKER__.stats(); return { diveT: +q.players[1].diveT.toFixed(2), z: +q.players[1].z.toFixed(2) }; });
console.log(JSON.stringify({ punch, dive }));
await b.close();
