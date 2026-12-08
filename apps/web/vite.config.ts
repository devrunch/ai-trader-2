import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

/** One id per build: baked into the app and written to /version.json, so an open tab can tell it is behind the server. */
const buildId = Date.now().toString(36);
const versionFile: Plugin = { name: 'version-file', apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) }); } };

export default defineConfig(({ command }) => ({
  plugins: [tailwindcss(), react(), babel({ presets: [reactCompilerPreset()] }), versionFile],
  define: { __BUILD_ID__: JSON.stringify(command === 'build' ? buildId : 'dev') },
  server: { proxy: { '/api': { target: 'http://localhost:8000', ws: true } } }, // ws: the live socket upgrades through the proxy
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }, conditions: ['source', 'module', 'browser', 'development|production'] },
  test: {
    name: 'web',
    setupFiles: ['src/test-setup.ts'],
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}'],
    // The full suite runs many jsdom files at once; the chat and editor specs need more than the 5 s default under that load.
    testTimeout: 15_000,
  },
}));
