import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import http from 'node:http';
import path from 'path';

/*
 * One pooled connection to the API instead of a new socket per proxied
 * request. Without this, Windows answers a burst of short-lived connects with
 * `ENOBUFS ::1:4000` and the request never reaches the API — roughly one call
 * in thirty while a screen loads, which reads as a random API failure.
 */
const apiAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 10_000, maxSockets: 64 });

export default defineConfig(({ mode }) => {
  // Empty prefix: DEV_* knobs are config-time only, never bundled.
  const env = loadEnv(mode, process.cwd(), '');

  return {
    base: env.APPLICATION_BASE || '/',
    css: {
      postcss: {
        plugins: [tailwind(), autoprefixer()],
      },
    },
    plugins: [react()],
    envPrefix: ['VITE_', 'APPLICATION_'],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      host: env.DEV_SERVER_HOST || undefined,
      port: env.DEV_SERVER_PORT ? Number(env.DEV_SERVER_PORT) : 5174,
      strictPort: Boolean(env.DEV_SERVER_PORT),
      proxy: {
        // The v2 API in C:/work/updatedWorkflowsAPI — `npm start` there.
        // 127.0.0.1, not localhost: the latter resolves to ::1 first on
        // Windows, and the dual-stack retry is what the ENOBUFS burst rides on.
        '/api': {
          target: env.DEV_API_URL || 'http://127.0.0.1:4000',
          changeOrigin: true,
          secure: false,
          agent: apiAgent,
        },
      },
    },
    preview: { strictPort: false },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      include: ['src/**/*.{test,spec}.{ts,tsx}'],
    },
  };
});
