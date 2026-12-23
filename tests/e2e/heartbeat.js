import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {string} The repo root, derived from this file's location. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {string} The heartbeat file of the live e2e run; overwritten, never deleted. */
export const HEARTBEAT_FILE = path.join(repoRoot, 'test', 'state', 'heartbeat.json');

/** @type {number} The time between two beats, in ms: the most of a run's end that a crash can hide from recovery. */
export const HEARTBEAT_INTERVAL_MS = 2000;

/**
 * The age at which a beat no longer shows a live run, in ms. A saturated machine starves a process for 10 to 13 s
 * (measured), and taking a live run for a crashed one deletes its documents, so the bound is well above that.
 * @type {number}
 */
export const HEARTBEAT_FRESH_MS = 30_000;

/**
 * @typedef {object} Heartbeat
 * @property {number} runStartedAt - The `runStartedAt` of the run that writes the beats, which names the run.
 * @property {number} beatAt - The time of the last beat, in ms since the epoch.
 */

/** @typedef {import('./runRecord.js').RunRecord} RunRecord */

/**
 * Start writing the heartbeat of a run: one beat at once, then one per interval. The timer does not keep the process
 * alive. Call it in the Playwright runner, whose life is the run's; a worker ends and restarts within a run.
 * The first beat must be written, because a run without one is cleaned up by a second run as a crashed one; a later
 * beat that fails is skipped.
 * @param {number} runStartedAt - The start stamp of the run, from its run record.
 * @param {string} [file] - The path of the JSON file the beats overwrite.
 * @returns {() => void} Stops the heartbeat; the last beat stays in the file.
 * @throws {Error} When the first beat cannot be written; no timer is then started.
 */
export function startHeartbeat(runStartedAt, file = HEARTBEAT_FILE) {
   /** @type {string} The file a beat is written to before it replaces the heartbeat file. */
   const nextFile = `${file}.next`;

   /**
    * Replace the heartbeat file with a beat of the current time. The beat is written beside it and renamed over it, so
    * a second run never reads a half-written file and takes this run for a crashed one.
    * @returns {void}
    * @throws {Error} When the beat cannot be written.
    */
   function beat() {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(nextFile, JSON.stringify({
         runStartedAt,
         beatAt: Date.now(),
      }));
      fs.renameSync(nextFile, file);
   }

   beat();
   /** @type {NodeJS.Timeout} The timer of the later beats. */
   const timer = setInterval(() => {
      try {
         beat();
      } catch {
         // An error thrown in a timer ends the runner, and the next beat repairs a missed one, so this beat is skipped.
      }
   }, HEARTBEAT_INTERVAL_MS);
   timer.unref();
   return () => clearInterval(timer);
}

/**
 * Read the heartbeat file. A kill can leave it empty, so a file that cannot be used counts as no heartbeat.
 * @param {string} file - The path of the JSON file a run writes its beats to.
 * @returns {Heartbeat | null} The last beat, or null when the file is missing, unreadable, empty or invalid.
 */
export function readHeartbeat(file) {
   try {
      /** @type {Partial<Heartbeat> | null} The parsed file. */
      const beat = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Number.isFinite(beat?.runStartedAt) && Number.isFinite(beat?.beatAt) ? beat : null;
   } catch {
      return null;
   }
}

/**
 * Find the last time a run is known to have lived: its last settle or, when later, its last beat. A heartbeat of
 * another run does not count.
 * @param {RunRecord} record - The pending run record.
 * @param {string} file - The heartbeat file.
 * @returns {number} The time, in ms since the epoch.
 */
export function lastSignOfLife(record, file) {
   /** @type {Heartbeat | null} The last beat. */
   const beat = readHeartbeat(file);
   return beat !== null && beat.runStartedAt === record.runStartedAt
      ? Math.max(record.lastActiveAt, beat.beatAt)
      : record.lastActiveAt;
}

/**
 * Tell whether a run is still going: its record is pending and its own last beat is fresh.
 * @param {RunRecord | null} record - The run record, or null when no run file exists.
 * @param {string} file - The heartbeat file.
 * @returns {boolean} True when the run is alive.
 */
export function isRunAlive(record, file) {
   if (record === null || !record.pending) {
      return false;
   }
   /** @type {Heartbeat | null} The last beat. */
   const beat = readHeartbeat(file);
   return beat !== null &&
      beat.runStartedAt === record.runStartedAt &&
      Date.now() - beat.beatAt < HEARTBEAT_FRESH_MS;
}
