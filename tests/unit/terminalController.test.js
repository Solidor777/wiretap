import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { terminalController } from '~/components/terminalController.js';

/**
 * Build a fake xterm terminal whose getSelection returns the current selection, or the whole buffer after
 * selectAll() has been called.
 * @param {string} selection - The text returned by getSelection before selectAll.
 * @returns {object} A fake terminal with sp-able clear/selection methods.
 */
function makeFakeTerm(selection = '') {
   return {
      _selection: selection,
      _all: 'full buffer',
      selectedAll: false,
      cleared: false,
      clear() {
         this.cleared = true;
      },
      getSelection() {
         return this.selectedAll ? this._all : this._selection;
      },
      selectAll() {
         this.selectedAll = true;
      },
      clearSelection() {
         this.selectedAll = false;
      },
   };
}

describe('terminalController', () => {
   beforeEach(() => {
      terminalController.term = null;
      vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
   });

   afterEach(() => {
      vi.unstubAllGlobals();
   });

   it('clear() clears the active terminal', () => {
      const term = makeFakeTerm();
      terminalController.term = term;
      terminalController.clear();
      expect(term.cleared).toBe(true);
   });

   describe('paste()', () => {
      /** The one block Claude must receive for the text a\nb: the markers, a carriage return for the line break. */
      const MARKED_BLOCK = '\x1b[200~a\rb\x1b[201~';

      /**
       * Build a real xterm terminal that records what it sends to the PTY.
       * @param {boolean} sawSwitch - Whether the terminal saw the program switch bracketed paste on.
       * @returns {Promise<{ term: Terminal, sent: string[] }>} The terminal and the data it sent.
       */
      async function makeTerm(sawSwitch) {
         const term = new Terminal();
         term.open(document.body.appendChild(document.createElement('div')));
         const sent = [];
         term.onData((data) => sent.push(data));
         if (sawSwitch) {
            await new Promise((resolve) => term.write('\x1b[?2004h', resolve));
         }
         terminalController.term = term;
         return { term, sent };
      }

      it('sends one marked block in a terminal that never saw the switch', async () => {
         const { sent } = await makeTerm(false);
         terminalController.paste('a\nb');
         expect(sent.join('')).toBe(MARKED_BLOCK);
      });

      it('sends the same one marked block in a terminal that saw the switch', async () => {
         const { sent } = await makeTerm(true);
         terminalController.paste('a\nb');
         expect(sent.join('')).toBe(MARKED_BLOCK);
      });

      it('focuses the terminal afterwards', async () => {
         const { term } = await makeTerm(false);
         const focus = vi.spyOn(term, 'focus');
         terminalController.paste('a');
         expect(focus).toHaveBeenCalledTimes(1);
      });
   });

   it('clear() is a no-op when no terminal is registered', () => {
      terminalController.term = null;
      expect(() => terminalController.clear()).not.toThrow();
   });

   it('copy() writes the current selection to the clipboard', async () => {
      terminalController.term = makeFakeTerm('selected text');
      await terminalController.copy();
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('selected text');
   });

   it('copy() falls back to the whole buffer when nothing is selected', async () => {
      terminalController.term = makeFakeTerm('');
      await terminalController.copy();
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('full buffer');
   });
});
