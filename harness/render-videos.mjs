import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
const files = readdirSync('videos/raw').filter(f => f.endsWith('.webm')).sort().map(f => 'videos/raw/' + f);
const clips = [
  { name: 'landscape', w: 1920, h: 1080, cover: 'covers/cover-1920x1080.png', src: files[0] },
  { name: 'portrait', w: 1080, h: 1620, cover: 'covers/cover-800x1200.png', src: files[1] },
];
for (const c of clips) {
  const out = `videos/ink-striker-preview-${c.name}.mp4`;
  const filter =
    `[0:v]scale=${c.w}:${c.h}:force_original_aspect_ratio=increase,crop=${c.w}:${c.h},setsar=1,format=nv12[bg];` +
    `[1:v]scale=${c.w}:${c.h}:force_original_aspect_ratio=increase,crop=${c.w}:${c.h},setsar=1,fps=30,format=nv12[fg];` +
    `[fg]trim=start=3.3:end=18.3,setpts=PTS-STARTPTS[body];` +
    `[bg][body]concat=n=2:v=1:a=0[v]`;
  try {
    execFileSync('ffmpeg', ['-y', '-loop', '1', '-t', '1.2', '-i', c.cover, '-i', c.src,
      '-filter_complex', filter, '-map', '[v]', '-c:v', 'h264_mf', '-b:v', '9M',
      '-pix_fmt', 'nv12', '-r', '30', '-an', '-movflags', '+faststart', out], { stdio: 'pipe' });
    console.log('OK', out);
  } catch (e) {
    console.log('FAIL', c.name, String(e.stderr || '').split('\n').slice(-4).join('\n'));
  }
}
