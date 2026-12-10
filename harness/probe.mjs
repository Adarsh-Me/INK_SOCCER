// INK STRIKER numeric probe — deterministic physics assertions through __STRIKER__.
// Usage: node harness/probe.mjs [--port=5199]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv.find(a=>a.startsWith('--port='))?.split('=')[1] ?? 5199);
const externalUrl = process.argv.find(a=>a.startsWith('--url='))?.split('=')[1];
const server = externalUrl? null : spawn('npx', ['vite','--port',String(port),'--strictPort','--host','127.0.0.1'], { cwd: root, stdio:'ignore', shell:true });
const base = externalUrl ?? ('http://127.0.0.1:'+port);
async function waitServer(){ for(let i=0;i<60;i++){ try{ const r=await fetch(base); if(r.ok) return; }catch{} await new Promise(r=>setTimeout(r,500)); } throw new Error('no server'); }
const results = [];
let browser;
try{
  await waitServer();
  browser = await chromium.launch({ headless:true, args:['--use-gl=swiftshader'] });
  const page = await browser.newPage({ viewport:{width:1280,height:720} });
  page.on('pageerror', e=> console.log('[pageerror]', String(e).slice(0,400)));
  await page.goto(base+'/?seed=2247', { waitUntil:'networkidle' });
  await page.waitForFunction(()=> window.__STRIKER__ && window.__STRIKER__.ready, null, { timeout:20000 });
  const run = async(name, fn)=>{
    const r = await page.evaluate(fn);
    results.push({name, pass: !!r.pass, detail: r.detail});
    console.log((r.pass?'PASS':'FAIL'), name, JSON.stringify(r.detail));
  };
  await run('sprint-top-speed', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play');
    __STRIKER__.teleportPlayer(0,-20,0,Math.PI/2);
    __STRIKER__.teleportPlayer(4,30,-16,0); __STRIKER__.teleportPlayer(5,26,16,0); __STRIKER__.teleportPlayer(3,34,18,0);
    __STRIKER__.teleportPlayer(2,-30,14,0); __STRIKER__.teleportPlayer(1,-33,-14,0);
    __STRIKER__.teleportBall(-30,0.22,-18,0,0,0);
    __STRIKER__.setControls({moveX:1,moveZ:0,sprint:true,kickHeld:false});
    __STRIKER__.simulate(1.4);
    const s = __STRIKER__.stats(); const p = s.players[0];
    return { pass: p.speed>9.5 && p.speed<12.5, detail:{speed:p.speed, x:p.x, z:p.z} };
  });
  await run('charged-shot-velocity', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.giveBall(0);
    __STRIKER__.setControls({moveX:0,moveZ:0,kickHeld:true});
    __STRIKER__.simulate(0.85);
    __STRIKER__.setControls({moveX:0,moveZ:0,kickHeld:false,kickReleased:true});
    __STRIKER__.simulate(0.2);
    const b = __STRIKER__.stats().ball; const sp = Math.hypot(b.vx,b.vy,b.vz);
    return { pass: sp>24 && b.vy>6, detail:{speed:+sp.toFixed(1), vy:b.vy, owner:b.owner} };
  });
  await run('goal-detection', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setControls({moveX:0,moveZ:0});
    __STRIKER__.teleportPlayer(3,33.4,-3.2,-Math.PI/2);
    __STRIKER__.teleportBall(28,0.6,2.8,19,3,0);
    __STRIKER__.simulate(0.8);
    const s = __STRIKER__.stats();
    return { pass: s.phase==='goal' && s.score[0]===1, detail:{phase:s.phase, score:s.score} };
  });
  await run('gk-jump-catch', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setControls({moveX:0,moveZ:0});
    __STRIKER__.teleportPlayer(3,33.4,0,-Math.PI/2);
    __STRIKER__.teleportBall(28,1.6,0,16,2,0);
    __STRIKER__.simulate(0.85);
    const s = __STRIKER__.stats();
    return { pass: s.ball.owner===3 || s.players[3].jumpT < 2, detail:{owner:s.ball.owner, gkJumpT:s.players[3].jumpT, phase:s.phase} };
  });
  await run('camera-relative-run', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play');
    __STRIKER__.teleportPlayer(0,-14,0,Math.PI/2);
    __STRIKER__.teleportBall(-30,0.22,-18,0,0,0);
    __STRIKER__.setControls({moveX:1,moveZ:0,sprint:true});
    __STRIKER__.simulate(1.2);
    const s1 = __STRIKER__.stats();
    __STRIKER__.setControls({moveX:0,moveZ:1,sprint:true});
    __STRIKER__.simulate(0.7);
    const s2 = __STRIKER__.stats();
    const p1=s1.players[0], p2=s2.players[0];
    return { pass: p1.speed>9 && p2.speed>4 && (p2.z-p1.z)>3, detail:{runSpeed:p1.speed, turnSpeed:p2.speed, dz:+(p2.z-p1.z).toFixed(1)} };
  });
  await run('camera-stability', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play');
    __STRIKER__.teleportPlayer(0,-20,0,Math.PI/2);
    __STRIKER__.teleportBall(-32,0.22,-16,0,0,0);
    __STRIKER__.setControls({moveX:1,moveZ:0,sprint:true});
    const yawOf = (s)=> Math.atan2(s.players[0].x-s.camera.x, s.players[0].z-s.camera.z);
    __STRIKER__.simulate(1.6);
    const yaws=[];
    for(let i=0;i<4;i++){ __STRIKER__.simulate(0.3); yaws.push(yawOf(__STRIKER__.stats())); }
    let maxJump=0;
    for(let i=1;i<yaws.length;i++){ let d=Math.abs(yaws[i]-yaws[i-1]); if(d>Math.PI)d=2*Math.PI-d; maxJump=Math.max(maxJump,d); }
    __STRIKER__.setControls({moveX:0.35,moveZ:0.94,sprint:true});
    __STRIKER__.simulate(0.9);
    __STRIKER__.setControls({moveX:1,moveZ:0,sprint:true});
    __STRIKER__.simulate(1.2);
    const y2 = yawOf(__STRIKER__.stats());
    __STRIKER__.simulate(0.6);
    const y3 = yawOf(__STRIKER__.stats());
    const settleJump = Math.abs(y3-y2);
    return { pass: maxJump<0.06 && settleJump<0.12, detail:{straightMaxJump:+maxJump.toFixed(3), turnSettle:+settleJump.toFixed(3)} };
  });
  await run('kick-follows-camera', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-16,0,Math.PI/2); __STRIKER__.giveBall(0);
    for(let i=0;i<9;i++) __STRIKER__.rotateCamera(150,0); // ~180deg: camera now faces -X
    __STRIKER__.setControls({kickHeld:true});
    __STRIKER__.simulate(0.8);
    __STRIKER__.setControls({kickHeld:false,kickReleased:true});
    __STRIKER__.simulate(0.2);
    const b = __STRIKER__.stats().ball;
    return { pass: b.vx < -8, detail:{vx:b.vx, vz:b.vz, vy:b.vy} };
  });
  await run('tackle-wins-possession', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(4,0,0,-Math.PI/2); __STRIKER__.giveBall(4);
    __STRIKER__.teleportPlayer(0,-1.2,0,Math.PI/2);
    __STRIKER__.setControls({moveX:1,moveZ:0,tackle:true});
    __STRIKER__.simulate(0.3);
    const st = __STRIKER__.stats();
    return { pass: st.ball.owner===0, detail:{owner:st.ball.owner, p0slide:+st.players[0].slide.toFixed(2)} };
  });
  await run('gk-dive-save', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(3,33.4,0,-Math.PI/2);
    __STRIKER__.teleportBall(30,1.2,2.6,14,2,0.5);
    __STRIKER__.simulate(0.55);
    const s = __STRIKER__.stats();
    return { pass: s.ball.owner===3 || s.ball.vx < 0, detail:{owner:s.ball.owner, gkDiveT:s.players[3].diveT, ballVx:s.ball.vx, ballZ:s.ball.z} };
  });
  await run('gk-chip-central-save', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-30,-15,0); __STRIKER__.teleportPlayer(1,-33,15,0); __STRIKER__.teleportPlayer(2,-28,-16,0);
    __STRIKER__.teleportPlayer(4,18,-17,0); __STRIKER__.teleportPlayer(5,24,16,0);
    __STRIKER__.teleportPlayer(3,33.4,0,-Math.PI/2);
    __STRIKER__.teleportBall(10,1.0,0,29,10.6,0);
    __STRIKER__.simulate(2.0);
    const s = __STRIKER__.stats();
    return { pass: s.score[0]===0, detail:{phase:s.phase, score:s.score, owner:s.ball.owner} };
  });
  await run('gk-chip-dive-save', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-30,-15,0); __STRIKER__.teleportPlayer(1,-33,15,0); __STRIKER__.teleportPlayer(2,-28,-16,0);
    __STRIKER__.teleportPlayer(4,18,-17,0); __STRIKER__.teleportPlayer(5,24,16,0);
    __STRIKER__.teleportPlayer(3,33.4,0,-Math.PI/2);
    __STRIKER__.teleportBall(10,1.0,-2,27,10,5);
    __STRIKER__.simulate(2.2);
    const s = __STRIKER__.stats();
    return { pass: s.score[0]===0, detail:{phase:s.phase, score:s.score, owner:s.ball.owner} };
  });
  await run('ball-bounce', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play');
    __STRIKER__.teleportBall(0,6,0,0,-2,0);
    __STRIKER__.simulate(0.85);
    const b = __STRIKER__.stats().ball;
    return { pass: b.y > 0.2 && b.y < 4 && Math.abs(b.vy) < 14, detail:{y:b.y, vy:b.vy} };
  });
  await run('full-match-clock', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setControls({moveX:0,moveZ:0});
    __STRIKER__.simulate(3);
    const s = __STRIKER__.stats();
    return { pass: Math.abs(s.time-297) < 1.5, detail:{time:s.time, clock:s.clock} };
  });
  const passed = results.filter(r=>r.pass).length;
  console.log('PROBE', passed+'/'+results.length, 'passed');
  if(passed < results.length) process.exitCode = 1;
} finally { try{ server?.kill('SIGTERM'); }catch{} if(browser) await browser.close().catch(()=>{}); }
process.exit(process.exitCode ?? 0);
