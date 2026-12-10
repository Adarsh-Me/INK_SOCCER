import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type ProceduralModelOptions = {
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureSize?: number;
  textureAnisotropy?: number;
  qualityPriority?: 'reference-fidelity' | 'balanced';
};

export type ProceduralModelRuntime = {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;
  destructionGroups: Record<string, THREE.Object3D[]>;
};

type SculptMaterialSpec = Record<string, any>;

type ProudRingStack = { rings: [number, number, number, number][] };

// Signed distance to a stack of ellipse rings. Negative inside, positive outside.
//
// The sign is exact; the magnitude is the first-order estimate f / |grad f|, which UNDERSTATES how
// clear an outside point is and OVERSTATES how deep an inside point is. Both errors make the march
// below push slightly further than strictly necessary, which is the safe direction: the failure
// being prevented is a component sinking into the one beneath it and rendering as a bare patch.
function ringStackDistance(stack: ProudRingStack, x: number, y: number, z: number): number {
  const rings = stack.rings;
  const yMin = rings[0][0];
  const yMax = rings[rings.length - 1][0];
  let rx = rings[0][1];
  let rz = rings[0][2];
  let zc = rings[0][3];
  if (y >= yMax) {
    const last = rings[rings.length - 1];
    rx = last[1]; rz = last[2]; zc = last[3];
  } else if (y > yMin) {
    for (let i = 0; i + 1 < rings.length; i += 1) {
      const lo = rings[i];
      const hi = rings[i + 1];
      if (y >= lo[0] && y <= hi[0]) {
        const span = hi[0] - lo[0];
        const t = span > 1e-9 ? (y - lo[0]) / span : 0;
        rx = lo[1] + (hi[1] - lo[1]) * t;
        rz = lo[2] + (hi[2] - lo[2]) * t;
        zc = lo[3] + (hi[3] - lo[3]) * t;
        break;
      }
    }
  }
  const dx = x / rx;
  const dz = (z - zc) / rz;
  const f = dx * dx + dz * dz - 1;
  const gx = (2 * x) / (rx * rx);
  const gz = (2 * (z - zc)) / (rz * rz);
  const grad = Math.hypot(gx, gz);
  const radial = grad < 1e-12 ? -Math.min(rx, rz) : f / grad;
  const axial = Math.max(yMin - y, y - yMax);
  return Math.hypot(Math.max(radial, 0), Math.max(axial, 0)) + Math.min(Math.max(radial, axial), 0);
}

// Push every vertex outward until it stands `clearance` clear of the target's surface.
//
// WHY THE AUTHORED NUMBERS ARE ONLY A LOWER BOUND. A ring is an ELLIPSE, and the surface it has to
// clear generally is not. Any single ellipse that clears the widest point is loose at the narrowest
// and vice versa, so hand-widening moves the error rather than shrinking it -- measured on hair,
// where widening the side masses took closure from 42.2% to 40.9%, worse on all six views, with
// dark coverage DOWN because the widened mass had slid off the skull. Here the authored width is a
// floor and the real radius is MEASURED per vertex.
//
// Each vertex travels along its OWN radial spoke rather than along the field's gradient, so the
// ring keeps its vertex order and its seam positions and only its radius changes. `maxPush` is
// required, not a safeguard: an uncapped march walks inner vertices straight through the target and
// out the far side, closing the very gap the component exists to leave.
function applyStandProud(
  geometry: THREE.BufferGeometry,
  marcher: THREE.Object3D,
  target: THREE.Object3D,
  stack: ProudRingStack,
  clearance: number,
  maxPush: number,
): void {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  marcher.updateWorldMatrix(true, false);
  target.updateWorldMatrix(true, false);
  const toTarget = new THREE.Matrix4().copy(target.matrixWorld).invert().multiply(marcher.matrixWorld);
  const fromTarget = new THREE.Matrix4().copy(toTarget).invert();
  const p = new THREE.Vector3();
  // A vertex can exhaust `maxPush` and still be inside the target. That is the cap doing its job --
  // an uncapped march walks vertices out the far side -- but it means the clearance this function
  // promises was NOT achieved, and saying nothing there hides exactly the defect the caller asked
  // to be protected from. Measured on the shipped fixture: 2 of 8 sampled hair vertices sat 0.059
  // inside a skull against a 0.04 cap and could never have reached clear.
  let unresolved = 0;

  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i).applyMatrix4(toTarget);
    // The spoke is the vertex's own radial direction in the target's frame; marching along it keeps
    // each ring a ring, since every vertex holds its own angle and only its radius changes.
    //
    // A vertex on the axis has no radial direction at all -- and that is precisely the crown, the
    // one place a bald patch is most visible. Skipping it leaves the exact failure this function
    // exists to prevent. So a degenerate spoke marches axially instead, out through whichever cap
    // it is nearer, which is the direction the field itself measures there.
    const spokeLength = Math.hypot(p.x, p.z);
    const onAxis = spokeLength < 1e-9;
    const midHeight = (stack.rings[0][0] + stack.rings[stack.rings.length - 1][0]) / 2;
    const sx = onAxis ? 0 : p.x / spokeLength;
    const sz = onAxis ? 0 : p.z / spokeLength;
    const sy = onAxis ? (p.y >= midHeight ? 1 : -1) : 0;

    let travelled = 0;
    for (let step = 0; step < 24; step += 1) {
      const gap = ringStackDistance(stack, p.x, p.y, p.z);
      if (gap >= clearance) break;
      const move = Math.min(Math.max(0.002, clearance - gap), maxPush - travelled);
      if (move <= 0) break;
      p.x += sx * move;
      p.y += sy * move;
      p.z += sz * move;
      travelled += move;
    }

    if (ringStackDistance(stack, p.x, p.y, p.z) < clearance) unresolved += 1;

    p.applyMatrix4(fromTarget);
    position.setXYZ(i, p.x, p.y, p.z);
  }

  position.needsUpdate = true;
  geometry.computeVertexNormals();

  geometry.userData.standProud = { clearance, maxPush, unresolved, total: position.count };
  if (unresolved > 0) {
    console.warn(
      `standProud: ${unresolved}/${position.count} vertices could not reach ${clearance} within ` +
      `maxPush ${maxPush}. They are still inside the target and will render as bare patches. ` +
      `Raise maxPush, or move the component out so it does not start that deep.`,
    );
  }
}

// THREE.CapsuleGeometry duplicates every UV-seam vertex (measured: 194 boundary
// edges on the default radius/segments below) -- same benign pattern as box/
// cylinder/sphere/torus, all of which weld cleanly to 0 given a CORRECT weld.
// (A naive vertex-only mergeVertices() reports 64 'non-manifold' edges here, but
// that is a counting artifact, not a real defect: it double-counts a handful of
// near-pole triangles that become degenerate once two of their three corners
// coincide -- confirmed by replicating subdivideCatmullClark's own degenerate-
// triangle-aware vertex identity, which finds a perfectly ordinary 2-manifold.)
// A capsule is the primary shape for skinned limbs/torso (PLAN_1.5), and skinning
// weight computation is O(vertices x bones), so fewer, guaranteed-simple vertices
// is worth having regardless -- authored as a deterministic, closed-by-
// construction mesh instead: shared pole vertices, and
// the radial index taken `% radialSegments` so the seam is never a duplicate
// vertex in the first place, rather than something to weld away afterward.
// Adapted from forge/stage5_rig/emit_rig.py's buildWatertightCapsule (verified
// there: 0 boundary edges, 0 non-manifold edges, deterministic across repeated
// runs) -- ported here rather than imported because this factory and the rig
// emitter are separate generated-output surfaces with no shared runtime module;
// see forge/tests/test_primitive_watertightness.py for the measured proof, and
// coordinate with the rig owner before changing either copy independently.
function buildWatertightCapsule(
  radius: number,
  cylLength: number,
  capSegments: number,
  radialSegments: number,
  heightSegments: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const halfCyl = cylLength / 2;
  const totalSpan = 2 * (Math.PI / 2 * radius) + Math.max(0, cylLength);
  const vOf = (fromBottom: number) => (totalSpan > 0 ? fromBottom / totalSpan : 0);

  const bottomPoleIndex = positions.length / 3;
  positions.push(0, -halfCyl - radius, 0);
  uvs.push(0.5, vOf(0));

  const ringStarts: number[] = [];
  const ringV: number[] = [];
  for (let ring = 1; ring <= capSegments; ring += 1) {
    const phi = (Math.PI / 2) * (ring / capSegments);
    const y = -halfCyl - radius * Math.cos(phi);
    const r = radius * Math.sin(phi);
    const start = positions.length / 3;
    ringStarts.push(start);
    ringV.push(vOf(radius * phi));
    for (let radial = 0; radial < radialSegments; radial += 1) {
      const theta = (radial / radialSegments) * Math.PI * 2;
      positions.push(r * Math.cos(theta), y, r * Math.sin(theta));
      uvs.push(radial / radialSegments, vOf(radius * phi));
    }
  }

  const cylinderRingStarts: number[] = [];
  if (cylLength > 0) {
    for (let step = 1; step <= heightSegments; step += 1) {
      const y = -halfCyl + (cylLength * step) / heightSegments;
      const start = positions.length / 3;
      cylinderRingStarts.push(start);
      const v = vOf(radius * (Math.PI / 2) + halfCyl + y);
      for (let radial = 0; radial < radialSegments; radial += 1) {
        const theta = (radial / radialSegments) * Math.PI * 2;
        positions.push(radius * Math.cos(theta), y, radius * Math.sin(theta));
        uvs.push(radial / radialSegments, v);
      }
    }
  }

  const topRingStarts: number[] = [];
  for (let ring = capSegments - 1; ring >= 1; ring -= 1) {
    const phi = (Math.PI / 2) * (ring / capSegments);
    const y = halfCyl + radius * Math.cos(phi);
    const r = radius * Math.sin(phi);
    const start = positions.length / 3;
    topRingStarts.push(start);
    const v = vOf(radius * (Math.PI / 2) + Math.max(0, cylLength) + radius * (Math.PI / 2 - phi));
    for (let radial = 0; radial < radialSegments; radial += 1) {
      const theta = (radial / radialSegments) * Math.PI * 2;
      positions.push(r * Math.cos(theta), y, r * Math.sin(theta));
      uvs.push(radial / radialSegments, v);
    }
  }

  const topPoleIndex = positions.length / 3;
  positions.push(0, halfCyl + radius, 0);
  uvs.push(0.5, vOf(totalSpan));

  const firstBottomRing = ringStarts[0];
  for (let radial = 0; radial < radialSegments; radial += 1) {
    const next = (radial + 1) % radialSegments;
    indices.push(bottomPoleIndex, firstBottomRing + radial, firstBottomRing + next);
  }

  const allRings = [...ringStarts, ...cylinderRingStarts, ...topRingStarts];
  for (let i = 0; i < allRings.length - 1; i += 1) {
    const a = allRings[i];
    const b = allRings[i + 1];
    for (let radial = 0; radial < radialSegments; radial += 1) {
      const next = (radial + 1) % radialSegments;
      indices.push(a + radial, a + next, b + next);
      indices.push(a + radial, b + next, b + radial);
    }
  }

  const lastRing = allRings[allRings.length - 1];
  for (let radial = 0; radial < radialSegments; radial += 1) {
    const next = (radial + 1) % radialSegments;
    indices.push(topPoleIndex, lastRing + next, lastRing + radial);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function readLayerNumber(value: unknown, keys: string[], fallback: number): number {
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of keys) {
      if (typeof record[key] === 'number') return record[key] as number;
    }
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = /^#[0-9a-f]{3}$/i.test(hex)
    ? '#' + hex.slice(1).split('').map((part) => part + part).join('')
    : hex;
  const value = /^#[0-9a-f]{6}$/i.test(normalized) ? Number.parseInt(normalized.slice(1), 16) : 0x8a7a5f;
  return [clampAlbedoChannel((value >> 16) & 255), clampAlbedoChannel((value >> 8) & 255), clampAlbedoChannel(value & 255)];
}

function materialPalette(spec: SculptMaterialSpec): string[] {
  const palette = spec.colorVariation?.palette;
  if (Array.isArray(palette) && palette.length > 0) return palette.filter((value) => typeof value === 'string');
  const secondary = spec.albedo?.secondary;
  const colors = [spec.baseColor ?? spec.color ?? spec.albedo?.dominant, ...(Array.isArray(secondary) ? secondary : [])];
  return colors.filter((value): value is string => typeof value === 'string' && value.startsWith('#'));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampAlbedoChannel(value: number): number {
  return Math.max(30, Math.min(240, Math.round(value)));
}

function clampPbrF0(value: number): number {
  return Math.max(0.02, Math.min(1, value));
}

function clampPbrIor(value: number): number {
  return Math.max(1, Math.min(2.5, value));
}

function clampPbrMetalness(value: number): number {
  return value >= 0.5 ? 1 : 0;
}

function clampedAlbedoColor(spec: SculptMaterialSpec): THREE.Color {
  const source = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  // setStyle with an explicit SRGBColorSpace, NOT the numeric constructor.
  //
  // `new THREE.Color(r, g, b)` treats its arguments as LINEAR working-space components,
  // while an authored `baseColor` hex is sRGB. Feeding one to the other skipped the
  // transfer function and lifted every dark albedo: #2e2a28, authored as a near-black
  // vinyl, rendered at roughly sRGB 0.46 — a mid grey. The error is largest exactly where
  // it matters most, because the transfer curve is steepest near black.
  return new THREE.Color().setStyle(source, THREE.SRGBColorSpace);
}

function smoothCurve(value: number): number {
  return value * value * (3 - 2 * value);
}

function periodicHash(x: number, y: number, seed: number, periodX: number, periodY: number): number {
  const wrappedX = ((x % periodX) + periodX) % periodX;
  const wrappedY = ((y % periodY) + periodY) % periodY;
  let value = Math.imul(wrappedX + seed * 17, 374761393) ^ Math.imul(wrappedY + seed * 31, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u: number, v: number, seed: number, periodX: number, periodY: number): number {
  const x = u * periodX;
  const y = v * periodY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = smoothCurve(x - x0);
  const ty = smoothCurve(y - y0);
  const a = periodicHash(x0, y0, seed, periodX, periodY);
  const b = periodicHash(x0 + 1, y0, seed, periodX, periodY);
  const c = periodicHash(x0, y0 + 1, seed, periodX, periodY);
  const d = periodicHash(x0 + 1, y0 + 1, seed, periodX, periodY);
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, tx), THREE.MathUtils.lerp(c, d, tx), ty);
}

type SurfaceBand = {
  frequency: number;
  amplitude: number;
  stretchX: number;
  stretchY: number;
  ridge: boolean;
};

function surfaceBands(spec: SculptMaterialSpec): SurfaceBand[] {
  const source = Array.isArray(spec.surfaceFrequencyBands) ? spec.surfaceFrequencyBands : [];
  const parsed = source.flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const band = item as Record<string, unknown>;
    const frequency = typeof band.frequency === 'number' ? band.frequency : 0;
    const amplitude = typeof band.amplitude === 'number' ? band.amplitude : 0;
    if (frequency <= 0 || amplitude <= 0) return [];
    const stretch = Array.isArray(band.stretch) ? band.stretch : [1, 1];
    const description = `${String(band.pattern ?? '')} ${String(band.role ?? '')}`.toLowerCase();
    return [{
      frequency,
      amplitude,
      stretchX: typeof stretch[0] === 'number' ? Math.max(0.1, stretch[0]) : 1,
      stretchY: typeof stretch[1] === 'number' ? Math.max(0.1, stretch[1]) : 1,
      ridge: /(ridge|groove|grain|fiber|striated|crack)/.test(description),
    }];
  });
  return parsed.length > 0 ? parsed : [
    { frequency: 2, amplitude: 0.42, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 12, amplitude: 0.22, stretchX: 1, stretchY: 1, ridge: false },
    { frequency: 56, amplitude: 0.08, stretchX: 1, stretchY: 1, ridge: false },
  ];
}

function sampleSurface(u: number, v: number, bands: SurfaceBand[], seed: number): number {
  let value = 0;
  let weight = 0;
  for (let index = 0; index < bands.length; index += 1) {
    const band = bands[index];
    const periodX = Math.max(1, Math.round(band.frequency * band.stretchX));
    const periodY = Math.max(1, Math.round(band.frequency * band.stretchY));
    let sample = periodicValueNoise(u, v, seed + index * 1013, periodX, periodY);
    if (band.ridge) sample = 1 - Math.abs(sample * 2 - 1);
    value += sample * band.amplitude;
    weight += band.amplitude;
  }
  return weight > 0 ? clamp01(value / weight) : 0.5;
}

function mixPalette(colors: [number, number, number][], value: number): [number, number, number] {
  if (colors.length === 1) return colors[0];
  const scaled = clamp01(value) * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const mix = scaled - index;
  const a = colors[index];
  const b = colors[index + 1];
  return [
    Math.round(THREE.MathUtils.lerp(a[0], b[0], mix)),
    Math.round(THREE.MathUtils.lerp(a[1], b[1], mix)),
    Math.round(THREE.MathUtils.lerp(a[2], b[2], mix)),
  ];
}

type ColorGradientStop = { offset: number; color: string };
type ColorGradientSpec = {
  type: 'linear' | 'radial';
  axis: [number, number];
  stops: ColorGradientStop[];
};

function parseRgba(value: string): [number, number, number] {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
  if (!match) return [138, 122, 95];
  return [clampAlbedoChannel(Number(match[1])), clampAlbedoChannel(Number(match[2])), clampAlbedoChannel(Number(match[3]))];
}

// Analytical per-pixel gradient sample. The extraction schema's colorGradient carries
// exact rgba(...) stop colors (see extract_part_color_recipe.py), so this samples the
// same trend directly in JS math rather than round-tripping through a Canvas 2D
// createLinearGradient/createRadialGradient object — same visual result, and it composes
// directly with the existing noise/height-correlated colorVariation blend below.
function sampleColorGradient(gradient: ColorGradientSpec, u: number, v: number): [number, number, number] {
  const stops = gradient.stops.length >= 2 ? gradient.stops : [{ offset: 0, color: 'rgba(138,122,95,1)' }, { offset: 1, color: 'rgba(138,122,95,1)' }];
  let t: number;
  if (gradient.type === 'radial') {
    const [cx, cy] = gradient.axis;
    const dx = u - cx;
    const dy = v - cy;
    const maxRadius = Math.max(0.001, Math.hypot(Math.max(cx, 1 - cx), Math.max(cy, 1 - cy)));
    t = clamp01(Math.hypot(dx, dy) / maxRadius);
  } else {
    const [ax, ay] = gradient.axis;
    const projection = (u - 0.5) * ax + (v - 0.5) * ay;
    const maxProjection = 0.5 * (Math.abs(ax) + Math.abs(ay)) || 0.5;
    t = clamp01(projection / maxProjection + 0.5);
  }
  const scaled = t * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.max(0, Math.floor(scaled)));
  const mix = scaled - index;
  const a = parseRgba(stops[index].color);
  const b = parseRgba(stops[index + 1].color);
  return [
    THREE.MathUtils.lerp(a[0], b[0], mix),
    THREE.MathUtils.lerp(a[1], b[1], mix),
    THREE.MathUtils.lerp(a[2], b[2], mix),
  ];
}

function writePixel(data: Uint8ClampedArray, offset: number, red: number, green: number, blue: number): void {
  data[offset] = Math.max(0, Math.min(255, Math.round(red)));
  data[offset + 1] = Math.max(0, Math.min(255, Math.round(green)));
  data[offset + 2] = Math.max(0, Math.min(255, Math.round(blue)));
  data[offset + 3] = 255;
}

function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function createMapTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [2, 2];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 2,
    typeof repeat[1] === 'number' ? repeat[1] : 2,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

type ProceduralTextureSet = {
  albedo: THREE.Texture;
  roughness: THREE.Texture;
  height: THREE.Texture;
  normal: THREE.Texture;
  ao: THREE.Texture;
  source: 'reference-pixel-extraction' | 'procedural';
};

function referenceMapUrl(spec: SculptMaterialSpec, channel: string): string | null {
  const reference = spec.referencePbr;
  if (!reference || typeof reference !== 'object') return null;
  if (reference.usable === false) return null;
  const confidence = typeof reference.confidence === 'number'
    ? reference.confidence
    : (typeof reference.estimatedFidelity === 'number' ? reference.estimatedFidelity : 0);
  const threshold = typeof reference.targetThreshold === 'number' ? reference.targetThreshold : 0.7;
  if (confidence < threshold) return null;
  const maps = reference.maps;
  if (!maps || typeof maps !== 'object') return null;
  const map = (maps as Record<string, unknown>)[channel];
  if (!map || typeof map !== 'object') return null;
  const record = map as Record<string, unknown>;
  const url = typeof record.url === 'string' && record.url.trim() ? record.url : record.path;
  return typeof url === 'string' && url.trim() ? url : null;
}

function createLoadedMapTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): THREE.Texture {
  const texture = new THREE.TextureLoader().load(url);
  const projection = spec.textureProjection && typeof spec.textureProjection === 'object' ? spec.textureProjection : {};
  const repeat = Array.isArray(projection.repeat) ? projection.repeat : [1, 1];
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    typeof repeat[0] === 'number' ? repeat[0] : 1,
    typeof repeat[1] === 'number' ? repeat[1] : 1,
  );
  texture.anisotropy = Math.max(1, Math.round(options.textureAnisotropy ?? projection.anisotropy ?? 8));
  texture.needsUpdate = true;
  return texture;
}

function makeReferenceTextureSet(spec: SculptMaterialSpec, options: ProceduralModelOptions): ProceduralTextureSet | null {
  const albedo = referenceMapUrl(spec, 'albedo');
  const roughness = referenceMapUrl(spec, 'roughness');
  const height = referenceMapUrl(spec, 'height');
  const normal = referenceMapUrl(spec, 'normal');
  const ao = referenceMapUrl(spec, 'ao');
  if (!albedo || !roughness || !height || !normal || !ao) return null;
  return {
    albedo: createLoadedMapTexture(albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createLoadedMapTexture(roughness, THREE.NoColorSpace, spec, options),
    height: createLoadedMapTexture(height, THREE.NoColorSpace, spec, options),
    normal: createLoadedMapTexture(normal, THREE.NoColorSpace, spec, options),
    ao: createLoadedMapTexture(ao, THREE.NoColorSpace, spec, options),
    source: 'reference-pixel-extraction',
  };
}

function makeProceduralTextureSet(
  id: string,
  spec: SculptMaterialSpec,
  options: ProceduralModelOptions,
): ProceduralTextureSet | null {
  if (typeof document === 'undefined') return null;
  const qualityFirst = (options.qualityPriority ?? 'reference-fidelity') === 'reference-fidelity';
  const requested = options.textureSize ?? spec.textureResolution;
  const requestedSize = typeof requested === 'number' && Number.isFinite(requested)
    ? requested
    : (qualityFirst ? 1024 : 512);
  const size = Math.max(256, Math.min(2048, 2 ** Math.round(Math.log2(requestedSize))));
  const canvases = {
    albedo: makeCanvas(size),
    roughness: makeCanvas(size),
    height: makeCanvas(size),
    normal: makeCanvas(size),
    ao: makeCanvas(size),
  };
  const contexts = {
    albedo: canvases.albedo.getContext('2d'),
    roughness: canvases.roughness.getContext('2d'),
    height: canvases.height.getContext('2d'),
    normal: canvases.normal.getContext('2d'),
    ao: canvases.ao.getContext('2d'),
  };
  if (!contexts.albedo || !contexts.roughness || !contexts.height || !contexts.normal || !contexts.ao) return null;
  const images = {
    albedo: contexts.albedo.createImageData(size, size),
    roughness: contexts.roughness.createImageData(size, size),
    height: contexts.height.createImageData(size, size),
    normal: contexts.normal.createImageData(size, size),
    ao: contexts.ao.createImageData(size, size),
  };
  const seed = hashString(id);
  const bands = surfaceBands(spec);
  const heightField = new Float32Array(size * size);
  const roughnessField = new Float32Array(size * size);
  const palette = materialPalette(spec);
  const fallback = typeof spec.baseColor === 'string' ? spec.baseColor : '#8A7A5F';
  const colors = (palette.length >= 2 ? palette : [fallback, '#6E614B', '#A08F70']).map(hexToRgb);
  const baseRoughness = clamp01(readLayerNumber(spec.roughness, ['base'], 0.76));
  const roughnessVariation = clamp01(readLayerNumber(spec.roughness, ['variation'], 0.18));
  const colorAmplitude = clamp01(readLayerNumber(spec.colorVariation, ['amplitude', 'variation'], 0.18));
  const heightCorrelation = clamp01(readLayerNumber(spec.colorVariation, ['heightCorrelation'], 0.3));
  const colorGradient: ColorGradientSpec | undefined = spec.colorGradient;
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const index = y * size + x;
      const height = sampleSurface(u, v, bands, seed + 101);
      const roughNoise = sampleSurface(u, v, bands, seed + 7001);
      const colorNoise = sampleSurface(u, v, bands, seed + 15013);
      heightField[index] = height;
      roughnessField[index] = clamp01(baseRoughness + (roughNoise - 0.5) * roughnessVariation * 2);
      let color: [number, number, number];
      if (colorGradient) {
        // Evidence-derived spatial gradient (Plan 1.3 Workstream C) takes priority
        // over the noise-based palette blend below — it is a measured trend, not a guess.
        color = sampleColorGradient(colorGradient, u, v);
      } else {
        const paletteValue = clamp01(
          0.5 + (colorNoise - 0.5) * colorAmplitude * 2 + (height - 0.5) * heightCorrelation
        );
        color = mixPalette(colors, paletteValue);
      }
      writePixel(images.albedo.data, index * 4, color[0], color[1], color[2]);
    }
  }
  const normalStrength = Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35));
  const aoStrength = clamp01(readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35));
  for (let y = 0; y < size; y += 1) {
    const up = ((y - 1 + size) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x += 1) {
      const left = (x - 1 + size) % size;
      const right = (x + 1) % size;
      const index = y * size + x;
      const center = heightField[index];
      const dx = (heightField[y * size + right] - heightField[y * size + left]) * normalStrength * 6;
      const dy = (heightField[down + x] - heightField[up + x]) * normalStrength * 6;
      const inverseLength = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const normalX = -dx * inverseLength;
      const normalY = -dy * inverseLength;
      const normalZ = inverseLength;
      const neighborAverage = (
        heightField[y * size + left] + heightField[y * size + right]
        + heightField[up + x] + heightField[down + x]
      ) * 0.25;
      const cavity = Math.max(0, neighborAverage - center);
      const ao = clamp01(1 - aoStrength * (cavity * 12 + (1 - center) * 0.16));
      const offset = index * 4;
      const heightByte = center * 255;
      const roughnessByte = roughnessField[index] * 255;
      writePixel(images.height.data, offset, heightByte, heightByte, heightByte);
      writePixel(images.roughness.data, offset, roughnessByte, roughnessByte, roughnessByte);
      writePixel(
        images.normal.data, offset,
        (normalX * 0.5 + 0.5) * 255,
        (normalY * 0.5 + 0.5) * 255,
        (normalZ * 0.5 + 0.5) * 255,
      );
      writePixel(images.ao.data, offset, ao * 255, ao * 255, ao * 255);
    }
  }
  contexts.albedo.putImageData(images.albedo, 0, 0);
  contexts.roughness.putImageData(images.roughness, 0, 0);
  contexts.height.putImageData(images.height, 0, 0);
  contexts.normal.putImageData(images.normal, 0, 0);
  contexts.ao.putImageData(images.ao, 0, 0);
  return {
    albedo: createMapTexture(canvases.albedo, THREE.SRGBColorSpace, spec, options),
    roughness: createMapTexture(canvases.roughness, THREE.NoColorSpace, spec, options),
    height: createMapTexture(canvases.height, THREE.NoColorSpace, spec, options),
    normal: createMapTexture(canvases.normal, THREE.NoColorSpace, spec, options),
    ao: createMapTexture(canvases.ao, THREE.NoColorSpace, spec, options),
    source: 'procedural',
  };
}

function createSculptMaterial(id: string, spec: SculptMaterialSpec, options: ProceduralModelOptions, denseComponent = false): THREE.MeshPhysicalMaterial {
  // A material that declares -- with evidence -- that its subject carries no texture
  // detail gets NO texture set. Synthesising one anyway is not a harmless default: the
  // branch below then forces color to white and roughness to 1 and reads both from the
  // generated maps, so the authored albedo and the reference-derived roughness are both
  // discarded, and the model gains mottling the reference does not have. Measured on the
  // tuxedo cat, whose black fur rendered as speckled grey-and-white from a palette that
  // only ever described two flat regions.
  const textureless = (spec.textureless as { declared?: boolean } | undefined)?.declared === true;
  const textures = textureless
    ? null
    : makeReferenceTextureSet(spec, options) ?? makeProceduralTextureSet(id, spec, options);
  const material = new THREE.MeshPhysicalMaterial({
    color: textures ? 0xffffff : clampedAlbedoColor(spec),
    roughness: textures ? 1 : clamp01(readLayerNumber(spec.roughness, ['base'], 0.76)),
    metalness: clampPbrMetalness(readLayerNumber(spec.metalness, ['base'], 0.0)),
    clearcoat: clamp01(readLayerNumber(spec.clearcoat, ['base', 'amount'], 0)),
    clearcoatRoughness: clamp01(readLayerNumber(spec.clearcoatRoughness, ['base'], 0.25)),
    transmission: clamp01(readLayerNumber(spec.transmission, ['base', 'amount'], 0)),
    ior: clampPbrIor(readLayerNumber(spec.ior, ['base', 'value'], 1.5)),
    thickness: Math.max(0, readLayerNumber(spec.thickness, ['base', 'amount'], 0)),
    attenuationDistance: Math.max(0.001, readLayerNumber(spec.attenuationDistance, ['base', 'value'], Infinity)),
    attenuationColor: new THREE.Color(typeof spec.attenuationColor === 'string' ? spec.attenuationColor : '#ffffff'),
    sheen: clamp01(readLayerNumber(spec.sheen, ['base', 'amount'], 0)),
    sheenColor: new THREE.Color(typeof spec.sheenColor === 'string' ? spec.sheenColor : '#ffffff'),
    sheenRoughness: clamp01(readLayerNumber(spec.sheenRoughness, ['base'], 1.0)),
    iridescence: clamp01(readLayerNumber(spec.iridescence, ['base', 'amount'], 0)),
    iridescenceIOR: clampPbrIor(readLayerNumber(spec.iridescenceIOR, ['base', 'value'], 1.3)),
    anisotropy: clamp01(readLayerNumber(spec.anisotropy, ['base', 'amount'], 0)),
    anisotropyRotation: readLayerNumber(spec.anisotropy, ['rotation'], 0),
    specularIntensity: clampPbrF0(readLayerNumber(spec.specularF0 ?? spec.f0 ?? spec.specularIntensity, ['base', 'value'], 1.0)),
    specularColor: new THREE.Color(typeof spec.specularColor === 'string' ? spec.specularColor : '#ffffff'),
    emissive: new THREE.Color(typeof spec.emissive === 'string' ? spec.emissive : '#000000'),
    emissiveIntensity: Math.max(0, readLayerNumber(spec.emissiveIntensity, ['base'], 1.0)),
    opacity: clamp01(readLayerNumber(spec.opacity, ['base'], 1)),
    transparent: readLayerNumber(spec.transmission, ['base', 'amount'], 0) > 0 || readLayerNumber(spec.opacity, ['base'], 1) < 1,
    alphaTest: Math.max(0, readLayerNumber(spec.alpha, ['cutoff', 'alphaTest'], 0)),
    wireframe: options.wireframe ?? false,
    side: spec.doubleSided === true ? THREE.DoubleSide : THREE.FrontSide,
    flatShading: spec.flatShading === true,
  });
  if (textures) {
    material.map = textures.albedo;
    material.roughnessMap = textures.roughness;
    material.normalMap = textures.normal;
    material.normalScale.setScalar(Math.max(0.05, readLayerNumber(spec.normal, ['strength', 'amplitude'], 0.35)));
    material.aoMap = textures.ao;
    material.aoMap.channel = 0;
    material.aoMapIntensity = readLayerNumber(spec.ambientOcclusion, ['cavityStrength', 'strength'], 0.35);
    const denseMesh = denseComponent || spec.denseMesh === true || spec.geometryDensity === 'dense' || spec.topologyClass === 'dense';
    const bumpScale = Math.max(0, readLayerNumber(spec.bump, ['amplitude', 'strength'], 0));
    const effectiveBumpScale = denseMesh ? Math.max(0.05, bumpScale) : bumpScale;
    if (effectiveBumpScale > 0) {
      material.bumpMap = textures.height;
      material.bumpScale = effectiveBumpScale;
    }
    const displacementScale = Math.max(0, readLayerNumber(spec.displacement, ['amplitude', 'strength'], 0));
    const effectiveDisplacementScale = denseMesh ? Math.max(0.005, displacementScale) : displacementScale;
    if (effectiveDisplacementScale > 0) {
      material.displacementMap = textures.height;
      material.displacementScale = effectiveDisplacementScale;
      material.displacementBias = -effectiveDisplacementScale * 0.5;
    }
  }
  material.envMapIntensity = readLayerNumber(spec, ['envMapIntensity'], 0.8);
  material.userData.sculptMaterial = spec;
  material.userData.proceduralMapsIndependent = true;
  material.userData.pbrConstraints = { albedoRange: [30, 240], binaryMetalness: true, f0Range: [0.02, 1], iorRange: [1, 2.5] };
  material.userData.pbrTextureSource = textures?.source ?? 'flat-fallback';
  material.userData.referencePbr = spec.referencePbr ?? null;
  material.userData.referenceMaterialId = spec.referenceMaterialId ?? spec.materialReference?.profileId ?? null;
  material.userData.materialEvidence = spec.materialEvidence ?? null;
  material.userData.validationViews = spec.materialReference?.validationViews ?? [];
  material.needsUpdate = true;
  return material;
}

type AttachmentEndpoint = {
  start: THREE.Vector3;
  midpoint: THREE.Vector3;
  quaternion: THREE.Quaternion;
  length: number;
  baseRadius: number;
  endRadius: number;
};

function readVector3(value: unknown, fallback: [number, number, number]): THREE.Vector3 {
  if (Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === 'number')) {
    return new THREE.Vector3(value[0], value[1], value[2]);
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function makeAttachmentEndpoint(attachment: unknown): AttachmentEndpoint | null {
  if (!attachment || typeof attachment !== 'object') return null;
  const record = attachment as Record<string, unknown>;
  const start = readVector3(record.localStart, [0, 0, 0]);
  const end = readVector3(record.localEnd, [0, 1, 0]);
  const delta = end.clone().sub(start);
  const length = delta.length();
  if (length <= 0.0001) return null;
  const direction = delta.clone().normalize();
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const baseRadius = Math.max(0.005, readNumber(record.baseRadius, 0.06));
  const endRadius = Math.max(0.003, readNumber(record.endRadius, baseRadius * 0.55));
  return {
    start,
    midpoint: delta.multiplyScalar(0.5),
    quaternion,
    length,
    baseRadius,
    endRadius,
  };
}

// Generated from ObjectSculptSpec target: Soccer Player
// Sculpt build pass: structural-pass
// This factory is intentionally pass-gated. Finish browser screenshot review before unlocking deeper passes.
export function createSoccerPlayerModel(options: ProceduralModelOptions = {}): THREE.Group {
  const root = new THREE.Group();
  root.name = "Soccer Player";
  root.userData.reconstructionEvidence = {"itemFamily": null, "subtype": null, "componentAdapter": null, "route": null, "exactnessTier": null, "referenceCamera": {"solved": false, "fovDegrees": 40, "aspect": 1, "orientation": {"yaw": 0, "pitch": 0, "roll": 0}, "positionHint": [0, 0, 3], "note": "For likeness work, solve the reference camera (forge/stage1_intake/solve_camera_pose.py) so the review render aligns with the photo and the reference can be projected. Confirm by overlay review."}, "approximationNotes": []};
  root.userData.materialPipeline = {"schemaVersion": 1, "status": "proceed", "registry": "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json", "analysisArtifact": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-analysis.json", "targetThreshold": 0.7, "unresolvedNotObservedMaterials": [], "regions": [{"componentId": "hair", "regionId": "hair", "specMaterialId": "hair", "profileId": "hair.human.code-only", "status": "proceed"}, {"componentId": "torso", "regionId": "shirt", "specMaterialId": "shirt", "profileId": "fabric.woven-matte.code-only", "status": "proceed"}, {"componentId": "thigh-l", "regionId": "pants", "specMaterialId": "pants", "profileId": "fabric.woven-matte", "status": "proceed"}, {"componentId": "hand-l", "regionId": "skin", "specMaterialId": "skin", "profileId": "skin.human", "status": "proceed"}, {"componentId": "foot-l", "regionId": "shoes", "specMaterialId": "shoes", "profileId": "rubber.matte", "status": "proceed"}], "controlledViewsRequired": ["albedo-unlit", "grazing", "neutral-studio", "reference-beauty"]};
  root.userData.materialReferenceRegistry = "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json";

  const materialMap: Record<string, THREE.Material> = {};
  materialMap["skin"] = createSculptMaterial(
    "skin",
    {"id": "skin", "name": "skin material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#f2c9a4", "color": "#f2c9a4", "albedo": {"dominant": "#f2c9a4", "secondary": ["#dfa678"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#f2c9a4", "#dfa678"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.52, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\03-skin.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.859, "estimatedFidelity": 0.859, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-03-skin\\skin_albedo.png", "url": "skin_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-03-skin\\skin_roughness.png", "url": "skin_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-03-skin\\skin_height.png", "url": "skin_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-03-skin\\skin_normal.png", "url": "skin_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-03-skin\\skin_ao.png", "url": "skin_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 28, "sourceHeight": 26, "mapSize": 512, "cropBBoxPixels": {"x": 0, "y": 0, "width": 28, "height": 26}, "mask": {"backgroundColor": "#61701D", "backgroundNoise": 95.294, "transparentPixelFraction": 0, "foregroundCoverage": 0.7981}, "mapStats": {"valueRange": 0.279, "heightP90Gradient": 0.0401, "roughnessBase": 0.682, "roughnessVariation": 0.053, "normalStrength": 0.203, "blurRadius": 10}, "palette": ["#616F1A", "#626E1F", "#646C35", "#211D18", "#828562"]}, "warnings": ["single-image inverse rendering cannot prove true physical PBR; confidence is capped"]}, "referenceMaterialId": "skin.human", "materialFamily": "skin", "materialSubtype": "human", "materialFinish": "natural", "materialReference": {"registry": "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json", "profileId": "skin.human", "method": "family-subtype-finish", "confidence": 0.859, "sourceRefs": ["three.mesh-physical", "three.mesh-standard", "nvidia.faceworks", "activision.separable-sss", "mit.material-recognition"], "requiredMaps": ["map", "roughnessMap", "normalMap"], "optionalMaps": ["aoMap"], "validationViews": ["albedo-unlit", "neutral-studio", "grazing", "reference-beauty"]}, "clearcoat": {"base": 0.12, "variation": 0}, "clearcoatRoughness": {"base": 0.35, "variation": 0}, "ior": {"base": 1.4, "variation": 0}, "textureAnalysis": {"finishClass": "painted-metal", "recipe": {"metalness": 0, "roughness": 0.5, "clearcoat": 1, "clearcoatRoughness": 0.05, "transmission": 0, "ior": 1.5, "envMapIntensity": 1, "anisotropy": 0, "procedural": "flat-clearcoat"}, "palette": ["#657221", "#68732E", "#6E763A", "#696E3F", "#777B55"], "paletteHueRisk": [], "gradientAxis": "vertical", "stats": {"meanLum": 102.3, "meanSaturation": 0.557, "gradientStrength": 0.203, "mottle": 0.006, "streakRatio": 0.72, "hueSpread": 0.014, "specularFraction": 0}}, "materialEvidence": {"componentId": "hand-l", "regionId": "skin", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\03-skin.png", "bbox": {"x": 800, "y": 573, "width": 28, "height": 26}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0004}, "observations": ["chromatic base-colour response", "strong image-space gradient; verify it is material pattern, not lighting", "single-image PBR inference requires controlled render validation"], "hypothesis": {"componentId": "hand-l", "regionId": "skin", "materialId": null, "family": "skin", "subtype": "human", "finish": "natural", "aliases": [], "confidence": 0.859, "source": "vision"}, "alternatives": []}},
    options
  );
  materialMap["hair"] = createSculptMaterial(
    "hair",
    {"id": "hair", "name": "hair material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#8a3324", "color": "#8a3324", "albedo": {"dominant": "#8a3324", "secondary": ["#5f2015"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#8a3324", "#5f2015"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.38, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\00-hair.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.785, "estimatedFidelity": 0.785, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-00-hair\\hair_albedo.png", "url": "hair_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-00-hair\\hair_roughness.png", "url": "hair_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-00-hair\\hair_height.png", "url": "hair_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-00-hair\\hair_normal.png", "url": "hair_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-00-hair\\hair_ao.png", "url": "hair_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 54, "sourceHeight": 40, "mapSize": 512, "cropBBoxPixels": {"x": 0, "y": 0, "width": 54, "height": 40}, "mask": {"backgroundColor": "#586619", "backgroundNoise": 20.518, "transparentPixelFraction": 0, "foregroundCoverage": 1}, "mapStats": {"valueRange": 0.3015, "heightP90Gradient": 0.03181, "roughnessBase": 0.694, "roughnessVariation": 0.061, "normalStrength": 0.194, "blurRadius": 10}, "palette": ["#546119", "#531A0D", "#79241B", "#677322", "#634C25"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak", "single-image inverse rendering cannot prove true physical PBR; confidence is capped"]}, "referenceMaterialId": "hair.human.code-only", "materialFamily": "hair", "materialSubtype": "human-code-only", "materialFinish": "strand-directional", "materialReference": {"registry": "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json", "profileId": "hair.human.code-only", "method": "family-subtype-finish", "confidence": 0.785, "sourceRefs": ["three.mesh-physical", "pbrt.hair"], "requiredMaps": [], "optionalMaps": [], "validationViews": ["neutral-studio", "grazing", "reference-beauty"]}, "anisotropy": {"base": 0.8, "variation": 0}, "sheen": {"base": 0.6, "variation": 0}, "sheenRoughness": {"base": 0.3, "variation": 0}, "ior": {"base": 1.55, "variation": 0}, "textureAnalysis": {"finishClass": "painted-metal", "recipe": {"metalness": 0, "roughness": 0.5, "clearcoat": 1, "clearcoatRoughness": 0.05, "transmission": 0, "ior": 1.5, "envMapIntensity": 1, "anisotropy": 0, "procedural": "flat-clearcoat"}, "palette": ["#56631A", "#57651B", "#5E4819", "#642D13", "#582A14"], "paletteHueRisk": [], "gradientAxis": "vertical", "stats": {"meanLum": 72.4, "meanSaturation": 0.765, "gradientStrength": 0.148, "mottle": 0.009, "streakRatio": 1.17, "hueSpread": 0.135, "specularFraction": 0}}, "materialEvidence": {"componentId": "hair", "regionId": "hair", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\00-hair.png", "bbox": {"x": 836, "y": 486, "width": 54, "height": 40}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.001}, "observations": ["chromatic base-colour response", "single-image PBR inference requires controlled render validation"], "hypothesis": {"componentId": "hair", "regionId": "hair", "materialId": null, "family": "hair", "subtype": "human-code-only", "finish": "strand-directional", "aliases": [], "confidence": 0.785, "source": "vision"}, "alternatives": []}},
    options
  );
  materialMap["shirt"] = createSculptMaterial(
    "shirt",
    {"id": "shirt", "name": "shirt material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#d3d5da", "color": "#d3d5da", "albedo": {"dominant": "#d3d5da", "secondary": ["#9a9aa4"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#d3d5da", "#9a9aa4"], "pattern": "checkerboard", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.9, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [{"id": "checker-pattern", "kind": "decal", "description": "grey-white 4x4 checkerboard canvas texture repeating over torso lathe and capsule sleeves", "roughness": 0.85, "appliesTo": ["torso", "upper-arm-l", "upper-arm-r", "forearm-l", "forearm-r"]}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\01-shirt.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.86, "estimatedFidelity": 0.86, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-01-shirt\\shirt_albedo.png", "url": "shirt_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-01-shirt\\shirt_roughness.png", "url": "shirt_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-01-shirt\\shirt_height.png", "url": "shirt_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-01-shirt\\shirt_normal.png", "url": "shirt_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-01-shirt\\shirt_ao.png", "url": "shirt_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 80, "sourceHeight": 56, "mapSize": 512, "cropBBoxPixels": {"x": 0, "y": 0, "width": 80, "height": 56}, "mask": {"backgroundColor": "#7D6D77", "backgroundNoise": 89.504, "transparentPixelFraction": 0, "foregroundCoverage": 0.3248}, "mapStats": {"valueRange": 0.5045, "heightP90Gradient": 0.05449, "roughnessBase": 0.682, "roughnessVariation": 0.094, "normalStrength": 0.22, "blurRadius": 10}, "palette": ["#9F9082", "#626D1F", "#281B15", "#64643A", "#7D7361"]}, "warnings": ["single-image inverse rendering cannot prove true physical PBR; confidence is capped"]}, "referenceMaterialId": "fabric.woven-matte.code-only", "materialFamily": "fabric", "materialSubtype": "woven-code-only", "materialFinish": "matte", "materialReference": {"registry": "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json", "profileId": "fabric.woven-matte.code-only", "method": "family-subtype-finish", "confidence": 0.86, "sourceRefs": ["three.mesh-physical", "khronos.sheen"], "requiredMaps": [], "optionalMaps": [], "validationViews": ["albedo-unlit", "neutral-studio", "grazing", "reference-beauty"]}, "sheen": {"base": 0.7, "variation": 0}, "sheenRoughness": {"base": 0.85, "variation": 0}, "ior": {"base": 1.5, "variation": 0}, "textureAnalysis": {"finishClass": "painted-metal", "recipe": {"metalness": 0, "roughness": 0.5, "clearcoat": 1, "clearcoatRoughness": 0.05, "transmission": 0, "ior": 1.5, "envMapIntensity": 1, "anisotropy": 0, "procedural": "flat-clearcoat"}, "palette": ["#74655E", "#676244", "#92877E", "#998B85", "#8D8275"], "paletteHueRisk": [], "gradientAxis": "vertical", "stats": {"meanLum": 131.5, "meanSaturation": 0.211, "gradientStrength": 0.265, "mottle": 0.029, "streakRatio": 1.03, "hueSpread": 0.093, "specularFraction": 0}}, "materialEvidence": {"componentId": "torso", "regionId": "shirt", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\01-shirt.png", "bbox": {"x": 820, "y": 543, "width": 80, "height": 56}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0022}, "observations": ["chromatic base-colour response", "strong image-space gradient; verify it is material pattern, not lighting", "single-image PBR inference requires controlled render validation"], "hypothesis": {"componentId": "torso", "regionId": "shirt", "materialId": null, "family": "fabric", "subtype": "woven-code-only", "finish": "matte", "aliases": [], "confidence": 0.86, "source": "vision"}, "alternatives": []}},
    options
  );
  materialMap["pants"] = createSculptMaterial(
    "pants",
    {"id": "pants", "name": "pants material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#26262e", "color": "#26262e", "albedo": {"dominant": "#26262e", "secondary": ["#17171d"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#26262e", "#17171d"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.85, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0.08, "cavityBias": 0.6, "color": "#17171d"}, "localOverrides": [{"id": "knee-crease-shading", "kind": "groove", "description": "soft AO crease shading at knee spheres", "roughness": 0.95, "appliesTo": ["knee-l", "knee-r"]}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\02-pants.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.86, "estimatedFidelity": 0.86, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-02-pants\\pants_albedo.png", "url": "pants_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-02-pants\\pants_roughness.png", "url": "pants_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-02-pants\\pants_height.png", "url": "pants_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-02-pants\\pants_normal.png", "url": "pants_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-02-pants\\pants_ao.png", "url": "pants_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 54, "sourceHeight": 44, "mapSize": 512, "cropBBoxPixels": {"x": 0, "y": 0, "width": 54, "height": 44}, "mask": {"backgroundColor": "#68683C", "backgroundNoise": 87.744, "transparentPixelFraction": 0, "foregroundCoverage": 0.6949}, "mapStats": {"valueRange": 0.4244, "heightP90Gradient": 0.05076, "roughnessBase": 0.692, "roughnessVariation": 0.094, "normalStrength": 0.216, "blurRadius": 10}, "palette": ["#5A621D", "#312622", "#998C7A", "#5A5838", "#7C7857"]}, "warnings": ["single-image inverse rendering cannot prove true physical PBR; confidence is capped"]}, "referenceMaterialId": "fabric.woven-matte", "materialFamily": "fabric", "materialSubtype": "woven", "materialFinish": "matte", "materialReference": {"registry": "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json", "profileId": "fabric.woven-matte", "method": "family-subtype-finish", "confidence": 0.86, "sourceRefs": ["three.mesh-physical", "three.texture", "khronos.sheen", "mit.material-recognition"], "requiredMaps": ["map", "roughnessMap", "normalMap"], "optionalMaps": ["sheenColorMap", "sheenRoughnessMap", "aoMap"], "validationViews": ["albedo-unlit", "neutral-studio", "grazing", "reference-beauty"]}, "sheen": {"base": 0.65, "variation": 0}, "sheenRoughness": {"base": 0.75, "variation": 0}, "textureAnalysis": {"finishClass": "painted-metal", "recipe": {"metalness": 0, "roughness": 0.5, "clearcoat": 1, "clearcoatRoughness": 0.05, "transmission": 0, "ior": 1.5, "envMapIntensity": 1, "anisotropy": 0, "procedural": "flat-clearcoat"}, "palette": ["#8D806F", "#827C59", "#4D4D2A", "#5B5740", "#615D41"], "paletteHueRisk": [], "gradientAxis": "vertical", "stats": {"meanLum": 100.5, "meanSaturation": 0.359, "gradientStrength": 0.249, "mottle": 0.029, "streakRatio": 1.49, "hueSpread": 0.065, "specularFraction": 0}}, "materialEvidence": {"componentId": "thigh-l", "regionId": "pants", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\02-pants.png", "bbox": {"x": 836, "y": 596, "width": 54, "height": 44}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0012}, "observations": ["chromatic base-colour response", "strong image-space gradient; verify it is material pattern, not lighting", "single-image PBR inference requires controlled render validation"], "hypothesis": {"componentId": "thigh-l", "regionId": "pants", "materialId": null, "family": "fabric", "subtype": "woven", "finish": "matte", "aliases": [], "confidence": 0.86, "source": "vision"}, "alternatives": []}},
    options
  );
  materialMap["shoes"] = createSculptMaterial(
    "shoes",
    {"id": "shoes", "name": "shoes material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#2e2e36", "color": "#2e2e36", "albedo": {"dominant": "#2e2e36", "secondary": ["#1d1d24"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#2e2e36", "#1d1d24"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.88, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0.15, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [{"id": "pale-sole-stripe", "kind": "linework", "description": "pale sole band under shoe capsule", "roughness": 0.5, "appliesTo": ["foot-l", "foot-r"]}], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\04-shoes.png", "extractor": "stage1_intake/extract_pbr_evidence.py", "method": "single-image pixel evidence with de-lighting estimate; not photogrammetry", "usable": true, "verdict": "pass", "confidence": 0.8, "estimatedFidelity": 0.8, "targetThreshold": 0.7, "hardLimit": "A single image cannot uniquely recover true albedo/roughness/normal/AO; maps are reference-derived estimates.", "maps": {"albedo": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-04-shoes\\shoes_albedo.png", "url": "shoes_albedo.png", "channel": "albedo", "source": "reference-pixel-extraction"}, "roughness": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-04-shoes\\shoes_roughness.png", "url": "shoes_roughness.png", "channel": "roughness", "source": "reference-pixel-extraction"}, "height": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-04-shoes\\shoes_height.png", "url": "shoes_height.png", "channel": "height", "source": "reference-pixel-extraction"}, "normal": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-04-shoes\\shoes_normal.png", "url": "shoes_normal.png", "channel": "normal", "source": "reference-pixel-extraction"}, "ao": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\pbr-04-shoes\\shoes_ao.png", "url": "shoes_ao.png", "channel": "ao", "source": "reference-pixel-extraction"}}, "diagnostics": {"sourceWidth": 42, "sourceHeight": 24, "mapSize": 512, "cropBBoxPixels": {"x": 0, "y": 0, "width": 42, "height": 24}, "mask": {"backgroundColor": "#57631A", "backgroundNoise": 26.344, "transparentPixelFraction": 0, "foregroundCoverage": 0.9563}, "mapStats": {"valueRange": 0.3641, "heightP90Gradient": 0.06985, "roughnessBase": 0.699, "roughnessVariation": 0.126, "normalStrength": 0.238, "blurRadius": 10}, "palette": ["#565F17", "#56572C", "#736A61", "#998F85", "#3C301E"]}, "warnings": ["image is not clearly isolated from background; using most pixels as material evidence", "object/background separation is weak", "single-image inverse rendering cannot prove true physical PBR; confidence is capped"]}, "referenceMaterialId": "rubber.matte", "materialFamily": "rubber", "materialSubtype": "generic-elastomer", "materialFinish": "matte", "materialReference": {"registry": "C:\\Users\\prabhat\\.img2threejs\\releases\\0c0c49bc168e648dbaf9c8c080474de0b3a941b6\\img2threejs\\docs\\materials\\material-reference.json", "profileId": "rubber.matte", "method": "family-subtype-finish", "confidence": 0.8, "sourceRefs": ["three.mesh-standard", "adobe.pbr-guide-1", "google.filament-pbr", "mit.material-recognition"], "requiredMaps": ["map", "roughnessMap", "normalMap"], "optionalMaps": ["aoMap"], "validationViews": ["albedo-unlit", "neutral-studio", "grazing", "reference-beauty"]}, "ior": {"base": 1.48, "variation": 0}, "textureAnalysis": {"finishClass": "painted-metal", "recipe": {"metalness": 0, "roughness": 0.5, "clearcoat": 1, "clearcoatRoughness": 0.05, "transmission": 0, "ior": 1.5, "envMapIntensity": 1, "anisotropy": 0, "procedural": "flat-clearcoat"}, "palette": ["#596415", "#5A5B33", "#716955", "#6C6A42", "#44461C"], "paletteHueRisk": [], "gradientAxis": "horizontal", "stats": {"meanLum": 92.4, "meanSaturation": 0.481, "gradientStrength": 0.177, "mottle": 0.027, "streakRatio": 1.95, "hueSpread": 0.021, "specularFraction": 0}}, "materialEvidence": {"componentId": "foot-l", "regionId": "shoes", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\04-shoes.png", "bbox": {"x": 840, "y": 633, "width": 42, "height": 24}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0005}, "observations": ["chromatic base-colour response", "directional surface frequency", "single-image PBR inference requires controlled render validation"], "hypothesis": {"componentId": "foot-l", "regionId": "shoes", "materialId": null, "family": "rubber", "subtype": "generic-elastomer", "finish": "matte", "aliases": [], "confidence": 0.8, "source": "vision"}, "alternatives": []}},
    options
  );
  materialMap["eye"] = createSculptMaterial(
    "eye",
    {"id": "eye", "name": "eye material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#1d1626", "color": "#1d1626", "albedo": {"dominant": "#1d1626", "secondary": ["#3a2f4d"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#1d1626", "#3a2f4d"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.25, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": ".img2threejs/ref-player.png", "extractor": "agent zone sampling (detail-inventory crops)", "method": "median zone color + material-class roughness prior; cel finish, not photoreal extraction", "verdict": "usable for stylized cel build", "hardLimit": "single rear three-quarter view; face/front colors canon-inferred", "usable": true, "confidence": 0.78, "estimatedFidelity": 0.7, "targetThreshold": 0.7, "maps": {"albedo": {"path": ".img2threejs/materials/eye-albedo.png", "channel": "albedo"}, "roughness": {"path": ".img2threejs/materials/eye-roughness.png", "channel": "roughness"}, "height": {"path": ".img2threejs/materials/eye-height.png", "channel": "height"}, "normal": {"path": ".img2threejs/materials/eye-normal.png", "channel": "normal"}, "ao": {"path": ".img2threejs/materials/eye-ao.png", "channel": "ao"}}}},
    options
  );
  materialMap["lips"] = createSculptMaterial(
    "lips",
    {"id": "lips", "name": "lips material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#b85c4a", "color": "#b85c4a", "albedo": {"dominant": "#b85c4a", "secondary": ["#8f4234"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#b85c4a", "#8f4234"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 0.55, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "referencePbr": {"version": "1.0", "sourceImage": ".img2threejs/ref-player.png", "extractor": "agent zone sampling (detail-inventory crops)", "method": "median zone color + material-class roughness prior; cel finish, not photoreal extraction", "verdict": "usable for stylized cel build", "hardLimit": "single rear three-quarter view; face/front colors canon-inferred", "usable": true, "confidence": 0.78, "estimatedFidelity": 0.7, "targetThreshold": 0.7, "maps": {"albedo": {"path": ".img2threejs/materials/lips-albedo.png", "channel": "albedo"}, "roughness": {"path": ".img2threejs/materials/lips-roughness.png", "channel": "roughness"}, "height": {"path": ".img2threejs/materials/lips-height.png", "channel": "height"}, "normal": {"path": ".img2threejs/materials/lips-normal.png", "channel": "normal"}, "ao": {"path": ".img2threejs/materials/lips-ao.png", "channel": "ao"}}}},
    options
  );
  materialMap["hidden"] = createSculptMaterial(
    "hidden",
    {"id": "hidden", "name": "hidden material", "type": "standard", "shaderModel": "MeshStandardMaterial / PBR approximation", "baseColor": "#000000", "color": "#000000", "albedo": {"dominant": "#000000", "secondary": ["#000000"], "samplingNotes": "Zone-sampled from reference detail crops; cel-banded finish in game build."}, "colorVariation": {"palette": ["#000000", "#000000"], "pattern": "flat", "amplitude": 0.06, "heightCorrelation": 0.1}, "textureResolution": 1024, "textureProjection": {"mode": "uv", "repeat": [2, 2], "anisotropy": 8, "texelDensityIntent": "Preserve stable world/object-scale detail; do not stretch micro detail with component scale."}, "surfaceFrequencyBands": [{"id": "macro", "frequency": 2, "amplitude": 0.42, "role": "broad color and height breakup"}, {"id": "meso", "frequency": 12, "amplitude": 0.22, "role": "ridges, pores, grain, dents, or equivalent visible relief"}, {"id": "micro", "frequency": 56, "amplitude": 0.08, "role": "highlight breakup visible under grazing light"}], "roughness": {"base": 1, "variation": 0.12, "map": "independent-procedural-field", "localResponse": "cel spec band driven by roughness"}, "metalness": {"base": 0, "variation": 0}, "normal": {"pattern": "derived-from-independent-height-field", "strength": 0.35, "scale": 24, "space": "tangent"}, "bump": {"pattern": "none", "amplitude": 0, "scale": 1}, "displacement": {"pattern": "none", "amplitude": 0, "scale": 1, "silhouetteAffects": false}, "ambientOcclusion": {"cavityStrength": 0.25, "contactShadowBias": 0.35, "notes": "Darken creases, seams, intersections, and recessed local features."}, "wear": {"edgeWear": 0, "scratches": [], "chips": []}, "dirt": {"amount": 0, "cavityBias": 0, "color": "#2F2A22"}, "localOverrides": [], "shaderNotes": ["Prefer MeshPhysicalMaterial when clearcoat, sheen, transmission, or thin-surface response is observed; otherwise use MeshStandardMaterial-compatible PBR channels.", "Generate albedo, roughness, height/normal, and AO independently; never alias albedo into roughness.", "Use normal/bump/displacement only when they map to observed surface relief.", "Use displacement geometry when the observed relief changes the close-up silhouette; texture-only relief is insufficient there."], "notes": "Replace with image-derived color, roughness, noise, and edge-wear notes.", "opacity": {"base": 0}, "referencePbr": {"version": "1.0", "sourceImage": ".img2threejs/ref-player.png", "extractor": "agent zone sampling (detail-inventory crops)", "method": "median zone color + material-class roughness prior; cel finish, not photoreal extraction", "verdict": "usable for stylized cel build", "hardLimit": "single rear three-quarter view; face/front colors canon-inferred", "usable": true, "confidence": 0.78, "estimatedFidelity": 0.7, "targetThreshold": 0.7, "maps": {"albedo": {"path": ".img2threejs/materials/hidden-albedo.png", "channel": "albedo"}, "roughness": {"path": ".img2threejs/materials/hidden-roughness.png", "channel": "roughness"}, "height": {"path": ".img2threejs/materials/hidden-height.png", "channel": "height"}, "normal": {"path": ".img2threejs/materials/hidden-normal.png", "channel": "normal"}, "ao": {"path": ".img2threejs/materials/hidden-ao.png", "channel": "ao"}}}},
    options
  );

  const nodes: Record<string, THREE.Object3D> = { root };
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  const endpoint_root_0 = makeAttachmentEndpoint(null);
  const node_root_0 = new THREE.Group();
  node_root_0.name = "Character root__pivot";
  node_root_0.scale.set(1, 1, 1);
  if (endpoint_root_0) {
    node_root_0.position.copy(endpoint_root_0.start);
    node_root_0.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_root_0.position.set(0.0, 0.0, 0.0);
    node_root_0.rotation.set(0.0, 0.0, 0.0);
  }
  node_root_0.userData.sculptComponent = {"id": "root", "name": "Character root", "level": "macro", "role": "body", "importance": 0.95, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Character root is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.052, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": null, "attachment": null, "dimensions": {"width": 0.01, "height": 0.01, "depth": 0.01, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.01, 0.01, 0.01]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hidden"}}, "material": "hidden", "materialLayers": ["hidden"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(0, 0, 0, 1.0)", "secondaryAlbedo": "rgba(0, 0, 0, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.5, "evidenceRefs": ["detail-inventory"]}};
  node_root_0.userData.actionProfile = {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hidden"}};
  (nodes["root"] ?? root).add(node_root_0);
  nodes["root"] = node_root_0;
  const mesh_root_0Geometry = endpoint_root_0
    ? new THREE.CylinderGeometry(endpoint_root_0.endRadius, endpoint_root_0.baseRadius, endpoint_root_0.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_root_0) {
    mesh_root_0Geometry.scale(0.01, 0.01, 0.01);
  }
  const mesh_root_0 = new THREE.Mesh(
    mesh_root_0Geometry,
    materialMap["hidden"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_root_0.name = "Character root";
  if (endpoint_root_0) {
    mesh_root_0.position.copy(endpoint_root_0.midpoint);
    mesh_root_0.quaternion.copy(endpoint_root_0.quaternion);
  }
  mesh_root_0.castShadow = options.castShadow ?? true;
  mesh_root_0.receiveShadow = options.receiveShadow ?? true;
  mesh_root_0.userData.sculptComponent = {"id": "root", "name": "Character root", "level": "macro", "role": "body", "importance": 0.95, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Character root is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.052, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": null, "attachment": null, "dimensions": {"width": 0.01, "height": 0.01, "depth": 0.01, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.01, 0.01, 0.01]}, "actionProfile": {"animationRole": "root", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "root", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hidden"}}, "material": "hidden", "materialLayers": ["hidden"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(0, 0, 0, 1.0)", "secondaryAlbedo": "rgba(0, 0, 0, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.5, "evidenceRefs": ["detail-inventory"]}};
  node_root_0.add(mesh_root_0);
  meshes["root"] = mesh_root_0;
  colliders["root"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["root"] ??= [];
  destructionGroups["root"].push(node_root_0);

  const endpoint_pelvis_1 = makeAttachmentEndpoint(null);
  const node_pelvis_1 = new THREE.Group();
  node_pelvis_1.name = "Pelvis (trousers)__pivot";
  node_pelvis_1.scale.set(1, 1, 1);
  if (endpoint_pelvis_1) {
    node_pelvis_1.position.copy(endpoint_pelvis_1.start);
    node_pelvis_1.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_pelvis_1.position.set(0.0, 0.94, 0.0);
    node_pelvis_1.rotation.set(0.0, 0.0, 0.0);
  }
  node_pelvis_1.userData.sculptComponent = {"id": "pelvis", "name": "Pelvis (trousers)", "level": "macro", "role": "body", "importance": 0.95, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Pelvis (trousers) is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.04, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "root", "attachment": null, "dimensions": {"width": 0.34, "height": 0.2, "depth": 0.24, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.94, 0], "rotation": [0, 0, 0], "scale": [0.34, 0.2, 0.24]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pelvis", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["trouser-waistband"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_pelvis_1.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pelvis", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["root"] ?? root).add(node_pelvis_1);
  nodes["pelvis"] = node_pelvis_1;
  const mesh_pelvis_1Geometry = endpoint_pelvis_1
    ? new THREE.CylinderGeometry(endpoint_pelvis_1.endRadius, endpoint_pelvis_1.baseRadius, endpoint_pelvis_1.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_pelvis_1) {
    mesh_pelvis_1Geometry.scale(0.34, 0.2, 0.24);
  }
  const mesh_pelvis_1 = new THREE.SkinnedMesh(
    mesh_pelvis_1Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_pelvis_1.name = "Pelvis (trousers)";
  if (endpoint_pelvis_1) {
    mesh_pelvis_1.position.copy(endpoint_pelvis_1.midpoint);
    mesh_pelvis_1.quaternion.copy(endpoint_pelvis_1.quaternion);
  }
  mesh_pelvis_1.castShadow = options.castShadow ?? true;
  mesh_pelvis_1.receiveShadow = options.receiveShadow ?? true;
  mesh_pelvis_1.userData.sculptComponent = {"id": "pelvis", "name": "Pelvis (trousers)", "level": "macro", "role": "body", "importance": 0.95, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Pelvis (trousers) is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.04, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "root", "attachment": null, "dimensions": {"width": 0.34, "height": 0.2, "depth": 0.24, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.94, 0], "rotation": [0, 0, 0], "scale": [0.34, 0.2, 0.24]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "pelvis", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["trouser-waistband"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_pelvis_1.add(mesh_pelvis_1);
  meshes["pelvis"] = mesh_pelvis_1;
  colliders["pelvis"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["pelvis"] ??= [];
  destructionGroups["pelvis"].push(node_pelvis_1);

  const attachment_torso_2 = {"parentSocket": "pelvis-socket", "localStart": [0, 0.3, 0], "localEnd": [0, 0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.145, "endRadius": 0.145, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_torso_2 = makeAttachmentEndpoint(attachment_torso_2);
  const node_torso_2 = new THREE.Group();
  node_torso_2.name = "Torso (checker top)__pivot";
  node_torso_2.scale.set(1, 1, 1);
  if (endpoint_torso_2) {
    node_torso_2.position.copy(endpoint_torso_2.start);
    node_torso_2.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_torso_2.position.set(0.0, 0.3, 0.0);
    node_torso_2.rotation.set(0.0, 0.0, 0.0);
  }
  node_torso_2.userData.sculptComponent = {"id": "torso", "name": "Torso (checker top)", "level": "macro", "role": "shell", "importance": 0.95, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Torso (checker top) is a discrete lathe volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule torso, flattened in z (waist-to-shoulder mass)", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.058, "segments": 2}, "deformationStack": [{"type": "taper", "axis": "y", "note": "profile waist 0.155 to chest 0.19 to shoulder 0.165 to neck 0.06"}], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "pelvis", "attachment": {"parentSocket": "pelvis-socket", "localStart": [0, 0.3, 0], "localEnd": [0, 0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.145, "endRadius": 0.145, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.4, "height": 0.62, "depth": 0.29, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.3, 0], "rotation": [0, 0, 0], "scale": [0.4, 0.62, 0.29]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "torso", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "torso-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-pattern", "dark-collar-line"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "shirt"}, "materialRegions": [{"regionId": "shirt", "materialId": "shirt", "profileId": "fabric.woven-matte.code-only", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\01-shirt.png", "bbox": {"x": 820, "y": 543, "width": 80, "height": 56}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0022}}]};
  node_torso_2.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "torso", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["pelvis"] ?? root).add(node_torso_2);
  nodes["torso"] = node_torso_2;
  const mesh_torso_2Geometry = endpoint_torso_2
    ? new THREE.CylinderGeometry(endpoint_torso_2.endRadius, endpoint_torso_2.baseRadius, endpoint_torso_2.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_torso_2) {
    mesh_torso_2Geometry.scale(0.4, 0.62, 0.29);
  }
  const mesh_torso_2 = new THREE.Mesh(
    mesh_torso_2Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_torso_2.name = "Torso (checker top)";
  if (endpoint_torso_2) {
    mesh_torso_2.position.copy(endpoint_torso_2.midpoint);
    mesh_torso_2.quaternion.copy(endpoint_torso_2.quaternion);
  }
  mesh_torso_2.castShadow = options.castShadow ?? true;
  mesh_torso_2.receiveShadow = options.receiveShadow ?? true;
  mesh_torso_2.userData.sculptComponent = {"id": "torso", "name": "Torso (checker top)", "level": "macro", "role": "shell", "importance": 0.95, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Torso (checker top) is a discrete lathe volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule torso, flattened in z (waist-to-shoulder mass)", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.058, "segments": 2}, "deformationStack": [{"type": "taper", "axis": "y", "note": "profile waist 0.155 to chest 0.19 to shoulder 0.165 to neck 0.06"}], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "pelvis", "attachment": {"parentSocket": "pelvis-socket", "localStart": [0, 0.3, 0], "localEnd": [0, 0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.145, "endRadius": 0.145, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.4, "height": 0.62, "depth": 0.29, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.3, 0], "rotation": [0, 0, 0], "scale": [0.4, 0.62, 0.29]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "torso", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "torso-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-pattern", "dark-collar-line"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "shirt"}, "materialRegions": [{"regionId": "shirt", "materialId": "shirt", "profileId": "fabric.woven-matte.code-only", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\01-shirt.png", "bbox": {"x": 820, "y": 543, "width": 80, "height": 56}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0022}}]};
  node_torso_2.add(mesh_torso_2);
  meshes["torso"] = mesh_torso_2;
  colliders["torso"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["torso"] ??= [];
  destructionGroups["torso"].push(node_torso_2);

  const endpoint_collar_3 = makeAttachmentEndpoint(null);
  const node_collar_3 = new THREE.Group();
  node_collar_3.name = "Collar band__pivot";
  node_collar_3.scale.set(1, 1, 1);
  if (endpoint_collar_3) {
    node_collar_3.position.copy(endpoint_collar_3.start);
    node_collar_3.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_collar_3.position.set(0.0, 0.28, 0.0);
    node_collar_3.rotation.set(0.0, 0.0, 0.0);
  }
  node_collar_3.userData.sculptComponent = {"id": "collar", "name": "Collar band", "level": "micro", "role": "trim", "importance": 0.55, "confidence": 0.75, "primitive": "torus", "topologyClass": "assembled-solid", "topologyRationale": "Collar band is a discrete torus volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth torus character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.01, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [0, 0.28, 0], "localEnd": [0, 0.28, 0], "contactType": "socket-overlap", "baseRadius": 0.025, "endRadius": 0.025, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.17, "height": 0.05, "depth": 0.17, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.28, 0], "rotation": [0, 0, 0], "scale": [0.17, 0.05, 0.17]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "collar", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["collar-band"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_collar_3.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "collar", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["torso"] ?? root).add(node_collar_3);
  nodes["collar"] = node_collar_3;
  const mesh_collar_3Geometry = endpoint_collar_3
    ? new THREE.CylinderGeometry(endpoint_collar_3.endRadius, endpoint_collar_3.baseRadius, endpoint_collar_3.length, 32, 12)
    : new THREE.TorusGeometry(0.45, 0.08, 24, 96);
  if (!endpoint_collar_3) {
    mesh_collar_3Geometry.scale(0.17, 0.05, 0.17);
  }
  const mesh_collar_3 = new THREE.Mesh(
    mesh_collar_3Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_collar_3.name = "Collar band";
  if (endpoint_collar_3) {
    mesh_collar_3.position.copy(endpoint_collar_3.midpoint);
    mesh_collar_3.quaternion.copy(endpoint_collar_3.quaternion);
  }
  mesh_collar_3.castShadow = options.castShadow ?? true;
  mesh_collar_3.receiveShadow = options.receiveShadow ?? true;
  mesh_collar_3.userData.sculptComponent = {"id": "collar", "name": "Collar band", "level": "micro", "role": "trim", "importance": 0.55, "confidence": 0.75, "primitive": "torus", "topologyClass": "assembled-solid", "topologyRationale": "Collar band is a discrete torus volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth torus character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.01, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [0, 0.28, 0], "localEnd": [0, 0.28, 0], "contactType": "socket-overlap", "baseRadius": 0.025, "endRadius": 0.025, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.17, "height": 0.05, "depth": 0.17, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.28, 0], "rotation": [0, 0, 0], "scale": [0.17, 0.05, 0.17]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "collar", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["collar-band"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_collar_3.add(mesh_collar_3);
  meshes["collar"] = mesh_collar_3;
  colliders["collar"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["collar"] ??= [];
  destructionGroups["collar"].push(node_collar_3);

  const attachment_neck_4 = {"parentSocket": "torso-socket", "localStart": [0, 0.24, 0], "localEnd": [0, 0.36, 0], "contactType": "socket-overlap", "baseRadius": 0.055, "endRadius": 0.05, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_neck_4 = makeAttachmentEndpoint(attachment_neck_4);
  const node_neck_4 = new THREE.Group();
  node_neck_4.name = "Neck__pivot";
  node_neck_4.scale.set(1, 1, 1);
  if (endpoint_neck_4) {
    node_neck_4.position.copy(endpoint_neck_4.start);
    node_neck_4.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_neck_4.position.set(0.0, 0.24, 0.0);
    node_neck_4.rotation.set(0.0, 0.0, 0.0);
  }
  node_neck_4.userData.sculptComponent = {"id": "neck", "name": "Neck", "level": "meso", "role": "body", "importance": 0.8, "confidence": 0.75, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "Neck is a discrete cylinder volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth cylinder character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.022, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [0, 0.24, 0], "localEnd": [0, 0.36, 0], "contactType": "socket-overlap", "baseRadius": 0.055, "endRadius": 0.05, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.12, "depth": 0.11, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.24, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.12, 0.11]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "neck", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [{"id": "neck-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["neck-skin"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_neck_4.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "neck", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["torso"] ?? root).add(node_neck_4);
  nodes["neck"] = node_neck_4;
  const mesh_neck_4Geometry = endpoint_neck_4
    ? new THREE.CylinderGeometry(endpoint_neck_4.endRadius, endpoint_neck_4.baseRadius, endpoint_neck_4.length, 32, 12)
    : new THREE.CylinderGeometry(0.5, 0.5, 1, 48, 16);
  if (!endpoint_neck_4) {
    mesh_neck_4Geometry.scale(0.11, 0.12, 0.11);
  }
  const mesh_neck_4 = new THREE.SkinnedMesh(
    mesh_neck_4Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_neck_4.name = "Neck";
  if (endpoint_neck_4) {
    mesh_neck_4.position.copy(endpoint_neck_4.midpoint);
    mesh_neck_4.quaternion.copy(endpoint_neck_4.quaternion);
  }
  mesh_neck_4.castShadow = options.castShadow ?? true;
  mesh_neck_4.receiveShadow = options.receiveShadow ?? true;
  mesh_neck_4.userData.sculptComponent = {"id": "neck", "name": "Neck", "level": "meso", "role": "body", "importance": 0.8, "confidence": 0.75, "primitive": "cylinder", "topologyClass": "assembled-solid", "topologyRationale": "Neck is a discrete cylinder volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth cylinder character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.022, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [0, 0.24, 0], "localEnd": [0, 0.36, 0], "contactType": "socket-overlap", "baseRadius": 0.055, "endRadius": 0.05, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.12, "depth": 0.11, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.24, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.12, 0.11]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "neck", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [{"id": "neck-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["neck-skin"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_neck_4.add(mesh_neck_4);
  meshes["neck"] = mesh_neck_4;
  colliders["neck"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["neck"] ??= [];
  destructionGroups["neck"].push(node_neck_4);

  const endpoint_head_5 = makeAttachmentEndpoint(null);
  const node_head_5 = new THREE.Group();
  node_head_5.name = "Head__pivot";
  node_head_5.scale.set(1, 1, 1);
  if (endpoint_head_5) {
    node_head_5.position.copy(endpoint_head_5.start);
    node_head_5.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_head_5.position.set(0.0, 0.18, 0.0);
    node_head_5.rotation.set(0.0, 0.0, 0.0);
  }
  node_head_5.userData.sculptComponent = {"id": "head", "name": "Head", "level": "macro", "role": "body", "importance": 0.95, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Head is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.042, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "neck", "attachment": {"parentSocket": "neck-socket", "localStart": [0, 0.18, 0], "localEnd": [0, 0.18, 0], "contactType": "socket-overlap", "baseRadius": 0.105, "endRadius": 0.105, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.21, "height": 0.26, "depth": 0.22, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.18, 0], "rotation": [0, 0, 0], "scale": [0.21, 0.26, 0.22]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [{"id": "head-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["jaw-chin", "hairline"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_head_5.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["neck"] ?? root).add(node_head_5);
  nodes["head"] = node_head_5;
  const mesh_head_5Geometry = endpoint_head_5
    ? new THREE.CylinderGeometry(endpoint_head_5.endRadius, endpoint_head_5.baseRadius, endpoint_head_5.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_head_5) {
    mesh_head_5Geometry.scale(0.21, 0.26, 0.22);
  }
  const mesh_head_5 = new THREE.SkinnedMesh(
    mesh_head_5Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_head_5.name = "Head";
  if (endpoint_head_5) {
    mesh_head_5.position.copy(endpoint_head_5.midpoint);
    mesh_head_5.quaternion.copy(endpoint_head_5.quaternion);
  }
  mesh_head_5.castShadow = options.castShadow ?? true;
  mesh_head_5.receiveShadow = options.receiveShadow ?? true;
  mesh_head_5.userData.sculptComponent = {"id": "head", "name": "Head", "level": "macro", "role": "body", "importance": 0.95, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Head is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.042, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "neck", "attachment": {"parentSocket": "neck-socket", "localStart": [0, 0.18, 0], "localEnd": [0, 0.18, 0], "contactType": "socket-overlap", "baseRadius": 0.105, "endRadius": 0.105, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.21, "height": 0.26, "depth": 0.22, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.18, 0], "rotation": [0, 0, 0], "scale": [0.21, 0.26, 0.22]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "head", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [{"id": "head-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["jaw-chin", "hairline"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_head_5.add(mesh_head_5);
  meshes["head"] = mesh_head_5;
  colliders["head"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["head"] ??= [];
  destructionGroups["head"].push(node_head_5);

  const endpoint_hair_6 = makeAttachmentEndpoint(null);
  const node_hair_6 = new THREE.Group();
  node_hair_6.name = "Hair (swept cap + spikes)__pivot";
  node_hair_6.scale.set(1, 1, 1);
  if (endpoint_hair_6) {
    node_hair_6.position.copy(endpoint_hair_6.start);
    node_hair_6.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_hair_6.position.set(0.0, 0.085, -0.03);
    node_hair_6.rotation.set(0.0, 0.0, 0.0);
  }
  node_hair_6.userData.sculptComponent = {"id": "hair", "name": "Hair (swept cap + spikes)", "level": "meso", "role": "hair", "importance": 0.8, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Hair (swept cap + spikes) is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.04, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0, 0.085, -0.03], "localEnd": [0, 0.085, -0.03], "contactType": "socket-overlap", "baseRadius": 0.1, "endRadius": 0.1, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.225, "height": 0.17, "depth": 0.235, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.085, -0.03], "rotation": [0, 0, 0], "scale": [0.225, 0.17, 0.235]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hair", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["hair-swept-mass", "hair-fringe"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(138, 51, 36, 1.0)", "secondaryAlbedo": "rgba(95, 32, 21, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.65, "evidenceRefs": ["detail-inventory"]}, "standProud": {"againstComponentId": "head", "clearance": 0.012, "maxPush": 0.06, "notes": "hair cap stands proud of cranium so spikes never sink into a bald patch"}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "hair"}, "materialRegions": [{"regionId": "hair", "materialId": "hair", "profileId": "hair.human.code-only", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\00-hair.png", "bbox": {"x": 836, "y": 486, "width": 54, "height": 40}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.001}}]};
  node_hair_6.userData.actionProfile = {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hair", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}};
  (nodes["head"] ?? root).add(node_hair_6);
  nodes["hair"] = node_hair_6;
  const mesh_hair_6Geometry = endpoint_hair_6
    ? new THREE.CylinderGeometry(endpoint_hair_6.endRadius, endpoint_hair_6.baseRadius, endpoint_hair_6.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_hair_6) {
    mesh_hair_6Geometry.scale(0.225, 0.17, 0.235);
  }
  const mesh_hair_6 = new THREE.Mesh(
    mesh_hair_6Geometry,
    materialMap["hair"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_hair_6.name = "Hair (swept cap + spikes)";
  if (endpoint_hair_6) {
    mesh_hair_6.position.copy(endpoint_hair_6.midpoint);
    mesh_hair_6.quaternion.copy(endpoint_hair_6.quaternion);
  }
  mesh_hair_6.castShadow = options.castShadow ?? true;
  mesh_hair_6.receiveShadow = options.receiveShadow ?? true;
  mesh_hair_6.userData.sculptComponent = {"id": "hair", "name": "Hair (swept cap + spikes)", "level": "meso", "role": "hair", "importance": 0.8, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Hair (swept cap + spikes) is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.04, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0, 0.085, -0.03], "localEnd": [0, 0.085, -0.03], "contactType": "socket-overlap", "baseRadius": 0.1, "endRadius": 0.1, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.225, "height": 0.17, "depth": 0.235, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0.085, -0.03], "rotation": [0, 0, 0], "scale": [0.225, 0.17, 0.235]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hair", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["hair-swept-mass", "hair-fringe"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(138, 51, 36, 1.0)", "secondaryAlbedo": "rgba(95, 32, 21, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.65, "evidenceRefs": ["detail-inventory"]}, "standProud": {"againstComponentId": "head", "clearance": 0.012, "maxPush": 0.06, "notes": "hair cap stands proud of cranium so spikes never sink into a bald patch"}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "hair"}, "materialRegions": [{"regionId": "hair", "materialId": "hair", "profileId": "hair.human.code-only", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\00-hair.png", "bbox": {"x": 836, "y": 486, "width": 54, "height": 40}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.001}}]};
  node_hair_6.add(mesh_hair_6);
  meshes["hair"] = mesh_hair_6;
  colliders["hair"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["hair"] ??= [];
  destructionGroups["hair"].push(node_hair_6);

  const endpoint_ear_l_7 = makeAttachmentEndpoint(null);
  const node_ear_l_7 = new THREE.Group();
  node_ear_l_7.name = "Ear L__pivot";
  node_ear_l_7.scale.set(1, 1, 1);
  if (endpoint_ear_l_7) {
    node_ear_l_7.position.copy(endpoint_ear_l_7.start);
    node_ear_l_7.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_ear_l_7.position.set(0.105, 0.0, 0.0);
    node_ear_l_7.rotation.set(0.0, 0.0, 0.0);
  }
  node_ear_l_7.userData.sculptComponent = {"id": "ear-l", "name": "Ear L", "level": "micro", "role": "body", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ear L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.008, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0.105, 0, 0], "localEnd": [0.105, 0, 0], "contactType": "socket-overlap", "baseRadius": 0.02, "endRadius": 0.02, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.05, "height": 0.06, "depth": 0.04, "units": "m", "confidence": 0.75}, "transform": {"position": [0.105, 0, 0], "rotation": [0, 0, 0], "scale": [0.05, 0.06, 0.04]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ear-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["ear-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_ear_l_7.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ear-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["head"] ?? root).add(node_ear_l_7);
  nodes["ear-l"] = node_ear_l_7;
  const mesh_ear_l_7Geometry = endpoint_ear_l_7
    ? new THREE.CylinderGeometry(endpoint_ear_l_7.endRadius, endpoint_ear_l_7.baseRadius, endpoint_ear_l_7.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_ear_l_7) {
    mesh_ear_l_7Geometry.scale(0.05, 0.06, 0.04);
  }
  const mesh_ear_l_7 = new THREE.Mesh(
    mesh_ear_l_7Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_ear_l_7.name = "Ear L";
  if (endpoint_ear_l_7) {
    mesh_ear_l_7.position.copy(endpoint_ear_l_7.midpoint);
    mesh_ear_l_7.quaternion.copy(endpoint_ear_l_7.quaternion);
  }
  mesh_ear_l_7.castShadow = options.castShadow ?? true;
  mesh_ear_l_7.receiveShadow = options.receiveShadow ?? true;
  mesh_ear_l_7.userData.sculptComponent = {"id": "ear-l", "name": "Ear L", "level": "micro", "role": "body", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ear L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.008, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0.105, 0, 0], "localEnd": [0.105, 0, 0], "contactType": "socket-overlap", "baseRadius": 0.02, "endRadius": 0.02, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.05, "height": 0.06, "depth": 0.04, "units": "m", "confidence": 0.75}, "transform": {"position": [0.105, 0, 0], "rotation": [0, 0, 0], "scale": [0.05, 0.06, 0.04]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ear-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["ear-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_ear_l_7.add(mesh_ear_l_7);
  meshes["ear-l"] = mesh_ear_l_7;
  colliders["ear-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["ear-l"] ??= [];
  destructionGroups["ear-l"].push(node_ear_l_7);

  const endpoint_ear_r_8 = makeAttachmentEndpoint(null);
  const node_ear_r_8 = new THREE.Group();
  node_ear_r_8.name = "Ear R__pivot";
  node_ear_r_8.scale.set(1, 1, 1);
  if (endpoint_ear_r_8) {
    node_ear_r_8.position.copy(endpoint_ear_r_8.start);
    node_ear_r_8.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_ear_r_8.position.set(-0.105, 0.0, 0.0);
    node_ear_r_8.rotation.set(0.0, 0.0, 0.0);
  }
  node_ear_r_8.userData.sculptComponent = {"id": "ear-r", "name": "Ear R", "level": "micro", "role": "body", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ear R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.008, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [-0.105, 0, 0], "localEnd": [-0.105, 0, 0], "contactType": "socket-overlap", "baseRadius": 0.02, "endRadius": 0.02, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.05, "height": 0.06, "depth": 0.04, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.105, 0, 0], "rotation": [0, 0, 0], "scale": [0.05, 0.06, 0.04]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ear-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["ear-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_ear_r_8.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ear-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["head"] ?? root).add(node_ear_r_8);
  nodes["ear-r"] = node_ear_r_8;
  const mesh_ear_r_8Geometry = endpoint_ear_r_8
    ? new THREE.CylinderGeometry(endpoint_ear_r_8.endRadius, endpoint_ear_r_8.baseRadius, endpoint_ear_r_8.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_ear_r_8) {
    mesh_ear_r_8Geometry.scale(0.05, 0.06, 0.04);
  }
  const mesh_ear_r_8 = new THREE.Mesh(
    mesh_ear_r_8Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_ear_r_8.name = "Ear R";
  if (endpoint_ear_r_8) {
    mesh_ear_r_8.position.copy(endpoint_ear_r_8.midpoint);
    mesh_ear_r_8.quaternion.copy(endpoint_ear_r_8.quaternion);
  }
  mesh_ear_r_8.castShadow = options.castShadow ?? true;
  mesh_ear_r_8.receiveShadow = options.receiveShadow ?? true;
  mesh_ear_r_8.userData.sculptComponent = {"id": "ear-r", "name": "Ear R", "level": "micro", "role": "body", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ear R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.008, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [-0.105, 0, 0], "localEnd": [-0.105, 0, 0], "contactType": "socket-overlap", "baseRadius": 0.02, "endRadius": 0.02, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.05, "height": 0.06, "depth": 0.04, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.105, 0, 0], "rotation": [0, 0, 0], "scale": [0.05, 0.06, 0.04]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ear-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["ear-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_ear_r_8.add(mesh_ear_r_8);
  meshes["ear-r"] = mesh_ear_r_8;
  colliders["ear-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["ear-r"] ??= [];
  destructionGroups["ear-r"].push(node_ear_r_8);

  const endpoint_eye_l_9 = makeAttachmentEndpoint(null);
  const node_eye_l_9 = new THREE.Group();
  node_eye_l_9.name = "Eye L__pivot";
  node_eye_l_9.scale.set(1, 1, 1);
  if (endpoint_eye_l_9) {
    node_eye_l_9.position.copy(endpoint_eye_l_9.start);
    node_eye_l_9.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_eye_l_9.position.set(0.042, 0.015, 0.1);
    node_eye_l_9.rotation.set(0.0, 0.0, 0.0);
  }
  node_eye_l_9.userData.sculptComponent = {"id": "eye-l", "name": "Eye L", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Eye L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.006, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0.042, 0.015, 0.1], "localEnd": [0.042, 0.015, 0.1], "contactType": "socket-overlap", "baseRadius": 0.015, "endRadius": 0.015, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.03, "height": 0.03, "depth": 0.03, "units": "m", "confidence": 0.75}, "transform": {"position": [0.042, 0.015, 0.1], "rotation": [0, 0, 0], "scale": [0.03, 0.03, 0.03]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["eye-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(29, 22, 38, 1.0)", "secondaryAlbedo": "rgba(58, 47, 77, 1.0)", "materialClass": "plastic", "materialClassConfidence": 0.75, "evidenceRefs": ["detail-inventory"]}};
  node_eye_l_9.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "eye"}};
  (nodes["head"] ?? root).add(node_eye_l_9);
  nodes["eye-l"] = node_eye_l_9;
  const mesh_eye_l_9Geometry = endpoint_eye_l_9
    ? new THREE.CylinderGeometry(endpoint_eye_l_9.endRadius, endpoint_eye_l_9.baseRadius, endpoint_eye_l_9.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_eye_l_9) {
    mesh_eye_l_9Geometry.scale(0.03, 0.03, 0.03);
  }
  const mesh_eye_l_9 = new THREE.Mesh(
    mesh_eye_l_9Geometry,
    materialMap["eye"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_eye_l_9.name = "Eye L";
  if (endpoint_eye_l_9) {
    mesh_eye_l_9.position.copy(endpoint_eye_l_9.midpoint);
    mesh_eye_l_9.quaternion.copy(endpoint_eye_l_9.quaternion);
  }
  mesh_eye_l_9.castShadow = options.castShadow ?? true;
  mesh_eye_l_9.receiveShadow = options.receiveShadow ?? true;
  mesh_eye_l_9.userData.sculptComponent = {"id": "eye-l", "name": "Eye L", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Eye L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.006, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0.042, 0.015, 0.1], "localEnd": [0.042, 0.015, 0.1], "contactType": "socket-overlap", "baseRadius": 0.015, "endRadius": 0.015, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.03, "height": 0.03, "depth": 0.03, "units": "m", "confidence": 0.75}, "transform": {"position": [0.042, 0.015, 0.1], "rotation": [0, 0, 0], "scale": [0.03, 0.03, 0.03]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["eye-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(29, 22, 38, 1.0)", "secondaryAlbedo": "rgba(58, 47, 77, 1.0)", "materialClass": "plastic", "materialClassConfidence": 0.75, "evidenceRefs": ["detail-inventory"]}};
  node_eye_l_9.add(mesh_eye_l_9);
  meshes["eye-l"] = mesh_eye_l_9;
  colliders["eye-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["eye-l"] ??= [];
  destructionGroups["eye-l"].push(node_eye_l_9);

  const endpoint_eye_r_10 = makeAttachmentEndpoint(null);
  const node_eye_r_10 = new THREE.Group();
  node_eye_r_10.name = "Eye R__pivot";
  node_eye_r_10.scale.set(1, 1, 1);
  if (endpoint_eye_r_10) {
    node_eye_r_10.position.copy(endpoint_eye_r_10.start);
    node_eye_r_10.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_eye_r_10.position.set(-0.042, 0.015, 0.1);
    node_eye_r_10.rotation.set(0.0, 0.0, 0.0);
  }
  node_eye_r_10.userData.sculptComponent = {"id": "eye-r", "name": "Eye R", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Eye R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.006, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [-0.042, 0.015, 0.1], "localEnd": [-0.042, 0.015, 0.1], "contactType": "socket-overlap", "baseRadius": 0.015, "endRadius": 0.015, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.03, "height": 0.03, "depth": 0.03, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.042, 0.015, 0.1], "rotation": [0, 0, 0], "scale": [0.03, 0.03, 0.03]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["eye-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(29, 22, 38, 1.0)", "secondaryAlbedo": "rgba(58, 47, 77, 1.0)", "materialClass": "plastic", "materialClassConfidence": 0.75, "evidenceRefs": ["detail-inventory"]}};
  node_eye_r_10.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "eye"}};
  (nodes["head"] ?? root).add(node_eye_r_10);
  nodes["eye-r"] = node_eye_r_10;
  const mesh_eye_r_10Geometry = endpoint_eye_r_10
    ? new THREE.CylinderGeometry(endpoint_eye_r_10.endRadius, endpoint_eye_r_10.baseRadius, endpoint_eye_r_10.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_eye_r_10) {
    mesh_eye_r_10Geometry.scale(0.03, 0.03, 0.03);
  }
  const mesh_eye_r_10 = new THREE.Mesh(
    mesh_eye_r_10Geometry,
    materialMap["eye"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_eye_r_10.name = "Eye R";
  if (endpoint_eye_r_10) {
    mesh_eye_r_10.position.copy(endpoint_eye_r_10.midpoint);
    mesh_eye_r_10.quaternion.copy(endpoint_eye_r_10.quaternion);
  }
  mesh_eye_r_10.castShadow = options.castShadow ?? true;
  mesh_eye_r_10.receiveShadow = options.receiveShadow ?? true;
  mesh_eye_r_10.userData.sculptComponent = {"id": "eye-r", "name": "Eye R", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Eye R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.006, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [-0.042, 0.015, 0.1], "localEnd": [-0.042, 0.015, 0.1], "contactType": "socket-overlap", "baseRadius": 0.015, "endRadius": 0.015, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.03, "height": 0.03, "depth": 0.03, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.042, 0.015, 0.1], "rotation": [0, 0, 0], "scale": [0.03, 0.03, 0.03]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "eye-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "eye"}}, "material": "eye", "materialLayers": ["eye"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["eye-pair"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(29, 22, 38, 1.0)", "secondaryAlbedo": "rgba(58, 47, 77, 1.0)", "materialClass": "plastic", "materialClassConfidence": 0.75, "evidenceRefs": ["detail-inventory"]}};
  node_eye_r_10.add(mesh_eye_r_10);
  meshes["eye-r"] = mesh_eye_r_10;
  colliders["eye-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["eye-r"] ??= [];
  destructionGroups["eye-r"].push(node_eye_r_10);

  const endpoint_brow_l_11 = makeAttachmentEndpoint(null);
  const node_brow_l_11 = new THREE.Group();
  node_brow_l_11.name = "Brow L__pivot";
  node_brow_l_11.scale.set(1, 1, 1);
  if (endpoint_brow_l_11) {
    node_brow_l_11.position.copy(endpoint_brow_l_11.start);
    node_brow_l_11.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_brow_l_11.position.set(0.042, 0.055, 0.102);
    node_brow_l_11.rotation.set(0.0, 0.0, 0.0);
  }
  node_brow_l_11.userData.sculptComponent = {"id": "brow-l", "name": "Brow L", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Brow L is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.003, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0.042, 0.055, 0.102], "localEnd": [0.042, 0.055, 0.102], "contactType": "socket-overlap", "baseRadius": 0.01, "endRadius": 0.01, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.055, "height": 0.014, "depth": 0.02, "units": "m", "confidence": 0.75}, "transform": {"position": [0.042, 0.055, 0.102], "rotation": [0, 0, 0], "scale": [0.055, 0.014, 0.02]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "brow-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(138, 51, 36, 1.0)", "secondaryAlbedo": "rgba(95, 32, 21, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.65, "evidenceRefs": ["detail-inventory"]}};
  node_brow_l_11.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "brow-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}};
  (nodes["head"] ?? root).add(node_brow_l_11);
  nodes["brow-l"] = node_brow_l_11;
  const mesh_brow_l_11Geometry = endpoint_brow_l_11
    ? new THREE.CylinderGeometry(endpoint_brow_l_11.endRadius, endpoint_brow_l_11.baseRadius, endpoint_brow_l_11.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_brow_l_11) {
    mesh_brow_l_11Geometry.scale(0.055, 0.014, 0.02);
  }
  const mesh_brow_l_11 = new THREE.Mesh(
    mesh_brow_l_11Geometry,
    materialMap["hair"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_brow_l_11.name = "Brow L";
  if (endpoint_brow_l_11) {
    mesh_brow_l_11.position.copy(endpoint_brow_l_11.midpoint);
    mesh_brow_l_11.quaternion.copy(endpoint_brow_l_11.quaternion);
  }
  mesh_brow_l_11.castShadow = options.castShadow ?? true;
  mesh_brow_l_11.receiveShadow = options.receiveShadow ?? true;
  mesh_brow_l_11.userData.sculptComponent = {"id": "brow-l", "name": "Brow L", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Brow L is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.003, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0.042, 0.055, 0.102], "localEnd": [0.042, 0.055, 0.102], "contactType": "socket-overlap", "baseRadius": 0.01, "endRadius": 0.01, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.055, "height": 0.014, "depth": 0.02, "units": "m", "confidence": 0.75}, "transform": {"position": [0.042, 0.055, 0.102], "rotation": [0, 0, 0], "scale": [0.055, 0.014, 0.02]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "brow-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(138, 51, 36, 1.0)", "secondaryAlbedo": "rgba(95, 32, 21, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.65, "evidenceRefs": ["detail-inventory"]}};
  node_brow_l_11.add(mesh_brow_l_11);
  meshes["brow-l"] = mesh_brow_l_11;
  colliders["brow-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["brow-l"] ??= [];
  destructionGroups["brow-l"].push(node_brow_l_11);

  const endpoint_brow_r_12 = makeAttachmentEndpoint(null);
  const node_brow_r_12 = new THREE.Group();
  node_brow_r_12.name = "Brow R__pivot";
  node_brow_r_12.scale.set(1, 1, 1);
  if (endpoint_brow_r_12) {
    node_brow_r_12.position.copy(endpoint_brow_r_12.start);
    node_brow_r_12.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_brow_r_12.position.set(-0.042, 0.055, 0.102);
    node_brow_r_12.rotation.set(0.0, 0.0, 0.0);
  }
  node_brow_r_12.userData.sculptComponent = {"id": "brow-r", "name": "Brow R", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Brow R is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.003, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [-0.042, 0.055, 0.102], "localEnd": [-0.042, 0.055, 0.102], "contactType": "socket-overlap", "baseRadius": 0.01, "endRadius": 0.01, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.055, "height": 0.014, "depth": 0.02, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.042, 0.055, 0.102], "rotation": [0, 0, 0], "scale": [0.055, 0.014, 0.02]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "brow-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(138, 51, 36, 1.0)", "secondaryAlbedo": "rgba(95, 32, 21, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.65, "evidenceRefs": ["detail-inventory"]}};
  node_brow_r_12.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "brow-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}};
  (nodes["head"] ?? root).add(node_brow_r_12);
  nodes["brow-r"] = node_brow_r_12;
  const mesh_brow_r_12Geometry = endpoint_brow_r_12
    ? new THREE.CylinderGeometry(endpoint_brow_r_12.endRadius, endpoint_brow_r_12.baseRadius, endpoint_brow_r_12.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_brow_r_12) {
    mesh_brow_r_12Geometry.scale(0.055, 0.014, 0.02);
  }
  const mesh_brow_r_12 = new THREE.Mesh(
    mesh_brow_r_12Geometry,
    materialMap["hair"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_brow_r_12.name = "Brow R";
  if (endpoint_brow_r_12) {
    mesh_brow_r_12.position.copy(endpoint_brow_r_12.midpoint);
    mesh_brow_r_12.quaternion.copy(endpoint_brow_r_12.quaternion);
  }
  mesh_brow_r_12.castShadow = options.castShadow ?? true;
  mesh_brow_r_12.receiveShadow = options.receiveShadow ?? true;
  mesh_brow_r_12.userData.sculptComponent = {"id": "brow-r", "name": "Brow R", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Brow R is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.003, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [-0.042, 0.055, 0.102], "localEnd": [-0.042, 0.055, 0.102], "contactType": "socket-overlap", "baseRadius": 0.01, "endRadius": 0.01, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.055, "height": 0.014, "depth": 0.02, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.042, 0.055, 0.102], "rotation": [0, 0, 0], "scale": [0.055, 0.014, 0.02]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "brow-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "hair"}}, "material": "hair", "materialLayers": ["hair"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(138, 51, 36, 1.0)", "secondaryAlbedo": "rgba(95, 32, 21, 1.0)", "materialClass": "unknown", "materialClassConfidence": 0.65, "evidenceRefs": ["detail-inventory"]}};
  node_brow_r_12.add(mesh_brow_r_12);
  meshes["brow-r"] = mesh_brow_r_12;
  colliders["brow-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["brow-r"] ??= [];
  destructionGroups["brow-r"].push(node_brow_r_12);

  const endpoint_nose_13 = makeAttachmentEndpoint(null);
  const node_nose_13 = new THREE.Group();
  node_nose_13.name = "Nose__pivot";
  node_nose_13.scale.set(1, 1, 1);
  if (endpoint_nose_13) {
    node_nose_13.position.copy(endpoint_nose_13.start);
    node_nose_13.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_nose_13.position.set(0.0, -0.02, 0.11);
    node_nose_13.rotation.set(0.0, 0.0, 0.0);
  }
  node_nose_13.userData.sculptComponent = {"id": "nose", "name": "Nose", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Nose is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.008, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0, -0.02, 0.11], "localEnd": [0, -0.02, 0.11], "contactType": "socket-overlap", "baseRadius": 0.02, "endRadius": 0.02, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.04, "height": 0.05, "depth": 0.04, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.02, 0.11], "rotation": [0, 0, 0], "scale": [0.04, 0.05, 0.04]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "nose", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_nose_13.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "nose", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["head"] ?? root).add(node_nose_13);
  nodes["nose"] = node_nose_13;
  const mesh_nose_13Geometry = endpoint_nose_13
    ? new THREE.CylinderGeometry(endpoint_nose_13.endRadius, endpoint_nose_13.baseRadius, endpoint_nose_13.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_nose_13) {
    mesh_nose_13Geometry.scale(0.04, 0.05, 0.04);
  }
  const mesh_nose_13 = new THREE.Mesh(
    mesh_nose_13Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_nose_13.name = "Nose";
  if (endpoint_nose_13) {
    mesh_nose_13.position.copy(endpoint_nose_13.midpoint);
    mesh_nose_13.quaternion.copy(endpoint_nose_13.quaternion);
  }
  mesh_nose_13.castShadow = options.castShadow ?? true;
  mesh_nose_13.receiveShadow = options.receiveShadow ?? true;
  mesh_nose_13.userData.sculptComponent = {"id": "nose", "name": "Nose", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Nose is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.008, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0, -0.02, 0.11], "localEnd": [0, -0.02, 0.11], "contactType": "socket-overlap", "baseRadius": 0.02, "endRadius": 0.02, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.04, "height": 0.05, "depth": 0.04, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.02, 0.11], "rotation": [0, 0, 0], "scale": [0.04, 0.05, 0.04]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "nose", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_nose_13.add(mesh_nose_13);
  meshes["nose"] = mesh_nose_13;
  colliders["nose"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["nose"] ??= [];
  destructionGroups["nose"].push(node_nose_13);

  const endpoint_mouth_14 = makeAttachmentEndpoint(null);
  const node_mouth_14 = new THREE.Group();
  node_mouth_14.name = "Mouth__pivot";
  node_mouth_14.scale.set(1, 1, 1);
  if (endpoint_mouth_14) {
    node_mouth_14.position.copy(endpoint_mouth_14.start);
    node_mouth_14.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_mouth_14.position.set(0.0, -0.065, 0.1);
    node_mouth_14.rotation.set(0.0, 0.0, 0.0);
  }
  node_mouth_14.userData.sculptComponent = {"id": "mouth", "name": "Mouth", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Mouth is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.004, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0, -0.065, 0.1], "localEnd": [0, -0.065, 0.1], "contactType": "socket-overlap", "baseRadius": 0.01, "endRadius": 0.01, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.07, "height": 0.02, "depth": 0.02, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.065, 0.1], "rotation": [0, 0, 0], "scale": [0.07, 0.02, 0.02]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "mouth", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "lips"}}, "material": "lips", "materialLayers": ["lips"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(184, 92, 74, 1.0)", "secondaryAlbedo": "rgba(143, 66, 52, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.7, "evidenceRefs": ["detail-inventory"]}};
  node_mouth_14.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "mouth", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "lips"}};
  (nodes["head"] ?? root).add(node_mouth_14);
  nodes["mouth"] = node_mouth_14;
  const mesh_mouth_14Geometry = endpoint_mouth_14
    ? new THREE.CylinderGeometry(endpoint_mouth_14.endRadius, endpoint_mouth_14.baseRadius, endpoint_mouth_14.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_mouth_14) {
    mesh_mouth_14Geometry.scale(0.07, 0.02, 0.02);
  }
  const mesh_mouth_14 = new THREE.Mesh(
    mesh_mouth_14Geometry,
    materialMap["lips"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_mouth_14.name = "Mouth";
  if (endpoint_mouth_14) {
    mesh_mouth_14.position.copy(endpoint_mouth_14.midpoint);
    mesh_mouth_14.quaternion.copy(endpoint_mouth_14.quaternion);
  }
  mesh_mouth_14.castShadow = options.castShadow ?? true;
  mesh_mouth_14.receiveShadow = options.receiveShadow ?? true;
  mesh_mouth_14.userData.sculptComponent = {"id": "mouth", "name": "Mouth", "level": "micro", "role": "feature", "importance": 0.55, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Mouth is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.004, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "head", "attachment": {"parentSocket": "head-socket", "localStart": [0, -0.065, 0.1], "localEnd": [0, -0.065, 0.1], "contactType": "socket-overlap", "baseRadius": 0.01, "endRadius": 0.01, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.07, "height": 0.02, "depth": 0.02, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.065, 0.1], "rotation": [0, 0, 0], "scale": [0.07, 0.02, 0.02]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "mouth", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "lips"}}, "material": "lips", "materialLayers": ["lips"], "deformations": [], "joints": [], "seams": [], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(184, 92, 74, 1.0)", "secondaryAlbedo": "rgba(143, 66, 52, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.7, "evidenceRefs": ["detail-inventory"]}};
  node_mouth_14.add(mesh_mouth_14);
  meshes["mouth"] = mesh_mouth_14;
  colliders["mouth"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["mouth"] ??= [];
  destructionGroups["mouth"].push(node_mouth_14);

  const endpoint_shoulder_l_15 = makeAttachmentEndpoint(null);
  const node_shoulder_l_15 = new THREE.Group();
  node_shoulder_l_15.name = "Shoulder L (pivot)__pivot";
  node_shoulder_l_15.scale.set(1, 1, 1);
  if (endpoint_shoulder_l_15) {
    node_shoulder_l_15.position.copy(endpoint_shoulder_l_15.start);
    node_shoulder_l_15.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_shoulder_l_15.position.set(0.205, 0.2, 0.0);
    node_shoulder_l_15.rotation.set(0.0, 0.0, 0.0);
  }
  node_shoulder_l_15.userData.sculptComponent = {"id": "shoulder-l", "name": "Shoulder L (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Shoulder L (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [0.205, 0.2, 0], "localEnd": [0.205, 0.2, 0], "contactType": "socket-overlap", "baseRadius": 0.065, "endRadius": 0.065, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.13, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [0.205, 0.2, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.13, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shoulder-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "shoulder-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "shoulder-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_shoulder_l_15.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shoulder-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["torso"] ?? root).add(node_shoulder_l_15);
  nodes["shoulder-l"] = node_shoulder_l_15;
  const mesh_shoulder_l_15Geometry = endpoint_shoulder_l_15
    ? new THREE.CylinderGeometry(endpoint_shoulder_l_15.endRadius, endpoint_shoulder_l_15.baseRadius, endpoint_shoulder_l_15.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_shoulder_l_15) {
    mesh_shoulder_l_15Geometry.scale(0.13, 0.13, 0.13);
  }
  const mesh_shoulder_l_15 = new THREE.Mesh(
    mesh_shoulder_l_15Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_shoulder_l_15.name = "Shoulder L (pivot)";
  if (endpoint_shoulder_l_15) {
    mesh_shoulder_l_15.position.copy(endpoint_shoulder_l_15.midpoint);
    mesh_shoulder_l_15.quaternion.copy(endpoint_shoulder_l_15.quaternion);
  }
  mesh_shoulder_l_15.castShadow = options.castShadow ?? true;
  mesh_shoulder_l_15.receiveShadow = options.receiveShadow ?? true;
  mesh_shoulder_l_15.userData.sculptComponent = {"id": "shoulder-l", "name": "Shoulder L (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Shoulder L (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [0.205, 0.2, 0], "localEnd": [0.205, 0.2, 0], "contactType": "socket-overlap", "baseRadius": 0.065, "endRadius": 0.065, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.13, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [0.205, 0.2, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.13, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shoulder-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "shoulder-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "shoulder-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_shoulder_l_15.add(mesh_shoulder_l_15);
  meshes["shoulder-l"] = mesh_shoulder_l_15;
  colliders["shoulder-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["shoulder-l"] ??= [];
  destructionGroups["shoulder-l"].push(node_shoulder_l_15);

  const endpoint_shoulder_r_16 = makeAttachmentEndpoint(null);
  const node_shoulder_r_16 = new THREE.Group();
  node_shoulder_r_16.name = "Shoulder R (pivot)__pivot";
  node_shoulder_r_16.scale.set(1, 1, 1);
  if (endpoint_shoulder_r_16) {
    node_shoulder_r_16.position.copy(endpoint_shoulder_r_16.start);
    node_shoulder_r_16.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_shoulder_r_16.position.set(-0.205, 0.2, 0.0);
    node_shoulder_r_16.rotation.set(0.0, 0.0, 0.0);
  }
  node_shoulder_r_16.userData.sculptComponent = {"id": "shoulder-r", "name": "Shoulder R (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Shoulder R (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [-0.205, 0.2, 0], "localEnd": [-0.205, 0.2, 0], "contactType": "socket-overlap", "baseRadius": 0.065, "endRadius": 0.065, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.13, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.205, 0.2, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.13, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shoulder-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "shoulder-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "shoulder-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_shoulder_r_16.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shoulder-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["torso"] ?? root).add(node_shoulder_r_16);
  nodes["shoulder-r"] = node_shoulder_r_16;
  const mesh_shoulder_r_16Geometry = endpoint_shoulder_r_16
    ? new THREE.CylinderGeometry(endpoint_shoulder_r_16.endRadius, endpoint_shoulder_r_16.baseRadius, endpoint_shoulder_r_16.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_shoulder_r_16) {
    mesh_shoulder_r_16Geometry.scale(0.13, 0.13, 0.13);
  }
  const mesh_shoulder_r_16 = new THREE.Mesh(
    mesh_shoulder_r_16Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_shoulder_r_16.name = "Shoulder R (pivot)";
  if (endpoint_shoulder_r_16) {
    mesh_shoulder_r_16.position.copy(endpoint_shoulder_r_16.midpoint);
    mesh_shoulder_r_16.quaternion.copy(endpoint_shoulder_r_16.quaternion);
  }
  mesh_shoulder_r_16.castShadow = options.castShadow ?? true;
  mesh_shoulder_r_16.receiveShadow = options.receiveShadow ?? true;
  mesh_shoulder_r_16.userData.sculptComponent = {"id": "shoulder-r", "name": "Shoulder R (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Shoulder R (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "torso", "attachment": {"parentSocket": "torso-socket", "localStart": [-0.205, 0.2, 0], "localEnd": [-0.205, 0.2, 0], "contactType": "socket-overlap", "baseRadius": 0.065, "endRadius": 0.065, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.13, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.205, 0.2, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.13, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shoulder-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "shoulder-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "shoulder-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_shoulder_r_16.add(mesh_shoulder_r_16);
  meshes["shoulder-r"] = mesh_shoulder_r_16;
  colliders["shoulder-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["shoulder-r"] ??= [];
  destructionGroups["shoulder-r"].push(node_shoulder_r_16);

  const attachment_upper_arm_l_17 = {"parentSocket": "shoulder-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.056, "endRadius": 0.047, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_upper_arm_l_17 = makeAttachmentEndpoint(attachment_upper_arm_l_17);
  const node_upper_arm_l_17 = new THREE.Group();
  node_upper_arm_l_17.name = "Upper arm L (checker sleeve)__pivot";
  node_upper_arm_l_17.scale.set(1, 1, 1);
  if (endpoint_upper_arm_l_17) {
    node_upper_arm_l_17.position.copy(endpoint_upper_arm_l_17.start);
    node_upper_arm_l_17.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_upper_arm_l_17.position.set(0.0, 0.0, 0.0);
    node_upper_arm_l_17.rotation.set(0.0, 0.0, 0.0);
  }
  node_upper_arm_l_17.userData.sculptComponent = {"id": "upper-arm-l", "name": "Upper arm L (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Upper arm L (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.022, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shoulder-l", "attachment": {"parentSocket": "shoulder-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.056, "endRadius": 0.047, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.3, "depth": 0.11, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.3, 0.11]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "upper-arm-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "upper-arm-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve", "sleeve-cuff"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_upper_arm_l_17.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "upper-arm-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["shoulder-l"] ?? root).add(node_upper_arm_l_17);
  nodes["upper-arm-l"] = node_upper_arm_l_17;
  const mesh_upper_arm_l_17Geometry = endpoint_upper_arm_l_17
    ? new THREE.CylinderGeometry(endpoint_upper_arm_l_17.endRadius, endpoint_upper_arm_l_17.baseRadius, endpoint_upper_arm_l_17.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_upper_arm_l_17) {
    mesh_upper_arm_l_17Geometry.scale(0.11, 0.3, 0.11);
  }
  const mesh_upper_arm_l_17 = new THREE.SkinnedMesh(
    mesh_upper_arm_l_17Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_upper_arm_l_17.name = "Upper arm L (checker sleeve)";
  if (endpoint_upper_arm_l_17) {
    mesh_upper_arm_l_17.position.copy(endpoint_upper_arm_l_17.midpoint);
    mesh_upper_arm_l_17.quaternion.copy(endpoint_upper_arm_l_17.quaternion);
  }
  mesh_upper_arm_l_17.castShadow = options.castShadow ?? true;
  mesh_upper_arm_l_17.receiveShadow = options.receiveShadow ?? true;
  mesh_upper_arm_l_17.userData.sculptComponent = {"id": "upper-arm-l", "name": "Upper arm L (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Upper arm L (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.022, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shoulder-l", "attachment": {"parentSocket": "shoulder-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.056, "endRadius": 0.047, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.3, "depth": 0.11, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.3, 0.11]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "upper-arm-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "upper-arm-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve", "sleeve-cuff"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_upper_arm_l_17.add(mesh_upper_arm_l_17);
  meshes["upper-arm-l"] = mesh_upper_arm_l_17;
  colliders["upper-arm-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["upper-arm-l"] ??= [];
  destructionGroups["upper-arm-l"].push(node_upper_arm_l_17);

  const attachment_upper_arm_r_18 = {"parentSocket": "shoulder-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.056, "endRadius": 0.047, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_upper_arm_r_18 = makeAttachmentEndpoint(attachment_upper_arm_r_18);
  const node_upper_arm_r_18 = new THREE.Group();
  node_upper_arm_r_18.name = "Upper arm R (checker sleeve)__pivot";
  node_upper_arm_r_18.scale.set(1, 1, 1);
  if (endpoint_upper_arm_r_18) {
    node_upper_arm_r_18.position.copy(endpoint_upper_arm_r_18.start);
    node_upper_arm_r_18.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_upper_arm_r_18.position.set(0.0, 0.0, 0.0);
    node_upper_arm_r_18.rotation.set(0.0, 0.0, 0.0);
  }
  node_upper_arm_r_18.userData.sculptComponent = {"id": "upper-arm-r", "name": "Upper arm R (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Upper arm R (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.022, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shoulder-r", "attachment": {"parentSocket": "shoulder-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.056, "endRadius": 0.047, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.3, "depth": 0.11, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.3, 0.11]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "upper-arm-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "upper-arm-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve", "sleeve-cuff"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_upper_arm_r_18.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "upper-arm-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["shoulder-r"] ?? root).add(node_upper_arm_r_18);
  nodes["upper-arm-r"] = node_upper_arm_r_18;
  const mesh_upper_arm_r_18Geometry = endpoint_upper_arm_r_18
    ? new THREE.CylinderGeometry(endpoint_upper_arm_r_18.endRadius, endpoint_upper_arm_r_18.baseRadius, endpoint_upper_arm_r_18.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_upper_arm_r_18) {
    mesh_upper_arm_r_18Geometry.scale(0.11, 0.3, 0.11);
  }
  const mesh_upper_arm_r_18 = new THREE.SkinnedMesh(
    mesh_upper_arm_r_18Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_upper_arm_r_18.name = "Upper arm R (checker sleeve)";
  if (endpoint_upper_arm_r_18) {
    mesh_upper_arm_r_18.position.copy(endpoint_upper_arm_r_18.midpoint);
    mesh_upper_arm_r_18.quaternion.copy(endpoint_upper_arm_r_18.quaternion);
  }
  mesh_upper_arm_r_18.castShadow = options.castShadow ?? true;
  mesh_upper_arm_r_18.receiveShadow = options.receiveShadow ?? true;
  mesh_upper_arm_r_18.userData.sculptComponent = {"id": "upper-arm-r", "name": "Upper arm R (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Upper arm R (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.022, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shoulder-r", "attachment": {"parentSocket": "shoulder-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.3, 0], "contactType": "socket-overlap", "baseRadius": 0.056, "endRadius": 0.047, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.3, "depth": 0.11, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.3, 0.11]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "upper-arm-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "upper-arm-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve", "sleeve-cuff"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_upper_arm_r_18.add(mesh_upper_arm_r_18);
  meshes["upper-arm-r"] = mesh_upper_arm_r_18;
  colliders["upper-arm-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["upper-arm-r"] ??= [];
  destructionGroups["upper-arm-r"].push(node_upper_arm_r_18);

  const attachment_forearm_l_19 = {"parentSocket": "upper-arm-l-socket", "localStart": [0, -0.3, 0], "localEnd": [0, -0.58, 0], "contactType": "socket-overlap", "baseRadius": 0.047, "endRadius": 0.04, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_forearm_l_19 = makeAttachmentEndpoint(attachment_forearm_l_19);
  const node_forearm_l_19 = new THREE.Group();
  node_forearm_l_19.name = "Forearm L (checker sleeve)__pivot";
  node_forearm_l_19.scale.set(1, 1, 1);
  if (endpoint_forearm_l_19) {
    node_forearm_l_19.position.copy(endpoint_forearm_l_19.start);
    node_forearm_l_19.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_forearm_l_19.position.set(0.0, -0.3, 0.0);
    node_forearm_l_19.rotation.set(0.0, 0.0, 0.0);
  }
  node_forearm_l_19.userData.sculptComponent = {"id": "forearm-l", "name": "Forearm L (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Forearm L (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.019, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "upper-arm-l", "attachment": {"parentSocket": "upper-arm-l-socket", "localStart": [0, -0.3, 0], "localEnd": [0, -0.58, 0], "contactType": "socket-overlap", "baseRadius": 0.047, "endRadius": 0.04, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.095, "height": 0.28, "depth": 0.095, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.3, 0], "rotation": [0, 0, 0], "scale": [0.095, 0.28, 0.095]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "forearm-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "forearm-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_forearm_l_19.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "forearm-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["upper-arm-l"] ?? root).add(node_forearm_l_19);
  nodes["forearm-l"] = node_forearm_l_19;
  const mesh_forearm_l_19Geometry = endpoint_forearm_l_19
    ? new THREE.CylinderGeometry(endpoint_forearm_l_19.endRadius, endpoint_forearm_l_19.baseRadius, endpoint_forearm_l_19.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_forearm_l_19) {
    mesh_forearm_l_19Geometry.scale(0.095, 0.28, 0.095);
  }
  const mesh_forearm_l_19 = new THREE.SkinnedMesh(
    mesh_forearm_l_19Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_forearm_l_19.name = "Forearm L (checker sleeve)";
  if (endpoint_forearm_l_19) {
    mesh_forearm_l_19.position.copy(endpoint_forearm_l_19.midpoint);
    mesh_forearm_l_19.quaternion.copy(endpoint_forearm_l_19.quaternion);
  }
  mesh_forearm_l_19.castShadow = options.castShadow ?? true;
  mesh_forearm_l_19.receiveShadow = options.receiveShadow ?? true;
  mesh_forearm_l_19.userData.sculptComponent = {"id": "forearm-l", "name": "Forearm L (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Forearm L (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.019, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "upper-arm-l", "attachment": {"parentSocket": "upper-arm-l-socket", "localStart": [0, -0.3, 0], "localEnd": [0, -0.58, 0], "contactType": "socket-overlap", "baseRadius": 0.047, "endRadius": 0.04, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.095, "height": 0.28, "depth": 0.095, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.3, 0], "rotation": [0, 0, 0], "scale": [0.095, 0.28, 0.095]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "forearm-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "forearm-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_forearm_l_19.add(mesh_forearm_l_19);
  meshes["forearm-l"] = mesh_forearm_l_19;
  colliders["forearm-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["forearm-l"] ??= [];
  destructionGroups["forearm-l"].push(node_forearm_l_19);

  const attachment_forearm_r_20 = {"parentSocket": "upper-arm-r-socket", "localStart": [0, -0.3, 0], "localEnd": [0, -0.58, 0], "contactType": "socket-overlap", "baseRadius": 0.047, "endRadius": 0.04, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_forearm_r_20 = makeAttachmentEndpoint(attachment_forearm_r_20);
  const node_forearm_r_20 = new THREE.Group();
  node_forearm_r_20.name = "Forearm R (checker sleeve)__pivot";
  node_forearm_r_20.scale.set(1, 1, 1);
  if (endpoint_forearm_r_20) {
    node_forearm_r_20.position.copy(endpoint_forearm_r_20.start);
    node_forearm_r_20.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_forearm_r_20.position.set(0.0, -0.3, 0.0);
    node_forearm_r_20.rotation.set(0.0, 0.0, 0.0);
  }
  node_forearm_r_20.userData.sculptComponent = {"id": "forearm-r", "name": "Forearm R (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Forearm R (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.019, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "upper-arm-r", "attachment": {"parentSocket": "upper-arm-r-socket", "localStart": [0, -0.3, 0], "localEnd": [0, -0.58, 0], "contactType": "socket-overlap", "baseRadius": 0.047, "endRadius": 0.04, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.095, "height": 0.28, "depth": 0.095, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.3, 0], "rotation": [0, 0, 0], "scale": [0.095, 0.28, 0.095]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "forearm-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "forearm-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_forearm_r_20.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "forearm-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}};
  (nodes["upper-arm-r"] ?? root).add(node_forearm_r_20);
  nodes["forearm-r"] = node_forearm_r_20;
  const mesh_forearm_r_20Geometry = endpoint_forearm_r_20
    ? new THREE.CylinderGeometry(endpoint_forearm_r_20.endRadius, endpoint_forearm_r_20.baseRadius, endpoint_forearm_r_20.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_forearm_r_20) {
    mesh_forearm_r_20Geometry.scale(0.095, 0.28, 0.095);
  }
  const mesh_forearm_r_20 = new THREE.SkinnedMesh(
    mesh_forearm_r_20Geometry,
    materialMap["shirt"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_forearm_r_20.name = "Forearm R (checker sleeve)";
  if (endpoint_forearm_r_20) {
    mesh_forearm_r_20.position.copy(endpoint_forearm_r_20.midpoint);
    mesh_forearm_r_20.quaternion.copy(endpoint_forearm_r_20.quaternion);
  }
  mesh_forearm_r_20.castShadow = options.castShadow ?? true;
  mesh_forearm_r_20.receiveShadow = options.receiveShadow ?? true;
  mesh_forearm_r_20.userData.sculptComponent = {"id": "forearm-r", "name": "Forearm R (checker sleeve)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Forearm R (checker sleeve) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.019, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "upper-arm-r", "attachment": {"parentSocket": "upper-arm-r-socket", "localStart": [0, -0.3, 0], "localEnd": [0, -0.58, 0], "contactType": "socket-overlap", "baseRadius": 0.047, "endRadius": 0.04, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.095, "height": 0.28, "depth": 0.095, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.3, 0], "rotation": [0, 0, 0], "scale": [0.095, 0.28, 0.095]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "forearm-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shirt"}}, "material": "shirt", "materialLayers": ["shirt"], "deformations": [], "joints": [{"id": "forearm-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["checker-sleeve"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(211, 213, 218, 1.0)", "secondaryAlbedo": "rgba(154, 154, 164, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"], "colorGradient": {"type": "linear", "stops": [{"color": "rgba(217, 219, 224, 1.0)", "position": 0}, {"color": "rgba(154, 154, 164, 1.0)", "position": 1}]}}};
  node_forearm_r_20.add(mesh_forearm_r_20);
  meshes["forearm-r"] = mesh_forearm_r_20;
  colliders["forearm-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["forearm-r"] ??= [];
  destructionGroups["forearm-r"].push(node_forearm_r_20);

  const endpoint_hand_l_21 = makeAttachmentEndpoint(null);
  const node_hand_l_21 = new THREE.Group();
  node_hand_l_21.name = "Hand L__pivot";
  node_hand_l_21.scale.set(1, 1, 1);
  if (endpoint_hand_l_21) {
    node_hand_l_21.position.copy(endpoint_hand_l_21.start);
    node_hand_l_21.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_hand_l_21.position.set(0.0, -0.34, 0.005);
    node_hand_l_21.rotation.set(0.0, 0.0, 0.0);
  }
  node_hand_l_21.userData.sculptComponent = {"id": "hand-l", "name": "Hand L", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Hand L is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.01, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "forearm-l", "attachment": {"parentSocket": "forearm-l-socket", "localStart": [0, -0.34, 0.005], "localEnd": [0, -0.34, 0.005], "contactType": "socket-overlap", "baseRadius": 0.025, "endRadius": 0.025, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.08, "height": 0.13, "depth": 0.05, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.34, 0.005], "rotation": [0, 0, 0], "scale": [0.08, 0.13, 0.05]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hand-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-hand"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "skin"}, "materialRegions": [{"regionId": "skin", "materialId": "skin", "profileId": "skin.human", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\03-skin.png", "bbox": {"x": 800, "y": 573, "width": 28, "height": 26}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0004}}]};
  node_hand_l_21.userData.actionProfile = {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hand-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["forearm-l"] ?? root).add(node_hand_l_21);
  nodes["hand-l"] = node_hand_l_21;
  const mesh_hand_l_21Geometry = endpoint_hand_l_21
    ? new THREE.CylinderGeometry(endpoint_hand_l_21.endRadius, endpoint_hand_l_21.baseRadius, endpoint_hand_l_21.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_hand_l_21) {
    mesh_hand_l_21Geometry.scale(0.08, 0.13, 0.05);
  }
  const mesh_hand_l_21 = new THREE.SkinnedMesh(
    mesh_hand_l_21Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_hand_l_21.name = "Hand L";
  if (endpoint_hand_l_21) {
    mesh_hand_l_21.position.copy(endpoint_hand_l_21.midpoint);
    mesh_hand_l_21.quaternion.copy(endpoint_hand_l_21.quaternion);
  }
  mesh_hand_l_21.castShadow = options.castShadow ?? true;
  mesh_hand_l_21.receiveShadow = options.receiveShadow ?? true;
  mesh_hand_l_21.userData.sculptComponent = {"id": "hand-l", "name": "Hand L", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Hand L is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.01, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "forearm-l", "attachment": {"parentSocket": "forearm-l-socket", "localStart": [0, -0.34, 0.005], "localEnd": [0, -0.34, 0.005], "contactType": "socket-overlap", "baseRadius": 0.025, "endRadius": 0.025, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.08, "height": 0.13, "depth": 0.05, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.34, 0.005], "rotation": [0, 0, 0], "scale": [0.08, 0.13, 0.05]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hand-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-hand"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "skin"}, "materialRegions": [{"regionId": "skin", "materialId": "skin", "profileId": "skin.human", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\03-skin.png", "bbox": {"x": 800, "y": 573, "width": 28, "height": 26}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0004}}]};
  node_hand_l_21.add(mesh_hand_l_21);
  meshes["hand-l"] = mesh_hand_l_21;
  colliders["hand-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["hand-l"] ??= [];
  destructionGroups["hand-l"].push(node_hand_l_21);

  const endpoint_hand_r_22 = makeAttachmentEndpoint(null);
  const node_hand_r_22 = new THREE.Group();
  node_hand_r_22.name = "Hand R__pivot";
  node_hand_r_22.scale.set(1, 1, 1);
  if (endpoint_hand_r_22) {
    node_hand_r_22.position.copy(endpoint_hand_r_22.start);
    node_hand_r_22.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_hand_r_22.position.set(0.0, -0.34, 0.005);
    node_hand_r_22.rotation.set(0.0, 0.0, 0.0);
  }
  node_hand_r_22.userData.sculptComponent = {"id": "hand-r", "name": "Hand R", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Hand R is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.01, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "forearm-r", "attachment": {"parentSocket": "forearm-r-socket", "localStart": [0, -0.34, 0.005], "localEnd": [0, -0.34, 0.005], "contactType": "socket-overlap", "baseRadius": 0.025, "endRadius": 0.025, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.08, "height": 0.13, "depth": 0.05, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.34, 0.005], "rotation": [0, 0, 0], "scale": [0.08, 0.13, 0.05]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hand-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-hand"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_hand_r_22.userData.actionProfile = {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hand-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}};
  (nodes["forearm-r"] ?? root).add(node_hand_r_22);
  nodes["hand-r"] = node_hand_r_22;
  const mesh_hand_r_22Geometry = endpoint_hand_r_22
    ? new THREE.CylinderGeometry(endpoint_hand_r_22.endRadius, endpoint_hand_r_22.baseRadius, endpoint_hand_r_22.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_hand_r_22) {
    mesh_hand_r_22Geometry.scale(0.08, 0.13, 0.05);
  }
  const mesh_hand_r_22 = new THREE.SkinnedMesh(
    mesh_hand_r_22Geometry,
    materialMap["skin"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_hand_r_22.name = "Hand R";
  if (endpoint_hand_r_22) {
    mesh_hand_r_22.position.copy(endpoint_hand_r_22.midpoint);
    mesh_hand_r_22.quaternion.copy(endpoint_hand_r_22.quaternion);
  }
  mesh_hand_r_22.castShadow = options.castShadow ?? true;
  mesh_hand_r_22.receiveShadow = options.receiveShadow ?? true;
  mesh_hand_r_22.userData.sculptComponent = {"id": "hand-r", "name": "Hand R", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "ellipsoid", "topologyClass": "assembled-solid", "topologyRationale": "Hand R is a discrete ellipsoid volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth ellipsoid character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.01, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "forearm-r", "attachment": {"parentSocket": "forearm-r-socket", "localStart": [0, -0.34, 0.005], "localEnd": [0, -0.34, 0.005], "contactType": "socket-overlap", "baseRadius": 0.025, "endRadius": 0.025, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.08, "height": 0.13, "depth": 0.05, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.34, 0.005], "rotation": [0, 0, 0], "scale": [0.08, 0.13, 0.05]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hand-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "skin"}}, "material": "skin", "materialLayers": ["skin"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-hand"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(242, 201, 164, 1.0)", "secondaryAlbedo": "rgba(223, 166, 120, 1.0)", "materialClass": "skin", "materialClassConfidence": 0.8, "evidenceRefs": ["detail-inventory"]}};
  node_hand_r_22.add(mesh_hand_r_22);
  meshes["hand-r"] = mesh_hand_r_22;
  colliders["hand-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["hand-r"] ??= [];
  destructionGroups["hand-r"].push(node_hand_r_22);

  const endpoint_hip_l_23 = makeAttachmentEndpoint(null);
  const node_hip_l_23 = new THREE.Group();
  node_hip_l_23.name = "Hip L (pivot)__pivot";
  node_hip_l_23.scale.set(1, 1, 1);
  if (endpoint_hip_l_23) {
    node_hip_l_23.position.copy(endpoint_hip_l_23.start);
    node_hip_l_23.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_hip_l_23.position.set(0.1, -0.04, 0.0);
    node_hip_l_23.rotation.set(0.0, 0.0, 0.0);
  }
  node_hip_l_23.userData.sculptComponent = {"id": "hip-l", "name": "Hip L (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Hip L (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.032, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "pelvis", "attachment": {"parentSocket": "pelvis-socket", "localStart": [0.1, -0.04, 0], "localEnd": [0.1, -0.04, 0], "contactType": "socket-overlap", "baseRadius": 0.08, "endRadius": 0.08, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.16, "height": 0.16, "depth": 0.16, "units": "m", "confidence": 0.75}, "transform": {"position": [0.1, -0.04, 0], "rotation": [0, 0, 0], "scale": [0.16, 0.16, 0.16]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hip-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "hip-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "hip-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_hip_l_23.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hip-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["pelvis"] ?? root).add(node_hip_l_23);
  nodes["hip-l"] = node_hip_l_23;
  const mesh_hip_l_23Geometry = endpoint_hip_l_23
    ? new THREE.CylinderGeometry(endpoint_hip_l_23.endRadius, endpoint_hip_l_23.baseRadius, endpoint_hip_l_23.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_hip_l_23) {
    mesh_hip_l_23Geometry.scale(0.16, 0.16, 0.16);
  }
  const mesh_hip_l_23 = new THREE.Mesh(
    mesh_hip_l_23Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_hip_l_23.name = "Hip L (pivot)";
  if (endpoint_hip_l_23) {
    mesh_hip_l_23.position.copy(endpoint_hip_l_23.midpoint);
    mesh_hip_l_23.quaternion.copy(endpoint_hip_l_23.quaternion);
  }
  mesh_hip_l_23.castShadow = options.castShadow ?? true;
  mesh_hip_l_23.receiveShadow = options.receiveShadow ?? true;
  mesh_hip_l_23.userData.sculptComponent = {"id": "hip-l", "name": "Hip L (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Hip L (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.032, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "pelvis", "attachment": {"parentSocket": "pelvis-socket", "localStart": [0.1, -0.04, 0], "localEnd": [0.1, -0.04, 0], "contactType": "socket-overlap", "baseRadius": 0.08, "endRadius": 0.08, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.16, "height": 0.16, "depth": 0.16, "units": "m", "confidence": 0.75}, "transform": {"position": [0.1, -0.04, 0], "rotation": [0, 0, 0], "scale": [0.16, 0.16, 0.16]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hip-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "hip-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "hip-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_hip_l_23.add(mesh_hip_l_23);
  meshes["hip-l"] = mesh_hip_l_23;
  colliders["hip-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["hip-l"] ??= [];
  destructionGroups["hip-l"].push(node_hip_l_23);

  const endpoint_hip_r_24 = makeAttachmentEndpoint(null);
  const node_hip_r_24 = new THREE.Group();
  node_hip_r_24.name = "Hip R (pivot)__pivot";
  node_hip_r_24.scale.set(1, 1, 1);
  if (endpoint_hip_r_24) {
    node_hip_r_24.position.copy(endpoint_hip_r_24.start);
    node_hip_r_24.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_hip_r_24.position.set(-0.1, -0.04, 0.0);
    node_hip_r_24.rotation.set(0.0, 0.0, 0.0);
  }
  node_hip_r_24.userData.sculptComponent = {"id": "hip-r", "name": "Hip R (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Hip R (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.032, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "pelvis", "attachment": {"parentSocket": "pelvis-socket", "localStart": [-0.1, -0.04, 0], "localEnd": [-0.1, -0.04, 0], "contactType": "socket-overlap", "baseRadius": 0.08, "endRadius": 0.08, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.16, "height": 0.16, "depth": 0.16, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.1, -0.04, 0], "rotation": [0, 0, 0], "scale": [0.16, 0.16, 0.16]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hip-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "hip-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "hip-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_hip_r_24.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hip-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["pelvis"] ?? root).add(node_hip_r_24);
  nodes["hip-r"] = node_hip_r_24;
  const mesh_hip_r_24Geometry = endpoint_hip_r_24
    ? new THREE.CylinderGeometry(endpoint_hip_r_24.endRadius, endpoint_hip_r_24.baseRadius, endpoint_hip_r_24.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_hip_r_24) {
    mesh_hip_r_24Geometry.scale(0.16, 0.16, 0.16);
  }
  const mesh_hip_r_24 = new THREE.Mesh(
    mesh_hip_r_24Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_hip_r_24.name = "Hip R (pivot)";
  if (endpoint_hip_r_24) {
    mesh_hip_r_24.position.copy(endpoint_hip_r_24.midpoint);
    mesh_hip_r_24.quaternion.copy(endpoint_hip_r_24.quaternion);
  }
  mesh_hip_r_24.castShadow = options.castShadow ?? true;
  mesh_hip_r_24.receiveShadow = options.receiveShadow ?? true;
  mesh_hip_r_24.userData.sculptComponent = {"id": "hip-r", "name": "Hip R (pivot)", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Hip R (pivot) is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.032, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "pelvis", "attachment": {"parentSocket": "pelvis-socket", "localStart": [-0.1, -0.04, 0], "localEnd": [-0.1, -0.04, 0], "contactType": "socket-overlap", "baseRadius": 0.08, "endRadius": 0.08, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.16, "height": 0.16, "depth": 0.16, "units": "m", "confidence": 0.75}, "transform": {"position": [-0.1, -0.04, 0], "rotation": [0, 0, 0], "scale": [0.16, 0.16, 0.16]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "hip-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "hip-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "hip-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_hip_r_24.add(mesh_hip_r_24);
  meshes["hip-r"] = mesh_hip_r_24;
  colliders["hip-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["hip-r"] ??= [];
  destructionGroups["hip-r"].push(node_hip_r_24);

  const attachment_thigh_l_25 = {"parentSocket": "hip-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.082, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_thigh_l_25 = makeAttachmentEndpoint(attachment_thigh_l_25);
  const node_thigh_l_25 = new THREE.Group();
  node_thigh_l_25.name = "Thigh L (trousers)__pivot";
  node_thigh_l_25.scale.set(1, 1, 1);
  if (endpoint_thigh_l_25) {
    node_thigh_l_25.position.copy(endpoint_thigh_l_25.start);
    node_thigh_l_25.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_thigh_l_25.position.set(0.0, 0.0, 0.0);
    node_thigh_l_25.rotation.set(0.0, 0.0, 0.0);
  }
  node_thigh_l_25.userData.sculptComponent = {"id": "thigh-l", "name": "Thigh L (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Thigh L (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.034, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "hip-l", "attachment": {"parentSocket": "hip-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.082, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.17, "height": 0.42, "depth": 0.17, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.17, 0.42, 0.17]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "thigh-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "thigh-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "pants"}, "materialRegions": [{"regionId": "pants", "materialId": "pants", "profileId": "fabric.woven-matte", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\02-pants.png", "bbox": {"x": 836, "y": 596, "width": 54, "height": 44}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0012}}]};
  node_thigh_l_25.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "thigh-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["hip-l"] ?? root).add(node_thigh_l_25);
  nodes["thigh-l"] = node_thigh_l_25;
  const mesh_thigh_l_25Geometry = endpoint_thigh_l_25
    ? new THREE.CylinderGeometry(endpoint_thigh_l_25.endRadius, endpoint_thigh_l_25.baseRadius, endpoint_thigh_l_25.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_thigh_l_25) {
    mesh_thigh_l_25Geometry.scale(0.17, 0.42, 0.17);
  }
  const mesh_thigh_l_25 = new THREE.SkinnedMesh(
    mesh_thigh_l_25Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_thigh_l_25.name = "Thigh L (trousers)";
  if (endpoint_thigh_l_25) {
    mesh_thigh_l_25.position.copy(endpoint_thigh_l_25.midpoint);
    mesh_thigh_l_25.quaternion.copy(endpoint_thigh_l_25.quaternion);
  }
  mesh_thigh_l_25.castShadow = options.castShadow ?? true;
  mesh_thigh_l_25.receiveShadow = options.receiveShadow ?? true;
  mesh_thigh_l_25.userData.sculptComponent = {"id": "thigh-l", "name": "Thigh L (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Thigh L (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.034, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "hip-l", "attachment": {"parentSocket": "hip-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.082, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.17, "height": 0.42, "depth": 0.17, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.17, 0.42, 0.17]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "thigh-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "thigh-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "pants"}, "materialRegions": [{"regionId": "pants", "materialId": "pants", "profileId": "fabric.woven-matte", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\02-pants.png", "bbox": {"x": 836, "y": 596, "width": 54, "height": 44}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0012}}]};
  node_thigh_l_25.add(mesh_thigh_l_25);
  meshes["thigh-l"] = mesh_thigh_l_25;
  colliders["thigh-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["thigh-l"] ??= [];
  destructionGroups["thigh-l"].push(node_thigh_l_25);

  const attachment_thigh_r_26 = {"parentSocket": "hip-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.082, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_thigh_r_26 = makeAttachmentEndpoint(attachment_thigh_r_26);
  const node_thigh_r_26 = new THREE.Group();
  node_thigh_r_26.name = "Thigh R (trousers)__pivot";
  node_thigh_r_26.scale.set(1, 1, 1);
  if (endpoint_thigh_r_26) {
    node_thigh_r_26.position.copy(endpoint_thigh_r_26.start);
    node_thigh_r_26.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_thigh_r_26.position.set(0.0, 0.0, 0.0);
    node_thigh_r_26.rotation.set(0.0, 0.0, 0.0);
  }
  node_thigh_r_26.userData.sculptComponent = {"id": "thigh-r", "name": "Thigh R (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Thigh R (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.034, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "hip-r", "attachment": {"parentSocket": "hip-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.082, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.17, "height": 0.42, "depth": 0.17, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.17, 0.42, 0.17]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "thigh-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "thigh-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_thigh_r_26.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "thigh-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["hip-r"] ?? root).add(node_thigh_r_26);
  nodes["thigh-r"] = node_thigh_r_26;
  const mesh_thigh_r_26Geometry = endpoint_thigh_r_26
    ? new THREE.CylinderGeometry(endpoint_thigh_r_26.endRadius, endpoint_thigh_r_26.baseRadius, endpoint_thigh_r_26.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_thigh_r_26) {
    mesh_thigh_r_26Geometry.scale(0.17, 0.42, 0.17);
  }
  const mesh_thigh_r_26 = new THREE.SkinnedMesh(
    mesh_thigh_r_26Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_thigh_r_26.name = "Thigh R (trousers)";
  if (endpoint_thigh_r_26) {
    mesh_thigh_r_26.position.copy(endpoint_thigh_r_26.midpoint);
    mesh_thigh_r_26.quaternion.copy(endpoint_thigh_r_26.quaternion);
  }
  mesh_thigh_r_26.castShadow = options.castShadow ?? true;
  mesh_thigh_r_26.receiveShadow = options.receiveShadow ?? true;
  mesh_thigh_r_26.userData.sculptComponent = {"id": "thigh-r", "name": "Thigh R (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Thigh R (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.034, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "hip-r", "attachment": {"parentSocket": "hip-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.082, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.17, "height": 0.42, "depth": 0.17, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.17, 0.42, 0.17]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "thigh-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "thigh-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_thigh_r_26.add(mesh_thigh_r_26);
  meshes["thigh-r"] = mesh_thigh_r_26;
  colliders["thigh-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["thigh-r"] ??= [];
  destructionGroups["thigh-r"].push(node_thigh_r_26);

  const endpoint_knee_l_27 = makeAttachmentEndpoint(null);
  const node_knee_l_27 = new THREE.Group();
  node_knee_l_27.name = "Knee L__pivot";
  node_knee_l_27.scale.set(1, 1, 1);
  if (endpoint_knee_l_27) {
    node_knee_l_27.position.copy(endpoint_knee_l_27.start);
    node_knee_l_27.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_knee_l_27.position.set(0.0, -0.42, 0.0);
    node_knee_l_27.rotation.set(0.0, 0.0, 0.0);
  }
  node_knee_l_27.userData.sculptComponent = {"id": "knee-l", "name": "Knee L", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Knee L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.024, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "thigh-l", "attachment": {"parentSocket": "thigh-l-socket", "localStart": [0, -0.42, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.06, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.12, "height": 0.12, "depth": 0.12, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.42, 0], "rotation": [0, 0, 0], "scale": [0.12, 0.12, 0.12]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "knee-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "knee-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "knee-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["knee-crease"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_knee_l_27.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "knee-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["thigh-l"] ?? root).add(node_knee_l_27);
  nodes["knee-l"] = node_knee_l_27;
  const mesh_knee_l_27Geometry = endpoint_knee_l_27
    ? new THREE.CylinderGeometry(endpoint_knee_l_27.endRadius, endpoint_knee_l_27.baseRadius, endpoint_knee_l_27.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_knee_l_27) {
    mesh_knee_l_27Geometry.scale(0.12, 0.12, 0.12);
  }
  const mesh_knee_l_27 = new THREE.Mesh(
    mesh_knee_l_27Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_knee_l_27.name = "Knee L";
  if (endpoint_knee_l_27) {
    mesh_knee_l_27.position.copy(endpoint_knee_l_27.midpoint);
    mesh_knee_l_27.quaternion.copy(endpoint_knee_l_27.quaternion);
  }
  mesh_knee_l_27.castShadow = options.castShadow ?? true;
  mesh_knee_l_27.receiveShadow = options.receiveShadow ?? true;
  mesh_knee_l_27.userData.sculptComponent = {"id": "knee-l", "name": "Knee L", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Knee L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.024, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "thigh-l", "attachment": {"parentSocket": "thigh-l-socket", "localStart": [0, -0.42, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.06, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.12, "height": 0.12, "depth": 0.12, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.42, 0], "rotation": [0, 0, 0], "scale": [0.12, 0.12, 0.12]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "knee-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "knee-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "knee-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["knee-crease"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_knee_l_27.add(mesh_knee_l_27);
  meshes["knee-l"] = mesh_knee_l_27;
  colliders["knee-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["knee-l"] ??= [];
  destructionGroups["knee-l"].push(node_knee_l_27);

  const endpoint_knee_r_28 = makeAttachmentEndpoint(null);
  const node_knee_r_28 = new THREE.Group();
  node_knee_r_28.name = "Knee R__pivot";
  node_knee_r_28.scale.set(1, 1, 1);
  if (endpoint_knee_r_28) {
    node_knee_r_28.position.copy(endpoint_knee_r_28.start);
    node_knee_r_28.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_knee_r_28.position.set(0.0, -0.42, 0.0);
    node_knee_r_28.rotation.set(0.0, 0.0, 0.0);
  }
  node_knee_r_28.userData.sculptComponent = {"id": "knee-r", "name": "Knee R", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Knee R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.024, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "thigh-r", "attachment": {"parentSocket": "thigh-r-socket", "localStart": [0, -0.42, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.06, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.12, "height": 0.12, "depth": 0.12, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.42, 0], "rotation": [0, 0, 0], "scale": [0.12, 0.12, 0.12]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "knee-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "knee-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "knee-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["knee-crease"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_knee_r_28.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "knee-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["thigh-r"] ?? root).add(node_knee_r_28);
  nodes["knee-r"] = node_knee_r_28;
  const mesh_knee_r_28Geometry = endpoint_knee_r_28
    ? new THREE.CylinderGeometry(endpoint_knee_r_28.endRadius, endpoint_knee_r_28.baseRadius, endpoint_knee_r_28.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_knee_r_28) {
    mesh_knee_r_28Geometry.scale(0.12, 0.12, 0.12);
  }
  const mesh_knee_r_28 = new THREE.Mesh(
    mesh_knee_r_28Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_knee_r_28.name = "Knee R";
  if (endpoint_knee_r_28) {
    mesh_knee_r_28.position.copy(endpoint_knee_r_28.midpoint);
    mesh_knee_r_28.quaternion.copy(endpoint_knee_r_28.quaternion);
  }
  mesh_knee_r_28.castShadow = options.castShadow ?? true;
  mesh_knee_r_28.receiveShadow = options.receiveShadow ?? true;
  mesh_knee_r_28.userData.sculptComponent = {"id": "knee-r", "name": "Knee R", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Knee R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.024, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "thigh-r", "attachment": {"parentSocket": "thigh-r-socket", "localStart": [0, -0.42, 0], "localEnd": [0, -0.42, 0], "contactType": "socket-overlap", "baseRadius": 0.06, "endRadius": 0.06, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.12, "height": 0.12, "depth": 0.12, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.42, 0], "rotation": [0, 0, 0], "scale": [0.12, 0.12, 0.12]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "knee-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "knee-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [{"id": "knee-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": ["knee-crease"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_knee_r_28.add(mesh_knee_r_28);
  meshes["knee-r"] = mesh_knee_r_28;
  colliders["knee-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["knee-r"] ??= [];
  destructionGroups["knee-r"].push(node_knee_r_28);

  const attachment_shin_l_29 = {"parentSocket": "knee-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.058, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_shin_l_29 = makeAttachmentEndpoint(attachment_shin_l_29);
  const node_shin_l_29 = new THREE.Group();
  node_shin_l_29.name = "Shin L (trousers)__pivot";
  node_shin_l_29.scale.set(1, 1, 1);
  if (endpoint_shin_l_29) {
    node_shin_l_29.position.copy(endpoint_shin_l_29.start);
    node_shin_l_29.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_shin_l_29.position.set(0.0, 0.0, 0.0);
    node_shin_l_29.rotation.set(0.0, 0.0, 0.0);
  }
  node_shin_l_29.userData.sculptComponent = {"id": "shin-l", "name": "Shin L (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Shin L (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "knee-l", "attachment": {"parentSocket": "knee-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.058, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.4, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.4, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shin-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "shin-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_shin_l_29.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shin-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["knee-l"] ?? root).add(node_shin_l_29);
  nodes["shin-l"] = node_shin_l_29;
  const mesh_shin_l_29Geometry = endpoint_shin_l_29
    ? new THREE.CylinderGeometry(endpoint_shin_l_29.endRadius, endpoint_shin_l_29.baseRadius, endpoint_shin_l_29.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_shin_l_29) {
    mesh_shin_l_29Geometry.scale(0.13, 0.4, 0.13);
  }
  const mesh_shin_l_29 = new THREE.SkinnedMesh(
    mesh_shin_l_29Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_shin_l_29.name = "Shin L (trousers)";
  if (endpoint_shin_l_29) {
    mesh_shin_l_29.position.copy(endpoint_shin_l_29.midpoint);
    mesh_shin_l_29.quaternion.copy(endpoint_shin_l_29.quaternion);
  }
  mesh_shin_l_29.castShadow = options.castShadow ?? true;
  mesh_shin_l_29.receiveShadow = options.receiveShadow ?? true;
  mesh_shin_l_29.userData.sculptComponent = {"id": "shin-l", "name": "Shin L (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Shin L (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "knee-l", "attachment": {"parentSocket": "knee-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.058, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.4, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.4, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shin-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "shin-l-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_shin_l_29.add(mesh_shin_l_29);
  meshes["shin-l"] = mesh_shin_l_29;
  colliders["shin-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["shin-l"] ??= [];
  destructionGroups["shin-l"].push(node_shin_l_29);

  const attachment_shin_r_30 = {"parentSocket": "knee-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.058, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_shin_r_30 = makeAttachmentEndpoint(attachment_shin_r_30);
  const node_shin_r_30 = new THREE.Group();
  node_shin_r_30.name = "Shin R (trousers)__pivot";
  node_shin_r_30.scale.set(1, 1, 1);
  if (endpoint_shin_r_30) {
    node_shin_r_30.position.copy(endpoint_shin_r_30.start);
    node_shin_r_30.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_shin_r_30.position.set(0.0, 0.0, 0.0);
    node_shin_r_30.rotation.set(0.0, 0.0, 0.0);
  }
  node_shin_r_30.userData.sculptComponent = {"id": "shin-r", "name": "Shin R (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Shin R (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "knee-r", "attachment": {"parentSocket": "knee-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.058, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.4, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.4, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shin-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "shin-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_shin_r_30.userData.actionProfile = {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shin-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["knee-r"] ?? root).add(node_shin_r_30);
  nodes["shin-r"] = node_shin_r_30;
  const mesh_shin_r_30Geometry = endpoint_shin_r_30
    ? new THREE.CylinderGeometry(endpoint_shin_r_30.endRadius, endpoint_shin_r_30.baseRadius, endpoint_shin_r_30.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_shin_r_30) {
    mesh_shin_r_30Geometry.scale(0.13, 0.4, 0.13);
  }
  const mesh_shin_r_30 = new THREE.SkinnedMesh(
    mesh_shin_r_30Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_shin_r_30.name = "Shin R (trousers)";
  if (endpoint_shin_r_30) {
    mesh_shin_r_30.position.copy(endpoint_shin_r_30.midpoint);
    mesh_shin_r_30.quaternion.copy(endpoint_shin_r_30.quaternion);
  }
  mesh_shin_r_30.castShadow = options.castShadow ?? true;
  mesh_shin_r_30.receiveShadow = options.receiveShadow ?? true;
  mesh_shin_r_30.userData.sculptComponent = {"id": "shin-r", "name": "Shin R (trousers)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Shin R (trousers) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.026, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "knee-r", "attachment": {"parentSocket": "knee-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.058, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.13, "height": 0.4, "depth": 0.13, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.13, 0.4, 0.13]}, "actionProfile": {"animationRole": "joint", "pivot": {"mode": "joint", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "shin-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [{"id": "shin-r-pivot", "type": "revolute", "axis": [1, 0, 0], "rangeDegrees": [-170, 170]}], "seams": [], "localFeatures": ["trouser-leg"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_shin_r_30.add(mesh_shin_r_30);
  meshes["shin-r"] = mesh_shin_r_30;
  colliders["shin-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["shin-r"] ??= [];
  destructionGroups["shin-r"].push(node_shin_r_30);

  const endpoint_ankle_l_31 = makeAttachmentEndpoint(null);
  const node_ankle_l_31 = new THREE.Group();
  node_ankle_l_31.name = "Ankle L__pivot";
  node_ankle_l_31.scale.set(1, 1, 1);
  if (endpoint_ankle_l_31) {
    node_ankle_l_31.position.copy(endpoint_ankle_l_31.start);
    node_ankle_l_31.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_ankle_l_31.position.set(0.0, -0.4, 0.0);
    node_ankle_l_31.rotation.set(0.0, 0.0, 0.0);
  }
  node_ankle_l_31.userData.sculptComponent = {"id": "ankle-l", "name": "Ankle L", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ankle L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shin-l", "attachment": {"parentSocket": "shin-l-socket", "localStart": [0, -0.4, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.045, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.09, "height": 0.09, "depth": 0.09, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.4, 0], "rotation": [0, 0, 0], "scale": [0.09, 0.09, 0.09]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ankle-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [{"id": "ankle-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_ankle_l_31.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ankle-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["shin-l"] ?? root).add(node_ankle_l_31);
  nodes["ankle-l"] = node_ankle_l_31;
  const mesh_ankle_l_31Geometry = endpoint_ankle_l_31
    ? new THREE.CylinderGeometry(endpoint_ankle_l_31.endRadius, endpoint_ankle_l_31.baseRadius, endpoint_ankle_l_31.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_ankle_l_31) {
    mesh_ankle_l_31Geometry.scale(0.09, 0.09, 0.09);
  }
  const mesh_ankle_l_31 = new THREE.Mesh(
    mesh_ankle_l_31Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_ankle_l_31.name = "Ankle L";
  if (endpoint_ankle_l_31) {
    mesh_ankle_l_31.position.copy(endpoint_ankle_l_31.midpoint);
    mesh_ankle_l_31.quaternion.copy(endpoint_ankle_l_31.quaternion);
  }
  mesh_ankle_l_31.castShadow = options.castShadow ?? true;
  mesh_ankle_l_31.receiveShadow = options.receiveShadow ?? true;
  mesh_ankle_l_31.userData.sculptComponent = {"id": "ankle-l", "name": "Ankle L", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ankle L is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shin-l", "attachment": {"parentSocket": "shin-l-socket", "localStart": [0, -0.4, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.045, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.09, "height": 0.09, "depth": 0.09, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.4, 0], "rotation": [0, 0, 0], "scale": [0.09, 0.09, 0.09]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ankle-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [{"id": "ankle-l-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_ankle_l_31.add(mesh_ankle_l_31);
  meshes["ankle-l"] = mesh_ankle_l_31;
  colliders["ankle-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["ankle-l"] ??= [];
  destructionGroups["ankle-l"].push(node_ankle_l_31);

  const endpoint_ankle_r_32 = makeAttachmentEndpoint(null);
  const node_ankle_r_32 = new THREE.Group();
  node_ankle_r_32.name = "Ankle R__pivot";
  node_ankle_r_32.scale.set(1, 1, 1);
  if (endpoint_ankle_r_32) {
    node_ankle_r_32.position.copy(endpoint_ankle_r_32.start);
    node_ankle_r_32.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_ankle_r_32.position.set(0.0, -0.4, 0.0);
    node_ankle_r_32.rotation.set(0.0, 0.0, 0.0);
  }
  node_ankle_r_32.userData.sculptComponent = {"id": "ankle-r", "name": "Ankle R", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ankle R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shin-r", "attachment": {"parentSocket": "shin-r-socket", "localStart": [0, -0.4, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.045, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.09, "height": 0.09, "depth": 0.09, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.4, 0], "rotation": [0, 0, 0], "scale": [0.09, 0.09, 0.09]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ankle-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [{"id": "ankle-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_ankle_r_32.userData.actionProfile = {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ankle-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}};
  (nodes["shin-r"] ?? root).add(node_ankle_r_32);
  nodes["ankle-r"] = node_ankle_r_32;
  const mesh_ankle_r_32Geometry = endpoint_ankle_r_32
    ? new THREE.CylinderGeometry(endpoint_ankle_r_32.endRadius, endpoint_ankle_r_32.baseRadius, endpoint_ankle_r_32.length, 32, 12)
    : new THREE.SphereGeometry(0.5, 64, 40);
  if (!endpoint_ankle_r_32) {
    mesh_ankle_r_32Geometry.scale(0.09, 0.09, 0.09);
  }
  const mesh_ankle_r_32 = new THREE.Mesh(
    mesh_ankle_r_32Geometry,
    materialMap["pants"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_ankle_r_32.name = "Ankle R";
  if (endpoint_ankle_r_32) {
    mesh_ankle_r_32.position.copy(endpoint_ankle_r_32.midpoint);
    mesh_ankle_r_32.quaternion.copy(endpoint_ankle_r_32.quaternion);
  }
  mesh_ankle_r_32.castShadow = options.castShadow ?? true;
  mesh_ankle_r_32.receiveShadow = options.receiveShadow ?? true;
  mesh_ankle_r_32.userData.sculptComponent = {"id": "ankle-r", "name": "Ankle R", "level": "meso", "role": "joint", "importance": 0.8, "confidence": 0.75, "primitive": "sphere", "topologyClass": "assembled-solid", "topologyRationale": "Ankle R is a discrete sphere volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth sphere character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "shin-r", "attachment": {"parentSocket": "shin-r-socket", "localStart": [0, -0.4, 0], "localEnd": [0, -0.4, 0], "contactType": "socket-overlap", "baseRadius": 0.045, "endRadius": 0.045, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.09, "height": 0.09, "depth": 0.09, "units": "m", "confidence": 0.75}, "transform": {"position": [0, -0.4, 0], "rotation": [0, 0, 0], "scale": [0.09, 0.09, 0.09]}, "actionProfile": {"animationRole": "static", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "ankle-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "pants"}}, "material": "pants", "materialLayers": ["pants"], "deformations": [], "joints": [], "seams": [{"id": "ankle-r-seam", "type": "socket-overlap", "note": "rounded overlap hides joint seam under cel outline"}], "localFeatures": [], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(38, 38, 46, 1.0)", "secondaryAlbedo": "rgba(23, 23, 29, 1.0)", "materialClass": "fabric", "materialClassConfidence": 0.85, "evidenceRefs": ["detail-inventory"]}};
  node_ankle_r_32.add(mesh_ankle_r_32);
  meshes["ankle-r"] = mesh_ankle_r_32;
  colliders["ankle-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["ankle-r"] ??= [];
  destructionGroups["ankle-r"].push(node_ankle_r_32);

  const attachment_foot_l_33 = {"parentSocket": "ankle-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.03, 0.22], "contactType": "socket-overlap", "baseRadius": 0.052, "endRadius": 0.042, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_foot_l_33 = makeAttachmentEndpoint(attachment_foot_l_33);
  const node_foot_l_33 = new THREE.Group();
  node_foot_l_33.name = "Foot L (shoe)__pivot";
  node_foot_l_33.scale.set(1, 1, 1);
  if (endpoint_foot_l_33) {
    node_foot_l_33.position.copy(endpoint_foot_l_33.start);
    node_foot_l_33.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_foot_l_33.position.set(0.0, 0.0, 0.0);
    node_foot_l_33.rotation.set(0.0, 0.0, 0.0);
  }
  node_foot_l_33.userData.sculptComponent = {"id": "foot-l", "name": "Foot L (shoe)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Foot L (shoe) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "ankle-l", "attachment": {"parentSocket": "ankle-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.03, 0.22], "contactType": "socket-overlap", "baseRadius": 0.052, "endRadius": 0.042, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.09, "depth": 0.28, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.09, 0.28]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "foot-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shoes"}}, "material": "shoes", "materialLayers": ["shoes"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-sole-stripe"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(46, 46, 54, 1.0)", "secondaryAlbedo": "rgba(29, 29, 36, 1.0)", "materialClass": "rubber", "materialClassConfidence": 0.7, "evidenceRefs": ["detail-inventory"]}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "shoes"}, "materialRegions": [{"regionId": "shoes", "materialId": "shoes", "profileId": "rubber.matte", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\04-shoes.png", "bbox": {"x": 840, "y": 633, "width": 42, "height": 24}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0005}}]};
  node_foot_l_33.userData.actionProfile = {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "foot-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shoes"}};
  (nodes["ankle-l"] ?? root).add(node_foot_l_33);
  nodes["foot-l"] = node_foot_l_33;
  const mesh_foot_l_33Geometry = endpoint_foot_l_33
    ? new THREE.CylinderGeometry(endpoint_foot_l_33.endRadius, endpoint_foot_l_33.baseRadius, endpoint_foot_l_33.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_foot_l_33) {
    mesh_foot_l_33Geometry.scale(0.11, 0.09, 0.28);
  }
  const mesh_foot_l_33 = new THREE.SkinnedMesh(
    mesh_foot_l_33Geometry,
    materialMap["shoes"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_foot_l_33.name = "Foot L (shoe)";
  if (endpoint_foot_l_33) {
    mesh_foot_l_33.position.copy(endpoint_foot_l_33.midpoint);
    mesh_foot_l_33.quaternion.copy(endpoint_foot_l_33.quaternion);
  }
  mesh_foot_l_33.castShadow = options.castShadow ?? true;
  mesh_foot_l_33.receiveShadow = options.receiveShadow ?? true;
  mesh_foot_l_33.userData.sculptComponent = {"id": "foot-l", "name": "Foot L (shoe)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Foot L (shoe) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "ankle-l", "attachment": {"parentSocket": "ankle-l-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.03, 0.22], "contactType": "socket-overlap", "baseRadius": 0.052, "endRadius": 0.042, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.09, "depth": 0.28, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.09, 0.28]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "foot-l", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shoes"}}, "material": "shoes", "materialLayers": ["shoes"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-sole-stripe"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(46, 46, 54, 1.0)", "secondaryAlbedo": "rgba(29, 29, 36, 1.0)", "materialClass": "rubber", "materialClassConfidence": 0.7, "evidenceRefs": ["detail-inventory"]}, "uvContract": {"status": "unwrapped", "strategy": "generated procedural coordinates", "materialId": "shoes"}, "materialRegions": [{"regionId": "shoes", "materialId": "shoes", "profileId": "rubber.matte", "crop": {"path": "C:\\Users\\prabhat\\OneDrive\\Desktop\\codingbase\\Video\\Soccer_Racer\\.img2threejs\\material-evidence\\04-shoes.png", "bbox": {"x": 840, "y": 633, "width": 42, "height": 24}, "sourceWidth": 1920, "sourceHeight": 1072, "loaderWarnings": [], "coverage": 0.0005}}]};
  node_foot_l_33.add(mesh_foot_l_33);
  meshes["foot-l"] = mesh_foot_l_33;
  colliders["foot-l"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["foot-l"] ??= [];
  destructionGroups["foot-l"].push(node_foot_l_33);

  const attachment_foot_r_34 = {"parentSocket": "ankle-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.03, 0.22], "contactType": "socket-overlap", "baseRadius": 0.052, "endRadius": 0.042, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]};
  const endpoint_foot_r_34 = makeAttachmentEndpoint(attachment_foot_r_34);
  const node_foot_r_34 = new THREE.Group();
  node_foot_r_34.name = "Foot R (shoe)__pivot";
  node_foot_r_34.scale.set(1, 1, 1);
  if (endpoint_foot_r_34) {
    node_foot_r_34.position.copy(endpoint_foot_r_34.start);
    node_foot_r_34.rotation.set(0.0, 0.0, 0.0);
  } else {
    node_foot_r_34.position.set(0.0, 0.0, 0.0);
    node_foot_r_34.rotation.set(0.0, 0.0, 0.0);
  }
  node_foot_r_34.userData.sculptComponent = {"id": "foot-r", "name": "Foot R (shoe)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Foot R (shoe) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "ankle-r", "attachment": {"parentSocket": "ankle-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.03, 0.22], "contactType": "socket-overlap", "baseRadius": 0.052, "endRadius": 0.042, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.09, "depth": 0.28, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.09, 0.28]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "foot-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shoes"}}, "material": "shoes", "materialLayers": ["shoes"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-sole-stripe"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(46, 46, 54, 1.0)", "secondaryAlbedo": "rgba(29, 29, 36, 1.0)", "materialClass": "rubber", "materialClassConfidence": 0.7, "evidenceRefs": ["detail-inventory"]}};
  node_foot_r_34.userData.actionProfile = {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "foot-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shoes"}};
  (nodes["ankle-r"] ?? root).add(node_foot_r_34);
  nodes["foot-r"] = node_foot_r_34;
  const mesh_foot_r_34Geometry = endpoint_foot_r_34
    ? new THREE.CylinderGeometry(endpoint_foot_r_34.endRadius, endpoint_foot_r_34.baseRadius, endpoint_foot_r_34.length, 32, 12)
    : buildWatertightCapsule(0.35, 0.7, 16, 32, 1);
  if (!endpoint_foot_r_34) {
    mesh_foot_r_34Geometry.scale(0.11, 0.09, 0.28);
  }
  const mesh_foot_r_34 = new THREE.SkinnedMesh(
    mesh_foot_r_34Geometry,
    materialMap["shoes"] ?? new THREE.MeshStandardMaterial({ color: 0x888888 })
  );
  mesh_foot_r_34.name = "Foot R (shoe)";
  if (endpoint_foot_r_34) {
    mesh_foot_r_34.position.copy(endpoint_foot_r_34.midpoint);
    mesh_foot_r_34.quaternion.copy(endpoint_foot_r_34.quaternion);
  }
  mesh_foot_r_34.castShadow = options.castShadow ?? true;
  mesh_foot_r_34.receiveShadow = options.receiveShadow ?? true;
  mesh_foot_r_34.userData.sculptComponent = {"id": "foot-r", "name": "Foot R (shoe)", "level": "meso", "role": "limb", "importance": 0.8, "confidence": 0.75, "primitive": "capsule", "topologyClass": "assembled-solid", "topologyRationale": "Foot R (shoe) is a discrete capsule volume joined to its parent at a socket overlap, smooth-shaded; proportions from the 7.5-head target in anatomy evidence, not a continuous sculpt shell.", "geometryDescriptor": {"topologyIntent": "stylized smooth capsule character part", "edgeTreatment": {"type": "rounded", "bevelRadius": 0.018, "segments": 2}, "deformationStack": [], "uvStrategy": "generated procedural coordinates", "normalStrategy": "smooth vertex normals"}, "parent": "ankle-r", "attachment": {"parentSocket": "ankle-r-socket", "localStart": [0, 0, 0], "localEnd": [0, -0.03, 0.22], "contactType": "socket-overlap", "baseRadius": 0.052, "endRadius": 0.042, "embedDepth": 0.02, "gapTolerance": 0.01, "evidenceRefs": ["full-object"]}, "dimensions": {"width": 0.11, "height": 0.09, "depth": 0.28, "units": "m", "confidence": 0.75}, "transform": {"position": [0, 0, 0], "rotation": [0, 0, 0], "scale": [0.11, 0.09, 0.28]}, "actionProfile": {"animationRole": "attached", "pivot": {"mode": "center", "localPosition": [0, 0, 0], "axis": [1, 0, 0], "confidence": 0.75}, "transformChannels": {"translate": true, "rotate": true, "scale": true, "bend": false, "twist": false, "detach": false, "visibility": true, "materialState": false}, "sockets": [], "collider": {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"}, "constraints": [], "destruction": {"breakable": false, "fractureGroup": "foot-r", "seamRefs": [], "detachableFragments": [], "breakImpulse": 0, "debrisMaterial": "shoes"}}, "material": "shoes", "materialLayers": ["shoes"], "deformations": [], "joints": [], "seams": [], "localFeatures": ["pale-sole-stripe"], "surfaceDetail": {"macroRoughness": 0.05, "microRoughness": 0.08, "bumpAmplitude": 0.001, "normalPattern": "", "displacementPattern": "", "occlusionPattern": "cel violet shadow band at socket overlaps", "edgeWearPattern": "", "notes": "flat cel game finish"}, "evidenceRefs": ["full-object"], "details": [], "fidelityTier": "feature", "colorMaterialRecipe": {"dominantAlbedo": "rgba(46, 46, 54, 1.0)", "secondaryAlbedo": "rgba(29, 29, 36, 1.0)", "materialClass": "rubber", "materialClassConfidence": 0.7, "evidenceRefs": ["detail-inventory"]}};
  node_foot_r_34.add(mesh_foot_r_34);
  meshes["foot-r"] = mesh_foot_r_34;
  colliders["foot-r"] = {"type": "capsule", "offset": [0, 0, 0], "scale": [1, 1, 1], "isTrigger": false, "notes": "game capsule proxy"};
  destructionGroups["foot-r"] ??= [];
  destructionGroups["foot-r"].push(node_foot_r_34);

  // standProud: hold these components outside the surfaces they cover.
  if (meshes["hair"] && nodes["head"]) {
    applyStandProud(
      meshes["hair"].geometry,
      meshes["hair"],
      nodes["head"],
      {"rings": [[-0.13, 2.1e-05, 2.2000000000000003e-05, 0.0], [-0.10833342, 0.05804085, 0.060804699999999996, 0.0], [-0.08666658000000001, 0.07826237999999999, 0.08198916, 0.0], [-0.065, 0.09093272999999999, 0.09526285999999999, 0.0], [-0.043333420000000004, 0.09899505, 0.1037091, 0.0], [-0.02166658, 0.10353146999999999, 0.10846154, 0.0], [0.0, 0.105, 0.11, 0.0], [0.02166658, 0.10353146999999999, 0.10846154, 0.0], [0.043333420000000004, 0.09899505, 0.1037091, 0.0], [0.065, 0.09093272999999999, 0.09526285999999999, 0.0], [0.08666658000000001, 0.07826237999999999, 0.08198916, 0.0], [0.10833342, 0.05804085, 0.060804699999999996, 0.0], [0.13, 2.1e-05, 2.2000000000000003e-05, 0.0]]},
      0.012,
      0.06,
    );
  }

  // PLAN_1.5 WS-C slice 1: bone hierarchy from spec.rig. Model-space joints are
  // converted to parent-local offsets here. Nothing is bound yet (rig.bound === false).
  const bones: Record<string, THREE.Bone> = {};
  const boneOrder: string[] = [];
  const bone_pelvis = new THREE.Bone();
  bone_pelvis.name = "pelvis";
  bone_pelvis.position.set(0.0, -0.294, 0.0);
  root.add(bone_pelvis);
  bones["pelvis"] = bone_pelvis;
  boneOrder.push("pelvis");
  const bone_abdomen = new THREE.Bone();
  bone_abdomen.name = "abdomen";
  bone_abdomen.position.set(0.0, 0.02799999999999997, 0.0);
  bone_pelvis.add(bone_abdomen);
  bones["abdomen"] = bone_abdomen;
  boneOrder.push("abdomen");
  const bone_chest = new THREE.Bone();
  bone_chest.name = "chest";
  bone_chest.position.set(0.0, 0.3528, 0.0028);
  bone_abdomen.add(bone_chest);
  bones["chest"] = bone_chest;
  boneOrder.push("chest");
  const bone_clavicle_l = new THREE.Bone();
  bone_clavicle_l.name = "clavicle-l";
  bone_clavicle_l.position.set(0.04256, 0.47040000000000004, 0.005599999999999999);
  bone_chest.add(bone_clavicle_l);
  bones["clavicle-l"] = bone_clavicle_l;
  boneOrder.push("clavicle-l");
  const bone_clavicle_r = new THREE.Bone();
  bone_clavicle_r.name = "clavicle-r";
  bone_clavicle_r.position.set(-0.04256, 0.47040000000000004, 0.005599999999999999);
  bone_chest.add(bone_clavicle_r);
  bones["clavicle-r"] = bone_clavicle_r;
  boneOrder.push("clavicle-r");
  const bone_thigh_l = new THREE.Bone();
  bone_thigh_l.name = "thigh-l";
  bone_thigh_l.position.set(0.0882, -0.07420000000000004, 0.0056);
  bone_pelvis.add(bone_thigh_l);
  bones["thigh-l"] = bone_thigh_l;
  boneOrder.push("thigh-l");
  const bone_shin_l = new THREE.Bone();
  bone_shin_l.name = "shin-l";
  bone_shin_l.position.set(0.0, -0.53424, 0.0);
  bone_thigh_l.add(bone_shin_l);
  bones["shin-l"] = bone_shin_l;
  boneOrder.push("shin-l");
  const bone_foot_l = new THREE.Bone();
  bone_foot_l.name = "foot-l";
  bone_foot_l.position.set(0.0, -0.4877600000000001, 0.0392);
  bone_shin_l.add(bone_foot_l);
  bones["foot-l"] = bone_foot_l;
  boneOrder.push("foot-l");
  const bone_thigh_r = new THREE.Bone();
  bone_thigh_r.name = "thigh-r";
  bone_thigh_r.position.set(-0.0882, -0.07420000000000004, 0.0056);
  bone_pelvis.add(bone_thigh_r);
  bones["thigh-r"] = bone_thigh_r;
  boneOrder.push("thigh-r");
  const bone_shin_r = new THREE.Bone();
  bone_shin_r.name = "shin-r";
  bone_shin_r.position.set(0.0, -0.53424, 0.0);
  bone_thigh_r.add(bone_shin_r);
  bones["shin-r"] = bone_shin_r;
  boneOrder.push("shin-r");
  const bone_foot_r = new THREE.Bone();
  bone_foot_r.name = "foot-r";
  bone_foot_r.position.set(0.0, -0.4877600000000001, 0.0392);
  bone_shin_r.add(bone_foot_r);
  bones["foot-r"] = bone_foot_r;
  boneOrder.push("foot-r");
  const bone_upper_arm_l = new THREE.Bone();
  bone_upper_arm_l.name = "upper-arm-l";
  bone_upper_arm_l.position.set(0.22344000000000003, -0.005600000000000049, 0.005600000000000001);
  bone_clavicle_l.add(bone_upper_arm_l);
  bones["upper-arm-l"] = bone_upper_arm_l;
  boneOrder.push("upper-arm-l");
  const bone_forearm_l = new THREE.Bone();
  bone_forearm_l.name = "forearm-l";
  bone_forearm_l.position.set(0.0872, -0.43015, 0.0);
  bone_upper_arm_l.add(bone_forearm_l);
  bones["forearm-l"] = bone_forearm_l;
  boneOrder.push("forearm-l");
  const bone_upper_arm_r = new THREE.Bone();
  bone_upper_arm_r.name = "upper-arm-r";
  bone_upper_arm_r.position.set(-0.22344000000000003, -0.005600000000000049, 0.005600000000000001);
  bone_clavicle_r.add(bone_upper_arm_r);
  bones["upper-arm-r"] = bone_upper_arm_r;
  boneOrder.push("upper-arm-r");
  const bone_forearm_r = new THREE.Bone();
  bone_forearm_r.name = "forearm-r";
  bone_forearm_r.position.set(-0.0872, -0.43015, 0.0);
  bone_upper_arm_r.add(bone_forearm_r);
  bones["forearm-r"] = bone_forearm_r;
  boneOrder.push("forearm-r");
  const bone_hand_l = new THREE.Bone();
  bone_hand_l.name = "hand-l";
  bone_hand_l.position.set(0.048350000000000004, -0.401, 0.0);
  bone_forearm_l.add(bone_hand_l);
  bones["hand-l"] = bone_hand_l;
  boneOrder.push("hand-l");
  const bone_hand_r = new THREE.Bone();
  bone_hand_r.name = "hand-r";
  bone_hand_r.position.set(-0.048350000000000004, -0.401, 0.0);
  bone_forearm_r.add(bone_hand_r);
  bones["hand-r"] = bone_hand_r;
  boneOrder.push("hand-r");
  const bone_neck = new THREE.Bone();
  bone_neck.name = "neck";
  bone_neck.position.set(0.0, 0.4648, 0.0028);
  bone_chest.add(bone_neck);
  bones["neck"] = bone_neck;
  boneOrder.push("neck");
  const bone_head = new THREE.Bone();
  bone_head.name = "head";
  bone_head.position.set(0.0, 0.238, 0.0);
  bone_neck.add(bone_head);
  bones["head"] = bone_head;
  boneOrder.push("head");
  const bone_index_l_1 = new THREE.Bone();
  bone_index_l_1.name = "index-l-1";
  bone_index_l_1.position.set(-0.02100000000000002, -0.03763, 0.0027999999999999987);
  bone_hand_l.add(bone_index_l_1);
  bones["index-l-1"] = bone_index_l_1;
  boneOrder.push("index-l-1");
  const bone_index_l_2 = new THREE.Bone();
  bone_index_l_2.name = "index-l-2";
  bone_index_l_2.position.set(0.003520000000000023, -0.029189999999999994, 0.0);
  bone_index_l_1.add(bone_index_l_2);
  bones["index-l-2"] = bone_index_l_2;
  boneOrder.push("index-l-2");
  const bone_index_l_3 = new THREE.Bone();
  bone_index_l_3.name = "index-l-3";
  bone_index_l_3.position.set(0.0024099999999999677, -0.020009999999999972, 0.0);
  bone_index_l_2.add(bone_index_l_3);
  bones["index-l-3"] = bone_index_l_3;
  boneOrder.push("index-l-3");
  const bone_index_r_1 = new THREE.Bone();
  bone_index_r_1.name = "index-r-1";
  bone_index_r_1.position.set(0.02100000000000002, -0.03763, 0.0027999999999999987);
  bone_hand_r.add(bone_index_r_1);
  bones["index-r-1"] = bone_index_r_1;
  boneOrder.push("index-r-1");
  const bone_index_r_2 = new THREE.Bone();
  bone_index_r_2.name = "index-r-2";
  bone_index_r_2.position.set(-0.003520000000000023, -0.029189999999999994, 0.0);
  bone_index_r_1.add(bone_index_r_2);
  bones["index-r-2"] = bone_index_r_2;
  boneOrder.push("index-r-2");
  const bone_index_r_3 = new THREE.Bone();
  bone_index_r_3.name = "index-r-3";
  bone_index_r_3.position.set(-0.0024099999999999677, -0.020009999999999972, 0.0);
  bone_index_r_2.add(bone_index_r_3);
  bones["index-r-3"] = bone_index_r_3;
  boneOrder.push("index-r-3");
  const bone_little_l_1 = new THREE.Bone();
  bone_little_l_1.name = "little-l-1";
  bone_little_l_1.position.set(0.019600000000000006, -0.03763, 0.0027999999999999987);
  bone_hand_l.add(bone_little_l_1);
  bones["little-l-1"] = bone_little_l_1;
  boneOrder.push("little-l-1");
  const bone_little_l_2 = new THREE.Bone();
  bone_little_l_2.name = "little-l-2";
  bone_little_l_2.position.set(0.00267999999999996, -0.022239999999999982, 0.0);
  bone_little_l_1.add(bone_little_l_2);
  bones["little-l-2"] = bone_little_l_2;
  boneOrder.push("little-l-2");
  const bone_little_l_3 = new THREE.Bone();
  bone_little_l_3.name = "little-l-3";
  bone_little_l_3.position.set(0.0019399999999999973, -0.016120000000000023, 0.0);
  bone_little_l_2.add(bone_little_l_3);
  bones["little-l-3"] = bone_little_l_3;
  boneOrder.push("little-l-3");
  const bone_little_r_1 = new THREE.Bone();
  bone_little_r_1.name = "little-r-1";
  bone_little_r_1.position.set(-0.019600000000000006, -0.03763, 0.0027999999999999987);
  bone_hand_r.add(bone_little_r_1);
  bones["little-r-1"] = bone_little_r_1;
  boneOrder.push("little-r-1");
  const bone_little_r_2 = new THREE.Bone();
  bone_little_r_2.name = "little-r-2";
  bone_little_r_2.position.set(-0.00267999999999996, -0.022239999999999982, 0.0);
  bone_little_r_1.add(bone_little_r_2);
  bones["little-r-2"] = bone_little_r_2;
  boneOrder.push("little-r-2");
  const bone_little_r_3 = new THREE.Bone();
  bone_little_r_3.name = "little-r-3";
  bone_little_r_3.position.set(-0.0019399999999999973, -0.016120000000000023, 0.0);
  bone_little_r_2.add(bone_little_r_3);
  bones["little-r-3"] = bone_little_r_3;
  boneOrder.push("little-r-3");
  const bone_middle_l_1 = new THREE.Bone();
  bone_middle_l_1.name = "middle-l-1";
  bone_middle_l_1.position.set(-0.007000000000000006, -0.03763, 0.0027999999999999987);
  bone_hand_l.add(bone_middle_l_1);
  bones["middle-l-1"] = bone_middle_l_1;
  boneOrder.push("middle-l-1");
  const bone_middle_l_2 = new THREE.Bone();
  bone_middle_l_2.name = "middle-l-2";
  bone_middle_l_2.position.set(0.0038499999999999646, -0.03197, 0.0);
  bone_middle_l_1.add(bone_middle_l_2);
  bones["middle-l-2"] = bone_middle_l_2;
  boneOrder.push("middle-l-2");
  const bone_middle_l_3 = new THREE.Bone();
  bone_middle_l_3.name = "middle-l-3";
  bone_middle_l_3.position.set(0.0026800000000000157, -0.022239999999999982, 0.0);
  bone_middle_l_2.add(bone_middle_l_3);
  bones["middle-l-3"] = bone_middle_l_3;
  boneOrder.push("middle-l-3");
  const bone_middle_r_1 = new THREE.Bone();
  bone_middle_r_1.name = "middle-r-1";
  bone_middle_r_1.position.set(0.007000000000000006, -0.03763, 0.0027999999999999987);
  bone_hand_r.add(bone_middle_r_1);
  bones["middle-r-1"] = bone_middle_r_1;
  boneOrder.push("middle-r-1");
  const bone_middle_r_2 = new THREE.Bone();
  bone_middle_r_2.name = "middle-r-2";
  bone_middle_r_2.position.set(-0.0038499999999999646, -0.03197, 0.0);
  bone_middle_r_1.add(bone_middle_r_2);
  bones["middle-r-2"] = bone_middle_r_2;
  boneOrder.push("middle-r-2");
  const bone_middle_r_3 = new THREE.Bone();
  bone_middle_r_3.name = "middle-r-3";
  bone_middle_r_3.position.set(-0.0026800000000000157, -0.022239999999999982, 0.0);
  bone_middle_r_2.add(bone_middle_r_3);
  bones["middle-r-3"] = bone_middle_r_3;
  boneOrder.push("middle-r-3");
  const bone_ring_l_1 = new THREE.Bone();
  bone_ring_l_1.name = "ring-l-1";
  bone_ring_l_1.position.set(0.007000000000000006, -0.03763, 0.0027999999999999987);
  bone_hand_l.add(bone_ring_l_1);
  bones["ring-l-1"] = bone_ring_l_1;
  boneOrder.push("ring-l-1");
  const bone_ring_l_2 = new THREE.Bone();
  bone_ring_l_2.name = "ring-l-2";
  bone_ring_l_2.position.set(0.0035199999999999676, -0.029189999999999994, 0.0);
  bone_ring_l_1.add(bone_ring_l_2);
  bones["ring-l-2"] = bone_ring_l_2;
  boneOrder.push("ring-l-2");
  const bone_ring_l_3 = new THREE.Bone();
  bone_ring_l_3.name = "ring-l-3";
  bone_ring_l_3.position.set(0.0024100000000000232, -0.020009999999999972, 0.0);
  bone_ring_l_2.add(bone_ring_l_3);
  bones["ring-l-3"] = bone_ring_l_3;
  boneOrder.push("ring-l-3");
  const bone_ring_r_1 = new THREE.Bone();
  bone_ring_r_1.name = "ring-r-1";
  bone_ring_r_1.position.set(-0.007000000000000006, -0.03763, 0.0027999999999999987);
  bone_hand_r.add(bone_ring_r_1);
  bones["ring-r-1"] = bone_ring_r_1;
  boneOrder.push("ring-r-1");
  const bone_ring_r_2 = new THREE.Bone();
  bone_ring_r_2.name = "ring-r-2";
  bone_ring_r_2.position.set(-0.0035199999999999676, -0.029189999999999994, 0.0);
  bone_ring_r_1.add(bone_ring_r_2);
  bones["ring-r-2"] = bone_ring_r_2;
  boneOrder.push("ring-r-2");
  const bone_ring_r_3 = new THREE.Bone();
  bone_ring_r_3.name = "ring-r-3";
  bone_ring_r_3.position.set(-0.0024100000000000232, -0.020009999999999972, 0.0);
  bone_ring_r_2.add(bone_ring_r_3);
  bones["ring-r-3"] = bone_ring_r_3;
  boneOrder.push("ring-r-3");
  const bone_thumb_l_1 = new THREE.Bone();
  bone_thumb_l_1.name = "thumb-l-1";
  bone_thumb_l_1.position.set(-0.028000000000000025, -0.005369999999999986, 0.005599999999999999);
  bone_hand_l.add(bone_thumb_l_1);
  bones["thumb-l-1"] = bone_thumb_l_1;
  boneOrder.push("thumb-l-1");
  const bone_thumb_l_2 = new THREE.Bone();
  bone_thumb_l_2.name = "thumb-l-2";
  bone_thumb_l_2.position.set(-0.015119999999999967, -0.013019999999999976, 0.0063);
  bone_thumb_l_1.add(bone_thumb_l_2);
  bones["thumb-l-2"] = bone_thumb_l_2;
  boneOrder.push("thumb-l-2");
  const bone_thumb_l_3 = new THREE.Bone();
  bone_thumb_l_3.name = "thumb-l-3";
  bone_thumb_l_3.position.set(-0.011090000000000044, -0.009550000000000003, 0.004619999999999999);
  bone_thumb_l_2.add(bone_thumb_l_3);
  bones["thumb-l-3"] = bone_thumb_l_3;
  boneOrder.push("thumb-l-3");
  const bone_thumb_r_1 = new THREE.Bone();
  bone_thumb_r_1.name = "thumb-r-1";
  bone_thumb_r_1.position.set(0.028000000000000025, -0.005369999999999986, 0.005599999999999999);
  bone_hand_r.add(bone_thumb_r_1);
  bones["thumb-r-1"] = bone_thumb_r_1;
  boneOrder.push("thumb-r-1");
  const bone_thumb_r_2 = new THREE.Bone();
  bone_thumb_r_2.name = "thumb-r-2";
  bone_thumb_r_2.position.set(0.015119999999999967, -0.013019999999999976, 0.0063);
  bone_thumb_r_1.add(bone_thumb_r_2);
  bones["thumb-r-2"] = bone_thumb_r_2;
  boneOrder.push("thumb-r-2");
  const bone_thumb_r_3 = new THREE.Bone();
  bone_thumb_r_3.name = "thumb-r-3";
  bone_thumb_r_3.position.set(0.011090000000000044, -0.009550000000000003, 0.004619999999999999);
  bone_thumb_r_2.add(bone_thumb_r_3);
  bones["thumb-r-3"] = bone_thumb_r_3;
  boneOrder.push("thumb-r-3");
  // The bones are now in REST position. updateMatrixWorld() before constructing the
  // Skeleton is load-bearing: calculateInverses() reads each bone's CURRENT world matrix,
  // and those inverses are what cancel the rest pose during skinning. Constructed before
  // this call it captures identity matrices, the rest pose never cancels, and every
  // vertex is displaced by its bone's offset at rest. Measured, not assumed --
  // scratchpad/bind_experiment.mjs read (0, 3, 0) for a vertex authored at (0, 2, 0).
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneOrder.map((id) => bones[id]));
  const boneIndexOf = new Map<string, number>(boneOrder.map((id, i) => [id, i]));

  // ---- PLAN_1.5 §4 weight function: ONE function over the complete bone set. No
  // mesh-id or vertex-index branching -- only positions, segment endpoints and the
  // envelope radius derived per §4.3. Ported from forge/stage5_rig/emit_rig.py, which
  // measured max |sum(w) - 1| = 2.98e-8 on executed geometry.
  const BONE_JOINT: Record<string, number[]> = {"pelvis": [0.0, -0.294, 0.0], "abdomen": [0.0, -0.266, 0.0], "chest": [0.0, 0.0868, 0.0028], "clavicle-l": [0.04256, 0.5572, 0.0084], "clavicle-r": [-0.04256, 0.5572, 0.0084], "thigh-l": [0.0882, -0.3682, 0.0056], "shin-l": [0.0882, -0.90244, 0.0056], "foot-l": [0.0882, -1.3902, 0.0448], "thigh-r": [-0.0882, -0.3682, 0.0056], "shin-r": [-0.0882, -0.90244, 0.0056], "foot-r": [-0.0882, -1.3902, 0.0448], "upper-arm-l": [0.266, 0.5516, 0.014], "forearm-l": [0.3532, 0.12145, 0.014], "upper-arm-r": [-0.266, 0.5516, 0.014], "forearm-r": [-0.3532, 0.12145, 0.014], "hand-l": [0.40155, -0.27955, 0.014], "hand-r": [-0.40155, -0.27955, 0.014], "neck": [0.0, 0.5516, 0.0056], "head": [0.0, 0.7896, 0.0056], "index-l-1": [0.38055, -0.31718, 0.0168], "index-l-2": [0.38407, -0.34637, 0.0168], "index-l-3": [0.38648, -0.36638, 0.0168], "index-r-1": [-0.38055, -0.31718, 0.0168], "index-r-2": [-0.38407, -0.34637, 0.0168], "index-r-3": [-0.38648, -0.36638, 0.0168], "little-l-1": [0.42115, -0.31718, 0.0168], "little-l-2": [0.42383, -0.33942, 0.0168], "little-l-3": [0.42577, -0.35554, 0.0168], "little-r-1": [-0.42115, -0.31718, 0.0168], "little-r-2": [-0.42383, -0.33942, 0.0168], "little-r-3": [-0.42577, -0.35554, 0.0168], "middle-l-1": [0.39455, -0.31718, 0.0168], "middle-l-2": [0.3984, -0.34915, 0.0168], "middle-l-3": [0.40108, -0.37139, 0.0168], "middle-r-1": [-0.39455, -0.31718, 0.0168], "middle-r-2": [-0.3984, -0.34915, 0.0168], "middle-r-3": [-0.40108, -0.37139, 0.0168], "ring-l-1": [0.40855, -0.31718, 0.0168], "ring-l-2": [0.41207, -0.34637, 0.0168], "ring-l-3": [0.41448, -0.36638, 0.0168], "ring-r-1": [-0.40855, -0.31718, 0.0168], "ring-r-2": [-0.41207, -0.34637, 0.0168], "ring-r-3": [-0.41448, -0.36638, 0.0168], "thumb-l-1": [0.37355, -0.28492, 0.0196], "thumb-l-2": [0.35843, -0.29794, 0.0259], "thumb-l-3": [0.34734, -0.30749, 0.03052], "thumb-r-1": [-0.37355, -0.28492, 0.0196], "thumb-r-2": [-0.35843, -0.29794, 0.0259], "thumb-r-3": [-0.34734, -0.30749, 0.03052]};
  const BONE_TIP: Record<string, number[]> = {"pelvis": [0.0, -0.266, 0.0], "abdomen": [0.0, 0.0868, 0.0028], "chest": [0.0, 0.5516, 0.0056], "clavicle-l": [0.266, 0.5516, 0.014], "clavicle-r": [-0.266, 0.5516, 0.014], "thigh-l": [0.0882, -0.90244, 0.0056], "shin-l": [0.0882, -1.3902, 0.0448], "foot-l": [0.0882, -1.43486, 0.04839], "thigh-r": [-0.0882, -0.90244, 0.0056], "shin-r": [-0.0882, -1.3902, 0.0448], "foot-r": [-0.0882, -1.43486, 0.04839], "upper-arm-l": [0.3532, 0.12145, 0.014], "forearm-l": [0.40155, -0.27955, 0.014], "upper-arm-r": [-0.3532, 0.12145, 0.014], "forearm-r": [-0.40155, -0.27955, 0.014], "hand-l": [0.39455, -0.31718, 0.0168], "hand-r": [-0.39455, -0.31718, 0.0168], "neck": [0.0, 0.7896, 0.0056], "head": [0.0, 1.1032, 0.0056], "index-l-1": [0.38407, -0.34637, 0.0168], "index-l-2": [0.38648, -0.36638, 0.0168], "index-l-3": [0.38809, -0.37973, 0.0168], "index-r-1": [-0.38407, -0.34637, 0.0168], "index-r-2": [-0.38648, -0.36638, 0.0168], "index-r-3": [-0.38809, -0.37973, 0.0168], "little-l-1": [0.42383, -0.33942, 0.0168], "little-l-2": [0.42577, -0.35554, 0.0168], "little-l-3": [0.42705, -0.3661, 0.0168], "little-r-1": [-0.42383, -0.33942, 0.0168], "little-r-2": [-0.42577, -0.35554, 0.0168], "little-r-3": [-0.42705, -0.3661, 0.0168], "middle-l-1": [0.3984, -0.34915, 0.0168], "middle-l-2": [0.40108, -0.37139, 0.0168], "middle-l-3": [0.40276, -0.38529, 0.0168], "middle-r-1": [-0.3984, -0.34915, 0.0168], "middle-r-2": [-0.40108, -0.37139, 0.0168], "middle-r-3": [-0.40276, -0.38529, 0.0168], "ring-l-1": [0.41207, -0.34637, 0.0168], "ring-l-2": [0.41448, -0.36638, 0.0168], "ring-l-3": [0.41602, -0.37917, 0.0168], "ring-r-1": [-0.41207, -0.34637, 0.0168], "ring-r-2": [-0.41448, -0.36638, 0.0168], "ring-r-3": [-0.41602, -0.37917, 0.0168], "thumb-l-1": [0.35843, -0.29794, 0.0259], "thumb-l-2": [0.34734, -0.30749, 0.03052], "thumb-l-3": [0.33925, -0.31446, 0.03389], "thumb-r-1": [-0.35843, -0.29794, 0.0259], "thumb-r-2": [-0.34734, -0.30749, 0.03052], "thumb-r-3": [-0.33925, -0.31446, 0.03389]};
  const BONE_ENVELOPE: Record<string, number> = {"pelvis": 0.204, "abdomen": 0.03, "chest": 0.03, "clavicle-l": 0.03, "clavicle-r": 0.03, "thigh-l": 0.102, "shin-l": 0.078, "foot-l": 0.168, "thigh-r": 0.102, "shin-r": 0.078, "foot-r": 0.168, "upper-arm-l": 0.066, "forearm-l": 0.057, "upper-arm-r": 0.066, "forearm-r": 0.057, "hand-l": 0.048, "hand-r": 0.048, "neck": 0.066, "head": 0.132, "index-l-1": 0.03, "index-l-2": 0.03, "index-l-3": 0.03, "index-r-1": 0.03, "index-r-2": 0.03, "index-r-3": 0.03, "little-l-1": 0.03, "little-l-2": 0.03, "little-l-3": 0.03, "little-r-1": 0.03, "little-r-2": 0.03, "little-r-3": 0.03, "middle-l-1": 0.03, "middle-l-2": 0.03, "middle-l-3": 0.03, "middle-r-1": 0.03, "middle-r-2": 0.03, "middle-r-3": 0.03, "ring-l-1": 0.03, "ring-l-2": 0.03, "ring-l-3": 0.03, "ring-r-1": 0.03, "ring-r-2": 0.03, "ring-r-3": 0.03, "thumb-l-1": 0.03, "thumb-l-2": 0.03, "thumb-l-3": 0.03, "thumb-r-1": 0.03, "thumb-r-2": 0.03, "thumb-r-3": 0.03};
  const _closest = new THREE.Vector3();
  const distanceToSegment = (p: THREE.Vector3, s: number[], e: number[]): number => {
    const ab = [e[0] - s[0], e[1] - s[1], e[2] - s[2]];
    const ap = [p.x - s[0], p.y - s[1], p.z - s[2]];
    const abLenSq = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    const t = abLenSq > 1e-12
      ? THREE.MathUtils.clamp((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / abLenSq, 0, 1)
      : 0;
    _closest.set(s[0] + ab[0] * t, s[1] + ab[1] * t, s[2] + ab[2] * t);
    return p.distanceTo(_closest);
  };
  const computeVertexWeights = (p: THREE.Vector3) => {
    const scored = boneOrder.map((id) => {
      const d = distanceToSegment(p, BONE_JOINT[id], BONE_TIP[id]);
      const u = d / BONE_ENVELOPE[id];
      const falloff = Math.max(0, 1 - u * u);
      return { id, d, w: falloff * falloff };
    });
    scored.sort((a, b) => b.w - a.w);
    const kept = scored.slice(0, 4);
    const total = kept.reduce((sum, c) => sum + c.w, 0);
    const indices = [0, 0, 0, 0];
    const weights = [0, 0, 0, 0];
    if (total > 0) {
      for (let slot = 0; slot < kept.length; slot++) {
        indices[slot] = boneIndexOf.get(kept[slot].id) ?? 0;
        weights[slot] = kept[slot].w / total;
      }
      return { indices, weights, fallback: false };
    }
    // Mandatory zero-sum fallback (PLAN_1.5 §4 / ADR-8). Without it three.js's own
    // normalizeSkinWeights() rewrites an all-zero vertex to (1,0,0,0) against bone 0
    // regardless of distance, which spikes stray vertices toward the hips. Instead:
    // ignore the envelope and pin weight 1.0 to the absolutely nearest bone.
    let nearest = boneOrder[0];
    let nearestDistance = Infinity;
    for (const id of boneOrder) {
      const d = distanceToSegment(p, BONE_JOINT[id], BONE_TIP[id]);
      if (d < nearestDistance) { nearestDistance = d; nearest = id; }
    }
    indices[0] = boneIndexOf.get(nearest) ?? 0;
    weights[0] = 1;
    return { indices, weights, fallback: true };
  };

  // ---- Bake to model space, weight, and bind.
  //
  // The arrangement below was chosen by measurement, not derivation, because the same
  // geometry can be skinned four plausible ways and three of them are wrong. With a
  // vertex authored at model-space (0, 2, 0) fully weighted to a bone at (0, 1, 0) and
  // that bone rotated +90 degrees about X (correct answer: (0, 1, 1)):
  //
  //   pivot transform kept, bind identity     -> rest pose already wrong, no deformation
  //   pivot transform kept, bind matrixWorld  -> (0, 1.5, 0.5): HALF the correct swing,
  //                                              because the pivot applies on top of skinning
  //   geometry baked, pivot bypassed          -> (0, 1, 1): correct
  //   no pivot at all                         -> (0, 1, 1): correct, and identical
  //
  // The last two agreeing is the finding: what matters is that the mesh's own world
  // transform is identity and its geometry lives in the skeleton's space. So each skinned
  // mesh gets its world matrix folded into its vertex data and is reparented to `root`
  // with an identity transform. Meshes are leaves -- components are added to their pivot
  // Group, never to another mesh -- so reparenting one moves nothing else.
  // No component carries an authored pose, so there is nothing to rest.
  root.updateMatrixWorld(true);
  const skinnedMeshNames: string[] = [];
  let boundCount = 0;
  for (const boneId of boneOrder) {
    const mesh = meshes[boneId];
    if (!mesh) continue;
    const position = mesh.geometry.getAttribute('position');
    if (!position) continue;
    mesh.updateWorldMatrix(true, false);
    // applyMatrix4 mutates the vertex buffer in place and is NOT idempotent: running it
    // twice on one geometry applies the world matrix squared, and every component lands
    // somewhere it has no reason to be -- the model reads as blown apart rather than
    // wrong. Throw rather than skip, because a silent skip would leave a mesh in the
    // wrong space and the failure would resurface later as a subtler misplacement.
    if (mesh.geometry.userData.worldBaked) {
      throw new Error(
        `geometry for '${boneId}' is already world-baked; baking twice squares the ` +
        'world matrix and scatters the parts. Build a fresh factory instead of re-binding.'
      );
    }
    mesh.geometry.applyMatrix4(mesh.matrixWorld);
    mesh.geometry.userData.worldBaked = true;
    root.add(mesh);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.updateMatrixWorld(true);
    // Vertices are model-space now, which is the space the weight function measures in,
    // so no per-vertex matrix multiply is needed any more.
    const count = position.count;
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);
    const vertex = new THREE.Vector3();
    for (let v = 0; v < count; v++) {
      vertex.fromBufferAttribute(position, v);
      const { indices, weights } = computeVertexWeights(vertex);
      for (let slot = 0; slot < 4; slot++) {
        skinIndices[v * 4 + slot] = indices[slot];
        skinWeights[v * 4 + slot] = weights[slot];
      }
    }
    mesh.geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    mesh.geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    skinnedMeshNames.push(boneId);
    const skinned = mesh as THREE.SkinnedMesh;
    if (!skinned.isSkinnedMesh) continue;
    // bindMode is left at its default (AttachedBindMode). The bones live under `root`
    // rather than under any one mesh because a single Skeleton is shared by every skinned
    // mesh and cannot be parented under all of them; with root and each mesh at identity
    // the bone world matrices are the same either way.
    skinned.bind(skeleton, new THREE.Matrix4());
    // A SkinnedMesh's boundingSphere is computed from its REST vertex data and is not
    // recomputed when bones move, so a posed limb that swings outside its rest bounds gets
    // culled and vanishes -- worse, it vanishes only from certain camera angles, which
    // reads as a geometry bug rather than a culling one. Disabling the test outright is
    // chosen over recomputing bounds every frame because these are small, always-onscreen
    // character parts where the test saves nothing. Recorded in userData.rig so a consumer
    // that DOES need culling knows it has to supply its own bounds.
    skinned.frustumCulled = false;
    boundCount += 1;
  }
  root.userData.rig = { bones, skeleton, boneOrder, boneIndexOf, skinAttributes: skinnedMeshNames, bound: skinnedMeshNames.length > 0 && boundCount === skinnedMeshNames.length, frustumCulled: false, cullingNote: 'skinned meshes set frustumCulled = false; bone motion does not update a SkinnedMesh boundingSphere, so a consumer that needs culling must recompute bounds per frame' };

  root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups } satisfies ProceduralModelRuntime;
  root.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  root.userData.actionReadiness = {
    note: 'Use root.userData.sculptRuntime.nodes for transforms, sockets for attachments, colliders for physics proxies, and destructionGroups for breakable sets.',
  };
  return root;
}

export function createSoccerPlayerLookDevLights(
  mode: 'neutral' | 'grazing' | 'reference' = 'neutral',
): THREE.Group {
  const lights = new THREE.Group();
  lights.name = "Soccer Player look-dev lights";
  const hemi = new THREE.HemisphereLight(
    mode === 'reference' ? 0xfff0d6 : 0xf2f4ff,
    0x363b42,
    mode === 'grazing' ? 0.28 : mode === 'reference' ? 0.72 : 0.85,
  );
  lights.add(hemi);
  const key = new THREE.DirectionalLight(
    mode === 'reference' ? 0xffcf8a : 0xfff4e8,
    mode === 'grazing' ? 4.2 : mode === 'reference' ? 2.6 : 2.15,
  );
  if (mode === 'grazing') key.position.set(7.5, 1.1, 4.0);
  else if (mode === 'reference') key.position.set(-4.5, 7.5, 5.0);
  else key.position.set(-4.0, 6.0, 5.5);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.018;
  key.shadow.radius = 7;
  key.shadow.blurSamples = 24;
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -2.6;
  key.shadow.camera.right = 2.6;
  key.shadow.camera.top = 2.6;
  key.shadow.camera.bottom = -2.6;
  key.shadow.camera.updateProjectionMatrix();
  lights.add(key);
  const fill = new THREE.DirectionalLight(0xa8c4ff, mode === 'grazing' ? 0.12 : 0.42);
  fill.position.set(4.0, 3.0, 3.5);
  lights.add(fill);
  const rim = new THREE.DirectionalLight(0xfff1c4, mode === 'grazing' ? 0.28 : 0.85);
  rim.position.set(0.5, 4.5, -6.0);
  lights.add(rim);
  lights.userData.reviewMode = mode;
  lights.userData.lightingFromPhoto = [{"role": "key light", "description": "warm directional sun from upper front-left; ACES filmic tone mapping, exposure 1.05"}, {"role": "fill light", "description": "cool sky fill from camera side; ACES tone mapping exposure balanced so shadow bands stay violet, never black"}, {"role": "rim light", "description": "pale violet rim from back-right separating hair silhouette; filmic exposure intent"}, {"role": "contact shadow", "description": "soft ground contact shadow blob under shoes anchoring the figure"}];
  lights.userData.lookDevTargets = {"qualityPriority": "reference-fidelity", "materialPass": {"albedoPaletteRequired": true, "roughnessVariationRequired": true, "normalOrBumpRequired": true, "localOverridesRequired": true, "minimumTextureResolution": 1024, "preferredTextureResolution": 2048, "independentMapChannels": ["albedo", "roughness", "height", "normal", "ambient-occlusion"], "requiredSurfaceFrequencyBands": ["macro", "meso", "micro"], "geometryReliefRequiredWhenSilhouetteAffected": true, "referencePbrExtraction": {"requiredWhenSourceImagePresent": true, "targetThreshold": 0.7, "stopOnLowConfidence": true, "script": "forge/stage1_intake/extract_pbr_evidence.py", "acceptedLimitation": "single-image extraction is reference-derived inference, not exact photogrammetry"}, "mustAvoid": ["single flat albedo per material", "uniform roughness", "albedo texture reused as roughness/height/normal/AO", "single-frequency random noise", "plastic-looking smooth bark, stone, cloth, foliage, or aged material", "local color/detail described only in prose without material masks", "claiming exact PBR recovery when confidence is below the target threshold"]}, "lightingPass": {"requiredTerms": ["key light", "fill light", "rim or environment light", "exposure", "tone mapping", "background", "contact shadow"], "mustAvoid": ["ambient-only lighting", "flat value range", "missing contact shadow", "reference lighting copied without separating material readability"]}, "screenshotReview": ["Compare albedo palette and local color zones.", "Compare roughness/normal/bump response under light.", "Compare cavity dirt, edge wear, stains, moss, scratches, or other local masks.", "Compare key/fill/rim structure, exposure, tone mapping, background, and contact shadows.", "Capture a neutral-light render to verify material readability without reference lighting.", "Capture a grazing-light close-up to expose flat normals, uniform roughness, tiling, and plastic highlights.", "Capture a reference-matched render from the same camera framing as the source."]};
  return lights;
}

// PBR materials (clearcoat/iridescence/transmission/anisotropy) need an environment
// map to visually behave as intended — call this once per renderer and assign the
// result to scene.environment before rendering. No external HDR asset required.
export function createSoccerPlayerEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return texture;
}

// Plan 1.3 §3.2 — auto-framing by bounding box. The Divine Eye can only compare a
// render to the reference if the object is FRAMED consistently (an object framed
// differently scores as wrong even when its shape is right). This positions the camera
// deterministically from the object's bounding box so it fills the frame at a stable
// margin, and sets near/far to the object scale. Call after adding the model to the
// scene, and again on resize (after updating camera.aspect).
export function frameSoccerPlayerCamera(
  camera: THREE.PerspectiveCamera,
  object: THREE.Object3D,
  options: { margin?: number; azimuthDeg?: number; elevationDeg?: number } = {},
): void {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const margin = options.margin ?? 1.15;
  const maxDim = Math.max(size.x, size.y, size.z) * margin;
  const fov = (camera.fov * Math.PI) / 180;
  // distance so the largest object dimension fits vertically in the frame
  const distance = (maxDim / 2) / Math.tan(fov / 2);
  const az = ((options.azimuthDeg ?? 0) * Math.PI) / 180;
  const el = ((options.elevationDeg ?? 0) * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    Math.cos(az) * Math.cos(el),
  );
  camera.position.copy(center).addScaledVector(dir, distance);
  camera.near = Math.max(0.01, distance - maxDim);
  camera.far = distance + maxDim * 2;
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

// Plan 1.3 §3.2c — PRESENTATION composer (DOF + bloom). CRITICAL (R-POSTFX): this is
// for the showcase/hero render ONLY. The Divine Eye's EVALUATION render MUST use a
// plain renderer with NO composer — bloom blows highlights and DOF blurs edges, which
// would corrupt the deterministic IoU/DCD/edge/blowout signals. Enable dof/bloom ONLY
// when the reference photo actually exhibits them (detect_reference_effects.py authorizes).
export function createSoccerPlayerPresentationComposer(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { dof?: boolean; bloom?: boolean; bloomStrength?: number; dofFocus?: number; dofAperture?: number } = {},
): EffectComposer {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (options.dof) {
    composer.addPass(new BokehPass(scene, camera, {
      focus: options.dofFocus ?? 10.0,
      aperture: options.dofAperture ?? 0.0002,
      maxblur: 0.01,
    }));
  }
  if (options.bloom) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    composer.addPass(new UnrealBloomPass(size, options.bloomStrength ?? 0.4, 0.4, 0.85));
  }
  return composer;
}

export function configureSoccerPlayerRenderer(renderer: THREE.WebGLRenderer): void {
  // Load-bearing for view-dependent finishes (anodized / Doppler): without ACES + sRGB
  // the environment reflection reads flat/washed instead of a believable metal response.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

export function createSoccerPlayerInspectControls(
  camera: THREE.Camera,
  domElement: HTMLElement,
): OrbitControls {
  // View-dependent finishes only read correctly once the user orbits — their color
  // comes from the environment reflection, not albedo, so free rotation matters here.
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.minDistance = 1.0;
  controls.maxDistance = 8.0;
  controls.autoRotate = false;
  return controls;
}
