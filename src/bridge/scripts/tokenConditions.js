/**
 * Turning a condition on or off for a token, told apart from a change a hook stopped. A game system may override
 * `Actor#toggleStatusEffect`: Foundry's own answers the created effect, or `true` when the status was already on
 * (`client/documents/actor.mjs:547`), while a system that keeps conditions as items may answer nothing for one it
 * added. So an empty answer alone does not show that the condition is missing, and the actor's effects alone do not
 * show what turning it off deletes; the effects and items of the actor before and after the toggle do.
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
 * Turn a condition on for a token's actor.
 * @param {{ actor: object }} token - The Token document.
 * @param {string} id - The status effect id.
 * @returns {Promise<{ added: boolean, created: string[], deleted: string[] }>} Whether the token has the condition, and
 * the uuids of the effects and items the toggle created and deleted.
 */
export async function addCondition(token, id) {
   /** @type {string[]} The actor's effects and items before the toggle. */
   const before = childUuids(token.actor);
   /** @type {object | true | undefined} The created effect, `true` when the status was already on, or nothing. */
   const answer = await token.actor.toggleStatusEffect(id, { active: true });
   /** @type {string[]} The actor's effects and items after the toggle. */
   const after = childUuids(token.actor);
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
 * @property {(token: object, id: string, written: { created: string[], deleted: string[] }) => void} note - Notes what
 * `addCondition` wrote for a token, right after it ran.
 * @property {() => Array<{ token: string, id: string }>} replaced - Lists each token id and condition id whose every
 * effect and item a later condition of the call deleted, and whose status no other effect gives the actor.
 */

/**
 * Make the record of the conditions one call turns on. `addCondition` answers for its own toggle only, while a game
 * system's toggle for a later condition of the call may delete an earlier one. Deletions are matched by uuid across all
 * tokens, because linked tokens can share an actor, and a uuid counts as held again once it is created again, because a
 * status with a fixed `_id` gives each of its effects the same one.
 * @returns {ConditionRecord} The empty record.
 */
export function createConditionRecord() {
   /** @type {Array<{ token: object, id: string, uuids: string[] }>} What gives each token each condition. */
   const held = [];
   /** @type {Set<string>} The uuids the call deleted and did not create again. */
   const gone = new Set();
   return {
      note: (token, id, { created, deleted }) => {
         for (const uuid of created) {
            gone.delete(uuid);
         }
         for (const uuid of deleted) {
            gone.add(uuid);
         }
         held.push({
            token,
            id,
            uuids: [
               ...created,
               ...token.actor.effects
                  .filter((effect) => effect.active && effect.statuses.has(id))
                  .map((effect) => effect.uuid),
            ],
         });
      },
      replaced: () => held
         .filter(({ token, id, uuids }) => uuids.length > 0
            && uuids.every((uuid) => gone.has(uuid))
            && !token.actor.statuses.has(id))
         .map(({ token, id }) => ({
            token: token.id,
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
 * Turn a condition off for a token's actor. A game system's toggle may delete one copy of a condition the actor has
 * twice, so the toggle runs until it has nothing left to delete; each run must delete something for another to follow.
 * @param {{ actor: object }} token - The Token document.
 * @param {string} id - The status effect id.
 * @param {(uuids: string[]) => void} note - Receives the uuids of the effects and items each run deleted.
 * @param {() => void} stopIfCancelled - Throws when the call was cancelled; runs before each repeat.
 * @returns {Promise<boolean>} Whether the condition is off: nothing the toggle was to delete is left, and no effect the
 * toggle leaves alone still gives the actor the status.
 * @throws {Error} What `stopIfCancelled` throws.
 */
export async function removeCondition(token, id, note, stopIfCancelled) {
   /** @type {string[]} The effects Foundry's own toggle deletes. */
   const doomed = toggleDeleted(token.actor, id).map((effect) => effect.uuid);
   /** @type {string[]} The actor's effects and items before the next run. */
   let before = childUuids(token.actor);
   for (;;) {
      /** @type {boolean | undefined} `false` when the toggle had something to delete, which a hook can have kept. */
      const answer = await token.actor.toggleStatusEffect(id, { active: false });
      /** @type {string[]} The actor's effects and items after the run. */
      const after = childUuids(token.actor);
      /** @type {string[]} The effects and items the run deleted. */
      const deleted = before.filter((uuid) => !after.includes(uuid));
      note(deleted);
      if (answer !== false || deleted.length === 0) {
         return answer !== false
            && !doomed.some((uuid) => after.includes(uuid))
            && !token.actor.statuses.has(id);
      }
      before = after;
      stopIfCancelled();
   }
}
