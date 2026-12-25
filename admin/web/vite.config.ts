import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': new URL('./src/site', import.meta.url).pathname } },
  server: {
    port: 5180,
    proxy: { '/api': 'http://127.0.0.1:4700' }
  }
});
