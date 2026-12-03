import { describe, it, expect } from 'vitest';
import {
   APPROVAL_DENIED,
   APPROVAL_STALE,
   APPROVAL_WAIT_MS,
   PERMISSION_DEFAULT,
   REASON_MAX_CHARS,
   TURN_GRANT_MS,
   WRITE_PERMISSIONS,
   permissionDenial,
   permissionSetting,
   sanitizePermission,
} from '../../shared/writePermissions.js';
import { utf8Bytes } from '../../shared/utf8.js';

describe('write permissions', () => {
   it('names one setting per area and action, in a fixed order', () => {
      expect(Object.keys(WRITE_PERMISSIONS)).toEqual([
         'worldChanges',
         'worldDeletes',
         'mapChanges',
         'mapDeletes',
         'compendiumChanges',
         'compendiumDeletes',
      ]);
      expect(permissionSetting('maps', 'delete')).toBe('mapDeletes');
      expect(permissionSetting('compendiums', 'change')).toBe('compendiumChanges');
      expect(Object.isFrozen(WRITE_PERMISSIONS.worldChanges)).toBe(true);
   });

   it('reads only allow, ask and deny; any other value reads as ask', () => {
      expect(sanitizePermission('allow')).toBe('allow');
      expect(sanitizePermission('deny')).toBe('deny');
      for (const value of [undefined, null, false, true, 'ALLOW', ' allow', 'Allow', 1, {}, []]) {
         expect(sanitizePermission(value)).toBe('ask');
      }
   });

   it('pins the default, the wait, the grant, the reason limit and the codes', () => {
      expect(PERMISSION_DEFAULT).toBe('ask');
      expect(APPROVAL_WAIT_MS).toBe(120000);
      expect(TURN_GRANT_MS).toBe(300000);
      expect(REASON_MAX_CHARS).toBe(500);
      expect([APPROVAL_DENIED, APPROVAL_STALE]).toEqual(['APPROVAL_DENIED', 'APPROVAL_STALE']);
   });

   it('words a denial that names the setting within 256 bytes', () => {
      expect(permissionDenial('world', 'change')).toBe(
         'Write permission worldChanges is set to deny: only a GM can change it in the Wiretap module settings.',
      );
      for (const name of Object.keys(WRITE_PERMISSIONS)) {
         const { area, action } = WRITE_PERMISSIONS[name];
         expect(utf8Bytes(permissionDenial(area, action))).toBeLessThanOrEqual(256);
      }
   });
});
