// Perf-optimizer scene audit: pauses inside __STRIKER__.stats() via CDP and
// evaluates module-scope renderer/scene/camera/rigs from the call frame.
// Reports unique materials, mesh/detail visibility counts and renderer memory.
// Usage: node harness/_perf-audit.mjs --tag=after
import { chromium } from 'playwright';
import fs from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = /^--([^=]+)=(.*)$/.exec(a);
  return m ? [m[1], m[2]] : [a.replace(/^--/, ''), '1'];
}));
const tag = args.tag ?? 'run';
const base = args.url ?? 'http://127.0.0.1:5173';

const browser = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
await page.goto(base + '/?seed=2247', { waitUntil: 'networkidle', timeout: 90000 });
await page.waitForFunction(() => window.__STRIKER__?.ready, null, { timeout: 90000, polling: 100 });
await page.waitForTimeout(500);

await page.evaluate(() => {
  const S = window.__STRIKER__;
  S.menu.close();
  S.setPhase('play');
  S.simulate(6);
});

const cdp = await page.context().newCDPSession(page);
await cdp.send('Debugger.enable');
const fn = await cdp.send('Runtime.evaluate', { expression: 'window.__STRIKER__.stats' });
await cdp.send('Debugger.setBreakpointOnFunctionCall', { objectId: fn.result.objectId });

async function auditAt(label) {
  const paused = new Promise((resolve) => cdp.once('Debugger.paused', resolve));
  const call = cdp.send('Runtime.evaluate', { expression: 'window.__STRIKER__.stats()' });
  const ev = await paused;
  const frame = ev.callFrames.find((f) => /main\.ts/.test(f.url)) ?? ev.callFrames[0];
  const expr = `(() => {
    const shown = (o) => { let p = o; while (p) { if (!p.visible) return false; p = p.parent; } return true; };
    const mats = new Set();
    let meshes = 0, visibleMeshes = 0, detailTotal = 0, detailShown = 0;
    scene.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.isPoints || o.isLine) { meshes++; if (shown(o)) visibleMeshes++; }
      if (o.isMesh && typeof o.name === 'string' && o.name.startsWith('detail_')) { detailTotal++; if (shown(o)) detailShown++; }
      const m = o.material; if (m) { for (const mm of (Array.isArray(m) ? m : [m])) mats.add(mm); }
    });
    let shaderMats = 0; for (const m of mats) if (m && m.isShaderMaterial) shaderMats++;
    // What the camera's frustum actually lets through (three's own test).
    camera.updateMatrixWorld();
    const fr = new THREE.Frustum();
    fr.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const passes = (o) => !o.frustumCulled || fr.intersectsObject(o);
    let detailPass = 0, skinnedShown = 0, skinnedPass = 0, otherShown = 0, otherPass = 0, culledShown = 0;
    scene.traverse((o) => {
      if (!(o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || o.isPoints || o.isLine)) return;
      if (!shown(o)) return;
      const isDetail = o.isMesh && typeof o.name === 'string' && o.name.startsWith('detail_');
      const pass = passes(o);
      if (isDetail) { if (pass) detailPass++; }
      else if (o.isSkinnedMesh) { skinnedShown++; if (pass) skinnedPass++; }
      else { otherShown++; if (pass) otherPass++; }
      if (!pass) culledShown++;
    });
    const perRig = rigs.map((r) => {
      let tot = 0, vis = 0;
      r.group.traverse((o) => { if (o.isMesh && typeof o.name === 'string' && o.name.startsWith('detail_')) { tot++; if (shown(o)) vis++; } });
      return { tot, vis, x: +r.group.position.x.toFixed(1), z: +r.group.position.z.toFixed(1) };
    });
    return {
      label: ${JSON.stringify(label)},
      materials: mats.size, shaderMats, meshes, visibleMeshes, detailTotal, detailShown, detailPass,
      skinnedShown, skinnedPass, otherShown, otherPass, culledShown, perRig,
      render: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
      memory: { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures },
      programs: renderer.info.programs ? renderer.info.programs.length : null,
      cam: { x: +camera.position.x.toFixed(2), y: +camera.position.y.toFixed(2), z: +camera.position.z.toFixed(2) },
      dists: rigs.map((r) => +camera.position.distanceTo(r.group.position).toFixed(2)),
    };
  })()`;
  const res = await cdp.send('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrameId, expression: expr, returnByValue: true });
  await cdp.send('Debugger.resume');
  await call;
  return res.result.value;
}

const out = { tag };
out.chase = await auditAt('chase');
await page.evaluate(() => { window.__STRIKER__.setCameraPreset('broadcast'); window.__STRIKER__.simulate(1.2); window.__STRIKER__.simulate(0.05); });
out.broadcast = await auditAt('broadcast');
await page.evaluate(() => { window.__STRIKER__.setCameraPreset('topdown'); window.__STRIKER__.simulate(0.6); window.__STRIKER__.simulate(0.05); });
out.topdown = await auditAt('topdown');
await page.evaluate(() => { window.__STRIKER__.setPhase('menu'); window.__STRIKER__.menu.open('kit'); window.__STRIKER__.simulate(0.06); window.__STRIKER__.simulate(0.05); });
out.menuKit = await auditAt('menuKit');

fs.writeFileSync(`shots/perf/perf-audit-${tag}.json`, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await browser.close();
