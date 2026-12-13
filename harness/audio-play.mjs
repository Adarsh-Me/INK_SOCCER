import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto('http://127.0.0.1:5173/?seed=3', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.mouse.click(450, 300);
await p.waitForTimeout(2500);
const res = await p.evaluate(async () => {
  const AC = window.AudioContext;
  const orig = AC.prototype.createBufferSource;
  let log = [];
  AC.prototype.createBufferSource = function () {
    const src = orig.call(this);
    const st = src.start.bind(src);
    src.start = function (...a) { log.push(src.buffer ? +src.buffer.duration.toFixed(2) : 0); return st(...a); };
    return src;
  };
  const S = window.__STRIKER__;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const out = {};

  // KICK: hold then release
  S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, 20, 0, Math.PI / 2); S.giveBall(0);
  S.simulate(0.1);
  log = [];
  S.setControls({ kickHeld: true }); S.simulate(0.35);
  S.setControls({ kickHeld: false, kickReleased: true }); S.simulate(0.1); S.clearControls();
  out.kick = log.slice();

  // TACKLE: slide into a carrier
  log = [];
  S.teleportPlayer(0, 0, 0, Math.PI / 2);
  S.teleportPlayer(6, 0.9, 0, -Math.PI / 2); S.giveBall(6);
  S.simulate(0.1);
  S.setControls({ tackle: true }); S.simulate(0.05); S.clearControls();
  S.simulate(0.3);
  out.tackle = log.slice();

  // GOAL: put the ball in the net and let the goal fire
  log = [];
  S.teleportBall(-69.2, 1.1, 0, -14, 0, 0);
  S.simulate(0.6);
  out.goal = log.slice();
  out.phase = S.stats().phase;
  AC.prototype.createBufferSource = orig;
  return out;
});
console.log(JSON.stringify(res));
await b.close();
