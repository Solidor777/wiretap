import WriteLogApp from '~/apps/WriteLogApp.js';

/**
 * The key of the settings menu that opens the write log window.
 * @type {string}
 */
export const WRITE_LOG_MENU = 'writeLog';

/**
 * Register the GM-only settings menu whose button opens the write log window. Must run during `init`.
 * @returns {void}
 */
export function registerWriteLogMenu() {
   game.settings.registerMenu('wiretap', WRITE_LOG_MENU, {
      name: 'WIRETAP.WriteLog.MenuName',
      label: 'WIRETAP.WriteLog.MenuLabel',
      hint: 'WIRETAP.WriteLog.MenuHint',
      icon: 'fa-solid fa-list',
      type: WriteLogApp,
      restricted: true,
   });
}
