import { writeFileSync } from 'node:fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const url = 'https://fonts.googleapis.com/css2?family=Archivo:wght@400..900&display=swap';
const css = await (await fetch(url, { headers: { 'User-Agent': UA } })).text();
const blocks = css.split('@font-face').slice(1);
for (const b of blocks) {
  const src = /src:\s*url\((https:[^)]+\.woff2)\)/.exec(b)?.[1];
  const range = /unicode-range:\s*([^;]+);/.exec(b)?.[1]?.trim() || '';
  const isLatin = range.includes('U+0000-00FF') && !range.includes('U+0100-02AF');
  if (isLatin && src) {
    const r = await fetch(src, { headers: { 'User-Agent': UA } });
    const buf = Buffer.from(await r.arrayBuffer());
    writeFileSync('src/assets/fonts/archivo-var.woff2', buf);
    console.log('saved', buf.length, 'bytes from', src.slice(0, 80));
    break;
  }
}
