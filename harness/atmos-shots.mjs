// Atmosphere verification shots — sky polish + snowfall on the live game page.
// Usage: node harness/atmos-shots.mjs [prefix]
// Captures the live game page at 1280x720 @2x (swiftshader), then rotates the
// chase camera so the chase framing, the low moon, the zenith and the sun
// halo are all inspectable. Retries the whole run if the page fails to load
// (other agents are editing the checkout in parallel).
import { chromium } from 'playwright';

const prefix = process.argv[2] ?? 'atmos';

async function run() {
  const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
    // Other agents edit the live checkout in parallel; swallow Vite's HMR
    // WebSocket so their saves never reload the game page mid-capture.
    await p.routeWebSocket(/.*/, () => {});
    const errors = [];
    p.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR:', e.message); });
    p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text()); });

    const logCam = async (tag) => {
      const cam = await p.evaluate(() => window.__STRIKER__?.stats?.().camera ?? null);
      console.log(tag, JSON.stringify(cam));
    };
    const shot = async (name) => { await p.waitForTimeout(1100); await p.screenshot({ path: `shots/game/${prefix}-${name}.png` }); };
    // Under swiftshader the live loop runs at a few fps and dt is clamped, so
    // the new kickoff swoop takes several wall-seconds to finish. Wait until
    // the chase camera has actually settled (fov back at 58, position steady).
    const settle = async () => {
      let prev = null;
      let stable = 0;
      for (let i = 0; i < 48; i++) {
        await p.waitForTimeout(250);
        const cam = await p.evaluate(() => window.__STRIKER__?.stats?.().camera ?? null);
        if (cam && prev) {
          const moved = Math.abs(cam.x - prev.x) + Math.abs(cam.y - prev.y) + Math.abs(cam.z - prev.z);
          if (moved < 0.04 && Math.abs(cam.fov - 58) < 0.4) { stable++; if (stable >= 3) return cam; }
          else stable = 0;
        }
        prev = cam;
      }
      return prev;
    };

    await p.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
    await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
    await p.waitForTimeout(900);

    // menu / home screen first
    await p.screenshot({ path: `shots/game/${prefix}-menu.png` });

    // Kick into a match, let the AI play, then let the live loop settle the
    // chase camera (the rig keeps easing after simulate() stops).
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.menu.close();
      S.setPhase('play');
      S.simulate(6);
      S.release();
    });
    await p.evaluate(() => { document.getElementById('onboard')?.classList.add('hidden'); });
    console.log('settled', JSON.stringify(await settle()));
    await p.screenshot({ path: `shots/game/${prefix}-chase.png` });
    await logCam('chase');

    // pan right a little so the anti-solar moon sits in the gap between the
    // scoreboard/controls panel and the radar
    await p.evaluate(() => { window.__STRIKER__.rotateCamera(35, 0); });
    await shot('moon');
    await logCam('moon');

    // back to the chase heading, then look up: clouds / zenith / stars / snow
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.rotateCamera(-35, 0);
      S.rotateCamera(0, -150);
      S.rotateCamera(0, -150);
      S.rotateCamera(0, -60);
    });
    await shot('up');
    await logCam('up');

    // face the setting sun and look up at the disc + warm arcs
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      for (let i = 0; i < 6; i++) S.rotateCamera(-180, 0);
      S.rotateCamera(-90, 0);
    });
    await shot('sun');
    await logCam('sun');

    // broadcast framing
    await p.evaluate(() => { window.__STRIKER__.setCameraPreset('broadcast'); });
    await shot('broadcast');

    // back to the menu for the hero framing
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.setCameraPreset('chase');
      S.setPhase('menu');
    });
    await shot('menu');

    console.log('captured', prefix, 'errors:', errors.length);
  } finally {
    await b.close();
  }
}

let done = false;
for (let attempt = 1; attempt <= 4 && !done; attempt++) {
  try {
    await run();
    done = true;
  } catch (e) {
    console.log(`attempt ${attempt} failed:`, String(e?.message ?? e).split('\n')[0]);
    if (attempt < 4) await new Promise((r) => setTimeout(r, 3000));
  }
}
if (!done) process.exit(1);
