<script>
   import { captureState, allowCapture, stopCapture } from '~/bridge/inspect/capture.svelte.js';

   /** @type {Record<string, string>} The lang key of the status line for each capture status. */
   const STATUS_KEYS = {
      off: 'WIRETAP.Capture.Status.Off',
      on: 'WIRETAP.Capture.Status.On',
      cancelled: 'WIRETAP.Capture.Status.Cancelled',
      unavailable: 'WIRETAP.Capture.Status.Unavailable',
   };

   /** @type {{ announces: boolean }} Whether a screen reader reads a status change from this panel. */
   let { announces } = $props();

   /**
    * Start or stop sharing, depending on the current status.
    * @returns {void}
    */
   function toggle() {
      if (captureState.status === 'on') {
         stopCapture();
      } else {
         void allowCapture();
      }
   }
</script>

<div class="wiretap__capture">
   <button
      type="button"
      class="wiretap__capture-toggle"
      disabled={captureState.status === 'unavailable'}
      onclick={toggle}
   >
      {captureState.status === 'on'
         ? game.i18n.localize('WIRETAP.Capture.Stop')
         : game.i18n.localize('WIRETAP.Capture.Allow')}
   </button>
   <span
      class="wiretap__capture-status"
      data-status={captureState.status}
      role={announces ? 'status' : undefined}
      aria-live={announces ? 'polite' : undefined}
   >
      {game.i18n.localize(STATUS_KEYS[captureState.status])}
   </span>
</div>

<style lang="scss">
   .wiretap {
      &__capture {
         display: flex;
         align-items: center;
         gap: $wiretap-padding;
         padding: 4px $wiretap-padding;
      }

      &__capture-toggle {
         flex: 0 0 auto;
         border: 1px solid $wiretap-accent;

         &:disabled {
            opacity: 0.4;
         }
      }

      &__capture-status {
         font-size: 12px;
      }
   }
</style>
