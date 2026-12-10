import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/android/**', '**/ios/**', '**/legacy/**'] } },
  // The oldest web views Onespace runs in: Safari 16.4 (macOS, iOS) and Chrome 111 (Android, Windows).
  // The app loads from disk, so one larger file does no harm.
  build: { target: ['safari16.4', 'chrome111'], chunkSizeWarningLimit: 800 },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  test: { include: ['src/**/*.test.{ts,tsx}'] },
});
