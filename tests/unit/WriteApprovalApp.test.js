import { screen, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WriteApprovalApp, { openWriteApproval } from '~/apps/WriteApprovalApp.js';
import { approvalService } from '~/bridge/approvals/approvalService.js';
import { approveWrite, createCallApproval } from '~/bridge/approvals/callApproval.js';
import { needOf } from '~/bridge/approvals/needs.js';

/**
 * The hidden characters agent text may hold: every Unicode format character (category Cf) in U+00AD, U+061C,
 * U+200B-U+200F, U+202A-U+202E, U+2060-U+2069 (U+2065 is unassigned, so not Cf) and U+FEFF, and the line and
 * paragraph separators U+2028 and U+2029.
 * @type {number[]}
 */
const HIDDEN_CODES = [
   0x00ad,
   0x061c,
   0x200b,
   0x200c,
   0x200d,
   0x200e,
   0x200f,
   0x202a,
   0x202b,
   0x202c,
   0x202d,
   0x202e,
   0x2060,
   0x2061,
   0x2062,
   0x2063,
   0x2064,
   0x2066,
   0x2067,
   0x2068,
   0x2069,
   0xfeff,
   0x2028,
   0x2029,
];

/** @type {RegExp} Matches any one of the hidden characters; not global, so a test keeps no position. */
const ANY_HIDDEN = new RegExp(`[${String.fromCharCode(...HIDDEN_CODES)}]`);

/**
 * Write a character as the visible escape the reader is shown: a backslash, `u` and four lower-case hex digits.
 * @param {number} code - The character's code.
 * @returns {string} The escape, for example `\u202e`.
 */
function escapeOf(code) {
   return `\\u${code.toString(16).padStart(4, '0')}`;
}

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
   vi.restoreAllMocks();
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

describe('the approval window of a write call', () => {
   it('shows each hidden character of the reason, detail, names and scene as its \\uXXXX escape', async () => {
      // The test mock of format returns only the key; this one also shows the values, so the scene names are visible.
      vi.spyOn(game.i18n, 'format').mockImplementation((key, data) => `${key} ${Object.values(data).join(' ')}`);
      for (const code of HIDDEN_CODES) {
         /** @type {string} The hidden character of this round. */
         const character = String.fromCharCode(code);
         /** @type {string} How the window must show the character. */
         const shown = escapeOf(code);
         /** @type {object} A scene whose name holds the character. */
         const scene = {
            documentName: 'Scene',
            name: `MOCK_${character}_scene`,
         };
         /** @type {object} A wall of that scene whose name holds the character. */
         const wall = {
            documentName: 'Wall',
            id: 'WALL0000000MOCK1',
            uuid: 'Scene.SCENE000000MOCK1.Wall.WALL0000000MOCK1',
            name: `MOCK_${character}_wall`,
            parent: scene,
         };
         /** @type {Promise<string>} The write's plan, settled once the GM answers. */
         const planned = approveWrite(
            createCallApproval({
               connection: undefined,
               requestId: 'MOCK_request',
               signal: undefined,
               service: approvalService,
            }),
            {
               dryRun: false,
               reason: `MOCK_${character}_reason`,
               detail: `MOCK_${character}_detail`,
            },
            async (needs) => {
               needs.add(needOf(wall, 'maps', 'delete'));
               return 'plan';
            },
         );
         await vi.waitFor(() => {
            expect(document.querySelector('.wiretap-approval')).not.toBeNull();
         });
         /** @type {HTMLElement} The window's content. */
         const section = document.querySelector('.wiretap-approval');
         expect(section.querySelector('.wiretap-approval__reason').textContent, shown).toBe(`MOCK_${shown}_reason`);
         expect(section.querySelector('.wiretap-approval__detail').textContent, shown).toBe(`MOCK_${shown}_detail`);
         expect(section.querySelector('.wiretap-approval__names').textContent, shown).toContain(`MOCK_${shown}_wall`);
         expect(section.querySelector('.wiretap-approval__containers').textContent, shown)
            .toContain(`MOCK_${shown}_scene`);
         expect(section.textContent, shown).not.toMatch(ANY_HIDDEN);
         await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.WriteApproval.ApproveOnce' }));
         expect(await planned).toBe('plan');
         await vi.waitFor(() => {
            expect(document.querySelector('.wiretap-approval')).toBeNull();
         });
      }
   });
});
