/**
 * The write guard: the one place that judges whether a write may go ahead. Every create, update and delete of the
 * core write operations (`writes.js`) calls `guardWrite` for the whole call before any Foundry write API runs, so a
 * refusal leaves the world untouched. The guard applies, in this order:
 *
 * 0. The `_stats` rule, for data an agent gave (`agentData`): a key segment `_stats` at any depth of the written
 * values, dotted keys and patch paths included, is refused with `STATS_READ_ONLY`, whatever the gates and on a dry run
 * too. `_stats` is Foundry's bookkeeping. Data Wiretap builds itself (a copy by uuid, a backup restore) is not judged
 * by this rule.
 * 1. The operator rule: a key or value in the written data that spells an update operator (a `==` or `-=` key prefix, a
 * `__$OPERATOR$__` object, an operator object) is refused. Operators exist only through the `op` field of a patch,
 * and the guard sees them in the CLEANED changes (`targets`), where every spelling has become an operator object.
 * 2. The flag rule: the `flags.wiretap` scope is never written, and `flags` is never rewritten as a whole.
 * 3. The User password rule: password-named fields of a `User` are refused, whatever the gates.
 * 4. The Wiretap setting rule: a `Setting` whose key lies in the `wiretap.` namespace is refused, whatever the gates
 * (`denyWiretapSettingWrite`); a `Setting` write with no resolvable key is refused.
 * 5. The write permissions, for a call that is not a `dryRun` and does not create: each changed or deleted document
 * (`subjects`) is placed in an area (`areaOf`) and judged by the permission of that area and each action it performs.
 * A `deny` permission refuses the write; an `ask` permission adds a need to the call's need list, which the caller
 * puts to the GM (`approveWrite`); `allow` passes. An update or replace is a change; it is also a delete when it
 * removes embedded documents (`drops`, or an operator of the cleaned `targets` that lands on embedded documents,
 * judged by the schema field it lands on in `writeFields.js`). A delete is a delete. Creating is never judged.
 * 6. The category gates, judged from THIS client's world settings at call time (`requireGate`): User documents,
 * Setting documents, the module configuration setting, data URIs, ownership changes and macro code
 * (`allowMacroExecution`: a Macro `command`, a Macro `type` changed to `script`, an Adventure's stored `macros` that
 * hold a macro, a region behavior of type `executeScript` at any nesting, all code that later runs).
 *
 * The first refusal is thrown as a script error: `STATS_READ_ONLY` for the `_stats` rule, otherwise `GATE_DENIED`
 * whose text names the rule, the gate or the permission.
 */

import {
   FLAG_SCOPE,
   FLAGS_KEY,
   OPERATOR_IDENTIFIER,
   hasOperatorSegment,
   isOperatorWrapper,
   keyNames,
} from '$shared/writeKeys.js';
import { GATE_DENIED } from '$shared/protocol.js';
import { permissionDenial } from '$shared/writePermissions.js';
import { denyWiretapSettingWrite, normalizeSettingKey, resolveSettingKey } from '$shared/gates.js';
import { areaOf } from '~/bridge/approvals/writeAreas.js';
import { readPermission } from '~/bridge/approvals/callApproval.js';
import { needOf } from '~/bridge/approvals/needs.js';
import { requireGate } from '~/bridge/gates.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { analyzeChanges, isOperatorObject, isPlainObject, walkEmbedded } from '~/bridge/scripts/writeFields.js';

/**
 * Matches a key or path segment that names a password: `password`, `passwordSalt`, `hashedPassword` and the like.
 * @type {RegExp}
 */
const PASSWORD_KEY = /password/i;

/**
 * The top-level field that holds Foundry's bookkeeping of a document (creation and change times, core version,
 * compendium source). The server writes it; an agent's data may not.
 * @type {string}
 */
const STATS_KEY = '_stats';

/**
 * The code of the refusal of agent data that holds `_stats`.
 * @type {string}
 */
const STATS_READ_ONLY = 'STATS_READ_ONLY';

/**
 * The text of the refusal of agent data that holds `_stats`.
 * @type {string}
 */
const STATS_MESSAGE = "_stats is Foundry's bookkeeping and cannot be written; remove _stats from the data.";

/**
 * Matches text, as `urlText` leaves it, that a browser reads as a data URI (RFC 2397: `data:[<media
 * type>][;base64],<data>`): the scheme in any letter case, then anything up to the first comma, which the Fetch
 * standard's data: URL processor reads as the media type with its surrounding white space stripped
 * (https://fetch.spec.whatwg.org/#data-url-processor). Foundry's server turns a base64 data URI whose media type is
 * lower-case letters, a slash, then lower-case letters and digits, in a file-path field, into an uploaded file
 * (`sanitizeFilePathField`, `dist/database/sanitization.mjs` line 1, pattern `^data:([a-z]+)\/([a-z0-9]+);base64,`);
 * the field's file categories limit which media types it accepts (`FilePathField#_validateType`,
 * `common/data/fields.mjs:3757-3762`, through `isBase64Data`, `common/data/validators.mjs:30-33`). The gate covers
 * every other data URI too, because each puts file content inline in a stored value that a browser later loads. Prose
 * that starts like "Data: x, y" matches as well and is refused while `allowFileUpload` is closed, with
 * `DATA_URI_DENIAL`.
 * @type {RegExp}
 */
const DATA_URI = /^data:[^,]*,/i;

/**
 * The refusal of a value `DATA_URI` matches while `allowFileUpload` is closed. It names what matched, so an agent
 * whose prose only starts like a data URI knows to reword it, and names the gate for a real inline file.
 * @type {string}
 */
const DATA_URI_DENIAL = 'A written value starts like an inline file, a data URI ("data:" followed later by a comma), ' +
   'and that counts as a file upload. Reword the start of the text, or ask the GM to allow file uploads (setting ' +
   'allowFileUpload).';

/**
 * Matches an ASCII tab or newline, which the URL parser removes from anywhere in a URL
 * (https://url.spec.whatwg.org/#concept-basic-url-parser).
 * @type {RegExp}
 */
const URL_TAB_OR_NEWLINE = /[\t\n\r]/g;

/**
 * The highest code of a C0 control or space (U+0000 to U+0020), which the URL parser strips from the start of a URL.
 * @type {number}
 */
const C0_CONTROL_OR_SPACE_MAX = 0x20;

/**
 * Read text as Foundry stores it and a browser then reads it as a URL. A string field trims its value with
 * `String.prototype.trim` when it is cleaned (`StringField#clean` with the default `trim: true`,
 * `common/data/fields.mjs:1732` and `:1765`), which removes blanks the URL parser keeps, such as a no-break space,
 * a byte order mark or a line separator. The URL parser then strips leading C0 controls and spaces and removes every
 * ASCII tab and newline before it reads the scheme (https://url.spec.whatwg.org/#concept-basic-url-parser). Trimming
 * first loses no match: the URL parser alone reads a data URI in no text that this reading does not.
 * @param {string} text - A written string value.
 * @returns {string} The text as a URL parser reads it once Foundry has stored it.
 */
function urlText(text) {
   /** @type {string} The text as a string field stores it. */
   const stored = text.trim();
   /** @type {number} The index of the first character that is not a C0 control or space. */
   let start = 0;
   while (start < stored.length && stored.charCodeAt(start) <= C0_CONTROL_OR_SPACE_MAX) {
      start += 1;
   }
   return stored.slice(start).replace(URL_TAB_OR_NEWLINE, '');
}

/**
 * The normalized key of the setting that holds the module configuration.
 * @type {string}
 */
const MODULE_CONFIGURATION_KEY = 'core.moduleconfiguration';

/**
 * The path segment and data key that carry document ownership.
 * @type {string}
 */
const OWNERSHIP_KEY = 'ownership';

/**
 * The Macro type whose `command` runs as code; a `chat` Macro sends its command as a chat message.
 * @type {string}
 */
const SCRIPT_MACRO_TYPE = 'script';

/**
 * The document class of a region behavior.
 * @type {string}
 */
const REGION_BEHAVIOR = 'RegionBehavior';

/**
 * The RegionBehavior type whose `system.source` runs as code when the region's events fire.
 * @type {string}
 */
const SCRIPT_BEHAVIOR_TYPE = 'executeScript';

/**
 * Tell whether any of some objects holds a top-level key whose first segment, read by `keyNames`, is a name. A dotted
 * key counts by its first segment because Foundry expands it into that field.
 * @param {Record<string, unknown>[]} objects - Data objects, patch objects or cleaned changes.
 * @param {string} name - The top-level field a key must write, such as `command`.
 * @returns {boolean} True when a key writes the field.
 */
function writesField(objects, name) {
   return objects.some((object) => Object.keys(object).some((key) => keyNames(key)[0] === name));
}

/**
 * Tell whether any of some objects writes an Adventure's `macros` with something other than an empty list. A key
 * counts by its first segment, as in `writesField`, and its value is read with any update operator unwrapped
 * (`DataFieldOperator.get`). Only a value that is an empty array writes no macro; every other value, a dotted key into
 * the list and a deletion (null) included, counts as writing one.
 * @param {Record<string, unknown>[]} objects - Data objects, patch objects or cleaned changes.
 * @returns {boolean} True when a key may write a macro into the Adventure.
 */
function writesAdventureMacros(objects) {
   return objects.some((object) =>
      Object.entries(object).some(([key, value]) => {
         if (keyNames(key)[0] !== 'macros') {
            return false;
         }
         /** @type {unknown} The value written, an operator unwrapped. */
         const written = foundry.data.operators.DataFieldOperator.get(value);
         return keyNames(key).length > 1 || !Array.isArray(written) || written.length > 0;
      }),
   );
}

/**
 * Tell whether a write sets macro code, which runs when a user executes the macro: a Macro `command` (any value and
 * any op), a Macro `type` changed to `script` in the cleaned changes from another stored type (stored text becomes
 * code; a deleted `type` resets to `chat`), or an Adventure's stored `macros` holding at least one macro (importing
 * the adventure creates those Macros; an empty list creates none).
 * @param {WriteIntent} intent - What the call is about to write.
 * @returns {boolean} True when the write needs `allowMacroExecution`.
 */
function writesMacroCode(intent) {
   /** @type {Record<string, unknown>[]} The raw values and the cleaned changes of every target. */
   const objects = [
      ...(intent.values ?? []),
      ...(intent.targets ?? []).map((target) => target.changes),
   ];
   if (intent.documentName === 'Adventure') {
      return writesAdventureMacros(objects);
   }
   if (intent.documentName !== 'Macro') {
      return false;
   }
   return (
      writesField(objects, 'command') ||
      (intent.targets ?? []).some(
         (target) =>
            target.document._source?.type !== SCRIPT_MACRO_TYPE &&
            Object.entries(target.changes).some(
               ([key, value]) =>
                  keyNames(key)[0] === 'type' &&
                  foundry.data.operators.DataFieldOperator.get(value) === SCRIPT_MACRO_TYPE,
            ),
      )
   );
}

/**
 * Copy written data with every update operator replaced by what it writes: a `ForcedReplacement` by its value and a
 * `ForcedDeletion` by null, so the key it deletes still counts as written.
 * @param {unknown} value - Create data, replace data or cleaned changes.
 * @returns {unknown} The copy, free of operator objects.
 */
function writtenData(value) {
   if (value instanceof foundry.data.operators.ForcedDeletion) {
      return null;
   }
   if (isOperatorObject(value)) {
      return writtenData(foundry.data.operators.DataFieldOperator.get(value));
   }
   if (Array.isArray(value)) {
      return value.map(writtenData);
   }
   if (isPlainObject(value)) {
      return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, writtenData(member)]));
   }
   return value;
}

/**
 * Tell whether the data written to one RegionBehavior stores script code: the behavior becomes of type
 * `executeScript` (created so, or changed to it from another stored type), or a behavior of that type has its
 * `system.source` written. This follows the rule Foundry applies with its `MACRO_SCRIPT` permission
 * (`common/documents/region-behavior.mjs`, `region.mjs`) with one difference: without that permission Foundry also
 * refuses a write that re-states the `executeScript` type of a behavior already of that type, while this rule allows
 * it, the same change-only type rule as for Macros.
 * @param {Record<string, unknown>} data - The data written to the behavior, operators replaced by `writtenData`.
 * @param {Record<string, unknown> | undefined} stored - The stored source of the behavior, none for a new one.
 * @returns {boolean} True when the write stores script code.
 */
function storesBehaviorScript(data, stored) {
   /** @type {unknown} The type the behavior has after the write. */
   const type = 'type' in data ? data.type : stored?.type;
   if (type !== SCRIPT_BEHAVIOR_TYPE) {
      return false;
   }
   return stored?.type !== SCRIPT_BEHAVIOR_TYPE || (isPlainObject(data.system) && 'source' in data.system);
}

/**
 * Tell whether a write stores the code of a script region behavior anywhere in the data it writes: a RegionBehavior
 * itself, the behaviors of a Region, the regions of a Scene, or the stored scenes of an Adventure. Each written
 * behavior is paired with its stored source through the schema (`walkEmbedded`). An update is read from its cleaned
 * changes, which hold every patch expanded against the live document; a create or replace is read from its data.
 * @param {WriteIntent} intent - What the call is about to write.
 * @returns {boolean} True when the write needs `allowMacroExecution`.
 */
function writesRegionScript(intent) {
   /** @type {Array<{ model: object, data: unknown, stored: Record<string, unknown> | undefined }>} Each data tree. */
   const trees =
      intent.targets === undefined
         ? (intent.values ?? []).map((value) => ({
            model: CONFIG[intent.documentName].documentClass,
            data: writtenData(value),
            stored: undefined,
         }))
         : intent.targets.map((target) => ({
            model: target.document.constructor,
            data: writtenData(target.changes),
            stored: target.document._source,
         }));
   /** @type {boolean} Whether a written behavior stores script code. */
   let found = false;
   for (const tree of trees) {
      walkEmbedded(tree.model, tree.data, tree.stored, (model, data, stored) => {
         found ||= model.documentName === REGION_BEHAVIOR && storesBehaviorScript(data, stored);
      });
   }
   return found;
}

/**
 * Tell whether the names of a key or path hold the reserved flag scope: `flags` followed by `wiretap`.
 * @param {string[]} names - The segments from `keyNames`.
 * @returns {boolean} True when `flags.wiretap` appears in the names.
 */
function namesReserveFlagScope(names) {
   return names.some((name, index) => name === FLAGS_KEY && names[index + 1] === FLAG_SCOPE);
}

/**
 * Most values the scan visits; a larger tree is treated as holding everything the scan looks for, so it fails closed.
 * @type {number}
 */
export const WRITE_SCAN_NODES_MAX = 200_000;

/**
 * @typedef {object} WriteScan
 * @property {boolean} password - Whether any key names a password.
 * @property {boolean} ownership - Whether any dot-separated segment of a key is `ownership`.
 * @property {boolean} dataUri - Whether any string is a data URI.
 * @property {boolean} wiretapFlag - Whether any key reaches the reserved `flags.wiretap` scope, dotted or nested, or
 * blanks the whole `flags` object, which would erase the scope with it.
 * @property {boolean} operator - Whether any key or value spells an update operator: a key prefix, a serialized
 * operator or an operator object. Always false when the scan reads cleaned changes (`operators` other than
 * `'refuse'`).
 */

/**
 * @typedef {object} WriteIntent
 * @property {string} documentName - The class of the documents written.
 * @property {unknown[]} [values] - The data objects of a create, or the values of the patches of an update.
 * @property {Array<{ document: object, changes: Record<string, unknown> }>} [targets] - For an update: each live
 * document written and its changes after `cleanChanges`, which carry the operators of the patches as operator objects.
 * @property {unknown[]} [settingTargets] - For a `Setting` write: every key the write would touch, each the key text
 * alone (a value that is not text is refused).
 * @property {'create' | 'change' | 'delete'} action - What the call does to the documents. Only a change or a delete
 * is judged by the write permissions.
 * @property {object[]} [subjects] - The live documents a change or delete writes; required for both.
 * @property {boolean} [drops] - Whether a replace removes embedded documents, which makes it a delete as well.
 * @property {import('~/bridge/approvals/needs.js').NeedList} [needs] - Receives a need for each document and action
 * whose permission is `ask`; required for a change or delete.
 * @property {boolean} [dryRun] - Whether the call only previews; a preview is never judged by the write permissions.
 * @property {boolean} [agentData] - Whether `values` is data an agent gave, which may not hold `_stats`; false for
 * data Wiretap builds itself (a copy by uuid, a backup restore, a replacement built by the import).
 */

/**
 * Walk the values written by a call, without recursion, and report what they contain. Visits at most
 * `WRITE_SCAN_NODES_MAX` values; past that the result reports everything, so a huge value cannot hide a field.
 * @param {unknown[]} values - The data objects or patch values.
 * @param {object} [options] - How to read operators.
 * @param {'refuse' | 'descend' | 'skip'} [options.operators] - How an operator object is read. `refuse` (raw values)
 * reports it. For cleaned changes: `descend` looks through it, `skip` does not enter it, because cleaning fills the
 * defaults of the field inside an operator value.
 * @returns {WriteScan} What the values contain.
 */
export function scanWriteValues(values, { operators = 'refuse' } = {}) {
   /** @type {WriteScan} The findings. */
   const found = {
      password: false,
      ownership: false,
      dataUri: false,
      wiretapFlag: false,
      operator: false,
   };
   /**
    * Values still to visit, each with whether it sits directly under a `flags` key.
    * @type {Array<{ node: unknown, underFlags: boolean }>}
    */
   const pending = values.map((node) => ({
      node,
      underFlags: false,
   }));
   /** @type {number} Count of values scanned so far, bounded by the scan limit. */
   let visited = 0;
   while (pending.length > 0) {
      /** @type {{ node: unknown, underFlags: boolean }} The entry to visit. */
      const entry = pending.pop();
      /** @type {unknown} The value to visit. */
      const node = entry.node;
      visited += 1;
      if (visited > WRITE_SCAN_NODES_MAX) {
         return {
            password: true,
            ownership: true,
            dataUri: true,
            wiretapFlag: true,
            operator: true,
         };
      }
      if (isOperatorObject(node)) {
         if (operators === 'descend') {
            pending.push({
               node: foundry.data.operators.DataFieldOperator.get(node),
               underFlags: entry.underFlags,
            });
         } else if (operators === 'refuse') {
            found.operator = true;
         }
      } else if (typeof node === 'string') {
         if (DATA_URI.test(urlText(node))) {
            found.dataUri = true;
         }
      } else if (Array.isArray(node)) {
         for (const member of node) {
            pending.push({
               node: member,
               underFlags: false,
            });
         }
      } else if (typeof node === 'object' && node !== null) {
         if (isOperatorWrapper(node)) {
            found.operator = true;
         }
         for (const key of Object.keys(node)) {
            /** @type {string[]} The segments the key expands to. */
            const names = keyNames(key);
            if (PASSWORD_KEY.test(key)) {
               found.password = true;
            }
            if (names.includes(OWNERSHIP_KEY)) {
               found.ownership = true;
            }
            if (hasOperatorSegment(key)) {
               found.operator = true;
            }
            if (
               namesReserveFlagScope(names) ||
               (entry.underFlags && names[0] === FLAG_SCOPE) ||
               (names.at(-1) === FLAGS_KEY && !isPlainObject(node[key]) && !isOperatorObject(node[key]))
            ) {
               found.wiretapFlag = true;
            }
            pending.push({
               node: node[key],
               underFlags: names.at(-1) === FLAGS_KEY,
            });
         }
      }
   }
   return found;
}

/**
 * Tell whether written values hold a key segment `_stats` at any depth, without recursion. Keys are read canonically
 * through `keyNames`, so a dotted key and a prefixed spelling count. Visits at most `WRITE_SCAN_NODES_MAX` values and
 * then stops: values that large are refused by the operator rule of `scanWriteValues`, which reports everything past
 * the same bound.
 * @param {unknown[]} values - The data objects, or the patches as the dotted-key objects they write.
 * @returns {boolean} True when a key segment is `_stats`.
 */
function holdsStats(values) {
   /** @type {unknown[]} Values still to visit. */
   const pending = [...values];
   /** @type {number} Count of values visited so far, bounded by the scan limit. */
   let visited = 0;
   while (pending.length > 0 && visited < WRITE_SCAN_NODES_MAX) {
      /** @type {unknown} The value to visit. */
      const node = pending.pop();
      visited += 1;
      if (Array.isArray(node)) {
         pending.push(...node);
      } else if (typeof node === 'object' && node !== null) {
         for (const key of Object.keys(node)) {
            if (keyNames(key).includes(STATS_KEY)) {
               return true;
            }
            pending.push(node[key]);
         }
      }
   }
   return false;
}

/**
 * Build the refusal of a rule that holds whatever the gates say.
 * @param {string} message - The text, at most 256 bytes.
 * @returns {ScriptError} A `GATE_DENIED` error.
 */
function refuse(message) {
   return new ScriptError(GATE_DENIED, message);
}

/**
 * Throw the denial of a gate that is closed.
 * @param {string} name - A gate name from the gate registry.
 * @returns {void}
 * @throws {ScriptError} `GATE_DENIED` naming the gate, when it is closed on this client.
 */
function requireOpen(name) {
   /** @type {ReturnType<typeof requireGate>} The denial, or null when the gate is open. */
   const denial = requireGate(name);
   if (denial !== null) {
      throw refuse(denial.message);
   }
}

/**
 * Judge the write permissions of a change or delete: place each subject in its area and read the permission of that
 * area for each action the write performs. `deny` refuses; `ask` records a need for the caller to put to the GM.
 * A preview and a create are never judged.
 * @param {WriteIntent} intent - What the call is about to write.
 * @param {boolean} removes - Whether a change also removes embedded documents, which makes it a delete as well.
 * @returns {void}
 * @throws {ScriptError} `GATE_DENIED` naming the permission setting that is `deny`.
 */
function judgePermissions(intent, removes) {
   if (intent.dryRun === true || intent.action === 'create') {
      return;
   }
   /** @type {Array<'change' | 'delete'>} The actions the write performs on each subject. */
   const actions = intent.action === 'delete' ? ['delete'] : removes ? ['change', 'delete'] : ['change'];
   for (const subject of intent.subjects) {
      /** @type {import('$shared/writePermissions.js').WriteArea} The area the subject lies in. */
      const area = areaOf(subject);
      for (const action of actions) {
         /** @type {import('$shared/writePermissions.js').WritePermission} What the GM set for this pair. */
         const permission = readPermission(area, action);
         if (permission === 'deny') {
            throw refuse(permissionDenial(area, action));
         }
         if (permission === 'ask') {
            intent.needs.add(needOf(subject, area, action));
         }
      }
   }
}

/**
 * Judge a write. Returns when the write may go ahead and throws the first refusal otherwise; it never writes.
 * @param {WriteIntent} intent - What the call is about to write.
 * @returns {void}
 * @throws {ScriptError} `STATS_READ_ONLY`: agent data that holds `_stats`, before every other rule.
 * @throws {ScriptError} `GATE_DENIED`: an operator spelling, a password field, the reserved flag scope, a Wiretap
 * setting, a write permission set to deny, or a closed gate (a category gate, `allowMacroExecution` for macro or region
 * script code).
 */
export function guardWrite(intent) {
   if (intent.agentData === true && holdsStats(intent.values ?? [])) {
      throw new ScriptError(STATS_READ_ONLY, STATS_MESSAGE);
   }
   /** @type {string} The class written. */
   const documentName = intent.documentName;
   /** @type {WriteScan} What the written values contain. */
   const scan = scanWriteValues(intent.values ?? []);
   /** @type {boolean} Whether an operator of the cleaned changes removes embedded documents. */
   let removes = intent.drops === true;
   /** @type {boolean} Whether the cleaned changes rewrite `flags` or the reserved scope. */
   let reservedFlags = false;
   for (const target of intent.targets ?? []) {
      /** @type {ReturnType<typeof analyzeChanges>} What the operators of the cleaned changes do. */
      const analysis = analyzeChanges(target.document, target.changes);
      removes ||= analysis.operations.size > 0;
      reservedFlags ||= analysis.reservedFlags;
      // The cleaned changes are read twice. The flag scope is read through operator values, where it can hide. The
      // other keys are read outside them, because cleaning fills the defaults of a field inside an operator value.
      scan.wiretapFlag ||= scanWriteValues([target.changes], { operators: 'descend' }).wiretapFlag;
      /** @type {WriteScan} What the cleaned changes hold outside operator values. */
      const cleaned = scanWriteValues([target.changes], { operators: 'skip' });
      scan.password ||= cleaned.password;
      scan.ownership ||= cleaned.ownership;
      scan.dataUri ||= cleaned.dataUri;
   }
   if (scan.operator) {
      throw refuse(`Written data may not spell an update operator (== or -= keys, ${OPERATOR_IDENTIFIER}); use op.`);
   }
   if (scan.wiretapFlag || reservedFlags) {
      throw refuse('The flag scope flags.wiretap is reserved for Wiretap records and cannot be written.');
   }
   if (documentName === 'User' && scan.password) {
      throw refuse('User password fields cannot be written through the bridge, whatever the gate state.');
   }
   /** @type {boolean} Whether a target is the module configuration setting. */
   let moduleConfiguration = false;
   if (documentName === 'Setting') {
      /** @type {unknown[]} The keys the write touches; none is itself a refusal. */
      const targets = intent.settingTargets ?? [];
      if (targets.length === 0) {
         throw refuse(denyWiretapSettingWrite(undefined).message);
      }
      for (const target of targets) {
         /** @type {ReturnType<typeof denyWiretapSettingWrite>} The denial, or null when the key is outside. */
         const denial = denyWiretapSettingWrite(target);
         if (denial !== null) {
            throw refuse(denial.message);
         }
         /** @type {string | null} The key, resolved once more for the module configuration test. */
         const key = resolveSettingKey(target);
         if (key !== null && normalizeSettingKey(key) === MODULE_CONFIGURATION_KEY) {
            moduleConfiguration = true;
         }
      }
   }
   judgePermissions(intent, removes);
   if (documentName === 'User') {
      requireOpen('allowUserWrites');
   }
   if (documentName === 'Setting') {
      requireOpen('allowSettingWrites');
   }
   if (moduleConfiguration) {
      requireOpen('allowModuleConfigWrites');
   }
   if (scan.dataUri && requireGate('allowFileUpload') !== null) {
      throw refuse(DATA_URI_DENIAL);
   }
   if (scan.ownership) {
      requireOpen('allowOwnershipWrites');
   }
   if (writesMacroCode(intent) || writesRegionScript(intent)) {
      requireOpen('allowMacroExecution');
   }
}
