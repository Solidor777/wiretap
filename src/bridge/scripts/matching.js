/**
 * The core op `updateMatching`: changes every document a search matches, at most `MATCH_MAX`, with one approval for
 * the whole call. The matches come from `searchDocuments` paged to its end; each match becomes one `update_documents`
 * entry, so every gate of the write guard and the six write permissions judge it as they judge `update_documents`.
 * The search runs again after the approval answer, and a different set of matched documents is `APPROVAL_STALE`.
 * The writes run one parent at a time and are not atomic: a failed parent is recorded and the rest go on, and a
 * cancelled call writes nothing more. A match counts as changed only when Foundry applied its paths; a match whose
 * changes equal its stored values is a row with no changed paths, as `update_documents` reports it.
 */

import { getBudget } from '$shared/budgets.js';
import { cleanForLog } from '$shared/logText.js';
import { DETAIL_MAX_CHARS } from '$shared/writePermissions.js';
import { approveWrite, checkReason } from '~/bridge/approvals/callApproval.js';
import { createNeedList } from '~/bridge/approvals/needs.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { searchDocuments } from '~/bridge/scripts/search.js';
import { compareSortEntries } from '~/bridge/scripts/searchFilters.js';
import { parseJson } from '~/bridge/scripts/writeArgs.js';
import { prepareUpdates, runUpdates } from '~/bridge/scripts/writes.js';

/**
 * The most documents one call changes; more matches refuse the call, in a dry run too.
 * @type {number}
 */
export const MATCH_MAX = 1000;

/**
 * The most names a dry run lists; `count` carries the true number of matches.
 * @type {number}
 */
export const DRY_RUN_NAMES_MAX = 10;

/**
 * The most failures a result lists; `failed` carries the true count.
 * @type {number}
 */
const FAILURES_MAX = getBudget('ERROR_MAX_FAILURES').value;

/**
 * The longest failure message in a result, in UTF-8 bytes.
 * @type {number}
 */
const FAILURE_MESSAGE_MAX_BYTES = 120;

/**
 * The characters `JSON.stringify` leaves as they are that can hide, split or reorder text the GM reads: DEL, the C1
 * controls, the line and paragraph separators and the bidirectional marks and embeddings (U+200E, U+200F, U+202A to
 * U+202E, U+2066 to U+2069). Global, for replacement by `\uXXXX` escapes.
 * @type {RegExp}
 */
const HIDDEN_CHARACTERS = /[\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

/**
 * The failure text of a match whose paths Foundry did not apply.
 * @type {string}
 */
const NOT_APPLIED_TEXT = 'Foundry did not apply the update; a hook or the system cancelled it.';

/**
 * Matches the uuid of a compendium document and captures its pack id (`Compendium.<scope>.<name>.<rest>`).
 * @type {RegExp}
 */
const PACK_DOCUMENT_UUID = /^Compendium\.([^.]+\.[^.]+)\./;

/**
 * @typedef {object} MatchChange
 * @property {string} path - The dotted field path, relative to each matched document.
 * @property {'=' | '+=' | '*='} [op] - `=` sets the value (the default); `+=` adds to and `*=` multiplies the
 * current number.
 * @property {string} value - The JSON text of the value; a number for `+=` and `*=`.
 */

/**
 * @typedef {object} ParsedChange
 * @property {string} path - The dotted field path, relative to each matched document.
 * @property {'=' | '+=' | '*='} op - The operation.
 * @property {unknown} value - The parsed value.
 * @property {string} text - The value text as given, shown in the approval detail.
 */

/**
 * @typedef {object} Match
 * @property {string} uuid - The matched document.
 * @property {string} name - Its name as the search lists it.
 * @property {string | number | undefined} sortValue - The scalar at the sort path, when the call sorts.
 */

/**
 * @typedef {object} MatchFailure
 * @property {string} target - The uuid of the document that was not changed.
 * @property {string} code - The error code.
 * @property {string} message - The error text, at most `FAILURE_MESSAGE_MAX_BYTES` UTF-8 bytes.
 */

/**
 * @typedef {object} MatchTarget
 * @property {string} uuid - The matched document.
 * @property {Array<{ written: string, path: string }>} paths - Each change's path as the update writes it (prefixed
 * by the collection and id of an embedded match) and as given (relative to the matched document).
 * @property {boolean} unchanged - Whether every change's value equals the stored value, so Foundry's diff is empty and
 * it writes nothing (`client/data/client-backend.mjs:262`).
 */

/**
 * @typedef {object} MatchGroup
 * @property {import('~/bridge/scripts/writes.js').UpdateEntry} entry - The update of one world or pack document, or of
 * one parent with all its embedded matches.
 * @property {MatchTarget[]} targets - The matches the entry writes.
 */

/**
 * @typedef {object} MatchPlan
 * @property {string[]} uuids - Every matched uuid the plan was made from, failures included.
 * @property {Array<{ plan: import('~/bridge/scripts/writes.js').UpdatePlan, targets: MatchTarget[] }>} writes - One
 * update plan per world or pack document, or per parent of embedded matches, with the matches it writes.
 * @property {MatchFailure[]} failures - The matches that were left out, in match order.
 */

/**
 * @typedef {object} MatchRow
 * @property {string} uuid - The matched document that was written (an embedded match's own uuid).
 * @property {string[]} changed - The paths Foundry applied, relative to the matched document; empty when its changes
 * equal its stored values.
 */

/**
 * @typedef {object} UpdateMatchingResult
 * @property {number} [changed] - How many documents Foundry changed; a row with no changed paths is not counted.
 * @property {MatchRow[]} [rows] - The written documents, in write order (grouped by parent); the write log names them.
 * @property {number} [failed] - How many matched documents were not changed.
 * @property {MatchFailure[]} [failures] - The first `FAILURES_MAX` failures, present when any failed.
 * @property {true} [dryRun] - Present on a dry run.
 * @property {number} [count] - The matches, on a dry run.
 * @property {string[]} [names] - The first `DRY_RUN_NAMES_MAX` match names, on a dry run.
 */

/**
 * Build the failure entry of a document. The key is `target`, not `uuid`, so the write log does not list a failed
 * document as written.
 * @param {string} target - The uuid of the document.
 * @param {string} code - The error code.
 * @param {string} message - The error text.
 * @returns {MatchFailure} The failure entry.
 */
function failureOf(target, code, message) {
   return {
      target,
      code,
      message: cleanForLog(message, FAILURE_MESSAGE_MAX_BYTES),
   };
}

/**
 * Check the changes and parse their values.
 * @param {MatchChange[]} changes - The changes as given.
 * @returns {ParsedChange[]} The parsed changes, in the order given.
 * @throws {ScriptError} `ARGS_INVALID` for a value that is not JSON text, or a `+=` or `*=` value that is not a
 * finite number.
 */
function parseChanges(changes) {
   return changes.map((change, index) => {
      /** @type {'=' | '+=' | '*='} The operation; `=` by default. */
      const op = change.op ?? '=';
      /** @type {unknown} The parsed value. */
      const value = parseJson(change.value, `changes[${index}].value`);
      if (op !== '=' && (typeof value !== 'number' || !Number.isFinite(value))) {
         throw new ScriptError('ARGS_INVALID', `changes[${index}].value must be a finite number for ${op}.`);
      }
      return {
         path: change.path,
         op,
         value,
         text: change.value,
      };
   });
}

/**
 * Find every match of the search: page through `searchDocuments` until it gives no cursor, so its scan and export
 * caps bound each page and not the call.
 * @param {import('~/bridge/scripts/search.js').SearchParams} search - The search arguments that pick documents.
 * @param {AbortSignal | undefined} signal - The call's signal; an aborted search stops.
 * @returns {Promise<Match[]>} Every match, in search order (name order).
 * @throws {ScriptError} `MATCH_LIMIT` past `MATCH_MAX` matches, `PACK_LOCKED` for a match in a locked pack, or a
 * search error (`ARGS_INVALID`, `DOC_NOT_FOUND`, `PATH_*`, `PATTERN_TIMEOUT`, `SEARCH_ABORTED`).
 */
async function findMatches(search, signal) {
   /** @type {string | undefined} The sort path, read into each row as a field. */
   const sortPath = search.sort?.path;
   /** @type {Match[]} The matches found so far. */
   const matches = [];
   /** @type {string | undefined} The cursor of the next page. */
   let cursor;
   do {
      /** @type {import('~/bridge/scripts/search.js').SearchResult} One page of the search. */
      const page = await searchDocuments({
         ...search,
         sort: undefined,
         limit: getBudget('SEARCH_MAX_LIMIT').value,
         fields: sortPath === undefined ? undefined : [sortPath],
         cursor,
      }, signal);
      for (const row of page.rows) {
         matches.push({
            uuid: row[0],
            name: row[1],
            sortValue: sortPath === undefined ? undefined : row[3]?.[sortPath],
         });
      }
      cursor = page.nextCursor;
   } while (cursor !== undefined);
   if (matches.length > MATCH_MAX) {
      throw new ScriptError(
         'MATCH_LIMIT',
         `${matches.length} documents match; at most ${MATCH_MAX} can be changed in one call. Narrow the search.`,
      );
   }
   for (const match of matches) {
      /** @type {string | undefined} The id of the pack that holds the match, if any. */
      const packId = PACK_DOCUMENT_UUID.exec(match.uuid)?.[1];
      if (packId !== undefined && game.packs.get(packId)?.locked === true) {
         throw new ScriptError('PACK_LOCKED', 'The pack is locked; unlock it in Foundry first.');
      }
   }
   return matches;
}

/**
 * Read the value at a dotted path of a document's source.
 * @param {Record<string, unknown>} source - The document's source data.
 * @param {string} path - The dotted path.
 * @returns {unknown} The value, or undefined when the path is missing.
 */
function valueAt(source, path) {
   return path.split('.').reduce((node, key) => (node !== null && typeof node === 'object' ? node[key] : undefined),
      source);
}

/**
 * Show an agent text in the approval detail: its JSON string form with every hidden character escaped too, so the text
 * stays one quoted piece on one line whose quotes, backslashes and invisible characters the GM sees as escapes.
 * @param {string} text - The agent text.
 * @returns {string} The quoted, escaped text.
 */
function quote(text) {
   return JSON.stringify(text).replace(HIDDEN_CHARACTERS, (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * Build the approval detail on one line: the count and the changes first, then the filters. Every agent text (path,
 * value, subtype, query, filter) is quoted by `quote`, so a quote, separator or control character inside it is shown
 * escaped and cannot pass for the end of its piece or the start of another. The document class is not quoted: the
 * search has already refused one that is not in `CONST.ALL_DOCUMENT_TYPES`. `approveWrite` cuts a detail past
 * `DETAIL_MAX_CHARS` from the end, which cuts only the filters while the count and the changes take at most
 * `DETAIL_MAX_CHARS - 1` characters (one is left for the "…" mark).
 * @param {number} count - How many documents match.
 * @param {import('~/bridge/scripts/search.js').SearchParams} search - The search arguments.
 * @param {ParsedChange[]} changes - The parsed changes.
 * @returns {string} The one-line account the GM is shown, at its full length.
 * @throws {ScriptError} `ARGS_INVALID` when the detail is too long and the count and changes alone leave no room for
 * the cut mark, so the GM would not see the whole changes.
 */
function detailOf(count, search, changes) {
   /** @type {string} The changes as `"<path>" <op> "<value text>"`. */
   const changeText = changes
      .map((change) => `${quote(change.path)} ${change.op} ${quote(change.text)}`)
      .join(' | ');
   /** @type {string} The count and the changes, never cut. */
   const head = `update_matching: ${count} ${search.documentName} documents; changes: ${changeText}`;
   /** @type {string[]} The filter items: the subtype, the name query, then each filter. */
   const items = [
      ...(search.type === undefined ? [] : [`type=${quote(search.type)}`]),
      ...(search.query === undefined ? [] : [`query=${quote(search.query)}`]),
      ...(search.filters ?? []).map((filter) => quote(filter)),
   ];
   /** @type {string} The filter text, or `none`. */
   const filterText = items.length === 0 ? 'none' : items.join(' | ');
   /** @type {string} The whole detail. */
   const detail = `${head}; filters: ${filterText}`;
   if (detail.length > DETAIL_MAX_CHARS && head.length > DETAIL_MAX_CHARS - 1) {
      throw new ScriptError(
         'ARGS_INVALID',
         `The count and changes need ${head.length} characters; the approval detail shows at most ` +
            `${DETAIL_MAX_CHARS - 1} whole. Shorten the changes.`,
      );
   }
   return detail;
}

/**
 * Build the update of one match: its document's patches, or its parent's patches addressing it by `_id` when it is
 * embedded (`shared/docPath.js` addresses an embedded document as `<collection>.<id>.<path>`).
 * @param {Match} match - The matched document's uuid, name and sort value.
 * @param {ParsedChange[]} changes - The parsed changes.
 * @returns {Promise<{ entry: import('~/bridge/scripts/writes.js').UpdateEntry, unchanged: boolean } |
 * { failure: MatchFailure }>} The update entry and whether every value it writes equals the stored one, or the failure
 * of a `+=` or `*=` whose current value is missing or not a number.
 * @throws {ScriptError} `DOC_NOT_FOUND` when the match is gone.
 */
async function entryOf(match, changes) {
   /** @type {object | null} The matched document. */
   const document = await fromUuid(match.uuid);
   if (!document) {
      throw new ScriptError('DOC_NOT_FOUND', `No document ${cleanForLog(match.uuid, 80)}.`);
   }
   /** @type {object | null} The parent of an embedded match. */
   const parent = document.parent ?? null;
   /** @type {string} The path prefix that addresses the match from the document written. */
   const prefix = parent === null
      ? ''
      : `${parent.constructor.metadata.embedded[document.documentName]}.${document.id}.`;
   /** @type {import('~/bridge/scripts/writes.js').UpdatePatch[]} One patch per change, in the order given. */
   const patches = [];
   /** @type {boolean} Whether every value written so far equals the stored one. */
   let unchanged = true;
   for (const change of changes) {
      /** @type {unknown} The value written. */
      let value = change.value;
      /** @type {unknown} The current value in the document's source. */
      const current = valueAt(document._source, change.path);
      if (change.op !== '=') {
         if (typeof current !== 'number' || !Number.isFinite(current)) {
            return {
               failure: failureOf(
                  match.uuid,
                  'VALUE_NOT_NUMBER',
                  `${change.path} is missing or not a number, so ${change.op} cannot change it.`,
               ),
            };
         }
         value = change.op === '+=' ? current + change.value : current * change.value;
      }
      // Foundry's client backend drops an update whose diff against the source is empty
      // (`client/data/client-backend.mjs:262`). `foundry.utils.equals` agrees with that diff for scalars and arrays
      // (`common/utils/helpers.mjs:372-399`); for a plain object it also needs the same keys, so an object the diff
      // finds empty but that names fewer keys counts as a change and its dropped write as `WRITE_NOT_APPLIED`.
      unchanged &&= foundry.utils.equals(current, value);
      patches.push({
         path: `${prefix}${change.path}`,
         value,
      });
   }
   return {
      entry: {
         uuid: parent === null ? document.uuid : parent.uuid,
         patches,
      },
      unchanged,
   };
}

/**
 * Plan the writes of the matches. Each match is judged alone by the `update_documents` planner first: a validation
 * failure leaves that document out, and any other refusal (a gate, a permission deny, a path rule) refuses the call.
 * The matches that pass are grouped, one entry per world or pack document and one per parent of embedded matches,
 * and planned together, which adds their needs to the list.
 * @param {Match[]} matches - The documents the search found, in search order.
 * @param {ParsedChange[]} changes - The parsed changes.
 * @param {import('~/bridge/approvals/needs.js').NeedList} needs - Receives what needs approval.
 * @returns {Promise<MatchPlan>} The matched uuids, the plans and the failures.
 * @throws {ScriptError} `DOC_NOT_FOUND`, a `PATH_*` code, `STATS_READ_ONLY` or `GATE_DENIED`.
 */
async function planMatches(matches, changes, needs) {
   /** @type {MatchFailure[]} The matches left out. */
   const failures = [];
   /** @type {Map<string, MatchGroup>} The grouped entries by the uuid of the document written. */
   const grouped = new Map();
   for (const match of matches) {
      /** @type {Awaited<ReturnType<typeof entryOf>>} The entry, or its failure. */
      const built = await entryOf(match, changes);
      if ('failure' in built) {
         failures.push(built.failure);
         continue;
      }
      try {
         await prepareUpdates([built.entry], { needs: createNeedList() });
      } catch (error) {
         if (error instanceof ScriptError && error.code === 'VALIDATION_FAILED') {
            failures.push(failureOf(match.uuid, error.code, error.message));
            continue;
         }
         throw error;
      }
      /** @type {MatchTarget} The match and its paths; `entryOf` makes one patch per change, in order. */
      const target = {
         uuid: match.uuid,
         paths: built.entry.patches.map((patch, index) => ({
            written: patch.path,
            path: changes[index].path,
         })),
         unchanged: built.unchanged,
      };
      /** @type {MatchGroup | undefined} The group of the document written. */
      const group = grouped.get(built.entry.uuid);
      if (group === undefined) {
         grouped.set(built.entry.uuid, {
            entry: built.entry,
            targets: [target],
         });
      } else {
         group.entry.patches.push(...built.entry.patches);
         group.targets.push(target);
      }
   }
   /** @type {MatchGroup[]} The entries to plan, in first-match order. */
   const groups = [...grouped.values()];
   /** @type {import('~/bridge/scripts/writes.js').UpdatePlan[]} The plans in group order; none when no match passed. */
   const plans = groups.length === 0 ? [] : await prepareUpdates(groups.map((group) => group.entry), { needs });
   return {
      uuids: matches.map((match) => match.uuid),
      writes: plans.map((plan, index) => ({
         plan,
         targets: groups[index].targets,
      })),
      failures,
   };
}

/**
 * Stop the writes when the call was cancelled. Before any match was written the cancel stands as it is; after, it
 * fails with `WRITE_NOT_APPLIED` naming the matches already written, as `runUpdates` fails a call that stops part way.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval | undefined} approval - The call's approval.
 * @param {MatchRow[]} rows - The matches written so far.
 * @param {number} total - How many matches the call writes.
 * @returns {void}
 * @throws {ScriptError} `APPROVAL_DENIED` when the call was cancelled before the first write, or
 * `WRITE_NOT_APPLIED` when it was cancelled after some matches were written.
 */
function stopIfCancelled(approval, rows, total) {
   try {
      approval?.stopIfCancelled();
   } catch (error) {
      if (rows.length === 0) {
         throw error;
      }
      /** @type {string} The written uuids, as many as fit. */
      const uuids = rows.map((row) => row.uuid).join(', ');
      throw new ScriptError(
         'WRITE_NOT_APPLIED',
         cleanForLog(`The call was cancelled; ${rows.length} of ${total} matches were written: ${uuids}`, 256),
      );
   }
}

/**
 * Change every document a search matches. A dry run returns the count and the first names and asks nothing. A real
 * run finds the matches, asks once with the count, the changes and the filters, searches again after the answer and
 * refuses a different set of matches, then writes one parent at a time, recording a failed parent's documents and
 * going on. A match whose paths Foundry did not apply is a `WRITE_NOT_APPLIED` failure, unless its changes equal its
 * stored values: that match is a row with no changed paths. A cancel after some matches were written fails the call.
 * @param {object} params - What to change.
 * @param {string} params.documentName - The document class.
 * @param {string} [params.type] - Only documents of this subtype.
 * @param {string} [params.query] - Only documents whose name contains this text, ignoring case.
 * @param {string[]} [params.filters] - The search filters, all of which must match.
 * @param {string} [params.pack] - The compendium to search.
 * @param {string} [params.parentUuid] - The parent whose embedded documents to search.
 * @param {string} [params.parentType] - The parent class whose world documents' embedded documents to search.
 * @param {{ path: string, direction?: 'asc' | 'desc' }} [params.sort] - Orders the names of a dry run.
 * @param {MatchChange[]} params.changes - The changes made to every match.
 * @param {boolean} [params.dryRun] - Count and name the matches; write nothing.
 * @param {string} [params.reason] - The agent's reason, shown with the approval question.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [params.approval] - The call's approval.
 * @param {AbortSignal} [params.signal] - The call's signal; an aborted search stops.
 * @returns {Promise<UpdateMatchingResult>} The dry-run count and names, or how many documents changed, their rows and
 * the failures.
 * @throws {ScriptError} `ARGS_INVALID`, `MATCH_LIMIT`, `PACK_LOCKED`, a search error, `DOC_NOT_FOUND`, a `PATH_*`
 * code, `STATS_READ_ONLY`, `GATE_DENIED`, `APPROVAL_DENIED`, `APPROVAL_STALE` or `WRITE_NOT_APPLIED` (cancelled
 * after some matches were written).
 */
export async function updateMatching({
   documentName,
   type,
   query,
   filters,
   pack,
   parentUuid,
   parentType,
   sort,
   changes,
   dryRun = false,
   reason,
   approval,
   signal,
}) {
   /** @type {string | undefined} The reason that passed the length check. */
   const checkedReason = checkReason(reason);
   /** @type {ParsedChange[]} The parsed changes. */
   const parsed = parseChanges(changes);
   /** @type {import('~/bridge/scripts/search.js').SearchParams} The search arguments that pick documents. */
   const search = {
      documentName,
      type,
      query,
      filters,
      pack,
      parentUuid,
      parentType,
      sort,
   };
   /** @type {Match[]} The matches before anything is asked. */
   const matches = await findMatches(search, signal);
   /** @type {string} The approval detail; built on a dry run too, so a preview meets its refusal. */
   const detail = detailOf(matches.length, search, parsed);
   if (dryRun) {
      /** @type {Match[]} The matches in the order the names are listed. */
      const listed = sort === undefined
         ? matches
         : [...matches].sort((a, b) => compareSortEntries({
            value: a.sortValue,
            uuid: a.uuid,
         }, {
            value: b.sortValue,
            uuid: b.uuid,
         }, sort.direction ?? 'asc'));
      return {
         dryRun: true,
         count: matches.length,
         names: listed.slice(0, DRY_RUN_NAMES_MAX).map((match) => match.name),
      };
   }
   /** @type {boolean} Whether the planner has not run yet: its first run uses the matches already found. */
   let first = true;
   /** @type {MatchPlan} The approved plan. */
   const plan = await approveWrite(approval, {
      dryRun: false,
      reason: checkedReason,
      detail,
      samePlan: (before, after) => {
         /** @type {Set<string>} The uuids matched before the question. */
         const asked = new Set(before.uuids);
         return asked.size === after.uuids.length && after.uuids.every((uuid) => asked.has(uuid));
      },
   }, async (needs) => {
      /** @type {Match[]} The matches: those found, then a fresh search after the answer. */
      const current = first ? matches : await findMatches(search, signal);
      first = false;
      return planMatches(current, parsed, needs);
   });
   /** @type {MatchFailure[]} Every failure, in the order it happened. */
   const failures = [...plan.failures];
   /** @type {MatchRow[]} The written documents, in write order (grouped by parent). */
   const rows = [];
   /** @type {number} How many matches the writes carry. */
   const total = plan.writes.reduce((sum, write) => sum + write.targets.length, 0);
   for (const write of plan.writes) {
      stopIfCancelled(approval, rows, total);
      /** @type {Set<string>} The paths Foundry applied, as the update wrote them. */
      let applied;
      try {
         applied = new Set((await runUpdates([write.plan], { approval }))[0].changed);
      } catch (error) {
         stopIfCancelled(approval, rows, total);
         for (const target of write.targets) {
            failures.push(failureOf(
               target.uuid,
               error instanceof ScriptError ? error.code : 'OP_FAILED',
               String(error?.message ?? error),
            ));
         }
         continue;
      }
      for (const target of write.targets) {
         /** @type {string[]} The target's applied paths, relative to it. */
         const changed = target.paths.filter((entry) => applied.has(entry.written)).map((entry) => entry.path);
         if (changed.length === 0 && !target.unchanged) {
            failures.push(failureOf(target.uuid, 'WRITE_NOT_APPLIED', NOT_APPLIED_TEXT));
            continue;
         }
         rows.push({
            uuid: target.uuid,
            changed,
         });
      }
   }
   /** @type {UpdateMatchingResult} The changed count and rows, with the failures when any document failed. */
   const result = {
      changed: rows.filter((row) => row.changed.length > 0).length,
      failed: failures.length,
      rows,
   };
   if (failures.length > 0) {
      result.failures = failures.slice(0, FAILURES_MAX);
   }
   return result;
}
