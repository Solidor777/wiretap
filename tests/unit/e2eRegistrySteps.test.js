// @vitest-environment node
import { chromium } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { login } from '../e2e/fixtures.js';
import { isRunAlive, readHeartbeat, startHeartbeat } from '../e2e/heartbeat.js';
import { e2eLog } from '../e2e/log.js';
import { beginRun, ensureRunGm, finishRun, refuseLiveRun } from '../e2e/registry.js';
import { listChangedDocuments, settleRegistry } from '../e2e/registryCore.js';
import { claimRunGm } from '../e2e/runGm.js';
import { endRun, startRun } from '../e2e/runRecord.js';

/** @type {{ names: string[] }} The option texts the mock join page lists. */
const joinPage = vi.hoisted(() => ({ names: [] }));

/** @type {Record<string, any>} The page the mock browser opens. */
const page = vi.hoisted(() => ({
   goto: async () => {},
   waitForFunction: async () => {},
   locator: () => ({ allTextContents: async () => joinPage.names }),
}));

/** @type {{ newPage: () => Promise<object>, close: import('vitest').Mock }} The browser every step launches. */
const browser = vi.hoisted(() => ({
   newPage: async () => page,
   close: vi.fn(async () => {}),
}));

vi.mock('@playwright/test', () => ({
   chromium: { launch: vi.fn(async () => browser) },
   defineConfig: (config) => config,
   expect: {},
}));
vi.mock('../e2e/fixtures.js', () => ({ login: vi.fn(async () => {}) }));
vi.mock('../e2e/log.js', () => ({ e2eLog: vi.fn() }));
vi.mock('../e2e/runGm.js', () => ({ claimRunGm: vi.fn(async () => {}) }));
// The steps read and write the live run's own files, so every function that touches one is replaced.
vi.mock('../e2e/heartbeat.js', () => ({
   HEARTBEAT_FILE: 'MOCK heartbeat file',
   HEARTBEAT_FRESH_MS: 45_000,
   isRunAlive: vi.fn(() => false),
   readHeartbeat: vi.fn(() => null),
   startHeartbeat: vi.fn(),
}));
vi.mock('../e2e/registryCore.js', () => ({
   listChangedDocuments: vi.fn(async () => ({
      byRun: [],
      byOthers: [],
   })),
   settleRegistry: vi.fn(async () => ({ foreign: [] })),
}));
vi.mock('../e2e/runRecord.js', () => ({
   DEFAULT_RUN_FILE: 'MOCK run file',
   endRun: vi.fn(async () => ({
      restored: [],
      foreign: [],
   })),
   readValidRunRecord: vi.fn(() => null),
   startRun: vi.fn(async () => ({ runStartedAt: 10 })),
}));

beforeEach(() => {
   vi.clearAllMocks();
   vi.stubEnv('FOUNDRY_USER', '');
});

afterEach(() => {
   vi.unstubAllEnvs();
});

describe('finishRun', () => {
   it('passes and logs nothing when the run left nothing changed', async () => {
      await expect(finishRun()).resolves.toBeUndefined();
      expect(e2eLog).not.toHaveBeenCalled();
      expect(browser.close).toHaveBeenCalledTimes(1);
   });

   it('fails when only one kind of setting was changed', async () => {
      vi.mocked(endRun).mockResolvedValueOnce({
         restored: ['MOCK setting a'],
         foreign: [],
      });
      await expect(finishRun()).rejects.toThrow(
         /^e2e settings: 1 settings changed by the run were restored: MOCK setting a\.$/,
      );
   });

   it('names both kinds of setting in one failure', async () => {
      vi.mocked(endRun).mockResolvedValueOnce({
         restored: ['MOCK setting a'],
         foreign: ['MOCK setting b'],
      });
      await expect(finishRun()).rejects.toThrow(
         'e2e settings: 1 settings changed by the run were restored: MOCK setting a. '
            + '1 settings no run user changed were left as they are: MOCK setting b.',
      );
   });

   it('logs the changed documents before the run ends, split by who changed them', async () => {
      vi.mocked(listChangedDocuments).mockImplementationOnce(async () => {
         expect(endRun).not.toHaveBeenCalled();
         return {
            byRun: ['Actor "MOCK ours"'],
            byOthers: ['Item "MOCK theirs"'],
         };
      });
      await finishRun();
      expect(vi.mocked(e2eLog).mock.calls).toEqual([
         [
            'world documents changed since the run started, left as they are: '
               + '1 last changed by a run user (probable leaks): Actor "MOCK ours"; '
               + '1 last changed by someone else: Item "MOCK theirs"',
         ],
      ]);
   });

   it('logs changed documents of one side only', async () => {
      vi.mocked(listChangedDocuments).mockResolvedValueOnce({
         byRun: [],
         byOthers: ['MOCK theirs'],
      });
      await finishRun();
      expect(e2eLog).toHaveBeenCalledExactlyOnceWith(
         expect.stringMatching(/: 0 last changed by a run user \(probable leaks\): none; .*else: MOCK theirs$/),
      );
   });
});

describe('setup steps', () => {
   it('refuseLiveRun throws only while another run is alive, and names its last beat', () => {
      expect(() => refuseLiveRun()).not.toThrow();
      vi.mocked(isRunAlive).mockReturnValueOnce(true);
      vi.mocked(readHeartbeat).mockReturnValueOnce({
         runStartedAt: 10,
         beatAt: 2000,
      });
      expect(() => refuseLiveRun()).toThrow(
         'another Wiretap e2e run is alive (last heartbeat 1970-01-01T00:00:02.000Z). '
            + 'Wait for it to end; after a crash, wait 45 s.',
      );
   });

   it('ensureRunGm logs in as the run\'s GM when the join page lists it, else as the default GM', async () => {
      joinPage.names = [
         '',
         'E2E GM 1',
      ];
      await ensureRunGm();
      expect(login).toHaveBeenLastCalledWith(page, 'E2E GM 1');
      joinPage.names = [
         '',
         'E2E GM 1',
         ' Wiretap GM ',
      ];
      await ensureRunGm();
      expect(login).toHaveBeenLastCalledWith(page, 'Wiretap GM');
      expect(claimRunGm).toHaveBeenCalledTimes(2);
   });

   it('ensureRunGm creates nothing for a FOUNDRY_USER and says what that costs', async () => {
      vi.stubEnv('FOUNDRY_USER', 'MOCK GM');
      await ensureRunGm();
      expect(chromium.launch).not.toHaveBeenCalled();
      expect(e2eLog).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/authorship is not exact.*'MOCK GM'/));
   });

   it('beginRun starts the heartbeat of the run it started and returns its stop', async () => {
      const stop = () => {};
      vi.mocked(startHeartbeat).mockImplementationOnce(() => {
         // Until the first beat, a second run takes this pending run for a crashed one: no browser close may delay it.
         expect(browser.close).not.toHaveBeenCalled();
         return stop;
      });
      expect(await beginRun()).toBe(stop);
      expect(startRun).toHaveBeenCalledTimes(1);
      expect(startHeartbeat).toHaveBeenCalledExactlyOnceWith(10);
   });

   it('beginRun accepts what other users left before the run and logs it', async () => {
      vi.mocked(settleRegistry).mockImplementationOnce(async () => {
         // A settle accepts only while the run is pending.
         expect(startRun).toHaveBeenCalledTimes(1);
         return { foreign: ['Combat MOCK theirs'] };
      });
      await beginRun();
      expect(e2eLog).toHaveBeenCalledExactlyOnceWith(
         'left 1 items other users made before the run: Combat MOCK theirs',
      );
   });
});
