import { readFileSync } from 'node:fs';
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
 * @param {string} [detail] - The tool's detail line; the request has no `detail` field when it is not given.
 * @returns {object} The request the window renders.
 */
function makeRequest(needs, reason, detail) {
   /** @type {object} The request the window renders. */
   const request = {
      connection: undefined,
      keys: [],
      rows: summarizeNeeds(needs),
      reason,
      signal: undefined,
   };
   if (detail !== undefined) {
      request.detail = detail;
   }
   return request;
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

   it('shows the detail as plain text, never as markup', () => {
      render(WriteApproval, {
         props: {
            request: makeRequest([need('world', 'change', 'A')], 'why', 'edit_tokens: 3 tokens; changes: <b>move</b>'),
            onanswer: vi.fn(),
         },
      });
      /** @type {HTMLElement} The detail paragraph. */
      const detail = document.querySelector('.wiretap-approval__detail');
      expect(detail.tagName).toBe('P');
      expect(detail.textContent).toBe('edit_tokens: 3 tokens; changes: <b>move</b>');
      expect(document.querySelector('.wiretap-approval__detail b')).toBeNull();
      /** @type {HTMLElement} The reason paragraph. */
      const reason = document.querySelector('.wiretap-approval__reason');
      expect(detail.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
   });

   it('shows a long detail whole, in a scroll box apart from the buttons', () => {
      /** @type {string} A detail of 5,000 characters. */
      const long = `update_matching: 9 Item documents; changes: ${'x'.repeat(4955)}`;
      render(WriteApproval, {
         props: {
            request: makeRequest([need('world', 'change', 'A')], 'why', long),
            onanswer: vi.fn(),
         },
      });
      /** @type {HTMLElement} The detail box. */
      const detail = document.querySelector('.wiretap-approval__detail');
      expect(detail.textContent).toBe(long);
      for (const button of screen.getAllByRole('button')) {
         expect(detail.contains(button)).toBe(false);
         expect(document.querySelector('.wiretap-approval__body').contains(button)).toBe(false);
      }
   });

   it('styles the detail box with a fixed maximum height that scrolls inside itself', () => {
      /** @type {string} The component source. */
      const source = readFileSync('src/components/WriteApproval.svelte', 'utf8');
      /** @type {string} The body of the detail box's own rule. */
      const rule = /&__detail \{([^}]*)\}/.exec(source)?.[1] ?? '';
      expect(rule).toMatch(/max-height:\s*[0-9]+px;/);
      expect(rule).toMatch(/overflow-y:\s*auto;/);
   });

   it('shows no detail paragraph when the request has none', () => {
      render(WriteApproval, {
         props: {
            request: makeRequest([need('world', 'change', 'A')], 'why'),
            onanswer: vi.fn(),
         },
      });
      expect(document.querySelector('.wiretap-approval__detail')).toBeNull();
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
