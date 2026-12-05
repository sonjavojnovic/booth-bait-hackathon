import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{shared,client,server}/src/**/*.test.ts'],
    environment: 'node',
  },
});
