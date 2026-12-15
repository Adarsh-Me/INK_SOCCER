// HUD artist verification shots — captures the canvas HUD in every match state.
// Usage: node harness/hud-shots.mjs [--url=http://127.0.0.1:5173] [--tag=hud] [--wide] [--only=name]
// Saves to shots/game/<tag>-*.png. First-run #onboard is suppressed so the
// in-match HUD is judged without the DOM onboarding plate.
//
// Each scenario opens a fresh page and retries on HMR reloads (other agents are
// editing the 3D modules while this runs): a screenshot is only taken once the
// match state and the HUD phase have been verified.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv.find((a) => a.startsWith('--url='))?.split('=')[1] ?? 'http://127.0.0.1:5173';
const tag = process.argv.find((a) => a.startsWith('--tag='))?.split('=')[1] ?? 'hud';
const wide = process.argv.includes('--wide');
const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] ?? null;
const out = 'shots/game';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
const errors = [];

async function openPage(w, h, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: opts.dpr ?? 1,
    hasTouch: !!opts.touch,
    isMobile: !!opts.touch,
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 300)));
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('CrazySDK')) errors.push('console: ' + m.text().slice(0, 300));
  });
  if (!opts.keepOnboarding) {
    await p.addInitScript(() => {
      try { localStorage.setItem('ink.onboarded', '1'); } catch { /* ignore */ }
    });
  }
  await p.goto(base + '/' + (opts.query ?? '?seed=2247'), { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
  await p.evaluate(() => document.fonts?.ready ?? null).catch(() => {});
  await p.waitForFunction(() => document.getElementById('boot')?.classList.contains('gone'), null, { timeout: 20000 });
  await p.waitForTimeout(200);
  return p;
}

async function scenario(name, opts, setup, check) {
  if (only && only !== name) return;
  for (let attempt = 1; attempt <= 4; attempt++) {
    let p;
    try {
      p = await openPage(opts.w, opts.h, opts);
      await setup(p);
      await p.waitForTimeout(opts.settle ?? 320);
      // Re-verify readiness right before the capture (guards an HMR reload that
      // landed between setup and screenshot, which would show the boot screen).
      await p.waitForFunction(
        () => window.__STRIKER__?.ready && document.getElementById('boot')?.classList.contains('gone'),
        null, { timeout: 25000 },
      );
      if (check) {
        const info = await p.evaluate(() => {
          const S = window.__STRIKER__;
          const st = S?.stats?.() ?? {};
          return { phase: st.phase, score: st.score, time: st.time, paused: st.paused, players: st.players };
        });
        check(info);
      }
      await p.screenshot({ path: `${out}/${tag}-${name}.png` });
      console.log('saved', `${out}/${tag}-${name}.png`);
      await p.close();
      return;
    } catch (e) {
      console.warn('retry', name, attempt, String(e).slice(0, 180));
      if (p) await p.close().catch(() => {});
      await new Promise((r) => setTimeout(r, 900));
    }
  }
  throw new Error('scenario failed: ' + name);
}

// A readable line-up: human on the ball, team-mates ahead, reds around.
const LINEUP = `
  const S = window.__STRIKER__;
  S.menu.close(); S.setPhase('play'); S.clearControls();
  S.teleportPlayer(0, -8, 2, Math.PI / 2);
  S.teleportPlayer(1, 14, -14, Math.PI / 2);
  S.teleportPlayer(2, 12, 14, Math.PI / 2);
  S.teleportPlayer(3, 26, -3, Math.PI / 2);
  S.teleportPlayer(4, 62, 0, -Math.PI / 2);
  S.teleportPlayer(5, 4, -7, -Math.PI / 2);
  S.teleportPlayer(6, 22, 7, -Math.PI / 2);
  S.teleportPlayer(7, 30, -12, -Math.PI / 2);
  S.giveBall(0);
`;

// ── play: chase / broadcast / topdown ───────────────────────────────────────
await scenario('play-chase', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(291);
    S.simulate(0.7);
  }, LINEUP);
}, (info) => { if (info.phase !== 'play') throw new Error('phase ' + info.phase); });

await scenario('play-broadcast', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(291);
    S.setCameraPreset('broadcast');
    S.simulate(1.4);
  }, LINEUP);
}, (info) => { if (info.phase !== 'play') throw new Error('phase ' + info.phase); });

await scenario('play-topdown', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(291);
    S.setCameraPreset('topdown');
    S.simulate(0.8);
  }, LINEUP);
}, (info) => { if (info.phase !== 'play') throw new Error('phase ' + info.phase); });

// ── tutorial ribbon: countdown (visible) and play (stationary, visible) ─────
// First-run coexistence: with the DOM #onboard strip visible, the canvas
// ribbon must yield (no stacked tutorial prompts in the same band).
await scenario('onboard-fresh', { w: 1280, h: 720, keepOnboarding: true, settle: 120 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close();
    S.setPhase('play');                 // startMatch() -> showOnboardingOnce()
    S.clearControls();
    for (let i = 0; i < 3; i++) S.simulate(0.016);
  });
  const shown = await p.evaluate(() => !document.getElementById('onboard')?.classList.contains('hidden'));
  if (!shown) throw new Error('#onboard not visible');
}, (info) => { if (info.phase !== 'play') throw new Error('phase ' + info.phase); });

await scenario('controls-countdown', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.reset();
    // A handful of short renders so the ribbon's fade-in settles while the count is still 3.
    for (let i = 0; i < 16; i++) S.simulate(0.016);
  });
}, (info) => { if (info.phase !== 'countdown') throw new Error('phase ' + info.phase); });

await scenario('controls-play', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.reset();
    S.simulate(3.35);                 // countdown -> play, human still stationary
    for (let i = 0; i < 16; i++) S.simulate(0.016); // let the ribbon fade in
  });
}, (info) => { if (info.phase !== 'play') throw new Error('phase ' + info.phase); });

// ── goal ─────────────────────────────────────────────────────────────────────
await scenario('goal', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.reset(); S.setPhase('play'); S.clearControls();
    S.teleportPlayer(0, 57, 0, Math.PI / 2);
    S.teleportPlayer(1, 50, -13, Math.PI / 2);
    S.teleportPlayer(2, 48, 13, Math.PI / 2);
    S.teleportPlayer(3, 55, 4, Math.PI / 2);
    S.teleportPlayer(4, 68.4, -8, -Math.PI / 2);
    S.teleportPlayer(5, 60, -9, -Math.PI / 2);
    S.teleportPlayer(6, 62, 9, -Math.PI / 2);
    S.teleportPlayer(7, 58, -12, -Math.PI / 2);
    S.teleportBall(64, 0.6, 2.8, 22, 3, 0);
    S.simulate(0.42);
  });
}, (info) => { if (info.phase !== 'goal' || info.score[0] !== 1) throw new Error('not goal: ' + info.phase + ' ' + info.score); });

// ── paused ───────────────────────────────────────────────────────────────────
await scenario('paused', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.setPhase('play'); S.simulate(2.0); S.release(); S.setPaused(true);
  });
  await p.waitForTimeout(450);
}, (info) => { if (!info.paused) throw new Error('not paused'); });

// ── finished ─────────────────────────────────────────────────────────────────
await scenario('finished', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.setPhase('play'); S.giveBall(0); S.simulate(3.0);
    S.setScore(3, 2); S.setPhase('finished'); S.simulate(0.2);
  });
}, (info) => { if (info.phase !== 'finished') throw new Error('phase ' + info.phase); });

// ── ability reload + charge state ───────────────────────────────────────────
await scenario('abilities', { w: 1280, h: 720 }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.setPhase('play'); S.setTime(288); S.clearControls();
    S.teleportPlayer(0, -20, 0, Math.PI / 2);
    S.teleportBall(-32, 0.22, -18, 0, 0, 0);
    S.teleportPlayer(1, -65, -35, 0);
    S.teleportPlayer(2, -65, 35, 0);
    S.teleportPlayer(3, -66, 0, 0);
    S.teleportPlayer(4, 68.4, 0, -Math.PI / 2);
    S.teleportPlayer(5, 60, -24, 0);
    S.teleportPlayer(6, 60, 24, 0);
    S.teleportPlayer(7, 62, 0, 0);
    S.giveBall(0);
    S.setControls({ moveX: 1, moveZ: 0, sprint: true });
    S.simulate(2.7);
    S.setControls({ moveX: 0, moveZ: 0, sprint: false, dribble: true });
    S.simulate(0.10);
    S.setControls({ moveX: 0, moveZ: 0, dribble: false, jump: true });
    S.simulate(0.16);
    S.setControls({ moveX: 0, moveZ: 0, kickHeld: true });
    S.simulate(0.55);
  });
}, (info) => {
  const me = info.players?.[0];
  if (!me || !(me.charge > 0.35)) throw new Error('charge state not held: ' + JSON.stringify(me && { charge: me.charge, stamina: me.stamina }));
});

// ── keeper role ──────────────────────────────────────────────────────────────
await scenario('keeper', { w: 1280, h: 720, query: '?seed=2247&role=keeper' }, async (p) => {
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.menu.close(); S.setPhase('play'); S.setTime(289); S.clearControls();
    S.teleportPlayer(1, -66, 0, Math.PI / 2);
    S.teleportBall(-42, 0.6, 4, -20, 2, 0);
    S.simulate(0.5);
  });
}, (info) => { if (info.phase !== 'play') throw new Error('phase ' + info.phase); });

// ── narrow / mobile ──────────────────────────────────────────────────────────
await scenario('mobile-800x450', { w: 800, h: 450, touch: true }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(288); S.simulate(2.2);
  }, LINEUP);
});

await scenario('907x510', { w: 907, h: 510 }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(288); S.simulate(2.2);
  }, LINEUP);
});

await scenario('portrait-412x915', { w: 412, h: 915, touch: true }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(288); S.simulate(2.0);
  }, LINEUP);
});

await scenario('narrow-640x360', { w: 640, h: 360 }, async (p) => {
  await p.evaluate((lineup) => {
    eval(lineup);
    const S = window.__STRIKER__;
    S.setTime(288); S.simulate(1.8);
  }, LINEUP);
});

if (wide) {
  await scenario('1920x1080', { w: 1920, h: 1080 }, async (p) => {
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.menu.close(); S.setPhase('play'); S.setTime(290); S.simulate(4.5);
    });
  });
  await scenario('1280x720@2x', { w: 1280, h: 720, dpr: 2 }, async (p) => {
    await p.evaluate(() => {
      const S = window.__STRIKER__;
      S.menu.close(); S.setPhase('play'); S.setTime(290); S.simulate(4.5);
    });
  });
}

console.log('errors', JSON.stringify(errors.slice(0, 12)));
await browser.close();
