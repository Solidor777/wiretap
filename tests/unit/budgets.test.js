// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { BUDGETS, BUDGET_SEVERITY, getBudget } from '../../shared/budgets.js';

/**
 * Every context budget with its expected value, unit and severity. Written out independently of the module so a
 * changed number fails here and has to be changed deliberately.
 * @type {Array<[string, number, string, string]>}
 */
const EXPECTED = [
   [
      'CORE_TOOL_NAME_MAX_CHARS',
      32,
      'chars',
      'hard',
   ],
   [
      'PLUGIN_TOOL_NAME_MAX_CHARS',
      50,
      'chars',
      'hard',
   ],
   [
      'SCRIPT_VERSION_MAX_CHARS',
      32,
      'chars',
      'warn',
   ],
   [
      'DEFINITION_MAX_BYTES',
      800,
      'bytes',
      'warn',
   ],
   [
      'DESCRIPTION_TARGET_CHARS',
      160,
      'chars',
      'warn',
   ],
   [
      'DESCRIPTION_MAX_CHARS',
      240,
      'chars',
      'warn',
   ],
   [
      'INSTRUCTIONS_MAX_CHARS',
      600,
      'chars',
      'hard',
   ],
   [
      'MCP_SESSIONS_MAX',
      32,
      'count',
      'warn',
   ],
   [
      'MCP_BODY_MAX_BYTES',
      1_048_576,
      'bytes',
      'hard',
   ],
   [
      'ACK_MAX_BYTES',
      256,
      'bytes',
      'hard',
   ],
   [
      'COMPACT_VIEW_MAX_BYTES',
      2000,
      'bytes',
      'hard',
   ],
   [
      'COMPACT_EMBEDDED_TUPLES_MAX',
      40,
      'count',
      'hard',
   ],
   [
      'DOCUMENT_TYPES_MAX_BYTES',
      3000,
      'bytes',
      'hard',
   ],
   [
      'DESCRIBE_SCHEMA_MAX_BYTES',
      8000,
      'bytes',
      'hard',
   ],
   [
      'PROJECTION_BYTES_PER_10_FIELDS',
      1000,
      'bytes',
      'warn',
   ],
   [
      'SEARCH_PAGE_MAX_BYTES',
      4000,
      'bytes',
      'hard',
   ],
   [
      'SEARCH_DEFAULT_LIMIT',
      20,
      'count',
      'hard',
   ],
   [
      'SEARCH_MAX_LIMIT',
      100,
      'count',
      'warn',
   ],
   [
      'SEARCH_SCAN_MAX',
      2000,
      'count',
      'hard',
   ],
   [
      'SEARCH_EXPORT_MAX',
      300,
      'count',
      'hard',
   ],
   [
      'SEARCH_BATCH_SIZE',
      25,
      'count',
      'hard',
   ],
   [
      'SEARCH_FIELD_PATH_MAX_BYTES',
      64,
      'bytes',
      'warn',
   ],
   [
      'SEARCH_INDEX_FIELDS_MAX',
      5,
      'count',
      'hard',
   ],
   [
      'SEARCH_INDEX_SEGMENTS_MAX',
      3,
      'count',
      'hard',
   ],
   [
      'ERROR_MAX_BYTES',
      512,
      'bytes',
      'hard',
   ],
   [
      'ERROR_MAX_FAILURES',
      10,
      'count',
      'hard',
   ],
   [
      'RESULT_HARD_CAP_DEFAULT_BYTES',
      8000,
      'bytes',
      'hard',
   ],
   [
      'RESULT_HARD_CAP_MAX_BYTES',
      16000,
      'bytes',
      'hard',
   ],
   [
      'SHEET_LAYOUT_MAX_BYTES',
      4000,
      'bytes',
      'hard',
   ],
   [
      'IMAGE_DEFAULT_MAX_PIXELS',
      480000,
      'pixels',
      'hard',
   ],
   [
      'IMAGE_MAX_SIDE_PIXELS',
      1280,
      'pixels',
      'warn',
   ],
   [
      'IMAGE_MAX_PER_RESULT',
      1,
      'count',
      'warn',
   ],
   [
      'IMAGE_DATA_MAX_BYTES',
      1000000,
      'chars',
      'warn',
   ],
   [
      'HANDLE_ENTRY_MAX_BYTES',
      8000000,
      'bytes',
      'hard',
   ],
   [
      'HANDLE_MAX_COUNT',
      1024,
      'count',
      'hard',
   ],
   [
      'LIVE_RECALIBRATION_MAX_RUNS',
      6,
      'count',
      'warn',
   ],
   [
      'PATHS_PER_CALL_MAX',
      20,
      'count',
      'warn',
   ],
   [
      'PATH_ERROR_MAX_BYTES',
      256,
      'bytes',
      'hard',
   ],
   [
      'PATH_BYTES_MAX',
      512,
      'bytes',
      'hard',
   ],
   [
      'PATH_SEGMENTS_MAX',
      16,
      'count',
      'hard',
   ],
   [
      'SCHEMA_ARRAY_ITEMS_MAX',
      1000,
      'count',
      'warn',
   ],
   [
      'REGISTRY_PUSHES_PER_SECOND_MAX',
      2,
      'count',
      'hard',
   ],
   [
      'SCRIPT_CONCURRENCY_MAX',
      8,
      'count',
      'hard',
   ],
   [
      'ACK_BATCH_MAX_BYTES',
      4000,
      'bytes',
      'hard',
   ],
   [
      'WRITE_DOCUMENTS_MAX',
      50,
      'count',
      'warn',
   ],
   [
      'WRITE_DATA_MAX_BYTES',
      200000,
      'bytes',
      'warn',
   ],
   [
      'SHEET_RESULT_MAX_BYTES',
      128,
      'bytes',
      'hard',
   ],
   [
      'ROLL_RESULT_MAX_BYTES',
      512,
      'bytes',
      'hard',
   ],
   [
      'DRAW_RESULT_MAX_BYTES',
      1000,
      'bytes',
      'hard',
   ],
   [
      'BACKUP_RESULT_MAX_BYTES',
      256,
      'bytes',
      'hard',
   ],
   [
      'BACKUP_LIST_MAX_BYTES',
      2000,
      'bytes',
      'hard',
   ],
   [
      'RESTORE_RESULT_MAX_BYTES',
      4000,
      'bytes',
      'hard',
   ],
   [
      'BACKUP_DELETE_MAX_BYTES',
      128,
      'bytes',
      'hard',
   ],
];

describe('getBudget', () => {
   it.each(EXPECTED)('%s is %d %s and %s', (name, value, unit, severity) => {
      expect(getBudget(name)).toEqual({
         name,
         value,
         unit,
         severity,
      });
   });

   it('covers exactly the expected budgets', () => {
      expect(Object.keys(BUDGETS).sort()).toEqual(EXPECTED.map(([name]) => name).sort());
   });

   it('has no tool count or total definition budget', () => {
      expect(Object.hasOwn(BUDGETS, 'ALWAYS_LISTED_TOOLS_MAX')).toBe(false);
      expect(Object.hasOwn(BUDGETS, 'ALL_DEFINITIONS_MAX_BYTES')).toBe(false);
      expect(() => getBudget('ALWAYS_LISTED_TOOLS_MAX')).toThrow('Unknown budget: ALWAYS_LISTED_TOOLS_MAX');
   });

   it('marks the five definition and size rules WARN and keeps MCP_BODY_MAX_BYTES HARD', () => {
      for (const name of [
         'DEFINITION_MAX_BYTES',
         'DESCRIPTION_MAX_CHARS',
         'SCRIPT_VERSION_MAX_CHARS',
         'SCHEMA_ARRAY_ITEMS_MAX',
         'IMAGE_DATA_MAX_BYTES',
      ]) {
         expect(getBudget(name).severity, name).toBe(BUDGET_SEVERITY.WARN);
      }
      expect(getBudget('MCP_BODY_MAX_BYTES').severity).toBe(BUDGET_SEVERITY.HARD);
   });

   it('throws for an unknown budget name', () => {
      expect(() => getBudget('NOT_A_BUDGET')).toThrow('Unknown budget: NOT_A_BUDGET');
   });

   it('does not resolve inherited object properties as budgets', () => {
      expect(() => getBudget('constructor')).toThrow('Unknown budget');
      expect(() => getBudget('__proto__')).toThrow('Unknown budget');
   });
});

describe('BUDGET_SEVERITY', () => {
   it('names the two severities', () => {
      expect(BUDGET_SEVERITY).toEqual({
         HARD: 'hard',
         WARN: 'warn',
      });
   });

   it('tags every budget with one of them', () => {
      for (const entry of Object.values(BUDGETS)) {
         expect(Object.values(BUDGET_SEVERITY)).toContain(entry.severity);
      }
   });
});

describe('immutability', () => {
   it('freezes the table, every entry and the severity map', () => {
      expect(Object.isFrozen(BUDGETS)).toBe(true);
      expect(Object.isFrozen(BUDGET_SEVERITY)).toBe(true);
      for (const entry of Object.values(BUDGETS)) {
         expect(Object.isFrozen(entry)).toBe(true);
      }
   });

   it('returns an entry that cannot change a stored value', () => {
      const entry = getBudget('ACK_MAX_BYTES');
      expect(() => {
         'use strict';
         entry.value = 1;
      }).toThrow(TypeError);
      expect(getBudget('ACK_MAX_BYTES').value).toBe(256);
   });
});
