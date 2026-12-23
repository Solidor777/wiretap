import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/*
 * The parts of Foundry's own source that unit tests check against. Foundry is licensed, so its source is not in the
 * repository and a machine without a Foundry install, such as a CI runner, does not have it. A test that needs it is
 * declared with `it.skipIf(!hasFoundrySource)`, so the run lists it by name as skipped; every other test runs anywhere.
 * Not a test file (vitest collects only `*.test.js`).
 */

/** @type {string} The module repository root. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** @type {string} The Foundry user-data directory: three levels above the module folder unless overridden. */
const dataPath = process.env.FOUNDRY_DATA_PATH ?? path.resolve(repoRoot, '..', '..', '..');

/**
 * The `common` source folder of the installed Foundry application, the one the e2e server launches
 * (`scripts/e2e-foundry-server.mjs`): in a sibling of the data directory unless overridden.
 * @type {string}
 */
const commonDir = path.join(process.env.FOUNDRY_APP_DIR ?? path.resolve(dataPath, '..', 'foundry'), 'common');

/**
 * Whether this machine has the Foundry source. Only the folder is looked for: in an install whose files moved, loading
 * them fails instead of skipping the tests.
 * @type {boolean}
 */
export const hasFoundrySource = fs.existsSync(commonDir);

/**
 * Node's own module loader, which loads Foundry's ES modules from outside the repository; the test runner's loader
 * does not resolve them by path.
 * @type {NodeJS.Require}
 */
const requireFoundry = createRequire(import.meta.url);

/** @type {Function | undefined} Foundry's own `BaseToken` document class; undefined without the source. */
export const BaseToken = hasFoundrySource
   ? requireFoundry(path.join(commonDir, 'documents', 'token.mjs')).default
   : undefined;

/** @type {object | undefined} Foundry's own utility functions, called by `BaseToken`; undefined without the source. */
export const foundryUtils = hasFoundrySource
   ? requireFoundry(path.join(commonDir, 'utils', '_module.mjs'))
   : undefined;
