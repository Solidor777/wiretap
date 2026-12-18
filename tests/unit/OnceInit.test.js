import { describe, it, expect, beforeEach, vi } from 'vitest';
import onceInit from '~/hooks/OnceInit.js';
import { bridgeState, reidentifyBridge } from '~/bridge/foundryBridge.js';
import { GATES } from '$shared/gates.js';
import { savedPrompts } from '~/components/savedPrompts.svelte.js';
import { WRITE_PERMISSIONS } from '$shared/writePermissions.js';
import lang from '../../lang/en.json';

// The real tab class extends a Foundry global at import time, which the unit environment does not provide.
vi.mock('~/apps/WiretapSidebarTab.js', () => ({ default: class {} }));
vi.mock('~/apps/SkillReviewApp.js', () => ({
   default: class {},
   openSkillReview: vi.fn(),
}));

// The bridge re-identify entry point is observed through a spy; the real implementation is covered in
// foundryBridge.identify.test.js.
vi.mock('~/bridge/foundryBridge.js', () => ({
   bridgeState: { identified: false },
   reidentifyBridge: vi.fn(),
}));

describe('onceInit settings registration', () => {
   /** @type {Map<string, object>} Registered setting configs keyed by setting key. */
   let registered;

   /** @type {Map<string, object>} Registered settings menu configs keyed by menu key. */
   let menus;

   beforeEach(() => {
      vi.mocked(reidentifyBridge).mockClear();
      registered = new Map();
      menus = new Map();
      globalThis.__WIRETAP_PROBE__ = false;
      globalThis.CONFIG = {
         ui: {},
         queries: {},
      };
      globalThis.foundry.applications = {
         sidebar: {
            AbstractSidebarTab: class {},
            Sidebar: { TABS: {} },
         },
      };
      globalThis.game = {
         i18n: globalThis.game.i18n,
         modules: new Map([['wiretap', {}]]),
         settings: {
            register: (module, key, config) => {
               registered.set(key, config);
            },
            get: (module, key) => registered.get(key).default,
            registerMenu: vi.fn((module, key, config) => {
               menus.set(key, config);
            }),
         },
      };
   });

   it('does not add the sidebar tab at init', () => {
      onceInit();
      expect(CONFIG.ui.wiretap).toBeUndefined();
      expect(foundry.applications.sidebar.Sidebar.TABS.wiretap).toBeUndefined();
   });

   it('registers serverUrl with the IPv4 loopback default the sidecar binds', () => {
      onceInit();
      expect(registered.get('serverUrl').default).toBe('http://127.0.0.1:31416');
   });

   it('registers terminalCwd as a client String setting with an empty default shown in Configure Settings', () => {
      onceInit();
      const config = registered.get('terminalCwd');
      expect(config.scope).toBe('client');
      expect(config.config).toBe(true);
      expect(config.type).toBe(String);
      expect(config.default).toBe('');
      expect(config.name).toBe('WIRETAP.Settings.TerminalCwd.Name');
      expect(config.hint).toBe('WIRETAP.Settings.TerminalCwd.Hint');
      expect(typeof lang.WIRETAP.Settings.TerminalCwd.Name).toBe('string');
      expect(lang.WIRETAP.Settings.TerminalCwd.Name).not.toBe('');
      expect(typeof lang.WIRETAP.Settings.TerminalCwd.Hint).toBe('string');
      expect(lang.WIRETAP.Settings.TerminalCwd.Hint).not.toBe('');
   });

   it('registers endpointKind as a hidden client String setting choosing human or agent, default human', () => {
      onceInit();
      const config = registered.get('endpointKind');
      expect(config.scope).toBe('client');
      expect(config.config).toBe(false);
      expect(config.type).toBe(String);
      expect(Object.keys(config.choices)).toEqual(['human', 'agent']);
      expect(config.default).toBe('human');
   });

   it('registers the saved prompts as a hidden client setting that feeds the list', () => {
      onceInit();
      expect(registered.get('savedPrompts')).toMatchObject({
         scope: 'client',
         config: false,
         type: Array,
         default: [],
      });
      registered.get('savedPrompts').onChange(['One']);
      expect(savedPrompts.list).toEqual(['One']);
   });

   it('registers every gate of the shared registry as a world-scope restricted setting', () => {
      onceInit();
      for (const name of Object.keys(GATES)) {
         expect(registered.get(name)?.scope, name).toBe('world');
         expect(registered.get(name)?.restricted, name).toBe(true);
      }
   });

   it('registers the six write permission settings as world-scope restricted choices defaulting to ask', () => {
      onceInit();
      for (const name of Object.keys(WRITE_PERMISSIONS)) {
         expect(registered.get(name)?.scope, name).toBe('world');
         expect(registered.get(name)?.restricted, name).toBe(true);
         expect(registered.get(name)?.default, name).toBe('ask');
      }
      expect(Object.keys(WRITE_PERMISSIONS)).toHaveLength(6);
   });

   it('registers the bridge settings at init', () => {
      onceInit();
      const config = registered.get('backupFolder');
      expect(config?.scope).toBe('world');
      expect(config?.restricted).toBe(true);
      expect(config?.type).toBe(String);
      expect(config?.default).toBe('');
   });

   it('registers the skill review menu for GMs', () => {
      onceInit();
      expect(game.settings.registerMenu).toHaveBeenCalledWith('wiretap', 'skillReview', expect.objectContaining({
         label: 'WIRETAP.SkillReview.Menu.Label',
         restricted: true,
      }));
   });

   it('registers the write log menu', () => {
      onceInit();
      expect(menus.has('writeLog')).toBe(true);
   });

   it('registers the terminal scrollback setting at init', () => {
      onceInit();
      const config = registered.get('terminalScrollback');
      expect(config?.scope).toBe('world');
      expect(config?.restricted).toBe(true);
      expect(config?.type).toBe(Number);
   });

   it('re-identifies the bridge when endpointKind changes', () => {
      onceInit();
      registered.get('endpointKind').onChange('agent');
      expect(reidentifyBridge).toHaveBeenCalledTimes(1);
   });

   it('registers both sheet user queries for every user', () => {
      globalThis.game.user = {
         id: 'MOCKPLAYER000001',
         isGM: false,
      };
      onceInit();
      expect(CONFIG.queries['wiretap.openSheet']).toBeTypeOf('function');
      expect(CONFIG.queries['wiretap.closeSheet']).toBeTypeOf('function');
   });

   it('exposes api.bridge.identified reflecting the bridge state', () => {
      onceInit();
      const api = globalThis.game.modules.get('wiretap').api;
      expect(api.bridge.identified).toBe(false);
      bridgeState.identified = true;
      expect(api.bridge.identified).toBe(true);
      bridgeState.identified = false;
   });
});
