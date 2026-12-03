import { describe, it, expect, beforeEach } from 'vitest';
import { WRITE_PERMISSIONS } from '$shared/writePermissions.js';
import { permissionLangKey, registerWritePermissionSettings } from '~/settings/writePermissions.js';
import lang from '../../lang/en.json';

/**
 * Resolve a dotted localization key against the nested en.json object.
 * @param {string} key - The dotted key.
 * @returns {unknown} The value at the key, or undefined when any segment is missing.
 */
function resolveLang(key) {
   return key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), lang);
}

/** @type {[string, string, object][]} The register calls, as [module, name, config]. */
let registered;

beforeEach(() => {
   registered = [];
   globalThis.game = {
      settings: {
         register: (module, name, config) => {
            registered.push([
               module,
               name,
               config,
            ]);
         },
      },
   };
});

describe('write permission settings', () => {
   it('registers one world-scope GM setting per permission, defaulting to ask', () => {
      registerWritePermissionSettings();
      expect(registered.map(([, name]) => name)).toEqual(Object.keys(WRITE_PERMISSIONS));
      for (const [module, name, config] of registered) {
         expect(module).toBe('wiretap');
         expect(config).toMatchObject({ scope: 'world', restricted: true, config: true, type: String, default: 'ask' });
         expect(Object.keys(config.choices)).toEqual([
            'allow',
            'ask',
            'deny',
         ]);
         expect(config.name).toBe(permissionLangKey(name, 'Name'));
         expect(config.hint).toBe(permissionLangKey(name, 'Hint'));
      }
   });

   it('derives the key from the setting name', () => {
      expect(permissionLangKey('worldChanges', 'Name')).toBe('WIRETAP.Settings.WritePermissions.WorldChanges.Name');
   });

   it('has a name, a hint and the three choice texts in lang/en.json for every permission', () => {
      registerWritePermissionSettings();
      const keys = [];
      for (const [, name, config] of registered) {
         keys.push(permissionLangKey(name, 'Name'), permissionLangKey(name, 'Hint'), ...Object.values(config.choices));
      }
      for (const key of keys) {
         const text = resolveLang(key);
         expect(typeof text, key).toBe('string');
         expect(text.length, key).toBeGreaterThan(0);
      }
   });
});
