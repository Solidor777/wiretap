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
   // Hidden from the settings list. Wiretap's write guard refuses every tool write to a `wiretap.` key, so only the
   // GM's own UI changes it.
   game.settings.register('wiretap', 'skillDecisions', {
      scope: 'world',
      restricted: true,
      config: false,
      type: Array,
      default: [],
   });
}
