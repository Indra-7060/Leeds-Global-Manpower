import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In development the API (../../server) runs on :4000 and is proxied, so cookies stay first-party.
// On Vercel the site is built into the Next.js app's public/erp/ folder and served at /erp/ (scripts/build-websites.mjs).
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ['react', 'react-dom', 'react-router'] },
  server: { proxy: { '/api': 'http://localhost:4000', '/socket.io': { target: 'http://localhost:4000', ws: true } } },
  preview: { proxy: { '/api': 'http://localhost:4000', '/socket.io': { target: 'http://localhost:4000', ws: true } } },
  build: { sourcemap: false, chunkSizeWarningLimit: 900, outDir: process.env.VITE_OUT_DIR || 'dist', emptyOutDir: true },
});
