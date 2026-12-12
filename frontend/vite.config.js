import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.js'],
    clearMocks: true,
    include: ['src/tests/**/*.test.{js,jsx}'],
    exclude: ['e2e/**', 'node_modules/**'],
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
