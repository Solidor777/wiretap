import { afterEach, describe, it, expect, vi } from 'vitest';
import { savedPrompts, promptLabel } from '~/components/savedPrompts.svelte.js';
import { registerSavedPromptsSetting } from '~/settings/savedPrompts.js';

/** @type {object} The game mock the global test setup installs. */
const originalGame = globalThis.game;

afterEach(() => {
   globalThis.game = originalGame;
});

describe('savedPrompts', () => {
   it('labels a prompt with its first line that is not blank', () => {
      expect(promptLabel('\n  Build a cave  \nwith bats')).toBe('Build a cave');
   });

   it('seeds the list from the stored setting', () => {
      globalThis.game = {
         ...globalThis.game,
         settings: {
            register: vi.fn(),
            get: vi.fn(() => ['Two']),
         },
      };
      registerSavedPromptsSetting();
      expect(savedPrompts.list).toEqual(['Two']);
   });
});
