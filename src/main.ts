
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
import { HUMAN, setHuman } from './core/session';
import { ShieldAura } from './fx/aura';
import { HEX, SUN_DIR, PAL } from './render/palette';
import { applyCel, createCelMaterial, updateCelGlobals } from './render/celMaterial';
import { createSky } from './render/sky';
import { SprintPuffs } from './render/puffs';
import { makeBallTexture, makeBlobTexture, makeGlowTexture } from './render/textures';
import { createBallVisual } from './fx/ballVisual';
import { buildWorld } from './world/world';
import { createWeather } from './world/weather';
import { createPlayerMesh, loadCharacterTemplate } from './players/playerMesh';
import type { PlayerRig } from './players/playerMesh';
import { CameraRig } from './camera/cameraRig';
import { Hud, type AbilityAction } from './ui/hud';
import { setDifficulty } from './ai/SkillProfile';
import {
  DAILY_TARGET, KITS, SEASON_DIFFICULTY, SEASON_LENGTH,
  cycleKit, currentKit, dailyAvailable, loadProgress, markDailyDone,
  recordMatchHistory, recordSeasonResult, resetAllProgress, resetSeason,
  isUnlocked, saveProgress, saveSettings, seasonComplete, todayKey,
  type Kit, type Result, type SettingsState,
} from './game/progress';
import { MenuShell } from './ui/menu/shell';
import { createHomeScreen } from './ui/menu/home';
import { createKitScreen } from './ui/menu/kitEditor';
import { createStatsScreen } from './ui/menu/stats';
import { createSettingsScreen } from './ui/menu/settings';
import { Scorecard } from './ui/menu/scorecard';
import type { MenuActions, MenuModel } from './ui/menu/types';
import {
  happytime, initPlatform, isPortal, loadingFinish, loadingStart,
  gameplayStart, gameplayStop, requestAd, setMuted as setPlatformMuted,
  isCrazyGames, loadValue, saveValue,
} from './platform/crazy';
import { AudioSynth } from './audio/audioSynth';
import { applyTouchClass, bindTouchControls } from './ui/touch';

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
const weather = createWeather(); scene.add(weather.group);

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
  { kit: HEX.teamBlue, shorts: HEX.teamBlueDark, socks: HEX.teamBlue, skin: 0xc98a5e, hair: 0x241a2e },
  { kit: HEX.gkYellow, shorts: 0x241a2e, socks: 0x241a2e, skin: 0xe8b088, hair: 0x14100c, gk: true },
  { kit: HEX.teamRed, shorts: HEX.teamRedDark, socks: HEX.teamRed, skin: 0xf5c39c, hair: 0x241a2e },
  { kit: HEX.teamRed, shorts: HEX.teamRedDark, socks: HEX.teamRed, skin: 0x6e4530, hair: 0x0e0a08 },
  { kit: HEX.teamRed, shorts: HEX.teamRedDark, socks: HEX.teamRed, skin: 0xd9a173, hair: 0x4a2c18 },
];
const playerStyles = [0, 5, 3, 1, 4, 2, 0, 5];
const characterTemplate = await loadCharacterTemplate(
  new URL('./players/assets/ual-mannequin.glb', import.meta.url).href,
  new URL('./players/assets/ual-locomotion.glb', import.meta.url).href,
).catch(() => null);
const rigs: PlayerRig[] = players.map((p,i)=>{ const r = createPlayerMesh({ ...kits[i], style: playerStyles[i] }, characterTemplate); scene.add(r.group); return r; });

const blobTex = makeBlobTexture();
function makeBlob(scale:number, opacity:number){
  const m = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale), new THREE.MeshBasicMaterial({ map: blobTex, transparent:true, opacity, depthWrite:false }));
  m.rotation.x = -Math.PI/2; m.position.y = 0.02; m.renderOrder = 2; scene.add(m); return m;
}
const playerBlobs = players.map(()=> makeBlob(1.7, 0.55));
const ballBlob = makeBlob(0.95, 0.55);

const ballRing = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.5, 32), new THREE.MeshBasicMaterial({ color: 0xffd23c, transparent:true, opacity:0.9, depthWrite:false, side:THREE.DoubleSide }));
ballRing.rotation.x = -Math.PI/2; ballRing.position.y = 0.035; ballRing.renderOrder = 3; scene.add(ballRing);
const ringMats = [0x35c8ff, 0x35c8ff, 0x35c8ff, 0x35c8ff, 0xff5fa8, 0xff5fa8, 0xff5fa8, 0xff5fa8];
// Space-dodge aura: gold ground ring + chest halo + activation shockwave, all
// fading with the 1.2 s timer so the invincibility window is readable in-world.
const shieldAura = new ShieldAura(players.length);
scene.add(shieldAura.group);

// Pass-target highlight rings: lime = an option, gold = the one right-click hits.
// Shown only while the human has the ball, and only over their own team-mates.
const passHi = players.map(()=>{
  const m = new THREE.Mesh(
    new THREE.RingGeometry(0.46, 0.6, 36),
    // Solid, not additive: on white snow an additive lime ring washes out to
    // white and stops reading. Ink wants a hard edge anyway.
    new THREE.MeshBasicMaterial({ color: 0x2ecc40, transparent:true, opacity:0, depthWrite:false,
      side:THREE.DoubleSide, toneMapped:false }));
  m.rotation.x = -Math.PI/2; m.position.y = 0.055; m.renderOrder = 4; m.visible = false;
  scene.add(m); return m;
});

const rings = players.map((p,i)=>{
  const colHex = i===HUMAN.id? 0xffd23c : ringMats[i];
  const m = new THREE.Mesh(new THREE.RingGeometry(0.5, i===HUMAN.id?0.62:0.59, 36), new THREE.MeshBasicMaterial({ color: colHex, transparent:true, opacity:0.85, depthWrite:false, side:THREE.DoubleSide }));
  m.rotation.x = -Math.PI/2; m.position.y=0.03; m.renderOrder=3; scene.add(m); return m;
});
const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(CONFIG.ball.radius, 30, 22),
  createCelMaterial({ color: 0xffffff, map: makeBallTexture(), outlinePx: 2.6, rimStrength: 0.35, specStrength: 0.5, specPower: 24 }));
ballMesh.scale.setScalar(1.32); // visual readability cheat: physics radius stays 0.22
scene.add(ballMesh);
// Ball presentation: rolling spin, bounce squash/stretch, contact blob + ring thump.
const ballVisual = createBallVisual({ mesh: ballMesh, ring: ballRing, blob: ballBlob });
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

// ---------- flight-path ink trail (SPEC §2) — every kick, human or bot ----------
// The dotted preview above is the human's aim assist. This is the other half: the
// ball's ACTUAL flight, restarted by the kick event and drawn as an ink ribbon while
// the ball is in the air. ONE code path for all 8 players: the kicker id only picks
// the ink (gold for YOU, the team ring accent for everybody else) — bots and the
// human are sampled, faded and drawn exactly the same way.
const TRAIL_MAX = 48;                              // flight samples per kick; oldest is dropped
const TRAIL_FADE = 0.15;                           // s of ink fade once the ball touches down
const TRAIL_GROUND_Y = CONFIG.ball.radius + 0.05;  // SPEC §2 visibility rule: ball.pos.y > radius + 5 cm
// Slimmer than the original 0.14 / 0.26: the fx ink ribbon now draws on the
// same shot, and two wide ribbons stacked read as a golden pillar.
const TRAIL_W = 0.10, TRAIL_W_BACK = 0.18;         // ribbon width (m); the dark underlay is wider
const TRAIL_COL = [0x35c8ff, 0xff5fa8];            // team ink = the ground-ring accents (blue / red-pink)
const TRAIL_COL_YOU = 0xffd23c;                    // the human's own gold ring accent
const trailMat = new THREE.MeshBasicMaterial({ color: TRAIL_COL_YOU, transparent:true, opacity:0.95, depthWrite:false, side:THREE.DoubleSide });
const trailBackMat = new THREE.MeshBasicMaterial({ color: HEX.ink, transparent:true, opacity:0.9, depthWrite:false, side:THREE.DoubleSide });
const trailGeo = new THREE.PlaneGeometry(1, 1);    // one unit quad, sized per segment in the instance matrix
// depthWrite stays off (transparent ink that must not occlude the player running
// through it) but depth TEST stays on; renderOrder puts it above snow/blobs/rings
// and below the aim preview, so it reads as ink lying on the pitch.
const trailMesh = new THREE.InstancedMesh(trailGeo, trailMat, TRAIL_MAX);
trailMesh.frustumCulled = false; trailMesh.renderOrder = 5; trailMesh.count = 0; trailMesh.visible = false;
scene.add(trailMesh);
const trailBack = new THREE.InstancedMesh(trailGeo, trailBackMat, TRAIL_MAX);
trailBack.frustumCulled = false; trailBack.renderOrder = 4; trailBack.count = 0; trailBack.visible = false;
scene.add(trailBack);
// ring buffer of samples + all scratch, allocated once: sampling and drawing must not
// allocate per frame (this runs inside the 120 Hz step and the render loop)
const trailPts = Array.from({ length: TRAIL_MAX }, () => new THREE.Vector3());
let trailN = 0;         // live samples
let trailHead = 0;      // next write slot
let trailAir = false;   // the ball has left the ground since this kick
let trailFadeT = 0;     // ink fade left after touchdown (s)
let trailGroundT = 0;   // grounded time before the first lift (a flat pass never lifts)
const _tlA = new THREE.Vector3(), _tlB = new THREE.Vector3();     // segment endpoints
const _tlMid = new THREE.Vector3(), _tlDir = new THREE.Vector3();
const _tlCam = new THREE.Vector3(), _tlSide = new THREE.Vector3(), _tlNormal = new THREE.Vector3();
const _tlScale = new THREE.Vector3();
const _tlM4 = new THREE.Matrix4(), _tlQ = new THREE.Quaternion(), _tlCol = new THREE.Color();

function pushTrailPoint(p: THREE.Vector3){
  if(trailN > 0){
    const last = trailPts[(trailHead - 1 + TRAIL_MAX) % TRAIL_MAX];
    if(last.distanceToSquared(p) < 0.0009) return; // < 3 cm moved: no new vertex, keeps the cap for real travel
  }
  trailPts[trailHead].copy(p);
  trailHead = (trailHead + 1) % TRAIL_MAX;
  if(trailN < TRAIL_MAX) trailN++;
}
/** Kick-event hook (shoot/pass/flick/lob, GK throw included): restart the recording in the kicker's ink. */
function startFlightTrail(playerId: number){
  trailMat.color.setHex(playerId === HUMAN.id ? TRAIL_COL_YOU : TRAIL_COL[players[playerId].team]);
  trailN = 0; trailHead = 0; trailAir = false; trailGroundT = 0; trailFadeT = TRAIL_FADE;
  pushTrailPoint(ball.pos);
}
/** New kickoff / replay: drop any ink still fading from the previous play. */
function clearFlightTrail(){
  trailN = 0; trailHead = 0; trailAir = false; trailGroundT = 0; trailFadeT = 0;
  trailMesh.count = 0; trailBack.count = 0;
  trailMesh.visible = false; trailBack.visible = false;
}
/** Per physics step: append the real path, run the airborne test and the landing fade.
 *  Sampled here (120 Hz, physics positions) rather than in the render loop so the line is
 *  the true flight rather than the interpolated ball — and so harness `simulate()` (which
 *  renders a single frame at the end) still records the whole arc. */
function sampleFlightTrail(dt: number){
  if(trailN === 0) return;
  if(ball.pos.y > TRAIL_GROUND_Y){                    // SPEC §2: airborne -> keep recording
    trailAir = true; trailGroundT = 0; trailFadeT = TRAIL_FADE;
    pushTrailPoint(ball.pos);
    return;
  }
  if(trailAir){ trailFadeT -= dt; if(trailFadeT <= 0) trailN = 0; return; } // landed: fade, then clear
  trailGroundT += dt; if(trailGroundT > TRAIL_FADE) trailN = 0;             // flat pass never lifted: nothing to draw
}
/** Draw the recorded path. Visible ONLY while the ball is airborne, plus the short
 *  landing fade — a ball rolling on the ground leaves no ink on screen. */
function updateFlightTrail(){
  const airborne = ball.pos.y > TRAIL_GROUND_Y;
  if(trailN < 2 || !(airborne || (trailAir && trailFadeT > 0))){
    trailMesh.count = 0; trailBack.count = 0;
    trailMesh.visible = false; trailBack.visible = false;
    return;
  }
  const fade = airborne ? 1 : clamp01(trailFadeT / TRAIL_FADE);
  trailMat.opacity = 0.95 * fade; trailBackMat.opacity = 0.9 * fade;
  let placed = 0;
  for(let i = 0; i < trailN - 1; i++){
    _tlA.copy(trailPts[(trailHead - trailN + i + TRAIL_MAX) % TRAIL_MAX]);
    _tlB.copy(trailPts[(trailHead - trailN + i + 1 + TRAIL_MAX) % TRAIL_MAX]);
    _tlDir.subVectors(_tlB, _tlA);
    const len = _tlDir.length();
    if(len < 1e-3) continue;                          // duplicate sample
    _tlDir.multiplyScalar(1/len);
    _tlMid.addVectors(_tlA, _tlB).multiplyScalar(0.5);
    // Billboard each segment around its own axis (side = dir x toCamera) so the ribbon
    // always shows its face and never thins out edge-on when a shot flies along the view.
    _tlCam.subVectors(camera.position, _tlMid).normalize();
    _tlSide.crossVectors(_tlDir, _tlCam);
    if(_tlSide.lengthSq() < 1e-6) _tlSide.set(0, 1, 0).cross(_tlDir);   // shot straight down the view axis
    if(_tlSide.lengthSq() < 1e-6) _tlSide.set(1, 0, 0);                 // vertical shot, camera on the same axis
    _tlSide.normalize();
    _tlNormal.crossVectors(_tlSide, _tlDir).normalize();                // quad normal = +X x +Y for makeBasis
    _tlM4.makeBasis(_tlSide, _tlDir, _tlNormal);
    _tlQ.setFromRotationMatrix(_tlM4);
    _tlScale.set(TRAIL_W, len, 1);
    _tlM4.compose(_tlMid, _tlQ, _tlScale);
    trailMesh.setMatrixAt(placed, _tlM4);
    _tlScale.set(TRAIL_W_BACK, len, 1);
    _tlM4.compose(_tlMid, _tlQ, _tlScale);
    trailBack.setMatrixAt(placed, _tlM4);
    _tlCol.setScalar(0.45 + 0.55*(i/(trailN - 1)));    // tail dims into the snow, head is full ink
    trailMesh.setColorAt(placed, _tlCol);
    placed++;
  }
  trailMesh.count = placed; trailBack.count = placed;
  trailMesh.instanceMatrix.needsUpdate = true; trailBack.instanceMatrix.needsUpdate = true;
  if(trailMesh.instanceColor) trailMesh.instanceColor.needsUpdate = true;
  trailMesh.visible = placed > 0; trailBack.visible = placed > 0;
}

const rig2 = new CameraRig(camera);
const input = new InputManager(gl);
const hud = new Hud(hudCanvas);
input.onFirstGesture = ()=> audio.unlock();
input.onCameraToggle = ()=> rig2.toggleMode();
input.onRolePick = (role)=>{ chooseRole(role); if(match.phase==='menu') startMatch(); };
// Any input skips the first-run hint (it also fades itself after 7 s).
window.addEventListener('keydown', ()=>{ hideOnboarding(); }, { capture: true });
window.addEventListener('pointerdown', ()=>{ hideOnboarding(); }, { capture: true });
// Mute: the portal keeps its own mute state, so tell it whenever ours changes.
window.addEventListener('keydown', (e)=>{
  if(e.code !== 'KeyM' || e.repeat) return;
  const next = !audio.isMuted();
  audio.setMuted(next); setPlatformMuted(next); saveValue('ink.muted', next ? '1' : '0');
  menu.setMuted(next);
});

/** Fire one action from an on-screen ability chip (click/tap on the HUD). */
function fireAbility(a: AbilityAction): void {
  const it = input.intent;
  switch (a) {
    case 'shoot': case 'punch': it.kickHeld = true; it.kickReleased = true; break;
    case 'pass': case 'throw': it.pass = true; break;
    case 'lob': it.lob = true; break;
    case 'flick': it.flick = true; break;
    case 'tackle': it.tackle = true; break;
    // the dive is A/D facing + a click, so the chip feeds the same two channels
    case 'diveL': input.queueTouchDive(-1); break;
    case 'diveR': input.queueTouchDive(1); break;
    case 'jump': it.jump = true; break;
    case 'dodge': input.queueTouchDodge(); break;
    case 'sprint': break; // sprint is a hold, not a press
  }
}

// Clicking/tapping a chip fires it. Guarded by pointer lock: while the mouse is
// captured the cursor is hidden, so there is nothing to aim at.
window.addEventListener('pointerdown', (e)=>{
  // Menu: the canvas role chips are clickable, but ONLY while the DOM menu is
  // not on screen. The DOM menu owns the pointer when it is open — its own
  // buttons must not have their clicks stolen by these dead rectangles.
  if(match.phase==='menu'){
    if(menu.isOpen) return;
    const r0 = hudCanvas.getBoundingClientRect();
    const role = hud.hitRole(e.clientX - r0.left, e.clientY - r0.top);
    if(role){
      e.preventDefault(); e.stopPropagation();
      audio.unlock(); chooseRole(role); startMatch();
    }
    return;
  }
  if(match.phase!=='play' && match.phase!=='countdown') return;
  if(document.pointerLockElement) return;
  const r = hudCanvas.getBoundingClientRect();
  const act = hud.hitAbility(e.clientX - r.left, e.clientY - r.top);
  if(!act) return;
  e.preventDefault(); e.stopPropagation();
  fireAbility(act);
}, true);
input.onPauseToggle = ()=>{ if(match.phase==='play' || match.phase==='countdown'){ match.paused = !match.paused; } };

// Pointer cursor over the menu's clickable chips (they are canvas-drawn, so the
// browser has no idea they are buttons).
window.addEventListener('mousemove', (e)=>{
  if(document.pointerLockElement) return;
  let hot = false;
  if(match.phase==='menu' && !menu.isOpen){
    const r = hudCanvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    hot = !!hud.hitRole(x, y) || hud.hitPlay(x, y);
  }
  document.body.style.cursor = hot ? 'pointer' : '';
});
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
// Wheel zoom (cameraRig owns the range + easing). Listened on window so it also
// works while the pointer is locked and when the cursor sits over the HUD.
window.addEventListener('wheel', (e)=>{
  if(match.phase!=='play' && match.phase!=='countdown') return;
  // wheel UP (deltaY < 0) = zoom IN = closer: the rig grows its distance with
  // the zoom factor, so the step follows deltaY, not its negation.
  rig2.zoomBy(e.deltaY / (e.deltaMode === 1 ? 3 : 100));
}, { passive: true });
gl.addEventListener('mousedown', (e: MouseEvent)=>{ audio.unlock(); if(match.phase==='menu' && !menu.isOpen && e.button===0) startMatch(); });

// ---------- flow ----------
let lastCountdownBeep = 99;
let goalFlash = 0;
let forcedIntent: Partial<Intent> | null = null;
let scripted = false;
let presetOverride: string | null = null;
let hotTrailT = 0;
const urlParams = new URLSearchParams(location.search);

/** Human role pick: striker drives player 0, keeper drives the goalie (1). */
function chooseRole(role: 'striker' | 'keeper'){
  setHuman(role === 'keeper' ? 1 : 0, role);
  // the keeper needs to see the whole approach: wider base distance + range
  rig2.setKeeperMode(role === 'keeper');
}
function startMatch(){
  if(match.phase!=='menu' && match.phase!=='finished') return;
  hideRunCard();
  scorecard.hide();
  menu.close();
  runEndHandled = false;
  match.score = [0,0]; match.time = CONFIG.match.duration; match.stats = { shots:0, passes:0, tacklesWon:0, saves:0 };
  startCountdown(0);
  showOnboardingOnce();
}

// ---- first-run onboarding (inside gameplay, one tap to skip) --------------
let onboardTimer: number | undefined;
function hideOnboarding(): void {
  const el = document.getElementById('onboard');
  if(el) el.classList.add('hidden');
  if(onboardTimer !== undefined){ clearTimeout(onboardTimer); onboardTimer = undefined; }
}
function showOnboardingOnce(): void {
  if(loadValue('ink.onboarded', '0') === '1') return;
  saveValue('ink.onboarded', '1');
  const el = document.getElementById('onboard');
  if(!el) return;
  // Say the right controls for the device: a phone player has no mouse or WASD.
  el.innerHTML = document.body.classList.contains('touch')
    ? '<b>STICK</b> move &nbsp;·&nbsp; <b>DRAG</b> look &nbsp;·&nbsp; <b>KICK</b> shoot &nbsp;·&nbsp; <b>FLICK</b> pass<small>TAP TO START</small>'
    : '<b>W A S D</b> move &nbsp;·&nbsp; <b>MOUSE</b> aim &nbsp;·&nbsp; <b>LMB</b> shoot &nbsp;·&nbsp; <b>RMB</b> pass &nbsp;·&nbsp; <b>SHIFT</b> sprint<small>TAP OR PRESS ANY KEY TO START</small>';
  el.classList.remove('hidden');
  onboardTimer = window.setTimeout(hideOnboarding, 7000);
}
function startCountdown(kickoff: TeamId){
  // Drop the goal celebration fast: the crowd roar must not bleed into the
  // next kickoff, and the countdown whistle should land on a clean bed.
  audio.endCelebration(0.6);
  resetKickoff(players, ball, kickoff);
  ballVisual.reset();
  match.kickoffTeam = kickoff; match.phase = 'countdown'; match.countdownT = CONFIG.match.countdown; match.paused=false;
  lastCountdownBeep = 99; ai.reset(); gameplay.reset(); rig2.snap(); rig2.kickoff();
  clearFlightTrail(); // a fresh kickoff must not draw last play's ink
  fx.reset();         // nor last play's confetti / snow bursts
}
function onGoal(team: TeamId, scorerId:number){
  match.score[team]++; match.scorerId = scorerId; match.scorerTeam = team;
  match.scorerName = scorerId>=0? players[scorerId].name : (team===0?'BLUE':'RED');
  match.phase = 'goal'; match.goalT = CONFIG.match.goalPause; match.lastEvent = 'goal';
  if(team===0 && dailyRun) dailyGoals++;
  goalFlash = 1;
  const gx = team===0? HALF_L : -HALF_L;
  fx.goalBurst(gx, clamp(ball.pos.z,-3,3), team);
  audio.goal();
}
window.addEventListener('keydown', (e: KeyboardEvent)=>{
  if((e.code==='Enter' || e.code==='Space') && (match.phase==='menu' || match.phase==='finished')){
    audio.unlock();
    // After a season match the run is still open: continue it instead of
    // dropping the player into a friendly.
    if(awaitingSeasonNext){ awaitingSeasonNext = false; startSeason(); }
    else startMatch();
  }
  // ---- meta progression: season / daily / kit -------------------------------
  if(e.code==='KeyS' && match.phase==='menu'){ audio.unlock(); startSeason(); }
  if(e.code==='KeyD' && match.phase==='menu' && !match.paused){ audio.unlock(); startDaily(); }
  if(e.code==='KeyK' && match.phase==='menu'){ applyEquippedKit(cycleKit(progress)); audio.uiClick(); }
});

// ---- season / daily / kit state -------------------------------------------
let progress = loadProgress();
let blueKit: Kit = currentKit(progress);
let seasonRun = false;
let dailyRun = false;
let dailyGoals = 0;
let awaitingSeasonNext = false;

// ---- DOM menu layer (home / kit / stats / settings) -----------------------
// The canvas HUD still owns everything in-match; this layer owns the menu and
// the post-match scorecard, and hands every change back through MenuActions so
// there is exactly one place that writes progress.
const scorecard = new Scorecard();
let hudHints = progress.settings.hints;
let lastMenuSig = '';
let bannerShown = false;

function applySettings(s: SettingsState): void {
  audio.setVolume(s.master);
  rig2.setMode(s.cameraMode);
  hudHints = s.hints;
}

const menuActions: MenuActions = {
  play: () => { startMatch(); },
  startSeason: () => { startSeason(); },
  startDaily: () => { startDaily(); },
  equipKit: (id: string) => {
    const kit = KITS.find((k) => k.id === id);
    if (!kit || !isUnlocked(kit, progress)) return;
    progress.equipped = kit.id;
    progress.customKit = null;
    saveProgress(progress);
    blueKit = kit;
    applyEquippedKit(kit);
  },
  setKitColors: (j: number, s: number, k: number) => {
    progress.customKit = { j, s, k };
    saveProgress(progress);
    for (const id of [0, 2, 3]) rigs[id]?.setKitColor(j, s, k);
  },
  clearKitColors: () => {
    progress.customKit = null;
    saveProgress(progress);
    applyEquippedKit(currentKit(progress));
  },
  setRole: (role: 'striker' | 'keeper') => chooseRole(role),
  setSettings: (patch: Partial<SettingsState>) => {
    const next = saveSettings(progress, patch);
    applySettings(next);
    // A friendly match follows the slider; season/daily set their own difficulty
    // right before kickoff, so never stomp on those.
    if (patch.difficulty !== undefined && !seasonRun && !dailyRun) setDifficulty(next.difficulty);
  },
  resetProgress: () => {
    progress = resetAllProgress();
    blueKit = currentKit(progress);
    applyEquippedKit(blueKit);
    applySettings(progress.settings);
    menu.setMuted(audio.isMuted());
    menu.toast('PROGRESS RESET');
  },
  toggleMute: () => {
    const next = !audio.isMuted();
    audio.setMuted(next);
    setPlatformMuted(next);
    saveValue('ink.muted', next ? '1' : '0');
    menu.setMuted(next);
  },
  show: (id) => menu.open(id),
  hide: () => menu.close(),
  click: () => audio.uiClick(),
};

const menu = new MenuShell(menuActions);
menu.register('home', createHomeScreen);
menu.register('kit', createKitScreen);
menu.register('stats', createStatsScreen);
menu.register('settings', createSettingsScreen);

applySettings(progress.settings);
applyEquippedKit(blueKit);
menu.setMuted(audio.isMuted());
if (progress.customKit) {
  const c = progress.customKit;
  for (const id of [0, 2, 3]) rigs[id]?.setKitColor(c.j, c.s, c.k);
}

/** Everything the menu screens read, built fresh from the saved run. */
function menuModel(): MenuModel {
  const totals = { played: progress.history.length, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0 };
  for (const h of progress.history) {
    totals.goalsFor += h.a;
    totals.goalsAgainst += h.b;
    if (h.r === 'W') totals.wins += 1;
    else if (h.r === 'D') totals.draws += 1;
    else totals.losses += 1;
  }
  const seasonWins = progress.results.filter((r) => r === 'W').length;
  const played = progress.history.length;
  return {
    level: 1 + Math.floor(played / 4),
    // Monotonic by construction: the bar only ever grows with matches played.
    xp: { cur: (played % 4) * 25, max: 100 },
    coins: progress.wins * 50 + totals.wins * 25,
    season: {
      match: progress.seasonMatch,
      length: SEASON_LENGTH,
      results: progress.results,
      wins: seasonWins,
      complete: seasonComplete(progress),
      difficulty: SEASON_DIFFICULTY[progress.seasonMatch] ?? 1,
    },
    daily: { ready: dailyAvailable(progress), target: DAILY_TARGET },
    kits: KITS.map((k) => ({
      id: k.id, name: k.name, jersey: k.jersey, shorts: k.shorts, socks: k.socks,
      unlocked: isUnlocked(k, progress), winsNeeded: k.winsNeeded,
    })),
    equippedKitId: progress.equipped,
    customKit: progress.customKit,
    role: HUMAN.role,
    history: progress.history.map((h) => ({ result: h.r, blue: h.a, red: h.b, date: h.d })),
    totals,
    settings: progress.settings,
  };
}

/** Cheap change detector: only rebuild the menu DOM when something it shows moved. */
function menuSignature(): string {
  const c = progress.customKit;
  return [
    progress.seasonMatch, progress.wins, progress.results.join(''),
    progress.equipped, c ? `${c.j},${c.s},${c.k}` : '-',
    progress.dailyDate, todayKey(), progress.history.length, HUMAN.role,
    progress.settings.master.toFixed(2), progress.settings.cameraMode,
    progress.settings.difficulty.toFixed(2), progress.settings.hints ? '1' : '0',
  ].join('|');
}

function applyEquippedKit(kit: Kit): void {
  blueKit = kit;
  // ids 0, 2, 3 are the blue outfield players; the keeper (1) keeps his kit
  for(const id of [0, 2, 3]){
    const rig = rigs[id];
    if(rig) rig.setKitColor(kit.jersey, kit.shorts, kit.socks);
  }
}

/** The legacy DOM run card is retired: the scorecard owns the end of a match. */
function hideRunCard(): void {
  document.getElementById('runcard')?.classList.remove('show');
}

function startSeason(): void {
  if(seasonComplete(progress)) { resetSeason(progress); }
  seasonRun = true; dailyRun = false;
  setDifficulty(SEASON_DIFFICULTY[progress.seasonMatch] ?? 1);
  startMatch();
}

function startDaily(): void {
  if(!dailyAvailable(progress)) return;
  dailyRun = true; seasonRun = false; dailyGoals = 0;
  setDifficulty(1.05);
  startMatch();
}

/** Called once when a match reaches 'finished'. */
let runEndHandled = false;
function resolveRunEnd(): void {
  if(runEndHandled) return;
  runEndHandled = true;
  const blue = match.score[0];
  const red = match.score[1];
  const result: Result = blue > red ? 'W' : blue < red ? 'L' : 'D';
  hideOnboarding();
  // Only the run modes are recorded: the home card tells the player a friendly
  // records nothing, and the stats screen should not disagree with it.
  if(seasonRun || dailyRun) recordMatchHistory(progress, blue, red);

  const kpis = [
    { label: 'SHOTS', value: String(match.stats.shots) },
    { label: 'PASSES', value: String(match.stats.passes) },
    { label: 'TACKLES', value: String(match.stats.tacklesWon) },
    { label: 'SAVES', value: String(match.stats.saves) },
  ];
  const toMenu = (): void => { scorecard.hide(); awaitingSeasonNext = false; match.phase = 'menu'; };

  let title = 'FULL TIME';
  let ribbon: string | undefined;
  let actions: Array<{ label: string; primary?: boolean; onClick(): void }> = [];

  if(seasonRun){
    seasonRun = false;
    const gained = recordSeasonResult(progress, result);
    const done = seasonComplete(progress);
    title = done ? 'SEASON COMPLETE' : `MATCH ${progress.seasonMatch} OF ${SEASON_LENGTH}`;
    ribbon = gained ? `KIT UNLOCKED: ${gained.name}` : undefined;
    // The next match is still part of this run; Enter continues it.
    awaitingSeasonNext = !done;
    setDifficulty(progress.settings.difficulty);
    actions = done
      ? [{ label: 'NEW SEASON', primary: true, onClick: () => { scorecard.hide(); awaitingSeasonNext = false; startSeason(); } },
         { label: 'MENU', onClick: toMenu }]
      : [{ label: 'NEXT MATCH', primary: true, onClick: () => { scorecard.hide(); awaitingSeasonNext = false; startSeason(); } },
         { label: 'MENU', onClick: toMenu }];
  } else if(dailyRun){
    dailyRun = false;
    markDailyDone(progress);
    title = 'DAILY CHALLENGE';
    ribbon = `${dailyGoals} GOALS — TARGET ${DAILY_TARGET}`;
    setDifficulty(progress.settings.difficulty);
    actions = [{ label: 'MENU', primary: true, onClick: toMenu }];
  } else {
    setDifficulty(progress.settings.difficulty);
    actions = [{ label: 'PLAY AGAIN', primary: true, onClick: () => { scorecard.hide(); startMatch(); } },
               { label: 'MENU', onClick: toMenu }];
  }

  scorecard.show({
    title, blue, red, result, stats: match.stats, kpis, ribbon, actions,
    blueName: blueKit.name, redName: 'RED',
  });
}

let bounceAudioT = 0, wallAudioT = 0, tickT = 0, sprayT = 0, slideSprayT = 0;
function handleEvents(evs: GameEvent[]){
  for(const e of evs){
    switch(e.type){
      // every kick event restarts the flight-path recording — same call for all 8 ids, so
      // bots get the trajectory line exactly like the human (SPEC §2)
    case 'shoot': if(e.playerId===HUMAN.id) match.stats.shots++; audio.kick(e.power); fx.kickBurst(ball.pos.x, ball.pos.y, ball.pos.z, ball.vel.x, ball.vel.z, e.power); if(e.power>0.5) hotTrailT=0.7; startFlightTrail(e.playerId); break;
    case 'pass': if(e.playerId===HUMAN.id) match.stats.passes++; audio.pass(); fx.kickBurst(ball.pos.x, ball.pos.y, ball.pos.z, ball.vel.x, ball.vel.z, 0.35); startFlightTrail(e.playerId); break;
    case 'flick': case 'lob': audio.kick(0.55); fx.kickBurst(ball.pos.x, ball.pos.y, ball.pos.z, ball.vel.x, ball.vel.z, 0.6); startFlightTrail(e.playerId); break;
      case 'tackleStart': break;
      case 'tackleWin': if(e.playerId===HUMAN.id) match.stats.tacklesWon++; audio.tackle(); fx.tackleBurst(ball.pos.x, ball.pos.z); break;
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
  if(p.id===HUMAN.id){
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
    intents[HUMAN.id] = fi;
  } else intents[HUMAN.id] = humanIntent;
  const isFirst = true; void isFirst;
  // Every non-human player is AI driven — index 0 is NOT special any more, the
  // human may be player 0 (striker) or 1 (keeper).
  for(let i=0;i<players.length;i++){
    if(i === HUMAN.id) continue;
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
    sprayT-=dt; const p0speed = players[HUMAN.id].speed;
    if(p0speed>6.5 && sprayT<=0){ sprayT=0.07; fx.snowKick(players[HUMAN.id].pos.x, 0.1, players[HUMAN.id].pos.z, 0,0, 0.4); }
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
      locoDist[i] += p.speed*dt;   // sim-driven ground distance: the skinned rig turns this into clip phase
      if(p.speed>0.4 && p.stunTimer<=0 && p.slideTimer<=0){
        const amp = 0.62*clamp01(p.speed/2.5)*(1+0.25*(p.sprintBlend??0));
        const stride = 2*0.82*Math.sin(Math.min(amp,1.35));
        if(stride>0.06) runPhases[i] += dt*Math.min(36, Math.PI*p.speed/stride);
      }
    }
  }
  if(evs.length) handleEvents(evs);
  sampleFlightTrail(dt); // AFTER the kick events: this step's kick + its first flight sample
  // Trail samples live on the fixed clock so a ribbon stays continuous under
  // harness simulate(); Fx.update() (render frame) only ages and draws them.
  fx.ballTrail(dt, ball.pos, ball.vel.length(), hotTrailT > 0);
  fx.playerBursts(players); // jump landings + dodge activation (self-tracking)
  if(forcedIntent===null && !scripted){ input.clearEdges(); const hi=humanIntent as Intent; hi.kickReleased=false; hi.pass=false; hi.flick=false; hi.lob=false; hi.tackle=false; hi.requestBall=false; }
}
function aimsAdapter(p: (typeof players)[number]){
  let h = aimForPlayer(p);
  if (p.id !== HUMAN.id) h += p.aimErrorOffset; // per-shot sampled error (BotBrain), AI only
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
let locoDist = players.map(()=>0);          // sim-driven ground distance per player
const locoShown = players.map(()=>0);        // distance already handed to the rig
let simTime = 0; // physics-clock seconds; drives pose clocks deterministically under simulate()
const sprintPuffs = new SprintPuffs();
scene.add(sprintPuffs.mesh);
const renderPosX = players.map(p=>p.pos.x); const renderPosZ = players.map(p=>p.pos.z);

function renderFrame(dt:number, alpha:number, t:number){
  const phase = match.phase;
  // camera
  const p0 = players[HUMAN.id];
  const ctx = { playerPos: _rp.set(0,0,0).copy(p0.pos), playerVel: p0.vel, playerHeading: p0.heading, ballPos: ball.pos, ballVel: ball.vel, attackDirX: 1, countdown: phase === 'countdown' };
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
  // Menu: a slow orbit around the centre circle. The card is the subject, but
  // the live pitch behind it has to feel alive or the menu reads as a still.
  if(phase === 'menu'){
    camera.up.set(0,1,0);
    if(menu.currentScreen === 'kit'){
      // Kit locker: a fixed 3/4 "studio" framing on the human player; the player
      // turns on the spot instead of the camera orbiting, so the silhouette and
      // the shirt stay readable the whole time. The card sits on the right, so
      // the look target is pushed left to park the player in the open third.
      const me = players[HUMAN.id];
      const a = 2.15;
      const rad = 4.3;
      const leftX = Math.sin(a), leftZ = -Math.cos(a);
      camera.position.set(me.pos.x + Math.cos(a) * rad, 2.35, me.pos.z + Math.sin(a) * rad);
      camera.lookAt(me.pos.x + leftX * 1.5, 0.86, me.pos.z + leftZ * 1.5);
      camera.fov = 42;
    } else {
      // Home: a hero shot. The camera orbits the human at a third-person
      // distance so the character reads at menu scale while the pitch falls away
      // behind; the look target is pushed left to park him clear of the card.
      const me = players[HUMAN.id];
      const orbit = t * 0.12;
      const rad = 3.7;
      const leftX = Math.sin(orbit), leftZ = -Math.cos(orbit);
      camera.position.set(me.pos.x + Math.cos(orbit) * rad, 2.36 + Math.sin(t * 0.3) * 0.2, me.pos.z + Math.sin(orbit) * rad);
      camera.lookAt(me.pos.x + leftX * 1.5, 0.96, me.pos.z + leftZ * 1.5);
      camera.fov = 47;
    }
    camera.updateProjectionMatrix();
  }
  sky.position.copy(camera.position);
  gl.style.cursor = (phase==='play' || phase==='countdown') && !document.body.classList.contains('touch') ? 'none' : 'default';
  world.update(dt, t, camera.position);
  weather.update(dt, camera);
  updateCelGlobals(camera, renderer.domElement.height || window.innerHeight, t);

  const winner: TeamId | -1 = phase==='finished'? (match.score[0]>match.score[1]?0:(match.score[1]>match.score[0]?1:-1)) : -1;
  markers.length = 0;
  // HUD scale: the canvas HUD computes the same clamp from its CSS height, and
  // draws the score bug's bottom edge at 108·s. Name-tag layout lives here, so
  // it has to know the same factor (was raw px, which under-spaced at 1080p+).
  const hudS = clamp(window.innerHeight / 810, 0.62, 1.6);
  // Pass options: only the carrier sees their own team-mates, and the one gold
  // ring is exactly the player a right-click would hit right now.
  const carrierIsHuman = ball.ownerId === HUMAN.id;
  const passTargetId = carrierIsHuman
    ? (gameplay.previewPassTarget(players, aims[0].x, aims[0].z)?.id ?? -1)
    : -1;
  for(let i=0;i<players.length;i++){
    const p = players[i];
    _rp.lerpVectors(p.prevPos, p.pos, alpha); renderPosX[i]=_rp.x; renderPosZ[i]=_rp.z;
    // heading interp
    let dh = p.heading - prevHeading[i]; while(dh>Math.PI)dh-=Math.PI*2; while(dh<-Math.PI)dh+=Math.PI*2;
    const hd = prevHeading[i] + dh*alpha;
    const rig = rigs[i];
    rig.group.position.copy(_rp); rig.group.rotation.y = hd;
    // Kit locker: the human turns on the spot so every side of the kit is visible
    // without ever moving the camera.
    if(phase === 'menu' && menu.currentScreen === 'kit' && i === HUMAN.id){
      rig.group.rotation.y = hd + t * 0.7;
    }
    // runPhase advances in fixedStep (sim-time), not here (render dt lied under simulate()).
    const celebrate = (phase==='goal' && p.team===match.scorerTeam) || (phase==='finished' && p.team===winner);
    const adv = Math.max(0, locoDist[i] - locoShown[i]);
    locoShown[i] = locoDist[i];
    rig.setPose({
      dt: Math.min(dt,0.05),
      speed01: clamp01(p.speed/CONFIG.player.sprintSpeed), runPhase: runPhases[i], simTime,
      sprint: p.speed>8.8, charging: p.charge>0.04, kickT: p.kickAnim,
      sliding: p.slideTimer>0, stunned: p.stunTimer>0, celebrate,
      hasBall: p.hasBall, idleT: t + i*1.7, jumpT: p.jumpT, sprintBlend: p.sprintBlend, diveT: p.diveT, diveDir: p.diveDir, heldBall: ball.inHands && ball.ownerId===i, ready: p.role==='gk' && phase==='play' && !p.hasBall && p.speed<2.5,
      // --- UAL2 rig channel -------------------------------------------------
      speedMps: p.speed,
      advance: adv,
      slideElapsed: p.slideTimer>0 ? Math.max(0, CONFIG.player.slideTime - p.slideTimer) : -1,
      stunElapsed: p.stunTimer>0 ? Math.max(0, CONFIG.player.stunTime - p.stunTimer) : -1,
      throwT: p.throwT,
      throwDur: p.throwDur,
      passKick: p.passKick,
      dodge: p.shieldT > 0,
    });
    sprintPuffs.updatePlayer(i, dt, _rp.x, _rp.z, hd, p.speed, p.sprintBlend ?? 0, runPhases[i], p.slideTimer > 0);
    // blob + ring
    const bl = playerBlobs[i];
    bl.position.set(_rp.x + shadowOff.x*0.35, 0.02, _rp.z + shadowOff.z*0.35);
    const rg = rings[i];
    rg.position.set(_rp.x, 0.03, _rp.z);
    (rg.material as THREE.MeshBasicMaterial).color.setHex(p.shieldT>0 ? 0xffd23c : (i===HUMAN.id ? 0xffd23c : ringMats[i]));
    (rg.material as THREE.MeshBasicMaterial).opacity = p.hasBall? 1: 0.5;
    // Cap the distance swell at 1.7: at 2.3 the far rings read as big hoops
    // competing with the pass-target rings (review 2, "ground markers double up").
    const sc = (p.hasBall? 1.3: 1.0) * clamp(camera.position.distanceTo(_rp)/16, 1, 1.7); rg.scale.setScalar(sc);
    // Ground rings read as gameplay state, not as celebration: during the goal
    // and full-time screens the confetti/star owns the frame, so the stacked
    // gold hoops around the scorer would just clutter it.
    rg.visible = phase !== 'goal' && phase !== 'finished';
    fx.chargeRing(i, _rp.x, _rp.z, p.charge>0.04, p.charge, t);
    // invincibility aura (fades with the 1.2 s dodge timer)
    shieldAura.update(i, _rp.x, _rp.z, hd, p.shieldT, dt);
    // pass-target highlight
    const hi = passHi[i];
    const showHi = carrierIsHuman && phase === 'play' && i !== HUMAN.id && p.team === 0 && !p.hasBall;
    hi.visible = showHi;
    if(showHi){
      const isTarget = i === passTargetId;
      const pulse = 0.5 + 0.5*Math.sin(t*7 + i*1.3);
      hi.position.set(_rp.x, 0.055, _rp.z);
      // Only the one a right-click would actually hit gets the loud gold ring;
      // the other options stay as quiet green hints instead of eight hoops.
      hi.scale.setScalar((isTarget ? 1.42 : 0.92) * (1 + 0.07*pulse));
      const hm = hi.material as THREE.MeshBasicMaterial;
      // solid green reads on snow; the pass target turns gold and swells
      hm.color.setHex(isTarget ? 0xffb200 : 0x2ecc40);
      hm.opacity = (isTarget ? 0.95 : 0.5) * (0.72 + 0.28*pulse);
    }
    // name marker: NEVER during the goal/finished cinematics (they buried the
    // far goal), and only on players close enough for the tag to be useful —
    // eight full-time pills piled up on the far stand was the worst clutter.
    if(phase==='play' || phase==='countdown'){
      const isYou = i===HUMAN.id;
      const camDist = Math.hypot(_rp.x - camera.position.x, _rp.z - camera.position.z);
      // Chase gates on camera distance; the wide broadcast/topdown cameras sit
      // far from everyone, so they gate on distance to the ball instead (the
      // 30 m camera gate left broadcast with almost no labels at all).
      const wideCam = (presetOverride ?? rig2.mode) !== 'chase';
      const nearEnough = wideCam
        ? Math.hypot(_rp.x - ball.pos.x, _rp.z - ball.pos.z) < 52
        : camDist < 30;
      if(isYou || nearEnough){
        const s = projectToScreen(_rp, 1.88);
        // The HUD draws its score bug at 108·hudS and its own marker scale
        // follows the same factor; match it so tags never land under the bug.
        if(s && s.y > 108 * hudS + 12 && Math.hypot(s.x-window.innerWidth/2, s.y-window.innerHeight/2) < window.innerWidth*0.75){
          // The player you control is always "YOU", whichever shirt that is.
          const label = isYou ? 'YOU' : p.name;
          const halfW = Math.max(28, label.length * 4.5 + 15) * hudS;
          markers.push({
            x: clamp(s.x, halfW + 6, window.innerWidth - halfW - 6),
            y: s.y,
            label, you: isYou, ball: p.hasBall, tone: p.team===0?'blue':'red',
          });
        }
      }
    }
  }
  sprintPuffs.update(dt);
  shieldAura.group.visible = phase !== 'goal' && phase !== 'finished';
  // Ages and draws every pooled FX (bursts, rings, trail sprites, flashes).
  // Nothing in the Fx system animates without this call.
  fx.update(dt, camera);
  // ball
  _bp.lerpVectors(ball.prevPos, ball.pos, alpha);
  ballVisual.update(dt, _bp, ball.vel, CONFIG.ball.radius);
  // The gold ground ring is a "loose ball" cue: while someone owns it, the
  // carrier already has a gold ring and two stacked gold hoops read as a
  // medallion (review 2). Keep it for free balls only.
  ballRing.visible = ball.ownerId < 0;
  // dotted trajectory: simulate the charged shot arc, dash per sample
  {
    const p0 = players[HUMAN.id];
    const showTraj = p0.charge > 0.03 && ball.ownerId === HUMAN.id && phase === 'play';
    if (showTraj) {
      const power = Math.max(p0.charge, 0.22);
      const KC = CONFIG.kick;
      const spd = KC.shootMin + (KC.shootMax - KC.shootMin) * power;
      const elev = KC.shootElevMin + (KC.shootElevMax - KC.shootElevMin) * power;
      const aim = aims[HUMAN.id] ?? aims[0]; const al = Math.hypot(aim.x, aim.z) || 1;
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
  // flight-path ink: the recorded kick path, drawn only while the ball is airborne
  updateFlightTrail();
  // ---- DOM menu: it owns the screen exactly while the match is in the menu
  // phase. The 3D pitch keeps rendering behind it, which is the whole point of
  // the reference layout, so the canvas menu plate is suppressed instead.
  const wantMenu = phase === 'menu';
  if(wantMenu !== menu.isOpen){ if(wantMenu) menu.open(menu.currentScreen ?? 'home'); else menu.close(); }
  // The reference's signature move: one big animated headline over the menu on
  // first arrival. Shown once per page load so it never becomes noise.
  if(wantMenu && !bannerShown){
    bannerShown = true;
    menu.banner('NEW: <em>KIT LOCKER</em>', 4200);
  }
  // The menu and the scorecard never share the screen: the card is the end of a
  // match, the menu is the start of one.
  if(wantMenu && scorecard.isOpen) scorecard.hide();
  if(wantMenu){
    const sig = menuSignature();
    if(sig !== lastMenuSig){ lastMenuSig = sig; menu.setModel(menuModel()); }
  }
  // HUD state
  goalFlash = Math.max(0, goalFlash - dt*0.28);
  const hs: HudState = {
    phase, time: match.time, countdownT: match.countdownT, score: match.score,
    scorerName: match.scorerName, lastEvent: match.lastEvent, paused: match.paused,
    alpha: phase==='menu'? 0.92: 1,
    // The scorecard is a full-screen result panel too: the canvas HUD would
    // otherwise draw its scoreboard and plates through it.
    menuOverlay: menu.isOpen || scorecard.isOpen, hints: hudHints,
    player: {
      stamina: p0.stamina, charge: p0.charge, charging: input.intent.kickHeld || forcedIntent?.kickHeld === true,
      speedKmh: p0.speed*3.6, hasBall: p0.hasBall, slideReady: p0.slideCooldown<=0,
      // ready = 0..1 for the HUD reload sweep; 1 means usable right now
      // SPRINT shows the stamina pool itself, so the chip drains as you run.
      sprintReady: clamp01(p0.stamina / 100),
      dodgeReady: p0.shieldT > 0 ? 1
        : p0.shieldCd > 0 ? clamp01(1 - p0.shieldCd / CONFIG.player.dribbleShieldCd)
        : clamp01(p0.stamina / CONFIG.player.staminaCost),
      dodgeActive: p0.shieldT>0 ? clamp01(p0.shieldT / CONFIG.player.dribbleShieldTime) : 0,
      tackleReady: clamp01(1 - p0.slideCooldown / CONFIG.player.slideCooldown),
      jumpReady: clamp01(1 - p0.jumpCd / (CONFIG.player.jumpAir + CONFIG.player.jumpCd)),
      // keeper chips: a punch shares kickCooldown but on its own 0.7 s beat, and
      // the throw only exists while the ball is actually in the keeper's hands
      punchReady: clamp01(1 - p0.kickCooldown / Math.max(0.05,
        HUMAN.role === 'keeper' ? CONFIG.player.gkPunchCd : CONFIG.player.kickCooldown)),
      throwReady: (ball.inHands && ball.ownerId === HUMAN.id)
        ? (p0.throwT >= 0 ? clamp01(1 - p0.throwT / Math.max(0.01, p0.throwDur)) : 1)
        : 0,
    },
    ball: { x: ball.pos.x, z: ball.pos.z, ownerTeam: ball.ownerId>=0? players[ball.ownerId].team : -1 },
    players: players.map((p,i)=>({ x:renderPosX[i], z:renderPosZ[i], team:p.team, isYou:i===HUMAN.id, hasBall:p.hasBall })),
    cameraMode: presetOverride ?? rig2.mode, touch: document.body.classList.contains('touch'),
    goalFlash: phase==='goal'? clamp01(match.goalT/CONFIG.match.goalPause+0.25) : goalFlash,
    meta: {
      seasonMatch: progress.seasonMatch,
      seasonLength: SEASON_LENGTH,
      wins: progress.wins,
      dailyReady: dailyAvailable(progress),
      kitName: blueKit.name,
    },
  };
  // Name-tag layout: YOU first, then de-overlap using each pill's real width
  // (the old fixed 58x26 box let long names pile on each other and hide the
  // goal). A tag pushed up into the scoreboard band is dropped instead.
  markers.sort((a, b) => (b.you ? 1 : 0) - (a.you ? 1 : 0));
  for(let mi=1; mi<markers.length; mi++){
    const a = markers[mi];
    const aw = Math.max(56, a.label.length * 9 + 30);
    for(let pass=0; pass<6; pass++){
      let moved = false;
      for(let mj=0; mj<mi; mj++){
        const b = markers[mj];
        const bw = Math.max(56, b.label.length * 9 + 30);
        if(Math.abs(a.x - b.x) < (aw + bw) / 2 + 8 && Math.abs(a.y - b.y) < 28){
          a.y = b.y - 30;
          moved = true;
        }
      }
      if(!moved) break;
    }
  }
  for(let mi=markers.length-1; mi>=0; mi--){
    if(markers[mi].y < 108 * hudS + 12) markers.splice(mi, 1);
  }
  hud.render(hs, match.stats, markers, dt, t);
  renderer.render(scene, camera);
}

// ---------- main loop (fixed 120Hz + interpolation, BMX pattern) ----------
let lastNow = performance.now(); let acc = 0; let elapsed = 0; let fpsEst = 60; let firstFrame = true;

// Portal bookkeeping: one gameplayStart/Stop per transition, and an ad only on a
// natural break (every third goal, or full time) so it never eats a live run.
let lastPhase: typeof match.phase = match.phase;
let goalsSinceAd = 0;
const isCrazyGamesDebug = (): boolean =>
  new URLSearchParams(location.search).get('environment') === 'local';
async function playAdBreak(): Promise<void> {
  const wasPaused = match.paused;
  match.paused = true;
  const wasMuted = audio.isMuted();
  await requestAd('midgame', {
    onStart: () => { audio.setMuted(true); },
    onEnd: () => { audio.setMuted(wasMuted); match.paused = wasPaused; },
  });
}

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

  // ---- portal signals: one call per transition, never per frame -------------
  if(match.phase !== lastPhase){
    const was = lastPhase; lastPhase = match.phase;
    if(match.phase === 'play') gameplayStart();
    else if(was === 'play') gameplayStop();
    if(match.phase === 'goal'){
      happytime();
      // An ad only ever sits on a natural break, and only every third goal so
      // it never interrupts the flow of a match.
      // An ad only ever sits on a natural break, only every third goal, and
      // never before the player has had a real stretch of gameplay (the portal
      // also throttles midgame ads to one per three minutes).
      goalsSinceAd++;
      const playedFor = CONFIG.match.duration - match.time;
      if(goalsSinceAd >= 3 && playedFor >= 90 && isPortal() && !isCrazyGamesDebug()){ goalsSinceAd = 0; void playAdBreak(); }
    }
    if(match.phase === 'finished'){
      // The card is painted first: it is the end-of-match screen. The ad break
      // only exists on the portal, where the ad owns the screen for a moment and
      // then hands back to the card underneath.
      resolveRunEnd();
      if(isPortal() && !isCrazyGamesDebug()) void playAdBreak();
    }
  }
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
    aim: { x:+(aims[HUMAN.id] ?? aims[0]).x.toFixed(3), z:+(aims[HUMAN.id] ?? aims[0]).z.toFixed(3) },   // camera forward: what RMB will target
    ball: { x:+ball.pos.x.toFixed(2), y:+ball.pos.y.toFixed(2), z:+ball.pos.z.toFixed(2), vx:+ball.vel.x.toFixed(2), vy:+ball.vel.y.toFixed(2), vz:+ball.vel.z.toFixed(2), owner: ball.ownerId, inHands: ball.inHands },
    players: players.map(p=>({ id:p.id, name:p.name, team:p.team, role:p.role, x:+p.pos.x.toFixed(2), z:+p.pos.z.toFixed(2), speed:+p.speed.toFixed(2), stamina:Math.round(p.stamina), blend:+p.sprintBlend.toFixed(2), lockout:p.sprintLockout, charge:+p.charge.toFixed(2), heading:+p.heading.toFixed(2), jumpT:+p.jumpT.toFixed(2), diveT:+p.diveT.toFixed(2), shieldT:+p.shieldT.toFixed(2), slideCd:+p.slideCooldown.toFixed(2), boostT:+p.boostT.toFixed(2), hasBall:p.hasBall, stun:+p.stunTimer.toFixed(2), slide:+p.slideTimer.toFixed(2) })),
    cameraMode: presetOverride ?? rig2.mode, clock: formatClock(match.time),
    // Kit state as it is actually applied to the blue outfield rigs, so a
    // harness can prove the locker reached the 3D scene.
    kit: {
      id: blueKit.id, jersey: blueKit.jersey, shorts: blueKit.shorts, socks: blueKit.socks,
      custom: progress.customKit,
    },
    camera: { x:+camera.position.x.toFixed(2), y:+camera.position.y.toFixed(2), z:+camera.position.z.toFixed(2), fov:+camera.fov.toFixed(1) },
    // flight-path ink (SPEC §2): readable from the harness so the rule is checkable
    trail: { points: trailN, air: trailAir, visible: trailMesh.visible, segs: trailMesh.count, hex: trailMat.color.getHexString(), fade: +trailFadeT.toFixed(2) },
  };
}
(window as any).__STRIKER__ = {
  ready: false,
  /** DOM menu (home / kit / stats / settings) — harness + QA hooks. */
  menu: {
    open(id?: string){ menu.open((id as any) ?? 'home'); },
    close(){ menu.close(); },
    isOpen(){ return menu.isOpen; },
    current(){ return menu.currentScreen; },
    model(){ return menuModel(); },
    toast(text: string){ menu.toast(text); },
  },
  /** Post-match scorecard hooks. `show` renders a canned card for QA only — it
   *  deliberately does NOT touch the saved run or the match history. */
  scorecard: {
    show(){
      scorecard.show({
        title: 'FULL TIME', blue: 3, red: 2, result: 'W', stats: match.stats,
        kpis: [
          { label: 'SHOTS', value: '11' }, { label: 'PASSES', value: '42' },
          { label: 'TACKLES', value: '7' }, { label: 'SAVES', value: '3' },
        ],
        ribbon: 'KIT UNLOCKED: FROST',
        actions: [
          { label: 'PLAY AGAIN', primary: true, onClick: () => scorecard.hide() },
          { label: 'MENU', onClick: () => scorecard.hide() },
        ],
      });
    },
    hide(){ scorecard.hide(); },
    isOpen(){ return scorecard.isOpen; },
  },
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
    /** Read-only view of what the human is currently driving (harness/debug). */
    humanIntentState(){ return { ...humanIntent, strafe: humanIntent.strafe ?? 0 }; },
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
  /** Freeze the sim so a screenshot lands on an exact pose (harness use). */
  setPaused(v:boolean){ match.paused = v; },
  stats, probe: stats,
  ballState(){ return stats().ball; },
  teleportBall(x:number,y:number,z:number,vx:number,vy:number,vz:number){ ball.pos.set(x,y,z); ball.prevPos.copy(ball.pos); ball.vel.set(vx,vy,vz); ball.ownerId=-1; },
  stunPlayer(id:number){ players[id].stunTimer = 2; },
    /** Test hook: give a player the dodge shield for sec seconds. */
    shieldPlayer(id:number, sec=1.2){ players[id].shieldT = sec; },
    abilityRects: ()=> hud.debugAbilityRects(),
    audioState: ()=> audio.debugState(),
    /** Test hook: pelvis height of every rig (standing ~0.95 m, on the floor < 0.45). */
    pelvisY: ()=> rigs.map(r=>{ const b = r.debugBoneWorld?.('pelvis'); return b ? +b.p[1].toFixed(3) : null; }),
    /** Test hook: rig transform, to tell a collapsed pose from a scaled/sunk rig. */
    rigXform: ()=> rigs.map(r=>({ gy:+r.group.position.y.toFixed(3), s:+r.group.scale.y.toFixed(3) })),
    /** Test hook: clip weights of one rig. */
    rigWeights: (id=0)=> rigs[id]?.debugWeights?.() ?? null,
    rigPose: (id=0)=> rigs[id]?.debugPose?.() ?? null,
    /** Test hook: force a match score (season/daily flow tests). */
    setScore: (home:number, away:number)=>{ match.score = [home, away]; },
  teleportPlayer(id:number,x:number,z:number,heading:number){ const p=players[id]; p.pos.set(x,0,z); p.prevPos.copy(p.pos); p.vel.set(0,0,0); p.speed=0; p.heading=heading; },
  giveBall(id:number){ ball.ownerId=id; ball.lastTouchId=id; const p=players[id]; ball.pos.set(p.pos.x + Math.sin(p.heading)*0.9, CONFIG.ball.radius, p.pos.z + Math.cos(p.heading)*0.9); },
};

applySize();
const presetParam = urlParams.get('preset'); if(presetParam) (window as any).__STRIKER__.setCameraPreset(presetParam);
const phaseParam = urlParams.get('phase');
// ?role=keeper drops you straight into the gloves (menu picker does the same)
if(urlParams.get('role')==='keeper'){ chooseRole('keeper'); }
else if(urlParams.get('role')==='striker'){ chooseRole('striker'); }
if(phaseParam==='play'){ startMatch(); match.phase='play'; match.countdownT=0; }
else if(phaseParam==='countdown'){ startMatch(); }
else if(presetParam){ startMatch(); match.phase='play'; }
requestAnimationFrame(frame);

// Kick-off kit from the save file (unlocks are earned in the season).
applyEquippedKit(blueKit);

// ---- platform boot (CrazyGames SDK when present, no-op everywhere else) ----
loadingStart();
const initialMuted = loadValue('ink.muted', '0') === '1';
audio.setMuted(initialMuted);
setPlatformMuted(initialMuted);
// The portal's mute switch wins over ours whenever it changes.
void initPlatform(initialMuted, (portalMute)=>{ audio.setMuted(portalMute); })
  .then(()=>{ applyTouchClass(); });   // portal device class wins once init lands

setTimeout(()=>{ (window as any).__STRIKER__.ready = true; }, 600);

// Loading ends when the first frame has actually been presented, not on a timer:
// the portal shows its own loading cover until loadingFinish().
requestAnimationFrame(()=>requestAnimationFrame(()=>{
  const boot = document.getElementById('boot');
  if(boot) boot.classList.add('gone');
  loadingFinish();
}));

// PAL unused guard (palette consumers in world/players use it; keep import meaningful)
void PAL;
