import { defineConfig } from '@playwright/test';

export default defineConfig({
   testDir: './tests/e2e',
   // Also the limit of each hook: stopping a sidecar on a loaded machine may take about 110 s before it reports which
   // process did not end (PROCESS_END_MS in tests/e2e/sidecar.js), and a hook cut off earlier loses that report.
   timeout: 120_000,
   fullyParallel: false,
   workers: 1,
   globalSetup: './tests/e2e/global-setup.js',
   use: {
      baseURL: 'http://localhost:30000',
      headless: true,
      // Accepts tab sharing without a prompt, so the inspect_element exact picture can start in a headless browser.
      launchOptions: { args: ['--auto-accept-this-tab-capture'] },
   },
   // scripts/e2e-foundry-server.mjs reuses a Foundry already answering on :30000, otherwise launches one on the
   // configured world and kills it when the run ends.
   webServer: {
      command: 'node scripts/e2e-foundry-server.mjs',
      url: 'http://localhost:30000',
      reuseExistingServer: true,
      timeout: 120_000,
   },
});
