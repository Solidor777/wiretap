// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The module root, two levels above this test file.
 * @type {string}
 */
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * A static import or re-export that starts a line, over one or more lines; the first group is its specifier. A
 * statement ends at the first semicolon or quote, so the match never runs into the next statement.
 * @type {RegExp}
 */
const STATIC_IMPORT = /^(?:import|export)\b(?:[^'";]*\bfrom)?\s*['"]([^'"]+)['"]/gm;

/**
 * Read and parse a JSON file of the module.
 * @param {string} file - The path relative to the module root.
 * @returns {object} The parsed content.
 */
function readJson(file) {
   return JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, file), 'utf8'));
}

/**
 * List the npm packages that the files of a folder import statically, type imports included.
 * @param {string} folder - The folder relative to the module root, searched with its subfolders.
 * @param {string} extension - The extension of the files to read.
 * @returns {string[]} The package names, repeated when more than one import names them.
 */
function importedPackages(folder, extension) {
   return fs.readdirSync(path.join(MODULE_ROOT, folder), { recursive: true })
      .filter((file) => file.endsWith(extension))
      .flatMap((file) => [
         ...fs.readFileSync(path.join(MODULE_ROOT, folder, file), 'utf8').matchAll(STATIC_IMPORT),
      ])
      .map((match) => match[1])
      .filter((specifier) => !/^(?:\.|node:)/.test(specifier))
      .map((specifier) => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/'))
      .filter((name) => !builtinModules.includes(name));
}

/**
 * The parsed package.json.
 * @type {{ dependencies: object, scripts: Record<string, string>, allowScripts?: Record<string, boolean> }}
 */
const PACKAGE_JSON = readJson('package.json');

describe('the run-time dependencies', () => {
   it('dependencies are exactly what the sidecar imports', () => {
      const imported = new Set([
         ...importedPackages('server', '.ts'),
         ...importedPackages('shared', '.js'),
      ]);
      expect(Object.keys(PACKAGE_JSON.dependencies).sort()).toEqual([...imported].sort());
   });

   it('the start scripts run the sidecar with node', () => {
      expect(PACKAGE_JSON.scripts['server:start']).toBe('node server/index.ts');
      expect(PACKAGE_JSON.scripts['server:mcp']).toBe('node server/index.ts --mcp-only');
   });

   // npm 12 skips the install script of a package that allowScripts does not approve.
   it('every dependency with an install script is approved to run it', () => {
      const { packages } = readJson('package-lock.json');
      const unapproved = Object.keys(PACKAGE_JSON.dependencies)
         .filter((name) => packages[`node_modules/${name}`].hasInstallScript)
         .filter((name) => PACKAGE_JSON.allowScripts?.[name] !== true);
      expect(unapproved).toEqual([]);
   });
});
