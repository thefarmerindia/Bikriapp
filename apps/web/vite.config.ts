import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    // Uploads and image reads go to the desktop apps/api server (which owns the
    // B2 key and mirrors to B2). Same-origin on :5175 — no CORS, no key in the
    // browser bundle.
    proxy: {
      '/api': {
        target: 'http://localhost:5070',
        changeOrigin: false,
      },
    },
  },
  // @myshop/domain ships TypeScript source so the device and the server run the
  // exact same code. Vite transpiles it as part of this app.
  optimizeDeps: { exclude: ['@myshop/domain'] },
});