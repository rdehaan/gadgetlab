import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // the solver tests start clingo workers; keep files sequential like the engine tests
    fileParallelism: false,
  },
});
