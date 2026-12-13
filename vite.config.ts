import { defineConfig } from 'vite';
export default defineConfig({
  // Relative asset URLs: CrazyGames (and any sub-path host) forbids absolute
  // paths, and the sound samples are fetched from these URLs at runtime.
  base: './',
  server: { port: 5173, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/shots/**','**/.scratch*/**'] } },
  // No sourcemaps in the production bundle: they were 3.8 MB of an 11.6 MB dist,
  // and the CrazyGames mobile-homepage gate is a 20 MB initial download.
  build: { target: 'es2022', sourcemap: false, rollupOptions: { output: { manualChunks(id: string){ return id.includes('node_modules/three') ? 'three' : undefined; } } } },
});
