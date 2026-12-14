/* Classic script (works from file:// too). Expects global THREE from the CDN UMD build. */
const INK = 0x241a2e, GOLD = 0xf2c14e;
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// (no outputEncoding: with the r149 UMD build, encoding the output washes the authored colours out)

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x79c4f2);
scene.fog = new THREE.Fog(0x79c4f2, 55, 130);
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(0, 8, 14);

scene.add(new THREE.HemisphereLight(0xbfe3ff, 0x3f7a49, 0.45));
const sun = new THREE.DirectionalLight(0xfff3cf, 0.85);
sun.position.set(18, 30, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -45; sun.shadow.camera.right = 45;
sun.shadow.camera.top = 45; sun.shadow.camera.bottom = -45;
sun.shadow.camera.far = 90;
scene.add(sun);

const gradientMap = new THREE.DataTexture(new Uint8Array([120, 165, 210, 255]), 4, 1, THREE.RedFormat);
gradientMap.minFilter = THREE.NearestFilter;
gradientMap.magFilter = THREE.NearestFilter;
gradientMap.needsUpdate = true;
const MATCACHE = new Map();
function mat(color) {
  if (!MATCACHE.has(color)) MATCACHE.set(color, new THREE.MeshToonMaterial({ color, gradientMap }));
  return MATCACHE.get(color);
}
function inkify(mesh, s) {
  const hull = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide }));
  hull.scale.setScalar(s || 1.09);
  mesh.add(hull);
  return mesh;
}

let AC = null;
function beep(f0, f1, dur, type, vol) {
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const t = AC.currentTime;
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(AC.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { /* silent when audio is blocked */ }
}
const sfx = {
  shoot() { beep(700, 180, 0.09, 'square', 0.045); },
  pop() { beep(420, 90, 0.12, 'sine', 0.09); sfx._n = (sfx._n || 0) + 1; },
  hurt() { beep(160, 60, 0.22, 'sawtooth', 0.09); },
  wave() { beep(520, 520, 0.12, 'square', 0.06); setTimeout(() => beep(780, 780, 0.16, 'square', 0.06), 130); },
};

function groundTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#5da85c'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8; i += 2) { g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(i * 32, 0, 32, 256); }
  for (let i = 0; i < 500; i++) {
    g.fillStyle = 'rgba(20,60,25,' + (Math.random() * 0.12).toFixed(3) + ')';
    g.fillRect(Math.random() * 256, Math.random() * 256, 2, 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  return t;
}
{
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(220, 220),
    new THREE.MeshToonMaterial({ map: groundTexture(), gradientMap }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
}
function box(w, h, d, color, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  inkify(m, 1.03);
  scene.add(m);
  return m;
}
function ball(r, color, x, y, z, sy) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 16), mat(color));
  m.position.set(x, y, z);
  if (sy) m.scale.y = sy;
  m.castShadow = true;
  inkify(m, 1.05);
  scene.add(m);
  return m;
}
function coneP(r, h, color, x, y, z, seg) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg || 12), mat(color));
  m.position.set(x, y, z);
  m.castShadow = true;
  inkify(m, 1.05);
  scene.add(m);
  return m;
}
for (let fx = -33; fx <= 33; fx += 2.4) {
  box(0.55, 2.4, 0.18, 0xf2f2f5, fx, 1.2, -30);
  const tip = coneP(0.42, 0.5, 0xf2f2f5, fx, 2.65, -30, 4);
  tip.rotation.y = Math.PI / 4;
}
box(70, 0.35, 0.3, 0xe4e4ea, 0, 1.7, -30);
box(70, 0.35, 0.3, 0xe4e4ea, 0, 0.7, -30);
box(13, 7, 8, 0x6f8fe8, -17, 3.5, -37);
box(3.4, 5, 0.4, 0x8a5a2e, -17, 2.5, -32.9);
box(2.6, 2.6, 0.3, 0xdff2ff, -21, 4.4, -32.9);
box(2.6, 2.6, 0.3, 0xdff2ff, -13, 4.4, -32.9);
{
  const roof = coneP(10.5, 4.5, 0x3d4b8c, -17, 9.2, -37, 4);
  roof.rotation.y = Math.PI / 4;
}
box(1.2, 3, 1.2, 0x8a5a2e, -12.5, 10, -38);
function tree(x, z, s) {
  const t = new THREE.Mesh(new THREE.CylinderGeometry(0.5 * s, 0.7 * s, 3 * s, 8), mat(0x7a5a38));
  t.position.set(x, 1.5 * s, z); t.castShadow = true; scene.add(t);
  ball(2.2 * s, 0x3f8f4f, x, 4.4 * s, z);
  ball(1.5 * s, 0x57a85e, x + 1.2 * s, 3.4 * s, z + 0.6 * s);
}
tree(-28, -22, 1.3); tree(26, -24, 1.6); tree(31, -8, 1.0); tree(-32, -4, 0.9);
ball(2.4, 0x3f8f4f, 20, 1.1, -26, 0.7); ball(1.8, 0x57a85e, 24, 0.8, -25, 0.7);
ball(2.0, 0x3f8f4f, -25, 0.9, -26, 0.7);
{
  const pond = new THREE.Mesh(new THREE.CircleGeometry(4.5, 28), mat(0x4db8e8));
  pond.rotation.x = -Math.PI / 2; pond.position.set(14, 0.03, -20); pond.receiveShadow = true; scene.add(pond);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(4.5, 0.35, 10, 32), mat(0xe8dcc0));
  rim.rotation.x = Math.PI / 2; rim.position.set(14, 0.15, -20); rim.castShadow = true; scene.add(rim);
  ball(0.8, 0xffd23c, 14, 0.8, -20);
}
function mushroom(x, z, s) {
  const st = new THREE.Mesh(new THREE.CylinderGeometry(0.35 * s, 0.5 * s, 1.1 * s, 10), mat(0xf6ead2));
  st.position.set(x, 0.55 * s, z); st.castShadow = true; scene.add(st);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1.1 * s, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xd94f3d));
  cap.position.set(x, 1.05 * s, z); cap.castShadow = true; inkify(cap, 1.05); scene.add(cap);
  ball(0.16 * s, 0xfff4d6, x - 0.4 * s, 1.5 * s, z + 0.3 * s);
  ball(0.12 * s, 0xfff4d6, x + 0.35 * s, 1.65 * s, z - 0.2 * s);
}
mushroom(-8, -14, 1); mushroom(8, -8, 0.7); mushroom(24, 2, 1.2); mushroom(-22, 8, 0.8);
{
  coneP(0.9, 1.8, 0x3d4b8c, -24, 0.9, -18, 12);
  ball(0.45, 0xf5c39c, -24, 1.75, -17.6);
  coneP(0.55, 1.1, 0xd94f3d, -24, 2.5, -17.8, 10);
}
// small stepping stones, kept flat and far enough forward not to fill the lens
for (let i = 0; i < 7; i++) {
  const s = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.12, 9), mat(0xcfc3ae));
  s.position.set(-7 + i * 2.1 + (i % 2 ? 0.6 : -0.6), 0.06, -2 - i * 2.4);
  s.receiveShadow = true; scene.add(s);
}
function eyes(parent, x, y, z, r) {
  const w = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), mat(0xffffff));
  w.position.set(x, y, z); parent.add(w);
  const p = new THREE.Mesh(new THREE.SphereGeometry(r * 0.45, 8, 8), mat(INK));
  p.position.set(x, y, z + r * 0.75); parent.add(p);
}
function makeRat() {
  const g = new THREE.Group();
  const fur = mat(0x8a6f5c), pink = mat(0xe89aa0);
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.85, 20, 16), fur);
  body.scale.set(0.85, 1.05, 0.8); body.position.y = 1.0; body.castShadow = true; inkify(body); g.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 12), mat(0xc9a582));
  belly.scale.set(0.8, 1.1, 0.5); belly.position.set(0, 0.95, 0.55); g.add(belly);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 14), fur);
  head.position.set(0, 1.95, 0.25); head.castShadow = true; inkify(head); g.add(head);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.26, 12, 10), fur);
    ear.position.set(0.32 * s, 2.42, 0.05); inkify(ear); g.add(ear);
    const inn = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), pink);
    inn.position.set(0.32 * s, 2.42, 0.2); g.add(inn);
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), pink);
    foot.scale.set(1, 0.5, 1.4); foot.position.set(0.35 * s, 0.12, 0.25); g.add(foot);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), pink);
  nose.position.set(0, 1.9, 0.78); g.add(nose);
  eyes(g, -0.2, 2.02, 0.62, 0.13); eyes(g, 0.2, 2.02, 0.62, 0.13);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.7, -0.7), new THREE.Vector3(-0.5, 0.4, -1.4),
    new THREE.Vector3(-1.1, 0.5, -1.1), new THREE.Vector3(-1.3, 0.9, -0.5),
  ]);
  const tail = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.09, 6), pink);
  tail.castShadow = true; g.add(tail);
  const gun = new THREE.Group();
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.7), mat(0x7a5a38));
  stock.castShadow = true; inkify(stock, 1.04); gun.add(stock);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.3, 10), mat(0x3d4b63));
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.08, 0.85); barrel.castShadow = true; inkify(barrel, 1.04); gun.add(barrel);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.4, 10), mat(0x4db8e8));
  tank.position.set(0, 0.28, 0.2); inkify(tank, 1.04); gun.add(tank);
  const flash = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.42, 7), new THREE.MeshBasicMaterial({ color: 0xffe27a }));
  flash.rotation.x = Math.PI / 2; flash.position.set(0, 0.08, 1.62); flash.visible = false; gun.add(flash);
  gun.position.set(0.45, 1.25, 0.55);
  g.add(gun);
  scene.add(g);
  return { group: g, gun, flash };
}
function makeBird(type) {
  const conf = {
    pink:   { hp: 1, r: 0.85, speed: 3.4, body: 0xff8fa0, belly: 0xffd4d8, beak: 0xff9f2e },
    purple: { hp: 2, r: 1.0,  speed: 2.8, body: 0x8f7bff, belly: 0xd6ccff, beak: 0xffb02e },
    teal:   { hp: 1, r: 0.8,  speed: 4.6, body: 0x39c6c0, belly: 0xd2fff6, beak: 0xff7a2e },
    brute:  { hp: 4, r: 1.3,  speed: 2.2, body: 0x5b4bc4, belly: 0xcfc3ff, beak: 0xffcf3c },
  }[type];
  const g = new THREE.Group();
  const r = conf.r;
  const body = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 16), mat(conf.body));
  body.scale.y = 0.92; body.castShadow = true; inkify(body); g.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 14, 12), mat(conf.belly));
  belly.position.set(0, -r * 0.25, r * 0.55); belly.scale.z = 0.6; g.add(belly);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(r * 0.28, r * 0.55, 10), mat(conf.beak));
  beak.rotation.x = Math.PI / 2; beak.position.set(0, 0, r * 1.0); inkify(beak, 1.04); g.add(beak);
  eyes(g, -r * 0.32, r * 0.32, r * 0.72, r * 0.24);
  eyes(g, r * 0.32, r * 0.32, r * 0.72, r * 0.24);
  const wingGeo = new THREE.SphereGeometry(r * 0.45, 12, 10);
  const wingL = new THREE.Mesh(wingGeo, mat(conf.body));
  wingL.scale.set(0.45, 0.3, 0.8); wingL.position.set(-r * 0.95, 0, 0); wingL.castShadow = true; g.add(wingL);
  const wingR = wingL.clone(); wingR.position.x = r * 0.95; g.add(wingR);
  if (type === 'brute') {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.6, 6), mat(GOLD));
    spike.position.set(0, r + 0.25, 0); inkify(spike, 1.04); g.add(spike);
  }
  scene.add(g);
  return { group: g, wingL, wingR, r, hp: conf.hp, maxHp: conf.hp, speed: conf.speed,
    type, body: conf.body, hop: Math.random() * 6.28, hit: 0, vx: 0, vz: 0 };
}
function makeBoss() {
  const g = new THREE.Group();
  const R = 3.4;
  const body = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 20), mat(0xff9f2e));
  body.position.y = R; body.castShadow = true; inkify(body); g.add(body);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.9, 1.8, 4), mat(0xff9f2e));
    ear.position.set(1.8 * s, R * 2 - 0.4, 0); ear.rotation.y = Math.PI / 4; inkify(ear, 1.04); g.add(ear);
  }
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(new THREE.SphereGeometry(0.85, 16, 12), mat(0xffffff));
    w.position.set(1.35 * s, R + 0.7, R * 0.78); w.scale.z = 0.6; g.add(w);
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.2), mat(INK));
    p.position.set(1.35 * s, R + 0.6, R * 0.78 + 0.45); g.add(p);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.8, 8), mat(0xc65b2e));
  nose.rotation.x = Math.PI / 2; nose.position.set(0, R - 0.2, R * 0.95); g.add(nose);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.2, 0.7, 8), mat(GOLD));
  crown.position.set(0, R * 2 + 0.35, 0); inkify(crown, 1.04); g.add(crown);
  scene.add(g);
  return { group: g, r: R, hp: 40, maxHp: 40, speed: 1.6, type: 'boss', hop: 0, hit: 0, vx: 0, vz: 0, wingL: null, wingR: null };
}
const AREAS = [
  { title: 'ONE BIG GUN', sub: 'THE GARDEN' },
  { title: 'SURVIVE THE SWARM', sub: 'THE SEWERS' },
  { title: 'HEAT ROUND', sub: 'THE KITCHEN' },
  { title: 'SCRAP CANNON', sub: 'THE SCRAPYARD' },
  { title: 'GIANT BOSS', sub: 'MR. WHISKERS' },
];
const FINAL_WAVE = 5;
const rat = makeRat();
const player = { x: 0, z: 6, vx: 0, vz: 0, hp: 5, max: 5, face: Math.PI, fireCd: 0, flashT: 0, iframe: 0, step: 0 };
let enemies = [], bullets = [], parts = [], pickups = [];
let wave = 0, queue = 0, spawnT = 0, betweenT = 1.4, kills = 0;
let shake = 0, time = 0, over = false, won = false, paused = false, bannerT = 0, boss = null;
const keys = {};
const YELLOW = { BIG: 1, GUN: 1, FINAL: 1, BOSS: 1, BOSSES: 1, SWARM: 1, HEAT: 1, CANNON: 1, GARDEN: 1 };
function styledTitle(text) {
  return text.split(' ').map((tok) => {
    const yellow = (/^\d+$/.test(tok)) || YELLOW[tok];
    return '<span class="' + (yellow ? 'by' : 'bw') + '">' + tok + '</span>';
  }).join(' ');
}
function showBanner(text, sub) {
  const b = document.getElementById('banner');
  b.innerHTML = styledTitle(text) + (sub ? '<small>' + sub + '</small>' : '');
  b.classList.add('show');
  bannerT = 2.0;
}
function heartsText(hp, max) {
  let s = '';
  for (let k = 0; k < max; k++) s += k < hp ? '♥' : '♡';
  return s;
}
function showOver(title, text) {
  document.getElementById('overTitle').textContent = title;
  document.getElementById('overText').innerHTML = text;
  document.getElementById('over').classList.add('show');
}
function newWave() {
  wave += 1;
  const area = AREAS[wave - 1];
  if (wave === FINAL_WAVE) { boss = makeBoss(); boss.group.position.set(0, 0, -14); enemies.push(boss); queue = 8; }
  else queue = 5 + wave * 4;
  spawnT = 0.2;
  showBanner(area.title, area.sub);
  sfx.wave();
  document.getElementById('wave').textContent = 'AREA ' + wave + '/' + FINAL_WAVE;
  document.getElementById('bossbar').classList.toggle('show', wave === FINAL_WAVE);
}
function pickType(w) {
  const r = Math.random();
  if (w >= 4 && r < 0.22) return 'brute';
  if (w >= 3 && r < 0.48) return 'teal';
  if (w >= 2 && r < 0.74) return 'purple';
  return 'pink';
}
function spawnOne(w) {
  // Spawn in the forward arc the chase camera actually looks at, so the swarm
  // is visible as it walks in instead of being killed off-screen.
  const lane = Math.floor(Math.random() * 3);
  let x = 0, z = -24;
  if (lane === 0) { x = -17 + Math.random() * 34; z = -25 - Math.random() * 4; }
  else if (lane === 1) { x = (Math.random() < 0.5 ? -1 : 1) * (15 + Math.random() * 3); z = -16 - Math.random() * 9; }
  else { x = -14 + Math.random() * 28; z = 24; }
  const b = makeBird(pickType(w));
  b.group.position.set(x, 0, z);
  enemies.push(b);
}
function burst(x, y, z, colors, count, power) {
  for (let k = 0; k < count; k++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), mat(colors[k % colors.length]));
    m.position.set(x, y, z);
    parts.push({ m, vx: (Math.random() - 0.5) * 10 * power, vy: Math.random() * 7 * power,
      vz: (Math.random() - 0.5) * 10 * power, age: 0, life: 0.5 + Math.random() * 0.3 });
    scene.add(m);
  }
}
function damageEnemy(e, dmg, ang) {
  e.hp -= dmg; e.hit = 0.2;
  const push = e.type === 'boss' ? 1.5 : 5;
  e.vx += Math.cos(ang) * push; e.vz += Math.sin(ang) * push;
  if (e.hp <= 0) {
    kills += 1;
    burst(e.group.position.x, 1, e.group.position.z, [0xffffff, 0xfff4d6, GOLD], e.type === 'boss' ? 22 : 14, 1.4);
    sfx.pop();
    scene.remove(e.group);
    enemies.splice(enemies.indexOf(e), 1);
    if (e.type === 'boss') {
      pickups.push({ k: 'heart', x: e.group.position.x - 2, z: e.group.position.z });
      pickups.push({ k: 'heart', x: e.group.position.x + 2, z: e.group.position.z });
      boss = null;
      document.getElementById('bossbar').classList.remove('show');
    } else if (Math.random() < 0.15) {
      pickups.push({ k: 'heart', x: e.group.position.x, z: e.group.position.z });
    }
  }
  if (e.type === 'boss') document.getElementById('bossfill').style.width = Math.max(0, e.hp / e.maxHp * 100) + '%';
}
function fireGun() {
  let best = null, bd = 1e9;
  for (const e of enemies) {
    const d = Math.hypot(e.group.position.x - player.x, e.group.position.z - player.z);
    if (d < bd) { bd = d; best = e; }
  }
  if (!best || bd > 42) return;
  player.face = Math.atan2(best.group.position.x - player.x, best.group.position.z - player.z);
  player.fireCd = 0.34;
  player.flashT = 0.07;
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe27a }));
  const dx = Math.sin(player.face), dz = Math.cos(player.face);
  m.position.set(player.x + dx * 1.6, 1.5, player.z + dz * 1.6);
  scene.add(m);
  bullets.push({ m, vx: dx * 34, vz: dz * 34, life: 1.4 });
  sfx.shoot();
}
function hurtPlayer(fx, fz) {
  if (player.iframe > 0 || over) return;
  player.hp -= 1; player.iframe = 1.0; shake = 0.5;
  const a = Math.atan2(player.x - fx, player.z - fz);
  player.vx += Math.sin(a) * 9; player.vz += Math.cos(a) * 9;
  sfx.hurt();
  if (player.hp <= 0) {
    over = true; won = false;
    showOver('OVERRUN', 'The swarm took the garden on <b>AREA ' + wave + '</b> with <b>' + kills + ' KO</b>.');
  }
}
function reset() {
  for (const e of enemies) scene.remove(e.group);
  for (const b of bullets) scene.remove(b.m);
  for (const p of parts) scene.remove(p.m);
  for (const u of pickups) if (u.m) scene.remove(u.m);
  enemies = []; bullets = []; parts = []; pickups = [];
  wave = 0; queue = 0; spawnT = 0; betweenT = 1.4; kills = 0;
  shake = 0; over = false; won = false; paused = false; boss = null;
  Object.assign(player, { x: 0, z: 6, vx: 0, vz: 0, hp: 5, fireCd: 0, flashT: 0, iframe: 0 });
  document.getElementById('over').classList.remove('show');
  document.getElementById('bossbar').classList.remove('show');
  document.getElementById('wave').textContent = 'AREA 1/' + FINAL_WAVE;
  showBanner('INK GARDEN', 'RAT SWARM SURVIVAL');
}
const heartGeoA = new THREE.SphereGeometry(0.32, 12, 10);
const heartGeoB = new THREE.ConeGeometry(0.45, 0.7, 4);
function drawPickups() {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const u = pickups[i];
    if (!u.m) {
      const g = new THREE.Group();
      const a = new THREE.Mesh(heartGeoA, mat(0xff5a6e)); a.position.x = -0.2; inkify(a, 1.05); g.add(a);
      const b2 = new THREE.Mesh(heartGeoA, mat(0xff5a6e)); b2.position.x = 0.2; inkify(b2, 1.05); g.add(b2);
      const c = new THREE.Mesh(heartGeoB, mat(0xff5a6e));
      c.rotation.x = Math.PI; c.rotation.y = Math.PI / 4; c.position.y = -0.35; inkify(c, 1.05); g.add(c);
      g.position.set(u.x, 1, u.z);
      scene.add(g);
      u.m = g;
    }
    u.m.position.y = 1 + Math.sin(time * 4 + i) * 0.15;
    u.m.rotation.y = time * 2;
    const d = Math.hypot(player.x - u.x, player.z - u.z);
    if (d < 1.4) {
      if (player.hp < player.max) player.hp += 1; else kills += 1;
      scene.remove(u.m);
      pickups.splice(i, 1);
    }
  }
}
window.addEventListener('keydown', (ev) => {
  const k = ev.key.toLowerCase();
  keys[k] = true;
  if (k === ' ') ev.preventDefault();
  if (k === 'p' && !over) paused = !paused;
  if (k === 'r') reset();
});
window.addEventListener('keyup', (ev) => { keys[ev.key.toLowerCase()] = false; });
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
const clock = new THREE.Clock();
function update(dt) {
  time += dt;
  if (bannerT > 0) {
    bannerT -= dt;
    if (bannerT <= 0) document.getElementById('banner').classList.remove('show');
  }
  if (paused || over) return;
  const sp = 10;
  let mx = (keys.d || keys.arrowright ? 1 : 0) - (keys.a || keys.arrowleft ? 1 : 0);
  let mz = (keys.s || keys.arrowdown ? 1 : 0) - (keys.w || keys.arrowup ? 1 : 0);
  if (mx !== 0 && mz !== 0) { mx *= 0.7071; mz *= 0.7071; }
  player.vx += (mx * sp - player.vx) * Math.min(1, dt * 8);
  player.vz += (mz * sp - player.vz) * Math.min(1, dt * 8);
  player.x = Math.min(28, Math.max(-28, player.x + player.vx * dt));
  player.z = Math.min(24, Math.max(-24, player.z + player.vz * dt));
  if (mx !== 0 || mz !== 0) player.step += dt;
  player.fireCd = Math.max(0, player.fireCd - dt);
  player.flashT = Math.max(0, player.flashT - dt);
  player.iframe = Math.max(0, player.iframe - dt);
  if (player.fireCd <= 0) fireGun();
  if (betweenT > 0) {
    betweenT -= dt;
    if (betweenT <= 0 && wave < FINAL_WAVE) newWave();
  } else if (queue > 0) {
    spawnT -= dt;
    if (spawnT <= 0 && enemies.length < 24) { spawnOne(wave); queue -= 1; spawnT = Math.max(0.25, 0.8 - wave * 0.09); }
  } else if (enemies.length === 0 && !over) {
    if (wave >= FINAL_WAVE) {
      over = true; won = true;
      showOver('GARDEN HELD', 'All <b>' + FINAL_WAVE + ' areas</b> cleared with <b>' + kills + ' KO</b>.');
    } else betweenT = 2.2;
  }
  if (boss && queue <= 0 && enemies.length < 8 && Math.random() < dt * 0.5) {
    spawnOne(wave); spawnOne(wave);
  }
  for (const e of enemies) {
    e.hop += dt * (4 + e.speed * 0.5);
    e.hit = Math.max(0, e.hit - dt);
    const gp = e.group.position;
    const dx = player.x - gp.x, dz = player.z - gp.z;
    const d = Math.max(0.5, Math.hypot(dx, dz));
    const want = e.speed * (e.type === 'boss' ? 0.9 : 1);
    e.vx += ((dx / d) * want - e.vx) * Math.min(1, dt * 2.5);
    e.vz += ((dz / d) * want - e.vz) * Math.min(1, dt * 2.5);
    gp.x += e.vx * dt; gp.z += e.vz * dt;
    gp.y = Math.abs(Math.sin(e.hop)) * (e.type === 'boss' ? 0.4 : 0.7);
    e.group.rotation.y = Math.atan2(dx, dz);
    const sq = 1 + 0.1 * Math.sin(e.hop * 2);
    e.group.scale.set(1, sq, 1);
    if (e.wingL) {
      const f = Math.sin(e.hop * 2) * 0.7;
      e.wingL.rotation.z = 0.4 + f; e.wingR.rotation.z = -0.4 - f;
    }
    if (d < e.r * 0.75 + 0.9) hurtPlayer(gp.x, gp.z);
  }
  for (let i = 0; i < enemies.length; i++) {
    for (let j = i + 1; j < enemies.length; j++) {
      const a = enemies[i].group.position, b = enemies[j].group.position;
      const ox = a.x - b.x, oz = a.z - b.z, od = Math.hypot(ox, oz);
      const min = 1.4;
      if (od > 0.01 && od < min) {
        const push = (min - od) * 0.5;
        a.x += ox / od * push; a.z += oz / od * push;
        b.x -= ox / od * push; b.z -= oz / od * push;
      }
    }
  }
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.m.position.x += b.vx * dt; b.m.position.z += b.vz * dt;
    b.life -= dt;
    let dead = b.life <= 0;
    if (!dead) {
      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j];
        const gp = e.group.position;
        if (Math.hypot(gp.x - b.m.position.x, gp.z - b.m.position.z) < e.r + 0.5) {
          damageEnemy(e, 1, Math.atan2(b.vx, b.vz));
          burst(b.m.position.x, 1.2, b.m.position.z, [GOLD, 0xfff4d6], 4, 0.6);
          dead = true;
          break;
        }
      }
    }
    if (dead) { scene.remove(b.m); bullets.splice(i, 1); }
  }
  for (let i = parts.length - 1; i >= 0; i--) {
    const q = parts[i];
    q.age += dt;
    if (q.age >= q.life) { scene.remove(q.m); parts.splice(i, 1); continue; }
    q.vy -= 18 * dt;
    q.m.position.x += q.vx * dt; q.m.position.y += q.vy * dt; q.m.position.z += q.vz * dt;
    if (q.m.position.y < 0.1) q.m.position.y = 0.1;
    const s = 1 - q.age / q.life;
    q.m.scale.setScalar(Math.max(0.05, s));
  }
  drawPickups();
  if (shake > 0) shake = Math.max(0, shake - dt * 2.2);
  document.getElementById('hearts').textContent = heartsText(player.hp, player.max);
  document.getElementById('kills').textContent = kills + ' KO';
}
function render() {
  const bob = Math.sin(player.step * 14) * 0.06;
  rat.group.position.set(player.x, bob, player.z);
  rat.group.rotation.y = player.face;
  rat.flash.visible = player.flashT > 0;
  if (rat.flash.visible) rat.flash.scale.setScalar(1 + Math.random() * 0.6);
  const tx = player.x, tz = player.z + 10.5;
  camera.position.x += (tx - camera.position.x) * 0.08;
  camera.position.y += ((7.6 + shake * 2) - camera.position.y) * 0.08;
  camera.position.z += (tz - camera.position.z) * 0.08;
  if (shake > 0) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake * 0.5;
  }
  camera.lookAt(player.x, 1.4, player.z - 5);
  renderer.render(scene, camera);
}
reset();
showBanner('INK GARDEN', 'RAT SWARM SURVIVAL');
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, clock.getDelta());
  update(dt);
  render();
}
loop();
