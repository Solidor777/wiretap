/**
 * Write-permission registry shared by the Foundry client and the Node sidecar: the areas and actions a write can touch,
 * the six GM settings that judge them, the approval limits and the codes. Plain JS with no dependencies.
 */

/**
 * @typedef {'world' | 'maps' | 'compendiums'} WriteArea
 */

/**
 * @typedef {'change' | 'delete'} WriteAction
 */

/**
 * @typedef {'allow' | 'ask' | 'deny'} WritePermission
 */

/**
 * @typedef {object} WritePermissionEntry
 * @property {WriteArea} area - The area the setting judges.
 * @property {WriteAction} action - The action the setting judges.
 */

/**
 * The areas a written document can belong to.
 * @type {readonly WriteArea[]}
 */
export const WRITE_AREAS = Object.freeze(['world', 'maps', 'compendiums']);

/**
 * The actions a write can perform; creating is never judged.
 * @type {readonly WriteAction[]}
 */
export const WRITE_ACTIONS = Object.freeze(['change', 'delete']);

/**
 * The values a permission setting can hold.
 * @type {readonly WritePermission[]}
 */
export const PERMISSION_CHOICES = Object.freeze(['allow', 'ask', 'deny']);

/**
 * The value of a permission setting that was never changed.
 * @type {WritePermission}
 */
export const PERMISSION_DEFAULT = 'ask';

/**
 * The setting of each area and action pair, in display order.
 * @type {Readonly<Record<string, Readonly<WritePermissionEntry>>>}
 */
export const WRITE_PERMISSIONS = Object.freeze({
   worldChanges: Object.freeze({ area: 'world', action: 'change' }),
   worldDeletes: Object.freeze({ area: 'world', action: 'delete' }),
   mapChanges: Object.freeze({ area: 'maps', action: 'change' }),
   mapDeletes: Object.freeze({ area: 'maps', action: 'delete' }),
   compendiumChanges: Object.freeze({ area: 'compendiums', action: 'change' }),
   compendiumDeletes: Object.freeze({ area: 'compendiums', action: 'delete' }),
});

/**
 * How long an approval question waits for an answer (the GM's window, or the MCP client's question on an agent
 * client), in milliseconds, before it counts as a deny.
 * @type {number}
 */
export const APPROVAL_WAIT_MS = 120000;

/**
 * How long an "Approve for this turn" grant lasts, in milliseconds.
 * @type {number}
 */
export const TURN_GRANT_MS = 300000;

/**
 * The longest reason text an agent may give, in characters (Unicode code points, as `codePointLength` counts).
 * @type {number}
 */
export const REASON_MAX_CHARS = 500;

/**
 * The detail length, in characters, past which a tool's result starts with a warning that the approval question showed
 * a long change. The detail itself is never cut or refused for its length.
 * @type {number}
 */
export const DETAIL_WARN_CHARS = 500;

/**
 * The error code of a write denied by whoever was asked (the GM in the approval window or the person in the MCP
 * client), or whose question was closed, timed out, could not be asked or was cancelled with its call.
 * @type {string}
 */
export const APPROVAL_DENIED = 'APPROVAL_DENIED';

/**
 * The error code of a write whose targets changed while its approval was asked.
 * @type {string}
 */
export const APPROVAL_STALE = 'APPROVAL_STALE';

/**
 * Name the setting that judges an area and action pair.
 * @param {WriteArea} area - The area of the write.
 * @param {WriteAction} action - The action of the write.
 * @returns {string} The setting name, or an empty string when no setting judges the pair.
 */
export function permissionSetting(area, action) {
   for (const [name, entry] of Object.entries(WRITE_PERMISSIONS)) {
      if (entry.area === area && entry.action === action) {
         return name;
      }
   }
   return '';
}

/**
 * Read a stored permission value; anything other than the three choices reads as the default.
 * @param {unknown} value - The stored setting value.
 * @returns {WritePermission} `allow`, `ask` or `deny`.
 */
export function sanitizePermission(value) {
   if (value === 'allow' || value === 'deny') {
      return value;
   }
   return PERMISSION_DEFAULT;
}

/**
 * Word the `GATE_DENIED` text for an Always deny setting.
 * @param {WriteArea} area - The area of the write.
 * @param {WriteAction} action - The action of the write.
 * @returns {string} The text naming the setting; it travels on an error coded `GATE_DENIED`.
 */
export function permissionDenial(area, action) {
   const name = permissionSetting(area, action);
   return `Write permission ${name} is set to deny: only a GM can change it in the Wiretap module settings.`;
}
