import { describe, it, expect, beforeEach, vi } from 'vitest';
import onceSetup from '~/hooks/OnceSetup.js';
import WiretapSidebarTab from '~/apps/WiretapSidebarTab.js';

// The real tab class extends a Foundry global at import time, which the unit environment does not provide.
vi.mock('~/apps/WiretapSidebarTab.js', () => ({ default: class {} }));

describe('onceSetup sidebar tab', () => {
   beforeEach(() => {
      globalThis.CONFIG = { ui: {} };
      globalThis.foundry.applications = {
         sidebar: {
            AbstractSidebarTab: class {},
            Sidebar: { TABS: {} },
         },
      };
      globalThis.game = { i18n: globalThis.game.i18n };
   });

   it('adds the Wiretap tab for a GM user', () => {
      globalThis.game.user = { isGM: true };
      onceSetup();
      expect(CONFIG.ui.wiretap).toBe(WiretapSidebarTab);
      expect(foundry.applications.sidebar.Sidebar.TABS.wiretap).toEqual({
         tooltip: 'WIRETAP.SidebarTab',
         icon: 'fa-solid fa-user-secret',
      });
   });

   it('adds nothing for a user whose isGM is false', () => {
      globalThis.game.user = { isGM: false };
      onceSetup();
      expect(CONFIG.ui.wiretap).toBeUndefined();
      expect(foundry.applications.sidebar.Sidebar.TABS.wiretap).toBeUndefined();
   });

   it('adds nothing when game.user is null', () => {
      globalThis.game.user = null;
      onceSetup();
      expect(CONFIG.ui.wiretap).toBeUndefined();
      expect(foundry.applications.sidebar.Sidebar.TABS.wiretap).toBeUndefined();
   });
});
