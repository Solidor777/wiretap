// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createSkillFolder, ensureSkillsDir, startSkillMirror } from '../../server/skillFolder.ts';
import { fakeTrash, scratchRoot } from './backupTestHelpers.js';

/** @typedef {import('../../server/skillRegistry.ts').RegistrySkill} RegistrySkill */

/** @type {number} The MCP port every folder of this file is named for. */
const PORT = 31499;

/**
 * Build a sanitized registry skill with a placeholder hash and no powers.
 * @param {string} name - The registered skill name.
 * @param {Array<[string, string]>} files - The files as `[path, text]` pairs, `SKILL.md` first.
 * @param {string} [moduleId] - The owning module's id.
 * @returns {RegistrySkill} The skill, with a placeholder hash and no powers.
 */
function skill(name, files, moduleId) {
   return {
      ...(moduleId === undefined ? {} : { moduleId }),
      name,
      description: 'A test skill.',
      files: files.map(([filePath, text]) => ({
         path: filePath,
         text,
      })),
      sha256: '0'.repeat(64),
      powers: [],
   };
}

/**
 * Wait for the callbacks `setImmediate` queued before this call.
 * @returns {Promise<void>} Resolves on the next check phase of the event loop.
 */
function nextTurn() {
   return new Promise((resolve) => {
      setImmediate(resolve);
   });
}

/**
 * @typedef {object} ManualTrash
 * @property {import('vitest').Mock} trash - The recycle bin stand-in; each call returns a promise that stays pending.
 * @property {Array<{ resolve: () => void, reject: (cause: Error) => void }>} pending - The settlers of each call.
 */

/**
 * Build a recycle bin stand-in whose calls stay pending until the test settles them by hand, so a test shows that a
 * sync does not wait on the recycle bin.
 * @returns {ManualTrash} The stand-in and the settlers of its calls.
 */
function manualTrash() {
   /** @type {Array<{ resolve: () => void, reject: (cause: Error) => void }>} The settlers of each call, in order. */
   const pending = [];
   return {
      pending,
      trash: vi.fn(() => {
         return new Promise((resolve, reject) => {
            pending.push({
               resolve,
               reject,
            });
         });
      }),
   };
}

/**
 * @typedef {object} FolderSetup
 * @property {string} root - The test's scratch root.
 * @property {string} dataFolder - The data folder, inside the scratch root; not created.
 * @property {ReturnType<typeof fakeTrash>} trash - The recycle bin stand-in.
 * @property {string[]} lines - The log lines written.
 * @property {(line: string) => void} log - Collects a log line.
 * @property {import('../../server/skillFolder.ts').SkillFolder} folder - The folder under test.
 * @property {string} dir - The skills directory of the folder.
 * @property {string} holding - The holding area of the folder.
 */

/**
 * Set up one test's scratch root, recycle bin stand-in, log sink and folder.
 * @returns {FolderSetup} The parts.
 */
function setup() {
   /** @type {string} The test's scratch root. */
   const root = scratchRoot('skills');
   /** @type {string} The folder the sidecar files belong in. */
   const dataFolder = path.join(root, 'data');
   /** @type {ReturnType<typeof fakeTrash>} The recycle bin stand-in. */
   const trash = fakeTrash(path.join(root, 'bin'));
   /** @type {string[]} The log lines written. */
   const lines = [];
   /**
    * Collect a log line.
    * @param {string} line - The line the folder logged.
    * @returns {void}
    */
   const log = (line) => {
      lines.push(line);
   };
   return {
      root,
      dataFolder,
      trash,
      lines,
      log,
      folder: createSkillFolder(PORT, {
         dataFolder,
         trash,
         log,
      }),
      dir: path.join(dataFolder, `skills-${PORT}`, '.claude', 'skills'),
      holding: path.join(dataFolder, `skills-${PORT}-holding`),
   };
}

afterEach(() => {
   vi.restoreAllMocks();
});

describe('skill folder', () => {
   it('creates the skills directory and returns the add-dir path', () => {
      const { dataFolder, folder, dir } = setup();
      expect(ensureSkillsDir(PORT, dataFolder)).toBe(path.join(dataFolder, `skills-${PORT}`));
      expect(fs.statSync(dir).isDirectory()).toBe(true);
      expect(ensureSkillsDir(PORT, dataFolder)).toBe(folder.addDir);
   });

   it('refuses a junction at the add-dir path', () => {
      const { root, dataFolder } = setup();
      fs.mkdirSync(dataFolder, { recursive: true });
      fs.mkdirSync(path.join(root, 'elsewhere'));
      fs.symlinkSync(path.join(root, 'elsewhere'), path.join(dataFolder, `skills-${PORT}`), 'junction');
      expect(() => ensureSkillsDir(PORT, dataFolder))
         .toThrow(/refusing to use the skill folder: .* is a symbolic link/);
      expect(fs.readdirSync(path.join(root, 'elsewhere'))).toEqual([]);
   });

   it('writes each skill file and rewrites nothing on an identical sync', async () => {
      const { folder, dir } = setup();
      const one = skill('my-mod__guide', [
         ['SKILL.md', 'S'],
         ['references/a.md', 'A'],
      ], 'my-mod');
      expect(await folder.sync([one])).toBe(true);
      expect(fs.readFileSync(path.join(dir, 'my-mod__guide', 'references', 'a.md'), 'utf8')).toBe('A');
      const write = vi.spyOn(fs, 'writeFileSync');
      expect(await folder.sync([one])).toBe(true);
      expect(write).not.toHaveBeenCalled();
   });

   it('overwrites a changed file and recycles removed files, folders and skills through the holding area', async () => {
      const { root, folder, dir, trash, holding } = setup();
      await folder.sync([
         skill('a__s', [
            ['SKILL.md', 'S'],
            ['refs/x.md', 'X'],
         ], 'a'),
         skill('b__s', [['SKILL.md', 'S']], 'b'),
      ]);
      expect(await folder.sync([skill('a__s', [['SKILL.md', 'S2']], 'a')])).toBe(true);
      expect(fs.readFileSync(path.join(dir, 'a__s', 'SKILL.md'), 'utf8')).toBe('S2');
      expect(fs.existsSync(path.join(dir, 'a__s', 'refs'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'b__s'))).toBe(false);
      expect(trash.calls).toHaveLength(3);
      expect(trash.calls.map(([held]) => path.dirname(held))).toEqual([
         holding,
         holding,
         holding,
      ]);
      expect(trash.calls.map(([held]) => fs.readdirSync(path.join(root, 'bin', path.basename(held))))).toEqual([
         ['b__s'],
         ['x.md'],
         ['refs'],
      ]);
      expect(fs.readdirSync(holding)).toEqual([]);
   });

   it('takes a removed skill off the add-dir path at once and hands its held folder to the recycle bin', async () => {
      const { dataFolder, dir, holding, log } = setup();
      const bin = manualTrash();
      const folder = createSkillFolder(PORT, {
         dataFolder,
         trash: bin.trash,
         log,
      });
      await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a')]);
      expect(await folder.sync([])).toBe(true);
      expect(fs.readdirSync(dir)).toEqual([]);
      expect(bin.trash).toHaveBeenCalledTimes(1);
      /** @type {string} The held folder handed to the recycle bin. */
      const held = bin.trash.mock.calls[0][0][0];
      expect(bin.trash.mock.calls[0]).toEqual([
         [held],
         { glob: false },
      ]);
      expect(path.dirname(held)).toBe(holding);
      expect(fs.readFileSync(path.join(held, 'a__s', 'SKILL.md'), 'utf8')).toBe('S');
   });

   it('holds two removals of the same skill name apart', async () => {
      const { dataFolder, holding, log } = setup();
      const bin = manualTrash();
      const folder = createSkillFolder(PORT, {
         dataFolder,
         trash: bin.trash,
         log,
      });
      await folder.sync([skill('a__s', [['SKILL.md', 'first']], 'a')]);
      await folder.sync([]);
      await folder.sync([skill('a__s', [['SKILL.md', 'second']], 'a')]);
      await folder.sync([]);
      /** @type {string[]} The held folders handed to the recycle bin. */
      const held = bin.trash.mock.calls.map(([paths]) => paths[0]);
      expect(held).toHaveLength(2);
      expect(held[0]).not.toBe(held[1]);
      expect(held.map((dir) => path.dirname(dir))).toEqual([
         holding,
         holding,
      ]);
      expect(held.map((dir) => fs.readFileSync(path.join(dir, 'a__s', 'SKILL.md'), 'utf8'))).toEqual([
         'first',
         'second',
      ]);
   });

   it('recycles what an earlier run left in the holding area at the first sync only', async () => {
      const { dataFolder, holding, log } = setup();
      fs.mkdirSync(path.join(holding, 'old__s-abc123', 'old__s'), { recursive: true });
      fs.writeFileSync(path.join(holding, 'old__s-abc123', 'old__s', 'SKILL.md'), 'old');
      const bin = manualTrash();
      const folder = createSkillFolder(PORT, {
         dataFolder,
         trash: bin.trash,
         log,
      });
      expect(await folder.sync([])).toBe(true);
      expect(bin.trash.mock.calls).toEqual([[
         [path.join(holding, 'old__s-abc123')],
         { glob: false },
      ]]);
      expect(await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a')])).toBe(true);
      expect(bin.trash).toHaveBeenCalledTimes(1);
   });

   it('refuses a junction at the holding area and moves nothing through it', async () => {
      const { root, dataFolder, dir, holding, lines, trash } = setup();
      fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'stale__s', 'SKILL.md'), 'old');
      fs.mkdirSync(path.join(root, 'elsewhere'));
      fs.symlinkSync(path.join(root, 'elsewhere'), holding, 'junction');
      const folder = createSkillFolder(PORT, {
         dataFolder,
         trash,
         log: (line) => {
            lines.push(line);
         },
      });
      expect(await folder.sync([])).toBe(false);
      expect(fs.readdirSync(path.join(root, 'elsewhere'))).toEqual([]);
      expect(fs.readFileSync(path.join(dir, 'stale__s', 'SKILL.md'), 'utf8')).toBe('old');
      expect(trash.calls).toEqual([]);
      expect(lines.some((l) => (
         /could not recycle .*stale__s: refusing to use the skill holding area: .* is a symbolic link/.test(l)
      ))).toBe(true);
   });

   it('leaves the folders of other ports alone', async () => {
      const { dataFolder, folder } = setup();
      /** @type {string} A skill folder of another port. */
      const other = path.join(dataFolder, 'skills-31498', '.claude', 'skills', 'x__s');
      fs.mkdirSync(other, { recursive: true });
      await folder.sync([]);
      expect(fs.existsSync(other)).toBe(true);
   });

   it('recycles a skill left from an earlier run at the first sync', async () => {
      const { folder, dir } = setup();
      fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'stale__s', 'SKILL.md'), 'old');
      expect(await folder.sync([])).toBe(true);
      expect(fs.readdirSync(dir)).toEqual([]);
   });

   it('calls trash with one held path and glob false', async () => {
      const { dataFolder, dir, holding, log } = setup();
      fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
      const spy = vi.fn(async () => {});
      await createSkillFolder(PORT, {
         dataFolder,
         trash: spy,
         log,
      }).sync([]);
      expect(spy).toHaveBeenCalledTimes(1);
      /** @type {string[]} The paths of the one call. */
      const paths = spy.mock.calls[0][0];
      expect(paths).toHaveLength(1);
      expect(path.dirname(paths[0])).toBe(holding);
      expect(spy).toHaveBeenCalledWith(paths, { glob: false });
   });

   it('leaves a junction at a skill folder in place and writes nothing through it', async () => {
      const { root, folder, dir, lines, trash } = setup();
      fs.mkdirSync(dir, { recursive: true });
      fs.mkdirSync(path.join(root, 'target'));
      fs.symlinkSync(path.join(root, 'target'), path.join(dir, 'a__s'), 'junction');
      expect(await folder.sync([
         skill('a__s', [['SKILL.md', 'S']], 'a'),
         skill('b__s', [['SKILL.md', 'S']], 'b'),
      ])).toBe(false);
      expect(fs.readdirSync(path.join(root, 'target'))).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'b__s', 'SKILL.md'))).toBe(true);
      expect(lines.some((l) => /skill folder: .*a__s is a symbolic link; it is left in place and not followed/.test(l)))
         .toBe(true);
      expect(trash.calls).toEqual([]);
   });

   it('leaves an unlisted junction in place instead of recycling it', async () => {
      const { root, folder, dir, lines, trash } = setup();
      fs.mkdirSync(dir, { recursive: true });
      fs.mkdirSync(path.join(root, 'target'));
      fs.writeFileSync(path.join(root, 'target', 'keep.md'), 'K');
      fs.symlinkSync(path.join(root, 'target'), path.join(dir, 'gone__s'), 'junction');
      expect(await folder.sync([])).toBe(false);
      expect(fs.readdirSync(path.join(root, 'target'))).toEqual(['keep.md']);
      expect(lines.some((l) => /gone__s is a symbolic link; it is left in place and not followed/.test(l))).toBe(true);
      expect(trash.calls).toEqual([]);
   });

   it('leaves a skill with a junction inside it as it is', async () => {
      const { root, folder, dir, lines, trash } = setup();
      fs.mkdirSync(path.join(dir, 'a__s'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'a__s', 'SKILL.md'), 'old');
      fs.mkdirSync(path.join(root, 'target'));
      fs.symlinkSync(path.join(root, 'target'), path.join(dir, 'a__s', 'refs'), 'junction');
      expect(await folder.sync([skill('a__s', [
         ['SKILL.md', 'S'],
         ['refs/x.md', 'X'],
      ], 'a')])).toBe(false);
      expect(fs.readdirSync(path.join(root, 'target'))).toEqual([]);
      expect(fs.readFileSync(path.join(dir, 'a__s', 'SKILL.md'), 'utf8')).toBe('old');
      expect(lines.some((l) => /refs is a symbolic link; it is left in place and not followed/.test(l))).toBe(true);
      expect(trash.calls).toEqual([]);
   });

   it('recycles an unlisted skill whole, a junction inside it included, and leaves the link target intact',
      async () => {
         const { root, dataFolder, dir, holding, lines, log } = setup();
         /** @type {string} The folder outside the skill folder that the junction points to. */
         const outside = path.join(root, 'outside');
         fs.mkdirSync(outside);
         fs.writeFileSync(path.join(outside, 'keep.md'), 'K');
         fs.mkdirSync(path.join(dir, 'held__s'), { recursive: true });
         fs.writeFileSync(path.join(dir, 'held__s', 'SKILL.md'), 'S');
         fs.symlinkSync(outside, path.join(dir, 'held__s', 'refs'), 'junction');
         /** @type {import('../../server/skillFolder.ts').SkillFolder} A folder on the real recycle bin. */
         const real = createSkillFolder(PORT, {
            dataFolder,
            log,
         });
         expect(await real.sync([])).toBe(true);
         expect(fs.readdirSync(dir)).toEqual([]);
         expect(fs.readdirSync(outside)).toEqual(['keep.md']);
         expect(fs.readFileSync(path.join(outside, 'keep.md'), 'utf8')).toBe('K');
         await vi.waitFor(() => {
            expect(fs.readdirSync(holding)).toEqual([]);
         }, {
            timeout: 30_000,
            interval: 50,
         });
         expect(fs.readdirSync(outside)).toEqual(['keep.md']);
         expect(lines).toEqual([]);
      }, 60_000);

   it('logs a failed background recycle and leaves the held folder for the next start', async () => {
      const { dataFolder, dir, holding, lines, log } = setup();
      const bin = manualTrash();
      const failing = createSkillFolder(PORT, {
         dataFolder,
         trash: bin.trash,
         log,
      });
      await failing.sync([
         skill('a__s', [['SKILL.md', 'S']], 'a'),
         skill('b__s', [['SKILL.md', 'S']], 'b'),
      ]);
      expect(await failing.sync([skill('b__s', [['SKILL.md', 'S3']], 'b')])).toBe(true);
      expect(fs.readFileSync(path.join(dir, 'b__s', 'SKILL.md'), 'utf8')).toBe('S3');
      bin.pending[0].reject(new Error('bin full'));
      await nextTurn();
      expect(lines.some((l) => /could not recycle .*a__s-.*: .*bin full/.test(l))).toBe(true);
      expect(fs.readdirSync(holding).map((name) => fs.readdirSync(path.join(holding, name)))).toEqual([['a__s']]);
   });

   it('logs a failed move and leaves the skill in place', async () => {
      const { dataFolder, dir, lines, log, trash } = setup();
      const folder = createSkillFolder(PORT, {
         dataFolder,
         trash,
         log,
      });
      await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a')]);
      vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
         throw new Error('busy');
      });
      expect(await folder.sync([])).toBe(false);
      expect(fs.readFileSync(path.join(dir, 'a__s', 'SKILL.md'), 'utf8')).toBe('S');
      expect(lines.some((l) => /could not recycle .*a__s: busy/.test(l))).toBe(true);
   });

   it('logs a failed ensure and resolves false without throwing', async () => {
      const { root, dataFolder, folder, lines } = setup();
      fs.mkdirSync(dataFolder, { recursive: true });
      fs.mkdirSync(path.join(root, 'elsewhere'));
      fs.symlinkSync(path.join(root, 'elsewhere'), path.join(dataFolder, `skills-${PORT}`), 'junction');
      expect(await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a')])).toBe(false);
      expect(fs.readdirSync(path.join(root, 'elsewhere'))).toEqual([]);
      expect(lines.some((l) => /skill folder: could not create .*: refusing to use the skill folder/.test(l)))
         .toBe(true);
   });

   it.skipIf(process.platform === 'win32')('creates folders 0o700 and files 0o600', async () => {
      const { folder, dir } = setup();
      await folder.sync([skill('a__s', [['SKILL.md', 'S']], 'a')]);
      expect(fs.statSync(path.join(dir, 'a__s')).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path.join(dir, 'a__s', 'SKILL.md')).mode & 0o777).toBe(0o600);
   });
});

/**
 * @typedef {object} BridgeFakeState
 * @property {RegistrySkill[]} current - The listed skills.
 * @property {(() => void) | undefined} listener - The mirror's listener.
 * @property {boolean} connected - Whether an endpoint is reachable.
 * @property {boolean} pushed - Whether the reachable endpoint has pushed its skills.
 */

/**
 * @typedef {object} BridgeFake
 * @property {BridgeFakeState} state - The fake's state.
 * @property {MirrorBridgeFake} bridge - The fake the mirror reads; `connected` and `pushed` decide its snapshot.
 */

/**
 * @typedef {object} MirrorBridgeFake
 * @property {import('vitest').Mock} skills - Returns the list.
 * @property {() => { skillsPushed: boolean } | undefined} snapshot - Returns an endpoint snapshot while connected.
 * @property {(listener: () => void) => () => void} subscribe - Stores the listener; returns its remover.
 */

/**
 * Build a fake bridge whose skill list a test sets through `state.current` and whose one listener it calls.
 * @returns {BridgeFake} The parts.
 */
function fakeBridge() {
   /** @type {BridgeFakeState} The fake's state. */
   const state = {
      current: [],
      listener: undefined,
      connected: true,
      pushed: true,
   };
   return {
      state,
      bridge: {
         skills: vi.fn(() => state.current),
         snapshot: () => (state.connected
            ? {
               socketId: 'gm',
               skillsPushed: state.pushed,
            }
            : undefined),
         subscribe: (listener) => {
            state.listener = listener;
            return () => {
               state.listener = undefined;
            };
         },
      },
   };
}

/**
 * @typedef {object} FolderFake
 * @property {import('../../server/skillFolder.ts').SkillFolder} folder - The fake folder.
 * @property {RegistrySkill[][]} calls - The skills of every sync, in order.
 * @property {{ running: number, most: number }} stats - Syncs running now, and the most at once.
 * @property {() => void} hold - Makes later syncs wait until `release`.
 * @property {() => void} release - Lets held syncs resolve and later ones resolve at once.
 */

/**
 * Build a fake skill folder whose syncs record their skills, count how many run at once, and wait while held.
 * @returns {FolderFake} The parts.
 */
function fakeFolder() {
   /** @type {RegistrySkill[][]} The skills of every sync, in order. */
   const calls = [];
   /** @type {{ running: number, most: number }} Syncs running now, and the most at once. */
   const stats = {
      running: 0,
      most: 0,
   };
   /** @type {Promise<void> | null} The gate a held sync waits on, or null when syncs resolve at once. */
   let gate = null;
   /**
    * Opens the gate.
    * @type {() => void}
    */
   let open = () => {};
   return {
      calls,
      stats,
      hold: () => {
         gate = new Promise((resolve) => {
            open = resolve;
         });
      },
      release: () => {
         gate = null;
         open();
      },
      folder: {
         addDir: 'unused',
         ensure: () => 'unused',
         sync: async (skills) => {
            calls.push(skills);
            stats.running += 1;
            stats.most = Math.max(stats.most, stats.running);
            if (gate !== null) {
               await gate;
            }
            stats.running -= 1;
            return true;
         },
      },
   };
}

describe('skill mirror', () => {
   it('starts with one sync of the default-order skills', async () => {
      const { bridge } = fakeBridge();
      const fake = fakeFolder();
      const mirror = startSkillMirror(bridge, fake.folder);
      await mirror.idle();
      expect(fake.calls).toEqual([[]]);
      expect(bridge.skills).toHaveBeenCalledWith();
      mirror.dispose();
   });

   it('runs one more sync with the latest set when changes arrive during a sync', async () => {
      const { bridge, state } = fakeBridge();
      const fake = fakeFolder();
      fake.hold();
      const mirror = startSkillMirror(bridge, fake.folder);
      await nextTurn();
      expect(fake.calls).toHaveLength(1);
      /** @type {RegistrySkill[][]} Three different sets, sent while the first sync is held. */
      const sets = [
         [skill('a__s', [['SKILL.md', '1']], 'a')],
         [skill('a__s', [['SKILL.md', '2']], 'a')],
         [skill('a__s', [['SKILL.md', '3']], 'a')],
      ];
      for (const set of sets) {
         state.current = set;
         state.listener?.();
         await nextTurn();
      }
      fake.release();
      await mirror.idle();
      expect(fake.calls).toEqual([
         [],
         sets[2],
      ]);
      expect(fake.stats.most).toBe(1);
      mirror.dispose();
   });

   it('skips a sync whose skills did not change', async () => {
      const { bridge, state } = fakeBridge();
      const fake = fakeFolder();
      const mirror = startSkillMirror(bridge, fake.folder);
      await mirror.idle();
      state.listener?.();
      await mirror.idle();
      expect(fake.calls).toHaveLength(1);
      mirror.dispose();
   });

   it('stops following the bridge after dispose', async () => {
      const { bridge, state } = fakeBridge();
      const fake = fakeFolder();
      const mirror = startSkillMirror(bridge, fake.folder);
      await mirror.idle();
      /** @type {(() => void) | undefined} The listener before dispose. */
      const listener = state.listener;
      mirror.dispose();
      expect(state.listener).toBeUndefined();
      state.current = [skill('a__s', [['SKILL.md', 'S']], 'a')];
      listener?.();
      await mirror.idle();
      expect(fake.calls).toHaveLength(1);
   });

   it('syncs the same set again after a sync with a failure', async () => {
      const { dataFolder, dir, log, trash } = setup();
      const { bridge, state } = fakeBridge();
      fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
      /** @type {import('vitest').MockInstance} The move, failing once. */
      const move = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
         throw new Error('busy');
      });
      const mirror = startSkillMirror(bridge, createSkillFolder(PORT, {
         dataFolder,
         trash,
         log,
      }));
      await mirror.idle();
      expect(fs.existsSync(path.join(dir, 'stale__s'))).toBe(true);
      state.listener?.();
      await mirror.idle();
      expect(move.mock.calls.map(([from]) => from).filter((from) => from.startsWith(dir))).toEqual([
         path.join(dir, 'stale__s'),
         path.join(dir, 'stale__s'),
      ]);
      expect(fs.readdirSync(dir)).toEqual([]);
      mirror.dispose();
   });

   it('ends a sync whose recycle is still pending and writes the next set before it resolves', async () => {
      const { dataFolder, dir, log } = setup();
      const { bridge, state } = fakeBridge();
      fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
      const bin = manualTrash();
      const mirror = startSkillMirror(bridge, createSkillFolder(PORT, {
         dataFolder,
         trash: bin.trash,
         log,
      }));
      await mirror.idle();
      expect(bin.trash).toHaveBeenCalledTimes(1);
      state.current = [skill('b__s', [['SKILL.md', 'B']], 'b')];
      state.listener?.();
      await mirror.idle();
      expect(fs.readdirSync(dir)).toEqual(['b__s']);
      expect(fs.readFileSync(path.join(dir, 'b__s', 'SKILL.md'), 'utf8')).toBe('B');
      expect(bin.pending).toHaveLength(1);
      mirror.dispose();
   });

   it('empties the folder at start even with no endpoint', async () => {
      const { dataFolder, dir, log, trash } = setup();
      const { bridge, state } = fakeBridge();
      state.connected = false;
      fs.mkdirSync(path.join(dir, 'stale__s'), { recursive: true });
      const mirror = startSkillMirror(bridge, createSkillFolder(PORT, {
         dataFolder,
         trash,
         log,
      }));
      await mirror.idle();
      expect(fs.readdirSync(dir)).toEqual([]);
      mirror.dispose();
   });

   it('keeps the last set while no endpoint is reachable and empties it for an endpoint that lists nothing',
      async () => {
         const { bridge, state } = fakeBridge();
         const fake = fakeFolder();
         const mirror = startSkillMirror(bridge, fake.folder);
         await mirror.idle();
         /** @type {RegistrySkill[]} The set the connected endpoint lists. */
         const listed = [skill('a__s', [['SKILL.md', 'S']], 'a')];
         state.current = listed;
         state.listener?.();
         await mirror.idle();
         state.connected = false;
         state.current = [];
         state.listener?.();
         await mirror.idle();
         expect(fake.calls).toEqual([
            [],
            listed,
         ]);
         state.connected = true;
         state.listener?.();
         await mirror.idle();
         expect(fake.calls).toEqual([
            [],
            listed,
            [],
         ]);
         mirror.dispose();
      });

   it('keeps the last set while the reachable endpoint has pushed no skills, and syncs its first push', async () => {
      const { bridge, state } = fakeBridge();
      const fake = fakeFolder();
      const mirror = startSkillMirror(bridge, fake.folder);
      await mirror.idle();
      /** @type {RegistrySkill[]} The set the first endpoint lists. */
      const listed = [skill('a__s', [['SKILL.md', 'S']], 'a')];
      state.current = listed;
      state.listener?.();
      await mirror.idle();
      state.pushed = false;
      state.current = [];
      state.listener?.();
      await mirror.idle();
      expect(fake.calls).toEqual([
         [],
         listed,
      ]);
      /** @type {RegistrySkill[]} The set the reconnected endpoint pushes. */
      const pushed = [skill('b__s', [['SKILL.md', 'T']], 'b')];
      state.pushed = true;
      state.current = pushed;
      state.listener?.();
      await mirror.idle();
      expect(fake.calls).toEqual([
         [],
         listed,
         pushed,
      ]);
      mirror.dispose();
   });

   it('empties the folder for a first push that lists no skills', async () => {
      const { bridge, state } = fakeBridge();
      const fake = fakeFolder();
      const mirror = startSkillMirror(bridge, fake.folder);
      await mirror.idle();
      /** @type {RegistrySkill[]} The set the first endpoint lists. */
      const listed = [skill('a__s', [['SKILL.md', 'S']], 'a')];
      state.current = listed;
      state.listener?.();
      await mirror.idle();
      state.pushed = false;
      state.current = [];
      state.listener?.();
      await mirror.idle();
      state.pushed = true;
      state.listener?.();
      await mirror.idle();
      expect(fake.calls).toEqual([
         [],
         listed,
         [],
      ]);
      mirror.dispose();
   });
});
