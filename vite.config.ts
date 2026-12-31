import { defineConfig } from 'vite';

// base './' so the build works both locally and under a GitHub Pages sub-path
// (https://<user>.github.io/neon-city-web-demo/).
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1200,
  },
});
