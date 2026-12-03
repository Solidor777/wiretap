import { screen, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WriteApprovalApp, { openWriteApproval } from '~/apps/WriteApprovalApp.js';

/**
 * Build an approval request for one change.
 * @returns {object} A request the window renders.
 */
function makeRequest() {
   return {
      connection: undefined,
      keys: ['world.change'],
      rows: [
         {
            area: 'world',
            action: 'change',
            count: 1,
            types: ['Actor'],
            names: ['A'],
            more: 0,
            containers: [],
         },
      ],
      reason: 'why',
      signal: undefined,
   };
}

afterEach(() => {
   document.body.replaceChildren();
});

describe('WriteApprovalApp', () => {
   it('answers deny with cause closed when closed without an answer', async () => {
      const onAnswer = vi.fn();
      const app = new WriteApprovalApp({
         request: makeRequest(),
         onAnswer,
      });
      await app.render({ force: true });
      app._onClose({});
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith('deny', 'closed');
   });

   it('answers once and does not answer again when it then closes', async () => {
      const onAnswer = vi.fn();
      const app = new WriteApprovalApp({
         request: makeRequest(),
         onAnswer,
      });
      await app.render({ force: true });
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.WriteApproval.ApproveOnce' }));
      app._onClose({});
      expect(onAnswer).toHaveBeenCalledTimes(1);
      expect(onAnswer).toHaveBeenCalledWith('once');
   });

   it('closes without answering when the queue closes the window', async () => {
      const onAnswer = vi.fn();
      const handle = openWriteApproval(makeRequest(), onAnswer);
      await vi.waitFor(() => {
         expect(document.querySelector('.wiretap-approval')).not.toBeNull();
      });
      handle.close();
      await vi.waitFor(() => {
         expect(document.querySelector('.wiretap-approval')).toBeNull();
      });
      expect(onAnswer).not.toHaveBeenCalled();
   });
});
