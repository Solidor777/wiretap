// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { login } from '../e2e/fixtures.js';

afterEach(() => {
   vi.unstubAllEnvs();
});

describe('login', () => {
   it('types FOUNDRY_PASSWORD only for the user FOUNDRY_USER names', async () => {
      const page = {
         goto: async () => {},
         selectOption: async () => {},
         fill: vi.fn(async () => {}),
         click: async () => {},
         waitForURL: async () => {},
         waitForFunction: async () => {},
      };
      vi.stubEnv('FOUNDRY_PASSWORD', 'MOCK password');
      vi.stubEnv('FOUNDRY_USER', '');
      await login(page);
      vi.stubEnv('FOUNDRY_USER', 'MOCK GM');
      await login(page, 'MOCK other');
      expect(page.fill).not.toHaveBeenCalled();
      await login(page);
      expect(page.fill).toHaveBeenCalledExactlyOnceWith('input[name="password"]', 'MOCK password');
   });
});
