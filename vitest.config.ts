import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const resolve = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Resolve workspace packages to their TypeScript sources, so tests and the
      // PostFileSave hook run without a build step first. The build still emits dist/
      // for publishing; tests simply never depend on it being current.
      // The more specific alias first: Vite matches aliases in order, by prefix.
      '@necro/core/node': resolve('./packages/core/src/node.ts'),
      '@necro/core/report': resolve('./packages/core/src/report.ts'),
      '@necro/core': resolve('./packages/core/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.{ts,tsx}', 'apps/*/src/**/*.test.{ts,tsx}'],
    // Every test runs the provider cache in replay mode, where a miss throws.
    // See .kiro/steering/testing.md: no test touches the network.
    environment: 'node',
    clearMocks: true,
    restoreMocks: true,
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: './coverage/junit.xml' },
  },
});
