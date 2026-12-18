/**
 * The agent script store: the sidecar file `<root>/.wiretap/agent-scripts.json`, the only home of the scripts agents
 * save with `save_script`.
 *
 * Format: `{ version: 1, entries: AgentScriptEntry[] }`, written whole by `formatAgentScriptsFile` with mode 0o600
 * (the mode applies only when the file is created; Windows relies on the module directory ACL). Each save appends a new
 * version of its name and disables the older ones; `disable` turns an entry off. No code path removes an entry or the
 * file: the store has no removal method, and the file is only ever overwritten with content that keeps every entry.
 * The GM can move the file to the recycle bin by hand and restart the sidecar to start an empty store.
 *
 * Guidelines, never refusals: code over `AGENT_SCRIPT_CODE_MAX_BYTES` UTF-8 bytes and a save that makes the file pass
 * `AGENT_SCRIPTS_FILE_MAX_BYTES` are saved with a warning, as are the definition's best practices (description,
 * result budget, schema and listed size); the save returns the warnings and logs one line each.
 *
 * The file's content is loaded once, when the store is created (each write re-reads it only to detect a change). A file
 * that is a symbolic link, unreadable, not JSON, of another shape, or holding a malformed entry, an entry whose hash
 * differs from its code, a repeated name and version or two enabled entries of one name makes the store unusable:
 * nothing is listed, every save and disable is refused and the file is never rewritten. The `sha256` lives in the same
 * file as the code, so it catches a change that did not come through `save_script` (a hand edit, a torn write), not a
 * local process that rewrites both.
 *
 * Before each write the store reads the file again and refuses the write when the text differs from the text it last
 * read or wrote (a missing file counts as a state of its own), so two stores on one module root, for example two
 * sidecars, never erase each other's entries, and a file moved away by hand is not written back. The sidecar must be
 * restarted to read the changed file.
 *
 * Residual risks: `.wiretap` and the file are checked with `lstat` before the write, but the check and the write are
 * separate calls (time-of-check to time-of-use), so a link swapped in between is not caught; no `O_NOFOLLOW` open is
 * used. The same gap exists for the MCP config file (`server/mcpConfigFile.ts`). The changed-file check and the write
 * are separate calls too, so a write by another process between them is lost. The write overwrites the file in place,
 * so a write that fails partway leaves a cut-short file on disk: memory is unchanged, but the next start finds the
 * store unusable and the entries on disk are lost.
 */

import fs from 'node:fs';
import path from 'node:path';
import { getBudget } from '../shared/budgets.js';
import { AGENT_SCRIPT_INVALID } from '../shared/protocol.js';
import { AGENT_PREFIX, type ScriptDefinition } from '../shared/scripts.js';
import { sha256Hex } from '../shared/skills.js';
import { utf8Bytes } from '../shared/utf8.js';
import { cleanForLog, describeCause } from './logText.ts';
import { defaultConfigRoot, ensureWiretapDir, refuseSymbolicLink } from './mcpConfigFile.ts';
import { sanitizeAgentDefinition, type AgentToolOutcome, type RegistryTool } from './toolRegistry.ts';
import { truncateUtf8 } from './utf8.ts';

/** The file name of the store inside `.wiretap`. */
export const AGENT_SCRIPTS_FILE_NAME: string = 'agent-scripts.json';

/** The format version of the store file; a file of another version is unusable. */
export const AGENT_SCRIPTS_FORMAT_VERSION: number = 1;

/** The guideline for saved code, in UTF-8 bytes; larger code is saved with a warning. */
export const AGENT_SCRIPT_CODE_MAX_BYTES: number = 8000;

/** The guideline for the store file, in UTF-8 bytes; a save that makes the file larger is written with a warning. */
export const AGENT_SCRIPTS_FILE_MAX_BYTES: number = 1_000_000;

/** The store file could not be read or judged, so nothing is listed and saving is off. */
export const AGENT_SCRIPTS_UNUSABLE: string = 'AGENT_SCRIPTS_UNUSABLE';

/** No enabled entry has the name a disable names. */
export const AGENT_SCRIPT_NOT_FOUND: string = 'AGENT_SCRIPT_NOT_FOUND';

/** The store file could not be written; the store is unchanged. */
export const AGENT_SCRIPTS_WRITE_FAILED: string = 'AGENT_SCRIPTS_WRITE_FAILED';

/**
 * The bound of every refusal message, in UTF-8 bytes. No reason the validator gives today is over it (its texts are
 * fixed phrases and quoted caller text is cut short); the validator's reason is still cut to it, so a longer reason
 * cannot break the bound.
 */
const MESSAGE_MAX_BYTES: number = 256;

/** The bound of a reason in a log line, in UTF-8 bytes. */
const REASON_LOG_BYTES: number = 200;

/** The bound of a script name quoted in a message or log line, in UTF-8 bytes. */
const NAME_LOG_BYTES: number = 64;

/** The highest version a saved script can have: the validator accepts at most nine digits per version part. */
const VERSION_MAX: number = 999_999_999;

/** The fields of a stored entry that must be present. */
const REQUIRED_ENTRY_FIELDS: readonly string[] = Object.freeze([
   'name',
   'version',
   'sha256',
   'code',
   'description',
   'inputSchema',
   'requires',
   'mutates',
   'savedAt',
   'enabled',
]);

/** The fields of a stored entry that may be absent. */
const OPTIONAL_ENTRY_FIELDS: readonly string[] = Object.freeze([
   'gate',
   'budgetBytes',
]);

/**
 * Registry-definition fields a saved script cannot have. An entry that carries one is well-formed for the file but is
 * not listed, as an entry the validator refuses.
 */
const UNLISTED_ENTRY_FIELDS: readonly string[] = Object.freeze([
   'handleArgs',
   'requiresUserInteraction',
   'destructive',
]);

/** A SHA-256 digest as 64 lowercase hex digits. */
const SHA256_PATTERN: RegExp = /^[0-9a-f]{64}$/;

/** The refusal of a store that could not read its file. */
const UNUSABLE_MESSAGE: string = `The saved-script file ${AGENT_SCRIPTS_FILE_NAME} could not be read, so saving is `
   + 'off; the GM can move it from the module\'s .wiretap folder to the recycle bin by hand and restart the sidecar.';

/** The refusal of a write over a file that changed on disk after the store read it. */
const CHANGED_MESSAGE: string = 'The saved-script file changed on disk after the sidecar read it; restart the sidecar '
   + 'to read it again. Nothing changed.';

/** The refusal of a write that threw. */
const WRITE_FAILED_MESSAGE: string = 'The saved-script file could not be written; nothing changed.';

/** One saved script version as the store file holds it. */
export interface AgentScriptEntry {
   /** The full tool name, `agent__<name>`. */
   name: string;
   /** The version, an integer counted from 1 per name. */
   version: number;
   /** The SHA-256 of the UTF-8 code, 64 lowercase hex digits. */
   sha256: string;
   /** The script body. */
   code: string;
   /** The one-line tool description. */
   description: string;
   /** The JSON Schema of the arguments. */
   inputSchema: Record<string, unknown>;
   /** Where the script runs. */
   requires: 'api' | 'dom';
   /** Whether the script changes the world. */
   mutates: boolean;
   /** The gate a call must pass, when one is declared. */
   gate?: string;
   /** The result budget in bytes, when one is declared. */
   budgetBytes?: number;
   /** When the version was saved, as ISO 8601 text. */
   savedAt: string;
   /** Whether the version is the one listed for its name. */
   enabled: boolean;
}

/** The whole content of the store file. */
export interface AgentScriptsFile {
   /** The format version, always 1. */
   version: 1;
   /** Every saved version, in save order. */
   entries: AgentScriptEntry[];
}

/** What a save asks to store. */
export interface AgentScriptInput {
   /** The full tool name, `agent__<name>`. */
   name: string;
   /** The one-line tool description. */
   description: string;
   /** The JSON Schema of the arguments. */
   inputSchema: Record<string, unknown>;
   /** The script body. */
   code: string;
   /** Where the script runs. */
   requires: 'api' | 'dom';
   /** Whether the script changes the world. */
   mutates: boolean;
   /** The gate a call must pass. */
   gate?: string;
   /** The result budget in bytes. */
   budgetBytes?: number;
}

/** An enabled entry the validator accepted, with its listable tool and normalized definition. */
export interface AgentScriptListing {
   /** A copy of the stored entry. */
   entry: AgentScriptEntry;
   /** The tool as the sessions list it. */
   tool: RegistryTool;
   /** The validator's normalized definition. */
   definition: ScriptDefinition;
}

/** A refused save or disable. */
export type StoreFailure = { ok: false; code: string; message: string };

/** The outcome of a save: the name, the new version and the warnings when there are any, or the refusal. */
export type SaveOutcome = { ok: true; name: string; version: number; warnings?: string[] } | StoreFailure;

/** The outcome of a disable: the name and the disabled version, or the refusal. */
export type DisableOutcome = { ok: true; name: string; disabled: number } | StoreFailure;

/** The options of `createAgentScriptStore`. */
export interface AgentScriptStoreOptions {
   /** The directory that holds `.wiretap/`; defaults to the module root. */
   root?: string;
   /** Receives each log line; defaults to `console.log`. */
   log?: (line: string) => void;
   /** The clock of `savedAt`; defaults to `new Date()`. */
   now?: () => Date;
}

/** The agent script store. */
export interface AgentScriptStore {
   /** The absolute path of the store file. */
   file: string;
   /** Whether the file was read and judged usable. */
   usable(): boolean;
   /** The accepted enabled entries, in file order. */
   listed(): AgentScriptListing[];
   /** The accepted enabled entry of a full name. */
   find(name: string): AgentScriptListing | undefined;
   /** Save a new version of a script. */
   save(input: AgentScriptInput): SaveOutcome;
   /** Disable the enabled entry of a full name. */
   disable(name: string): DisableOutcome;
   /** Run a listener after each save and disable that wrote; returns the unsubscribe function. */
   subscribe(listener: () => void): () => void;
}

/** The outcome of reading the store file. */
type LoadOutcome = { ok: true; content: AgentScriptsFile; text: string | null } | { ok: false; reason: string };

/** The verdict on parsed file content. */
type JudgeOutcome = { ok: true; content: AgentScriptsFile } | { ok: false; reason: string };

/**
 * Serialize the store content as it is written: JSON with three-space indentation and a final newline.
 * @param {AgentScriptsFile} content - The content to write.
 * @returns {string} The file text.
 */
export function formatAgentScriptsFile(content: AgentScriptsFile): string {
   return JSON.stringify(content, null, 3) + '\n';
}

/**
 * Whether a value is a plain object, not null and not an array.
 * @param {unknown} value - The value to test.
 * @returns {boolean} True for a non-array object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether a parsed entry has exactly the fields of `AgentScriptEntry`, each of its type. The fields in
 * `UNLISTED_ENTRY_FIELDS` are allowed too; the entry is then not listed.
 * @param {unknown} entry - The parsed entry.
 * @returns {boolean} True when the entry is well-formed.
 */
function isWellFormedEntry(entry: unknown): entry is AgentScriptEntry {
   if (!isRecord(entry)) {
      return false;
   }
   for (const key of Object.keys(entry)) {
      if (!REQUIRED_ENTRY_FIELDS.includes(key) && !OPTIONAL_ENTRY_FIELDS.includes(key)
         && !UNLISTED_ENTRY_FIELDS.includes(key)) {
         return false;
      }
   }
   for (const key of REQUIRED_ENTRY_FIELDS) {
      if (!Object.hasOwn(entry, key)) {
         return false;
      }
   }
   return typeof entry.name === 'string'
      && Number.isSafeInteger(entry.version) && (entry.version as number) > 0
      && typeof entry.sha256 === 'string' && SHA256_PATTERN.test(entry.sha256)
      && typeof entry.code === 'string'
      && typeof entry.description === 'string'
      && isRecord(entry.inputSchema)
      && typeof entry.requires === 'string'
      && typeof entry.mutates === 'boolean'
      && (!Object.hasOwn(entry, 'gate') || typeof entry.gate === 'string')
      && (!Object.hasOwn(entry, 'budgetBytes') || Number.isInteger(entry.budgetBytes))
      && typeof entry.savedAt === 'string'
      && typeof entry.enabled === 'boolean';
}

/**
 * Judge parsed file content: its shape, each entry's fields and hash, and the name and version rules.
 * @param {unknown} parsed - The parsed file.
 * @returns {JudgeOutcome} The content, or the reason it is unusable.
 */
function judgeContent(parsed: unknown): JudgeOutcome {
   if (!isRecord(parsed) || Object.keys(parsed).length !== 2 || parsed.version !== AGENT_SCRIPTS_FORMAT_VERSION
      || !Array.isArray(parsed.entries)) {
      return {
         ok: false,
         reason: 'the file is not { version: 1, entries: [...] }',
      };
   }
   // The name and version pairs seen so far, each as a JSON pair.
   const versions: Set<string> = new Set();
   // The names that have an enabled entry so far.
   const enabled: Set<string> = new Set();
   for (let index: number = 0; index < parsed.entries.length; index += 1) {
      // The entry being judged.
      const entry: unknown = parsed.entries[index];
      if (!isWellFormedEntry(entry)) {
         return {
            ok: false,
            reason: `entry ${index} is malformed`,
         };
      }
      if (sha256Hex(entry.code) !== entry.sha256) {
         return {
            ok: false,
            reason: `entry ${index} does not match its sha256`,
         };
      }
      // The entry's name and version as one key.
      const key: string = JSON.stringify([
         entry.name,
         entry.version,
      ]);
      if (versions.has(key)) {
         return {
            ok: false,
            reason: `entry ${index} repeats ${entry.name} version ${entry.version}`,
         };
      }
      versions.add(key);
      if (entry.enabled) {
         if (enabled.has(entry.name)) {
            return {
               ok: false,
               reason: `${entry.name} has more than one enabled entry`,
            };
         }
         enabled.add(entry.name);
      }
   }
   return {
      ok: true,
      content: parsed as unknown as AgentScriptsFile,
   };
}

/**
 * Read and judge the store file. A missing file is an empty store; nothing is created.
 * @param {string} root - The directory that holds `.wiretap/`.
 * @param {string} file - The store file path.
 * @returns {LoadOutcome} The content, or the reason it is unusable.
 */
function loadFile(root: string, file: string): LoadOutcome {
   try {
      refuseSymbolicLink(path.join(root, '.wiretap'), 'read the agent scripts');
      refuseSymbolicLink(file, 'read the agent scripts');
   } catch (error) {
      // `refuseSymbolicLink` throws a plain Error for a link and passes an `lstat` failure through with its code.
      if ((error as NodeJS.ErrnoException).code === undefined) {
         return {
            ok: false,
            reason: '.wiretap or the file is a symbolic link',
         };
      }
      return {
         ok: false,
         reason: `the file could not be read: ${describeCause(error)}`,
      };
   }
   // The file text.
   let text: string;
   try {
      text = fs.readFileSync(file, 'utf8');
   } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
         return {
            ok: true,
            content: {
               version: 1,
               entries: [],
            },
            text: null,
         };
      }
      return {
         ok: false,
         reason: `the file could not be read: ${describeCause(error)}`,
      };
   }
   // The parsed file.
   let parsed: unknown;
   try {
      parsed = JSON.parse(text);
   } catch {
      return {
         ok: false,
         reason: 'the file is not valid JSON',
      };
   }
   // The verdict on the parsed file.
   const judged: JudgeOutcome = judgeContent(parsed);
   if (!judged.ok) {
      return judged;
   }
   return {
      ok: true,
      content: judged.content,
      text,
   };
}

/**
 * Read the store file's current text for the changed-file check.
 * @param {string} file - The store file path.
 * @returns {string | null} The text, or null when the file is missing.
 * @throws {Error} When the file exists but cannot be read.
 */
function readCurrentText(file: string): string | null {
   try {
      return fs.readFileSync(file, 'utf8');
   } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
         return null;
      }
      throw error;
   }
}

/**
 * Build the registry definition of an entry from its `AgentScriptEntry` fields only.
 * @param {AgentScriptEntry} entry - The stored entry.
 * @returns {Record<string, unknown>} The definition the validator judges.
 */
function definitionOf(entry: AgentScriptEntry): Record<string, unknown> {
   return {
      name: entry.name,
      version: `${entry.version}.0.0`,
      description: entry.description,
      inputSchema: entry.inputSchema,
      result: { budgetBytes: entry.budgetBytes ?? getBudget('RESULT_HARD_CAP_DEFAULT_BYTES').value },
      requires: entry.requires,
      mutates: entry.mutates,
      ...(entry.gate === undefined ? {} : { gate: entry.gate }),
   };
}

/**
 * Judge one enabled entry for listing: an entry carrying a field a saved script cannot have is refused, any other is
 * judged by `sanitizeAgentDefinition`.
 * @param {AgentScriptEntry} entry - The enabled entry.
 * @returns {AgentToolOutcome} The tool and definition, or the reason the entry is not listed.
 */
function judgeEntry(entry: AgentScriptEntry): AgentToolOutcome {
   for (const key of UNLISTED_ENTRY_FIELDS) {
      if (Object.hasOwn(entry, key)) {
         return {
            ok: false,
            reason: `${key} is not a field of a saved script`,
         };
      }
   }
   return sanitizeAgentDefinition(definitionOf(entry), entry.sha256);
}

/**
 * Build a refusal.
 * @param {string} code - The error code.
 * @param {string} message - The message, at most 256 bytes.
 * @returns {StoreFailure} The refusal.
 */
function failure(code: string, message: string): StoreFailure {
   return {
      ok: false,
      code,
      message,
   };
}

/**
 * Create the agent script store: read and judge the file once, then serve listings, saves and disables.
 * @param {AgentScriptStoreOptions} [options] - The root, the log sink and the clock.
 * @returns {AgentScriptStore} The store.
 */
export function createAgentScriptStore(options: AgentScriptStoreOptions = {}): AgentScriptStore {
   // The directory that holds `.wiretap/`.
   const root: string = options.root ?? defaultConfigRoot();
   // The log sink.
   const log: (line: string) => void = options.log ?? ((line: string): void => console.log(line));
   // The clock of `savedAt`.
   const now: () => Date = options.now ?? ((): Date => new Date());
   // The store file path.
   const file: string = path.join(root, '.wiretap', AGENT_SCRIPTS_FILE_NAME);
   // The listeners run after each change.
   const listeners: Set<() => void> = new Set();
   // The outcome of reading the file.
   const loaded: LoadOutcome = loadFile(root, file);
   if (!loaded.ok) {
      log(`Wiretap sidecar | agent scripts unusable, no saved tool is listed and saving is off: `
         + cleanForLog(loaded.reason, REASON_LOG_BYTES));
   }
   // The content the file holds; empty for an unusable store, which never writes.
   let content: AgentScriptsFile = loaded.ok
      ? loaded.content
      : {
         version: 1,
         entries: [],
      };
   // The accepted enabled entries, in file order.
   let listings: AgentScriptListing[] = [];
   // The file text this store last read or wrote; null while the file was missing.
   let seenText: string | null = loaded.ok ? loaded.text : null;

   /**
    * Judge every enabled entry of the content and keep the accepted ones.
    * @param {boolean} logRefusals - Whether to log each refused entry; true only for the load.
    * @returns {void}
    */
   function judgeAll(logRefusals: boolean): void {
      listings = [];
      for (const entry of content.entries) {
         if (!entry.enabled) {
            continue;
         }
         // The verdict on the entry.
         const outcome: AgentToolOutcome = judgeEntry(entry);
         if (outcome.ok) {
            listings.push({
               entry,
               tool: outcome.tool,
               definition: outcome.definition,
            });
         } else if (logRefusals) {
            log(`Wiretap sidecar | agent script ${cleanForLog(entry.name, NAME_LOG_BYTES)} version ${entry.version} `
               + `is not listed: ${cleanForLog(outcome.reason, REASON_LOG_BYTES)}`);
         }
      }
   }

   /**
    * Copy a listing so a caller cannot change the store's entry.
    * @param {AgentScriptListing} listing - The held listing.
    * @returns {AgentScriptListing} A listing with a copied entry.
    */
   function copyListing(listing: AgentScriptListing): AgentScriptListing {
      return {
         entry: structuredClone(listing.entry),
         tool: listing.tool,
         definition: listing.definition,
      };
   }

   /**
    * Write the next content and, only once the write succeeded, take it as the store's content.
    * @param {AgentScriptsFile} next - The content to write.
    * @param {string} text - Its file text.
    * @returns {StoreFailure | null} The refusal when the file changed on disk or the write threw, else null.
    */
   function commit(next: AgentScriptsFile, text: string): StoreFailure | null {
      try {
         if (readCurrentText(file) !== seenText) {
            log('Wiretap sidecar | agent scripts not written: the file changed on disk after it was read');
            return failure(AGENT_SCRIPTS_WRITE_FAILED, CHANGED_MESSAGE);
         }
         ensureWiretapDir(root);
         refuseSymbolicLink(file, 'write the agent scripts');
         fs.writeFileSync(file, text, { mode: 0o600 });
      } catch (error) {
         log(`Wiretap sidecar | agent scripts could not be written: ${describeCause(error)}`);
         return failure(AGENT_SCRIPTS_WRITE_FAILED, WRITE_FAILED_MESSAGE);
      }
      content = next;
      seenText = text;
      judgeAll(false);
      return null;
   }

   /**
    * Run every listener; a throwing listener is logged and skipped.
    * @returns {void}
    */
   function notify(): void {
      for (const listener of [...listeners]) {
         try {
            listener();
         } catch (error) {
            log(`Wiretap sidecar | agent script listener failed: ${describeCause(error)}`);
         }
      }
   }

   /**
    * Save a new enabled version of a script and disable its older versions.
    * @param {AgentScriptInput} input - The script to save.
    * @returns {SaveOutcome} The name and new version, or the refusal.
    */
   function save(input: AgentScriptInput): SaveOutcome {
      if (!loaded.ok) {
         return failure(AGENT_SCRIPTS_UNUSABLE, UNUSABLE_MESSAGE);
      }
      // The code size in UTF-8 bytes.
      const codeBytes: number = utf8Bytes(input.code);
      // The guidelines the save passes, in the order they are returned and logged.
      const warnings: string[] = [];
      if (codeBytes > AGENT_SCRIPT_CODE_MAX_BYTES) {
         warnings.push(`code is ${codeBytes} bytes, over the ${AGENT_SCRIPT_CODE_MAX_BYTES}-byte guideline`);
      }
      // The new version: one past the highest version of the name in the file.
      const version: number = 1 + content.entries
         .filter((entry: AgentScriptEntry): boolean => entry.name === input.name)
         .reduce((highest: number, entry: AgentScriptEntry): number => Math.max(highest, entry.version), 0);
      if (version > VERSION_MAX) {
         return failure(AGENT_SCRIPT_INVALID, `${cleanForLog(input.name, NAME_LOG_BYTES)} already has version `
            + `${version - 1}; a saved script's version may be at most ${VERSION_MAX}; save it under another name.`);
      }
      // The new entry as the caller gave it; judged before it is copied, because the depth check must come before any
      // recursive step (the copy is one) reads the schema.
      const draft: AgentScriptEntry = {
         name: input.name,
         version,
         sha256: sha256Hex(input.code),
         code: input.code,
         description: input.description,
         inputSchema: input.inputSchema,
         requires: input.requires,
         mutates: input.mutates,
         ...(input.gate === undefined ? {} : { gate: input.gate }),
         ...(input.budgetBytes === undefined ? {} : { budgetBytes: input.budgetBytes }),
         savedAt: now().toISOString(),
         enabled: true,
      };
      // The validator's verdict on the new entry.
      const judged: AgentToolOutcome = sanitizeAgentDefinition(definitionOf(draft), draft.sha256);
      if (!judged.ok) {
         return failure(AGENT_SCRIPT_INVALID, truncateUtf8(judged.reason, MESSAGE_MAX_BYTES));
      }
      // The new entry, a copy so the held content never shares the caller's objects.
      const entry: AgentScriptEntry = structuredClone(draft);
      warnings.push(...judged.warnings);
      // The next content: every older entry of the name disabled, then the new entry.
      const next: AgentScriptsFile = {
         version: 1,
         entries: [
            ...content.entries.map((held: AgentScriptEntry): AgentScriptEntry => (held.name === entry.name
               ? {
                  ...held,
                  enabled: false,
               }
               : held)),
            entry,
         ],
      };
      // The next file text.
      const text: string = formatAgentScriptsFile(next);
      // The size of the next file text in UTF-8 bytes.
      const fileBytes: number = utf8Bytes(text);
      if (fileBytes > AGENT_SCRIPTS_FILE_MAX_BYTES) {
         warnings.push(
            `the agent script store is ${fileBytes} bytes, over the ${AGENT_SCRIPTS_FILE_MAX_BYTES}-byte guideline`,
         );
      }
      // The refusal of a failed write.
      const written: StoreFailure | null = commit(next, text);
      if (written !== null) {
         return written;
      }
      log(`Wiretap sidecar | agent script ${entry.name} version ${version} saved`);
      for (const warning of warnings) {
         log(`Wiretap sidecar | agent script ${entry.name} version ${version} warning: `
            + cleanForLog(warning, REASON_LOG_BYTES));
      }
      notify();
      return {
         ok: true,
         name: entry.name,
         version,
         ...(warnings.length === 0 ? {} : { warnings }),
      };
   }

   /**
    * Disable the enabled entry of a full name; the entry stays in the file.
    * @param {string} name - The full tool name.
    * @returns {DisableOutcome} The name and the disabled version, or the refusal.
    */
   function disable(name: string): DisableOutcome {
      if (!loaded.ok) {
         return failure(AGENT_SCRIPTS_UNUSABLE, UNUSABLE_MESSAGE);
      }
      // The enabled entry of the name, accepted by the validator or not.
      const target: AgentScriptEntry | undefined = content.entries
         .find((entry: AgentScriptEntry): boolean => entry.enabled && entry.name === name);
      if (target === undefined) {
         return failure(AGENT_SCRIPT_NOT_FOUND, `No enabled saved script named `
            + `"${cleanForLog(name, NAME_LOG_BYTES)}"; list the tools to see the ${AGENT_PREFIX} names.`);
      }
      // The next content.
      const next: AgentScriptsFile = {
         version: 1,
         entries: content.entries.map((entry: AgentScriptEntry): AgentScriptEntry => (entry === target
            ? {
               ...entry,
               enabled: false,
            }
            : entry)),
      };
      // The refusal of a failed write.
      const written: StoreFailure | null = commit(next, formatAgentScriptsFile(next));
      if (written !== null) {
         return written;
      }
      log(`Wiretap sidecar | agent script ${cleanForLog(target.name, NAME_LOG_BYTES)} version ${target.version} `
         + 'disabled');
      notify();
      return {
         ok: true,
         name: target.name,
         disabled: target.version,
      };
   }

   if (loaded.ok) {
      judgeAll(true);
   }

   return {
      file,
      usable: (): boolean => loaded.ok,
      listed: (): AgentScriptListing[] => listings.map(copyListing),
      find: (name: string): AgentScriptListing | undefined => {
         // The accepted enabled listing of the name.
         const listing: AgentScriptListing | undefined = listings
            .find((held: AgentScriptListing): boolean => held.entry.name === name);
         return listing === undefined ? undefined : copyListing(listing);
      },
      save,
      disable,
      subscribe: (listener: () => void): (() => void) => {
         listeners.add(listener);
         return (): void => {
            listeners.delete(listener);
         };
      },
   };
}
