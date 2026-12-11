import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GATE_DENIED } from '$shared/protocol.js';
import { APPROVAL_DENIED, APPROVAL_STALE, permissionDenial } from '$shared/writePermissions.js';
import { cleanForApproval } from '$shared/logText.js';
import { SUMMARY_TEXT_MAX_BYTES } from '$shared/approvalAsk.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { approveWrite, createCallApproval } from '~/bridge/approvals/callApproval.js';
import { approveChange } from '~/bridge/approvals/approveChange.js';
import { buildContext } from '~/bridge/scripts/ctx.js';
import { scriptCore } from '~/bridge/scripts/core.js';

/** @type {string} The connection key of the asking session. */
const CONNECTION = 'A'.repeat(22);

/** @type {string} The module that owns the changes. */
const OWNER = 'wiretap-lumen';

/** @type {{ label: string, type: string }[]} The one item most calls change. */
const ITEMS = [{
   label: 'blue glow',
   type: 'Light preset',
}];

/** @type {Record<string, unknown>} Stored setting values keyed by setting name. */
let stored;

/** @type {import('vitest').Mock} The fake approval service's request; it records each request. */
let request;

/**
 * Make a call approval whose service answers every question with the given answer.
 * @param {import('~/bridge/approvals/callApproval.js').ApprovalAnswer} answer - The answer to give.
 * @param {AbortSignal} [signal] - The call's invocation signal.
 * @returns {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval.
 */
function approvalAnswering(answer, signal) {
   request = vi.fn(async () => answer);
   return createCallApproval({
      connection: CONNECTION,
      signal,
      service: {
         request,
         grants: createGrantStore({ now: () => 1000 }),
      },
      now: () => 1000,
   });
}

/**
 * Make a fake call approval that records the needs it is shown. It leaves every need uncovered, also after it asks,
 * so `approveWrite` ends such a call with `APPROVAL_STALE`.
 * @returns {{ uncovered: import('vitest').Mock, ask: import('vitest').Mock, stopIfCancelled: import('vitest').Mock }}
 * The fake approval.
 */
function needRecorder() {
   return {
      uncovered: vi.fn((needs) => needs),
      ask: vi.fn(async () => 'window'),
      stopIfCancelled: vi.fn(),
   };
}

/**
 * Run a call against a need recorder to its end; the recorder leaves the needs uncovered, so the call is stale.
 * @param {Promise<unknown>} call - The running call.
 * @returns {Promise<void>} Resolves once the call ended as `APPROVAL_STALE`.
 */
async function settleRecorded(call) {
   await expect(call).rejects.toMatchObject({ code: APPROVAL_STALE });
}

/**
 * Call approveChange for the default items with a call approval and the lumen owner.
 * @param {object} approval - The call approval.
 * @param {object} [extra] - Params added to or replacing the defaults.
 * @returns {Promise<undefined>} The call.
 */
function changeItems(approval, extra = {}) {
   return approveChange({
      area: 'world',
      action: 'change',
      items: ITEMS,
      ...extra,
   }, {
      approval,
      owner: OWNER,
   });
}

beforeEach(() => {
   stored = { worldChanges: 'allow' };
   globalThis.game = {
      settings: {
         get: vi.fn((module, key) => stored[key]),
      },
   };
   request = vi.fn();
});

afterEach(() => {
   delete globalThis.game;
});

describe('approveChange', () => {
   it('returns at once under Always allow without asking', async () => {
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      });
      await expect(changeItems(approval)).resolves.toBeUndefined();
      expect(request).not.toHaveBeenCalled();
   });

   it('refuses under Always deny with GATE_DENIED naming worldChanges, without asking', async () => {
      stored.worldChanges = 'deny';
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      });
      await expect(changeItems(approval)).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('world', 'change'),
      });
      expect(permissionDenial('world', 'change')).toContain('worldChanges');
      expect(request).not.toHaveBeenCalled();
   });

   it('asks under World changes with the items as rows, the reason and the detail', async () => {
      stored.worldChanges = 'ask';
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      });
      await expect(changeItems(approval, {
         items: [
            {
               label: 'blue glow',
               type: 'Light preset',
            },
            {
               label: 'dusk',
               type: 'Mood preset',
            },
         ],
         reason: 'MOCK_REASON',
         detail: 'New preset: bright=2',
      })).resolves.toBeUndefined();
      expect(request).toHaveBeenCalledTimes(1);
      /** @type {import('~/bridge/approvals/callApproval.js').ApprovalRequest} The one question asked. */
      const asked = request.mock.calls[0][0];
      expect(asked.keys).toEqual(['world.change@wiretap-lumen']);
      expect(asked.reason).toBe('MOCK_REASON');
      expect(asked.detail).toBe('New preset: bright=2');
      expect(asked.rows).toEqual([expect.objectContaining({
         area: 'world',
         action: 'change',
         count: 2,
         types: [
            'Light preset',
            'Mood preset',
         ],
         names: [
            'blue glow',
            'dusk',
         ],
      })]);
   });

   it('builds one need per item named <owner>:<label>', async () => {
      stored.worldChanges = 'ask';
      /** @type {ReturnType<typeof needRecorder>} The fake approval that records the needs. */
      const approval = needRecorder();
      await settleRecorded(changeItems(approval));
      expect(approval.uncovered.mock.calls[0][0]).toEqual([{
         area: 'world',
         action: 'change',
         uuid: 'wiretap-lumen:blue glow',
         documentName: 'Light preset',
         name: 'blue glow',
         container: null,
         owner: 'wiretap-lumen',
      }]);
   });

   it('cleans the label and type as document names are cleaned', async () => {
      stored.worldChanges = 'ask';
      /** @type {ReturnType<typeof needRecorder>} The fake approval that records the needs. */
      const approval = needRecorder();
      await settleRecorded(changeItems(approval, {
         items: [{
            label: 'a\u202Eb',
            type: 'Light\u200Bpreset',
         }],
      }));
      /** @type {import('~/bridge/approvals/needs.js').Need} The one need shown. */
      const need = approval.uncovered.mock.calls[0][0][0];
      expect(need.name).toBe(cleanForApproval('a\u202Eb', SUMMARY_TEXT_MAX_BYTES).trim());
      expect(need.name).not.toContain('\u202E');
      expect(need.documentName).toBe(cleanForApproval('Light\u200Bpreset', SUMMARY_TEXT_MAX_BYTES).trim());
      expect(need.documentName).not.toContain('\u200B');
   });

   it('a deny is APPROVAL_DENIED', async () => {
      stored.worldChanges = 'ask';
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'deny',
         cause: 'denied',
         route: 'window',
      });
      await expect(changeItems(approval)).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect(request).toHaveBeenCalledTimes(1);
   });

   it('Approve for this turn covers the next call of the same connection without asking', async () => {
      stored.worldChanges = 'ask';
      /** @type {import('~/bridge/approvals/grants.js').GrantStore} The turn grants both calls share. */
      const grants = createGrantStore({ now: () => 1000 });
      /** @type {import('vitest').Mock} The one request both calls' service shares. */
      const shared = vi.fn(async () => ({
         answer: 'turn',
         route: 'window',
      }));
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval[]} The two calls' approvals. */
      const approvals = [
         'first',
         'second',
      ].map(() => createCallApproval({
         connection: CONNECTION,
         service: {
            request: shared,
            grants,
         },
         now: () => 1000,
      }));
      for (const approval of approvals) {
         await expect(changeItems(approval)).resolves.toBeUndefined();
      }
      expect(shared).toHaveBeenCalledTimes(1);
   });

   describe('turn grants are kept per add-on', () => {
      /** @type {import('~/bridge/approvals/grants.js').GrantStore} The turn grants every call of a test shares. */
      let grants;

      /** @type {import('vitest').Mock} The one request every call of a test shares; it grants for the turn. */
      let shared;

      /**
       * Make the approval of one call of the shared connection.
       * @returns {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval.
       */
      function nextCall() {
         return createCallApproval({
            connection: CONNECTION,
            service: {
               request: shared,
               grants,
            },
            now: () => 1000,
         });
      }

      /**
       * Run a document write's approval of one world actor change in a new call.
       * @returns {Promise<undefined>} Resolves once the write is allowed or approved.
       */
      function documentWrite() {
         return approveWrite(nextCall(), {
            dryRun: false,
            reason: undefined,
         }, async (needs) => {
            needs.add({
               area: 'world',
               action: 'change',
               uuid: 'Actor.MOCKACTOR0000001',
               documentName: 'Actor',
               name: 'MOCK_ACTOR',
               container: null,
            });
            return undefined;
         });
      }

      /**
       * Ask about the default items for a module in a new call.
       * @param {string} owner - The module that owns the items.
       * @returns {Promise<undefined>} Resolves once the change is allowed or approved.
       */
      function moduleChange(owner) {
         return approveChange({
            area: 'world',
            action: 'change',
            items: ITEMS,
         }, {
            approval: nextCall(),
            owner,
         });
      }

      beforeEach(() => {
         stored.worldChanges = 'ask';
         grants = createGrantStore({ now: () => 1000 });
         shared = vi.fn(async () => ({
            answer: 'turn',
            route: 'window',
         }));
      });

      it('a grant from an add-on question is keyed <area>.<action>@<moduleId>', async () => {
         await moduleChange(OWNER);
         expect(grants.covers(CONNECTION, 'world.change@wiretap-lumen')).toBe(true);
         expect(grants.covers(CONNECTION, 'world.change')).toBe(false);
      });

      it('a grant from an add-on question does not cover a document write', async () => {
         await moduleChange(OWNER);
         await documentWrite();
         expect(shared).toHaveBeenCalledTimes(2);
         expect(shared.mock.calls[1][0].keys).toEqual(['world.change']);
      });

      it('a grant from a document write does not cover an add-on question', async () => {
         await documentWrite();
         await moduleChange(OWNER);
         expect(shared).toHaveBeenCalledTimes(2);
         expect(shared.mock.calls[1][0].keys).toEqual(['world.change@wiretap-lumen']);
      });

      it('two add-ons do not share a grant', async () => {
         await moduleChange(OWNER);
         await moduleChange('wiretap-markup');
         expect(shared).toHaveBeenCalledTimes(2);
         expect(shared.mock.calls[1][0].keys).toEqual(['world.change@wiretap-markup']);
      });

      it('the same add-on\'s next question is covered', async () => {
         await moduleChange(OWNER);
         await moduleChange(OWNER);
         expect(shared).toHaveBeenCalledTimes(1);
      });

      it('the question looks the same as a document question: one row of the area and action', async () => {
         await moduleChange(OWNER);
         expect(shared.mock.calls[0][0].rows).toEqual([expect.objectContaining({
            area: 'world',
            action: 'change',
         })]);
      });
   });

   it('a dry run asks nothing', async () => {
      stored.worldChanges = 'ask';
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      });
      await expect(changeItems(approval, { dryRun: true })).resolves.toBeUndefined();
      expect(request).not.toHaveBeenCalled();
   });

   it('a dry run under Always deny is still GATE_DENIED', async () => {
      stored.worldChanges = 'deny';
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      });
      await expect(changeItems(approval, { dryRun: true })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('world', 'change'),
      });
      expect(request).not.toHaveBeenCalled();
   });

   it('refuses Ask when the caller cannot ask: GATE_DENIED', async () => {
      stored.worldChanges = 'ask';
      await expect(changeItems(undefined)).rejects.toMatchObject({ code: GATE_DENIED });
   });

   it('a cancelled call is APPROVAL_DENIED', async () => {
      stored.worldChanges = 'ask';
      /** @type {AbortController} The call's cancel, fired before the change is asked. */
      const controller = new AbortController();
      controller.abort();
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      }, controller.signal);
      await expect(changeItems(approval)).rejects.toMatchObject({ code: APPROVAL_DENIED });
   });

   it.each([
      [
         'an unknown area',
         { area: 'scenes' },
      ],
      [
         'an unknown action',
         { action: 'create' },
      ],
      [
         'no items',
         { items: [] },
      ],
      [
         'items that are not a list',
         { items: 'blue glow' },
      ],
      [
         'an empty label',
         {
            items: [{
               label: '',
               type: 'Light preset',
            }],
         },
      ],
      [
         'a label blank after cleaning',
         {
            items: [{
               label: ' \u0007\t ',
               type: 'Light preset',
            }],
         },
      ],
      [
         'a type blank after cleaning',
         {
            items: [{
               label: 'blue glow',
               type: '\u0000 \n',
            }],
         },
      ],
      [
         'a missing type',
         { items: [{ label: 'blue glow' }] },
      ],
      [
         'a reason over 500 characters',
         { reason: 'x'.repeat(501) },
      ],
      [
         'a detail that is not text',
         { detail: 5 },
      ],
      [
         'a dryRun that is not a boolean',
         { dryRun: 'yes' },
      ],
   ])('refuses %s with ARGS_INVALID and asks nothing', async (name, change) => {
      stored.worldChanges = 'ask';
      /** @type {import('~/bridge/approvals/callApproval.js').CallApproval} The call approval. */
      const approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      });
      await expect(changeItems(approval, change)).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(request).not.toHaveBeenCalled();
   });
});

describe('ctx.core.approveChange', () => {
   /** @type {import('$shared/scripts.js').ScriptDefinition} A tool's definition with no owning module. */
   const SHIPPED_DEFINITION = {
      name: 'mock_change',
      version: '1.0.0',
      description: 'A mock plugin tool that changes a preset.',
      inputSchema: {
         type: 'object',
         properties: {},
      },
      result: { budgetBytes: 1000 },
      requires: 'api',
      mutates: true,
   };

   /** @type {import('$shared/scripts.js').ScriptDefinition} The same tool registered by the module MOCK-module. */
   const PLUGIN_DEFINITION = {
      ...SHIPPED_DEFINITION,
      moduleId: 'MOCK-module',
   };

   /**
    * Build the context of one call of a tool.
    * @param {import('$shared/scripts.js').ScriptDefinition} definition - The called tool, whose `moduleId` owns the
    * needs.
    * @param {object} approval - The fake approval state of the call, bound into `ctx.core`.
    * @returns {Readonly<import('~/bridge/scripts/ctx.js').ScriptContext>} The frozen `ctx` a handler of that call
    * receives.
    */
   function contextOf(definition, approval) {
      return buildContext(definition, new AbortController().signal, () => undefined, approval);
   }

   it('buildContext binds the call approval and the tool module as the owner', async () => {
      stored.worldChanges = 'ask';
      /** @type {ReturnType<typeof needRecorder>} The fake approval that records the needs. */
      const approval = needRecorder();
      await settleRecorded(contextOf(PLUGIN_DEFINITION, approval).core.approveChange({
         area: 'world',
         action: 'change',
         items: ITEMS,
      }));
      expect(approval.uncovered.mock.calls[0][0][0].uuid).toBe('MOCK-module:blue glow');
   });

   it('a script cannot pass its own approval or owner', async () => {
      stored.worldChanges = 'ask';
      /** @type {ReturnType<typeof needRecorder>} The fake approval the call binds. */
      const approval = needRecorder();
      /** @type {ReturnType<typeof needRecorder>} The fake approval a script tries to pass in. */
      const otherFake = needRecorder();
      await settleRecorded(contextOf(PLUGIN_DEFINITION, approval).core.approveChange({
         area: 'world',
         action: 'change',
         items: ITEMS,
         approval: otherFake,
         owner: 'evil',
      }));
      expect(approval.uncovered.mock.calls[0][0][0].uuid).toBe('MOCK-module:blue glow');
      expect(otherFake.uncovered).not.toHaveBeenCalled();
      expect(otherFake.ask).not.toHaveBeenCalled();
      expect(otherFake.stopIfCancelled).not.toHaveBeenCalled();
   });

   it('a definition with no moduleId owns its needs as wiretap', async () => {
      stored.worldChanges = 'ask';
      /** @type {ReturnType<typeof needRecorder>} The fake approval that records the needs. */
      const approval = needRecorder();
      await settleRecorded(contextOf(SHIPPED_DEFINITION, approval).core.approveChange({
         area: 'world',
         action: 'change',
         items: ITEMS,
      }));
      expect(approval.uncovered.mock.calls[0][0][0].uuid).toBe('wiretap:blue glow');
   });

   it('ctx.core.stopIfCancelled calls the call approval\'s stopIfCancelled', () => {
      /** @type {ReturnType<typeof needRecorder>} The fake approval the call binds. */
      const approval = needRecorder();
      contextOf(PLUGIN_DEFINITION, approval).core.stopIfCancelled();
      expect(approval.stopIfCancelled).toHaveBeenCalledTimes(1);
   });

   it('the unbound scriptCore.approveChange cannot ask: GATE_DENIED under Ask, and resolves under Always allow',
      async () => {
         stored.worldChanges = 'ask';
         await expect(scriptCore.approveChange({
            area: 'world',
            action: 'change',
            items: ITEMS,
         })).rejects.toMatchObject({ code: GATE_DENIED });
         stored.worldChanges = 'allow';
         await expect(scriptCore.approveChange({
            area: 'world',
            action: 'change',
            items: ITEMS,
         })).resolves.toBeUndefined();
      });

   it('the unbound scriptCore.stopIfCancelled does nothing', () => {
      expect(scriptCore.stopIfCancelled()).toBeUndefined();
   });
});
