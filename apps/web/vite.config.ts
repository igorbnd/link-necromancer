import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The SPA builds to dist-client, which wrangler serves as Static Assets.
import { fileURLToPath } from 'node:url';

const core = (p: string): string =>
  fileURLToPath(new URL(`../../packages/core/src/${p}`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  // The browser reads core through its small `report` entry, not the whole pipeline.
  resolve: { alias: { '@necro/core/report': core('report.ts') } },
  root: 'src/client',
  build: { outDir: '../../dist-client', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:8787' }, fs: { allow: ['../../../..'] } },
});
