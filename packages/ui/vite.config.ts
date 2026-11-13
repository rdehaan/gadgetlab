import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { publishStaticFiles } from './build/staticFiles';

// Spec §10: relative base, no path routing, so the build runs from any static
// host and any subdirectory. Spec §9: workers must be ES modules.
export default defineConfig({
  base: './',
  plugins: [react(), publishStaticFiles()],
  worker: { format: 'es' },
  // clingo-wasm loads its emscripten module and wasm by relative URL; keep it
  // out of dependency pre-bundling so those URLs stay valid in development
  optimizeDeps: { exclude: ['clingo-wasm'] },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  preview: { port: 4173, strictPort: true },
});
