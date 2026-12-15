import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Asset URLs relative to index.html, which Desk serves with a <base
  // href> for its path prefix (#516): one build works at any prefix.
  base: './',
  build: {
    emptyOutDir: true,
    // No inline scripts or styles: the CSP is script-src 'self'.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  server: {
    // Desk compares Origin with Host for writes, so preserve the browser host.
    proxy: { '/api': { target: process.env.JOBSHOP_DESK_TARGET || 'http://127.0.0.1:7480', changeOrigin: false } },
  },
});
