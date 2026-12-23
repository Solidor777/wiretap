// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { moduleRoot } from '../../server/dataFolder.ts';
import {
   ensureDataFolder,
   refuseSymbolicLink,
   writeClaudeSettings,
   writeMcpConfig,
} from '../../server/mcpConfigFile.ts';
import { buildClaudeSettings } from '../../server/mcpWiring.ts';

/** @type {boolean} Whether the tests run on Windows, where POSIX file modes are not enforced. */
const isWindows = process.platform === 'win32';

/** @type {string} The gitignored scratch directory every filesystem test writes into; never the real module root. */
const SCRATCH = path.resolve(
   path.dirname(fileURLToPath(import.meta.url)),
   '..',
   '..',
   'test',
   'tmp',
   'mcpConfigFile',
);

/** @type {number} Epoch milliseconds at module load; separates this run's roots from an earlier run's recycled pid. */
const RUN_STAMP = Date.now();

/** @type {number} Counter that makes every scratch root of this process unique. */
let rootCounter = 0;

/**
 * Return a scratch root no earlier run or test has used: `<SCRATCH>/<timestamp>-<pid>-<counter>/<name>`. The
 * timestamp keeps a recycled process id from colliding with an earlier run. The root must not exist yet, so a stale
 * scratch directory fails the test loudly instead of letting it pass on leftovers. Nothing is ever removed; leftovers
 * stay in the gitignored scratch directory.
 * @param {string} name - A label for the test.
 * @returns {string} The absolute path of a root that does not exist.
 */
function freshRoot(name) {
   rootCounter += 1;
   /** @type {string} The unique root. */
   const root = path.join(SCRATCH, `${RUN_STAMP}-${process.pid}-${rootCounter}`, name);
   expect(fs.existsSync(root), `stale scratch root ${root}`).toBe(false);
   return root;
}

/** @type {string} The module root, used only to assert `moduleRoot` (nothing is written there). */
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

afterEach(() => {
   vi.restoreAllMocks();
});

describe('moduleRoot', () => {
   it('is the module root (the parent of server/), independent of the working directory', () => {
      expect(moduleRoot()).toBe(MODULE_ROOT);
   });
});

describe('refuseSymbolicLink', () => {
   it('refuses a symbolic link with the purpose in the message', () => {
      /** @type {string} The data folder used by this test. */
      const root = freshRoot('refuse');
      /** @type {string} A real directory the link points at. */
      const target = path.join(root, 'target');
      fs.mkdirSync(target, { recursive: true });
      /** @type {string} The link under test. */
      const link = path.join(root, 'link');
      fs.symlinkSync(target, link, isWindows ? 'junction' : 'dir');
      expect(() => refuseSymbolicLink(link, 'do x')).toThrow(`refusing to do x: ${link} is a symbolic link`);
      expect(() => refuseSymbolicLink(target, 'do x')).not.toThrow();
      expect(() => refuseSymbolicLink(path.join(root, 'missing'), 'do x')).not.toThrow();
   });
});

describe('ensureDataFolder', () => {
   it('creates the data folder and returns its path', () => {
      /** @type {string} The data folder used by this test. */
      const root = freshRoot('ensure');
      /** @type {string} The returned directory. */
      const dir = ensureDataFolder(root);
      expect(dir).toBe(root);
      expect(fs.statSync(dir).isDirectory()).toBe(true);
      expect(ensureDataFolder(root)).toBe(dir);
   });
});

describe('writeMcpConfig', () => {
   it('writes <dataFolder>/mcp-<port>.json with the config JSON and returns the path', () => {
      /** @type {string} The data folder used by this test. */
      const root = freshRoot('write');
      /** @type {string} The written config file path. */
      const file = writeMcpConfig(31417, root);
      expect(fs.existsSync(root)).toBe(true);
      expect(file).toBe(path.join(root, 'mcp-31417.json'));
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.wiretap.url).toBe('http://127.0.0.1:31417/mcp');
   });

   it('creates the data folder and its parents when they do not exist yet', () => {
      /** @type {string} A nested data folder that is created by the writer itself. */
      const root = freshRoot('nested');
      /** @type {string} The written config file path. */
      const file = writeMcpConfig(31417, root);
      expect(fs.existsSync(root)).toBe(true);
      expect(fs.statSync(path.dirname(file)).isDirectory()).toBe(true);
   });

   it('overwrites an existing file', () => {
      /** @type {string} The data folder used by this test. */
      const root = freshRoot('overwrite');
      /** @type {string} The target path. */
      const file = path.join(root, 'mcp-31417.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'pre-existing');
      expect(writeMcpConfig(31417, root)).toBe(file);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.wiretap.type).toBe('http');
   });

   it('is idempotent across repeated writes', () => {
      /** @type {string} The data folder used by this test. */
      const root = freshRoot('idempotent');
      /** @type {string} The first write's content. */
      const first = fs.readFileSync(writeMcpConfig(31417, root), 'utf8');
      expect(fs.readFileSync(writeMcpConfig(31417, root), 'utf8')).toBe(first);
   });

   it.skipIf(isWindows)('creates the directory 0o700 and the file 0o600', () => {
      /** @type {string} A data folder no other test has created, so the writer creates the modes under test. */
      const root = freshRoot('modes');
      /** @type {string} The written config file path. */
      const file = writeMcpConfig(31418, root);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
   });

   it('refuses a file path that is a symbolic link and leaves the target untouched', () => {
      /** @type {string} The data folder used by this test. */
      const root = freshRoot('symlink-file');
      /** @type {string} The target path. */
      const file = path.join(root, 'mcp-31417.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'pre-existing');
      /** @type {typeof fs.lstatSync} The real lstat, used for every path except the file under test. */
      const realLstat = fs.lstatSync;
      vi.spyOn(fs, 'lstatSync').mockImplementation((target, ...rest) =>
         target === file ? { isSymbolicLink: () => true } : realLstat(target, ...rest),
      );
      expect(() => writeMcpConfig(31417, root)).toThrow(/mcp-31417\.json is a symbolic link/);
      expect(fs.readFileSync(file, 'utf8')).toBe('pre-existing');
   });

   it('refuses a data folder that is a symbolic link and writes nothing', () => {
      /** @type {string} The data folder under test. */
      const dir = freshRoot('symlink-dir');
      /** @type {typeof fs.lstatSync} The real lstat, used for every path except the directory under test. */
      const realLstat = fs.lstatSync;
      vi.spyOn(fs, 'lstatSync').mockImplementation((target, ...rest) =>
         target === dir ? { isSymbolicLink: () => true } : realLstat(target, ...rest),
      );
      /** @type {import('vitest').MockInstance} Records writes so none can slip through. */
      const writeSpy = vi.spyOn(fs, 'writeFileSync');
      expect(() => writeMcpConfig(31417, dir)).toThrow(/symlink-dir is a symbolic link/);
      expect(writeSpy).not.toHaveBeenCalled();
   });

   it('throws when the data folder path is a regular file', () => {
      /** @type {string} A file standing where the data folder would be. */
      const blocker = path.join(freshRoot('blocker'), 'blocker.txt');
      fs.mkdirSync(path.dirname(blocker), { recursive: true });
      fs.writeFileSync(blocker, 'not a directory');
      expect(() => writeMcpConfig(31417, blocker)).toThrow();
   });
});

describe('writeClaudeSettings', () => {
   it('writes <dataFolder>/claude-settings-<port>.json and returns the path', () => {
      const root = freshRoot('claude-settings');
      const file = writeClaudeSettings(31417, root);
      expect(file).toBe(path.join(root, 'claude-settings-31417.json'));
      expect(fs.readFileSync(file, 'utf8')).toBe(buildClaudeSettings(31417));
   });

   it('refuses a file path that is a symbolic link', () => {
      const root = freshRoot('claude-settings-symlink');
      const file = path.join(root, 'claude-settings-31417.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const realLstat = fs.lstatSync;
      vi.spyOn(fs, 'lstatSync').mockImplementation((target, ...rest) =>
         target === file ? { isSymbolicLink: () => true } : realLstat(target, ...rest),
      );
      expect(() => writeClaudeSettings(31417, root)).toThrow(/claude-settings-31417\.json is a symbolic link/);
   });
});
