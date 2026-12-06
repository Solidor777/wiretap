import WiretapSidebarTab from '~/apps/WiretapSidebarTab.js';

/**
 * Foundry `setup` handler. Registers the Wiretap sidebar tab, which holds the terminal, for a GM user only. Foundry
 * sets `game.user` before this hook and builds the sidebar after it, so the tab check runs here, not at `init`.
 * @returns {void}
 */
export default function onceSetup() {
   // Only a GM gets the tab; `game.user` is null when no user is logged in.
   if (!game.user?.isGM) {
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
