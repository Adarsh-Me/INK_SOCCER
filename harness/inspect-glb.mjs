// Inspect a GLB: scenes, nodes, skins, meshes, materials, animations + durations.
// Usage: node harness/inspect-glb.mjs <file.glb> [--anims|--nodes|--skin]
import { readFileSync } from 'node:fs';

const path = process.argv[2];
const mode = process.argv[3] ?? '--all';
const buf = readFileSync(path);

if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
const version = buf.readUInt32LE(4);
let off = 12;
let json = null;
let bin = null;
while (off < buf.length) {
  const len = buf.readUInt32LE(off);
  const type = buf.readUInt32LE(off + 4);
  const data = buf.subarray(off + 8, off + 8 + len);
  if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data));
  else if (type === 0x004e4942) bin = data;
  off += 8 + len + ((4 - (len % 4)) % 4);
}

const g = json;
const acc = (i) => g.accessors?.[i];
const maxOf = (i) => {
  const a = acc(i);
  return a?.max?.[0] ?? null;
};

console.log(`FILE ${path}`);
console.log(`glTF ${version}  generator=${g.asset?.generator ?? '?'}  binBytes=${bin?.length ?? 0}`);
console.log(`counts: nodes=${g.nodes?.length ?? 0} meshes=${g.meshes?.length ?? 0} skins=${g.skins?.length ?? 0} materials=${g.materials?.length ?? 0} animations=${g.animations?.length ?? 0} images=${g.images?.length ?? 0}`);

if (mode === '--all' || mode === '--anims') {
  console.log(`\n== ANIMATIONS (${g.animations?.length ?? 0}) ==`);
  const rows = (g.animations ?? []).map((a, i) => {
    // duration = max input accessor max across samplers
    let dur = 0;
    let chans = a.channels?.length ?? 0;
    for (const s of a.samplers ?? []) {
      const m = maxOf(s.input);
      if (m != null && m > dur) dur = m;
    }
    const targetNodes = new Set((a.channels ?? []).map((c) => c.target?.node));
    return { i, name: a.name ?? '(unnamed)', dur: +dur.toFixed(4), chans, nodes: targetNodes.size };
  });
  for (const r of rows) console.log(`${String(r.i).padStart(3)}  ${r.dur.toFixed(3).padStart(7)}s  ch=${String(r.chans).padStart(3)}  nods=${String(r.nodes).padStart(3)}  ${r.name}`);
}

if (mode === '--all' || mode === '--skin') {
  console.log(`\n== SKINS ==`);
  (g.skins ?? []).forEach((s, i) => {
    const names = (s.joints ?? []).map((j) => g.nodes[j]?.name ?? `#${j}`);
    console.log(`skin ${i}: name=${s.name ?? '?'} joints=${s.joints?.length ?? 0} skeleton=${s.skeleton != null ? g.nodes[s.skeleton]?.name : 'null'}`);
    console.log(`  joints: ${names.join(', ')}`);
  });
  console.log(`\n== MESHES ==`);
  (g.meshes ?? []).forEach((m, i) => {
    const prims = (m.primitives ?? []).map((p) => {
      const posCount = p.attributes?.POSITION != null ? acc(p.attributes.POSITION)?.count : 0;
      const hasSkin = p.attributes?.JOINTS_0 != null;
      return `prim(mat=${p.material ?? '-'}, verts=${posCount}, skinAttrs=${hasSkin}, joints0=${p.attributes?.JOINTS_0 ?? '-'}, weights0=${p.attributes?.WEIGHTS_0 ?? '-'})`;
    });
    console.log(`mesh ${i}: ${m.name ?? '?'} -> ${prims.join(' | ')}`);
  });
  console.log(`\n== MATERIALS ==`);
  (g.materials ?? []).forEach((m, i) => {
    const p = m.pbrMetallicRoughness ?? {};
    console.log(`mat ${i}: ${m.name ?? '?'} baseColor=${JSON.stringify(p.baseColorFactor ?? 'tex')} metal=${p.metallicFactor ?? '-'} rough=${p.roughnessFactor ?? '-'} tex=${p.baseColorTexture ? 'yes' : 'no'} doubleSided=${m.doubleSided ?? false}`);
  });
}

if (mode === '--all' || mode === '--nodes') {
  console.log(`\n== NODE TREE ==`);
  const roots = new Set((g.nodes ?? []).map((_, i) => i));
  for (const n of g.scenes ?? []) for (const r of n.nodes ?? []) roots.delete(r);
  const walk = (i, d) => {
    const n = g.nodes[i];
    const bits = [];
    if (n.mesh != null) bits.push(`mesh=${n.mesh}`);
    if (n.skin != null) bits.push(`skin=${n.skin}`);
    if (n.translation) bits.push(`t=[${n.translation.map((v) => +v.toFixed(3)).join(',')}]`);
    if (n.rotation) bits.push(`r=[${n.rotation.map((v) => +v.toFixed(3)).join(',')}]`);
    if (n.scale) bits.push(`s=[${n.scale.map((v) => +v.toFixed(3)).join(',')}]`);
    console.log(`${'  '.repeat(d)}${n.name ?? `#${i}`} ${bits.join(' ')}`);
    for (const c of n.children ?? []) walk(c, d + 1);
  };
  for (const r of roots) walk(r, 0);
}
