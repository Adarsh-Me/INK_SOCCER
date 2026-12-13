// tiny addendum: is the ?role=keeper pivot really the goalkeeper (players[1])?
// Tolerates HMR reloads from other agents editing main.ts.
import { chromium } from 'playwright';

const url = 'http://127.0.0.1:5173/?role=keeper&phase=play&seed=1234';
const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader'] });

async function hook(p) {
  await p.evaluate(async () => {
    if (window.__RIG__ && window.__CTX__) return;
    const urls = performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/src/camera/cameraRig.ts'));
    const mod = await import(urls.length ? urls[urls.length - 1] : '/src/camera/cameraRig.ts');
    const P = mod.CameraRig.prototype;
    if (P.__camzoomHooked) return;
    const orig = P.update;
    P.update = function (dt, ctx) { window.__RIG__ = this; window.__CTX__ = { playerPos: ctx.playerPos.clone() }; return orig.call(this, dt, ctx); };
    P.__camzoomHooked = true;
  });
  await p.waitForFunction(() => !!window.__RIG__ && !!window.__CTX__, null, { timeout: 15000 });
}
const waitSettle = p => p.waitForFunction(() => window.__RIG__ && Math.abs(window.__RIG__.dist - window.__RIG__.distTarget) < 1e-4, null, { timeout: 45000 });

let result = null, lastErr = null;
for (let attempt = 1; attempt <= 3 && !result; attempt++) {
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  try {
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.waitForFunction(() => window.__STRIKER__ && window.__STRIKER__.ready, null, { timeout: 30000 });
    await hook(p);
    await p.evaluate(() => window.__STRIKER__.setPaused(true));
    await p.waitForTimeout(300);
    const rolePivot = await p.evaluate(() => {
      const s = window.__STRIKER__.stats(), piv = window.__CTX__.playerPos;
      const hits = s.players.filter(pl => Math.abs(pl.x - piv.x) < 0.02 && Math.abs(pl.z - piv.z) < 0.02).map(pl => pl.id + ':' + pl.role);
      return { pivot: [+piv.x.toFixed(3), +piv.y.toFixed(3), +piv.z.toFixed(3)], pivotIsPlayers: hits,
               gks: s.players.filter(pl => pl.role === 'gk').map(pl => pl.id), cameraMode: s.cameraMode };
    });
    await p.evaluate(() => { window.__RIG__.setKeeperMode(true); window.__RIG__.setZoom(1); });
    await waitSettle(p);
    const keeperLive = await p.evaluate(() => {
      const rig = window.__RIG__, cam = rig.camera, pl = window.__CTX__.playerPos;
      return { keeper: rig.getKeeperMode(), base: rig.baseDist, zoom: rig.zoomFactor, dist: rig.dist,
        camToPlayer: +Math.hypot(cam.position.x - pl.x, cam.position.y - pl.y, cam.position.z - pl.z).toFixed(4),
        cam: cam.position.toArray().map(v => +v.toFixed(3)), player: pl.toArray().map(v => +v.toFixed(3)) };
    });
    await p.evaluate(() => window.__RIG__.setKeeperMode(false));
    await waitSettle(p);
    const back = await p.evaluate(() => ({ keeper: window.__RIG__.getKeeperMode(), base: window.__RIG__.baseDist,
      zoom: window.__RIG__.zoomFactor, dist: window.__RIG__.dist, distTarget: window.__RIG__.distTarget }));
    result = { attempt, rolePivot, keeperLive, backToStriker: back };
  } catch (e) {
    lastErr = String(e).slice(0, 300);
    console.log('attempt', attempt, 'failed:', lastErr);
  } finally { await p.close().catch(() => {}); }
}
console.log(result ? JSON.stringify(result, null, 2) : 'ALL ATTEMPTS FAILED: ' + lastErr);
await b.close();
