// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The repository root, two levels above this test file.
 * @type {string}
 */
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The number of leading bytes searched for a NUL byte, which marks a file as binary.
 * @type {number}
 */
const BINARY_PROBE_BYTES = 8000;

/**
 * A Windows home path: a drive letter, a separator, the users folder, a separator and a name. A separator is one or
 * more slashes or backslashes, because JSON and JavaScript strings double each backslash. A name that starts with `<`
 * is a placeholder and passes. The pattern is built from joined strings so that this file's own text never matches it.
 * @type {RegExp}
 */
const HOME_PATH = new RegExp([
   '[A-Za-z]:[\\\\/]+',
   'users[\\\\/]+',
   '(?!<)[^\\\\/\\s]',
].join(''), 'i');

/**
 * List every line of a tracked file that holds a home path. A binary file has none.
 * @param {string} file - The file path relative to the repository root.
 * @returns {string[]} The matching lines, each as `<file>:<line>`.
 */
function listHomePaths(file) {
   /** @type {Buffer} The file's content. */
   const content = fs.readFileSync(path.join(REPOSITORY_ROOT, file));
   if (content.subarray(0, BINARY_PROBE_BYTES).includes(0)) {
      return [];
   }
   return content.toString('utf8').split('\n').flatMap((line, index) => (
      HOME_PATH.test(line) ? [`${file}:${index + 1}`] : []
   ));
}

describe('no personal paths', () => {
   it('finds a home path written with doubled backslashes', () => {
      expect(HOME_PATH.test([
         'C:',
         'Users',
         'mockname',
      ].join('\\\\'))).toBe(true);
   });

   it('holds no personal home path in a tracked text file', () => {
      // The -z option separates names with NUL bytes and leaves names with special characters unquoted.
      const files = execFileSync('git', [
         'ls-files',
         '-z',
      ], {
         cwd: REPOSITORY_ROOT,
         encoding: 'utf8',
      }).split('\0').filter(Boolean);
      expect(files.flatMap(listHomePaths)).toEqual([]);
   });
});
