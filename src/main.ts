
import * as THREE from 'three';
import { CONFIG, HALF_L, HALF_W } from './core/config';
import { InputManager } from './core/input';
import { clamp, clamp01, damp, formatClock } from './core/mathx';
import { seedFromUrl } from './core/rng';
import type { HudState, Intent, TeamId } from './core/types';
import { emptyIntent } from './core/types';
import { createBall, createMatch, createPlayers, resetKickoff, ATTACK_SIGN } from './soccer/match';
import { Gameplay } from './soccer/gameplay';
import type { GameEvent } from './soccer/gameplay';
import { AiController } from './soccer/ai';
import { fwdOf, headingTo } from './soccer/physics';
import { Fx } from './fx/fx';
import { HEX, SUN_DIR, PAL } from './render/palette';
import { applyCel, createCelMaterial, updateCelGlobals } from './render/celMaterial';
import { createSky } from './render/sky';
import { SprintPuffs } from './render/puffs';
import { makeBallTexture, makeBlobTexture, makeGlowTexture } from './render/textures';
import { buildWorld } from './world/world';
import { createPlayerMesh, loadCharacterTemplate } from './players/playerMesh';
import type { PlayerRig } from './players/playerMesh';
import { CameraRig } from './camera/cameraRig';
import { Hud } from './ui/hud';
import { AudioSynth } from './audio/audioSynth';
import { bindTouchControls } from './ui/touch';

const app = document.getElementById('app')!;
const gl = document.getElementById('gl') as HTMLCanvasElement;
const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
const seed = seedFromUrl(); void seed;

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: gl, antialias: true, alpha: false, stencil: false, depth: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = false;
let pixelRatio = Math.min(window.devicePixelRatio || 1, CONFIG.render.maxPixelRatio);
const scene = new THREE.Scene();
scene.background = new THREE.Color(HEX.skyHorizon);
const camera = new THREE.PerspectiveCamera(CONFIG.render.fov, 1, CONFIG.render.near, CONFIG.render.far);
camera.position.set(-16, 6, -12);

const sky = createSky(); scene.add(sky);
const world = buildWorld(); scene.add(world.group);

// ---------- game state ----------
const players = createPlayers();
const ball = createBall();
const match = createMatch();
resetKickoff(players, ball, 0);
const gameplay = new Gameplay();
const ai = new AiController();
const audio = new AudioSynth();
const fx = new Fx(makeGlowTexture()); scene.add(fx.group);

// ---------- entities visuals ----------
const kits = [
  { kit: HEX.teamBlue, shorts: HEX.teamBlueDark, socks: HEX.teamBlue, skin: 0xf5c39c, hair: 0x3a2a1a },
  { kit: HEX.gkYellow, shorts: 0x241a2e, socks: 0x241a2e, skin: 0x8a5a3c, hair: 0x14100c, gk: true },
  { kit: HEX.teamBlue, shorts: HEX.teamBlueDark, socks: HEX.teamBlue, skin: 0xffdcb0, hair: 0xd94f3d },
  { kit: HEX.gkYellow, shorts: 0x241a2e, socks: 0x241a2e, skin: 0xe8b088, hair: 0x14100c, gk: true },
  { kit: HEX.teamRed, shorts: HEX.teamRedDark, socks: HEX.teamRed, skin: 0xf5c39c, hair: 0x241a2e },
  { kit: HEX.teamRed, shorts: HEX.teamRedDark, socks: HEX.teamRed, skin: 0x6e4530, hair: 0x0e0a08 },
];
const characterTemplate = await loadCharacterTemplate(new URL('./players/assets/ual-mannequin.glb', import.meta.url).href, new URL('./players/assets/mixamo-runner.glb', import.meta.url).href).catch(() => null);
const rigs: PlayerRig[] = players.map((p,i)=>{ const r = createPlayerMesh({ ...kits[i], style: [0,5,3,1,4,2][i] }, characterTemplate); scene.add(r.group); return r; });

const blobTex = makeBlobTexture();
function makeBlob(scale:number, opacity:number){
  const m = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale), new THREE.MeshBasicMaterial({ map: blobTex, transparent:true, opacity, depthWrite:false }));
  m.rotation.x = -Math.PI/2; m.position.y = 0.02; m.renderOrder = 2; scene.add(m); return m;
}
const playerBlobs = players.map(()=> makeBlob(1.7, 0.55));
const ballBlob = makeBlob(0.95, 0.55);

const ballRing = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.5, 32), new THREE.MeshBasicMaterial({ color: 0xffd23c, transparent:true, opacity:0.9, depthWrite:false, side:THREE.DoubleSide }));
ballRing.rotation.x = -Math.PI/2; ballRing.position.y = 0.035; ballRing.renderOrder = 3; scene.add(ballRing);
const ringMats = [0x35c8ff, 0x35c8ff, 0x35c8ff, 0xff5fa8, 0xff5fa8, 0xff5fa8];
const rings = players.map((p,i)=>{
  const colHex = i===0? 0xffd23c : ringMats[i];
  const m = new THREE.Mesh(new THREE.RingGeometry(0.5, i===0?0.62:0.59, 36), new THREE.MeshBasicMaterial({ color: colHex, transparent:true, opacity:0.85, depthWrite:false, side:THREE.DoubleSide }));
  m.rotation.x = -Math.PI/2; m.position.y=0.03; m.renderOrder=3; scene.add(m); return m;
});
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(CONFIG.ball.radius, 30, 22),
  createCelMaterial({ color: 0xffffff, map: makeBallTexture(), outlinePx: 2.6, rimStrength: 0.35, specStrength: 0.5, specPower: 24 }));
ballMesh.scale.setScalar(1.32); // visual readability cheat: physics radius stays 0.22
scene.add(ballMesh);
// dotted trajectory preview (shown while LMB charge held — length grows with power)
const TRAJ_MAX = 26;
const trajMesh = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(0.62, 0.15),
  new THREE.MeshBasicMaterial({ transparent:true, opacity:0.95, depthWrite:false, side:THREE.DoubleSide }),
  TRAJ_MAX);
trajMesh.frustumCulled = false; trajMesh.renderOrder = 6; trajMesh.count = 0; trajMesh.visible = false;
scene.add(trajMesh);
const trajBack = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(0.8, 0.2),
  new THREE.MeshBasicMaterial({ color: 0x241a3d, transparent:true, opacity:0.85, depthWrite:false, side:THREE.DoubleSide }),
  TRAJ_MAX);
trajBack.frustumCulled = false; trajBack.renderOrder = 5; trajBack.count = 0; trajBack.visible = false;
scene.add(trajBack);
const _tm = new THREE.Matrix4(), _tq = new THREE.Quaternion(), _ts = new THREE.Vector3(1,1,1);
const _tp = new THREE.Vector3(), _tx = new THREE.Vector3(), _ty = new THREE.Vector3(), _tz = new THREE.Vector3();
const _tcol = new THREE.Color(), _trajFade = new THREE.Color(0xb9a9dc);

const rig2 = new CameraRig(camera);
const input = new InputManager(gl);
const hud = new Hud(hudCanvas);
input.onFirstGesture = ()=> audio.unlock();
input.onCameraToggle = ()=> rig2.toggleMode();
input.onPauseToggle = ()=>{ if(match.phase==='play' || match.phase==='countdown'){ match.paused = !match.paused; } };
bindTouchControls(input, { onCamera: ()=>rig2.toggleMode(), onPause: ()=>{ if(match.phase==='play'||match.phase==='countdown') match.paused=!match.paused; } });
// SINGLE pointer-lock mouse listener: delta -> yaw/pitch only. No dt scaling, no accumulation elsewhere.
window.addEventListener('mousemove', (e: MouseEvent)=>{
  if(document.pointerLockElement===gl) rig2.applyDelta(e.movementX, e.movementY);
});
// touch: drag on the canvas orbits (same plain yaw/pitch variables)
let lookTouch: { x:number; y:number; id:number } | null = null;
gl.addEventListener('touchstart', (e: TouchEvent)=>{
  const t = e.changedTouches[0]; if(!t) return;
  lookTouch = { x: t.clientX, y: t.clientY, id: t.identifier };
}, { passive: true });
gl.addEventListener('touchmove', (e: TouchEvent)=>{
  if(!lookTouch) return;
  const lt = lookTouch;
  for(const t of Array.from(e.changedTouches)){
    if(t.identifier === lt.id){
      rig2.applyDelta((t.clientX-lt.x)*2.2, (t.clientY-lt.y)*2.2);
      lt.x = t.clientX; lt.y = t.clientY;
    }
  }
}, { passive: true });
const endLookTouch = (e: TouchEvent)=>{
  if(!lookTouch) return;
  const lt = lookTouch;
  for(const t of Array.from(e.changedTouches)){
    if(t.identifier === lt.id) lookTouch = null;
  }
};
gl.addEventListener('touchend', endLookTouch);
gl.addEventListener('touchcancel', endLookTouch);
gl.addEventListener('mousedown', (e: MouseEvent)=>{
  if(match.phase!=='finished' && e.button===0 && document.pointerLockElement!==gl){
    try{ const pr = (gl.requestPointerLock() as unknown as Promise<void>|undefined); pr?.catch?.(()=>{}); }catch{}
  }
});
document.addEventListener('pointerlockchange', ()=>{
  rig2.mouseLook = document.pointerLockElement===gl; // yaw/pitch untouched: no jump on lock/unlock
});
// (no wheel zoom: chase distance is constant per spec)
gl.addEventListener('mousedown', (e: MouseEvent)=>{ audio.unlock(); if(match.phase==='menu' && e.button===0) startMatch(); });

// ---------- flow ----------
let lastCountdownBeep = 99;
let goalFlash = 0;
let forcedIntent: Partial<Intent> | null = null;
let scripted = false;
let presetOverride: string | null = null;
let hotTrailT = 0;
const urlParams = new URLSearchParams(location.search);

function startMatch(){
  if(match.phase!=='menu' && match.phase!=='finished') return;
  match.score = [0,0]; match.time = CONFIG.match.duration; match.stats = { shots:0, passes:0, tacklesWon:0, saves:0 };
  startCountdown(0);
}
function startCountdown(kickoff: TeamId){
  resetKickoff(players, ball, kickoff);
  match.kickoffTeam = kickoff; match.phase = 'countdown'; match.countdownT = CONFIG.match.countdown; match.paused=false;
  lastCountdownBeep = 99; ai.reset(); gameplay.reset(); rig2.snap();
}
function onGoal(team: TeamId, scorerId:number){
  match.score[team]++; match.scorerId = scorerId; match.scorerTeam = team;
  match.scorerName = scorerId>=0? players[scorerId].name : (team===0?'BLUE':'RED');
  match.phase = 'goal'; match.goalT = CONFIG.match.goalPause; match.lastEvent = 'goal';
  goalFlash = 1;
  const gx = team===0? HALF_L : -HALF_L;
  fx.goalBurst(gx, clamp(ball.pos.z,-3,3), team);
  audio.goal();
}
window.addEventListener('keydown', (e: KeyboardEvent)=>{
  if((e.code==='Enter' || e.code==='Space') && (match.phase==='menu' || match.phase==='finished')){ audio.unlock(); startMatch(); }
});

let bounceAudioT = 0, wallAudioT = 0, tickT = 0, sprayT = 0, slideSprayT = 0;
function handleEvents(evs: GameEvent[]){
  for(const e of evs){
    switch(e.type){
      case 'shoot': if(e.playerId===0) match.stats.shots++; audio.kick(e.power); fx.snowKick(ball.pos.x, ball.pos.y, ball.pos.z, 0,0, e.power); if(e.power>0.5) hotTrailT=0.7; break;
      case 'pass': if(e.playerId===0) match.stats.passes++; audio.pass(); fx.snowKick(ball.pos.x, ball.pos.y, ball.pos.z, 0,0, 0.35); break;
      case 'flick': case 'lob': audio.kick(0.55); fx.snowKick(ball.pos.x, ball.pos.y, ball.pos.z, 0,0,0.6); break;
      case 'tackleStart': break;
      case 'tackleWin': if(e.playerId===0) match.stats.tacklesWon++; audio.tackle(); fx.tackleBurst(ball.pos.x, ball.pos.z); break;
      case 'save': if(players[e.playerId].team===0) match.stats.saves++; audio.bounce(0.7); break;
      case 'tackleBlocked': audio.tackle(); fx.burst(ball.pos.x,0.6,ball.pos.z,12,2.5,0.35,0.28,0xffd23c,5,0.6); break;
      case 'steal': audio.dribbleTick(); break;
      case 'request': audio.uiClick(); break;
      case 'bounce': fx.bouncePuff(e.x,e.z,e.vol); if(bounceAudioT<=0 && e.vol>0.15){ audio.bounce(e.vol); bounceAudioT=0.09; } break;
      case 'post': audio.post(); fx.burst(e.x,e.y,e.z, 14, 3, 0.4, 0.3, 0xffe9a8, 4, 0.6); break;
      case 'wall': if(wallAudioT<=0){ audio.bounce(0.3); wallAudioT=0.12; } break;
      case 'goal': if(match.phase==='play') onGoal(e.team, e.scorerId); break;
    }
  }
}

const humanIntent: Intent = emptyIntent();
const aiIntents: Intent[] = players.map(()=> emptyIntent());
const aims = players.map(()=> ({x:1,z:0}));
const prevHeading = players.map(p=>p.heading);

function aimForPlayer(p: (typeof players)[number]){
  const s = ATTACK_SIGN[p.team];
  if(p.id===0){
    const cy = rig2.yawValue();
    return Math.atan2(-Math.sin(cy), -Math.cos(cy)); // kick where the bracket/camera points
  }
  if(ball.ownerId===p.id){
    const dx = p.destX - p.pos.x, dz = p.destZ - p.pos.z;
    if (Math.hypot(dx, dz) > 3) return headingTo(dx, dz); // BotBrain-chosen lane/corner/receiver
    return headingTo(s*HALF_L - p.pos.x, clamp(ball.pos.z,-8,8) - p.pos.z);
  }
  return p.heading;
}

function fixedStep(dt:number){
  for(let i=0;i<players.length;i++){ players[i].prevPos.copy(players[i].pos); prevHeading[i]=players[i].heading; }
  ball.prevPos.copy(ball.pos);
  bounceAudioT-=dt; wallAudioT-=dt; hotTrailT-=dt;

  // build intents
  const intents: Intent[] = new Array(players.length);
  if (forcedIntent) {
    const fi: Intent = Object.assign(emptyIntent(), humanIntent, forcedIntent);
    if (forcedIntent.throttle === undefined) { fi.throttle = undefined; fi.turn = undefined; }
    if (forcedIntent.aimYaw === undefined) fi.aimYaw = undefined;
    intents[0] = fi;
  } else intents[0] = humanIntent;
  const isFirst = true; void isFirst;
  for(let i=1;i<players.length;i++){
    const canPlayAi = match.phase==='play';
    intents[i] = ai.compute(players[i], players, ball, canPlayAi, dt, (id)=>gameplay.requestTime(id));
    aiIntents[i]=intents[i];
  }
  for(const p of players) aimsAdapter(p);

  let evs: GameEvent[] = [];
  if(match.paused) return;

  if(match.phase==='menu' || match.phase==='countdown' || match.phase==='finished' || match.phase==='goal'){
    const zero = players.map(()=> emptyIntent());
    evs = gameplay.step(dt, players, ball, zero, aims, false);
    if(match.phase==='countdown'){
      match.countdownT -= dt;
      const b = Math.ceil(match.countdownT);
      if(b!==lastCountdownBeep && b>=1 && b<=3){ lastCountdownBeep=b; audio.countdown(false); }
      if(match.countdownT<=0){ match.phase='play'; match.lastEvent='go'; audio.countdown(true); audio.whistle('short'); }
    } else if(match.phase==='goal'){
      match.goalT -= dt;
      if(match.goalT<=0){
        if(match.time<=0){ match.phase='finished'; audio.whistle('long'); }
        else startCountdown(match.scorerTeam===0? 1: 0);
      }
    }
  } else if(match.phase==='play'){
    evs = gameplay.step(dt, players, ball, intents, aims, true);
    match.time -= dt;
    // dribble ticks
    if(ball.ownerId>=0){ tickT-=dt; const ow=players[ball.ownerId]; if(ow.speed>1.2 && tickT<=0){ audio.dribbleTick(); tickT = clamp(2.2/ow.speed,0.14,0.4); } }
    sprayT-=dt; const p0speed = players[0].speed;
    if(p0speed>6.5 && sprayT<=0){ sprayT=0.07; fx.snowKick(players[0].pos.x, 0.1, players[0].pos.z, 0,0, 0.4); }
    slideSprayT-=dt;
    if(slideSprayT<=0){ slideSprayT=0.035; for(const sp of players){ if(sp.slideTimer>0) fx.snowKick(sp.pos.x, 0.12, sp.pos.z, sp.slideDirX, sp.slideDirZ, 0.9); } }
    if(match.time<=0){
      match.time=0;
      // if a goal is in flight this step, onGoal already fired
      if(match.phase==='play'){ match.phase='finished'; audio.whistle('long'); }
    }
  }
  if(match.phase==='play'){
    simTime += dt;
    for(let i=0;i<players.length;i++){
      const p = players[i];
      if(p.speed>0.4 && p.stunTimer<=0 && p.slideTimer<=0){
        const amp = 0.62*clamp01(p.speed/2.5)*(1+0.25*(p.sprintBlend??0));
        const stride = 2*0.82*Math.sin(Math.min(amp,1.35));
        if(stride>0.06) runPhases[i] += dt*Math.min(36, Math.PI*p.speed/stride);
      }
    }
  }
  if(evs.length) handleEvents(evs);
  if(forcedIntent===null && !scripted){ input.clearEdges(); const hi=humanIntent as Intent; hi.kickReleased=false; hi.pass=false; hi.flick=false; hi.lob=false; hi.tackle=false; hi.requestBall=false; }
}
function aimsAdapter(p: (typeof players)[number]){
  let h = aimForPlayer(p);
  if (p.id !== 0) h += p.aimErrorOffset; // per-shot sampled error (BotBrain), AI only
  const f = fwdOf(h); aims[p.id].x=f.x; aims[p.id].z=f.z;
}

// ---------- resize / adaptive resolution ----------
function applySize(){
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(pixelRatio); renderer.setSize(w,h,false);
  camera.aspect = w/h; camera.updateProjectionMatrix();
  hud.resize(w,h,Math.min(window.devicePixelRatio||1,2));
}
window.addEventListener('resize', applySize);
const frameTimes: number[] = []; let govCooldown = 0;
function govern(ms:number){
  frameTimes.push(ms); if(frameTimes.length>45) frameTimes.shift();
  govCooldown-=1;
  if(frameTimes.length<45 || govCooldown>0) return;
  const sorted=[...frameTimes].sort((a,b)=>a-b); const med=sorted[22];
  if(med > CONFIG.render.frameBudgetMs*1.12 && pixelRatio>CONFIG.render.minPixelRatio){ pixelRatio=Math.max(CONFIG.render.minPixelRatio, pixelRatio-0.125); applySize(); govCooldown=50; }
  else if(med < CONFIG.render.frameBudgetMs*0.72 && pixelRatio<Math.min(window.devicePixelRatio||1, CONFIG.render.maxPixelRatio)){ pixelRatio=Math.min(2, pixelRatio+0.0625); applySize(); govCooldown=90; }
}

// ---------- render-state helpers ----------
const _rp = new THREE.Vector3(); const _bp = new THREE.Vector3();
const shadowOff = new THREE.Vector3(-SUN_DIR.x, 0, -SUN_DIR.z).normalize();
const markers: {x:number;y:number;label:string;you?:boolean;ball?:boolean;tone:'blue'|'red'|'gold'}[] = [];
const _proj = new THREE.Vector3();
const _camDir = new THREE.Vector3(); const _toP = new THREE.Vector3();
function projectToScreen(pos: THREE.Vector3, yOff:number){
  camera.getWorldDirection(_camDir);
  _toP.set(pos.x-camera.position.x, pos.y+yOff-camera.position.y, pos.z-camera.position.z);
  if(_toP.dot(_camDir) <= 0) return null; // behind camera (project() would mirror it on-screen)
  _proj.copy(pos); _proj.y += yOff; _proj.project(camera);
  if(_proj.z>1 || _proj.z<-1) return null;
  return { x: (_proj.x*0.5+0.5)*window.innerWidth, y: (-_proj.y*0.5+0.5)*window.innerHeight };
}
let runPhases = players.map(()=>0);
let simTime = 0; // physics-clock seconds; drives pose clocks deterministically under simulate()
const sprintPuffs = new SprintPuffs();
scene.add(sprintPuffs.mesh);
const renderPosX = players.map(p=>p.pos.x); const renderPosZ = players.map(p=>p.pos.z);

function renderFrame(dt:number, alpha:number, t:number){
  const phase = match.phase;
  // camera
  const p0 = players[0];
  const ctx = { playerPos: _rp.set(0,0,0).copy(p0.pos), playerVel: p0.vel, playerHeading: p0.heading, ballPos: ball.pos, ballVel: ball.vel, attackDirX: 1 };
  if(presetOverride==='topdown'){
    camera.up.set(0,0,-1);
    camera.position.set(0, 74, 0.01);
    camera.lookAt(0,0,0); camera.fov = 50; camera.updateProjectionMatrix();
  } else if(presetOverride==='behindgoal'){
    camera.up.set(0,1,0);
    camera.position.set(HALF_L+8, 4.6, ball.pos.z*0.45); camera.lookAt(ball.pos.x,0.8,ball.pos.z); camera.fov=55; camera.updateProjectionMatrix();
  } else {
    camera.up.set(0,1,0);
    rig2.update(dt, ctx);
  }
  sky.position.copy(camera.position);
  gl.style.cursor = (phase==='play' || phase==='countdown') && !document.body.classList.contains('touch') ? 'none' : 'default';
  world.update(dt, t, camera.position);
  updateCelGlobals(camera, renderer.domElement.height || window.innerHeight, t);

  const winner: TeamId | -1 = phase==='finished'? (match.score[0]>match.score[1]?0:(match.score[1]>match.score[0]?1:-1)) : -1;
  markers.length = 0;
  for(let i=0;i<players.length;i++){
    const p = players[i];
    _rp.lerpVectors(p.prevPos, p.pos, alpha); renderPosX[i]=_rp.x; renderPosZ[i]=_rp.z;
    // heading interp
    let dh = p.heading - prevHeading[i]; while(dh>Math.PI)dh-=Math.PI*2; while(dh<-Math.PI)dh+=Math.PI*2;
    const hd = prevHeading[i] + dh*alpha;
    const rig = rigs[i];
    rig.group.position.copy(_rp); rig.group.rotation.y = hd;
    // runPhase advances in fixedStep (sim-time), not here (render dt lied under simulate()).
    const celebrate = (phase==='goal' && p.team===match.scorerTeam) || (phase==='finished' && p.team===winner);
    rig.setPose({
      dt: Math.min(dt,0.05),
      speed01: clamp01(p.speed/CONFIG.player.sprintSpeed), runPhase: runPhases[i], simTime,
      sprint: p.speed>8.8, charging: p.charge>0.04, kickT: p.kickAnim,
      sliding: p.slideTimer>0, stunned: p.stunTimer>0, celebrate,
      hasBall: p.hasBall, idleT: t + i*1.7, jumpT: p.jumpT, sprintBlend: p.sprintBlend, diveT: p.diveT, diveDir: p.diveDir, heldBall: ball.inHands && ball.ownerId===i, ready: p.role==='gk' && phase==='play' && !p.hasBall && p.speed<2.5,
    });
    sprintPuffs.updatePlayer(i, dt, _rp.x, _rp.z, hd, p.speed, p.sprintBlend ?? 0, runPhases[i], p.slideTimer > 0);
    // blob + ring
    const bl = playerBlobs[i];
    bl.position.set(_rp.x + shadowOff.x*0.35, 0.02, _rp.z + shadowOff.z*0.35);
    const rg = rings[i];
    rg.position.set(_rp.x, 0.03, _rp.z);
    (rg.material as THREE.MeshBasicMaterial).color.setHex(p.shieldT>0 ? 0xffd23c : (i===0 ? 0xffd23c : ringMats[i]));
    (rg.material as THREE.MeshBasicMaterial).opacity = p.hasBall? 1: 0.55;
    const sc = (p.hasBall? 1.3: 1.0) * clamp(camera.position.distanceTo(_rp)/16, 1, 2.3); rg.scale.setScalar(sc);
    fx.chargeRing(i, _rp.x, _rp.z, p.charge>0.04, p.charge, t);
    // name marker
    if(phase!=='menu'){
      const s = projectToScreen(_rp, 1.88);
      if(s && s.y > 118 && Math.hypot(s.x-window.innerWidth/2, s.y-window.innerHeight/2) < window.innerWidth*0.75){
        markers.push({ x:s.x, y:s.y, label: p.name, you: i===0, ball: p.hasBall, tone: p.team===0?'blue':'red' });
      }
    }
  }
  sprintPuffs.update(dt);
  // ball
  _bp.lerpVectors(ball.prevPos, ball.pos, alpha);
  ballMesh.position.copy(_bp); ballMesh.position.y += (1.32-1)*CONFIG.ball.radius;
  const hv = Math.hypot(ball.vel.x, ball.vel.z);
  if(hv>0.05){
    _vAxis.set(ball.vel.z/hv, 0, -ball.vel.x/hv);
    _q.setFromAxisAngle(_vAxis, (hv*dt)/CONFIG.ball.radius * (ball.vel.x*0+1));
    ballMesh.quaternion.premultiply(_q);
  }
  const hgt = Math.max(0, _bp.y - CONFIG.ball.radius);
  ballBlob.position.set(_bp.x + shadowOff.x*hgt*0.75, 0.021, _bp.z + shadowOff.z*hgt*0.75);
  const bs = 1 + hgt*0.16; ballBlob.scale.set(bs,bs,1);
  (ballBlob.material as THREE.MeshBasicMaterial).opacity = clamp(0.55 - hgt*0.05, 0.15, 0.55);
  ballRing.position.set(_bp.x, 0.035, _bp.z);
  ballRing.scale.setScalar(1 + hgt*0.18);
  (ballRing.material as THREE.MeshBasicMaterial).opacity = clamp(0.9 - hgt*0.1, 0.35, 0.9);
  // dotted trajectory: simulate the charged shot arc, dash per sample
  {
    const p0 = players[0];
    const showTraj = p0.charge > 0.03 && ball.ownerId === 0 && phase === 'play';
    if (showTraj) {
      const power = Math.max(p0.charge, 0.22);
      const KC = CONFIG.kick;
      const spd = KC.shootMin + (KC.shootMax - KC.shootMin) * power;
      const elev = KC.shootElevMin + (KC.shootElevMax - KC.shootElevMin) * power;
      const aim = aims[0]; const al = Math.hypot(aim.x, aim.z) || 1;
      const ax = aim.x/al, az = aim.z/al;
      let px = _bp.x + ax*0.3, py = Math.max(_bp.y, CONFIG.ball.radius), pz = _bp.z + az*0.3;
      let vx = ax*spd*Math.cos(elev), vy = spd*Math.sin(elev), vz = az*spd*Math.cos(elev);
      const stepT = 0.05;
      let placed = 0;
      for (let i = 0; i < TRAJ_MAX; i++) {
        vy -= CONFIG.ball.gravity * stepT;
        const sp2 = Math.hypot(vx, vy, vz);
        const dragK = Math.exp(-(CONFIG.ball.airDragLin + CONFIG.ball.airDragQuad*sp2) * stepT);
        vx*=dragK; vy*=dragK; vz*=dragK;
        px += vx*stepT; py += vy*stepT; pz += vz*stepT;
        if (py < CONFIG.ball.radius*0.6) break;
        if (Math.abs(px) > HALF_L+2 || Math.abs(pz) > HALF_W+2) break;
        if (px > HALF_L && Math.abs(pz) < CONFIG.pitch.goalWidth/2 && py < CONFIG.pitch.goalHeight) break; // into the goal
        _tz.set(vx, vy, vz).normalize();
        _tx.set(-az, 0, ax);
        _ty.crossVectors(_tz, _tx).normalize();
        _tx.crossVectors(_ty, _tz).normalize();
        _tm.makeBasis(_tx, _ty, _tz); _tq.setFromRotationMatrix(_tm);
        const fade = 1 - i/TRAJ_MAX;
        _ts.setScalar(1.05 + fade*0.5);
        _tp.set(px, py, pz);
        _tm.compose(_tp, _tq, _ts);
        trajMesh.setMatrixAt(placed, _tm);
        _ts.setScalar(1.45); _tm.compose(_tp, _tq, _ts); trajBack.setMatrixAt(placed, _tm); _ts.setScalar(1.05 + fade*0.5);
        _tcol.setHex(0xffffff).lerp(_trajFade, (i/TRAJ_MAX)*0.7);
        trajMesh.setColorAt(placed, _tcol);
        placed++;
      }
      trajMesh.count = placed; trajBack.count = placed;
      trajMesh.instanceMatrix.needsUpdate = true; trajBack.instanceMatrix.needsUpdate = true;
      if (trajMesh.instanceColor) trajMesh.instanceColor.needsUpdate = true;
      trajMesh.visible = placed > 1; trajBack.visible = placed > 1;
    } else { trajMesh.visible = false; trajBack.visible = false; }
  }
  // HUD state
  goalFlash = Math.max(0, goalFlash - dt*0.28);
  const hs: HudState = {
    phase, time: match.time, countdownT: match.countdownT, score: match.score,
    scorerName: match.scorerName, lastEvent: match.lastEvent, paused: match.paused,
    alpha: phase==='menu'? 0.92: 1,
    player: { stamina: p0.stamina, charge: p0.charge, charging: input.intent.kickHeld || forcedIntent?.kickHeld === true, speedKmh: p0.speed*3.6, hasBall: p0.hasBall, slideReady: p0.slideCooldown<=0 },
    ball: { x: ball.pos.x, z: ball.pos.z, ownerTeam: ball.ownerId>=0? players[ball.ownerId].team : -1 },
    players: players.map((p,i)=>({ x:renderPosX[i], z:renderPosZ[i], team:p.team, isYou:i===0, hasBall:p.hasBall })),
    cameraMode: presetOverride ?? rig2.mode, touch: document.body.classList.contains('touch'),
    goalFlash: phase==='goal'? clamp01(match.goalT/CONFIG.match.goalPause+0.25) : goalFlash,
  };
  // fix minimap positions to render positions (x above approximate for i>0 uses phys pos, fine at 120hz)
  for(let mi=1; mi<markers.length; mi++){ for(let mj=0; mj<mi; mj++){ if(Math.abs(markers[mi].x-markers[mj].x)<58 && Math.abs(markers[mi].y-markers[mj].y)<26) markers[mi].y = markers[mj].y-26; } }
  hud.render(hs, match.stats, markers, dt, t);
  renderer.render(scene, camera);
}
const _vAxis = new THREE.Vector3(); const _q = new THREE.Quaternion();

// ---------- main loop (fixed 120Hz + interpolation, BMX pattern) ----------
let lastNow = performance.now(); let acc = 0; let elapsed = 0; let fpsEst = 60; let firstFrame = true;
function frame(now:number){
  requestAnimationFrame(frame);
  if(scripted) return;
  let dt = (now-lastNow)/1000; lastNow = now;
  const frameMs = dt*1000; govern(frameMs);
  fpsEst += ((dt>0? 1/dt:60) - fpsEst)*0.05;
  dt = clamp(dt, 0, 0.1); elapsed += dt;
  input.update(dt, rig2.yawValue());
  Object.assign(humanIntent, input.intent);
  if(!match.paused){
    acc += dt;
    let steps = 0;
    const fdt = CONFIG.physics.dt;
    while(acc >= fdt && steps < CONFIG.physics.maxStepsPerFrame){ fixedStep(fdt); acc -= fdt; steps++; }
    if(steps >= CONFIG.physics.maxStepsPerFrame) acc = 0;
  } else { acc = 0; }
  const alpha = match.paused? 1: clamp01(acc/CONFIG.physics.dt);
  renderFrame(Math.min(dt,0.05), alpha, elapsed);
  if(firstFrame){ firstFrame=false; document.getElementById('boot')?.classList.add('gone'); }
}

// ---------- harness ----------
function stats(){
  return {
    ready: !firstFrame, fps: Math.round(fpsEst), dpr: pixelRatio,
    draws: renderer.info.render.calls, tris: renderer.info.render.triangles,
    phase: match.phase, score: match.score, time: Math.round(match.time*10)/10, paused: match.paused,
    ball: { x:+ball.pos.x.toFixed(2), y:+ball.pos.y.toFixed(2), z:+ball.pos.z.toFixed(2), vx:+ball.vel.x.toFixed(2), vy:+ball.vel.y.toFixed(2), vz:+ball.vel.z.toFixed(2), owner: ball.ownerId, inHands: ball.inHands },
    players: players.map(p=>({ id:p.id, name:p.name, team:p.team, role:p.role, x:+p.pos.x.toFixed(2), z:+p.pos.z.toFixed(2), speed:+p.speed.toFixed(2), stamina:Math.round(p.stamina), blend:+p.sprintBlend.toFixed(2), lockout:p.sprintLockout, charge:+p.charge.toFixed(2), heading:+p.heading.toFixed(2), jumpT:+p.jumpT.toFixed(2), diveT:+p.diveT.toFixed(2), shieldT:+p.shieldT.toFixed(2), boostT:+p.boostT.toFixed(2), hasBall:p.hasBall, stun:+p.stunTimer.toFixed(2), slide:+p.slideTimer.toFixed(2) })),
    cameraMode: presetOverride ?? rig2.mode, clock: formatClock(match.time),
    camera: { x:+camera.position.x.toFixed(2), y:+camera.position.y.toFixed(2), z:+camera.position.z.toFixed(2), fov:+camera.fov.toFixed(1) },
  };
}
(window as any).__STRIKER__ = {
  ready: false,
  reset(){ match.score=[0,0]; match.time=CONFIG.match.duration; match.stats={shots:0,passes:0,tacklesWon:0,saves:0}; startCountdown(0); },
  setTime(sec:number){ match.time = sec; },
  setPhase(ph:string){
    if(ph==='menu'){ match.phase='menu'; resetKickoff(players,ball,0); }
    else if(ph==='countdown'){ startCountdown(0); }
    else if(ph==='play' || ph==='racing'){ if(match.phase==='menu'||match.phase==='finished') startMatch(); match.phase='play'; match.paused=false; }
    else if(ph==='finished' || ph==='results'){ match.phase='finished'; }
    else if(ph==='goal'){ match.phase='goal'; match.goalT=CONFIG.match.goalPause; }
  },
  setControls(partial: Partial<Intent>){ forcedIntent = partial; Object.assign(humanIntent, partial); },
  clearControls(){ forcedIntent=null; Object.assign(humanIntent, emptyIntent()); },
  rotateCamera(dx:number, dy:number){ rig2.applyDelta(dx, dy); },
  setCameraPreset(name:string){
    if(name==='broadcast'){ presetOverride=null; rig2.setMode('broadcast'); }
    else if(name==='chase' || name==='auto'){ presetOverride=null; rig2.setMode('chase'); }
    else if(name==='topdown' || name==='aerial'){ presetOverride='topdown'; }
    else if(name==='behindgoal'){ presetOverride='behindgoal'; }
    else presetOverride=null;
    rig2.snap();
  },
  simulate(seconds:number, dt=CONFIG.physics.dt){
    scripted = true;
    const steps = Math.round(seconds/dt);
    for(let i=0;i<steps;i++){ fixedStep(dt); if(forcedIntent) Object.assign(humanIntent, forcedIntent); }
    const alpha = 1;
    renderFrame(0.016, alpha, elapsed);
  },
  release(){ scripted=false; lastNow=performance.now(); },
  stats, probe: stats,
  ballState(){ return stats().ball; },
  teleportBall(x:number,y:number,z:number,vx:number,vy:number,vz:number){ ball.pos.set(x,y,z); ball.prevPos.copy(ball.pos); ball.vel.set(vx,vy,vz); ball.ownerId=-1; },
  stunPlayer(id:number){ players[id].stunTimer = 2; },
  teleportPlayer(id:number,x:number,z:number,heading:number){ const p=players[id]; p.pos.set(x,0,z); p.prevPos.copy(p.pos); p.vel.set(0,0,0); p.speed=0; p.heading=heading; },
  giveBall(id:number){ ball.ownerId=id; ball.lastTouchId=id; const p=players[id]; ball.pos.set(p.pos.x + Math.sin(p.heading)*0.9, CONFIG.ball.radius, p.pos.z + Math.cos(p.heading)*0.9); },
};

applySize();
const presetParam = urlParams.get('preset'); if(presetParam) (window as any).__STRIKER__.setCameraPreset(presetParam);
const phaseParam = urlParams.get('phase');
if(phaseParam==='play'){ startMatch(); match.phase='play'; match.countdownT=0; }
else if(phaseParam==='countdown'){ startMatch(); }
else if(presetParam){ startMatch(); match.phase='play'; }
requestAnimationFrame(frame);
setTimeout(()=>{ (window as any).__STRIKER__.ready = true; }, 600);

// PAL unused guard (palette consumers in world/players use it; keep import meaningful)
void PAL;
