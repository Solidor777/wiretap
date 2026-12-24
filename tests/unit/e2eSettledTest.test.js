// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { login } from '../e2e/fixtures.js';
import { assertSettled, settleRegistry } from '../e2e/registry.js';
import { settleAfterTest, test as settledTest } from '../e2e/settledTest.js';

/** @type {string} The id the mock run file names as the run's GM. */
const GM = 'MOCK-gm';

/** @type {string} The id of a user who is not the run's GM. */
const OTHER = 'MOCK-other';

vi.mock('@playwright/test', () => ({
   expect: {},
   test: { extend: (fixtures) => ({ fixtures }) },
}));
vi.mock('../e2e/fixtures.js', () => ({ login: vi.fn(async () => {}) }));
vi.mock('../e2e/registry.js', () => ({
   assertSettled: vi.fn(),
   settleRegistry: vi.fn(async () => 'MOCK settle result'),
}));
vi.mock('../e2e/runRecord.js', () => ({ runGmId: () => GM }));

/**
 * Build a stand-in page whose `evaluate` runs the page function here, with a `game` global of its own.
 * @param {{ closed?: boolean, ready?: boolean, userId?: string }} [state] - Whether the page is closed, whether it
 * shows a ready world, and the id of the user logged in on it.
 * @returns {{ isClosed: () => boolean, evaluate: (fn: Function, argument: unknown) => Promise<unknown> }} The stand-in.
 */
function pageOf({ closed = false, ready = true, userId = GM } = {}) {
   return {
      isClosed: () => closed,
      evaluate: async (fn, argument) => {
         if (closed) {
            throw new Error('MOCK the page is closed');
         }
         vi.stubGlobal('game', ready ? {
            ready,
            user: { id: userId },
         } : undefined);
         try {
            return fn(argument);
         } finally {
            vi.unstubAllGlobals();
         }
      },
   };
}

/** @type {ReturnType<typeof pageOf>} The page a new context opens. */
const newPage = pageOf({ ready: false });

/** @type {{ newPage: () => Promise<object>, close: import('vitest').Mock }} The context a new login gets. */
const context = {
   newPage: async () => newPage,
   close: vi.fn(async () => {}),
};

/** @type {{ newContext: import('vitest').Mock }} The test's browser. */
const browser = { newContext: vi.fn(async () => context) };

beforeEach(() => {
   vi.clearAllMocks();
});

describe('settleAfterTest', () => {
   it('settles on the page the test left when the run GM is in the world', async () => {
      const readyPage = pageOf();
      await settleAfterTest({
         page: readyPage,
         browser,
      });
      expect(login).not.toHaveBeenCalled();
      expect(settleRegistry).toHaveBeenCalledExactlyOnceWith(readyPage);
      expect(assertSettled).toHaveBeenCalledExactlyOnceWith('MOCK settle result');
   });

   it.each([
      [
         'never loaded the world',
         { ready: false },
      ],
      [
         'holds another user',
         { userId: OTHER },
      ],
   ])('logs in on the same page when it %s', async (_case, state) => {
      const page = pageOf(state);
      await settleAfterTest({
         page,
         browser,
      });
      expect(login).toHaveBeenCalledExactlyOnceWith(page);
      expect(settleRegistry).toHaveBeenCalledExactlyOnceWith(page);
      expect(browser.newContext).not.toHaveBeenCalled();
   });

   it('uses a new context when the test closed its page, and closes it even when the settle fails', async () => {
      vi.mocked(settleRegistry).mockRejectedValueOnce(new Error('MOCK settle'));
      await expect(settleAfterTest({
         page: pageOf({ closed: true }),
         browser,
      })).rejects.toThrow('MOCK settle');
      expect(login).toHaveBeenCalledExactlyOnceWith(newPage);
      expect(context.close).toHaveBeenCalledTimes(1);
   });
});

describe('the settle fixture', () => {
   it.each([
      [
         'test',
         1,
      ],
      [
         'file',
         0,
      ],
   ])('with settleScope %s settles %i times, and only after the test', async (settleScope, times) => {
      const [settle, options] = settledTest.fixtures.settle;
      expect(options).toEqual({ auto: true });
      await settle({
         page: pageOf(),
         browser,
         settleScope,
      }, async () => {
         expect(settleRegistry).not.toHaveBeenCalled();
      });
      expect(settleRegistry).toHaveBeenCalledTimes(times);
   });

   it('settles per test unless a spec says otherwise', () => {
      expect(settledTest.fixtures.settleScope).toEqual([
         'test',
         { option: true },
      ]);
   });
});
