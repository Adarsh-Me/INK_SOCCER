import { defineConfig } from 'vite';
export default defineConfig({
  server: { port: 5173, strictPort: true, host: '127.0.0.1', watch: { ignored: ['**/shots/**','**/.scratch*/**'] } },
  build: { target: 'es2022', sourcemap: true, rollupOptions: { output: { manualChunks(id: string){ return id.includes('node_modules/three') ? 'three' : undefined; } } } },
});
