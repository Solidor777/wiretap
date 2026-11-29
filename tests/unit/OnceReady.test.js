import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/** @type {string[]} The order in which the mocked collaborators were called. */
const calls = [];

/** @type {Readonly<object>} The stand-in for the plugin API the hook must receive. */
const SENTINEL = Object.freeze({});

vi.mock('~/bridge/TerminalConnection.svelte.js', () => ({
   connection: {
      connect: (url) => calls.push(`connect:${url}`),
   },
}));
/**
 * The resolvers of the shipped skill's registration and of the skill registry's `settled`, set by the mocks.
 * @type {{ shipped?: () => void, settled?: () => void }}
 */
const resolvers = {};

vi.mock('~/bridge/foundryBridge.js', () => ({
   initFoundryBridge: () => calls.push('initFoundryBridge'),
   holdRegistryPushes: () => {
      calls.push('holdRegistryPushes');
      return () => calls.push('releaseRegistryPushes');
   },
}));
vi.mock('~/bridge/skillRegistry.js', () => ({
   skillRegistry: {
      settled: () => {
         calls.push('settled');
         return new Promise((resolve) => {
            resolvers.settled = resolve;
         });
      },
   },
}));
vi.mock('~/bridge/scripts/index.js', () => ({
   registerShippedScripts: () => calls.push('registerShippedScripts'),
}));
vi.mock('~/bridge/shippedSkills.js', () => ({
   registerShippedSkills: () => {
      calls.push('registerShippedSkills');
      return new Promise((resolve) => {
         resolvers.shipped = resolve;
      });
   },
}));
vi.mock('~/bridge/skillReviewNotice.js', () => ({
   noticeSkillReview: () => calls.push('noticeSkillReview'),
}));
vi.mock('~/bridge/pluginApi.js', () => ({
   PLUGIN_HOOK: 'wiretap.registerTools',
   pluginApi: SENTINEL,
}));

const { default: onceReady } = await import('~/hooks/OnceReady.js');

beforeEach(() => {
   calls.length = 0;
   vi.spyOn(console, 'log');
   globalThis.Hooks.callAll = vi.fn((name, api) => calls.push(`hook:${name}:${api === SENTINEL}`));
});

afterEach(() => {
   delete globalThis.game;
   vi.restoreAllMocks();
});

describe('onceReady', () => {
   it('registers the scripts and skill before wiring the socket, holds the pushes, then fires the hook and the notice'
      + ' (GM)', () => {
      globalThis.game = {
         user: { isGM: true },
         settings: { get: () => 'http://127.0.0.1:31416' },
      };
      onceReady();
      expect(console.log).not.toHaveBeenCalled();
      expect(calls).toEqual([
         'connect:http://127.0.0.1:31416',
         'registerShippedScripts',
         'registerShippedSkills',
         'initFoundryBridge',
         'holdRegistryPushes',
         'hook:wiretap.registerTools:true',
         'settled',
         'noticeSkillReview',
      ]);
   });

   it('releases the registry pushes once the shipped skill and the hook\'s registrations have settled', async () => {
      globalThis.game = {
         user: { isGM: true },
         settings: { get: () => 'http://127.0.0.1:31416' },
      };
      onceReady();
      resolvers.settled();
      await new Promise((resolve) => {
         setTimeout(resolve, 0);
      });
      expect(calls).not.toContain('releaseRegistryPushes');
      resolvers.shipped();
      await new Promise((resolve) => {
         setTimeout(resolve, 0);
      });
      expect(calls.at(-1)).toBe('releaseRegistryPushes');
   });

   it('fires the hook but connects and registers nothing for a user who is not a GM', () => {
      globalThis.game = {
         user: { isGM: false },
         settings: { get: () => 'http://127.0.0.1:31416' },
      };
      onceReady();
      expect(calls).toEqual(['hook:wiretap.registerTools:true']);
   });
});
