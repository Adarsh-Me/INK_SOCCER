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
  if (opts.init) await p.addInitScript(opts.init);
  await p.goto(URL, { waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 }).catch(e => errors.push(label + ':NOREADY'));
  await p.waitForTimeout(1500);
  if (opts.touch) await p.evaluate(() => document.body.classList.add('touch'));
  try { await fn(p); } catch (e) { log(label + '-FAILED', { err: String(e).slice(0, 300) }); try { await p.screenshot({ path: `${SHOTS}/${label}-fail.png` }); } catch { } }
  await ctx.close();
}
const st = async (p) => { const s = await p.evaluate(() => window.__STRIKER__.stats()); return { phase: s.phase, menu: await p.evaluate(() => window.__STRIKER__.menu.isOpen()), sc: await p.evaluate(() => window.__STRIKER__.scorecard.isOpen()), cam: s.cameraMode }; };
const model = (p) => p.evaluate(() => window.__STRIKER__.menu.model());
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png` });
const toMenu = async (p) => { await p.evaluate(() => window.__STRIKER__.scorecard.hide()); await p.evaluate(() => window.__STRIKER__.setPhase('menu')); await p.waitForTimeout(400); };
const analyse = async (p, region) => {
  const d = (await p.screenshot({ type: 'png' })).toString('base64');
  return p.evaluate(async ({ d, region }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + d; await img.decode();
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

// ================= D: kit -> does the 3D kit change? =================
await withPage(async (p) => {
  await p.evaluate(() => window.__STRIKER__.menu.open('kit'));
  await p.waitForTimeout(700);
  log('D1-saved-before', await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1') || '{}').customKit ?? null));
  await p.evaluate(() => window.__STRIKER__.menu.close());
  await p.waitForTimeout(500);
  const base = await analyse(p, [0, 60, 640, 700]);
  const noise = await analyse(p, [0, 60, 640, 700]);
  await p.evaluate(() => window.__STRIKER__.menu.open('kit')); await p.waitForTimeout(500);
  await shot(p, 'D-kit-screen');
  await p.locator('.im-swatch-btn[aria-label="SHIRT COLOUR #3ddc68"]').click();
  await p.waitForTimeout(700);
  log('D2-after-paint', { custom: await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1') || '{}').customKit), previewTorso: await p.evaluate(() => { const t = document.querySelectorAll('.im-section div[style*="104px"]'); return t.length ? getComputedStyle(t[0]).backgroundColor : null; }) });
  await p.evaluate(() => window.__STRIKER__.menu.close()); await p.waitForTimeout(500);
  const painted = await analyse(p, [0, 60, 640, 700]);
  await shot(p, 'D-painted-world');
  await p.evaluate(() => window.__STRIKER__.menu.open('kit')); await p.waitForTimeout(400);
  await p.locator('.im-cta', { hasText: 'RESET TO KIT' }).click();
  await p.waitForTimeout(600);
  await p.evaluate(() => window.__STRIKER__.menu.close()); await p.waitForTimeout(500);
  const reset = await analyse(p, [0, 60, 640, 700]);
  log('D3-3d-colour', { base, noise, painted, reset, savedAfterReset: await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1') || '{}').customKit ?? null) });
  // after a reload, does the kit screen show the SAVED tint or the base kit?
  await p.evaluate(() => { localStorage.setItem('ink.progress.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('ink.progress.v1')), customKit: { j: 0x3ddc68, s: 0x9fb4d8, k: 0x3ddc68 } })); });
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 }); await p.waitForTimeout(1200);
  await p.evaluate(() => window.__STRIKER__.menu.open('kit')); await p.waitForTimeout(600);
  log('D4-reload-preview', {
    saved: await p.evaluate(() => JSON.parse(localStorage.getItem('ink.progress.v1') || '{}').customKit),
    jerseyPicked: await p.evaluate(() => { const b = [...document.querySelectorAll('.im-swatch-btn')].find(e => e.classList.contains('sel')); return b ? b.getAttribute('aria-label') : null; }),
    worldGreen: await (async () => { await p.evaluate(() => window.__STRIKER__.menu.close()); await p.waitForTimeout(400); return analyse(p, [0, 60, 640, 700]); })(),
  });
  await shot(p, 'D-reload-kit');
}, 'D');

// ================= F: reset all progress =================
await withPage(async (p) => {
  await p.locator('.im-screen.active .im-cta').first().click();
  await p.waitForTimeout(800);
  await p.evaluate(() => window.__STRIKER__.setScore(4, 0));
  await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
  await p.waitForTimeout(1100);
  await p.evaluate(() => window.__STRIKER__.scorecard.hide());
  await toMenu(p);
  await p.evaluate(() => window.__STRIKER__.menu.open('settings'));
  await p.waitForTimeout(500);
  const before = await model(p);
  const box = await p.locator('.im-cta.ghost', { hasText: 'RESET' }).boundingBox();
  const target = await p.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : null; }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await p.locator('.im-cta.ghost', { hasText: 'RESET' }).click();
  await p.waitForTimeout(400);
  const armed = await p.evaluate(() => { const b = [...document.querySelectorAll('.im-cta')].find(e => /CONFIRM|RESET ALL/.test(e.textContent)); return { text: b?.textContent, armed: b?.dataset?.armed, color: b?.style?.color }; });
  log('F1-arm', { box, target, phaseAfterFirstClick: (await st(p)).phase, armed, menuOpen: (await st(p)).menu });
  await shot(p, 'F-armed');
  await p.locator('.im-cta.ghost', { hasText: 'CONFIRM' }).click();
  await p.waitForTimeout(800);
  const after = await model(p);
  log('F2-reset', { before: { played: before.totals.played, wins: before.season.wins, coins: before.coins, match: before.season.match }, after: { played: after.totals.played, wins: after.season.wins, coins: after.coins, match: after.season.match, kits: after.kits.map(k => k.id + ':' + k.unlocked), equipped: after.equippedKitId }, toast: await p.evaluate(() => document.querySelector('.im-toast')?.textContent) });
  await p.evaluate(() => window.__STRIKER__.menu.open('home')); await p.waitForTimeout(400);
  log('F3-home', { text: await p.evaluate(() => [...document.querySelectorAll('.im-screen.active .im-stat')].map(e => e.textContent)), dots: await p.evaluate(() => [...document.querySelectorAll('.im-screen.active .im-dot')].map(e => e.className)) });
  await shot(p, 'F-home');
}, 'F');

// ================= M: mobile 390x844 =================
await withPage(async (p) => {
  const fit = await p.evaluate(() => {
    const out = {};
    for (const id of ['home', 'kit', 'stats', 'settings']) {
      window.__STRIKER__.menu.open(id);
      const card = document.querySelector('.im-screen.active .im-card');
      const stage = document.querySelector('.im-stage');
      out[id] = card ? { scroll: card.scrollHeight, client: card.clientHeight, over: card.scrollHeight - card.clientHeight, cardBottom: +card.getBoundingClientRect().bottom.toFixed(1), cardTop: +card.getBoundingClientRect().top.toFixed(1), stageBottom: +stage.getBoundingClientRect().bottom.toFixed(1) } : null;
    }
    return out;
  });
  log('M1-fit-390x844', fit);
  const sizes = await p.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
    return { cta: r('.im-screen.active .im-cta'), tab: r('.im-tab'), opt: r('.im-opt'), slot: r('.im-slot'), arrow: r('.im-arrow'), swatch: r('.im-swatch-btn'), dot: r('.im-dot'), switchRow: r('.im-toggle[role=switch]'), xp: r('.im-xp') };
  });
  log('M2-tap-targets', sizes);
  // is #touch visible / clickable behind the menu?
  log('M3-touch-overlap', await p.evaluate(() => {
    const reach = (x, y) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}#${e.id}.${e.className}`.slice(0, 50) : null; };
    const tb = document.querySelector('#t-kick').getBoundingClientRect();
    const stick = document.querySelector('#t-stick-base').getBoundingClientRect();
    return { touchDisplay: getComputedStyle(document.getElementById('touch')).display, touchZ: getComputedStyle(document.getElementById('touch')).zIndex, menuZ: getComputedStyle(document.getElementById('menu-root')).zIndex, atKick: reach(tb.x + tb.width / 2, tb.y + tb.height / 2), atStick: reach(stick.x + stick.width / 2, stick.y + stick.height / 2), kickBox: { x: +tb.x.toFixed(0), y: +tb.y.toFixed(0), w: +tb.width.toFixed(0), h: +tb.height.toFixed(0) } };
  }));
  await shot(p, 'M-mobile-home');
  await p.evaluate(() => window.__STRIKER__.menu.open('kit')); await p.waitForTimeout(300); await shot(p, 'M-mobile-kit');
  await p.evaluate(() => window.__STRIKER__.menu.open('settings')); await p.waitForTimeout(300); await shot(p, 'M-mobile-settings');
  // chip-band conflict at phone size
  await p.evaluate(() => window.__STRIKER__.menu.open('home')); await p.waitForTimeout(300);
  const h = 844, w = 390;
  const s = Math.min(Math.max(h / 810, 0.62), 1.6);
  const pw = Math.min(680 * s, w - 24 * s), ph = Math.min(478 * s, h - 24 * s);
  const titleSize = Math.min(78 * s, pw * 0.155);
  const cw = 208 * s, ch = 46 * s, gap = 18 * s;
  const py = h * 0.5 - ph / 2;
  const x0 = w / 2 - (cw * 2 + gap) / 2, cy = py + titleSize + 228 * s;
  const inside = [x0 + cw / 2, cy + ch / 2];
  log('M4-chipband', { striker: [+x0.toFixed(0), +cy.toFixed(0), +(x0 + cw).toFixed(0), +(cy + ch).toFixed(0)], probe: inside.map(v => +v.toFixed(0)), elAtProbe: await p.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}`.slice(0, 60) : null; }, { x: inside[0], y: inside[1] }) });
  await p.mouse.click(inside[0], inside[1]);
  await p.waitForTimeout(600);
  log('M5-tap-in-band', await st(p));
  await shot(p, 'M-mobile-after-tap');
}, 'M', { viewport: { width: 390, height: 844 }, touch: true });

// ================= N: midnight daily rollover =================
await withPage(async (p) => {
  // mark today's daily done, then move the clock past midnight with the menu open
  await p.evaluate(() => window.__STRIKER__.menu.open('home'));
  await p.waitForTimeout(300);
  const before = await p.evaluate(() => ({ ready: window.__STRIKER__.menu.model().daily.ready, pill: document.querySelector('.im-screen.active .im-pill')?.textContent, cta: document.querySelector('.im-screen.active .im-cta')?.textContent }));
  await p.clock.install({ time: new Date('2026-12-14T23:59:00') });
  await p.waitForTimeout(200);
  await p.evaluate(() => window.__STRIKER__.menu.open('home'));
  await p.waitForTimeout(400);
  const pre = await p.evaluate(() => ({ ready: window.__STRIKER__.menu.model().daily.ready, pill: document.querySelector('.im-screen.active .im-pill')?.textContent }));
  // finish a daily match so dailyDate = today
  await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
  await p.waitForTimeout(300);
  // force dailyDone by running the daily path through the model-independent path: mark via a real daily run
  await p.evaluate(() => { const m = window.__STRIKER__.menu; m.open('home'); });
  await p.waitForTimeout(200);
  // cycle to DAILY and play it
  for (let i = 0; i < 4; i++) { const t = await p.evaluate(() => document.querySelector('.im-screen.active .im-cta')?.textContent || ''); if (t.includes('DAILY')) break; await p.locator('.im-screen.active .im-arrow').nth(1).click(); await p.waitForTimeout(150); }
  await p.locator('.im-screen.active .im-cta').first().click();
  await p.waitForTimeout(700);
  await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
  await p.waitForTimeout(900);
  await p.evaluate(() => window.__STRIKER__.scorecard.hide());
  await p.evaluate(() => window.__STRIKER__.setPhase('menu'));
  await p.waitForTimeout(500);
  const doneToday = await p.evaluate(() => ({ ready: window.__STRIKER__.menu.model().daily.ready, pill: document.querySelector('.im-screen.active .im-pill')?.textContent, stat: [...document.querySelectorAll('.im-screen.active .im-stat')].map(e => e.textContent) }));
  // now jump past midnight while the menu stays open
  await p.clock.fastForward('00:02:00');
  await p.waitForTimeout(600);
  const afterMidnight = await p.evaluate(() => ({ modelReady: window.__STRIKER__.menu.model().daily.ready, pill: document.querySelector('.im-screen.active .im-pill')?.textContent, stat: [...document.querySelectorAll('.im-screen.active .im-stat')].map(e => e.textContent) }));
  log('N-daily-rollover', { before, pre, doneToday, afterMidnight });
  await shot(p, 'N-rollover');
}, 'N');
console.log('ERRORS ' + JSON.stringify(errors.slice(0, 14)));
await browser.close();
