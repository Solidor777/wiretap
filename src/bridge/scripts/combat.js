/**
 * The scene combat that placed tokens join. A placement only adds combatants: it never rolls initiative and never
 * starts, activates or updates a combat.
 */

/**
 * Find the combat of a scene: the active combat linked to the scene, else the first combat linked to it, else a new
 * combat linked to it that is not active.
 * @param {{ id: string }} scene - The Scene document.
 * @param {(uuids: string[]) => void} note - Receives the uuid of the combat when this call creates it.
 * @returns {Promise<object | undefined>} The Combat document, or undefined when a hook stopped the create.
 */
export async function sceneCombat(scene, note) {
   /** @type {object | undefined} The active combat of the scene, else the first combat of the scene. */
   const found = game.combats.find((combat) => combat.active && combat.scene?.id === scene.id)
      ?? game.combats.find((combat) => combat.scene?.id === scene.id);
   if (found !== undefined) {
      return found;
   }
   /** @type {object | undefined} The new combat. */
   const created = await foundry.utils.getDocumentClass('Combat').create({
      scene: scene.id,
      active: false,
   });
   if (created !== undefined) {
      note([created.uuid]);
   }
   return created;
}

/**
 * Add tokens to the scene combat. Tokens that already have a combatant in that combat are left out. The combat is
 * passed to `TokenDocument.createCombatants`, which otherwise creates an active combat when none is viewed
 * (`client/documents/token.mjs:1563-1573`).
 * @param {{ id: string }} scene - The Scene document the tokens are on.
 * @param {Array<{ id: string }>} tokens - The Token documents to add.
 * @param {(uuids: string[]) => void} note - Receives the uuids of the documents this call creates, right after each
 * create: the combat when the scene has none, then the combatants.
 * @returns {Promise<Array<{ id: string }>>} The tokens Foundry made no combatant for, though they had none in that
 * combat: a hook stopped the combatant or the new combat, or the token is already in the viewed combat, which
 * `createCombatants` skips. Empty when every token is in the combat.
 */
export async function addToCombat(scene, tokens, note) {
   /** @type {object | undefined} The combat the tokens join. */
   const combat = await sceneCombat(scene, note);
   if (combat === undefined) {
      return [...tokens];
   }
   /** @type {Array<{ id: string }>} The tokens with no combatant in that combat. */
   const newTokens = tokens.filter((token) => !combat.combatants.some((combatant) => combatant.tokenId === token.id));
   if (newTokens.length === 0) {
      return [];
   }
   /** @type {object[]} The new combatants. */
   const created = await CONFIG.Token.documentClass.createCombatants(newTokens, { combat });
   note(created.map((combatant) => combatant.uuid));
   return newTokens.filter((token) => !created.some((combatant) => combatant.tokenId === token.id));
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
