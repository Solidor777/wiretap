import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { summarizeNeeds } from '~/bridge/approvals/needs.js';
import WriteApproval from '~/components/WriteApproval.svelte';

/**
 * Build a need record.
 * @param {string} area - The area key: `world`, `maps` or `compendiums`.
 * @param {string} action - The action key: `change` or `delete`.
 * @param {string} name - The document name.
 * @param {string | null} [container] - The Scene or pack, or null in the world.
 * @returns {object} The need record the summary reads.
 */
function need(area, action, name, container = null) {
   return {
      area,
      action,
      uuid: `Actor.${name}`,
      documentName: 'Actor',
      name,
      container,
   };
}

/**
 * Build an approval request over needs.
 * @param {object[]} needs - The needs to summarize.
 * @param {string | undefined} reason - The agent's reason.
 * @returns {object} The request the window renders.
 */
function makeRequest(needs, reason) {
   return {
      connection: undefined,
      keys: [],
      rows: summarizeNeeds(needs),
      reason,
      signal: undefined,
   };
}

describe('WriteApproval.svelte', () => {
   it('shows the reason as text, never as markup', () => {
      render(WriteApproval, {
         props: {
            request: makeRequest([need('world', 'change', 'A')], '<b>x</b>'),
            onanswer: vi.fn(),
         },
      });
      expect(screen.getByText('<b>x</b>')).toBeTruthy();
      expect(document.querySelector('b')).toBeNull();
   });

   it('lists each area and action with count, types, five names, the rest counted and the scene', () => {
      const names = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'];
      render(WriteApproval, {
         props: {
            request: makeRequest(
               [
                  ...names.map((name) => need('maps', 'delete', name, 'Scene.One')),
                  need('world', 'change', 'Solo'),
               ],
               'why',
            ),
            onanswer: vi.fn(),
         },
      });
      const maps = document.querySelector('[data-row="maps.delete"]');
      expect(maps.textContent).toContain('WIRETAP.WriteApproval.Areas.Maps');
      expect(maps.textContent).toContain('WIRETAP.WriteApproval.Actions.Delete');
      expect(maps.textContent).toContain('7');
      expect(maps.textContent).toContain('Actor');
      expect(maps.textContent).toContain('n1, n2, n3, n4, n5');
      expect(maps.textContent).not.toContain('n6');
      expect(maps.textContent).toContain('WIRETAP.WriteApproval.More');
      expect(maps.textContent).toContain('WIRETAP.WriteApproval.In');
      const world = document.querySelector('[data-row="world.change"]');
      expect(world.textContent).toContain('WIRETAP.WriteApproval.Areas.World');
      expect(world.textContent).toContain('Solo');
      expect(world.textContent).not.toContain('WIRETAP.WriteApproval.More');
      expect(world.textContent).not.toContain('WIRETAP.WriteApproval.In');
   });

   it('answers once, turn or deny from its three buttons, in that order', async () => {
      const onanswer = vi.fn();
      render(WriteApproval, {
         props: {
            request: makeRequest([need('world', 'change', 'A')], 'why'),
            onanswer,
         },
      });
      const buttons = screen.getAllByRole('button');
      expect(buttons.map((button) => button.textContent.trim())).toEqual([
         'WIRETAP.WriteApproval.ApproveOnce',
         'WIRETAP.WriteApproval.ApproveTurn',
         'WIRETAP.WriteApproval.Deny',
      ]);
      for (const button of buttons) {
         await fireEvent.click(button);
      }
      expect(onanswer.mock.calls).toEqual([['once'], ['turn'], ['deny']]);
   });

   it('says when the agent gave no reason', () => {
      render(WriteApproval, {
         props: {
            request: makeRequest([need('world', 'change', 'A')], undefined),
            onanswer: vi.fn(),
         },
      });
      expect(screen.getByText('WIRETAP.WriteApproval.NoReason')).toBeTruthy();
   });
});
