import { render, screen, fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WriteLog from '~/components/WriteLog.svelte';

/**
 * @typedef {object} WriteLogEntry
 * @property {string} time - ISO 8601 time of the call.
 * @property {string} tool - The tool name.
 * @property {'human' | 'agent' | null} endpoint - The endpoint kind that ran the call.
 * @property {string | null} session - The MCP session id.
 * @property {string[]} uuids - The uuids the call touched.
 * @property {number} uuidCount - How many uuids the call touched in all.
 * @property {string[]} paths - The changed paths.
 * @property {number} pathCount - How many paths changed in all.
 * @property {string} code - `OK` or the error code that ended the call.
 */

/**
 * Build a write log entry.
 * @param {string} time - ISO 8601 time of the call.
 * @param {string} tool - The tool name.
 * @param {string[]} uuids - The uuids the call touched.
 * @param {string[]} [paths] - The changed paths.
 * @param {string} [code] - The outcome code.
 * @returns {WriteLogEntry} The entry the window lists.
 */
function entry(time, tool, uuids, paths = [], code = 'OK') {
   return {
      time,
      tool,
      endpoint: 'human',
      session: 'MOCKSESSION01',
      uuids,
      uuidCount: uuids.length,
      paths,
      pathCount: paths.length,
      code,
   };
}

/**
 * Whether the window shows a time, as its ISO text or as a `<time>` element carrying it.
 * @param {string} iso - The ISO 8601 time.
 * @returns {boolean} True when the time is shown.
 */
function showsTime(iso) {
   return document.body.textContent.includes(iso) || document.querySelector(`time[datetime="${iso}"]`) !== null;
}

/**
 * Wait until every pending promise callback has run, so a read the component awaits has settled.
 * @returns {Promise<void>} Resolves after the microtask queue drains.
 */
async function settle() {
   await new Promise((resolve) => {
      setTimeout(resolve, 0);
   });
}

afterEach(() => {
   document.body.replaceChildren();
});

describe('WriteLog.svelte', () => {
   it('lists the entries in the order read returns them, with time, tool, code and paths', async () => {
      /** @type {WriteLogEntry[]} The entries, newest first as the sidecar returns them. */
      const entries = [
         entry('2026-12-05T10:00:02.000Z', 'update_documents', ['Actor.MOCKACTOR0000001'], [
            'system.mockHp',
            'system.mockMp',
         ]),
         entry('2026-12-05T10:00:01.000Z', 'delete_documents', ['Actor.MOCKACTOR0000002'], [], 'GATE_DENIED'),
      ];
      /** @type {import('vitest').Mock} The read callback. */
      const read = vi.fn(async () => ({ entries }));
      render(WriteLog, {
         props: {
            read,
            openUuid: vi.fn(),
         },
      });
      await settle();
      /** @type {string} The rendered text. */
      const text = document.body.textContent;
      expect(text.indexOf('update_documents')).toBeGreaterThanOrEqual(0);
      expect(text.indexOf('update_documents')).toBeLessThan(text.indexOf('delete_documents'));
      expect(showsTime('2026-12-05T10:00:02.000Z')).toBe(true);
      expect(showsTime('2026-12-05T10:00:01.000Z')).toBe(true);
      expect(text).toContain('OK');
      expect(text).toContain('GATE_DENIED');
      expect(text).toContain('system.mockHp');
      expect(text).toContain('system.mockMp');
      expect(read).toHaveBeenCalledTimes(1);
   });

   it('renders each uuid as a link that calls openUuid', async () => {
      /** @type {import('vitest').Mock} The open callback. */
      const openUuid = vi.fn();
      render(WriteLog, {
         props: {
            read: vi.fn(async () => ({
               entries: [
                  entry('2026-12-05T10:00:02.000Z', 'create_documents', [
                     'Actor.MOCKACTOR0000002',
                     'Actor.MOCKACTOR0000001',
                  ]),
               ],
            })),
            openUuid,
         },
      });
      await settle();
      await fireEvent.click(screen.getByText('Actor.MOCKACTOR0000002'));
      await fireEvent.click(screen.getByText('Actor.MOCKACTOR0000001'));
      expect(openUuid.mock.calls).toEqual([
         ['Actor.MOCKACTOR0000002'],
         ['Actor.MOCKACTOR0000001'],
      ]);
   });

   it('reads again with { tool, uuid } when a filter is applied', async () => {
      /** @type {import('vitest').Mock} The read callback. */
      const read = vi.fn(async () => ({ entries: [] }));
      render(WriteLog, {
         props: {
            read,
            openUuid: vi.fn(),
         },
      });
      await settle();
      /** @type {HTMLInputElement} The tool filter field. */
      const toolField = screen.getByLabelText('WIRETAP.WriteLog.FilterTool');
      /** @type {HTMLInputElement} The document filter field. */
      const uuidField = screen.getByLabelText('WIRETAP.WriteLog.FilterDocument');
      await fireEvent.input(toolField, { target: { value: 'update_documents' } });
      await fireEvent.input(uuidField, { target: { value: 'Actor.MOCKACTOR0000001' } });
      await fireEvent.keyDown(uuidField, { key: 'Enter' });
      await settle();
      /** @type {object} The query of the last read. */
      const query = read.mock.calls.at(-1)[0];
      expect(query).toMatchObject({
         tool: 'update_documents',
         uuid: 'Actor.MOCKACTOR0000001',
      });
      expect(query.cursor).toBeUndefined();
   });

   it('Load more reads with nextCursor and appends the entries', async () => {
      /** @type {import('vitest').Mock} The read callback: a first page with a cursor, then a last page. */
      const read = vi.fn()
         .mockResolvedValueOnce({
            entries: [entry('2026-12-05T10:00:02.000Z', 'update_documents', ['Actor.MOCKACTOR0000001'])],
            nextCursor: 'MOCKCURSOR',
         })
         .mockResolvedValueOnce({
            entries: [entry('2026-12-05T10:00:01.000Z', 'delete_documents', ['Actor.MOCKACTOR0000002'])],
         });
      render(WriteLog, {
         props: {
            read,
            openUuid: vi.fn(),
         },
      });
      await settle();
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.WriteLog.LoadMore' }));
      await settle();
      expect(read).toHaveBeenCalledTimes(2);
      expect(read.mock.calls[1][0]).toMatchObject({ cursor: 'MOCKCURSOR' });
      /** @type {string} The rendered text. */
      const text = document.body.textContent;
      expect(text).toContain('Actor.MOCKACTOR0000001');
      expect(text).toContain('Actor.MOCKACTOR0000002');
      expect(text.indexOf('Actor.MOCKACTOR0000001')).toBeLessThan(text.indexOf('Actor.MOCKACTOR0000002'));
   });

   it('shows the not-connected text when read rejects with NOT_CONNECTED', async () => {
      render(WriteLog, {
         props: {
            read: vi.fn(async () => {
               throw Object.assign(new Error('not connected'), { code: 'NOT_CONNECTED' });
            }),
            openUuid: vi.fn(),
         },
      });
      await settle();
      expect(screen.getByText('WIRETAP.WriteLog.NotConnected')).toBeTruthy();
   });
});
