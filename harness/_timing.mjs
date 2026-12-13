// throwaway timing probe: how expensive is one __STRIKER__.simulate(1/30)?
import { chromium } from 'playwright';
const base = process.argv.find(a=>a.startsWith('--url='))?.split('=')[1] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ headless:true, args:['--use-gl=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
await page.goto(base+'/?seed=2247', { waitUntil:'networkidle' });
await page.waitForFunction(()=> window.__STRIKER__?.ready, null, { timeout:20000 });
const r = await page.evaluate(() => {
  const S = window.__STRIKER__;
  S.reset(); S.setPhase('play'); S.setTime(295); S.clearControls();
  const t0 = performance.now();
  for (let i=0;i<120;i++) S.simulate(1/30);
  const t1 = performance.now();
  for (let i=0;i<120;i++) S.stats();
  const t2 = performance.now();
  return { simPerSample: +((t1-t0)/120).toFixed(2), statsPerSample: +((t2-t1)/120).toFixed(2) };
});
console.log('timing', JSON.stringify(r), 'total_60s_at_30hz_ms', Math.round(r.simPerSample*1800));
await browser.close();
