import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GATE_DENIED } from '$shared/protocol.js';
import { APPROVAL_DENIED, permissionDenial } from '$shared/writePermissions.js';
import { compileSchema } from '$shared/schemaValidate.js';
import { validateScriptDefinition } from '$shared/scripts.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { resetFog } from '~/bridge/scripts/fog.js';
import { resetFogDefinition } from '~/bridge/scripts/fogDefinitions.js';

/** @type {string} The id of the mock world scene. */
const SCENE_ID = 'SCENE00000000001';

/** @type {string} The connection key of the asking session. */
const CONNECTION = 'A'.repeat(22);

/** @type {Record<string, unknown>} Stored setting values keyed by setting name. */
let stored;

/** @type {object} The mock world scene. */
let scene;

/** @type {import('vitest').Mock} The fake approval service's request; it records each request. */
let request;

/** @type {object} The call approval the tool receives. */
let approval;

/**
 * Make a call approval whose service answers every question with the given answer.
 * @param {import('~/bridge/approvals/callApproval.js').ApprovalAnswer} answer - The answer to give.
 * @param {AbortSignal} [signal] - The call's invocation signal.
 * @returns {object} The call approval.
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
   });
}

beforeEach(() => {
   stored = { mapDeletes: 'allow' };
   scene = {
      id: SCENE_ID,
      uuid: `Scene.${SCENE_ID}`,
      name: 'MOCK Scene',
      documentName: 'Scene',
      parent: null,
      pack: null,
   };
   globalThis.game = {
      settings: {
         get: vi.fn((module, key) => stored[key]),
      },
      scenes: {
         get: vi.fn((id) => (id === SCENE_ID ? scene : undefined)),
      },
      socket: {
         emit: vi.fn(),
      },
   };
   approval = approvalAnswering({
      answer: 'once',
      route: 'window',
   });
});

afterEach(() => {
   delete globalThis.game;
});

describe('resetFog', () => {
   it('sends resetFog for the scene under Always allow and acks its uuid', async () => {
      expect(await resetFog({
         scene: SCENE_ID,
         approval,
      })).toEqual({
         uuid: `Scene.${SCENE_ID}`,
         reset: true,
      });
      expect(game.socket.emit).toHaveBeenCalledTimes(1);
      expect(game.socket.emit).toHaveBeenCalledWith('resetFog', SCENE_ID);
      expect(request).not.toHaveBeenCalled();
   });

   it('asks under maps delete when the permission is ask, and sends nothing on a deny', async () => {
      stored.mapDeletes = 'ask';
      approval = approvalAnswering({
         answer: 'deny',
         cause: 'denied',
         route: 'window',
      });
      await expect(resetFog({
         scene: SCENE_ID,
         reason: 'clear the explored areas',
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect(request).toHaveBeenCalledTimes(1);
      /** @type {import('~/bridge/approvals/callApproval.js').ApprovalRequest} The one question asked. */
      const asked = request.mock.calls[0][0];
      expect(asked.keys).toEqual(['maps.delete']);
      expect(asked.reason).toBe('clear the explored areas');
      expect(asked.rows).toEqual([expect.objectContaining({
         area: 'maps',
         action: 'delete',
         count: 1,
         types: ['Scene'],
         names: ['MOCK Scene'],
      })]);
      expect(game.socket.emit).not.toHaveBeenCalled();
   });

   it('refuses under Always deny with GATE_DENIED naming mapDeletes, without asking', async () => {
      stored.mapDeletes = 'deny';
      await expect(resetFog({
         scene: SCENE_ID,
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('maps', 'delete'),
      });
      expect(permissionDenial('maps', 'delete')).toContain('mapDeletes');
      expect(request).not.toHaveBeenCalled();
      expect(game.socket.emit).not.toHaveBeenCalled();
   });

   it('stops without sending once the call is cancelled', async () => {
      /** @type {AbortController} The call's cancel, fired before the tool runs. */
      const controller = new AbortController();
      controller.abort();
      approval = approvalAnswering({
         answer: 'once',
         route: 'window',
      }, controller.signal);
      await expect(resetFog({
         scene: SCENE_ID,
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect(game.socket.emit).not.toHaveBeenCalled();
   });

   it('refuses an unknown scene with SCENE_NOT_FOUND and a reason over 500 characters with ARGS_INVALID', async () => {
      await expect(resetFog({
         scene: 'MISSING000000001',
         approval,
      })).rejects.toMatchObject({ code: 'SCENE_NOT_FOUND' });
      await expect(resetFog({
         scene: SCENE_ID,
         reason: 'x'.repeat(501),
         approval,
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(request).not.toHaveBeenCalled();
      expect(game.socket.emit).not.toHaveBeenCalled();
   });

   it('declares reset_fog with mutates true, requires api and scene required', () => {
      expect(resetFogDefinition).toMatchObject({
         name: 'reset_fog',
         requires: 'api',
         mutates: true,
      });
      /** @type {ReturnType<typeof validateScriptDefinition>} The shared validator's verdict. */
      const outcome = validateScriptDefinition(resetFogDefinition, 'shipped');
      expect(outcome.ok).toBe(true);
      /** @type {ReturnType<typeof compileSchema>} The compiled input schema. */
      const compiled = compileSchema(resetFogDefinition.inputSchema);
      expect(compiled.ok).toBe(true);
      expect(resetFogDefinition.inputSchema.required).toEqual(['scene']);
      expect(compiled.validate({}).ok).toBe(false);
      expect(compiled.validate({
         scene: SCENE_ID,
         reason: 'x'.repeat(500),
      }).ok).toBe(true);
      expect(compiled.validate({
         scene: SCENE_ID,
         reason: 'x'.repeat(501),
      }).ok).toBe(false);
   });
});
