// INK STRIKER capture harness — deterministic Playwright shots via window.__STRIKER__.
// Usage: node harness/capture.mjs [--out=shots/round1] [--port=5199] [--shots=menu,chase_dribble]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map(s=>{ const [k,v]=s.replace(/^--/,'').split('='); return [k, v??'true']; }));
const outDir = path.join(root, args.out ?? 'shots/round1');
const port = Number(args.port ?? 5199);
mkdirSync(outDir, { recursive:true });
const only = args.shots? args.shots.split(',') : null;
const want = (n)=> !only || only.includes(n);

const server = args.url? null : spawn('npx', ['vite','--port',String(port),'--strictPort','--host','127.0.0.1'], { cwd: root, stdio:'ignore', shell:true });
const base = args.url ?? ('http://127.0.0.1:'+port);
async function waitServer(){
  for(let i=0;i<60;i++){ try{ const r = await fetch(base); if(r.ok) return; }catch{} await new Promise(r=>setTimeout(r,500)); }
  throw new Error('vite did not start');
}
let browser;
try{
  await waitServer();
  browser = await chromium.launch({ headless:true, args:['--use-gl=swiftshader'] });
  const page = await browser.newPage({ viewport:{width:1440,height:810}, deviceScaleFactor:2 });
  page.on('console', m=>{ if(m.type()==='error') console.log('[page]', m.text().slice(0,300)); });
  page.on('pageerror', e=> console.log('[pageerror]', String(e).slice(0,500)));
  await page.goto(base+'/?seed=2247', { waitUntil:'networkidle' });
  await page.waitForFunction(()=> window.__STRIKER__ && window.__STRIKER__.ready, null, { timeout:20000 });
  const shot = async(name)=>{
    if(!want(name)) return;
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(outDir, name+'.png') });
    const st = await page.evaluate(()=> window.__STRIKER__.stats());
    console.log('SHOT', name, 'phase='+st.phase, 'score='+st.score.join('-'), 'draws='+st.draws, 'tris='+st.tris);
  };
  const ev = (fn)=> page.evaluate(fn);

  await page.waitForTimeout(900);
  await ev(()=>{ __STRIKER__.setCameraPreset('chase'); __STRIKER__.simulate(0.35); });
  await shot('menu');
  await ev(()=>{ __STRIKER__.reset(); __STRIKER__.simulate(0.4); });
  await shot('countdown');
  await ev(()=>{
    __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.setCameraPreset('chase');
    __STRIKER__.teleportPlayer(0,-14,0,Math.PI/2);
    __STRIKER__.teleportPlayer(4,26,-14,0); __STRIKER__.teleportPlayer(5,30,12,0);
    __STRIKER__.teleportPlayer(2,-24,10,0); __STRIKER__.teleportPlayer(1,-33,0,0);
    __STRIKER__.giveBall(0);
    __STRIKER__.setControls({moveX:1,moveZ:0.06,sprint:true,kickHeld:false});
    __STRIKER__.simulate(1.5);
  });
  await shot('chase_dribble');
  await ev(()=>{
    __STRIKER__.setControls({moveX:0.85,moveZ:0.1,sprint:false,kickHeld:true});
    __STRIKER__.simulate(0.7);
    __STRIKER__.setControls({moveX:0.6,moveZ:0.1,sprint:false,kickHeld:false,kickReleased:true});
    __STRIKER__.simulate(0.12);
    __STRIKER__.clearControls();
  });
  await shot('kick_release');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285);
    __STRIKER__.teleportPlayer(0,-4,0,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.teleportPlayer(4,20,-13,0); __STRIKER__.teleportPlayer(5,26,11,0);
    __STRIKER__.teleportPlayer(2,-18,-10,0);
    __STRIKER__.setControls({moveX:0.7,moveZ:0,kickHeld:true});
    __STRIKER__.simulate(0.8);
    __STRIKER__.setControls({moveX:0.7,moveZ:0,kickHeld:false,kickReleased:true});
    __STRIKER__.simulate(0.3);
    __STRIKER__.clearControls();
    __STRIKER__.setCameraPreset('broadcast'); __STRIKER__.simulate(0.25);
  });
  await shot('broadcast_flight');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setCameraPreset('behindgoal');
    __STRIKER__.teleportPlayer(3, 33.4, -3.2, -Math.PI/2);
    __STRIKER__.teleportPlayer(0, 21, 2.8, Math.PI/2);
    __STRIKER__.teleportBall(28, 0.6, 2.8, 19, 3.0, 0);
    __STRIKER__.simulate(0.55);
  });
  await shot('goal_moment');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.setCameraPreset('chase');
    __STRIKER__.teleportPlayer(0,-12,-8,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.teleportPlayer(4,14,-16,0); __STRIKER__.teleportPlayer(5,22,10,0);
    __STRIKER__.setControls({moveX:0.55,moveZ:0.83,sprint:true});
    __STRIKER__.simulate(1.35);
    __STRIKER__.clearControls();
  });
  await shot('chase_turn');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.setCameraPreset('chase');
    __STRIKER__.teleportPlayer(0,-16,0,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.teleportPlayer(4,14,-13,0); __STRIKER__.teleportPlayer(5,22,10,0); __STRIKER__.teleportPlayer(2,-30,15,0);
    __STRIKER__.setControls({kickHeld:true});
    __STRIKER__.simulate(0.75);
  });
  await shot('aim_trajectory');
  await ev(()=>{ __STRIKER__.clearControls(); });
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.setCameraPreset('chase');
    __STRIKER__.teleportPlayer(4,0,-2,-Math.PI/2); __STRIKER__.giveBall(4);
    __STRIKER__.teleportPlayer(0,-6.5,-2,Math.PI/2);
    __STRIKER__.setControls({moveX:1,moveZ:0,tackle:true});
    __STRIKER__.simulate(0.22);
    __STRIKER__.clearControls(); __STRIKER__.release();
    __STRIKER__.setControls({moveX:0,moveZ:0});
  });
  await shot('slide_tackle');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setCameraPreset('behindgoal');
    __STRIKER__.teleportPlayer(3,33.4,0,-Math.PI/2);
    __STRIKER__.teleportBall(27,1.8,0,17,2,0);
    __STRIKER__.simulate(0.5);
  });
  await shot('gk_jump');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.setCameraPreset('behindgoal');
    __STRIKER__.teleportPlayer(3,33.4,0,-Math.PI/2);
    __STRIKER__.teleportBall(29,1.1,1.8,15,2.2,1.2);
    __STRIKER__.simulate(0.42);
  });
  await shot('gk_dive');
  await ev(()=>{ __STRIKER__.setCameraPreset('topdown'); __STRIKER__.setPhase('play'); __STRIKER__.simulate(0.5); });
  await shot('topdown');
  await ev(()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.setCameraPreset('chase');
    __STRIKER__.teleportPlayer(0,-10,-6,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.teleportPlayer(4,16,-9,0); __STRIKER__.teleportPlayer(5,22,8,0);
    __STRIKER__.setControls({moveX:0,moveZ:0}); __STRIKER__.simulate(0.35);
  });
  await shot('chase_idle');
  console.log('OUT', outDir);
} finally {
  try{ server?.kill('SIGTERM'); }catch{}
  if(browser) await browser.close().catch(()=>{});
}
process.exit(0);
