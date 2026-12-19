import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    // Mirrors the production rewrite: the browser only ever calls its own
    // origin, and /api is forwarded to the Express server.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});
