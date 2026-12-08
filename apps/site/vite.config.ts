import { defineConfig } from 'vite';

/**
 * The landing page.
 *
 * No React, no router, no dependencies beyond Vite itself — it is one page of
 * mostly text, and the whole product argument is that this software is fast on a
 * cheap Android phone over a patchy connection. A 300 KB bundle to render three
 * screens of copy would contradict the pitch on the way in.
 */
export default defineConfig({
  server: { port: 5180 },
  build: { target: 'es2020' },
});
