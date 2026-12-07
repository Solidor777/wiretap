/**
 * The wall kinds a scene view colours walls by. Adapted from Wiretap's own add-on wiretap-markup
 * (`src/view/walls.js`).
 */

/** @type {Readonly<Record<string, string>>} The overlay colour of each wall kind. */
export const KIND_COLORS = Object.freeze({
   wall: '#ff3030',
   fence: '#ffd000',
   curtain: '#00c8ff',
   door: '#30d030',
   secret: '#b040ff',
   window: '#3070ff',
});

/**
 * Name the kind of a Foundry wall from its restriction and door values. A clear window is the same Foundry wall as a
 * fence, so it reads as a fence.
 * @param {{ move: number, sight: number, light: number, door: number }} wall - The wall's values.
 * @returns {'wall' | 'fence' | 'curtain' | 'door' | 'secret' | 'window'} The kind name the overlay colours by.
 */
export function wallKind(wall) {
   if (wall.door === 1) {
      return 'door';
   }
   if (wall.door === 2) {
      return 'secret';
   }
   if (wall.sight === 30) {
      return 'window';
   }
   if (wall.move === 20 && wall.sight === 20) {
      return 'wall';
   }
   if (wall.move === 20 && wall.sight === 0 && wall.light === 0) {
      return 'fence';
   }
   if (wall.move === 0) {
      return 'curtain';
   }
   return 'wall';
}
