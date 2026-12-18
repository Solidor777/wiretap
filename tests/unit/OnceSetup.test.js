import { describe, it, expect, beforeEach, vi } from 'vitest';
import onceSetup from '~/hooks/OnceSetup.js';
import WiretapSidebarTab from '~/apps/WiretapSidebarTab.js';

// The real tab class extends a Foundry global at import time, which the unit environment does not provide.
vi.mock('~/apps/WiretapSidebarTab.js', () => ({ default: class {} }));

/** @type {string[]} The per-client Wiretap settings shown in Configure Settings to a GM only. */
const PER_CLIENT_KEYS = [
   'serverUrl',
   'terminalCommand',
   'terminalTheme',
   'terminalFontSize',
   'terminalCwd',
];

describe('onceSetup sidebar tab', () => {
   beforeEach(() => {
      globalThis.CONFIG = { ui: {} };
      globalThis.foundry.applications = {
         sidebar: {
            AbstractSidebarTab: class {},
            Sidebar: { TABS: {} },
         },
      };
      globalThis.game = {
         i18n: globalThis.game.i18n,
         // Foundry has registered every setting by the setup hook.
         settings: {
            settings: new Map(PER_CLIENT_KEYS.map((key) => [
               `wiretap.${key}`,
               {
                  namespace: 'wiretap',
                  key,
                  scope: 'client',
                  config: true,
               },
            ])),
         },
      };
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

describe('onceSetup per-client settings', () => {
   /** @type {Map<string, {namespace: string, key: string, scope: string, config: boolean}>} The registered settings. */
   let registered;

   beforeEach(() => {
      globalThis.CONFIG = { ui: {} };
      globalThis.foundry.applications = {
         sidebar: {
            AbstractSidebarTab: class {},
            Sidebar: { TABS: {} },
         },
      };
      // Foundry keeps each registered setting's configuration in `game.settings.settings`, keyed
      // `<namespace>.<key>`; Configure Settings lists only the entries whose `config` is true.
      registered = new Map(PER_CLIENT_KEYS.map((key) => [
         `wiretap.${key}`,
         {
            namespace: 'wiretap',
            key,
            scope: 'client',
            config: true,
         },
      ]));
      globalThis.game = {
         i18n: globalThis.game.i18n,
         settings: { settings: registered },
      };
   });

   it('hides the five per-client settings from Configure Settings for a player and keeps them registered', () => {
      /** @type {Map<string, object>} Each setting's configuration object as registered, before the hook runs. */
      const before = new Map(registered);
      globalThis.game.user = { isGM: false };
      onceSetup();
      for (const key of PER_CLIENT_KEYS) {
         /** @type {string} The setting's id in the settings map. */
         const id = `wiretap.${key}`;
         expect(registered.get(id), id).toBe(before.get(id));
         expect(registered.get(id).config, id).toBe(false);
      }
   });

   it('leaves the five per-client settings shown in Configure Settings for a GM', () => {
      globalThis.game.user = { isGM: true };
      onceSetup();
      for (const key of PER_CLIENT_KEYS) {
         /** @type {string} The setting's id in the settings map. */
         const id = `wiretap.${key}`;
         expect(registered.get(id).config, id).toBe(true);
      }
   });
});
