import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5181,
    proxy: {
      '/api': 'http://127.0.0.1:4800',
      '/media': 'http://127.0.0.1:4800',
      '/feed.xml': 'http://127.0.0.1:4800'
    }
  }
});