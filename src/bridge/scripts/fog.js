/**
 * The fog of war operation behind `reset_fog`: asks under the `mapDeletes` write permission, then sends Foundry's
 * `resetFog` socket message for one world scene. The reset is sent by the tool itself because Foundry's own reset
 * (`client/canvas/perception/fog.mjs:796-798`) needs a drawn canvas, which the agent browser does not have.
 */

import { GATE_DENIED } from '$shared/protocol.js';
import { permissionDenial } from '$shared/writePermissions.js';
import { approveWrite, checkReason, readPermission } from '~/bridge/approvals/callApproval.js';
import { needOf } from '~/bridge/approvals/needs.js';
import { ScriptError } from '~/bridge/scripts/registry.js';

/**
 * Reset the fog of war of a world scene for every user.
 * The order is fixed: the reason is checked, the scene is found, the write permission is judged (Always deny refuses,
 * Ask puts the scene to the GM as a map delete), a cancelled call stops, and only then is the message sent.
 * @param {object} params - The reset's inputs.
 * @param {string} params.scene - The id of the world scene.
 * @param {string} [params.reason] - The agent's reason, shown with the question.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [params.approval] - The call's approval state; a
 * caller without one cannot be asked.
 * @returns {Promise<{ uuid: string, reset: true }>} The ack. Foundry sends no reply to `resetFog`, so it says the
 * request was sent.
 * @throws {ScriptError} `ARGS_INVALID`, `SCENE_NOT_FOUND`, `GATE_DENIED`, `APPROVAL_DENIED` or `APPROVAL_STALE`.
 */
export async function resetFog({ scene, reason, approval }) {
   /** @type {string | undefined} The reason, undefined when none was given. */
   const checkedReason = checkReason(reason);
   /** @type {object | undefined} The world scene with that id. */
   const found = game.scenes.get(scene);
   if (found === undefined) {
      throw new ScriptError('SCENE_NOT_FOUND', 'No world scene with that id.');
   }
   /** @type {object} The scene to reset, as planned after any approval. */
   const target = await approveWrite(approval, {
      dryRun: false,
      reason: checkedReason,
   }, async (needs) => {
      /** @type {import('$shared/writePermissions.js').WritePermission} The map delete permission. */
      const permission = readPermission('maps', 'delete');
      if (permission === 'deny') {
         throw new ScriptError(GATE_DENIED, permissionDenial('maps', 'delete'));
      }
      if (permission === 'ask') {
         needs.add(needOf(found, 'maps', 'delete'));
      }
      return found;
   });
   approval?.stopIfCancelled();
   game.socket.emit('resetFog', target.id);
   return {
      uuid: target.uuid,
      reset: true,
   };
}
