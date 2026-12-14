import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('http://127.0.0.1:5173/?seed=2247', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 30000 });
await p.waitForTimeout(1200);
const dump = await p.evaluate(() => {
  const slot = document.querySelector('.im-slot');
  const txt = slot?.querySelector('.txt');
  const bb = txt?.querySelector('b');
  const cs = bb ? getComputedStyle(bb) : null;
  return {
    slotHTML: slot ? slot.innerHTML.slice(0, 300) : 'NO SLOT',
    txtHTML: txt ? txt.innerHTML.slice(0, 200) : 'NO TXT',
    bText: bb ? bb.textContent : 'NO B',
    bRect: bb ? bb.getBoundingClientRect().toJSON() : null,
    txtRect: txt ? txt.getBoundingClientRect().toJSON() : null,
    bStyle: cs ? { display: cs.display, fontSize: cs.fontSize, color: cs.color, width: cs.width } : null,
  };
});
console.log(JSON.stringify(dump, null, 1));
await b.close();
