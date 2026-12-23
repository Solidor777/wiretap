import { describe, it, expect, afterEach, vi } from 'vitest';
import { registerBridgeSettings } from '~/settings/bridgeSettings.js';
import { isBridgeSettingKey, readBridgeSettings } from '~/bridge/bridgeSettings.js';
import { defaultBridgeSettings } from '$shared/bridgeSettings.js';

/** @type {string} A well-formed sha256 hex digest. */
const sha = 'a'.repeat(64);

afterEach(() => {
   delete globalThis.game;
});

describe('bridge settings on the client', () => {
   it('registers backupFolder as a world-scope restricted config String setting defaulting to empty', () => {
      /** @type {Map<string, object>} Registered setting configs keyed by `<module>.<key>`. */
      const registered = new Map();
      globalThis.game = {
         settings: {
            register: (module, key, config) => {
               registered.set(`${module}.${key}`, config);
            },
         },
      };
      registerBridgeSettings();
      expect([...registered.keys()]).toEqual([
         'wiretap.backupFolder',
         'wiretap.skillDecisions',
      ]);
      expect(registered.get('wiretap.backupFolder')).toEqual({
         name: 'WIRETAP.Settings.BackupFolder.Name',
         hint: 'WIRETAP.Settings.BackupFolder.Hint',
         scope: 'world',
         restricted: true,
         config: true,
         type: String,
         default: '',
      });
   });

   it('registers skillDecisions as a hidden GM-only world Array setting', () => {
      /** @type {import('vitest').Mock} The register mock. */
      const register = vi.fn();
      globalThis.game = { settings: { register } };
      registerBridgeSettings();
      expect(register).toHaveBeenCalledWith('wiretap', 'skillDecisions', {
         scope: 'world',
         restricted: true,
         config: false,
         type: Array,
         default: [],
      });
   });

   it('reads the sanitized skill decisions', () => {
      /** @type {object} A well-formed decision. */
      const good = {
         name: 'x__y',
         sha256: sha,
         decision: 'allow',
      };
      globalThis.game = {
         settings: {
            get: (module, key) => (key === 'skillDecisions'
               ? [
                  good,
                  'junk',
               ]
               : ''),
         },
      };
      expect(readBridgeSettings().skillDecisions).toEqual([good]);
   });

   it('reads the sanitized backupFolder, and the defaults when the read throws', () => {
      /** @type {unknown} The stored value the fake settings return. */
      let stored = 'C:\\backups';
      globalThis.game = {
         settings: {
            get: (module, key) => (module === 'wiretap' && key === 'backupFolder' ? stored : []),
         },
      };
      expect(readBridgeSettings()).toEqual({
         backupFolder: 'C:\\backups',
         skillDecisions: [],
      });
      stored = 'C:\\bad\nfolder';
      expect(readBridgeSettings()).toEqual(defaultBridgeSettings());
      stored = 42;
      expect(readBridgeSettings()).toEqual(defaultBridgeSettings());
      globalThis.game.settings.get = () => {
         throw new Error('not registered');
      };
      expect(readBridgeSettings()).toEqual(defaultBridgeSettings());
   });

   it('recognises wiretap.backupFolder and wiretap.skillDecisions as bridge setting keys', () => {
      expect(isBridgeSettingKey('wiretap.backupFolder')).toBe(true);
      expect(isBridgeSettingKey('wiretap.skillDecisions')).toBe(true);
      for (const key of [
         'wiretap.allowUserWrites',
         'wiretap.allowBackupAnyFolder',
         'wiretap.terminalTheme',
         'core.backupFolder',
         'backupFolder',
         'wiretap.',
         undefined,
         null,
         5,
      ]) {
         expect(isBridgeSettingKey(key), String(key)).toBe(false);
      }
   });
});

describe('the unusable Backup folder notice', () => {
   it('logs once per stored value why the setting is unused and names the default folder', () => {
      /** @type {unknown} The stored value the fake settings return. */
      let stored = `C:\\${'a'.repeat(1100)}`;
      globalThis.game = { settings: { get: () => stored } };
      /** @type {import('vitest').MockInstance} The console warning spy. */
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
         expect(readBridgeSettings()).toEqual(defaultBridgeSettings());
         readBridgeSettings();
         stored = 'C:\\MOCK\tfolder';
         expect(readBridgeSettings()).toEqual(defaultBridgeSettings());
         stored = 'C:\\MOCK_backups';
         readBridgeSettings();
         stored = '';
         readBridgeSettings();
         expect(warn.mock.calls.map(([line]) => line)).toEqual([
            'Wiretap | The Backup folder setting is over 1024 bytes, so backups use the default folder '
               + '(the backups folder in Wiretap\'s data folder) instead.',
            'Wiretap | The Backup folder setting holds a control character, so backups use the default folder '
               + '(the backups folder in Wiretap\'s data folder) instead.',
         ]);
      } finally {
         warn.mockRestore();
      }
   });
});
