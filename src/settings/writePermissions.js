import {
   PERMISSION_CHOICES,
   PERMISSION_DEFAULT,
   WRITE_PERMISSIONS,
} from '$shared/writePermissions.js';

/**
 * Derive the localization key of a write permission setting's label or hint from its name: the name with its first
 * letter upper-cased is the group, so `worldChanges` has `WIRETAP.Settings.WritePermissions.WorldChanges.Name`.
 * @param {string} name - A setting name from the WRITE_PERMISSIONS registry.
 * @param {'Name' | 'Hint'} part - Which text of the setting to address.
 * @returns {string} The dotted localization key.
 */
export function permissionLangKey(name, part) {
   return `WIRETAP.Settings.WritePermissions.${name.charAt(0).toUpperCase()}${name.slice(1)}.${part}`;
}

/**
 * Register one world-scope, GM-only String setting per write permission, each choosing allow, ask or deny and
 * defaulting to ask. The registry is iterated, so a permission cannot exist without a setting. Must run during `init`.
 * @returns {void}
 */
export function registerWritePermissionSettings() {
   /** @type {Record<string, string>} The localization key of each choice, in the order the registry lists them. */
   const choices = {};
   for (const choice of PERMISSION_CHOICES) {
      choices[choice] = `WIRETAP.Settings.WritePermissions.Choices.${choice.charAt(0).toUpperCase()}${choice.slice(1)}`;
   }
   for (const name of Object.keys(WRITE_PERMISSIONS)) {
      game.settings.register('wiretap', name, {
         name: permissionLangKey(name, 'Name'),
         hint: permissionLangKey(name, 'Hint'),
         scope: 'world',
         restricted: true,
         config: true,
         type: String,
         default: PERMISSION_DEFAULT,
         choices,
      });
   }
}
