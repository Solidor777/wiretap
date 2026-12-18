import WiretapSidebarTab from '~/apps/WiretapSidebarTab.js';

/** @type {string[]} The per-client settings registered in `onceInit` that only a GM sees in Configure Settings. */
const GM_SHOWN_CLIENT_SETTINGS = [
   'serverUrl',
   'terminalCommand',
   'terminalTheme',
   'terminalFontSize',
   'terminalCwd',
];

/**
 * Foundry `setup` handler. For a GM user it registers the Wiretap sidebar tab, which holds the terminal; for a player
 * it hides the per-client terminal settings from Configure Settings. Foundry sets `game.user` before this hook and
 * builds the sidebar after it, so the user check runs here, not at `init`, where `game.user` is still null.
 * @returns {void}
 */
export default function onceSetup() {
   // Only a GM gets the tab; `game.user` is null when no user is logged in.
   if (!game.user?.isGM) {
      // A player has no terminal, so its settings are hidden; they stay registered, so reads on this client still work.
      if (game.user) {
         hideClientSettings();
      }
      return;
   }

   // The v14 sidebar namespace; guard against a version where it is unavailable.
   const sidebar = foundry.applications.sidebar;
   if (!sidebar?.AbstractSidebarTab || !sidebar?.Sidebar) {
      console.error('Wiretap | AbstractSidebarTab unavailable; sidebar tab not registered.');
      return;
   }

   // Register the tab application class so the Sidebar instantiates ui.wiretap from it.
   CONFIG.ui.wiretap = WiretapSidebarTab;

   // Add the sidebar navigation button (icon + tooltip) for the Wiretap tab.
   sidebar.Sidebar.TABS.wiretap = {
      tooltip: 'WIRETAP.SidebarTab',
      icon: 'fa-solid fa-user-secret',
   };
}

/**
 * Hides the per-client terminal settings from Configure Settings on this client. Configure Settings lists only the
 * registered settings whose `config` is true (`SettingsConfig#_prepareCategoryData`), so setting it false on the
 * registered configuration hides each one without unregistering it.
 * @returns {void}
 */
function hideClientSettings() {
   for (const key of GM_SHOWN_CLIENT_SETTINGS) {
      game.settings.settings.get(`wiretap.${key}`).config = false;
   }
}
