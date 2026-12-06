// Tests for the booth scripts. The root vitest.config.ts only covers shared/client/server.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    root: fileURLToPath(new URL('..', import.meta.url)),
    include: ['scripts/**/*.test.ts'],
    environment: 'node',
  },
});
