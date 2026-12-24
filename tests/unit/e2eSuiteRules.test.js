// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A static import or re-export of a relative path at the start of a line, whose named list may span lines; the group
 * holds the path.
 * @type {RegExp}
 */
const RELATIVE_IMPORT_PATTERN =
   /^(?:import\s+(?:[\w*{},\s]+?\s+from\s+)?|export\s+(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)['"](\.[^'"]+)['"]/gm;

/**
 * Find the import cycles among the `.js` and `.mjs` files directly in a folder. A cycle works only while no module in
 * it reads an imported name as it evaluates, so one new load-time read breaks every importer.
 * @param {string} folder - The folder to read.
 * @returns {string[]} Each cycle once, as `a.js -> b.js -> a.js`, starting at its alphabetically first file.
 */
function importCycles(folder) {
   /** @type {string[]} The module file names, in alphabetical order. */
   const names = fs.readdirSync(folder).filter((name) => /\.m?js$/.test(name)).sort();
   /** @type {Map<string, string[]>} The files of the folder that each file imports. */
   const imports = new Map();
   for (const name of names) {
      /** @type {string} The source text of the file. */
      const source = fs.readFileSync(path.join(folder, name), 'utf8');
      /** @type {Set<string>} The imported paths, relative to the folder. */
      const targets = new Set(
         [...source.matchAll(RELATIVE_IMPORT_PATTERN)].map((match) => path.posix.normalize(match[1])),
      );
      imports.set(name, names.filter((target) => targets.has(target)));
   }
   /** @type {string[]} The cycles found. */
   const cycles = [];
   /**
    * Follow the imports of the last file of a trail and record each way back to its first file. Files sorted before
    * the first one are left out, so each cycle is found only from its alphabetically first file.
    * @param {string[]} trail - The files followed so far, each importing the next.
    * @returns {void}
    */
   function follow(trail) {
      for (const target of imports.get(trail[trail.length - 1])) {
         if (target === trail[0]) {
            cycles.push([
               ...trail,
               target,
            ].join(' -> '));
         } else if (target > trail[0] && !trail.includes(target)) {
            follow([
               ...trail,
               target,
            ]);
         }
      }
   }
   for (const name of names) {
      follow([name]);
   }
   return cycles;
}

/** @type {{ name: string, text: string }[]} The file name and source text of every e2e spec. */
const specs = fs.readdirSync('tests/e2e').filter((name) => name.endsWith('.spec.js')).map((name) => ({
   name,
   text: fs.readFileSync(path.join('tests/e2e', name), 'utf8'),
}));

/**
 * Read the source text of a spec's file-level `afterAll` hooks, each from its call to the closing line without indent.
 * @param {{ text: string }} spec - The e2e spec to read, with its source text.
 * @returns {string} The hooks' text; empty when the spec has none.
 */
function afterAllText({ text }) {
   return (text.match(/^test\.afterAll\([\s\S]*?^\}\);/gm) ?? []).join('\n');
}

describe('e2e suite rules', () => {
   it('no two e2e modules import each other, directly or through others', () => {
      expect(importCycles('tests/e2e')).toEqual([]);
   });

   it('every spec takes its test from settledTest.js', () => {
      expect(specs.length).toBeGreaterThan(0);
      expect(specs.filter((spec) => !/from '\.\/settledTest\.js'/.test(spec.text)
         || /from '@playwright\/test'/.test(spec.text)).map((spec) => spec.name)).toEqual([]);
   });

   it('a spec settles by hand only per file, in its afterAll', () => {
      const perFile = specs.filter((spec) => /settleScope: 'file'/.test(spec.text));
      const unsettled = perFile.filter((spec) => !/assertSettled\(/.test(afterAllText(spec)));
      expect(unsettled.map((spec) => spec.name)).toEqual([]);
      // registry.spec.js tests the settle itself.
      const byHand = specs.filter((spec) => !perFile.includes(spec) && spec.name !== 'registry.spec.js'
         && /settleRegistry\(/.test(spec.text));
      expect(byHand.map((spec) => spec.name)).toEqual([]);
   });
});
