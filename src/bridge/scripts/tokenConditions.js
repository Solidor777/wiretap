/**
 * Turning a condition on for a token, told apart from one a hook stopped. A game system may override
 * `Actor#toggleStatusEffect`: Foundry's own answers the created effect, or `true` when the status was already on
 * (`client/documents/actor.mjs:547`), while Pathfinder 2e keeps conditions as items and answers nothing for one it
 * added. So an empty answer alone does not show that the condition is missing; the documents of the actor do.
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
