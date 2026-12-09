import { cleanForApproval } from '$shared/logText.js';

/**
 * The longest container name kept for the approval window, in UTF-8 bytes.
 * @type {number}
 */
const CONTAINER_MAX_BYTES = 64;

/**
 * Find the world Scene a document is, or sits under, through its `parent` chain.
 * @param {object} document - The document to start from.
 * @returns {object | null} The Scene, or null when the chain reaches none.
 */
function sceneOf(document) {
   for (let node = document; node; node = node.parent) {
      if (node.documentName === 'Scene') {
         return node;
      }
   }
   return null;
}

/**
 * Name the area of a written document. A document inside a compendium pack is a compendium write (a Scene stored in a
 * pack included); a Scene or any document whose parent chain reaches a Scene is a map write; the rest is world.
 * @param {object} document - The document to place.
 * @returns {import('$shared/writePermissions.js').WriteArea} `compendiums`, `maps` or `world`.
 */
export function areaOf(document) {
   if (document.pack) {
      return 'compendiums';
   }
   if (sceneOf(document)) {
      return 'maps';
   }
   return 'world';
}

/**
 * Name what holds a written document, for the approval window: the Scene of a map document, the pack title of a
 * compendium document.
 * @param {object} document - The document to place.
 * @returns {string | null} The cleaned container name, or null for a world document.
 */
export function containerOf(document) {
   const area = areaOf(document);
   if (area === 'compendiums') {
      return cleanForApproval(game.packs.get(document.pack)?.title ?? document.pack, CONTAINER_MAX_BYTES);
   }
   if (area === 'maps') {
      return cleanForApproval(sceneOf(document).name, CONTAINER_MAX_BYTES);
   }
   return null;
}
