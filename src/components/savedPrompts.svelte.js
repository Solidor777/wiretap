/**
 * The GM's saved prompts, in order. Seeded from the `savedPrompts` client setting at init and updated by the
 * setting's change handler, so the toolbar list follows every save.
 * @type {{ list: string[] }}
 */
export const savedPrompts = $state({ list: [] });

/**
 * The label a prompt has in the list: its first line that is not blank, trimmed.
 * @param {string} text - The full multi-line prompt.
 * @returns {string} The label; an empty string when every line is blank.
 */
export function promptLabel(text) {
   return text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line !== '') ?? '';
}
