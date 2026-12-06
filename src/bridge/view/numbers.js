/**
 * The numbers a scene view labels documents with (`w1`, `t1`, `i1`, `l1`) and the rule that puts a document on
 * a level. A document's number is its position among the level's documents of its kind in creation order, so a
 * document created later never renumbers the earlier ones.
 */

/** @type {Readonly<Record<string, string>>} The label prefix of each numbered kind. */
export const NUMBER_PREFIXES = Object.freeze({
   walls: 'w',
   tokens: 't',
   tiles: 'i',
   lights: 'l',
});

/**
 * Test whether a document is on a scene level. A wall, tile or light is on every level when its `levels` set is
 * empty, else on the levels the set holds; a token is on its `level`, and a token with no level is on the scene's
 * initial level only.
 * @param {object} document - The wall, token, tile or light document.
 * @param {string} kind - `walls`, `tokens`, `tiles` or `lights`.
 * @param {{ id: string }} level - The Level document.
 * @param {{ initialLevel?: { id: string } }} scene - The scene the level belongs to.
 * @returns {boolean} True when the document is on the level.
 */
export function onLevel(document, kind, level, scene) {
   if (kind === 'tokens') {
      if (document.level === null || document.level === undefined) {
         return level.id === scene.initialLevel?.id;
      }
      return document.level === level.id;
   }
   return document.levels.size === 0 || document.levels.has(level.id);
}

/**
 * Number documents of one kind: ascending creation time, then ascending id for equal times.
 * @param {Iterable<{ id: string, _stats: { createdTime: number } }>} documents - The documents to number.
 * @param {string} kind - `walls`, `tokens`, `tiles` or `lights`; it picks the label prefix.
 * @returns {{ label: string, id: string }[]} The labels and document ids, in number order.
 */
export function viewNumbersOf(documents, kind) {
   return [...documents]
      .sort((first, second) => {
         /** @type {number} The creation time difference. */
         const byTime = first._stats.createdTime - second._stats.createdTime;
         if (byTime !== 0) {
            return byTime;
         }
         return first.id < second.id ? -1 : Number(first.id > second.id);
      })
      .map((document, index) => ({
         label: `${NUMBER_PREFIXES[kind]}${index + 1}`,
         id: document.id,
      }));
}
