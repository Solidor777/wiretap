import fs from 'node:fs';
import path from 'node:path';
import trash from 'trash';
import { WRITE_LOG_UUIDS_MAX, WRITTEN_UUIDS_KEY } from '../shared/protocol.js';
import { describeCause } from './logText.ts';
import { defaultConfigRoot, ensureWiretapDir } from './mcpConfigFile.ts';

/*
 * The write log: one JSON line per mutating tool call in `<root>/.wiretap/write-log.jsonl`, naming the tool, the
 * endpoint kind, the MCP session key, the document uuids and changed paths the tool's ack names, and the result code.
 * It never holds document values: only strings under a `uuid` key, the first item of each `rows` entry, the strings of
 * a `changed` array and the strings of the written-uuids list (`WRITTEN_UUIDS_KEY`) are read from an ack. The line of a
 * failed call names the documents the GM client's error says were already written. A full file is moved to the recycle
 * bin with `trash` and a new one starts; this module is one of the three importers of `trash` (with
 * `server/backups.ts` and `server/skillFolder.ts`).
 */

// The log file's name inside `<root>/.wiretap/`.
export const WRITE_LOG_FILE_NAME: string = 'write-log.jsonl';

// The file size, in bytes, that a new line may not take the file past; the full file is recycled first.
export const WRITE_LOG_ROTATE_BYTES: number = 5_000_000;

// Most changed paths one line lists; `pathCount` counts them all.
export const WRITE_LOG_PATHS_MAX: number = 20;

// Entries one read returns when the query names no limit.
export const WRITE_LOG_READ_DEFAULT: number = 50;

// Most entries one read returns; a larger limit is read as this.
export const WRITE_LOG_READ_MAX: number = 200;

/** One line of the write log. */
export interface WriteLogEntry {
   /** When the call ended, ISO 8601. */
   time: string;
   /** The tool name. */
   tool: string;
   /** The kind of the endpoint that ran the call; null for a sidecar tool or a call that ended before one ran it. */
   endpoint: 'human' | 'agent' | null;
   /** The MCP session's connection key; null when the call had none. */
   session: string | null;
   /** The first uuids the ack names, or the first a failed call had already written. */
   uuids: string[];
   /** How many distinct uuids the ack names, or how many documents a failed call had already written. */
   uuidCount: number;
   /** The first changed paths the ack names. */
   paths: string[];
   /** How many distinct changed paths the ack names. */
   pathCount: number;
   /** `OK` for a call that succeeded, else the code of the error that ended it. */
   code: string;
   /** Present, and true, only for a dry run. */
   dryRun?: true;
}

/** The injectable settings of a write log. */
export interface WriteLogOptions {
   /** The directory that contains `.wiretap/` (default: the module root). */
   root?: string;
   /** The size a new line may not take the file past (default `WRITE_LOG_ROTATE_BYTES`). */
   rotateBytes?: number;
   /** The clock of the `time` field, in epoch milliseconds (default `Date.now`). */
   now?: () => number;
   /** Moves a full file to the recycle bin (default: the `trash` package). */
   trash?: (file: string) => Promise<void>;
   /** Receives one sidecar log line per failed append (default `console.log`). */
   log?: (line: string) => void;
}

/** What a read asks for. */
export interface WriteLogQuery {
   /** Only entries of this tool. */
   tool?: string;
   /** Only entries whose `uuids` hold this uuid. */
   uuid?: string;
   /** Most entries returned (default `WRITE_LOG_READ_DEFAULT`, at most `WRITE_LOG_READ_MAX`). */
   limit?: number;
   /** The `nextCursor` of the previous page. */
   cursor?: string;
}

/** One page of a read, newest first. */
export interface WriteLogPage {
   /** The entries of the page. */
   entries: WriteLogEntry[];
   /** The cursor of the next page; absent on the last page. */
   nextCursor?: string;
}

/** The write log. */
export interface WriteLog {
   /** Writes one line; never rejects (a failure is logged). */
   append(entry: Omit<WriteLogEntry, 'time'>): Promise<void>;
   /** Reads one page of the current file, newest first. */
   read(query: WriteLogQuery): Promise<WriteLogPage>;
}

/** The documents a failed call had already written, as the GM client's error names them. */
export interface WrittenDocuments {
   /** The first uuids, at most `WRITE_LOG_UUIDS_MAX`. */
   uuids: string[];
   /** How many documents were written. */
   count: number;
}

/** What a call ended with, as `entryOf` reads it. */
export interface WriteLogOutcome {
   /** The tool's ack; read for uuids and changed paths only. */
   result?: unknown;
   /** `OK` or the error code. */
   code: string;
   /** What a failed call had already written; absent for a call that succeeded or wrote nothing. */
   written?: WrittenDocuments;
   /** Whether the call asked for a dry run. */
   dryRun?: boolean;
}

/** Where a call ran and which session made it. */
export interface WriteLogCall {
   /** The endpoint kind, or null. */
   endpoint: 'human' | 'agent' | null;
   /** The session's connection key, or null. */
   session: string | null;
}

/**
 * Collect the uuids and changed paths an ack names: every string under a key `uuid`, the first item of each array
 * row under a key `rows` (the delete preview), every string in an array under the written-uuids key
 * (`WRITTEN_UUIDS_KEY`) and every string in an array under a key `changed`. The walk uses an explicit stack, so a
 * deeply nested ack from a client cannot exhaust the call stack.
 * @param {unknown} result - The ack.
 * @returns {{ uuids: Set<string>, paths: Set<string> }} The distinct uuids and paths in the order found.
 */
function collect(result: unknown): { uuids: Set<string>; paths: Set<string> } {
   // The distinct uuids found.
   const uuids: Set<string> = new Set();
   // The distinct changed paths found.
   const paths: Set<string> = new Set();
   // The values still to visit.
   const stack: unknown[] = [result];
   while (stack.length > 0) {
      // The value visited now.
      const value: unknown = stack.pop();
      if (Array.isArray(value)) {
         for (let index = value.length - 1; index >= 0; index -= 1) {
            stack.push(value[index]);
         }
         continue;
      }
      if (typeof value !== 'object' || value === null) {
         continue;
      }
      // The key and value pairs of the object.
      const entries: [string, unknown][] = Object.entries(value);
      for (const [key, child] of entries) {
         if (key === 'uuid' && typeof child === 'string') {
            uuids.add(child);
         } else if (key === 'rows' && Array.isArray(child)) {
            for (const row of child) {
               if (Array.isArray(row) && typeof row[0] === 'string') {
                  uuids.add(row[0]);
               }
            }
         } else if (key === WRITTEN_UUIDS_KEY && Array.isArray(child)) {
            for (const item of child) {
               if (typeof item === 'string') {
                  uuids.add(item);
               }
            }
         } else if (key === 'changed' && Array.isArray(child)) {
            for (const item of child) {
               if (typeof item === 'string') {
                  paths.add(item);
               }
            }
         }
      }
      for (let index = entries.length - 1; index >= 0; index -= 1) {
         stack.push(entries[index][1]);
      }
   }
   return {
      uuids,
      paths,
   };
}

/**
 * Remove the written-uuids list (`WRITTEN_UUIDS_KEY`) from a tool result before the agent sees it; the write log line
 * has already read it. Every other key stays, in order. A result that is not an object, or has no such key, is returned
 * as it is.
 * @param {unknown} result - The tool's result, as its GM client acked it.
 * @returns {unknown} The result the agent is shown.
 */
export function withoutWrittenUuids(result: unknown): unknown {
   if (typeof result !== 'object' || result === null || !Object.hasOwn(result, WRITTEN_UUIDS_KEY)) {
      return result;
   }
   return Object.fromEntries(Object.entries(result).filter(([key]) => key !== WRITTEN_UUIDS_KEY));
}

/**
 * Build the line of one call, without its time: the uuids and changed paths its ack names (at most
 * `WRITE_LOG_UUIDS_MAX` and `WRITE_LOG_PATHS_MAX` listed, all counted) and its code. A failed call has no ack, so its
 * uuids are those its error says were already written. No other ack value is kept.
 * @param {string} tool - The tool name.
 * @param {WriteLogOutcome} outcome - The ack or what a failed call wrote, the code and whether it was a dry run.
 * @param {WriteLogCall} call - The endpoint kind and the session key.
 * @returns {Omit<WriteLogEntry, 'time'>} The entry; `dryRun` is present only for a dry run.
 */
export function entryOf(tool: string, outcome: WriteLogOutcome, call: WriteLogCall): Omit<WriteLogEntry, 'time'> {
   // The uuids and paths of the ack.
   const found: { uuids: Set<string>; paths: Set<string> } = collect(outcome.result);
   // The entry being built.
   const entry: Omit<WriteLogEntry, 'time'> = {
      tool,
      endpoint: call.endpoint,
      session: call.session,
      uuids: outcome.written?.uuids ?? [...found.uuids].slice(0, WRITE_LOG_UUIDS_MAX),
      uuidCount: outcome.written?.count ?? found.uuids.size,
      paths: [...found.paths].slice(0, WRITE_LOG_PATHS_MAX),
      pathCount: found.paths.size,
      code: outcome.code,
   };
   if (outcome.dryRun === true) {
      entry.dryRun = true;
   }
   return entry;
}

/**
 * Read the size of a file, 0 when it does not exist.
 * @param {string} file - The file path.
 * @returns {Promise<number>} The size in bytes.
 */
async function sizeOf(file: string): Promise<number> {
   try {
      return (await fs.promises.stat(file)).size;
   } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
         return 0;
      }
      throw error;
   }
}

/**
 * Read the lines of the log file that parse as JSON objects, each with its line number; none when the file does not
 * exist. A line that does not parse is skipped.
 * @param {string} file - The file path.
 * @returns {Promise<{ line: number, entry: WriteLogEntry }[]>} The entries, oldest first.
 */
async function readEntries(file: string): Promise<{ line: number; entry: WriteLogEntry }[]> {
   let text: string;
   try {
      text = await fs.promises.readFile(file, 'utf8');
   } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
         return [];
      }
      throw error;
   }
   // The parsed entries with their line numbers.
   const entries: { line: number; entry: WriteLogEntry }[] = [];
   text.split('\n').forEach((raw, line) => {
      if (raw === '') {
         return;
      }
      try {
         // The parsed line.
         const parsed: unknown = JSON.parse(raw);
         if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            entries.push({
               line,
               entry: parsed as WriteLogEntry,
            });
         }
      } catch {
         // A line that does not parse (a write cut short, a hand edit) is skipped.
      }
   });
   return entries;
}

/**
 * Create the write log over `<root>/.wiretap/write-log.jsonl`. Appends are queued, so lines never interleave, and a
 * read waits for the appends queued before it. Before a line that would take the file past `rotateBytes`, the file
 * is moved to the recycle bin and the line starts a new one.
 * @param {WriteLogOptions} [options] - The root, the rotation size, the clock, the recycle bin and the log sink.
 * @returns {WriteLog} The log.
 */
export function createWriteLog(options: WriteLogOptions = {}): WriteLog {
   // The directory that contains `.wiretap/`.
   const root: string = options.root ?? defaultConfigRoot();
   // The log file.
   const file: string = path.join(root, '.wiretap', WRITE_LOG_FILE_NAME);
   // The size a new line may not take the file past.
   const rotateBytes: number = options.rotateBytes ?? WRITE_LOG_ROTATE_BYTES;
   // The clock of the `time` field.
   const now: () => number = options.now ?? Date.now;
   // Moves a full file to the recycle bin.
   const recycle: (target: string) => Promise<void> =
      options.trash ?? ((target) => trash([target], { glob: false }));
   // The sidecar log sink.
   const log: (line: string) => void = options.log ?? ((line) => console.log(line));
   // The end of the append queue.
   let tail: Promise<void> = Promise.resolve();

   /**
    * Write one line, recycling a full file first. Any failure is logged once and swallowed.
    * @param {Omit<WriteLogEntry, 'time'>} entry - The entry.
    * @returns {Promise<void>} Resolves once the line is written or the failure logged.
    */
   async function write(entry: Omit<WriteLogEntry, 'time'>): Promise<void> {
      try {
         // The line, newline included.
         const line: string = `${JSON.stringify({
            time: new Date(now()).toISOString(),
            ...entry,
         })}\n`;
         ensureWiretapDir(root);
         // The current size of the file.
         const size: number = await sizeOf(file);
         if (size > 0 && size + Buffer.byteLength(line, 'utf8') > rotateBytes) {
            await recycle(file);
         }
         await fs.promises.appendFile(file, line, {
            encoding: 'utf8',
            mode: 0o600,
         });
      } catch (error) {
         log(`Wiretap sidecar | write log not written: ${describeCause(error)}`);
      }
   }

   return {
      append(entry: Omit<WriteLogEntry, 'time'>): Promise<void> {
         // This append, run after every earlier one.
         const run: Promise<void> = tail.then(() => write(entry));
         tail = run;
         return run;
      },

      async read(query: WriteLogQuery): Promise<WriteLogPage> {
         await tail;
         // The most entries this page returns.
         const limit: number = Math.min(query.limit ?? WRITE_LOG_READ_DEFAULT, WRITE_LOG_READ_MAX);
         // The page starts with the entries above this line number; the cursor is the last line of the page before.
         const before: number = query.cursor === undefined ? Infinity : Number(query.cursor);
         // The matching entries above the cursor, newest first.
         const matching: { line: number; entry: WriteLogEntry }[] = (await readEntries(file))
            .filter(({ line, entry }) => line < before &&
               (query.tool === undefined || entry.tool === query.tool) &&
               (query.uuid === undefined || (Array.isArray(entry.uuids) && entry.uuids.includes(query.uuid))))
            .reverse();
         // The entries of this page.
         const page: { line: number; entry: WriteLogEntry }[] = matching.slice(0, limit);
         return matching.length > page.length && page.length > 0
            ? {
               entries: page.map(({ entry }) => entry),
               nextCursor: String(page[page.length - 1].line),
            }
            : { entries: page.map(({ entry }) => entry) };
      },
   };
}
