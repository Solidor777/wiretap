/**
 * The core op `editConditions`: turns conditions on or off for actors named by actor or token uuid, with one approval
 * for the whole call. It checks the reason and the condition ids, resolves and checks every entry, and keeps one
 * subject per actor before it asks once; then it turns every condition on, then every one off, through
 * `Actor#toggleStatusEffect`, so a game system's own condition rules apply. The permissions are those of `edit_tokens`:
 * each actor's area comes from `areaOf`, and a change need is added only for a toggle that may delete or replace a
 * condition; turning one on with Foundry's own toggle only creates, and creating never asks. Known limit: a game
 * system's override or a module hook can write anything inside the toggle.
 */

import { cleanForApproval, cleanForLog } from '$shared/logText.js';
import { WRITTEN_UUIDS_KEY } from '$shared/protocol.js';
import { addNeed, approveWrite, checkReason } from '~/bridge/approvals/callApproval.js';
import { resolveDocument } from '~/bridge/scripts/canonical.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { applyConditions, isCondition, planConditionNeeds } from '~/bridge/scripts/tokenConditions.js';
import { createSubjectFailures } from '~/bridge/scripts/tokenFailures.js';

/**
 * The most condition ids the approval detail names per list; the rest are counted.
 * @type {number}
 */
const DETAIL_IDS_MAX = 3;

/**
 * The longest condition id in a refusal or the approval detail, in UTF-8 bytes.
 * @type {number}
 */
const ID_MAX_BYTES = 48;

/**
 * @typedef {object} EditConditionsResult
 * @property {number} changed - How many actors had every toggle succeed.
 * @property {number} [failed] - How many actors had a toggle fail; only when any did.
 * @property {import('~/bridge/scripts/tokenFailures.js').SubjectFailure[]} [failures] - The first 10 failures, keyed by
 * `actor`; only when any actor failed.
 * @property {string[]} writtenUuids - Under `WRITTEN_UUIDS_KEY`: the uuids of the effects and items the toggles created
 * and deleted, in write order. Only the write log reads it; the sidecar removes it before the agent sees the result.
 */

/**
 * Throw `ARGS_INVALID` with a text.
 * @param {string} message - The refusal text.
 * @returns {never} Never returns.
 * @throws {ScriptError} ARGS_INVALID.
 */
function refuse(message) {
   throw new ScriptError('ARGS_INVALID', message);
}

/**
 * Name condition ids for the approval detail: the first few, each cleaned for the window, then how many more remain.
 * @param {string[]} ids - The condition ids of one list.
 * @returns {string} The ids joined by commas, with ` and <n> more` when some are left out.
 */
function namedIds(ids) {
   /** @type {string} The named ids. */
   const named = ids.slice(0, DETAIL_IDS_MAX).map((id) => cleanForApproval(id, ID_MAX_BYTES)).join(', ');
   /** @type {number} How many ids are left out. */
   const more = ids.length - DETAIL_IDS_MAX;
   return more > 0 ? `${named} and ${more} more` : named;
}

/**
 * Find the actor of one resolved entry. The compendium check runs first, before the actor is read: a linked token's
 * actor is a world actor even when the token is in a compendium scene.
 * @param {object} entry - The resolved Actor or Token document.
 * @returns {object} The actor: the entry itself, or the token's actor (the world actor of a linked token, the synthetic
 * actor of an unlinked one).
 * @throws {ScriptError} ARGS_INVALID for a compendium entry, a token with no actor or another document class.
 */
function actorOf(entry) {
   if (entry.pack) {
      refuse(`${entry.uuid} is in a compendium: put its actor in the world first with create_documents fromUuids, `
         + 'or place it with place_tokens.');
   }
   if (entry.documentName === 'Actor') {
      return entry;
   }
   if (entry.documentName === 'Token') {
      if (!entry.actor) {
         refuse(`Token ${entry.uuid} has no actor.`);
      }
      return entry.actor;
   }
   return refuse(`${entry.uuid} is a ${entry.documentName}, not an Actor or a Token.`);
}

/**
 * Turn conditions on or off for actors with one approval for the whole call. Every entry is resolved and checked before
 * anything is asked or written, so one bad entry refuses the call. Two entries naming one actor (an actor and its
 * linked token, or an unlinked token and its synthetic actor) are one subject, named by the canonical uuid of the
 * first. A toggle that fails is recorded as its actor's failure and the rest go on; the failures are keyed by `actor`,
 * not `uuid`, so the write log does not list a failed actor as written.
 * @param {object} params - What to change.
 * @param {string[]} params.actors - Uuids of Actor or Token documents.
 * @param {{ on?: string[], off?: string[] }} params.conditions - The status effect ids turned on and off.
 * @param {string} [params.reason] - The agent's reason, shown with the approval question.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [params.approval] - The call's approval.
 * @returns {Promise<EditConditionsResult>} How many actors changed, the failures, and the written uuids.
 * @throws {ScriptError} ARGS_INVALID, DOC_NOT_FOUND, GATE_DENIED, APPROVAL_DENIED or APPROVAL_STALE.
 */
export async function editConditions({ actors, conditions, reason, approval }) {
   /** @type {string | undefined} The reason that passed the length check. */
   const checkedReason = checkReason(reason);
   /** @type {string[]} The ids turned on. */
   const on = conditions?.on ?? [];
   /** @type {string[]} The ids turned off. */
   const off = conditions?.off ?? [];
   if (on.length === 0 && off.length === 0) {
      refuse('Give at least one condition in on or off.');
   }
   for (const id of [
      ...on,
      ...off,
   ]) {
      if (!isCondition(id)) {
         refuse(`No condition ${cleanForLog(id, ID_MAX_BYTES)}.`);
      }
   }
   /** @type {object[]} The resolved entries, in argument order. */
   const entries = [];
   for (const uuid of actors) {
      entries.push(await resolveDocument({ uuid }));
   }
   /** @type {Map<object, import('~/bridge/scripts/tokenConditions.js').ConditionSubject>} One subject per actor. */
   const byActor = new Map();
   for (const entry of entries) {
      /** @type {object} The actor the entry names. */
      const actor = actorOf(entry);
      if (!byActor.has(actor)) {
         byActor.set(actor, {
            id: entry.uuid,
            actor,
         });
      }
   }
   /** @type {import('~/bridge/scripts/tokenConditions.js').ConditionSubject[]} The subjects, in first-seen order. */
   const subjects = [...byActor.values()];
   /** @type {string} The tool's account of the writes, shown with the approval question. */
   let detail = `edit_conditions: ${subjects.length} actors`;
   if (on.length > 0) {
      detail += `; on: ${namedIds(on)}`;
   }
   if (off.length > 0) {
      detail += `; off: ${namedIds(off)}`;
   }

   await approveWrite(approval, {
      dryRun: false,
      reason: checkedReason,
      detail,
   }, (needs) => planConditionNeeds(needs, subjects, conditions, addNeed));

   /** @type {import('~/bridge/scripts/tokenFailures.js').SubjectFailures} The first failure of each actor. */
   const failures = createSubjectFailures('actor');
   /** @type {string[]} The uuids of the documents the call writes, in write order, for the write log. */
   const written = [];
   /**
    * Note documents the call wrote: in its result's list, and in the call's record, which names them when it fails.
    * @param {string[]} uuids - The uuids of the documents.
    * @returns {void}
    */
   const note = (uuids) => {
      written.push(...uuids);
      approval?.recordWritten(uuids);
   };
   await applyConditions({
      subjects,
      conditions,
      approval,
      note,
      failures,
   });
   /** @type {EditConditionsResult} The changed count, with the failures when any actor failed. */
   const result = {
      changed: subjects.length - failures.count(),
      ...failures.fields(),
      [WRITTEN_UUIDS_KEY]: written,
   };
   return result;
}
