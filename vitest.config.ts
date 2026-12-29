import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const alias = {
  '@': fileURLToPath(new URL('./', import.meta.url)),
  'server-only': fileURLToPath(new URL('./tests/server-only.ts', import.meta.url)),
};

export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, test: { name: 'unit', environment: 'node', include: ['lib/**/*.test.ts'] } },
      {
        resolve: { alias },
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          setupFiles: ['tests/setup.ts'],
          hookTimeout: 120_000,
          // Making a video or waiting for a job takes more than the usual 5 s on GitHub's machines.
          testTimeout: 60_000,
          fileParallelism: false,
        },
      },
      // M20c: the edge service on Cloudflare's local runtime.
      {
        resolve: { alias },
        test: {
          name: 'edge',
          environment: 'node',
          include: ['tests/edge/**/*.test.ts'],
          testTimeout: 60_000,
        },
      },
      // M20d: the code runner on Cloudflare's local runtime, with a stand-in for the sandbox.
      {
        resolve: { alias },
        test: {
          name: 'runner',
          environment: 'node',
          include: ['tests/runner/**/*.test.ts'],
          testTimeout: 60_000,
        },
      },
    ],
  },
});
