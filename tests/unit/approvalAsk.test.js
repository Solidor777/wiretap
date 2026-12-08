import { describe, it, expect } from 'vitest';
import {
   APPROVAL_ANSWERS,
   APPROVAL_ASK_CAUSES,
   APPROVAL_DETAIL_MAX_BYTES,
   APPROVAL_REASON_MAX_BYTES,
   APPROVAL_ROWS_MAX,
   REQUEST_ID_MAX_CHARS,
   SUMMARY_CONTAINERS_MAX,
   SUMMARY_NAMES_MAX,
   SUMMARY_TEXT_MAX_BYTES,
   SUMMARY_TYPES_MAX,
   sanitizeApprovalAsk,
} from '../../shared/approvalAsk.js';
import { utf8Bytes } from '../../shared/utf8.js';

/** @type {string} A valid connection key. */
const KEY = 'A'.repeat(22);

/** @type {string} Text planted in refused payloads; a refusal must never quote it. */
const SECRET = 'MOCK_SECRET';

/**
 * Build a valid summary row.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {object} A summary row whose fields are all valid unless overridden.
 */
function row(overrides = {}) {
   return {
      area: 'world',
      action: 'change',
      count: 2,
      types: ['Actor'],
      names: [
         'MOCK_A',
         'MOCK_B',
      ],
      more: 0,
      containers: [],
      ...overrides,
   };
}

/**
 * Build a valid ask whose reason holds the planted text.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {object} The ask payload.
 */
function ask(overrides = {}) {
   return {
      requestId: 'r-1',
      connection: KEY,
      rows: [row()],
      reason: SECRET,
      ...overrides,
   };
}

/**
 * Assert that a payload is refused and that the refusal does not quote the planted text.
 * @param {unknown} payload - The payload to sanitize.
 * @returns {void}
 */
function expectRefused(payload) {
   /** @type {object} The sanitizer's outcome. */
   const outcome = sanitizeApprovalAsk(payload);
   expect(outcome.ok).toBe(false);
   expect(typeof outcome.reason).toBe('string');
   expect(JSON.stringify(outcome)).not.toContain(SECRET);
}

describe('approval ask limits', () => {
   it('holds the summary and ask limits', () => {
      expect(SUMMARY_NAMES_MAX).toBe(5);
      expect(SUMMARY_CONTAINERS_MAX).toBe(3);
      expect(SUMMARY_TEXT_MAX_BYTES).toBe(64);
      expect(SUMMARY_TYPES_MAX).toBe(64);
      expect(APPROVAL_ROWS_MAX).toBe(6);
      expect(REQUEST_ID_MAX_CHARS).toBe(64);
      expect(APPROVAL_REASON_MAX_BYTES).toBe(1500);
   });

   it('lists the answers and causes, frozen', () => {
      expect(APPROVAL_ANSWERS).toEqual([
         'once',
         'turn',
         'deny',
      ]);
      expect(APPROVAL_ASK_CAUSES).toEqual([
         'denied',
         'cancelled',
         'timeout',
         'unsupported',
      ]);
      expect(Object.isFrozen(APPROVAL_ANSWERS)).toBe(true);
      expect(Object.isFrozen(APPROVAL_ASK_CAUSES)).toBe(true);
   });
});

describe('sanitizeApprovalAsk', () => {
   it('accepts a well-formed ask and cleans its text', () => {
      /** @type {object} The sanitizer's outcome. */
      const outcome = sanitizeApprovalAsk({
         requestId: 'r-1',
         connection: KEY,
         rows: [row({ names: ['MOCK\nA'] })],
         reason: 'MOCK_REASON\nline two',
         extra: 'dropped',
      });
      expect(outcome.ok).toBe(true);
      expect(outcome.ask.reason).toBe('MOCK_REASON line two');
      expect(outcome.ask.rows[0].names).toEqual(['MOCK A']);
      expect(Object.keys(outcome.ask).sort()).toEqual([
         'connection',
         'reason',
         'requestId',
         'rows',
      ]);
   });

   it('keeps only the listed fields of a row', () => {
      /** @type {object} The sanitizer's outcome. */
      const outcome = sanitizeApprovalAsk(ask({ rows: [row({ extra: 'dropped' })] }));
      expect(outcome.ok).toBe(true);
      expect(outcome.ask.rows[0]).toEqual({
         area: 'world',
         action: 'change',
         count: 2,
         types: ['Actor'],
         names: [
            'MOCK_A',
            'MOCK_B',
         ],
         more: 0,
         containers: [],
      });
   });

   it('accepts an ask without a reason', () => {
      /** @type {object} The sanitizer's outcome. */
      const outcome = sanitizeApprovalAsk(ask({ reason: undefined }));
      expect(outcome.ok).toBe(true);
      expect(outcome.ask.reason).toBeUndefined();
   });

   it('cuts a name to 64 bytes', () => {
      /** @type {string} A name of 200 bytes. */
      const name = 'é'.repeat(100);
      /** @type {object} The sanitizer's outcome. */
      const outcome = sanitizeApprovalAsk(ask({ rows: [row({ names: [name] })] }));
      expect(outcome.ok).toBe(true);
      expect(utf8Bytes(outcome.ask.rows[0].names[0])).toBeLessThanOrEqual(64);
   });

   it('refuses a payload that is not an object', () => {
      expectRefused(SECRET);
      expectRefused([ask()]);
      expectRefused(null);
   });

   it('refuses a requestId that is empty or longer than 64 characters', () => {
      expectRefused(ask({ requestId: '' }));
      expectRefused(ask({ requestId: SECRET.padEnd(65, 'x') }));
   });

   it('refuses a connection that is not a connection key', () => {
      expectRefused(ask({ connection: SECRET }));
   });

   it('refuses no rows and more than six rows', () => {
      expectRefused(ask({ rows: [] }));
      expectRefused(ask({ rows: Array.from({ length: 7 }, () => row()) }));
   });

   it('refuses an unknown area or action', () => {
      expectRefused(ask({ rows: [row({ area: SECRET })] }));
      expectRefused(ask({ rows: [row({ action: 'create' })] }));
   });

   it('refuses a count below one or not an integer, and a negative more', () => {
      expectRefused(ask({ rows: [row({ count: 0 })] }));
      expectRefused(ask({ rows: [row({ count: 1.5 })] }));
      expectRefused(ask({ rows: [row({ more: -1 })] }));
   });

   it('refuses too many names, containers or types', () => {
      expectRefused(ask({ rows: [row({ names: Array.from({ length: 6 }, () => SECRET) })] }));
      expectRefused(ask({ rows: [row({ containers: Array.from({ length: 4 }, () => SECRET) })] }));
      expectRefused(ask({ rows: [row({ types: Array.from({ length: 65 }, () => SECRET) })] }));
   });

   it('refuses a name that is not a string', () => {
      expectRefused(ask({ rows: [row({ names: [5] })] }));
   });

   it('refuses a reason longer than 500 characters or not a string', () => {
      expectRefused(ask({ reason: SECRET.padEnd(501, 'x') }));
      expectRefused(ask({ reason: 5 }));
   });

   it('keeps a detail of at most 500 characters, cleaned', () => {
      expect(APPROVAL_DETAIL_MAX_BYTES).toBe(1500);
      /** @type {object} The sanitizer's outcome for a detail with a line break. */
      const cleaned = sanitizeApprovalAsk(ask({ detail: 'update_matching: 3 Item documents\nchanges: price' }));
      expect(cleaned.ok).toBe(true);
      expect(cleaned.ask.detail).toBe('update_matching: 3 Item documents changes: price');
      /** @type {object} The sanitizer's outcome for a detail of 500 three-byte characters. */
      const long = sanitizeApprovalAsk(ask({ detail: '€'.repeat(500) }));
      expect(long.ok).toBe(true);
      expect(utf8Bytes(long.ask.detail)).toBeLessThanOrEqual(1500);
      expect(long.ask.detail.startsWith('€')).toBe(true);
   });

   it('refuses a detail that is not a string of at most 500 characters', () => {
      expect(sanitizeApprovalAsk(ask({ detail: 'x'.repeat(501) }))).toEqual({
         ok: false,
         reason: 'the detail is not a string of at most 500 characters',
      });
      expect(sanitizeApprovalAsk(ask({ detail: 5 }))).toEqual({
         ok: false,
         reason: 'the detail is not a string of at most 500 characters',
      });
   });
});
