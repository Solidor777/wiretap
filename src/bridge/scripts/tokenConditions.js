/**
 * Turning a condition on or off for a token or an actor, told apart from a change a hook stopped, and the need and
 * write loops that `edit_tokens` and `edit_conditions` share (`place_tokens` runs its own loop). A game system may
 * override `Actor#toggleStatusEffect`: Foundry's own answers the created effect, or `true` when the status was
 * already on (`client/documents/actor.mjs:547`), while a system that keeps conditions as items may answer nothing for
 * one it added. So an empty answer alone does not show that the condition is missing, and the actor's effects alone do
 * not show what turning it off deletes; the effects and items of the actor before and after the toggle do.
 */

import { areaOf } from '~/bridge/approvals/writeAreas.js';

/**
 * What a condition is turned on or off for: a Token document, or an actor entry `{ id: <canonical uuid>, actor }`.
 * Only `id` and `actor` are read; `actor` is null for a token whose actor is gone.
 * @typedef {{ id: string, actor: object | null }} ConditionSubject
 */

/**
 * Tell whether an id names a configured status effect. `CONFIG.statusEffects` is keyed by status id in both its forms:
 * Foundry's array with those keys added (`client/config.mjs:1690`), and a plain object a game system put in its place.
 * @param {string} id - The status effect id.
 * @returns {boolean} Whether the id is a configured status effect.
 */
export function isCondition(id) {
   return CONFIG.statusEffects[id]?.id === id;
}

/**
 * Read what an actor holds that can carry a condition: an active effect, or an item in systems that keep conditions so.
 * @param {object} actor - The Actor document.
 * @returns {string[]} The uuids of its effects, then of its items.
 */
function childUuids(actor) {
   return [
      ...actor.effects,
      ...actor.items,
   ].map((document) => document.uuid);
}

/**
 * Tell whether the game system replaces Foundry's own `toggleStatusEffect`, so that what it deletes cannot be read
 * before it runs.
 * @param {object} actor - The Actor document.
 * @returns {boolean} Whether the actor's toggle is not Foundry's.
 */
function overridesToggle(actor) {
   return actor.toggleStatusEffect !== foundry.documents.Actor.prototype.toggleStatusEffect;
}

/**
 * Tell whether turning a condition on may delete another condition of the actor, which is asked before the toggle runs.
 * Foundry's own toggle only creates. A game system's override may take away a condition the new one excludes, so it
 * counts as a possible deletion when the actor has an effect with another status. A condition that is already on is not
 * created again, so it replaces nothing.
 * @param {object} actor - The Actor document.
 * @param {string} id - The status id.
 * @returns {boolean} Whether the toggle may delete another condition.
 */
export function mayReplaceCondition(actor, id) {
   return overridesToggle(actor)
      && toggleDeleted(actor, id).length === 0
      && actor.effects.some((effect) => [...effect.statuses].some((status) => status !== id));
}

/**
 * Turn a condition on for a subject's actor.
 * @param {ConditionSubject} subject - The token or actor entry.
 * @param {string} id - The status effect id.
 * @returns {Promise<{ added: boolean, created: string[], deleted: string[] }>} Whether the subject has the condition,
 * and the uuids of the effects and items the toggle created and deleted.
 */
export async function addCondition(subject, id) {
   /** @type {string[]} The actor's effects and items before the toggle. */
   const before = childUuids(subject.actor);
   /** @type {object | true | undefined} The created effect, `true` when the status was already on, or nothing. */
   const answer = await subject.actor.toggleStatusEffect(id, { active: true });
   /** @type {string[]} The actor's effects and items after the toggle. */
   const after = childUuids(subject.actor);
   /** @type {Set<string>} The created documents: the one answered and every one new on the actor. */
   const created = new Set(after.filter((uuid) => !before.includes(uuid)));
   if (typeof answer === 'object') {
      created.add(answer.uuid);
   }
   return {
      added: answer !== undefined || created.size > 0,
      created: [...created],
      deleted: before.filter((uuid) => !after.includes(uuid)),
   };
}

/**
 * @typedef {object} ConditionRecord
 * @property {(subject: ConditionSubject, id: string, written: { created: string[], deleted: string[] }) => void} note -
 * Notes what `addCondition` wrote for a subject, right after it ran.
 * @property {() => Array<{ subject: string, id: string }>} replaced - Lists each subject and condition id whose every
 * effect and item a later condition of the call deleted, and whose status no other effect gives the actor; `subject`
 * holds the subject's `id`.
 */

/**
 * Make the record of the conditions one call turns on. `addCondition` answers for its own toggle only, while a game
 * system's toggle for a later condition of the call may delete an earlier one. Deletions are matched by uuid across
 * all subjects, because linked tokens can share an actor, and a uuid counts as held again once it is created again,
 * because a status with a fixed `_id` gives each of its effects the same one.
 * @returns {ConditionRecord} The empty record.
 */
export function createConditionRecord() {
   /** @type {Array<{ subject: ConditionSubject, id: string, uuids: string[] }>} What gives each subject a condition. */
   const held = [];
   /** @type {Set<string>} The uuids the call deleted and did not create again. */
   const gone = new Set();
   return {
      note: (subject, id, { created, deleted }) => {
         for (const uuid of created) {
            gone.delete(uuid);
         }
         for (const uuid of deleted) {
            gone.add(uuid);
         }
         held.push({
            subject,
            id,
            uuids: [
               ...created,
               ...subject.actor.effects
                  .filter((effect) => effect.active && effect.statuses.has(id))
                  .map((effect) => effect.uuid),
            ],
         });
      },
      replaced: () => held
         .filter(({ subject, id, uuids }) => uuids.length > 0
            && uuids.every((uuid) => gone.has(uuid))
            && !subject.actor.statuses.has(id))
         .map(({ subject, id }) => ({
            subject: subject.id,
            id,
         })),
   };
}

/**
 * List the effects `Actor#toggleStatusEffect(id, { active: false })` deletes from an actor, by its own rule
 * (`client/documents/actor.mjs:547-570`): for a status whose configuration has a fixed `_id`, it deletes the effect
 * with that id, whatever statuses the effect holds, and nothing else; for a status with no `_id`, it deletes every
 * effect whose statuses are exactly the one id, enabled, disabled or suppressed alike. `Actor#statuses` holds the
 * statuses of active effects only, so it cannot tell.
 * @param {object} actor - The Actor document.
 * @param {string} id - The status id.
 * @returns {object[]} The ActiveEffect documents turning the status off deletes; none when it deletes nothing.
 */
function toggleDeleted(actor, id) {
   /** @type {object} The status configuration, keyed by id in `CONFIG.statusEffects`. */
   const status = CONFIG.statusEffects[id];
   if (status._id) {
      /** @type {object | undefined} The effect with the status's fixed id. */
      const effect = actor.effects.get(status._id);
      return effect === undefined ? [] : [effect];
   }
   return actor.effects.filter((effect) => effect.statuses.size === 1 && effect.statuses.has(id));
}

/**
 * Tell whether turning a condition off may delete something from an actor, which is asked before the toggle runs.
 * Foundry's own toggle deletes only the effects `toggleDeleted` lists. What a game system's override deletes cannot
 * be read beforehand, so an override always counts as a deletion.
 * @param {object} actor - The Actor document.
 * @param {string} id - The status id.
 * @returns {boolean} Whether the toggle may delete something.
 */
export function mayRemoveCondition(actor, id) {
   return overridesToggle(actor) || toggleDeleted(actor, id).length > 0;
}

/**
 * Turn a condition off for a subject's actor. A game system's toggle may delete one copy of a condition the actor has
 * twice, so the toggle runs until it has nothing left to delete; each run must delete something for another to follow.
 * @param {ConditionSubject} subject - The token or actor entry.
 * @param {string} id - The status effect id.
 * @param {(uuids: string[]) => void} note - Receives the uuids of the effects and items each run deleted.
 * @param {() => void} stopIfCancelled - Throws when the call was cancelled; runs before each repeat.
 * @returns {Promise<boolean>} Whether the condition is off: nothing the toggle was to delete is left, and no effect the
 * toggle leaves alone still gives the actor the status.
 * @throws {Error} What `stopIfCancelled` throws.
 */
export async function removeCondition(subject, id, note, stopIfCancelled) {
   /** @type {string[]} The effects Foundry's own toggle deletes. */
   const doomed = toggleDeleted(subject.actor, id).map((effect) => effect.uuid);
   /** @type {string[]} The actor's effects and items before the next run. */
   let before = childUuids(subject.actor);
   for (;;) {
      /** @type {boolean | undefined} `false` when the toggle had something to delete, which a hook can have kept. */
      const answer = await subject.actor.toggleStatusEffect(id, { active: false });
      /** @type {string[]} The actor's effects and items after the run. */
      const after = childUuids(subject.actor);
      /** @type {string[]} The effects and items the run deleted. */
      const deleted = before.filter((uuid) => !after.includes(uuid));
      note(deleted);
      if (answer !== false || deleted.length === 0) {
         return answer !== false
            && !doomed.some((uuid) => after.includes(uuid))
            && !subject.actor.statuses.has(id);
      }
      before = after;
      stopIfCancelled();
   }
}

/**
 * Add the needs of a call's conditions before anything is written: a change in the actor's area for every subject whose
 * actor a condition turned on may lose another condition to (`mayReplaceCondition`), then for every one a condition
 * turned off may delete something from (`mayRemoveCondition`). A subject with no actor adds no need; its toggle fails
 * when the writes run.
 * @param {import('~/bridge/approvals/needs.js').NeedList} needs - Receives what the call must ask about.
 * @param {ConditionSubject[]} subjects - The tokens or actor entries the conditions are turned on or off for.
 * @param {{ on?: string[], off?: string[] } | undefined} conditions - The status effect ids turned on and off.
 * @param {typeof import('~/bridge/approvals/callApproval.js').addNeed} addNeed - Adds one need under the permission of
 * its area and action.
 * @returns {void}
 * @throws {import('~/bridge/scripts/registry.js').ScriptError} What `addNeed` throws: GATE_DENIED under Always deny.
 */
export function planConditionNeeds(needs, subjects, conditions, addNeed) {
   for (const id of conditions?.on ?? []) {
      for (const subject of subjects) {
         if (subject.actor && mayReplaceCondition(subject.actor, id)) {
            addNeed(needs, subject.actor, areaOf(subject.actor), 'change');
         }
      }
   }
   for (const id of conditions?.off ?? []) {
      for (const subject of subjects) {
         if (subject.actor && mayRemoveCondition(subject.actor, id)) {
            addNeed(needs, subject.actor, areaOf(subject.actor), 'change');
         }
      }
   }
}

/**
 * Turn a call's conditions on, then off, for every subject, after its approval. Every `on` id is turned on for every
 * subject, then a subject whose condition a later one of the call deleted fails, then every `off` id is turned off. The
 * cancel is checked before each toggle and between the repeats of a toggle off, and a cancel always ends the call. A
 * toggle that throws is recorded as the subject's failure and the rest go on.
 * @param {object} params - The conditions and where their writes are recorded.
 * @param {ConditionSubject[]} params.subjects - The tokens or actor entries, in the order their toggles run.
 * @param {{ on?: string[], off?: string[] } | undefined} params.conditions - The status effect ids turned on and off.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval | undefined} params.approval - The call's approval,
 * checked for a cancel.
 * @param {(uuids: string[]) => void} params.note - Receives the uuids of the effects and items each toggle created or
 * deleted, right after it ran.
 * @param {import('~/bridge/scripts/tokenFailures.js').SubjectFailures} params.failures - Receives each subject's first
 * failure, keyed by the subject's `id`.
 * @returns {Promise<void>} Resolves once every toggle ran or failed.
 * @throws {Error} What `approval.stopIfCancelled` throws once the call is cancelled.
 */
export async function applyConditions({ subjects, conditions, approval, note, failures }) {
   /** @type {ConditionRecord} The conditions the call turns on. */
   const turnedOn = createConditionRecord();
   for (const id of conditions?.on ?? []) {
      for (const subject of subjects) {
         approval?.stopIfCancelled();
         try {
            /** @type {Awaited<ReturnType<typeof addCondition>>} Whether the condition is on, and what was written. */
            const condition = await addCondition(subject, id);
            note([
               ...condition.created,
               ...condition.deleted,
            ]);
            turnedOn.note(subject, id, condition);
            if (!condition.added) {
               failures.notApplied(subject.id, `Foundry did not add condition ${id}.`);
            }
         } catch (error) {
            failures.record(subject.id, error);
         }
      }
   }
   for (const { subject, id } of turnedOn.replaced()) {
      failures.notApplied(subject, `Condition ${id} was replaced by another condition of this call.`);
   }
   /** @type {unknown} What the cancel check threw between the repeats of a toggle off, not a toggle's own error. */
   let cancel;
   /**
    * Check the cancel between the repeats of a toggle off, keeping what it throws so that the catch below ends the call
    * with it instead of recording it as the subject's failure.
    * @returns {void}
    * @throws {Error} What `approval.stopIfCancelled` throws once the call is cancelled.
    */
   const stopBetweenRepeats = () => {
      try {
         approval?.stopIfCancelled();
      } catch (error) {
         cancel = error;
         throw error;
      }
   };
   for (const id of conditions?.off ?? []) {
      for (const subject of subjects) {
         approval?.stopIfCancelled();
         try {
            if (!await removeCondition(subject, id, note, stopBetweenRepeats)) {
               failures.notApplied(subject.id, `Foundry did not delete the effect of condition ${id}.`);
            }
         } catch (error) {
            if (error === cancel) {
               throw error;
            }
            failures.record(subject.id, error);
         }
      }
   }
}
