import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (pkg: string): string =>
  fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against TypeScript sources, so `pnpm test` does not need a build first.
    alias: {
      '@company-brain/ledger': src('ledger'),
      '@company-brain/app': src('app'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    // Local signals (SPEC-0027) are off for every test, so no test writes a .brain folder into
    // the repository. A signal test turns them on with vi.stubEnv for a ledger in a temp folder.
    env: { BRAIN_NO_SIGNALS: '1' },
    unstubEnvs: true,
  },
});
