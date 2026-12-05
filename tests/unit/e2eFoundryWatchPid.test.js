import { describe, it, expect, vi } from 'vitest';
import { resolveWatchPid } from '../../scripts/lib/superviseServer.mjs';
import { RESTART_REFUSAL, endProcessTree, restartRefusal } from '../e2e/foundryRestart.js';

/** @type {number} The pid the launcher picked from its ancestors. */
const PICKED = 4242;

/** @type {number} The pid of the Foundry the marker names. */
const FOUNDRY_PID = 5151;

/** @type {number} The pid of the Playwright runner of this run. */
const RUN_PID = 6161;

describe('resolveWatchPid', () => {
   it('uses FOUNDRY_WATCH_PID when it is a positive integer', () => {
      expect(resolveWatchPid({ FOUNDRY_WATCH_PID: '1234' }, PICKED)).toBe(1234);
   });

   it('keeps the picked pid when FOUNDRY_WATCH_PID is unset', () => {
      expect(resolveWatchPid({}, PICKED)).toBe(PICKED);
      expect(resolveWatchPid({}, undefined)).toBeUndefined();
   });

   it.each([
      'abc',
      '0',
      '-1',
   ])('refuses FOUNDRY_WATCH_PID %j', (value) => {
      expect(() => resolveWatchPid({ FOUNDRY_WATCH_PID: value }, PICKED))
         .toThrow('[e2e-server] FOUNDRY_WATCH_PID must be a process id');
   });
});

describe('endProcessTree', () => {
   it('runs taskkill on the whole tree of the pid', () => {
      /** @type {import('vitest').Mock} A taskkill runner that succeeds, so no real process is ended. */
      const run = vi.fn(() => ({ status: 0 }));
      endProcessTree(FOUNDRY_PID, run);
      expect(run).toHaveBeenCalledWith('taskkill', [
         '/PID',
         String(FOUNDRY_PID),
         '/T',
         '/F',
      ], { stdio: 'ignore' });
   });

   it('throws at once naming taskkill and the pid when taskkill fails', () => {
      /** @type {import('vitest').Mock} A taskkill runner that fails as taskkill does for a pid it cannot end. */
      const run = vi.fn(() => ({ status: 128 }));
      /** @type {string} The message that names taskkill, the pid and the status. */
      const message = `e2e restart: taskkill /PID ${FOUNDRY_PID} exited with 128`;
      expect(() => endProcessTree(FOUNDRY_PID, run)).toThrow(message);
   });
});

describe('restartRefusal', () => {
   it('allows the restart when the marker names the listener and this run', () => {
      expect(restartRefusal({
         foundryPid: FOUNDRY_PID,
         runPid: RUN_PID,
      }, FOUNDRY_PID, RUN_PID)).toBeNull();
   });

   it('refuses when no marker exists', () => {
      expect(restartRefusal(null, FOUNDRY_PID, RUN_PID)).toBe(RESTART_REFUSAL);
   });

   it('refuses when the marker belongs to another run', () => {
      expect(restartRefusal({
         foundryPid: FOUNDRY_PID,
         runPid: RUN_PID + 1,
      }, FOUNDRY_PID, RUN_PID)).toBe(RESTART_REFUSAL);
   });

   it('refuses when another process listens on the Foundry port', () => {
      expect(restartRefusal({
         foundryPid: FOUNDRY_PID,
         runPid: RUN_PID,
      }, FOUNDRY_PID + 1, RUN_PID)).toBe(RESTART_REFUSAL);
   });

   it('refuses when nothing listens on the Foundry port', () => {
      expect(restartRefusal({
         foundryPid: FOUNDRY_PID,
         runPid: RUN_PID,
      }, undefined, RUN_PID)).toBe(RESTART_REFUSAL);
   });

   it('states the fixed reason', () => {
      expect(RESTART_REFUSAL).toBe('Foundry on :30000 was not started by this run; stop it to run the restart test');
   });
});
