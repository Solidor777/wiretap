import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerWriteLogMenu } from '~/settings/writeLogMenu.js';
import WriteLogApp from '~/apps/WriteLogApp.js';

describe('registerWriteLogMenu', () => {
   /** @type {import('vitest').Mock} The settings menu registration spy. */
   let registerMenu;

   beforeEach(() => {
      registerMenu = vi.fn();
      globalThis.game.settings.registerMenu = registerMenu;
   });

   it('registers the write log menu for GMs only', () => {
      registerWriteLogMenu();
      expect(registerMenu).toHaveBeenCalledTimes(1);
      expect(registerMenu).toHaveBeenCalledWith('wiretap', 'writeLog', expect.objectContaining({
         restricted: true,
         type: WriteLogApp,
      }));
      expect(registerMenu).toHaveBeenCalledWith('wiretap', 'writeLog', {
         name: 'WIRETAP.WriteLog.MenuName',
         label: 'WIRETAP.WriteLog.MenuLabel',
         hint: 'WIRETAP.WriteLog.MenuHint',
         icon: 'fa-solid fa-list',
         type: WriteLogApp,
         restricted: true,
      });
   });
});
