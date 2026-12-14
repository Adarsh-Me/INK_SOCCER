import { chromium } from 'playwright';
import fs from 'node:fs';
const SHOTS = 'C:/Users/prabhat/AppData/Local/Temp/rev-shots';
fs.mkdirSync(SHOTS, { recursive: true });
const URL = 'http://127.0.0.1:5173/?environment=local';
const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const log = (k, v) => console.log(k, JSON.stringify(v));
const errors = [];

async function withPage(fn, label, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1280, height: 720 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${label}:PAGEERROR:${String(e).slice(0, 300)}`));
  p.on('console', m => { if (m.type() === 'error') errors.push(`${label}:CONSOLE:${m.text().slice(0, 200)}`); });
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
  await p.waitForTimeout(1400);
  await p.evaluate((t) => document.body.classList.toggle('touch', !!t), opts.touch ?? false);
  try { await fn(p); } catch (e) { log(label + '-FAILED', { err: String(e).slice(0, 260) }); try { await p.screenshot({ path: `${SHOTS}/${label}-fail.png` }); } catch { } }
  await ctx.close();
}
const st = async (p) => { const s = await p.evaluate(() => window.__STRIKER__.stats()); return { phase: s.phase, menu: await p.evaluate(() => window.__STRIKER__.menu.isOpen()), sc: await p.evaluate(() => window.__STRIKER__.scorecard.isOpen()), score: s.score, cam: s.cameraMode }; };
const model = (p) => p.evaluate(() => window.__STRIKER__.menu.model());
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` });
const toMenu = async (p) => { await p.evaluate(() => window.__STRIKER__.scorecard.hide()); await p.evaluate(() => window.__STRIKER__.setPhase('menu')); await p.waitForTimeout(400); };

// ================= A: click PLAY =================
await withPage(async (p) => {
  const cta = await p.locator('.im-screen.active .im-cta').first();
  log('A0', { text: await cta.textContent(), box: await cta.boundingBox(), visible: await cta.isVisible() });
  await cta.click();
  await p.waitForTimeout(1100);
  log('A1-after-click', { ...(await st(p)), menuRootOpen: await p.locator('#menu-root.open').count() });
  await shot(p, 'A-play');
}, 'A');

// ================= B: finish -> scorecard -> MENU =================
await withPage(async (p) => {
  await p.locator('.im-screen.active .im-cta').first().click();
  await p.waitForTimeout(900);
  await p.evaluate(() => window.__STRIKER__.setScore(2, 1));
  await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
  await p.waitForTimeout(1300);
  log('B1-scorecard', {
    st: await st(p),
    card: await p.evaluate(() => { const r = document.querySelector('.im-score'); return r ? { title: r.querySelector('.ft')?.textContent, verdict: r.querySelector('.verdict')?.textContent, score: r.querySelector('.score')?.textContent, teams: [...r.querySelectorAll('.team')].map(e => e.textContent), actions: [...r.querySelectorAll('.acts button')].map(e => e.textContent), ribbon: r.querySelector('.im-pill')?.textContent ?? null, bars: r.querySelectorAll('.bar-row').length } : null; }),
  });
  await shot(p, 'B-scorecard');
  const m1 = await model(p);
  log('B2-model', { totals: m1.totals, xp: m1.xp, level: m1.level, coins: m1.coins, kits: m1.kits.map(k => k.id + ':' + k.unlocked) });
  await p.locator('.im-score .acts button', { hasText: 'MENU' }).click();
  await p.waitForTimeout(1000);
  const homeText = await p.evaluate(() => [...document.querySelectorAll('.im-screen.active .im-stat')].map(e => e.textContent).concat([document.querySelector('.im-screen.active .im-cta')?.textContent]));
  log('B3-back', { ...(await st(p)), screen: await p.evaluate(() => window.__STRIKER__.menu.current()), homeText, history: (await model(p)).totals.played });
  await shot(p, 'B-home-after');
  // double-record guard: finished again with no new match
  await p.evaluate(() => window.__STRIKER__.setPhase('finished')); await p.waitForTimeout(800);
  const h1 = (await model(p)).totals.played;
  await p.evaluate(() => window.__STRIKER__.scorecard.hide());
  await p.evaluate(() => window.__STRIKER__.setPhase('menu')); await p.waitForTimeout(400);
  log('B4-double', { historyAfterOneFakeFinish: h1, historyAfterBack: (await model(p)).totals.played });
}, 'B');

// ================= C: settings persist across reload =================
await withPage(async (p) => {
  await p.evaluate(() => window.__STRIKER__.menu.open('settings'));
  await p.waitForTimeout(400);
  // volume -> 30 via the real range input
  await p.locator('#im-set-volume').fill('30');
  await p.locator('#im-set-volume').dispatchEvent('change');
  await p.locator('.im-opt', { hasText: 'BROADCAST' }).click();
  await p.locator('.im-opt', { hasText: 'HARD' }).click();
  await p.locator('.im-toggle[role="switch"]').click();   // hints off
  await p.waitForTimeout(500);
  log('C1-after-change', { settings: (await model(p)).settings, cam: (await st(p)).cam, audio: await p.evaluate(() => window.__STRIKER__.audioState()) });
  await shot(p, 'C-settings');
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
  await p.waitForTimeout(1500);
  log('C2-after-reload', { settings: (await model(p)).settings, cam: (await st(p)).cam, audio: await p.evaluate(() => window.__STRIKER__.audioState()) });
  await shot(p, 'C-after-reload');
}, 'C');

// ================= D: kit locker =================
await withPage(async (p) => {
  const analyse = async (region) => {
    const d = (await p.screenshot({ type: 'png' })).toString('base64');
    return p.evaluate(async ({ d, region }) => {
      const img = new Image(); img.src = d; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const [x0, y0, x1, y1] = region;
      const px = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let blue = 0, green = 0, n = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i], gg = px[i + 1], bb = px[i + 2];
        if (bb - r > 40 && bb - gg > 18) blue++;
        if (gg - r > 40 && gg - bb > 20) green++;
        n++;
      }
      return { bluePct: +(100 * blue / n).toFixed(2), greenPct: +(100 * green / n).toFixed(2) };
    }, { d, region });
  };
  await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
  await p.waitForTimeout(700);
  const tiles = await p.evaluate(() => [...document.querySelectorAll('.im-kit-tile')].map(e => ({ text: e.textContent, disabled: e.disabled, locked: e.classList.contains('locked') })));
  log('D1-tiles', tiles);
  // click the locked FROST tile
  const frostIdx = tiles.findIndex(t => /FROST/.test(t.text));
  await p.locator('.im-kit-tile').nth(frostIdx).click({ force: true });
  await p.waitForTimeout(500);
  log('D2-locked-click', { equipped: (await model(p)).equippedKitId, custom: await p.evaluate(() => localStorage.getItem('ink.progress.v1')) });
  // 3D baseline + paint the shirt green
  await p.evaluate(() => window.__STRIKER__.menu.close());
  await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
  await p.waitForTimeout(400);
  const base = await analyse([0, 60, 640, 700]);
  await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
  await p.waitForTimeout(400);
  await p.locator('.im-swatch-btn[aria-label="SHIRT COLOUR #3ddc68"]').click();
  await p.waitForTimeout(600);
  const after = await analyse([0, 60, 640, 700]);
  log('D3-paint-green', { base, after, custom: (await model(p)).kits.length, saved: await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1') || '{}').customKit) });
  await shot(p, 'D-painted');
  await p.locator('.im-cta', { hasText: 'RESET TO KIT' }).click();
  await p.waitForTimeout(600);
  const reset = await analyse([0, 60, 640, 700]);
  log('D4-reset', { reset, saved: await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1') || '{}').customKit) });
}, 'D');

// ================= E: mode cycler =================
await withPage(async (p) => {
  await p.evaluate(() => window.__STRIKER__.menu.open('home'));
  await p.waitForTimeout(300);
  const cycle = [];
  for (let i = 0; i < 4; i++) {
    cycle.push(await p.evaluate(() => { const a = document.querySelector('.im-screen.active'); const pill = a?.querySelector('.im-pill'); return { pill: pill?.textContent, cta: a?.querySelector('.im-cta')?.textContent, gold: pill?.classList.contains('gold'), blurb: a?.querySelector('.im-card-sub')?.textContent }; }));
    await p.locator('.im-screen.active .im-arrow').nth(1).click(); await p.waitForTimeout(220);
  }
  log('E1-cycle', cycle);
  const res = {};
  for (const want of ['SEASON', 'DAILY', 'FRIENDLY']) {
    await p.evaluate(() => window.__STRIKER__.menu.open('home')); await p.waitForTimeout(150);
    for (let i = 0; i < 4; i++) {
      const t = await p.evaluate(() => document.querySelector('.im-screen.active .im-cta')?.textContent || '');
      if ((want === 'SEASON' && t.includes('SEASON')) || (want === 'DAILY' && t.includes('DAILY')) || (want === 'FRIENDLY' && !t.includes('SEASON') && !t.includes('DAILY'))) break;
      await p.locator('.im-screen.active .im-arrow').nth(1).click(); await p.waitForTimeout(140);
    }
    const cta = await p.evaluate(() => document.querySelector('.im-screen.active .im-cta')?.textContent);
    await p.locator('.im-screen.active .im-cta').first().click();
    await p.waitForTimeout(900);
    const started = (await st(p)).phase;
    await p.evaluate(() => window.__STRIKER__.setScore(3, 0));
    await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
    await p.waitForTimeout(1100);
    res[want] = {
      cta, started,
      cardTitle: await p.evaluate(() => document.querySelector('.im-score .ft')?.textContent),
      ribbon: await p.evaluate(() => document.querySelector('.im-score .im-pill')?.textContent ?? null),
      acts: await p.evaluate(() => [...document.querySelectorAll('.im-score .acts button')].map(e => e.textContent)),
    };
    await p.evaluate(() => window.__STRIKER__.scorecard.hide());
    await toMenu(p);
  }
  log('E2-modes', res);
  const m = await model(p);
  log('E3-model', { season: m.season, totals: m.totals, level: m.level, coins: m.coins, kits: m.kits.map(k => k.id + ':' + k.unlocked) });
  await shot(p, 'E-home');
}, 'E');

// ================= F: reset all progress (two-tap) =================
await withPage(async (p) => {
  await p.locator('.im-screen.active .im-cta').first().click();
  await p.waitForTimeout(800);
  await p.evaluate(() => window.__STRIKER__.setScore(4, 0));
  await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
  await p.waitForTimeout(1100);
  await p.evaluate(() => window.__STRIKER__.scorecard.hide());
  await toMenu(p);
  await p.evaluate(() => window.__STRIKER__.menu.open('settings'));
  await p.waitForTimeout(400);
  const before = await model(p);
  const btn = p.locator('.im-cta', { hasText: 'RESET ALL PROGRESS' });
  await btn.click(); await p.waitForTimeout(250);
  const armed = await p.evaluate(() => { const b = [...document.querySelectorAll('.im-cta')].find(e => e.textContent.includes('CONFIRM')); return b ? { text: b.textContent, color: b.style.color, armed: b.dataset.armed } : null; });
  await shot(p, 'F-armed');
  await p.evaluate(() => { const b = [...document.querySelectorAll('.im-cta')].find(e => e.textContent.includes('CONFIRM')); b.click(); });
  await p.waitForTimeout(700);
  const after = await model(p);
  log('F1-reset', { before: { totals: before.totals, level: before.level, coins: before.coins, season: before.season.match, kits: before.kits.map(k => k.id + ':' + k.unlocked) }, armed, after: { totals: after.totals, level: after.level, coins: after.coins, season: after.season.match, kits: after.kits.map(k => k.id + ':' + k.unlocked) }, toast: await p.evaluate(() => document.querySelector('.im-toast')?.textContent) });
  await p.evaluate(() => window.__STRIKER__.menu.open('home'));
  await p.waitForTimeout(400);
  log('F2-home-after', { text: await p.evaluate(() => [...document.querySelectorAll('.im-screen.active .im-stat')].map(e => e.textContent)) });
  await shot(p, 'F-home-reset');
}, 'F');

console.log('ERRORS ' + JSON.stringify(errors.slice(0, 12)));
await browser.close();
