/**
 * Register the GM-only world bridge settings: `backupFolder`, the folder the sidecar writes document backups to (empty
 * means the sidecar's default folder), and `skillDecisions`, the GM's Allow or Block for each version of a risky
 * plugin skill. Must run during `init`.
 * @returns {void}
 */
export function registerBridgeSettings() {
   game.settings.register('wiretap', 'backupFolder', {
      name: 'WIRETAP.Settings.BackupFolder.Name',
      hint: 'WIRETAP.Settings.BackupFolder.Hint',
      scope: 'world',
      restricted: true,
      config: true,
      type: String,
      default: '',
   });
   // Hidden from the settings list; the skill review window writes it. Wiretap's write guard refuses every tool write
   // to a `wiretap.` key, but any code that runs in a GM's browser can still set it: an active module's code, or a
   // macro an agent runs through execute_macro while allowMacroExecution is open.
   game.settings.register('wiretap', 'skillDecisions', {
      scope: 'world',
      restricted: true,
      config: false,
      type: Array,
      default: [],
   });
}
