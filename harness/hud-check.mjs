// HUD verification: ability-rect paint/hit contract, hint fade, marker backing,
// menu fallback + real pointer clicks on the live build.
// Usage: node harness/hud-check.mjs [--url=http://127.0.0.1:5173]
import { chromium } from 'playwright';

const base = process.argv.find((a) => a.startsWith('--url='))?.split('=')[1] ?? 'http://127.0.0.1:5173';
const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(detail));
}
const r2 = (v) => Math.round(v * 100) / 100;

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));

try {
  await page.addInitScript(() => { try { localStorage.setItem('ink.onboarded', '1'); } catch { /* ignore */ } });
  await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 45000 });
  await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('gone'), null, { timeout: 20000 });
  await page.evaluate(async () => {
    await document.fonts.load('800 20px "InkPixel"');
    await document.fonts.load('800 20px "InkDisplay"');
    await document.fonts.ready;
  });
  await page.waitForTimeout(350);

  // ── Direct Hud instance on an overlay canvas (transparent backdrop, so pixel
  //    probes measure exactly what the HUD painted) ───────────────────────────
  await page.evaluate(async () => {
    const mod = await import('/src/ui/hud.ts');
    const session = await import('/src/core/session.ts');
    const canvas = document.createElement('canvas');
    canvas.id = 'hudtest';
    canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;';
    document.body.appendChild(canvas);
    const hud = new mod.Hud(canvas);
    hud.resize(1280, 720, 1);
    const makeState = (over = {}) => ({
      phase: 'play', time: 291, countdownT: 0, score: [0, 0], scorerName: '', lastEvent: '',
      paused: false, alpha: 1, menuOverlay: false, hints: true,
      player: {
        stamina: 100, charge: 0, charging: false, speedKmh: 0, hasBall: false, slideReady: true,
        sprintReady: 1, dodgeReady: 1, dodgeActive: 0, tackleReady: 1, jumpReady: 1, punchReady: 1, throwReady: 1,
      },
      ball: { x: 0, z: 0, ownerTeam: -1 },
      players: [],
      cameraMode: 'chase', touch: false, goalFlash: 0,
      ...over,
    });
    window.__HUDT__ = { hud, canvas, makeState, session, ctx: canvas.getContext('2d'), stats: { shots: 0, passes: 0, tacklesWon: 0, saves: 0 } };
  });

  // ── 1. Striker ability chips: debugAbilityRects == painted parallelograms ──
  const striker = await page.evaluate(() => {
    const T = window.__HUDT__;
    const { hud, ctx, makeState, session, stats } = T;
    session.setHuman(0, 'striker');
    hud.resize(1280, 720, 1);
    hud.render(makeState(), stats, [], 0.016, 1.0);
    const s = 720 / 810;
    const rects = hud.debugAbilityRects();
    const again = hud.abilityRects(s);
    const alphaAt = (x, y) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[3];
    const rgbAt = (x, y) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data);
    const badInside = [], badOutside = [], badHit = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const inside = {
        centre: [r.x + r.skew * 0.5 + r.w / 2, r.y + r.h / 2],
        topLeft: [r.x + r.skew + 4, r.y + 4],
        topRight: [r.x + r.skew + r.w - 4, r.y + 4],
        bottomLeft: [r.x + 4, r.y + r.h - 4],
        bottomRight: [r.x + r.w - 4, r.y + r.h - 4],
      };
      for (const [k, p] of Object.entries(inside)) {
        if (alphaAt(p[0], p[1]) < 200) badInside.push({ i, k, a: alphaAt(p[0], p[1]) });
      }
      const outside = {
        left: [r.x + r.skew * 0.5 - 8, r.y + r.h / 2],
        right: [r.x + r.skew * 0.5 + r.w + 8, r.y + r.h / 2],
        topLeftAabb: [r.x + 1, r.y + 1],
        bottomRightAabb: [r.x + r.skew + r.w - 1, r.y + r.h - 1],
      };
      // Chips are stacked with only a 6*s gap, so an 8 px vertical probe is only
      // free above the first chip and below the last one (the rest is the
      // neighbouring chip's body).
      if (i === 0) outside.top = [r.x + r.skew + r.w / 2, r.y - 8];
      if (i === rects.length - 1) outside.bottom = [r.x + r.w / 2, r.y + r.h + 8];
      for (const [k, p] of Object.entries(outside)) {
        if (alphaAt(p[0], p[1]) > 3) badOutside.push({ i, k, a: alphaAt(p[0], p[1]) });
      }
      // hit test: centre hits, above / left-of-slant / top-left AABB corner miss
      const hitCentre = hud.hitAbility(r.x + r.skew * 0.5 + r.w / 2, r.y + r.h / 2);
      const hitAbove = hud.hitAbility(r.x + r.skew + r.w / 2, r.y - 5);
      const hitLeft = hud.hitAbility(r.x - 5, r.y + r.h / 2);
      const hitSlantCorner = hud.hitAbility(r.x + 1.5, r.y + 1.5);
      if (hitCentre !== r.action) badHit.push({ i, what: 'centre', got: hitCentre });
      if (hitAbove !== null) badHit.push({ i, what: 'above', got: hitAbove });
      if (hitLeft !== null) badHit.push({ i, what: 'left', got: hitLeft });
      if (hitSlantCorner !== null) badHit.push({ i, what: 'slantCorner', got: hitSlantCorner });
    }
    const centre = rects[0];
    const centreRgb = rgbAt(centre.x + centre.skew * 0.5 + centre.w / 2, centre.y + centre.h / 2);
    const last = rects[rects.length - 1];
    const expectX = 1280 - 18 * s - 122 * s - 8 * s;
    const expectBottom = 720 - 72 * s;
    const sameAsPublic = rects.length === again.length && rects.every((r, i) => ['action', 'x', 'y', 'w', 'h', 'skew'].every((k) => r[k] === again[i][k]));
    return {
      actions: rects.map((r) => r.action),
      rects: rects.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, skew: r.skew })),
      sameAsPublic,
      xOk: Math.abs(rects[0].x - expectX) < 0.001,
      bottomOk: Math.abs(last.y + last.h - expectBottom) < 0.001,
      allInViewport: rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w + r.skew <= 1280 && r.y + r.h <= 720),
      badInside, badOutside, badHit,
      centreRgb,
    };
  });
  check('striker-chips-geometry',
    striker.actions.join(',') === 'shoot,pass,lob,flick,jump,tackle,dodge,sprint'
      && striker.sameAsPublic && striker.xOk && striker.bottomOk && striker.allInViewport,
    { actions: striker.actions, xOk: striker.xOk, bottomOk: striker.bottomOk, allInViewport: striker.allInViewport, sameAsPublic: striker.sameAsPublic });
  check('striker-chips-painted-inside-rects', striker.badInside.length === 0, { bad: striker.badInside.slice(0, 4) });
  check('striker-chips-empty-outside-rects', striker.badOutside.length === 0, { bad: striker.badOutside.slice(0, 4) });
  check('striker-chips-hit-test-matches', striker.badHit.length === 0, { bad: striker.badHit.slice(0, 4) });
  check('striker-chips-ready-fill-green', striker.centreRgb[1] > striker.centreRgb[0] + 25 && striker.centreRgb[1] > striker.centreRgb[2] + 15,
    { centreRgb: striker.centreRgb });

  // ── 2. Keeper chips (5 rows) ───────────────────────────────────────────────
  const keeper = await page.evaluate(() => {
    const T = window.__HUDT__;
    const { hud, ctx, makeState, session, stats } = T;
    session.setHuman(1, 'keeper');
    hud.resize(1280, 720, 1);
    hud.render(makeState(), stats, [], 0.016, 1.0);
    const rects = hud.debugAbilityRects();
    const alphaAt = (x, y) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[3];
    const badInside = [], badOutside = [], badHit = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      for (const [k, p] of Object.entries({
        centre: [r.x + r.skew * 0.5 + r.w / 2, r.y + r.h / 2],
        topLeft: [r.x + r.skew + 4, r.y + 4],
        bottomRight: [r.x + r.w - 4, r.y + r.h - 4],
      })) if (alphaAt(p[0], p[1]) < 200) badInside.push({ i, k });
      const outside = {
        left: [r.x + r.skew * 0.5 - 8, r.y + r.h / 2],
        right: [r.x + r.skew * 0.5 + r.w + 8, r.y + r.h / 2],
        topLeftAabb: [r.x + 1, r.y + 1],
      };
      if (i === 0) outside.top = [r.x + r.skew + r.w / 2, r.y - 8];
      if (i === rects.length - 1) outside.bottom = [r.x + r.w / 2, r.y + r.h + 8];
      for (const [k, p] of Object.entries(outside)) if (alphaAt(p[0], p[1]) > 3) badOutside.push({ i, k });
      const hit = hud.hitAbility(r.x + r.skew * 0.5 + r.w / 2, r.y + r.h / 2);
      if (hit !== r.action) badHit.push({ i, got: hit });
    }
    const out = {
      actions: rects.map((r) => r.action),
      n: rects.length,
      top: Math.round(rects[0].y * 100) / 100,
      bottom: Math.round((rects[4].y + rects[4].h) * 100) / 100,
      inViewport: rects.every((r) => r.y >= 0 && r.y + r.h <= 720 && r.x + r.w + r.skew <= 1280),
      badInside, badOutside, badHit,
    };
    session.setHuman(0, 'striker');
    return out;
  });
  check('keeper-chips-geometry', keeper.n === 5 && keeper.actions.join(',') === 'punch,throw,jump,diveL,diveR' && keeper.inViewport, keeper);
  check('keeper-chips-painted-in-rects', keeper.badInside.length === 0 && keeper.badOutside.length === 0 && keeper.badHit.length === 0,
    { badInside: keeper.badInside, badOutside: keeper.badOutside, badHit: keeper.badHit });

  // ── 3. Ability column stays on-screen at every target resolution ───────────
  const sizes = await page.evaluate(() => {
    const T = window.__HUDT__;
    const { hud, makeState, session, stats } = T;
    session.setHuman(0, 'striker');
    const out = [];
    for (const [w, h] of [[1280, 720], [1920, 1080], [907, 510], [800, 450], [640, 360], [412, 915]]) {
      hud.resize(w, h, 1);
      hud.render(makeState({ time: 291, touch: w < 500 }), stats, [], 0.016, 1.0);
      const s = Math.max(0.62, Math.min(1.6, h / 810));
      const rects = hud.debugAbilityRects();
      const last = rects[rects.length - 1];
      const centreHit = rects.every((r) => hud.hitAbility(r.x + r.skew * 0.5 + r.w / 2, r.y + r.h / 2) === r.action);
      const compact = w < Math.max(780 * s, 560);
      if (compact) {
        out.push({ size: w + 'x' + h, compact: true, n: rects.length, hiddenOk: rects.length === 0 });
        continue;
      }
      out.push({
        size: w + 'x' + h, n: rects.length,
        inViewport: rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w + r.skew <= w && r.y + r.h <= h),
        rightOk: Math.abs(rects[0].x + rects[0].w + rects[0].skew - (w - 18 * s)) < 0.01,
        bottomOk: Math.abs(last.y + last.h - (h - 72 * s)) < 0.01,
        centreHit,
      });
    }
    hud.resize(1280, 720, 1);
    return out;
  });
  const sizesOk = sizes.every((x) => (x.compact ? x.hiddenOk : (x.n === 8 && x.inViewport && x.rightOk && x.bottomOk && x.centreHit)));
  check('ability-column-fits-all-sizes', sizesOk, sizes);

  // ── 4. Controls ribbon: visible at kickoff, visible in play, fades when the
  //       player moves, hidden when hints are off ─────────────────────────────
  const hints = await page.evaluate(() => {
    const T = window.__HUDT__;
    const { hud, ctx, makeState, stats } = T;
    hud.resize(1280, 720, 1);
    const count = (thr = 60) => {
      const d = ctx.getImageData(560, 110, 160, 32).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > thr) n++;
      return n;
    };
    const reset = () => { hud.hintAlpha = 0; hud.hintMove = 0; hud.hintBlocked = false; };
    // countdown
    reset();
    let st = makeState({ phase: 'countdown', countdownT: 2.8, time: 300 });
    for (let i = 0; i < 20; i++) hud.render(st, stats, [], 0.016, i * 0.016);
    const countdown = count();
    // play, stationary
    reset();
    st = makeState({ phase: 'play', time: 299, player: { ...makeState().player, speedKmh: 0 } });
    for (let i = 0; i < 20; i++) hud.render(st, stats, [], 0.016, i * 0.016);
    const stationary = count();
    // play, moving for 1.5 s then standing still: must stay dismissed (latch)
    reset();
    const moving = makeState({ phase: 'play', time: 299, player: { ...makeState().player, speedKmh: 14 } });
    for (let i = 0; i < 30; i++) hud.render(moving, stats, [], 0.05, i * 0.05);
    const still = makeState({ phase: 'play', time: 299, player: { ...makeState().player, speedKmh: 0 } });
    for (let i = 0; i < 45; i++) hud.render(still, stats, [], 0.05, 1.5 + i * 0.05);
    const afterMove = count();
    // hints off
    reset();
    st = makeState({ phase: 'play', time: 299, hints: false });
    for (let i = 0; i < 20; i++) hud.render(st, stats, [], 0.016, i * 0.016);
    const hintsOff = count();
    // The DOM onboarding strip (#onboard) owns the band while it is visible:
    // the canvas ribbon must yield, then take over once it is dismissed.
    reset();
    const onboardEl = document.getElementById('onboard');
    if (onboardEl) onboardEl.classList.remove('hidden');
    st = makeState({ phase: 'countdown', countdownT: 2.8, time: 300 });
    for (let i = 0; i < 20; i++) hud.render(st, stats, [], 0.016, i * 0.016);
    const whileOnboarding = count();
    if (onboardEl) onboardEl.classList.add('hidden');
    reset();
    for (let i = 0; i < 20; i++) hud.render(st, stats, [], 0.016, i * 0.016);
    const afterOnboarding = count();
    reset();
    return { countdown, stationary, afterMove, hintsOff, whileOnboarding, afterOnboarding };
  });
  check('ribbon-visible-in-countdown', hints.countdown > 1500, hints);
  check('ribbon-visible-in-early-play', hints.stationary > 1500, hints);
  check('ribbon-fades-after-player-moves', hints.afterMove === 0, hints);
  check('ribbon-respects-hints-off', hints.hintsOff === 0, hints);
  check('ribbon-yields-to-dom-onboarding', hints.whileOnboarding === 0 && hints.afterOnboarding > 1500, hints);

  // ── 5. Name tags draw a dark backing over bright snow; YOU is gold ─────────
  const markers = await page.evaluate(() => {
    const T = window.__HUDT__;
    const { hud, ctx, makeState, stats } = T;
    hud.resize(1280, 720, 1);
    const ms = [
      { x: 640, y: 360, label: 'RAZ', tone: 'red' },
      { x: 500, y: 360, label: 'YOU', you: true, tone: 'blue' },
      { x: 760, y: 360, label: 'SHOT', ball: true, tone: 'blue' },
    ];
    hud.render(makeState({ time: 291 }), stats, ms, 0.016, 1.0);
    const px = (x, y) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data);
    // Pill tops sit ~14*s + pillH above the projected point; sample the gloss band
    // just under the top edge, well clear of the lettering.
    const s = 720 / 810;
    const youPillY = 360 - 14 * s - 21 * s;
    const razPillY = 360 - 14 * s - 20 * s;
    const dark = px(640, razPillY + 3 * s);
    const gold = px(500, youPillY + 3 * s);
    const outside = px(640, razPillY - 12 * s);
    return { dark, gold, outside };
  });
  const darkBacking = markers.dark[3] > 230 && markers.dark[0] < 70 && markers.dark[1] < 80 && markers.dark[2] < 95;
  const goldYou = markers.gold[3] > 230 && markers.gold[0] > 200 && markers.gold[1] > 150 && markers.gold[2] < 150;
  check('name-tag-dark-backing', darkBacking, { dark: markers.dark });
  check('you-tag-gold', goldYou, { gold: markers.gold });

  // ── 6. Canvas menu fallback (hit regions unchanged) + screenshot ──────────
  const menu = await page.evaluate(() => {
    const T = window.__HUDT__;
    const { hud, makeState, session } = T;
    session.setHuman(0, 'striker');
    hud.resize(1280, 720, 1);
    const prev = {};
    for (const id of ['menu-root', 'onboard', 'touch', 'hud']) {
      const el = document.getElementById(id);
      if (el) { prev[id] = el.style.visibility; el.style.visibility = 'hidden'; }
    }
    const st = makeState({
      phase: 'menu', time: 300, menuOverlay: false, alpha: 1,
      meta: { seasonMatch: 1, seasonLength: 4, wins: 0, dailyReady: true, kitName: 'INK BLUE' },
    });
    hud.render(st, { shots: 0, passes: 0, tacklesWon: 0, saves: 0 }, [], 0.016, 1.2);
    const hits = {
      striker: hud.hitRole(478, 438),
      keeper: hud.hitRole(742, 438),
      outside: hud.hitRole(300, 300),
      play: hud.hitPlay(640, 500),
      playOff: hud.hitPlay(640, 300),
    };
    return { hits, prev };
  });
  await page.screenshot({ path: 'shots/game/hud-menu-fallback.png' });
  console.log('saved shots/game/hud-menu-fallback.png');
  check('menu-fallback-hit-regions',
    menu.hits.striker === 'striker' && menu.hits.keeper === 'keeper' && menu.hits.outside === null && menu.hits.play === true && menu.hits.playOff === false,
    menu.hits);
  await page.evaluate(() => {
    for (const id of ['menu-root', 'onboard', 'touch', 'hud']) {
      const el = document.getElementById(id);
      if (el) el.style.visibility = '';
    }
    // Remove the overlay so the live page can be driven normally again.
    const test = document.getElementById('hudtest');
    if (test) test.remove();
  });

  // ── 7. Live page: public abilityRects + real pointer clicks on two chips ───
  await page.evaluate(() => { const S = window.__STRIKER__; S.setPhase('play'); S.clearControls(); });
  await page.waitForTimeout(450);
  const live = await page.evaluate(() => {
    const S = window.__STRIKER__;
    const rects = S.abilityRects();
    const s = Math.max(0.62, Math.min(1.6, window.innerHeight / 810));
    const last = rects[rects.length - 1];
    return {
      phase: S.stats().phase,
      n: rects.length,
      actions: rects.map((r) => r.action),
      inViewport: rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w + r.skew <= window.innerWidth && r.y + r.h <= window.innerHeight),
      bottomGap: +(window.innerHeight - (last.y + last.h)).toFixed(2),
      expectGap: +(72 * s).toFixed(2),
      rects,
    };
  });
  check('live-ability-rects', live.phase === 'play' && live.n === 8 && live.actions.join(',') === 'shoot,pass,lob,flick,jump,tackle,dodge,sprint' && live.inViewport && Math.abs(live.bottomGap - live.expectGap) < 0.05,
    { phase: live.phase, n: live.n, bottomGap: live.bottomGap, expectGap: live.expectGap, inViewport: live.inViewport });

  const centre = (r) => [r.x + r.skew * 0.5 + r.w / 2, r.y + r.h / 2];
  const jump = live.rects.find((r) => r.action === 'jump');
  const flick = live.rects.find((r) => r.action === 'flick');
  const dodge = live.rects.find((r) => r.action === 'dodge');
  const jumpAt = centre(jump);
  await page.mouse.click(jumpAt[0], jumpAt[1]);
  await page.waitForTimeout(110);
  const jumpT = await page.evaluate(() => {
    const S = window.__STRIKER__;
    const v = S.stats().players[0].jumpT;
    try { document.exitPointerLock?.(); } catch { /* ignore */ }
    return v;
  });
  // FLICK is a one-tap ability that needs the ball at the human's feet. Park
  // the AI far away so the human keeps the ball across the click.
  await page.evaluate(() => {
    const S = window.__STRIKER__;
    S.teleportPlayer(0, -20, 0, Math.PI / 2);
    S.teleportPlayer(1, -65, -35, 0);
    S.teleportPlayer(2, -65, 35, 0);
    S.teleportPlayer(3, -64, 0, 0);
    S.teleportPlayer(4, 66, 0, -Math.PI / 2);
    S.teleportPlayer(5, 60, -24, 0);
    S.teleportPlayer(6, 60, 24, 0);
    S.teleportPlayer(7, 62, 0, 0);
    S.giveBall(0);
  });
  await page.waitForTimeout(750);
  const beforeFlick = await page.evaluate(() => {
    const S = window.__STRIKER__;
    const st = S.stats();
    return { owner: st.ball.owner, hasBall: st.players[0].hasBall, jumpT: st.players[0].jumpT };
  });
  const flickAt = centre(flick);
  await page.mouse.click(flickAt[0], flickAt[1]);
  await page.waitForTimeout(110);
  const afterFlick = await page.evaluate(() => {
    const S = window.__STRIKER__;
    const st = S.stats();
    const v = { owner: st.ball.owner, speed: Math.hypot(st.ball.vx, st.ball.vy, st.ball.vz), x: st.ball.x, z: st.ball.z };
    try { document.exitPointerLock?.(); } catch { /* ignore */ }
    return v;
  });
  check('live-chip-click-jump', typeof jumpT === 'number' && jumpT >= 0 && jumpT < 0.9, { jumpT: r2(jumpT), clicked: jumpAt.map(r2) });
  check('live-chip-click-flick', beforeFlick.owner === 0 && afterFlick.owner === -1 && afterFlick.speed > 3,
    { clicked: flickAt.map(r2), beforeFlick, afterFlick: { owner: afterFlick.owner, speed: r2(afterFlick.speed) } });

  // DODGE chip click: the shield only fires for the ball carrier.
  await page.evaluate(() => { const S = window.__STRIKER__; S.teleportPlayer(0, -20, 0, Math.PI / 2); S.giveBall(0); });
  await page.waitForTimeout(400);
  const dodgeAt = centre(dodge);
  await page.mouse.click(dodgeAt[0], dodgeAt[1]);
  await page.waitForTimeout(110);
  const afterDodge = await page.evaluate(() => {
    const S = window.__STRIKER__;
    const st = S.stats();
    const v = { shieldT: st.players[0].shieldT, stamina: st.players[0].stamina };
    try { document.exitPointerLock?.(); } catch { /* ignore */ }
    return v;
  });
  check('live-chip-click-dodge', typeof afterDodge.shieldT === 'number' && afterDodge.shieldT > 0.3 && afterDodge.stamina <= 76,
    { clicked: dodgeAt.map(r2), afterDodge: { shieldT: r2(afterDodge.shieldT), stamina: afterDodge.stamina } });

  check('no-page-errors', pageErrors.length === 0, pageErrors.slice(0, 4));
} finally {
  const passed = results.filter((r) => r.pass).length;
  console.log('HUD-CHECK', passed + '/' + results.length, 'passed');
  if (passed < results.length) process.exitCode = 1;
  await browser.close().catch(() => {});
}
process.exit(process.exitCode ?? 0);
