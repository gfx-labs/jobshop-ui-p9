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
    rolldownOptions: {
      output: {
        // Split stable dependencies so app edits keep vendor chunks cached and
        // every chunk stays under Vite's size warning limit.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules\/(react|react-dom|scheduler)\//, priority: 20 },
            { name: 'base-ui', test: /node_modules\/(@base-ui|@floating-ui)\//, priority: 15 },
            { name: 'markdown', test: /node_modules\/(marked|dompurify)\//, priority: 10 },
            { name: 'vendor', test: /node_modules\//, priority: 5 },
          ],
        },
      },
    },
  },
  server: {
    // Desk compares Origin with Host for writes, so preserve the browser host.
    proxy: {
      '/api': { target: process.env.JOBSHOP_DESK_TARGET || 'http://127.0.0.1:7480', changeOrigin: false },
      '/jobshop.desk.v1.DeskService': {
        target: process.env.JOBSHOP_DESK_TARGET || 'http://127.0.0.1:7480',
        changeOrigin: false,
      },
    },
  },
});
