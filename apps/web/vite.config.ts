import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Minimal scaffold config (repo-scaffold A-08). web-shell-auth may replace it.
export default defineConfig({
  plugins: [react()],
});
