import { svelte } from '@sveltejs/vite-plugin-svelte';
import { sveltePreprocess } from 'svelte-preprocess';
import path from 'path';
import { fileURLToPath } from 'url';
import { adaptToLoad } from './scripts/lib/testWorkers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default async () => ({
   plugins: [
      svelte({
         preprocess: sveltePreprocess({
            scss: { prependData: '@use "src/styles/Root.scss" as *;' },
         }),
      }),
   ],
   resolve: {
      conditions: ['browser'],
      dedupe: ['svelte'],
      alias: {
         '~/': `${path.resolve(__dirname, 'src')}/`,
         '$fonts/': `${path.resolve(__dirname, 'fonts')}/`,
         '$shared/': `${path.resolve(__dirname, 'shared')}/`,
      },
   },
   test: {
      environment: 'happy-dom',
      globals: true,
      setupFiles: ['./tests/setup.js'],
      include: ['tests/unit/**/*.test.js', 'tests/integration/**/*.test.js'],
      maxWorkers: await adaptToLoad(),
      // The limit stops a hung test. It is wide because a run yields to other programs, and on a busy machine a test
      // that starts a process (a PTY, PowerShell, a server) can pass vitest's default of 5 seconds.
      testTimeout: 20_000,
   },
});
