import { chromium } from 'playwright';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });

// 1. mobile WITHOUT the SDK (like Netlify / offline): fallback must show touch
let ctx = await b.newContext({ viewport: { width: 800, height: 450 }, hasTouch: true, isMobile: true });
await ctx.route('**/sdk.crazygames.com/**', r => r.abort());
let p = await ctx.newPage();
await p.goto('http://127.0.0.1:5173/?seed=5', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(700);
const mobile = await p.evaluate(() => ({ touch: document.body.classList.contains('touch'), maxTP: navigator.maxTouchPoints, ontouch: 'ontouchstart' in window, cg: typeof window.CrazyGames }));
await p.screenshot({ path: 'shots/qa/mobile-touch-800x450.png' });
console.log('mobile(no sdk):', JSON.stringify(mobile));
await ctx.close();

// 2. plain desktop WITHOUT the SDK: must NOT show touch
ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.route('**/sdk.crazygames.com/**', r => r.abort());
p = await ctx.newPage();
await p.goto('http://127.0.0.1:5173/?seed=5', { waitUntil: 'networkidle' });
await p.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 60000 });
await p.evaluate(() => window.__STRIKER__.setPhase('play'));
await p.waitForTimeout(700);
const desk = await p.evaluate(() => ({ touch: document.body.classList.contains('touch'), maxTP: navigator.maxTouchPoints }));
console.log('desktop(no sdk):', JSON.stringify(desk));
await ctx.close();
await b.close();
