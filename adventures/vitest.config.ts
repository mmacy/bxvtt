import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'adventures',
    include: ['tools/**/*.test.mjs'],
    globalSetup: ['tools/global-setup.mjs'],
    // Each test plays an adventure against a real bxapi.
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
