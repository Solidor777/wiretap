// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GATES } from '../../shared/gates.js';
import { recordGateSettings, restoreGateSettings } from '../e2e/gates.js';

/** @type {{ files: Map<string, string> }} The mock file system: file contents by path. */
const disk = vi.hoisted(() => ({ files: new Map() }));

vi.mock('node:fs', () => {
   /** @type {object} The mock `fs` calls `tests/e2e/gates.js` makes, held in `disk.files`. */
   const mockFs = {
      existsSync: (file) => disk.files.has(file),
      readFileSync: (file) => disk.files.get(file),
      writeFileSync: (file, text) => {
         disk.files.set(file, text);
      },
      mkdirSync: () => {},
   };
   return {
      default: mockFs,
      ...mockFs,
   };
});
vi.mock('@playwright/test', () => ({
   chromium: {},
   expect: {},
}));
vi.mock('../../playwright.config.mjs', () => ({ default: { use: { baseURL: 'http://MOCK.example' } } }));
vi.mock('../e2e/fixtures.js', () => ({ login: vi.fn() }));

/** @type {string} The gate setting these tests open and restore. */
const GATE = Object.keys(GATES)[0];

/**
 * A `Map` of mock world Setting documents by key, with `getSetting` as `WorldSettings` has it.
 * @extends {Map<string, object>}
 */
class MockSettings extends Map {
   /**
    * Find the world setting of a key, as `WorldSettings#getSetting` does for a null user.
    * @param {string} key - The `<namespace>.<name>` key to find.
    * @returns {object | undefined} The mock setting of that key, if one is stored.
    */
   getSetting(key) {
      return this.get(key);
   }
}

/** @type {MockSettings} The mock world setting collection. */
let stored;

/** @type {Record<string, unknown>} The values `game.settings.get` reads: stored ones, else the default false. */
let values;

/**
 * Store a mock Setting document for a Wiretap setting, as `game.settings.set` does.
 * @param {string} name - The Wiretap setting name.
 * @param {unknown} value - The value to store.
 * @returns {object} The mock setting.
 */
function storeSetting(name, value) {
   values[name] = value;
   /** @type {object} The mock Setting document. */
   const setting = {
      key: `wiretap.${name}`,
      delete: vi.fn(async () => {
         stored.delete(`wiretap.${name}`);
         delete values[name];
      }),
   };
   stored.set(`wiretap.${name}`, setting);
   return setting;
}

/** @type {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} A page whose evaluate runs in place. */
const page = { evaluate: async (fn, arg) => fn(arg) };

describe('restoreGateSettings', () => {
   beforeEach(() => {
      disk.files.clear();
      stored = new MockSettings();
      values = {};
      globalThis.game = {
         world: { id: 'test-mock' },
         settings: {
            storage: new Map([
               [
                  'world',
                  stored,
               ],
            ]),
            get: (namespace, name) => values[name] ?? false,
            set: vi.fn(async (namespace, name, value) => {
               storeSetting(name, value);
            }),
         },
      };
   });

   afterEach(() => {
      delete globalThis.game;
   });

   it('deletes the stored Setting a spec created when none was stored before', async () => {
      await recordGateSettings(page);
      storeSetting(GATE, true);
      const created = stored.getSetting(`wiretap.${GATE}`);
      await restoreGateSettings(page);
      expect(created.delete).toHaveBeenCalledTimes(1);
      expect(stored.has(`wiretap.${GATE}`)).toBe(false);
      expect(game.settings.set).not.toHaveBeenCalled();
   });

   it('sets the old value back when a Setting was stored before', async () => {
      const before = storeSetting(GATE, false);
      await recordGateSettings(page);
      values[GATE] = true;
      await restoreGateSettings(page);
      expect(before.delete).not.toHaveBeenCalled();
      expect(game.settings.set).toHaveBeenCalledWith('wiretap', GATE, false);
   });
});
