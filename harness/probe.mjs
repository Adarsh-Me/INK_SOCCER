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
    __STRIKER__.teleportPlayer(4,68.4,-3.2,-Math.PI/2); // red keeper (KOVAC) off the shot line
    __STRIKER__.teleportBall(64,0.6,2.8,22,3,0);
    __STRIKER__.simulate(0.5);
    const s = __STRIKER__.stats();
    return { pass: s.phase==='goal' && s.score[0]===1, detail:{phase:s.phase, score:s.score} };
  });
  await run('gk-jump-catch', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setControls({moveX:0,moveZ:0});
    __STRIKER__.teleportPlayer(4,68.4,0,-Math.PI/2); // red keeper KOVAC
    __STRIKER__.teleportBall(62,1.6,0,16,2,0);
    __STRIKER__.simulate(0.85);
    const s = __STRIKER__.stats();
    return { pass: s.ball.owner===4 || s.players[4].jumpT < 2, detail:{owner:s.ball.owner, inHands:s.ball.inHands, gkJumpT:s.players[4].jumpT, phase:s.phase} };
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
    __STRIKER__.teleportPlayer(1,-65,-35,0); __STRIKER__.teleportPlayer(2,-65,35,0);
    __STRIKER__.teleportPlayer(3,68,30,0); __STRIKER__.teleportPlayer(4,60,-32,0); __STRIKER__.teleportPlayer(5,65,32,0);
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
    // RAZ (5) carries, the human is the tackler 1.2 m away. Red mates are parked
    // out of pass range so the carrier keeps the ball instead of passing it.
    __STRIKER__.teleportPlayer(0,-1.2,0,Math.PI/2);
    __STRIKER__.teleportPlayer(5,0,0,-Math.PI/2); __STRIKER__.giveBall(5);
    __STRIKER__.teleportPlayer(1,-64,0,0); __STRIKER__.teleportPlayer(2,-44,-30,0); __STRIKER__.teleportPlayer(3,-44,30,0);
    __STRIKER__.teleportPlayer(4,60,-32,0); __STRIKER__.teleportPlayer(6,66,-30,0); __STRIKER__.teleportPlayer(7,62,30,0);
    __STRIKER__.setControls({moveX:0,moveZ:0});
    __STRIKER__.simulate(0.05);
    const s1 = __STRIKER__.stats(); // carrier pressed SPACE on its own (pressure dribble -> shield)
    __STRIKER__.setControls({moveX:0,moveZ:0,tackle:true});
    __STRIKER__.simulate(0.10);
    const s2 = __STRIKER__.stats(); // SPEC 1 (revised): the slide RUNS THROUGH the dodge
    __STRIKER__.setControls({moveX:0,moveZ:0,tackle:false});
    __STRIKER__.simulate(2.0); // shield (1.2 s) over; the 2.0 s freeze keeps the carrier unshielded
    // carrier back in front of the tackler, still inside his freeze: the tackle must land now
    __STRIKER__.teleportPlayer(5, s2.players[0].x + 1.4, s2.players[0].z, -Math.PI/2); __STRIKER__.giveBall(5);
    __STRIKER__.setControls({moveX:0,moveZ:0,tackle:true});
    __STRIKER__.simulate(0.3);
    const s3 = __STRIKER__.stats();
    // The dodge is invincibility, not a wall: the tackler slides straight
    // through the shielded carrier - the slide starts (and costs a segment), the
    // ball is NOT taken, and the carrier is not stunned.
    return { pass: s1.players[5].shieldT>1 && s1.ball.owner===5
        && s2.players[0].slide>0 && s2.players[0].stamina<=76 && s2.players[5].shieldT>0
        && s2.ball.owner===5 && s2.players[5].stun===0
        && s3.players[0].stamina<=76 && (s3.ball.owner===0 || s3.players[5].stun>0),
      detail:{ carrierShield:+s1.players[5].shieldT.toFixed(2),
        passThroughTackle:{ slide:s2.players[0].slide, stamina:s2.players[0].stamina, owner:s2.ball.owner, victimStun:s2.players[5].stun },
        afterFreeze:{ stamina:s3.players[0].stamina, owner:s3.ball.owner, victimStun:s3.players[5].stun } } };
  });
    await run('gk-dive-save', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(4,68.4,0,-Math.PI/2); // red keeper KOVAC
    __STRIKER__.teleportBall(64,1.2,2.6,14,2,0.5);
    __STRIKER__.simulate(0.55);
    const s = __STRIKER__.stats();
    return { pass: s.ball.owner===4 || s.ball.vx < 0, detail:{owner:s.ball.owner, gkDiveT:s.players[4].diveT, ballVx:s.ball.vx, ballZ:s.ball.z} };
  });
  await run('gk-chip-central-save', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-30,-15,0); __STRIKER__.teleportPlayer(1,-33,15,0); __STRIKER__.teleportPlayer(2,-28,-16,0);
    __STRIKER__.teleportPlayer(5,18,-17,0); __STRIKER__.teleportPlayer(6,24,16,0); __STRIKER__.teleportPlayer(7,28,-5,0);
    __STRIKER__.teleportPlayer(4,68.4,0,-Math.PI/2); // red keeper KOVAC
    __STRIKER__.teleportBall(45,1.0,0,29,10.6,0);
    __STRIKER__.simulate(2.0);
    const s = __STRIKER__.stats();
    return { pass: s.score[0]===0, detail:{phase:s.phase, score:s.score, owner:s.ball.owner} };
  });
  await run('gk-chip-dive-save', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-30,-15,0); __STRIKER__.teleportPlayer(1,-33,15,0); __STRIKER__.teleportPlayer(2,-28,-16,0);
    __STRIKER__.teleportPlayer(5,18,-17,0); __STRIKER__.teleportPlayer(6,24,16,0); __STRIKER__.teleportPlayer(7,28,-5,0);
    __STRIKER__.teleportPlayer(4,68.4,0,-Math.PI/2); // red keeper KOVAC
    __STRIKER__.teleportBall(45,1.0,-2,27,10,5);
    __STRIKER__.simulate(2.2);
    const s = __STRIKER__.stats();
    return { pass: s.score[0]===0, detail:{phase:s.phase, score:s.score, owner:s.ball.owner} };
  });
  await run('stamina-drain-refill', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-20,0,Math.PI/2);
    __STRIKER__.teleportBall(-32,0.22,-16,0,0,0);
    __STRIKER__.teleportPlayer(1,-65,-35,0); __STRIKER__.teleportPlayer(2,-65,35,0);
    __STRIKER__.teleportPlayer(3,68,30,0); __STRIKER__.teleportPlayer(4,60,-32,0); __STRIKER__.teleportPlayer(5,65,32,0);
    __STRIKER__.setControls({moveX:1,moveZ:0,sprint:true});
    __STRIKER__.simulate(5.5);
    const s1 = __STRIKER__.stats().players[0];
    __STRIKER__.setControls({moveX:1,moveZ:0,sprint:false});
    __STRIKER__.simulate(2.0);
    const s2 = __STRIKER__.stats().players[0];
    __STRIKER__.simulate(3.0);
    const s3 = __STRIKER__.stats().players[0];
    return { pass: s1.stamina<12 && s2.stamina>25 && s2.stamina<48 && s3.stamina>88, detail:{after5_5s:s1.stamina, afterStop2s:s2.stamina, afterStop5s:s3.stamina} };
  });
  await run('dribble-shield-boost', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,-18,0,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.teleportPlayer(1,-60,0,0); __STRIKER__.teleportPlayer(2,-32,15,0); __STRIKER__.teleportPlayer(3,-40,-25,0);
    // reds parked deep so nobody tackles the carrier while he runs through the freeze window
    __STRIKER__.teleportPlayer(4,68.4,0,-Math.PI/2); __STRIKER__.teleportPlayer(5,60,-32,0);
    __STRIKER__.teleportPlayer(6,65,32,0); __STRIKER__.teleportPlayer(7,62,-30,0);
    // SPACE press: 1.2 s shield (SPEC 1), costs exactly one bar (100 -> 75), sprint suppressed inside it
    __STRIKER__.setControls({moveX:1,moveZ:0,dribble:true,sprint:true});
    __STRIKER__.simulate(0.4);
    const p1 = __STRIKER__.stats().players[0];
    __STRIKER__.setControls({moveX:1,moveZ:0,dribble:false,sprint:false});
    __STRIKER__.simulate(1.3); // t=1.7: shield ended clean at 1.2 s -> 1.2 s sprint boost window
    const p2 = __STRIKER__.stats().players[0];
    // freeze: the key is dead for 2.0 s after the shield, even with a bar in the tank
    __STRIKER__.simulate(0.95); // t=2.65: boost over and stamina back, but the freeze still runs
    __STRIKER__.setControls({moveX:1,moveZ:0,dribble:true,sprint:false});
    __STRIKER__.simulate(0.1);
    const p3 = __STRIKER__.stats().players[0];
    __STRIKER__.setControls({moveX:1,moveZ:0,dribble:false,sprint:false});
    __STRIKER__.simulate(0.02);
    // tackle also costs one bar (the parked keeper has no shield of his own)
    __STRIKER__.teleportPlayer(4, p3.x+2.2, p3.z, -Math.PI/2); __STRIKER__.giveBall(4);
    __STRIKER__.setControls({moveX:1,moveZ:0,tackle:true});
    __STRIKER__.simulate(0.25);
    const p4 = __STRIKER__.stats().players[0];
    return { pass: p1.shieldT>0.6 && p1.shieldT<1.0 && p1.stamina>70 && p1.stamina<80 && p1.speed<7.6
        && p2.boostT>0.5 && p2.speed>10.4
        && p3.shieldT===0 && p3.stamina>=p2.stamina-2
        && p4.stamina<=p3.stamina-20,
      detail:{shieldT:+p1.shieldT.toFixed(2), stamAfterShield:+p1.stamina.toFixed(0), speedInShield:+p1.speed.toFixed(1), boostT:+p2.boostT.toFixed(2), speedBoost:+p2.speed.toFixed(1), shieldTInFreeze:p3.shieldT, stamInFreeze:+p3.stamina.toFixed(0), stamAfterTackle:+p4.stamina.toFixed(0)} };
  });
    await run('gk-hands-immune-throw', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(4,68.4,0,-Math.PI/2); // red keeper KOVAC
    __STRIKER__.teleportBall(62,1.6,0,16,2,0);
    __STRIKER__.simulate(0.85);
    const s1 = __STRIKER__.stats();
    __STRIKER__.teleportPlayer(2,66.6,0,Math.PI/2);
    __STRIKER__.simulate(0.3);
    const s2 = __STRIKER__.stats();
    __STRIKER__.simulate(4.6);
    const s3 = __STRIKER__.stats();
    return { pass: s1.ball.owner===4 && s1.ball.inHands && s2.ball.owner===4 && s3.ball.owner!==4, detail:{catchOwner:s1.ball.owner, inHands:s1.ball.inHands, ownerAfterChallenge:s2.ball.owner, ownerAfterDeadline:s3.ball.owner} };
  });
  // RMB pass targets the team-mate the camera is looking at; if nobody is inside
  // the look cone it falls back to the nearest one (SPEC: targeted passing).
  await run('human-pass-to-aim', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,0,0,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.simulate(0.35);                       // let the camera settle
    const aim = __STRIKER__.stats().aim;
    __STRIKER__.teleportPlayer(2, aim.x*8.5, aim.z*8.5, 0);      // dead ahead
    __STRIKER__.teleportPlayer(3, -aim.x*7.0, -aim.z*7.0, 0);    // behind, slightly nearer
    __STRIKER__.setControls({pass:true});
    __STRIKER__.simulate(0.12);
    const b = __STRIKER__.stats().ball;
    const dot = (b.vx*aim.x + b.vz*aim.z) / (Math.hypot(b.vx,b.vz)||1);
    return { pass: dot > 0.9, detail:{ dot:+dot.toFixed(2), vx:b.vx, vz:b.vz, aim } };
  });
  await run('human-pass-nearest-fallback', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(0,0,0,Math.PI/2); __STRIKER__.giveBall(0);
    __STRIKER__.simulate(0.35);
    const aim = __STRIKER__.stats().aim;
    // nobody in the look cone: the only option sits behind you
    __STRIKER__.teleportPlayer(2, -aim.x*6.0, -aim.z*6.0, 0);
    __STRIKER__.teleportPlayer(3, 62, 30, 0);
    __STRIKER__.setControls({pass:true});
    __STRIKER__.simulate(0.12);
    const b = __STRIKER__.stats().ball;
    const dot = (b.vx*aim.x + b.vz*aim.z) / (Math.hypot(b.vx,b.vz)||1);
    return { pass: dot < -0.9, detail:{ dot:+dot.toFixed(2), vx:b.vx, vz:b.vz, aim } };
  });
  await run('bot-pass-under-pressure', ()=>{
    __STRIKER__.reset(); __STRIKER__.setPhase('play'); __STRIKER__.setTime(285); __STRIKER__.clearControls();
    __STRIKER__.teleportPlayer(2,0,0,Math.PI/2); __STRIKER__.giveBall(2);
    __STRIKER__.teleportPlayer(4,-2.4,0,Math.PI/2);
    __STRIKER__.teleportPlayer(0,-30,0,Math.PI/2);
    __STRIKER__.simulate(0.7);
    const s = __STRIKER__.stats();
    return { pass: s.ball.owner!==2 && s.ball.owner!==4, detail:{owner:s.ball.owner, vx:s.ball.vx} };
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
