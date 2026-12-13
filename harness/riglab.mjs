// UAL2 rig lab capture — one page load per state/moment, deterministic.
// Usage: node harness/riglab.mjs [--out=shots/riglab] [--url=http://127.0.0.1:5173]
//        [--states=run,slide] [--scale=1]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((s) => { const [k, v] = s.replace(/^--/, '').split('='); return [k, v ?? 'true']; }));
const outDir = path.join(root, args.out ?? 'shots/riglab');
const base = args.url ?? 'http://127.0.0.1:5173';
const only = args.states ? args.states.split(',') : null;
const scale = Number(args.scale ?? 1);
mkdirSync(outDir, { recursive: true });

const W = Math.round(620 * scale);
const H = Math.round(760 * scale);

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text().slice(0, 400)); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 600)));

async function gotoState(state, t, view) {
  const url = `${base}/rig-lab.html?state=${state}&t=${t}${view ? '&view=' + view : ''}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__RIGLAB__?.ready, null, { timeout: 60000 });
  await page.waitForTimeout(140);
}

// Discover the state table from the page itself.
await gotoState('idle', 0.1);
const states = await page.evaluate(() => window.__RIGLAB__.states);
console.log('STATES', states.map((s) => s.name).join(', '));

let count = 0;
for (const s of states) {
  if (only && !only.includes(s.name)) continue;
  for (let i = 0; i < s.moments.length; i++) {
    const t = s.moments[i];
    await gotoState(s.name, t, s.view);
    const info = await page.evaluate(() => window.__RIGLAB__.apply(
      new URLSearchParams(location.search).get('state'),
      Number(new URLSearchParams(location.search).get('t')),
    ));
    const file = path.join(outDir, `${s.name}_${String(i).padStart(2, '0')}_t${t.toFixed(2)}.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: W, height: H } });
    console.log('SHOT', s.name, 't=' + t, '->', path.basename(file), JSON.stringify(info));
    count++;
  }
}
console.log('OUT', outDir, count, 'frames');
await browser.close();
