import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEARTBEAT_FILE, lastSignOfLife } from './heartbeat.js';
import { e2eLog } from './log.js';
import {
   E2E_PREFIX,
   E2E_SETTING_KEY_PREFIX,
   ID_PATTERN,
   TEST_WORLD,
   assertTestWorld,
   listed,
} from './registryShared.js';

/** @type {string} The repo root, derived from this file's location. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {string} The run file of the e2e suite: its stamps and settings snapshot; overwritten, never deleted. */
export const DEFAULT_RUN_FILE = path.join(repoRoot, 'test', 'state', 'run.json');

/** @type {number} The most setting snapshots a run file may hold; a longer one is corrupt. */
export const SETTINGS_MAX = 5000;

/** @type {number} The most user ids a pending run file may hold; a longer list is corrupt. */
const RUN_USERS_MAX = 1000;

/** @type {number} The most accepted message ids a pending run file may hold; a longer list is corrupt. */
const ACCEPTED_MESSAGES_MAX = 5000;

/**
 * World-collection settings the snapshot and compare leave out, each with the reason it changes on its own during a
 * run.
 * @type {readonly { key: string, reason: string }[]}
 */
export const SETTINGS_IGNORED = Object.freeze([]);

/**
 * @typedef {object} RunRecord
 * @property {boolean} pending - True from the run start until its settings were compared and restored.
 * @property {string} world - The id of the test world.
 * @property {number | null} runStartedAt - The page clock (`Date.now()`, ms since the epoch) when the run started; null
 * when not pending. The e2e suite runs on one machine, so the page clock is the clock that stamps documents.
 * @property {number | null} lastActiveAt - The page clock, in ms, of the run start or the last settle, whichever is
 * later; null when not pending.
 * @property {SettingSnapshot[]} settings - The settings at the run start, with the live value of each setting someone
 * outside the run changed and a settle accepted; empty when not pending.
 * @property {string[]} runUserIds - The ids of the users of the run, its GM first; empty when not pending. A chat
 * message, setting or hotbar slot is cleaned up only when one of them made it. The ids stay after their users are
 * deleted, so what a deleted test user made is still the run's.
 * @property {string[]} acceptedMessageIds - The ids of the chat messages of other users that a settle reported once and
 * left; empty when not pending.
 */

/** @typedef {{ key: string, user: string | null, value: string | null }} SettingSnapshot */

/**
 * @typedef {object} SettingDifference
 * @property {string} key - The setting key, `<namespace>.<name>`.
 * @property {string | null} user - The user id of a user-scope setting; null for a world one.
 * @property {'changed' | 'removed' | 'added'} kind - How the live setting differs from the snapshot.
 * @property {string | null} value - The snapshot value; null for `added`.
 * @property {number | null} modifiedTime - The live `_stats.modifiedTime`; null for `removed`.
 * @property {string | null} modifiedBy - The name of the user `_stats.lastModifiedBy` names, its id when that user
 * is gone; null for `removed`.
 * @property {string | null} modifiedById - The live `_stats.lastModifiedBy`, a user id; null for `removed` and for a
 * change the server made without naming a user.
 * @property {string | null} liveValue - The live value; null for `removed`.
 */

/**
 * @typedef {SettingSnapshot & { modifiedTime: number | null, modifiedBy: string | null, modifiedById: string | null }}
 * LiveSetting
 * A setting as the page reads it: its snapshot fields and who last changed it when.
 */

/** @typedef {{ file?: string, world?: string }} RunOptions */

/** @typedef {import('./registryShared.js').EvaluatePage} EvaluatePage */

/**
 * Tell whether a value is a list of document ids of an allowed length.
 * @param {unknown} value - The candidate list.
 * @param {number} min - The fewest ids allowed.
 * @param {number} max - The most ids allowed.
 * @returns {boolean} True when it is such a list.
 */
function isIdList(value, min, max) {
   return Array.isArray(value) &&
      value.length >= min &&
      value.length <= max &&
      value.every((id) => typeof id === 'string' && ID_PATTERN.test(id));
}

/**
 * Tell why a run record must not be used.
 * @param {unknown} record - The parsed run file.
 * @param {string} world - The only world that may be touched.
 * @returns {string | null} The first problem found, or null when the record is valid.
 */
export function runRecordProblem(record, world) {
   if (typeof record !== 'object' || record === null || Array.isArray(record)) {
      return 'the run record is not an object';
   }
   /** @type {Record<string, unknown>} The record as a plain object. */
   const fields = record;
   if (typeof fields.pending !== 'boolean') {
      return 'pending is not a boolean';
   }
   if (fields.world !== world) {
      return `the run record belongs to world '${String(fields.world).slice(0, 40)}', not '${world}'`;
   }
   if (fields.pending) {
      if (!Number.isFinite(fields.runStartedAt)) {
         return 'runStartedAt is not a number';
      }
      if (!Number.isFinite(fields.lastActiveAt)) {
         return 'lastActiveAt is not a number';
      }
      if (fields.runStartedAt > fields.lastActiveAt) {
         return 'lastActiveAt is before runStartedAt';
      }
      if (!isIdList(fields.runUserIds, 1, RUN_USERS_MAX)) {
         return `runUserIds is not a list of 1 to ${RUN_USERS_MAX} user ids`;
      }
      if (!isIdList(fields.acceptedMessageIds, 0, ACCEPTED_MESSAGES_MAX)) {
         return `acceptedMessageIds is not a list of at most ${ACCEPTED_MESSAGES_MAX} message ids`;
      }
   }
   if (!Array.isArray(fields.settings) || fields.settings.length > SETTINGS_MAX) {
      return `settings is not a list of at most ${SETTINGS_MAX}`;
   }
   for (const snapshot of fields.settings) {
      if (typeof snapshot !== 'object' || snapshot === null || Array.isArray(snapshot)) {
         return 'a setting snapshot is not an object';
      }
      if (typeof snapshot.key !== 'string' || !snapshot.key.includes('.')) {
         return 'a setting snapshot has a bad key';
      }
      if (snapshot.user !== null && !(typeof snapshot.user === 'string' && ID_PATTERN.test(snapshot.user))) {
         return 'a setting snapshot has a bad user id';
      }
      if (snapshot.value !== null && typeof snapshot.value !== 'string') {
         return 'a setting snapshot has a bad value';
      }
   }
   return null;
}

/**
 * Read the run file and refuse a corrupt one. Never writes.
 * @param {string} file - The path of the JSON file that holds the run record.
 * @param {string} world - The only world that may be touched.
 * @returns {RunRecord | null} The validated record, or null when no file exists.
 * @throws {Error} When the file is not valid JSON or the record is invalid or belongs to another world.
 */
export function readValidRunRecord(file, world) {
   if (!fs.existsSync(file)) {
      return null;
   }
   /** @type {unknown} The parsed file. */
   let record;
   try {
      record = JSON.parse(fs.readFileSync(file, 'utf8'));
   } catch {
      throw new Error(`e2e run record refuses a file that is not valid JSON: ${file}`);
   }
   /** @type {string | null} Why the record is refused. */
   const problem = runRecordProblem(record, world);
   if (problem !== null) {
      throw new Error(`e2e run record refuses its file (${file}): ${problem}.`);
   }
   return record;
}

/**
 * Overwrite the run file, after checking the record with `runRecordProblem`.
 * @param {string} file - The path of the JSON file that holds the run record.
 * @param {RunRecord} record - The record to write.
 * @returns {void}
 * @throws {Error} When the record is invalid, such as a snapshot longer than `SETTINGS_MAX`; the file is not written.
 */
function writeRunRecord(file, record) {
   /** @type {string | null} Why the run file's own check would refuse the record. */
   const problem = runRecordProblem(record, record.world);
   if (problem !== null) {
      throw new Error(`e2e run record refuses to write a record its own check refuses (${file}): ${problem}.`);
   }
   fs.mkdirSync(path.dirname(file), { recursive: true });
   fs.writeFileSync(file, JSON.stringify(record, null, 3));
}

/**
 * Read, in the page, every Setting document of the world setting collection (world and user scope) but the e2e ones
 * and the ignored keys. Runs in the browser: it reads only its argument and the Foundry globals.
 * @param {{ prefix: string, ignored: string[] }} input - The e2e setting key prefix and the ignored keys.
 * @returns {LiveSetting[]} One entry per setting, its value the stored JSON string from `_source`.
 */
function readLiveSettings({ prefix, ignored }) {
   /** @type {LiveSetting[]} The settings read. */
   const live = [];
   for (const setting of game.settings.storage.get('world')) {
      /** @type {{ key: string, user: string | null, value: string | null }} The stored fields of the setting. */
      const source = setting._source;
      if (source.key.startsWith(prefix) || ignored.includes(source.key)) {
         continue;
      }
      /** @type {string | null} The id of the user who last changed the setting. */
      const modifierId = setting._stats?.lastModifiedBy ?? null;
      live.push({
         key: source.key,
         user: source.user ?? null,
         value: source.value ?? null,
         modifiedTime: setting._stats?.modifiedTime ?? null,
         modifiedBy: modifierId === null ? null : (game.users.get(modifierId)?.name ?? modifierId),
         modifiedById: modifierId,
      });
   }
   return live;
}

/**
 * Read the live setting list through the page.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @returns {Promise<LiveSetting[]>} Every world-collection setting but the e2e and ignored ones, as stored now.
 */
async function liveSettings(page) {
   return page.evaluate(readLiveSettings, {
      prefix: E2E_SETTING_KEY_PREFIX,
      ignored: SETTINGS_IGNORED.map((entry) => entry.key),
   });
}

/**
 * Read, in the page, the registered default of each given setting key as the JSON string Foundry stores, so a stored
 * value can be matched against it. Runs in the browser: it reads only its argument and the Foundry globals.
 * @param {string[]} keys - The `<namespace>.<name>` keys to read.
 * @returns {Record<string, string>} The default of each registered key whose default serializes to JSON; an
 * unregistered key is left out, so no stored value equals its default.
 */
function readSettingDefaults(keys) {
   /** @type {Record<string, string>} The defaults found, by key. */
   const defaults = {};
   for (const key of keys) {
      /** @type {{ default: unknown } | undefined} The registered configuration of the key. */
      const config = game.settings.settings.get(key);
      if (config === undefined) {
         continue;
      }
      /** @type {string | undefined} The default as Foundry would store it; undefined for a function default. */
      const json = JSON.stringify(config.default);
      if (typeof json === 'string') {
         defaults[key] = json;
      }
   }
   return defaults;
}

/**
 * Tell whether the compare looks at a setting key: e2e keys and the ignored keys are left out on both sides, so a key
 * added to `SETTINGS_IGNORED` while a pending snapshot still holds it is not reported removed.
 * @param {string} key - The key to test, `<namespace>.<name>`.
 * @param {string[]} [ignored] - The ignored keys; the keys of `SETTINGS_IGNORED` by default.
 * @returns {boolean} True when the key is compared.
 */
export function isComparedSetting(key, ignored = SETTINGS_IGNORED.map((entry) => entry.key)) {
   return !key.startsWith(E2E_SETTING_KEY_PREFIX) && !ignored.includes(key);
}

/**
 * Build the match key of a setting: its key and user together, since a user-scope key exists once per user.
 * @param {{ key: string, user: string | null }} setting - The setting or snapshot.
 * @returns {string} The match key.
 */
function settingId(setting) {
   return JSON.stringify([
      setting.key,
      setting.user,
   ]);
}

/**
 * Start a run: stamp its start with the page clock, name the signed-in GM as its first user and snapshot every
 * world-collection setting but the e2e ones.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {RunOptions} [options] - The run file and world.
 * @returns {Promise<RunRecord>} The record written.
 * @throws {Error} When the page is not in the test world, the run file is corrupt, a run is still pending, or the
 * world holds more than `SETTINGS_MAX` settings; the file is not written.
 */
export async function startRun(page, { file = DEFAULT_RUN_FILE, world = TEST_WORLD } = {}) {
   await assertTestWorld(page, world);
   /** @type {RunRecord | null} The earlier record, validated. */
   const previous = readValidRunRecord(file, world);
   if (previous !== null && previous.pending) {
      throw new Error(`e2e run record refuses to start a run while ${file} is pending: restore it first.`);
   }
   /** @type {number} The run start, by the page clock. */
   const runStartedAt = await page.evaluate(() => Date.now());
   /** @type {SettingSnapshot[]} The settings at the run start. */
   const settings = (await liveSettings(page)).map(({ key, user, value }) => ({
      key,
      user,
      value,
   }));
   /** @type {string} The id of the run's GM. */
   const gmId = await page.evaluate(() => game.user.id);
   /** @type {RunRecord} The pending record. */
   const record = {
      pending: true,
      world,
      runStartedAt,
      lastActiveAt: runStartedAt,
      settings,
      runUserIds: [gmId],
      acceptedMessageIds: [],
   };
   writeRunRecord(file, record);
   return record;
}

/**
 * Compare the live settings with a snapshot, by key and user. Values are compared as strings. A stored value equal to
 * the setting's registered default counts as no stored Setting, in both directions: a Setting the run created with its
 * default is not `added`, and one it deleted while it held its default is not `removed`, since the setting reads the
 * same either way. Writing the default back is the only way to empty a setting whose `onChange` keeps a cache: a
 * deleted Setting calls no `onChange` (`client/documents/setting.mjs` calls it only in `_onCreate` and
 * `_onUpdate`). Changes nothing.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettingSnapshot[]} snapshot - The settings at the run start.
 * @param {Set<string>} skip - Keys left out of the compare.
 * @returns {Promise<SettingDifference[]>} The differences, sorted by key, then user (a world setting first).
 */
export async function compareSettings(page, snapshot, skip) {
   /** @type {Map<string, LiveSetting>} The live settings by match key. */
   const live = new Map((await liveSettings(page)).map((setting) => [
      settingId(setting),
      setting,
   ]));
   /** @type {Record<string, string>} The registered defaults of every key on either side. */
   const defaults = await page.evaluate(readSettingDefaults, [
      ...new Set([
         ...snapshot.map((setting) => setting.key),
         ...[...live.values()].map((setting) => setting.key),
      ]),
   ]);
   /** @type {SettingDifference[]} The differences found. */
   const differences = [];
   /** @type {Set<string>} The match keys the snapshot holds. */
   const seen = new Set();
   for (const before of snapshot) {
      seen.add(settingId(before));
      /** @type {LiveSetting | undefined} The live copy of the snapshot setting. */
      const now = live.get(settingId(before));
      if (skip.has(before.key) || !isComparedSetting(before.key)) {
         continue;
      }
      if (now === undefined) {
         if (before.value === defaults[before.key]) {
            continue;
         }
         differences.push({
            key: before.key,
            user: before.user,
            kind: 'removed',
            value: before.value,
            modifiedTime: null,
            modifiedBy: null,
            modifiedById: null,
            liveValue: null,
         });
      } else if (now.value !== before.value) {
         differences.push({
            key: before.key,
            user: before.user,
            kind: 'changed',
            value: before.value,
            modifiedTime: now.modifiedTime,
            modifiedBy: now.modifiedBy,
            modifiedById: now.modifiedById,
            liveValue: now.value,
         });
      }
   }
   for (const [id, now] of live) {
      if (seen.has(id) || skip.has(now.key) || !isComparedSetting(now.key) || now.value === defaults[now.key]) {
         continue;
      }
      differences.push({
         key: now.key,
         user: now.user,
         kind: 'added',
         value: null,
         modifiedTime: now.modifiedTime,
         modifiedBy: now.modifiedBy,
         modifiedById: now.modifiedById,
         liveValue: now.value,
      });
   }
   return differences.sort((left, right) => {
      if (left.key !== right.key) {
         return left.key < right.key ? -1 : 1;
      }
      if (left.user === right.user) {
         return 0;
      }
      if (left.user === null) {
         return -1;
      }
      if (right.user === null) {
         return 1;
      }
      return left.user < right.user ? -1 : 1;
   });
}

/**
 * Write one line for a setting difference, so a later surprise can be sorted from the failure text alone.
 * @param {SettingDifference} difference - How one live setting differs from the snapshot.
 * @param {string} verb - What happened to it, such as `differs` or `restored`.
 * @returns {string} `Setting <key> <verb> (<kind>)`, the user of a user-scope setting and the last change when known.
 */
export function differenceLine(difference, verb) {
   /** @type {string} The line built so far. */
   let line = `Setting ${difference.key} ${verb} (${difference.kind})`;
   if (difference.user !== null) {
      line += ` for user ${difference.user}`;
   }
   if (difference.modifiedTime !== null) {
      line += `, last modified ${new Date(difference.modifiedTime).toISOString()} by ${difference.modifiedBy}`;
   }
   return line;
}

/**
 * Put settings back to their snapshot values, in the page. An added setting with a registered JSON default is written
 * that default through its live document, so its `onChange` runs on every client; a key with no registered config, or
 * with a default that does not serialize to JSON, is deleted, and no `onChange` runs for it. A user-scope setting of a
 * user who no longer exists is left alone and named in the returned list, since a Setting cannot belong to a missing
 * user and no user is recreated. Runs in the browser: it reads only its argument and the Foundry globals.
 * @param {{ differences: SettingDifference[], defaults: Record<string, string> }} input - The differences to undo and
 * the registered defaults of the added keys, from `readSettingDefaults`.
 * @returns {Promise<number[]>} The indexes of the differences left because their user no longer exists.
 */
async function applySettingRestore({ differences, defaults }) {
   /** @type {number[]} The indexes of the differences of missing users. */
   const left = [];
   for (const [index, difference] of differences.entries()) {
      if (difference.user !== null && !game.users.get(difference.user)) {
         left.push(index);
         continue;
      }
      if (difference.kind === 'removed') {
         await Setting.create({
            key: difference.key,
            user: difference.user,
            value: difference.value,
         });
         continue;
      }
      /** @type {{ update: Function, delete: Function }} The live Setting document of the key and user. */
      const setting = game.settings.storage.get('world').getSetting(difference.key, difference.user);
      // The snapshot and the defaults hold stored JSON strings, which the Setting's value field takes as they are.
      if (difference.kind === 'changed') {
         await setting.update({ value: difference.value });
      } else if (defaults[difference.key] !== undefined) {
         await setting.update({ value: defaults[difference.key] });
      } else {
         await setting.delete();
      }
   }
   return left;
}

/**
 * Undo setting differences through the page: `changed` updates the live Setting to the snapshot string, `removed`
 * creates it again and `added` writes its registered default to it, which the compare counts as no stored Setting (a
 * key with no registered JSON default is deleted). Writing, not deleting, fires the setting's `onChange` on every
 * client, so no client keeps a cached copy of the restored value. The settings of a user who no longer exists are left
 * and written with `e2eLog`, one line per such user.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettingDifference[]} differences - The differences to undo, from `compareSettings`.
 * @returns {Promise<string[]>} One `restored` line per difference undone.
 */
export async function restoreSettings(page, differences) {
   /** @type {Record<string, string>} The registered defaults of the added keys. */
   const defaults = await page.evaluate(readSettingDefaults, [
      ...new Set(differences
         .filter((difference) => difference.kind === 'added')
         .map((difference) => difference.key)),
   ]);
   /** @type {Set<number>} The indexes of the differences left because their user no longer exists. */
   const left = new Set(await page.evaluate(applySettingRestore, {
      differences,
      defaults,
   }));
   /** @type {Map<string, string[]>} The left differences' lines by user id. */
   const leftByUser = new Map();
   for (const index of left) {
      /** @type {SettingDifference} A difference of a missing user. */
      const difference = differences[index];
      leftByUser.set(difference.user, [
         ...(leftByUser.get(difference.user) ?? []),
         differenceLine(difference, 'not restored'),
      ]);
   }
   for (const [user, lines] of leftByUser) {
      e2eLog(`left ${lines.length} settings of user ${user}, who no longer exists: ${listed(lines)}`);
   }
   return differences
      .filter((_, index) => !left.has(index))
      .map((difference) => differenceLine(difference, 'restored'));
}

/**
 * Write the cleared run record: not pending, no stamps, no snapshot, no users and no accepted messages.
 * @param {string} file - The path of the JSON file that holds the run record.
 * @param {string} world - The id of the test world.
 * @returns {void}
 */
function clearRunRecord(file, world) {
   writeRunRecord(file, {
      pending: false,
      world,
      runStartedAt: null,
      lastActiveAt: null,
      settings: [],
      runUserIds: [],
      acceptedMessageIds: [],
   });
}

/**
 * Read the run file as `readValidRunRecord` does, taking a record that is not pending as none.
 * @param {string} file - The path of the JSON file that holds the run record.
 * @param {string} world - The id of the test world.
 * @returns {RunRecord | null} The validated record, or null when no run is pending.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
function readPendingRun(file, world) {
   /** @type {RunRecord | null} The record, validated. */
   const record = readValidRunRecord(file, world);
   return record !== null && record.pending ? record : null;
}

/**
 * Read the id of the run's GM.
 * @param {RunOptions} [options] - The run file and world.
 * @returns {string | null} The first run user, or null when no run is pending.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
export function runGmId({ file = DEFAULT_RUN_FILE, world = TEST_WORLD } = {}) {
   return readPendingRun(file, world)?.runUserIds[0] ?? null;
}

/**
 * Add users to a pending run: every live user named with the e2e prefix and the given ones. Call it before such users
 * are deleted, because the messages and settings they leave behind name them by id only. The file is written only when
 * an id is new; nothing happens when no run is pending.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {string[]} recordedIds - The ids of the users the running list records; they may already be deleted.
 * @param {RunOptions} [options] - The run file and world.
 * @returns {Promise<void>} Resolves once the file is written or left.
 * @throws {Error} When the page is not in the test world, the run file is corrupt or the run has too many users.
 */
export async function addRunUsers(page, recordedIds, { file = DEFAULT_RUN_FILE, world = TEST_WORLD } = {}) {
   /** @type {RunRecord | null} The pending run. */
   const record = readPendingRun(file, world);
   if (record === null) {
      return;
   }
   await assertTestWorld(page, world);
   /** @type {string[]} The ids of the live users named with the e2e prefix. */
   const liveIds = await page.evaluate(
      (prefix) => [...game.users]
         .filter((user) => typeof user.name === 'string' && user.name.startsWith(prefix))
         .map((user) => user.id),
      E2E_PREFIX,
   );
   /** @type {string[]} The known and new ids, each once, the run's GM still first. */
   const runUserIds = [
      ...new Set([
         ...record.runUserIds,
         ...liveIds,
         ...recordedIds,
      ]),
   ];
   if (runUserIds.length > record.runUserIds.length) {
      writeRunRecord(file, {
         ...record,
         runUserIds,
      });
   }
}

/**
 * Split setting differences by who made them. A removed setting counts as the run's own, since no document is left to
 * name who removed it.
 * @param {SettingDifference[]} differences - The differences, from `compareSettings`.
 * @param {string[]} runUserIds - The ids of the users of the run.
 * @returns {{ own: SettingDifference[], foreign: SettingDifference[] }} The differences a run user made and the others.
 */
export function splitDifferences(differences, runUserIds) {
   /** @type {SettingDifference[]} The removed settings and those a run user changed or added. */
   const own = differences.filter(
      (difference) => difference.kind === 'removed' || runUserIds.includes(difference.modifiedById),
   );
   return {
      own,
      foreign: differences.filter((difference) => !own.includes(difference)),
   };
}

/**
 * Accept what someone outside a pending run made, so later settles no longer report it: the message ids join the
 * accepted ones and each setting's live value becomes its snapshot value. Does nothing when no run is pending.
 * @param {{ messageIds: string[], settings: SettingDifference[] }} foreign - The ids of the messages and the setting
 * differences left as they are.
 * @param {RunOptions} [options] - The run file and world.
 * @returns {void}
 * @throws {Error} When the run file is corrupt or a list would grow past its limit; the file is then not written.
 */
export function acceptForeign({ messageIds, settings }, { file = DEFAULT_RUN_FILE, world = TEST_WORLD } = {}) {
   /** @type {RunRecord | null} The pending run. */
   const record = readPendingRun(file, world);
   if (record === null) {
      return;
   }
   /** @type {Map<string, SettingSnapshot>} The snapshot by match key. */
   const snapshot = new Map(record.settings.map((setting) => [
      settingId(setting),
      setting,
   ]));
   for (const difference of settings) {
      snapshot.set(settingId(difference), {
         key: difference.key,
         user: difference.user,
         value: difference.liveValue,
      });
   }
   writeRunRecord(file, {
      ...record,
      settings: [...snapshot.values()],
      acceptedMessageIds: [
         ...new Set([
            ...record.acceptedMessageIds,
            ...messageIds,
         ]),
      ],
   });
}

/**
 * Move a pending run's `lastActiveAt` to the page clock; a run file that is not pending is left unwritten.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {RunOptions} [options] - The run file and world.
 * @returns {Promise<void>} Resolves once the file is written or left.
 * @throws {Error} When the page is not in the test world or the run file is corrupt.
 */
export async function touchRun(page, { file = DEFAULT_RUN_FILE, world = TEST_WORLD } = {}) {
   await assertTestWorld(page, world);
   /** @type {RunRecord | null} The pending run. */
   const record = readPendingRun(file, world);
   if (record === null) {
      return;
   }
   writeRunRecord(file, {
      ...record,
      lastActiveAt: await page.evaluate(() => Date.now()),
   });
}

/**
 * End a pending run: put back every setting a run user changed or added and every removed one, name those someone else
 * changed or added, which are left as they are, and write the cleared record. A run file that is missing or not pending
 * is left unwritten.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {RunOptions} [options] - The run file and world.
 * @returns {Promise<{ restored: string[], foreign: string[] }>} One line per setting restored and one per setting left.
 * @throws {Error} When the page is not in the test world or the run file is corrupt.
 */
export async function endRun(page, { file = DEFAULT_RUN_FILE, world = TEST_WORLD } = {}) {
   await assertTestWorld(page, world);
   /** @type {RunRecord | null} The pending run. */
   const record = readPendingRun(file, world);
   if (record === null) {
      return {
         restored: [],
         foreign: [],
      };
   }
   /** @type {{ own: SettingDifference[], foreign: SettingDifference[] }} The differences by who made them. */
   const { own, foreign } = splitDifferences(
      await compareSettings(page, record.settings, new Set()),
      record.runUserIds,
   );
   /** @type {string[]} The lines of the settings put back. */
   const restored = await restoreSettings(page, own);
   clearRunRecord(file, world);
   return {
      restored,
      foreign: foreign.map((difference) => differenceLine(difference, 'left as it is')),
   };
}

/**
 * End a run a crash left pending, restoring only what it can have changed: every changed or added setting one of its
 * users last modified at or before its last sign of life (`lastSignOfLife`). A setting modified later or by anyone
 * else, or with no modified time, is left as it is and listed. A removed setting is listed and left too: a missing
 * Setting carries no user and no time, so nothing tells whether the crashed run or someone after it removed it. Then
 * writes the cleared record. A run file that is missing or not pending is left unwritten.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {RunOptions & { heartbeatFile?: string }} [options] - The run file, world and heartbeat file.
 * @returns {Promise<{ restored: string[], left: string[] }>} The lines of the settings put back and of those left.
 * @throws {Error} When the page is not in the test world or the run file is corrupt.
 */
export async function restoreCrashedRun(page, {
   file = DEFAULT_RUN_FILE,
   world = TEST_WORLD,
   heartbeatFile = HEARTBEAT_FILE,
} = {}) {
   await assertTestWorld(page, world);
   /** @type {RunRecord | null} The pending run. */
   const record = readPendingRun(file, world);
   if (record === null) {
      return {
         restored: [],
         left: [],
      };
   }
   /** @type {SettingDifference[]} How the live settings differ from the snapshot. */
   const differences = await compareSettings(page, record.settings, new Set());
   /** @type {number} The last time the crashed run is known to have lived. */
   const lastAlive = lastSignOfLife(record, heartbeatFile);
   /** @type {SettingDifference[]} The differences the crashed run can have made. */
   const inWindow = splitDifferences(differences, record.runUserIds).own.filter(
      (difference) =>
         difference.kind !== 'removed' &&
         difference.modifiedTime !== null &&
         difference.modifiedTime <= lastAlive,
   );
   /** @type {string[]} The lines of the settings put back. */
   const restored = await restoreSettings(page, inWindow);
   clearRunRecord(file, world);
   return {
      restored,
      left: differences
         .filter((difference) => !inWindow.includes(difference))
         .map((difference) => differenceLine(difference, 'left as it is')),
   };
}
