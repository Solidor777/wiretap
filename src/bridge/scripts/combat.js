/**
 * The scene combat that placed tokens join. A placement only adds combatants: it never rolls initiative and never
 * starts, activates or updates a combat.
 */

/**
 * Find the combat of a scene: the active combat linked to the scene, else the first combat linked to it, else a new
 * combat linked to it that is not active.
 * @param {{ id: string }} scene - The Scene document.
 * @returns {Promise<object>} The Combat document.
 */
export async function sceneCombat(scene) {
   /** @type {object | undefined} The active combat of the scene, else the first combat of the scene. */
   const found = game.combats.find((combat) => combat.active && combat.scene?.id === scene.id)
      ?? game.combats.find((combat) => combat.scene?.id === scene.id);
   if (found !== undefined) {
      return found;
   }
   return foundry.utils.getDocumentClass('Combat').create({
      scene: scene.id,
      active: false,
   });
}

/**
 * Add tokens to the scene combat. Tokens that already have a combatant in that combat are left out. The combat is
 * passed to `TokenDocument.createCombatants`, which otherwise creates an active combat when none is viewed
 * (`client/documents/token.mjs:1563-1573`).
 * @param {{ id: string }} scene - The Scene document the tokens are on.
 * @param {Array<{ id: string }>} tokens - The Token documents to add.
 * @returns {Promise<number>} How many combatants were added.
 */
export async function addToCombat(scene, tokens) {
   /** @type {object} The combat the tokens join. */
   const combat = await sceneCombat(scene);
   /** @type {Array<{ id: string }>} The tokens with no combatant in that combat. */
   const newTokens = tokens.filter((token) => !combat.combatants.some((combatant) => combatant.tokenId === token.id));
   if (newTokens.length === 0) {
      return 0;
   }
   /** @type {object[]} The combatants created. */
   const added = await CONFIG.Token.documentClass.createCombatants(newTokens, { combat });
   return added.length;
}

/**
 * List the combatants of the given tokens in every combat linked to the scene or to no scene. A combatant matches by
 * its scene id and token id, as Foundry finds the combatants of deleted tokens
 * (`client/documents/combat.mjs:1188-1198`, `Combat._onDeleteTokens`).
 * @param {{ id: string }} scene - The Scene document.
 * @param {string[]} tokenIds - The ids of the tokens.
 * @returns {object[]} The Combatant documents, combat by combat.
 */
export function combatantsOf(scene, tokenIds) {
   return game.combats
      .filter((combat) => !combat.scene || (combat.scene.id === scene.id))
      .flatMap((combat) => combat.combatants.filter((combatant) => {
         return (combatant.sceneId === scene.id) && tokenIds.includes(combatant.tokenId);
      }));
}
