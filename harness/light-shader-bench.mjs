// Micro-benchmark for task-4: per-pixel cost of the OLD vs NEW cel lighting
// block (the only part of FRAG_MAIN that changed). One 1280x720 fullscreen
// quad, same uniforms/texture sample in both, run on the same SwiftShader
// rasteriser the screenshots use. A trivial "flat colour" shader measures the
// pure fill cost so the lighting ALU can be read as the difference.
//
// Usage: node harness/light-shader-bench.mjs
import { chromium } from 'playwright';

const b = await chromium.launch({ headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
await p.goto('about:blank');

const result = await p.evaluate(async () => {
  const W = 1280, H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  if (!gl) return { error: 'no webgl2' };

  const VS = `#version 300 es
  in vec2 aPos; out vec2 vUv;
  void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const COMMON = `
  precision highp float;
  in vec2 vUv; out vec4 fragColor;
  uniform vec3 uSunDir, uVioletShadow, uFogColor, uRimColor, uRimCoolColor, uSpecColor, uColor;
  uniform vec3 uRamp[4];
  uniform float uRimStrength, uRimPower, uSpecStrength, uSpecPower, uTime;
  uniform vec3 uCameraPos;
  uniform sampler2D uMap;
  float celLuma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
  vec3 inputs(out vec3 N, out vec3 V, out vec3 world){
    vec2 p = vUv * 2.0 - 1.0;
    N = normalize(vec3(p.x, p.y, sqrt(max(0.05, 1.0 - dot(p,p))) + 0.15 * sin(uTime)));
    V = normalize(uCameraPos - vec3(p.x * 9.0, p.y * 5.0, 0.0));
    world = vec3(p.x * 9.0, p.y * 5.0, 0.0);
    return texture(uMap, vUv * 3.0 + uTime * 0.01).rgb;
  }`;

  const OLD = `#version 300 es
  ${COMMON}
  void main(){
    vec3 N, V, world; vec3 texRgb = inputs(N, V, world);
    vec3 lit = uColor;
    float ndl = dot(N, uSunDir) * 0.5 + 0.5;
    float aa = max(fwidth(ndl), 0.0015);
    float t1; float t2; float t3;
    if (uRampCountDummy() > 0) {}
    t1 = 0.30; t2 = 0.56; t3 = 0.84;
    vec3 band = uRamp[0];
    band = mix(band, uRamp[1], smoothstep(t1 - aa, t1 + aa, ndl));
    band = mix(band, uRamp[2], smoothstep(t2 - aa, t2 + aa, ndl));
    band = mix(band, uRamp[3], smoothstep(t3 - aa, t3 + aa, ndl));
    float shAmt = 1.0 - smoothstep(t1 - aa, t1 + aa, ndl);
    float bl = max(celLuma(band), 0.001);
    float vl = max(celLuma(uVioletShadow), 0.001);
    band = mix(band, uVioletShadow * (bl / vl), shAmt * 0.45);
    lit = band * texRgb;
    if (uSpecStrength > 0.001) {
      vec3 H = normalize(uSunDir + V);
      float sp = pow(max(dot(N, H), 0.0), uSpecPower);
      float saa = max(fwidth(sp), 0.002);
      float core = smoothstep(0.38 - saa, 0.38 + saa, sp);
      float shoulder = smoothstep(0.12 - saa, 0.12 + saa, sp) * 0.30;
      lit += uSpecColor * uSpecStrength * clamp(core + shoulder, 0.0, 1.0);
    }
    if (uRimStrength > 0.001) {
      float fres = 1.0 - max(dot(N, V), 0.0);
      float rp = pow(fres, uRimPower);
      float raa = max(fwidth(rp), 0.002);
      float rimBand = smoothstep(0.40 - raa, 0.40 + raa, rp);
      lit += uRimColor * rimBand * uRimStrength;
    }
    vec3 toFrag = world - uCameraPos;
    float dist = length(toFrag);
    float ft = clamp((dist - 35.0) / (260.0 - 35.0), 0.0, 1.0);
    float amt = 0.0;
    amt = mix(amt, 0.22, step(0.30, ft));
    amt = mix(amt, 0.50, step(0.60, ft));
    amt = mix(amt, 0.82, step(0.88, ft));
    float sunSide = pow(max(dot(normalize(toFrag), uSunDir), 0.0), 3.0);
    vec3 fogCol = mix(uFogColor, uFogColor * 1.18 + vec3(0.06, 0.02, 0.0), sunSide * 0.35);
    lit = mix(lit, fogCol, amt);
    fragColor = vec4(lit, 1.0);
  }`.replace('if (uRampCountDummy() > 0) {}', '');

  const NEW = `#version 300 es
  ${COMMON}
  void main(){
    vec3 N, V, world; vec3 texRgb = inputs(N, V, world);
    vec3 lit = uColor;
    float nl = dot(N, uSunDir);
    float ndl = nl * 0.5 + 0.5;
    float aa = max(fwidth(ndl), 0.0015);
    float t1 = 0.44; float t2 = 0.62; float t3 = 0.80;
    vec3 band = uRamp[0];
    band = mix(band, uRamp[1], smoothstep(t1 - aa, t1 + aa, ndl));
    band = mix(band, uRamp[2], smoothstep(t2 - aa, t2 + aa, ndl));
    band = mix(band, uRamp[3], smoothstep(t3 - aa, t3 + aa, ndl));
    float shAmt = 1.0 - smoothstep(t1 - aa, t1 + aa, ndl);
    float bl = max(celLuma(band), 0.001);
    float vl = max(celLuma(uVioletShadow), 0.001);
    band = mix(band, uVioletShadow * (bl / vl), shAmt * 0.34);
    lit = band * texRgb;
    if (uSpecStrength > 0.001) {
      vec3 H = normalize(uSunDir + V);
      float sp = pow(max(dot(N, H), 0.0), max(uSpecPower, 1.0));
      float saa = max(fwidth(sp), 0.0025);
      float core = smoothstep(0.42 - saa, 0.42 + saa, sp);
      float shoulder = smoothstep(0.13 - saa, 0.13 + saa, sp) * 0.28;
      lit += uSpecColor * (uSpecStrength * 1.55) * clamp(core + shoulder, 0.0, 1.15);
    }
    if (uRimStrength > 0.001) {
      float fres = 1.0 - clamp(dot(N, V), 0.0, 1.0);
      float rp = pow(fres, uRimPower);
      float raa = max(fwidth(rp), 0.0025);
      float rimBand = smoothstep(0.40 - raa, 0.40 + raa, rp);
      float sunEdge = clamp(nl * 1.8 + 0.05, 0.0, 1.0);
      float rim = rimBand * uRimStrength;
      lit += uRimColor * (rim * sunEdge);
      lit += uRimCoolColor * (rim * (1.0 - sunEdge));
    }
    vec3 toFrag = world - uCameraPos;
    float dist = length(toFrag);
    float ft = clamp((dist - 35.0) / (260.0 - 35.0), 0.0, 1.0);
    float amt = 0.0;
    amt = mix(amt, 0.22, step(0.30, ft));
    amt = mix(amt, 0.50, step(0.60, ft));
    amt = mix(amt, 0.82, step(0.88, ft));
    float sunSide = pow(max(dot(normalize(toFrag), uSunDir), 0.0), 3.0);
    vec3 fogCol = mix(uFogColor, uFogColor * 1.18 + vec3(0.06, 0.02, 0.0), sunSide * 0.35);
    lit = mix(lit, fogCol, amt);
    fragColor = vec4(lit, 1.0);
  }`;

  const FLAT = `#version 300 es
  precision highp float; in vec2 vUv; out vec4 fragColor;
  void main(){ fragColor = vec4(mix(vec3(0.4,0.3,0.7), vec3(0.9,0.8,1.0), vUv.x), 1.0); }`;

  function compile(frag, name) {
    const mk = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(name + ' compile: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, mk(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(name + ' link: ' + gl.getProgramInfoLog(prog));
    return prog;
  }
  const progs = { flat: compile(FLAT, 'flat'), old: compile(OLD, 'old'), new: compile(NEW, 'new') };

  // fullscreen triangle
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  // small noise map so the sampler is exercised like the pitch/ball path
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = 150 + (i * 37) % 90; data[i * 4 + 1] = 140 + (i * 53) % 90;
    data[i * 4 + 2] = 200 + (i * 29) % 55; data[i * 4 + 3] = 255;
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  const sun = [-0.7707, 0.4067, -0.4905];
  function setU(prog, name, rimStrength = 0.4) {
    const u = (n) => gl.getUniformLocation(prog, n);
    gl.uniform3fv(u('uSunDir'), sun);
    gl.uniform3fv(u('uVioletShadow'), [0.045, 0.028, 0.138]);
    gl.uniform3fv(u('uFogColor'), [0.93, 0.39, 0.48]);
    // NEW pre-scales the rim uniforms at material creation (1.45x warm, 0.85x cool).
    gl.uniform3fv(u('uRimColor'), name === 'new' ? [1.45, 1.247, 0.783] : [1.0, 0.86, 0.54]);
    gl.uniform3fv(u('uRimCoolColor'), name === 'new' ? [0.493, 0.51, 0.85] : [0.58, 0.60, 1.0]);
    gl.uniform3fv(u('uSpecColor'), [1.0, 0.86, 0.54]);
    gl.uniform3fv(u('uColor'), [0.017, 0.141, 0.845]);
    gl.uniform3fv(u('uRamp[0]'), [0.02, 0.04, 0.20, 0.03, 0.07, 0.40, 0.05, 0.15, 0.80, 0.10, 0.23, 0.95]);
    gl.uniform1f(u('uRimStrength'), rimStrength);
    gl.uniform1f(u('uRimPower'), 3.0);
    gl.uniform1f(u('uSpecStrength'), 0.22);
    gl.uniform1f(u('uSpecPower'), 28.0);
    gl.uniform3fv(u('uCameraPos'), [0, 2.2, 6.0]);
  }

  // warm-up + timing: synchronous gl.finish() per frame so ALU + fill land in
  // the measured window. 24 measured frames per shader, 3 rounds interleaved.
  const FRAMES = 40;
  const px = new Uint8Array(4);
  function timeProg(name, frames, rimStrength = 0.4) {
    const prog = progs[name];
    gl.useProgram(prog);
    if (name !== 'flat') setU(prog, name, rimStrength);
    // warm-up (compiles pipeline state)
    for (let i = 0; i < 4; i++) {
      if (name !== 'flat') gl.uniform1f(gl.getUniformLocation(prog, 'uTime'), i * 0.1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.finish();
    const t0 = performance.now();
    for (let i = 0; i < frames; i++) {
      if (name !== 'flat') gl.uniform1f(gl.getUniformLocation(prog, 'uTime'), i * 0.05);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // 1-pixel readback forces the queued fullscreen draw to complete, so
      // the measured window contains the real raster + ALU work.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.finish();
    }
    return (performance.now() - t0) / frames;
  }
  // rim 0.4 = character/ball/prop path; rim 0 = pitch/snow path (big screen
  // area, where the two-tone rim is compiled out by the uniform branch).
  const samples = { flat: [], old: [], new: [], oldNoRim: [], newNoRim: [] };
  for (let round = 0; round < 5; round++) {
    for (const name of ['flat', 'old', 'new']) samples[name].push(timeProg(name, FRAMES));
    samples.oldNoRim.push(timeProg('old', FRAMES, 0));
    samples.newNoRim.push(timeProg('new', FRAMES, 0));
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const best = (a) => Math.min(...a); // least-disturbed round = cleanest ALU estimate
  return {
    size: `${W}x${H}`,
    framesPerSample: FRAMES,
    rounds: 5,
    stat: 'best (min) of 5 interleaved rounds',
    msPerFullscreenFrame: {
      flatFillOnly: +best(samples.flat).toFixed(3),
      oldLighting: +best(samples.old).toFixed(3),
      newLighting: +best(samples.new).toFixed(3),
      oldLightingNoRim: +best(samples.oldNoRim).toFixed(3),
      newLightingNoRim: +best(samples.newNoRim).toFixed(3),
    },
    lightingDeltaMs: +(best(samples.new) - best(samples.old)).toFixed(3),
    lightingDeltaPct: +(((best(samples.new) - best(samples.old)) / best(samples.old)) * 100).toFixed(2),
    noRimDeltaMs: +(best(samples.newNoRim) - best(samples.oldNoRim)).toFixed(3),
    noRimDeltaPct: +(((best(samples.newNoRim) - best(samples.oldNoRim)) / best(samples.oldNoRim)) * 100).toFixed(2),
    raw: samples,
  };
});

console.log(JSON.stringify(result, null, 2));
await b.close();
