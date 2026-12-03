import { describe, it, expect } from 'vitest';
import { WRITE_PERMISSIONS } from '$shared/writePermissions.js';
import { ALLOW_WRITES, settingsGetter } from './writePermissionsFixture.js';

describe('write permission fixture', () => {
   it('allows every permission unless a test names its own value', () => {
      const get = settingsGetter({
         mapDeletes: 'deny',
         allowUserWrites: true,
      });
      expect(get('wiretap', 'mapDeletes')).toBe('deny');
      expect(get('wiretap', 'worldChanges')).toBe('allow');
      expect(get('wiretap', 'allowUserWrites')).toBe(true);
      expect(get('wiretap', 'allowMacroExecution')).toBeUndefined();
      expect(Object.keys(ALLOW_WRITES)).toEqual(Object.keys(WRITE_PERMISSIONS));
   });

   it('lets the global test settings answer allow for the permissions and the old default otherwise', () => {
      expect(game.settings.get('wiretap', 'worldDeletes')).toBe('allow');
      expect(game.settings.get('wiretap', 'serverUrl')).toBe('http://127.0.0.1:31416');
   });
});
