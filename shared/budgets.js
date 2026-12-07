/**
 * Context budgets for everything Wiretap sends to an MCP client (tool definitions, results, errors, images). Plain
 * JS with no dependencies because the client and the sidecar both import it. Bytes are the enforced unit because
 * they are deterministic and need no tokenizer; tokens are estimated as bytes / 2. 1 KB is 1000 bytes.
 */

/**
 * @typedef {'hard' | 'warn'} BudgetSeverity
 * `hard`: exceeding it fails CI or is refused at registration or runtime. `warn`: exceeding it is reported only.
 */

/**
 * @typedef {'bytes' | 'chars' | 'count' | 'pixels'} BudgetUnit
 * What a budget value counts: `bytes` are UTF-8 bytes of serialized text, `chars` are string characters (UTF-16 code
 * units), `count` is a number of items, and `pixels` is image area or side length in pixels.
 */

/**
 * @typedef {object} Budget
 * @property {string} name - The constant name, equal to its key in `BUDGETS`.
 * @property {number} value - The limit, in `unit`.
 * @property {BudgetUnit} unit - What `value` counts.
 * @property {BudgetSeverity} severity - Whether exceeding the limit is a failure or a warning.
 */

/**
 * The two severities.
 * @type {Readonly<{HARD: 'hard', WARN: 'warn'}>}
 */
export const BUDGET_SEVERITY = Object.freeze({
   HARD: 'hard',
   WARN: 'warn',
});

/**
 * Creates one frozen budget entry.
 * @param {string} name - The constant name.
 * @param {number} value - The limit.
 * @param {BudgetUnit} unit - What the limit counts.
 * @param {BudgetSeverity} severity - Failure or warning.
 * @returns {Readonly<Budget>} The frozen entry.
 */
function budget(name, value, unit, severity) {
   return Object.freeze({
      name,
      value,
      unit,
      severity,
   });
}

/**
 * Builds the frozen budget table from entries, keyed by each entry's name.
 * @param {Readonly<Budget>[]} entries - The budget entries.
 * @returns {Readonly<Record<string, Readonly<Budget>>>} The frozen table.
 */
function table(entries) {
   /** @type {Array<[string, Readonly<Budget>]>} The name-keyed pairs for `Object.fromEntries`. */
   const pairs = entries.map((entry) => [
      entry.name,
      entry,
   ]);
   return Object.freeze(Object.fromEntries(pairs));
}

/**
 * Every budget, keyed by name.
 * @type {Readonly<Record<string, Readonly<Budget>>>}
 */
export const BUDGETS = table([
   // Guideline for core and shipped tool name length; names are always in the client's context, so a longer shipped
   // name (up to `PLUGIN_TOOL_NAME_MAX_CHARS`) is accepted with a warning.
   budget('CORE_TOOL_NAME_MAX_CHARS', 32, 'chars', BUDGET_SEVERITY.WARN),
   // Plugin and agent-saved tool name length. Claude Code lists each tool as `mcp__wiretap__<name>` (a 14-character
   // prefix) and the Anthropic API refuses tool names over 64 characters, so a longer name could not be called.
   budget('PLUGIN_TOOL_NAME_MAX_CHARS', 50, 'chars', BUDGET_SEVERITY.HARD),
   // Best-practice script `version` string length (a semver-like string); a longer version is accepted with a warning.
   budget('SCRIPT_VERSION_MAX_CHARS', 32, 'chars', BUDGET_SEVERITY.WARN),
   // Guideline for the serialized `{name, description, inputSchema}` of one listed tool; a larger one is listed with a
   // warning.
   budget('DEFINITION_MAX_BYTES', 800, 'bytes', BUDGET_SEVERITY.WARN),
   // Description length above which a warning is reported; descriptions are paid for on every load.
   budget('DESCRIPTION_TARGET_CHARS', 160, 'chars', BUDGET_SEVERITY.WARN),
   // Description length above which the guideline warning replaces the target warning.
   budget('DESCRIPTION_MAX_CHARS', 240, 'chars', BUDGET_SEVERITY.WARN),
   // Server `instructions` text sent to the client at session start; it names the tool families.
   budget('INSTRUCTIONS_MAX_CHARS', 600, 'chars', BUDGET_SEVERITY.HARD),
   // Best-practice number of MCP sessions open at once; every initialize opens a session, and the sidecar logs one
   // line for each new session that takes the open count past it.
   budget('MCP_SESSIONS_MAX', 32, 'count', BUDGET_SEVERITY.WARN),
   // Request body bytes the MCP endpoint reads; a larger body is refused with 413 and the request is destroyed.
   budget('MCP_BODY_MAX_BYTES', 1_048_576, 'bytes', BUDGET_SEVERITY.HARD),
   // Acknowledgement of a write, per document.
   budget('ACK_MAX_BYTES', 256, 'bytes', BUDGET_SEVERITY.HARD),
   // Default compact view of one document (2 KB).
   budget('COMPACT_VIEW_MAX_BYTES', 2000, 'bytes', BUDGET_SEVERITY.HARD),
   // Embedded tuples in a compact view; a total count follows, so the size bound is independent of the data.
   budget('COMPACT_EMBEDDED_TUPLES_MAX', 40, 'count', BUDGET_SEVERITY.HARD),
   // The world's document classes and subtypes as `list_document_types` returns them; longer subtype lists are cut.
   budget('DOCUMENT_TYPES_MAX_BYTES', 3000, 'bytes', BUDGET_SEVERITY.HARD),
   // The `describe_schema` result: the blank export plus the schema outline or subtree, within the default result cap.
   budget('DESCRIBE_SCHEMA_MAX_BYTES', 8000, 'bytes', BUDGET_SEVERITY.HARD),
   // Projection fixture target per 10 requested fields (1 KB); the size of a projection is the agent's request.
   budget('PROJECTION_BYTES_PER_10_FIELDS', 1000, 'bytes', BUDGET_SEVERITY.WARN),
   // One page of search rows (4 KB).
   budget('SEARCH_PAGE_MAX_BYTES', 4000, 'bytes', BUDGET_SEVERITY.HARD),
   // Search rows per page when the caller gives no limit.
   budget('SEARCH_DEFAULT_LIMIT', 20, 'count', BUDGET_SEVERITY.HARD),
   // Best-practice search page size; a larger `limit` runs and the client logs one warning line. The page stays within
   // `SEARCH_PAGE_MAX_BYTES` either way.
   budget('SEARCH_MAX_LIMIT', 100, 'count', BUDGET_SEVERITY.WARN),
   // Candidates one search call examines after its cursor; a search that reaches it reports `cut` and resumes.
   budget('SEARCH_SCAN_MAX', 2000, 'count', BUDGET_SEVERITY.HARD),
   // Documents one search call exports to test a filter; a search that reaches it reports `cut` and resumes.
   budget('SEARCH_EXPORT_MAX', 300, 'count', BUDGET_SEVERITY.HARD),
   // Candidates a search examines between two yields to the event loop (and checks of the abort signal).
   budget('SEARCH_BATCH_SIZE', 25, 'count', BUDGET_SEVERITY.HARD),
   // Best-practice length of a search `fields` path, in bytes; rows echo it as a key, so a longer path takes more of
   // the page. A longer path runs and the client logs one warning line.
   budget('SEARCH_FIELD_PATH_MAX_BYTES', 64, 'bytes', BUDGET_SEVERITY.WARN),
   // Distinct paths a compendium search asks the pack index for; the index is shared and keeps what is requested.
   budget('SEARCH_INDEX_FIELDS_MAX', 5, 'count', BUDGET_SEVERITY.HARD),
   // Most segments of a path asked of a compendium index.
   budget('SEARCH_INDEX_SEGMENTS_MAX', 3, 'count', BUDGET_SEVERITY.HARD),
   // One error text.
   budget('ERROR_MAX_BYTES', 512, 'bytes', BUDGET_SEVERITY.HARD),
   // Failures listed in one error before a count of the rest.
   budget('ERROR_MAX_FAILURES', 10, 'count', BUDGET_SEVERITY.HARD),
   // Text result size above which the runtime enforcer returns a handle instead (8 KB).
   budget('RESULT_HARD_CAP_DEFAULT_BYTES', 8000, 'bytes', BUDGET_SEVERITY.HARD),
   // Largest hard cap a caller may request per call (16 KB).
   budget('RESULT_HARD_CAP_MAX_BYTES', 16000, 'bytes', BUDGET_SEVERITY.HARD),
   // Serialized sheet layout tree (4 KB).
   budget('SHEET_LAYOUT_MAX_BYTES', 4000, 'bytes', BUDGET_SEVERITY.HARD),
   // Default screenshot area, the 800x600 area; aspect ratio is kept. A capture-time default: the result enforcer
   // checks the data size and warns past the longest side, never this area.
   budget('IMAGE_DEFAULT_MAX_PIXELS', 480000, 'pixels', BUDGET_SEVERITY.HARD),
   // Best-practice longest side of a returned image; a result with a larger image passes and the sidecar logs one
   // warning line.
   budget('IMAGE_MAX_SIDE_PIXELS', 1280, 'pixels', BUDGET_SEVERITY.WARN),
   // Best-practice number of images in one result; a result with more passes and the sidecar logs one warning line.
   budget('IMAGE_MAX_PER_RESULT', 1, 'count', BUDGET_SEVERITY.WARN),
   // Guideline for the base64 characters of one returned image; exceeding it is reported, not refused.
   budget('IMAGE_DATA_MAX_BYTES', 1000000, 'chars', BUDGET_SEVERITY.WARN),
   // One stored result, in UTF-8 bytes; a larger value is refused instead of stored.
   budget('HANDLE_ENTRY_MAX_BYTES', 8000000, 'bytes', BUDGET_SEVERITY.HARD),
   // Stored results held at once; the least recently used is evicted beyond it.
   budget('HANDLE_MAX_COUNT', 1024, 'count', BUDGET_SEVERITY.HARD),
   // Live calibration runs of the manual measurement script; the script reports, it never fails a build.
   budget('LIVE_RECALIBRATION_MAX_RUNS', 6, 'count', BUDGET_SEVERITY.WARN),
   // The best-practice number of paths in one `read_handle` call, and of paths, fields or patches of one document in
   // the read and write scripts: a call past it runs and logs one warning line (the sidecar's for `read_handle`, the
   // client's for the scripts).
   budget('PATHS_PER_CALL_MAX', 20, 'count', BUDGET_SEVERITY.WARN),
   // A path-grammar error text.
   budget('PATH_ERROR_MAX_BYTES', 256, 'bytes', BUDGET_SEVERITY.HARD),
   // A path string, in UTF-8 bytes; longer paths are refused before they are split.
   budget('PATH_BYTES_MAX', 512, 'bytes', BUDGET_SEVERITY.HARD),
   // Segments in one path.
   budget('PATH_SEGMENTS_MAX', 16, 'count', BUDGET_SEVERITY.HARD),
   // Guideline for the `maxItems` of a script argument array schema: an array schema without one, or with a larger
   // one, is accepted with a warning.
   budget('SCHEMA_ARRAY_ITEMS_MAX', 1000, 'count', BUDGET_SEVERITY.WARN),
   // Most `bridge:registry` pushes the sidecar applies per second from one socket; later pushes in the same second are
   // coalesced and the latest payload is applied when the second ends.
   budget('REGISTRY_PUSHES_PER_SECOND_MAX', 2, 'count', BUDGET_SEVERITY.HARD),
   // Most script executions one client runs at once; a call beyond it is answered with a short busy error.
   budget('SCRIPT_CONCURRENCY_MAX', 8, 'count', BUDGET_SEVERITY.HARD),
   // Acknowledgement of a whole write call (4 KB); past it the rows keep only their uuids and count the rest.
   budget('ACK_BATCH_MAX_BYTES', 4000, 'bytes', BUDGET_SEVERITY.HARD),
   // Best-practice number of documents one create, update, delete or batch call carries; a larger call runs and the
   // client logs one warning line.
   budget('WRITE_DOCUMENTS_MAX', 50, 'count', BUDGET_SEVERITY.WARN),
   // Best-practice total JSON text of the data one write call carries; a larger call runs and the client logs one
   // warning line.
   budget('WRITE_DATA_MAX_BYTES', 200000, 'bytes', BUDGET_SEVERITY.WARN),
   // The result of `open_sheet` or `close_sheet`.
   budget('SHEET_RESULT_MAX_BYTES', 128, 'bytes', BUDGET_SEVERITY.HARD),
   // The result of `roll`.
   budget('ROLL_RESULT_MAX_BYTES', 512, 'bytes', BUDGET_SEVERITY.HARD),
   // The result of `draw_table` (1 KB).
   budget('DRAW_RESULT_MAX_BYTES', 1000, 'bytes', BUDGET_SEVERITY.HARD),
   // The result of `backup_documents`.
   budget('BACKUP_RESULT_MAX_BYTES', 256, 'bytes', BUDGET_SEVERITY.HARD),
   // The result of `list_backups` (2 KB).
   budget('BACKUP_LIST_MAX_BYTES', 2000, 'bytes', BUDGET_SEVERITY.HARD),
   // The result of `restore_backup` (4 KB).
   budget('RESTORE_RESULT_MAX_BYTES', 4000, 'bytes', BUDGET_SEVERITY.HARD),
   // The result of `delete_backup`.
   budget('BACKUP_DELETE_MAX_BYTES', 128, 'bytes', BUDGET_SEVERITY.HARD),
]);

/**
 * Looks up a budget and its severity.
 * @param {string} name - The budget constant name, for example `ACK_MAX_BYTES`.
 * @returns {Readonly<Budget>} The frozen entry with `value`, `unit` and `severity`.
 * @throws {Error} When no budget has that name; inherited object properties are not budgets.
 */
export function getBudget(name) {
   if (!Object.hasOwn(BUDGETS, name)) {
      throw new Error(`Unknown budget: ${name}`);
   }
   return BUDGETS[name];
}

/**
 * @typedef {object} LimitPass
 * @property {string} budget - The budget name of the kept limit.
 * @property {number} value - The measured value that passed the limit.
 * @property {number} limit - The bound the value passed.
 */

/**
 * Build the warning line a refusal at a kept limit writes to the log of the process that refuses:
 * `<prefix> | <budget>: <value> past the <limit> limit; <refused>`. The line carries numbers and fixed text only, so
 * `refused` must name no caller text.
 * @param {string} prefix - `Wiretap` in the GM client, `Wiretap sidecar` in the sidecar.
 * @param {LimitPass} pass - The limit, the measured value and the bound.
 * @param {string} refused - What was refused, with no caller text.
 * @returns {string} The warning line.
 */
export function limitWarning(prefix, pass, refused) {
   return `${prefix} | ${pass.budget}: ${pass.value} past the ${pass.limit} limit; ${refused}`;
}
