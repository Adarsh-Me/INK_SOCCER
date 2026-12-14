import { writeFileSync, mkdirSync } from 'node:fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const url = 'https://fonts.googleapis.com/css2?family=Baloo+2:wght@500;600;700;800&display=swap';
const res = await fetch(url, { headers: { 'User-Agent': UA } });
const css = await res.text();
// split into @font-face blocks
const blocks = css.split('@font-face').slice(1);
const wanted = [];
for (const b of blocks) {
  const w = /font-weight:\s*(\d+)/.exec(b)?.[1];
  const src = /src:\s*url\((https:[^)]+\.woff2)\)/.exec(b)?.[1];
  const range = /unicode-range:\s*([^;]+);/.exec(b)?.[1]?.trim();
  if (!w || !src) continue;
  const isLatin = !range || range.includes('U+0000-00FF');
  const isLatinExt = range?.includes('U+0100-02AF');
  if (!isLatin || isLatinExt) continue;
  wanted.push({ weight: Number(w), src });
}
console.log('faces:', JSON.stringify(wanted));
mkdirSync('src/assets/fonts', { recursive: true });
const faces = [];
for (const f of wanted) {
  const r = await fetch(f.src, { headers: { 'User-Agent': UA } });
  const buf = Buffer.from(await r.arrayBuffer());
  const name = `baloo2-${f.weight}.woff2`;
  writeFileSync(`src/assets/fonts/${name}`, buf);
  faces.push({ weight: f.weight, name, bytes: buf.length });
}
console.log(JSON.stringify(faces, null, 1));
