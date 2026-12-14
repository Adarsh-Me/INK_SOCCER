import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR: ' + String(e).slice(0, 200)));
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
const out = [];
const snap = async (step) => out.push({ step, ...(await p.evaluate(() => ({
  phase: window.__STRIKER__.stats().phase,
  menu: window.__STRIKER__.menu.isOpen(),
  sc: window.__STRIKER__.scorecard.isOpen(),
}))) });

await snap('menu');
// real DOM click on the big CTA
await p.click('.im-screen.active .im-cta');
await p.waitForTimeout(900);
await snap('after PLAY click');

// jump to the end of the match
await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
await p.waitForTimeout(1200);
await snap('match finished');
await p.screenshot({ path: 'shots/menu/06-scorecard-real.png' });

// click the primary action on the scorecard (NEXT MATCH / PLAY AGAIN)
const btn = await p.$('.im-score .acts .im-cta');
if (btn) { await btn.click(); await p.waitForTimeout(1100); }
await snap('after scorecard primary');
await p.screenshot({ path: 'shots/menu/07-next-match.png' });

// back to menu via MENU button
await p.evaluate(() => window.__STRIKER__.setPhase('finished'));
await p.waitForTimeout(900);
const ghosts = await p.$$('.im-score .acts .im-cta.ghost');
if (ghosts.length) { await ghosts[0].click(); await p.waitForTimeout(900); }
await snap('after MENU click');

console.log(JSON.stringify({ out, errs: errs.slice(0, 4) }, null, 1));
await b.close();
