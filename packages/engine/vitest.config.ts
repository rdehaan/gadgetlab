import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // the solver tests measure wall time, so test files must not compete for cores
    fileParallelism: false,
  },
});
