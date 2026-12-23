import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import {
   createCallApproval,
   approveWrite,
   checkReason,
   longDetailWarning,
   readPermission,
} from '~/bridge/approvals/callApproval.js';
import { utf8Bytes } from '$shared/utf8.js';
import { DETAIL_WARN_CHARS, WRITE_PERMISSIONS } from '$shared/writePermissions.js';

/** @type {number} The injected clock. */
let clock;

/**
 * Build a need record.
 * @param {string} uuid - The document UUID.
 * @param {string} [area] - The write area (default `maps`).
 * @param {string} [action] - The write action (default `delete`).
 * @returns {object} A need record with a fixed container.
 */
function need(uuid, area = 'maps', action = 'delete') {
   return { area, action, uuid, documentName: 'Wall', name: uuid, container: 'Farm' };
}

/**
 * Build a fake approval service that answers every request with the scripted answer.
 * @param {object} answer - The answer to give.
 * @returns {{ request: import('vitest').Mock, grants: object }} A service with a spy request and a real grant store.
 */
function fakeService(answer) {
   return {
      request: vi.fn(async () => answer),
      grants: createGrantStore({ now: () => clock }),
   };
}

/**
 * Run an approveWrite whose prepare adds the given uuids on each run.
 * @param {object | undefined} approval - The call approval.
 * @param {string[][]} runs - The uuids to add on the first, then the second run.
 * @param {object} [options] - The approveWrite options.
 * @returns {Promise<string>} The prepared result, `run<n>`.
 */
function runWrite(approval, runs, options = { dryRun: false, reason: undefined }) {
   let calls = 0;
   return approveWrite(approval, options, async (needs) => {
      for (const uuid of runs[Math.min(calls, runs.length - 1)]) {
         needs.add(need(uuid));
      }
      calls += 1;
      return `run${calls}`;
   });
}

beforeEach(() => {
   clock = 1000;
});

describe('readPermission', () => {
   it('reads a missing, unreadable or unknown permission as ask', () => {
      for (const get of [
         () => undefined,
         () => {
            throw new Error('unreadable');
         },
         () => 'sometimes',
      ]) {
         globalThis.game = { settings: { get } };
         expect(readPermission('maps', 'delete')).toBe('ask');
      }
      globalThis.game = { settings: { get: vi.fn(() => 'allow') } };
      expect(readPermission('maps', 'delete')).toBe('allow');
      expect(game.settings.get).toHaveBeenCalledWith('wiretap', 'mapDeletes');
      globalThis.game = { settings: { get: () => 'deny' } };
      expect(readPermission('world', 'change')).toBe('deny');
   });
});

describe('checkReason', () => {
   it('accepts a reason of 500 characters and refuses 501 or a non-string', () => {
      expect(checkReason(undefined)).toBeUndefined();
      expect(checkReason('x'.repeat(500))).toBe('x'.repeat(500));
      // An emoji is one character of two UTF-16 units.
      expect(checkReason(`${'x'.repeat(499)}😀`)).toBe(`${'x'.repeat(499)}😀`);
      for (const bad of ['x'.repeat(501), 5]) {
         expect(() => checkReason(bad)).toThrow(
            expect.objectContaining({
               code: 'ARGS_INVALID',
               message: 'reason must be text of at most 500 characters.',
            }),
         );
      }
   });
});

describe('approveWrite', () => {
   it('returns the plan without asking on a dry run or when nothing needs the GM', async () => {
      const service = fakeService({ answer: 'once' });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      expect(await runWrite(approval, [['a']], { dryRun: true, reason: undefined })).toBe('run1');
      expect(await runWrite(approval, [[]])).toBe('run1');
      expect(service.request).not.toHaveBeenCalled();
   });

   it('refuses an ask with no approval to ask through', async () => {
      await expect(runWrite(undefined, [['a']])).rejects.toMatchObject({ code: 'GATE_DENIED' });
   });

   it('asks once, re-plans, and returns the re-planned result on approve this request', async () => {
      const service = fakeService({ answer: 'once' });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      expect(await runWrite(approval, [['a']], { dryRun: false, reason: 'tidy up' })).toBe('run2');
      expect(service.request).toHaveBeenCalledTimes(1);
      const request = service.request.mock.calls[0][0];
      expect(request.keys).toEqual(['maps.delete']);
      expect(request.reason).toBe('tidy up');
      expect(request.rows).toEqual([expect.objectContaining({ area: 'maps', action: 'delete', count: 1 })]);
      expect(await runWrite(approval, [['b']])).toBe('run1');
      expect(service.request).toHaveBeenCalledTimes(1);
      expect(service.grants.covers('A'.repeat(22), 'maps.delete')).toBe(false);
   });

   it('asks again in a new call after approve this request', async () => {
      const service = fakeService({ answer: 'once' });
      const connection = 'A'.repeat(22);
      await runWrite(createCallApproval({ connection, service }), [['a']]);
      await runWrite(createCallApproval({ connection, service }), [['a']]);
      expect(service.request).toHaveBeenCalledTimes(2);
   });

   it('asks about a key not approved earlier in the same call', async () => {
      const service = fakeService({ answer: 'once' });
      const approval = createCallApproval({ connection: undefined, service });
      await runWrite(approval, [['a']]);
      await approveWrite(approval, { dryRun: false, reason: undefined }, async (needs) => {
         needs.add(need('b', 'world', 'change'));
         return 'x';
      });
      expect(service.request).toHaveBeenCalledTimes(2);
   });

   it('records a 5-minute grant for the connection on approve for this turn', async () => {
      const service = fakeService({ answer: 'turn' });
      const connection = 'A'.repeat(22);
      await runWrite(createCallApproval({ connection, service, now: () => clock }), [['a']]);
      expect(service.grants.covers(connection, 'maps.delete')).toBe(true);
      expect(service.grants.covers('B'.repeat(22), 'maps.delete')).toBe(false);
      await runWrite(createCallApproval({ connection, service }), [['z']]);
      expect(service.request).toHaveBeenCalledTimes(1);
      clock += 300000;
      expect(service.grants.covers(connection, 'maps.delete')).toBe(false);
   });

   it('returns the first plan without asking when a grant covers every need', async () => {
      const service = fakeService({ answer: 'once' });
      service.grants.grant('A'.repeat(22), ['maps.delete'], clock + 1);
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      expect(await runWrite(approval, [['a']])).toBe('run1');
      expect(service.request).not.toHaveBeenCalled();
   });

   it.each([
      ['window', undefined, 'The GM denied this write; nothing was written.'],
      ['window', 'denied', 'The GM denied this write; nothing was written.'],
      ['window', 'closed', 'The GM closed the approval window; nothing was written.'],
      ['window', 'timeout', 'The GM did not answer within 120 s; nothing was written.'],
      ['window', 'cancelled', 'The call was cancelled while it waited for the GM; nothing was written.'],
      ['client', 'denied', 'The person in the MCP client denied this write; nothing was written.'],
      ['client', 'timeout', 'The person in the MCP client did not answer within 120 s; nothing was written.'],
      [
         'client',
         'cancelled',
         'The call was cancelled while it waited for the person in the MCP client; nothing was written.',
      ],
   ])('throws APPROVAL_DENIED naming who answered on a %s deny (%s)', async (route, cause, message) => {
      const service = fakeService({
         answer: 'deny',
         cause,
         route,
      });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      const prepare = vi.fn(async (needs) => {
         needs.add(need('a'));
      });
      await expect(approveWrite(approval, { dryRun: false, reason: undefined }, prepare)).rejects.toMatchObject({
         code: 'APPROVAL_DENIED',
         message,
      });
      expect(prepare).toHaveBeenCalledTimes(1);
   });

   it('refuses when the re-plan differs', async () => {
      const service = fakeService({
         answer: 'once',
         route: 'window',
      });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      await expect(runWrite(approval, [['a'], ['a', 'b']])).rejects.toMatchObject({ code: 'APPROVAL_STALE' });
   });

   it.each([
      ['window', 'The documents to write changed while the GM was asked; nothing was written. Call again.'],
      [
         'client',
         'The documents to write changed while the person in the MCP client was asked; nothing was written. ' +
            'Call again.',
      ],
   ])('names who was asked on the %s route when the re-plan differs', async (route, message) => {
      const service = fakeService({
         answer: 'once',
         route,
      });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      await expect(runWrite(approval, [['a'], ['a', 'b']])).rejects.toMatchObject({
         code: 'APPROVAL_STALE',
         message,
      });
   });

   it('refuses when the re-plan needs a key that was never approved', async () => {
      const service = fakeService({
         answer: 'once',
         route: 'window',
      });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      let calls = 0;
      await expect(approveWrite(approval, { dryRun: false, reason: undefined }, async (needs) => {
         needs.add(need('a', calls === 0 ? 'maps' : 'world', 'delete'));
         calls += 1;
      })).rejects.toMatchObject({ code: 'APPROVAL_STALE' });
   });

   it('pauses and resumes the call wait around the ask, also when it is denied', async () => {
      for (const answer of ['once', 'deny']) {
         const order = [];
         const service = fakeService({ answer });
         service.request.mockImplementation(async () => {
            order.push('request');
            return { answer };
         });
         const wait = {
            pause: vi.fn(() => order.push('pause')),
            resume: vi.fn(() => order.push('resume')),
         };
         const approval = createCallApproval({ connection: 'A'.repeat(22), service, wait });
         await runWrite(approval, [['a']]).catch(() => {});
         expect(wait.pause).toHaveBeenCalledTimes(1);
         expect(wait.resume).toHaveBeenCalledTimes(1);
         expect(order).toEqual([
            'pause',
            'request',
            'resume',
         ]);
      }
   });

   it('resumes the call wait when the request itself throws', async () => {
      const service = fakeService({ answer: 'once' });
      service.request.mockRejectedValue(new Error('boom'));
      const wait = { pause: vi.fn(), resume: vi.fn() };
      const approval = createCallApproval({ connection: 'A'.repeat(22), service, wait });
      await expect(runWrite(approval, [['a']])).rejects.toThrow('boom');
      expect(wait.resume).toHaveBeenCalledTimes(1);
   });
});

describe('approveWrite samePlan', () => {
   it('re-plans without a comparison when samePlan is absent', async () => {
      /** @type {{ request: import('vitest').Mock, grants: object }} The service, which approves this request. */
      const service = fakeService({
         answer: 'once',
         route: 'window',
      });
      /** @type {object} The call approval. */
      const approval = createCallApproval({
         connection: 'A'.repeat(22),
         service,
      });
      expect(await runWrite(approval, [['a']], {
         dryRun: false,
         reason: undefined,
      })).toBe('run2');
      expect(service.request).toHaveBeenCalledTimes(1);
   });

   it('returns the re-plan when samePlan answers true, comparing the first plan with the re-plan', async () => {
      /** @type {{ request: import('vitest').Mock, grants: object }} The service, which approves this request. */
      const service = fakeService({
         answer: 'once',
         route: 'window',
      });
      /** @type {object} The call approval. */
      const approval = createCallApproval({
         connection: 'A'.repeat(22),
         service,
      });
      /** @type {import('vitest').Mock} The comparison, which finds the plans the same. */
      const samePlan = vi.fn(() => true);
      expect(await runWrite(approval, [['a']], {
         dryRun: false,
         reason: undefined,
         samePlan,
      })).toBe('run2');
      expect(samePlan).toHaveBeenCalledTimes(1);
      expect(samePlan).toHaveBeenCalledWith('run1', 'run2');
   });

   it('refuses with APPROVAL_STALE and returns no plan when samePlan answers false', async () => {
      /** @type {{ request: import('vitest').Mock, grants: object }} The service, which approves this request. */
      const service = fakeService({
         answer: 'once',
         route: 'window',
      });
      /** @type {object} The call approval. */
      const approval = createCallApproval({
         connection: 'A'.repeat(22),
         service,
      });
      /** @type {unknown} What the call returned or threw. */
      const outcome = await runWrite(approval, [['a']], {
         dryRun: false,
         reason: undefined,
         samePlan: () => false,
      }).then((plan) => ({ plan }), (error) => ({ error }));
      expect(outcome).not.toHaveProperty('plan');
      expect(outcome.error).toMatchObject({ code: 'APPROVAL_STALE' });
   });
});

describe('approveWrite detail', () => {
   /**
    * Run one approveWrite that asks about one need, with the given options.
    * @param {object} options - The approveWrite options.
    * @returns {Promise<import('vitest').Mock>} The service's request spy, after the call.
    */
   async function askWith(options) {
      const service = fakeService({
         answer: 'once',
         route: 'window',
      });
      const approval = createCallApproval({ connection: 'A'.repeat(22), service });
      await runWrite(approval, [['a']], options);
      return service.request;
   }

   it('passes the detail to the question', async () => {
      /** @type {import('vitest').Mock} The service's request spy. */
      const request = await askWith({
         dryRun: false,
         reason: 'r',
         detail: 'edit_tokens: 3 tokens; changes: move',
      });
      expect(request.mock.calls[0][0].detail).toBe('edit_tokens: 3 tokens; changes: move');
   });

   it('sends a detail longer than 500 characters whole', async () => {
      /** @type {string} A detail of 2,000 characters with a two-unit character at the old cut point. */
      const long = `${'d'.repeat(498)}${'😀'.repeat(10)}${'e'.repeat(1482)}`;
      /** @type {import('vitest').Mock} The service's request spy. */
      const request = await askWith({
         dryRun: false,
         reason: 'r',
         detail: long,
      });
      expect(request.mock.calls[0][0].detail).toBe(long);
   });

   it('adds a warning naming the length and who was shown it when an asked detail passes 500 characters',
      async () => {
         expect(DETAIL_WARN_CHARS).toBe(500);
         /** @type {string[]} The warnings the call collects. */
         const warnings = [];
         await askWith({
            dryRun: false,
            reason: 'r',
            detail: 'd'.repeat(742),
            warnings,
         });
         expect(warnings).toEqual([longDetailWarning('d'.repeat(742), 'window')]);
         expect(warnings[0]).toMatch(/^WARNING: The GM was shown a 742-character change/);
         expect(warnings[0]).toContain('smaller batches');
      });

   it('adds no warning for a detail of exactly 500 characters', async () => {
      /** @type {string[]} The warnings the call collects. */
      const warnings = [];
      await askWith({
         dryRun: false,
         reason: 'r',
         detail: 'd'.repeat(500),
         warnings,
      });
      expect(warnings).toEqual([]);
   });

   it('adds no warning when nothing is asked', async () => {
      /** @type {string[]} The warnings the call collects. */
      const warnings = [];
      await runWrite(undefined, [[]], {
         dryRun: false,
         reason: 'r',
         detail: 'd'.repeat(742),
         warnings,
      });
      expect(warnings).toEqual([]);
   });

   it('words the warning for who was asked, and in advance for a dry run', () => {
      expect(longDetailWarning('d'.repeat(500), 'window')).toBeUndefined();
      expect(longDetailWarning('d'.repeat(501), 'client'))
         .toMatch(/^WARNING: The person in the MCP client was shown a 501-character change/);
      expect(longDetailWarning('d'.repeat(501), undefined))
         .toMatch(/^WARNING: this call shows a 501-character change to approve when it asks for approval/);
   });

   it('sends no detail when none is given', async () => {
      /** @type {import('vitest').Mock} The service's request spy. */
      const request = await askWith({
         dryRun: false,
         reason: 'r',
      });
      expect(request.mock.calls[0][0]).not.toHaveProperty('detail');
   });
});

describe('createCallApproval questions', () => {
   it("sends the call's requestId with the question", async () => {
      const service = fakeService({ answer: 'once' });
      const approval = createCallApproval({
         connection: 'A'.repeat(22),
         requestId: 'r-7',
         service,
      });
      await runWrite(approval, [['a']]);
      expect(service.request.mock.calls[0][0].requestId).toBe('r-7');
   });

   it('words an unsupported deny with the settings to change', async () => {
      const service = fakeService({
         answer: 'deny',
         cause: 'unsupported',
      });
      const approval = createCallApproval({
         connection: 'A'.repeat(22),
         service,
      });
      /** @type {import('$shared/writePermissions.js').WriteArea[]} Every area. */
      const areas = [
         'world',
         'maps',
         'compendiums',
      ];
      /** @type {unknown} The error the ask threw. */
      let thrown;
      try {
         await approveWrite(approval, {
            dryRun: false,
            reason: undefined,
         }, async (needs) => {
            for (const area of areas) {
               needs.add(need(`${area}-c`, area, 'change'));
               needs.add(need(`${area}-d`, area, 'delete'));
            }
         });
      } catch (error) {
         thrown = error;
      }
      expect(thrown).toMatchObject({ code: 'APPROVAL_DENIED' });
      for (const name of Object.keys(WRITE_PERMISSIONS)) {
         expect(thrown.message).toContain(name);
      }
      expect(thrown.message).toContain('The MCP client cannot answer approval questions.');
      expect(thrown.message).toContain('Always allow');
      expect(thrown.message).toContain('open a GM tab');
      expect(utf8Bytes(thrown.message)).toBeLessThanOrEqual(256);
   });

   it('names only the asked settings in an unsupported deny', async () => {
      const service = fakeService({
         answer: 'deny',
         cause: 'unsupported',
      });
      const approval = createCallApproval({
         connection: 'A'.repeat(22),
         service,
      });
      await expect(runWrite(approval, [['a']])).rejects.toMatchObject({
         code: 'APPROVAL_DENIED',
         message: 'The MCP client cannot answer approval questions. Set mapDeletes to Always allow, or open a GM tab.',
      });
   });
});
