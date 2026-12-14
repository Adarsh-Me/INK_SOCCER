import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
const out = {};

// ---- old-save migration: seed a legacy progress blob (no history/settings/customKit)
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'domcontentloaded' });
await p.evaluate(() => {
  localStorage.setItem('ink.progress.v1', JSON.stringify({
    seasonMatch: 2, results: ['W','L'], wins: 1, dailyDate: '2020-01-01', dailyDone: true, equipped: 'frost',
  }));
});
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
out.migrated = await p.evaluate(() => {
  const m = window.__STRIKER__.menu.model();
  return { equipped: m.equippedKitId, seasonMatch: m.season.match, history: m.history.length,
           settings: m.settings, totals: m.totals, dailyReady: m.daily.ready };
});

// ---- role slot toggles HUMAN.role
await p.evaluate(() => window.__STRIKER__.menu.open('home'));
await p.waitForTimeout(500);
const roleBefore = await p.evaluate(() => window.__STRIKER__.menu.model().role);
await p.evaluate(() => {
  const slots = [...document.querySelectorAll('.im-slot')];
  slots[1]?.click();
});
await p.waitForTimeout(600);
const roleAfter = await p.evaluate(() => window.__STRIKER__.menu.model().role);

// ---- settings persist across reload
await p.evaluate(() => window.__STRIKER__.menu.open('settings'));
await p.waitForTimeout(500);
await p.evaluate(() => {
  const opts = [...document.querySelectorAll('.im-opt')];
  opts.find(o => o.textContent.trim() === 'BROADCAST')?.click();
  opts.find(o => o.textContent.trim() === 'HARD')?.click();
});
await p.waitForTimeout(400);
await p.reload({ waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
out.persisted = await p.evaluate(() => {
  const m = window.__STRIKER__.menu.model();
  return { camera: m.settings.cameraMode, difficulty: m.settings.difficulty, camMode: window.__STRIKER__.stats().cameraMode };
});

out.roleBefore = roleBefore; out.roleAfter = roleAfter;
out.errs = errs.slice(0, 4);
console.log(JSON.stringify(out, null, 1));
await b.close();
