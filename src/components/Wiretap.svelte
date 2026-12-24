<script>
   import { onMount } from 'svelte';
   import { connection } from '~/bridge/TerminalConnection.svelte.js';
   import { popoutState } from '~/bridge/popoutState.svelte.js';
   import TerminalView from '~/components/TerminalView.svelte';
   import SidecarOffline from '~/components/SidecarOffline.svelte';
   import TerminalToolbar from '~/components/TerminalToolbar.svelte';
   import ClaudeToolbar from '~/components/ClaudeToolbar.svelte';
   import ClaudePanel from '~/components/ClaudePanel.svelte';
   import CaptureControl from '~/components/CaptureControl.svelte';

   /** @type {Record<string, string>} The lang key of the connection badge for each connection status. */
   const STATUS_KEYS = {
      connecting: 'WIRETAP.Connection.Connecting',
      connected: 'WIRETAP.Connection.Connected',
      disconnected: 'WIRETAP.Connection.Disconnected',
   };

   /** @type {{ foundryApp: { isPopout?: boolean } }} */
   let { foundryApp } = $props();

   // Announce the pop-out's presence so the docked tab yields the single live terminal to it.
   onMount(() => {
      if (!foundryApp.isPopout) {
         return undefined;
      }
      popoutState.open = true;
      return () => {
         popoutState.open = false;
      };
   });

   // The pop-out always shows the terminal; the docked tab shows it only when no pop-out is open. Only the panel that
   // shows the terminal announces a connection or capture change, so a screen reader reads it once while both are open.
   const showTerminal = $derived(foundryApp.isPopout || !popoutState.open);

   /**
    * Toggle the terminal: launch the configured command in the configured folder if idle, otherwise close it.
    * @returns {void}
    */
   function toggle() {
      if (connection.running) {
         connection.close();
      } else {
         connection.launch(
            game.settings.get('wiretap', 'terminalCommand'),
            game.settings.get('wiretap', 'terminalCwd'),
         );
      }
   }
</script>

<section class="wiretap">
   <header class="wiretap__header">
      <i class="fa-solid fa-user-secret"></i>
      <h2>{game.i18n.localize('WIRETAP.Title')}</h2>
      <span
         class="wiretap__status"
         data-status={connection.status}
         role={showTerminal ? 'status' : undefined}
         aria-live={showTerminal ? 'polite' : undefined}
      >
         {game.i18n.localize(STATUS_KEYS[connection.status])}
      </span>
      <button
         type="button"
         class="wiretap__toggle"
         disabled={connection.status !== 'connected'}
         onclick={toggle}
      >
         {connection.running ? game.i18n.localize('WIRETAP.Close') : game.i18n.localize('WIRETAP.Launch')}
      </button>
   </header>

   <CaptureControl announces={showTerminal} />

   {#if !showTerminal}
      <p class="wiretap__popped-out">{game.i18n.localize('WIRETAP.PoppedOut')}</p>
   {:else if connection.status === 'connected'}
      <TerminalToolbar />
      {#if connection.claude}
         <ClaudeToolbar />
         <ClaudePanel />
      {/if}
      <TerminalView />
   {:else}
      <SidecarOffline />
   {/if}
</section>

<style lang="scss">
   .wiretap {
      display: flex;
      flex-direction: column;
      height: 100%;

      &__header {
         display: flex;
         align-items: center;
         gap: $wiretap-padding;

         i {
            color: $wiretap-accent;
         }
      }

      &__status {
         margin-left: auto;
         font-size: 12px;
      }

      &__toggle {
         border: 1px solid $wiretap-accent;
      }

      &__popped-out {
         flex: 1;
         display: flex;
         align-items: center;
         justify-content: center;
         opacity: 0.7;
      }
   }
</style>
