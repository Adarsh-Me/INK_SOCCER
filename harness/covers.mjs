import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('covers/raw', { recursive: true });
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => {
  for (const id of ['hud','boot','onboard']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
});
await p.waitForTimeout(400);

const setup = async (fn) => p.evaluate(fn);

// A. volley, tight chase, ball at the boot with the goal behind
await setup(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.setPhase('play'); S.clearControls(); S.setCameraPreset('chase');
  S.teleportPlayer(0, 52, -4, Math.PI / 2); S.giveBall(0);
  S.teleportPlayer(4, 68.4, 0, -Math.PI/2);
  S.teleportPlayer(2, 34, 16, 0); S.teleportPlayer(3, 30, -18, 0);
  S.teleportPlayer(5, 58, 10, 0); S.teleportPlayer(6, 56, -12, 0); S.teleportPlayer(7, 44, 20, 0); S.teleportPlayer(1, -68, 0, 0);
  S.simulate(0.3);
  S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.09);
  S.setControls({ pass: true }); S.simulate(0.04); S.setControls({});
  S.simulate(0.06);
  S.setPaused(true);
});
await p.waitForTimeout(180);
await p.screenshot({ path: 'covers/raw/volley2.png' });

// B. keeper full-stretch dive
await setup(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.setCameraPreset('chase');
  S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
  S.simulate(0.25);
  S.setControls({ jump: true }); S.simulate(0.05); S.setControls({});
  S.simulate(0.07);
  S.setControls({ tackle: true }); S.simulate(0.04); S.setControls({});
  S.simulate(0.20);
  S.setPaused(true);
});
await p.waitForTimeout(180);
await p.screenshot({ path: 'covers/raw/dive2.png' });

// C. running duel toward goal
await setup(() => {
  const S = window.__STRIKER__;
  S.setPaused(false); S.setCameraPreset('chase');
  S.teleportPlayer(0, 44, 2, Math.PI / 2); S.giveBall(0);
  S.teleportPlayer(5, 48, 4, -Math.PI/2);
  S.teleportPlayer(4, 68.4, 0, -Math.PI/2);
  S.setControls({ moveX: 0.2, moveZ: 1 }); S.simulate(0.5); S.setControls({});
  S.setPaused(true);
});
await p.waitForTimeout(180);
await p.screenshot({ path: 'covers/raw/duel2.png' });
console.log('ok');
await b.close();
