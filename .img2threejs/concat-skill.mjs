import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const parts = process.argv.slice(2);
const out = parts.pop();
mkdirSync(out.slice(0, out.lastIndexOf('\\')), { recursive: true });
const text = parts.map(p => readFileSync(p, 'utf8')).join('\n');
writeFileSync(out, text);
console.log('wrote ' + out + ' bytes=' + text.length + ' lines=' + text.split('\n').length);
