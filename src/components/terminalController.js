/**
 * Holds the active xterm terminal instance so toolbar controls (Clear, Copy) can act on whichever terminal
 * view is currently mounted. Pop-out-takeover guarantees only one terminal view is mounted at a time, so at
 * most one terminal is registered. Exported as a shared singleton.
 */
class TerminalController {

   /**
    * The active xterm Terminal, or null when no terminal view is mounted.
    * @type {object | null}
    */
   term = null;

   /**
    * Clear the on-screen terminal display. The server scrollback is untouched.
    * @returns {void}
    */
   clear() {
      this.term?.clear();
   }

   /**
    * Paste text into the terminal as one bracketed paste, so a text of several lines does not send itself, then focus
    * the terminal so Enter sends it. The xterm terminal brackets a paste only after it has seen the program switch
    * bracketed paste on, and a terminal view built after a reload, a reconnect or a pop-out may have missed that switch
    * in a trimmed replay. The saved prompts row exists only for claude, which reads brackets, so the markers are sent
    * here when xterm would leave them out. Line breaks go as carriage returns, as xterm's own paste sends them.
    * @param {string} text - The text to paste.
    * @returns {void}
    */
   paste(text) {
      /** @type {object | null} The terminal to paste into. */
      const term = this.term;
      if (!term) {
         return;
      }
      if (term.modes.bracketedPasteMode) {
         term.paste(text);
      } else {
         term.input(`\x1b[200~${text.replace(/\r?\n/g, '\r')}\x1b[201~`);
      }
      term.focus();
   }

   /**
    * Copy the current selection to the clipboard, or the whole buffer when nothing is selected.
    * @returns {Promise<void>} Resolves once the copy attempt completes.
    */
   async copy() {
      const term = this.term;
      if (!term) {
         return;
      }
      let text = term.getSelection();
      if (!text) {
         term.selectAll();
         text = term.getSelection();
         term.clearSelection();
      }
      if (!text) {
         return;
      }
      try {
         await navigator.clipboard.writeText(text);
         ui.notifications?.info(game.i18n.localize('WIRETAP.Copied'));
      } catch {
         ui.notifications?.warn(game.i18n.localize('WIRETAP.CopyFailed'));
      }
   }
}

/**
 * Shared singleton: the terminal view registers its term here; the toolbar acts on it.
 * @type {TerminalController}
 */
export const terminalController = new TerminalController();
