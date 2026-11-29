import { defineConfig } from 'vite';

export default defineConfig({
  base: '/car-showroom/',
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true
      },
      '/wheel-studio/': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true
      }
    }
  }
});
