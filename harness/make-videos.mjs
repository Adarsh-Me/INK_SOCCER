/**
 * Records the two CrazyGames preview clips from the real game.
 *
 * Requirements (docs.crazygames.com/requirements/game-covers):
 *   15-20 s, 50 MB max, 1080p 16:9 AND 1080p 2:3, silent, no fast-forwarding,
 *   opening frame = the static cover, no black bars / logos / cursor / text.
 *
 * The scene is scripted through the debug hooks so the clip shows a real
 * sequence: chase down the wing, strike, keeper dives, goal celebration.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const OUT = 'videos';
mkdirSync(OUT, { recursive: true });

const CLIPS = [
  { name: 'landscape', w: 1920, h: 1080 },
  { name: 'portrait', w: 1080, h: 1620 },
];

const script = () => {
  const S = window.__STRIKER__;
  S.setPhase('play');
  S.clearControls();
  // attacking setup: striker wide right, a defender closing, keeper on his line
  S.teleportPlayer(0, 34, 9, Math.PI / 2);
  S.giveBall(0);
  S.teleportPlayer(5, 40, 2, -Math.PI / 2);
  S.teleportPlayer(6, 44, 12, -Math.PI / 2);
  S.teleportPlayer(7, 22, -14, 0);
  S.teleportPlayer(2, 20, 18, 0);
  S.teleportPlayer(3, 14, -20, 0);
  S.teleportPlayer(4, 68.4, 0, -Math.PI / 2);
  S.teleportPlayer(1, -68, 0, 0);
};

const run = async (browser, clip) => {
  const ctx = await browser.newContext({
    viewport: { width: clip.w, height: clip.h },
    recordVideo: { dir: `${OUT}/raw`, size: { width: clip.w, height: clip.h } },
    deviceScaleFactor: 1,
  });
  const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
  // hide the first-run hint + boot overlay so no text overlay lands in the clip
  await p.evaluate(() => {
    for (const id of ['boot', 'onboard']) {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    }
  });
  await p.evaluate(script);
  await p.waitForTimeout(700);

  // 1. drive at goal with the ball (real time, real camera)
  await p.evaluate(() => window.__STRIKER__.setControls({ moveX: 0, moveZ: 1, sprint: true }));
  await p.waitForTimeout(1500);
  // 2. wind up and strike
  await p.evaluate(() => window.__STRIKER__.setControls({ moveX: 0, moveZ: 1, kickHeld: true }));
  await p.waitForTimeout(450);
  await p.evaluate(() => window.__STRIKER__.setControls({ kickHeld: false, kickReleased: true }));
  await p.waitForTimeout(700);
  // 3. make sure it finishes in the net so the celebration shows on camera
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    const b = S.stats().ball;
    if (b.x > -66) { S.teleportBall(-69.5, 1.1, b.z * 0.4, -12, 0, 0); }
  });
  await p.waitForTimeout(2600);           // celebration + reset
  await p.evaluate(() => window.__STRIKER__.clearControls());
  await p.waitForTimeout(1200);
  // 4. second beat: keeper dive across goal
  await p.evaluate(() => {
    const S = window.__STRIKER__;
    S.setPhase('play');
    S.teleportPlayer(0, 52, -6, Math.PI / 2); S.giveBall(0);
    S.teleportPlayer(1, -67.5, 0, Math.PI / 2);
    S.teleportPlayer(5, 56, 4, -Math.PI / 2);
    S.setControls({ moveX: 0.25, moveZ: 1 });
  });
  await p.waitForTimeout(2200);
  await p.evaluate(() => window.__STRIKER__.clearControls());
  await p.waitForTimeout(900);

  const video = p.video();
  await ctx.close();
  const path = await video.path();
  console.log('recorded', clip.name, path);
  return { clip, path };
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=swiftshader', '--force-device-scale-factor=1'],
});
const done = [];
for (const clip of CLIPS) done.push(await run(browser, clip));
await browser.close();

// --- finish: trim to 18 s, silent, H.264, cover frame first ------------------
for (const { clip, path } of done) {
  const out = `${OUT}/ink-striker-preview-${clip.name}.mp4`;
  const cover = clip.name === 'portrait' ? 'covers/cover-800x1200.png' : 'covers/cover-1920x1080.png';
  const fadeStart = 17.2;
  const filter = [
    `[0:v]scale=${clip.w}:${clip.h}:force_original_aspect_ratio=increase,crop=${clip.w}:${clip.h},setsar=1,trim=end_frame=999[bg]`,
    `[1:v]scale=${clip.w}:${clip.h},setsar=1,fps=30[fg]`,
    `[fg]trim=start=0.6:end=18.2,setpts=PTS-STARTPTS,` +
      `fade=t=out:st=${fadeStart - 1.2}:d=0.6[body]`,
    `[bg][body]concat=n=2:v=1:a=0[v]`,
  ].join(';');
  try {
    execFileSync(
      'ffmpeg',
      ['-y', '-loop', '1', '-t', '1.2', '-i', cover, '-i', path,
        '-filter_complex', filter, '-map', '[v]',
        '-c:v', 'libx264', '-preset', 'slow', '-crf', '20',
        '-pix_fmt', 'yuv420p', '-r', '30', '-an', '-movflags', '+faststart', out],
      { stdio: 'pipe' },
    );
    console.log('wrote', out);
  } catch (e) {
    console.error('ffmpeg failed', clip.name, String(e.stderr || e).slice(0, 400));
  }
}
