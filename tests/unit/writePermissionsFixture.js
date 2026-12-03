import { WRITE_PERMISSIONS } from '$shared/writePermissions.js';

/**
 * The six write permissions, each set to 'allow', so a unit test that is not about permissions never meets an approval
 * window.
 * @type {Readonly<Record<string, string>>}
 */
export const ALLOW_WRITES = Object.freeze(
   Object.fromEntries(Object.keys(WRITE_PERMISSIONS).map((key) => [key, 'allow'])),
);

/**
 * Build a settings getter for a test: a key the test names answers with its own value, the six write permissions
 * answer 'allow', and any other key answers undefined.
 * @param {Record<string, unknown>} values - The setting values the test names, keyed by setting name.
 * @returns {(module: string, key: string) => unknown} A function with the signature of `game.settings.get`.
 */
export function settingsGetter(values) {
   return (module, key) => (Object.hasOwn(values, key) ? values[key] : ALLOW_WRITES[key]);
}
