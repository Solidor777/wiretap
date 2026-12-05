import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_WAIT_MS } from '$shared/writePermissions.js';
import { createApprovalQueue } from '~/bridge/approvals/approvalQueue.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';

/**
 * Build a fake window opener that records each window it opened.
 * @returns {{ open: import('vitest').Mock, calls: object[] }} The opener and the windows opened so far, each with the
 * request, the `onAnswer` it was given and how many times it was closed.
 */
function fakeOpener() {
   /** @type {object[]} The windows opened so far. */
   const calls = [];
   const open = vi.fn((request, onAnswer) => {
      const call = {
         request,
         onAnswer,
         closed: 0,
      };
      calls.push(call);
      return {
         close() {
            call.closed += 1;
         },
      };
   });
   return {
      open,
      calls,
   };
}

/**
 * Build an approval request.
 * @param {object} [overrides] - Fields to replace.
 * @returns {object} A request with a connection key and one need key.
 */
function makeRequest(overrides = {}) {
   return {
      connection: 'C'.repeat(22),
      keys: ['world.change'],
      rows: [],
      reason: undefined,
      signal: undefined,
      ...overrides,
   };
}

describe('createApprovalQueue', () => {
   beforeEach(() => {
      vi.useFakeTimers();
   });

   afterEach(() => {
      vi.useRealTimers();
   });

   it('shows one window at a time, in order', async () => {
      const { open, calls } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      const first = queue.request(makeRequest({ keys: ['world.change'] }));
      const second = queue.request(makeRequest({ keys: ['maps.delete'] }));
      expect(open).toHaveBeenCalledTimes(1);
      calls[0].onAnswer('once');
      await expect(first).resolves.toEqual({ answer: 'once' });
      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenCalledTimes(2);
      calls[1].onAnswer('turn');
      await expect(second).resolves.toEqual({ answer: 'turn' });
   });

   it('names its route on every answer: an opener answer, a grant, a timeout and a cancel', async () => {
      const { calls, open } = fakeOpener();
      const grants = createGrantStore();
      const queue = createApprovalQueue({
         open,
         grants,
         route: 'client',
      });
      const waitingCancel = new AbortController();
      const answered = queue.request(makeRequest());
      const covered = queue.request(makeRequest());
      const timedOut = queue.request(makeRequest({ keys: ['maps.delete'] }));
      const cancelled = queue.request(makeRequest({
         keys: ['maps.delete'],
         signal: waitingCancel.signal,
      }));
      waitingCancel.abort();
      grants.grant('C'.repeat(22), ['world.change'], Date.now() + 1000);
      calls[0].onAnswer('turn');
      await expect(answered).resolves.toStrictEqual({
         answer: 'turn',
         route: 'client',
      });
      await expect(covered).resolves.toStrictEqual({
         answer: 'covered',
         route: 'client',
      });
      await expect(cancelled).resolves.toStrictEqual({
         answer: 'deny',
         cause: 'cancelled',
         route: 'client',
      });
      await vi.advanceTimersByTimeAsync(APPROVAL_WAIT_MS);
      await expect(timedOut).resolves.toStrictEqual({
         answer: 'deny',
         cause: 'timeout',
         route: 'client',
      });
   });

   it('answers a queued request covered by a grant made meanwhile without a window', async () => {
      const { open, calls } = fakeOpener();
      const grants = createGrantStore();
      const queue = createApprovalQueue({
         open,
         grants,
      });
      const first = queue.request(makeRequest());
      const second = queue.request(makeRequest());
      grants.grant('C'.repeat(22), ['world.change'], Date.now() + 1000);
      calls[0].onAnswer('turn');
      await expect(first).resolves.toEqual({ answer: 'turn' });
      await expect(second).resolves.toEqual({ answer: 'covered' });
      expect(open).toHaveBeenCalledTimes(1);
   });

   it('denies after 120 s and closes the window', async () => {
      const { open, calls } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      const pending = queue.request(makeRequest());
      await vi.advanceTimersByTimeAsync(APPROVAL_WAIT_MS - 1);
      expect(calls[0].closed).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toEqual({
         answer: 'deny',
         cause: 'timeout',
      });
      expect(calls[0].closed).toBe(1);
   });

   it('closes the window as a cancelled deny when the call is cancelled', async () => {
      const { open, calls } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      const shown = new AbortController();
      const queued = new AbortController();
      const last = new AbortController();
      const first = queue.request(makeRequest({ signal: shown.signal }));
      const second = queue.request(makeRequest({ signal: queued.signal }));
      const third = queue.request(makeRequest({ signal: last.signal }));
      queued.abort();
      await expect(second).resolves.toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
      shown.abort();
      await expect(first).resolves.toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
      expect(calls[0].closed).toBe(1);
      await vi.advanceTimersByTimeAsync(0);
      expect(open).toHaveBeenCalledTimes(2);
      expect(calls[1].request.signal).toBe(last.signal);
      calls[1].onAnswer('once');
      await expect(third).resolves.toEqual({ answer: 'once' });
   });

   it('denies without a window when the signal is already aborted at its turn', async () => {
      const { open } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      const controller = new AbortController();
      controller.abort();
      await expect(queue.request(makeRequest({ signal: controller.signal }))).resolves.toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
      expect(open).not.toHaveBeenCalled();
   });

   it('counts a window closed by the GM as a closed deny and ignores answers after the first', async () => {
      const { open, calls } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      const pending = queue.request(makeRequest());
      calls[0].onAnswer('deny', 'closed');
      calls[0].onAnswer('once');
      await expect(pending).resolves.toEqual({
         answer: 'deny',
         cause: 'closed',
      });
      expect(calls[0].closed).toBe(0);
   });

   it('counts a deny button as a denied deny', async () => {
      const { open, calls } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      const pending = queue.request(makeRequest());
      calls[0].onAnswer('deny');
      await expect(pending).resolves.toEqual({
         answer: 'deny',
         cause: 'denied',
      });
   });
   it('reports idle only when nothing waits or shows', async () => {
      const { open, calls } = fakeOpener();
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      expect(queue.idle()).toBe(true);
      const first = queue.request(makeRequest());
      const second = queue.request(makeRequest());
      expect(queue.idle()).toBe(false);
      calls[0].onAnswer('once');
      await first;
      expect(queue.idle()).toBe(false);
      await vi.advanceTimersByTimeAsync(0);
      calls[1].onAnswer('once');
      await second;
      expect(queue.idle()).toBe(true);
   });

   it("passes the opener's deny cause through", async () => {
      for (const cause of [
         'unsupported',
         'timeout',
         'cancelled',
      ]) {
         const { open, calls } = fakeOpener();
         const queue = createApprovalQueue({
            open,
            grants: createGrantStore(),
         });
         const pending = queue.request(makeRequest());
         calls[0].onAnswer('deny', cause);
         await expect(pending).resolves.toEqual({
            answer: 'deny',
            cause,
         });
      }
   });

   it('settles a request the opener answers at once without a later timeout', async () => {
      const open = vi.fn((request, onAnswer) => {
         onAnswer('deny', 'cancelled');
         return { close: vi.fn() };
      });
      const queue = createApprovalQueue({
         open,
         grants: createGrantStore(),
      });
      await expect(queue.request(makeRequest())).resolves.toEqual({
         answer: 'deny',
         cause: 'cancelled',
      });
      expect(vi.getTimerCount()).toBe(0);
      expect(queue.idle()).toBe(true);
   });
});
