/**
 * Turning a condition on or off for a token, told apart from a change a hook stopped. A game system may override
 * `Actor#toggleStatusEffect`: Foundry's own answers the created effect, or `true` when the status was already on
 * (`client/documents/actor.mjs:547`), while Pathfinder 2e keeps conditions as items and answers nothing for one it
 * added. So an empty answer alone does not show that the condition is missing, and the actor's effects alone do not
 * show what turning it off deletes; the effects and items of the actor before and after the toggle do.
 */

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
 * Turn a condition on for a token's actor.
 * @param {{ actor: object }} token - The Token document.
 * @param {string} id - The status effect id.
 * @returns {Promise<{ added: boolean, created: string[] }>} Whether the token has the condition, and the uuids of the
 * effects and items the toggle created.
 */
export async function addCondition(token, id) {
   /** @type {Set<string>} The actor's effects and items before the toggle. */
   const before = new Set(childUuids(token.actor));
   /** @type {object | true | undefined} The created effect, `true` when the status was already on, or nothing. */
   const answer = await token.actor.toggleStatusEffect(id, { active: true });
   /** @type {Set<string>} The created documents: the one answered and every one new on the actor. */
   const created = new Set(childUuids(token.actor).filter((uuid) => !before.has(uuid)));
   if (typeof answer === 'object') {
      created.add(answer.uuid);
   }
   return {
      added: answer !== undefined || created.size > 0,
      created: [...created],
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
   return actor.toggleStatusEffect !== foundry.documents.Actor.prototype.toggleStatusEffect
      || toggleDeleted(actor, id).length > 0;
}

/**
 * Turn a condition off for a token's actor.
 * @param {{ actor: object }} token - The Token document.
 * @param {string} id - The status effect id.
 * @returns {Promise<{ removed: boolean, deleted: string[] }>} Whether nothing the toggle was to delete is left, and the
 * uuids of the effects and items the actor lost.
 */
export async function removeCondition(token, id) {
   /** @type {string[]} The actor's effects and items before the toggle. */
   const before = childUuids(token.actor);
   /** @type {string[]} The effects Foundry's own toggle deletes. */
   const doomed = toggleDeleted(token.actor, id).map((effect) => effect.uuid);
   /** @type {boolean | undefined} `false` when the toggle had something to delete, which a hook can still have kept. */
   const answer = await token.actor.toggleStatusEffect(id, { active: false });
   /** @type {Set<string>} The actor's effects and items after the toggle. */
   const after = new Set(childUuids(token.actor));
   /** @type {string[]} The effects and items the actor lost. */
   const deleted = before.filter((uuid) => !after.has(uuid));
   return {
      removed: !doomed.some((uuid) => after.has(uuid)) && !(answer === false && deleted.length === 0),
      deleted,
   };
}
