import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    fileParallelism: false,
    env: {
      DATABASE_URL: `file:${path.resolve(process.cwd(), 'server/prisma/test.db')}?connection_limit=1`,
      NODE_ENV: 'test',
    },
  },
});
