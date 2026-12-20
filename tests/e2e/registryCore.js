import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pendingGateSettingKeys } from './gates.js';
import { e2eLog } from './log.js';
import { pendingFixtureSettingKeys } from './pluginFixture.js';
import { DEFAULT_RUN_FILE, compareSettings, readValidRunRecord, restoreSettings, touchRun } from './runRecord.js';

// `runRecord.js` imports this module back: the names imported from it are read only inside functions and default
// parameter values, never while this module evaluates.

/** @type {string} The repo root, derived from this file's location. */
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {string} The running list of documents the e2e flows created; overwritten, never deleted. */
export const DEFAULT_RECORD_FILE = path.join(repoRoot, 'test', 'state', 'registry.json');

/** @type {string} The name prefix of every document an e2e flow creates; census, sweep and teardown key on it. */
export const E2E_PREFIX = 'Wiretap E2E ';

/** @type {string} The world the census, sweep and teardown may touch; override with FOUNDRY_WORLD. */
export const TEST_WORLD = process.env.FOUNDRY_WORLD || 'test-titan';

/**
 * The world document types a flow may create and the teardown or sweep may delete, in deletion order: documents that
 * point at others (chat messages, combats, settings, accounts, scenes whose tokens name actors) come first, Folders
 * follow so their contents are removed first, and world compendium packs (`Compendium`, read from `game.packs`) come
 * last because the documents inside a pack are removed with it. Every other type here is a top-level world
 * collection. An embedded or pack-document entry (see `entryKind`) is deleted before all of these; the root of an
 * embedded entry is one of these types other than `Folder` and `Compendium`, and its leaf may be any class.
 * @type {readonly string[]}
 */
export const ALLOWED_DOCUMENT_NAMES = Object.freeze([
   'ChatMessage',
   'Combat',
   'Setting',
   'User',
   'Scene',
   'Playlist',
   'RollTable',
   'JournalEntry',
   'Macro',
   'Cards',
   'Actor',
   'Item',
   'Folder',
   'Compendium',
]);

/** @type {string} The document name of a recorded world compendium pack. */
const PACK_DOCUMENT_NAME = 'Compendium';

/**
 * The core world setting that holds a configuration per pack id. `CompendiumCollection#configure` writes a pack's key
 * and `deleteCompendium` leaves it (`client/documents/collections/compendium-collection.mjs`), so the teardown and the
 * sweep remove the key of each e2e pack they delete.
 * @type {string}
 */
const PACK_CONFIG_SETTING = 'compendiumConfiguration';

/** @type {string} The id prefix of every world pack an e2e flow creates: `world.` and the slug of `E2E_PREFIX`. */
const E2E_PACK_ID_PREFIX = 'world.wiretap-e2e-';

/** @type {string} The key prefix of every Setting document an e2e flow creates; a Setting has no name. */
export const E2E_SETTING_KEY_PREFIX = 'wiretap-e2e.';

/**
 * The field that carries the e2e prefix, by document type; a type not listed carries it in `name`. A chat message has
 * no name, so its `flavor` carries it; a setting has no name, so its `key` carries the setting prefix.
 * @type {Readonly<Record<string, { field: string, prefix: string }>>}
 */
export const IDENTITY_RULES = Object.freeze({
   ChatMessage: {
      field: 'flavor',
      prefix: E2E_PREFIX,
   },
   Setting: {
      field: 'key',
      prefix: E2E_SETTING_KEY_PREFIX,
   },
});

/** @type {RegExp} A Foundry document id: 16 alphanumeric characters. */
const ID_PATTERN = /^[A-Za-z0-9]{16}$/;

/** @type {RegExp} A world compendium pack id, `world.<name>`, with a pack name of 1 to 64 characters. */
const PACK_ID_PATTERN = /^world\.[A-Za-z0-9_-]{1,64}$/;

/** @type {RegExp} A document class name in a uuid of an embedded or pack-document entry. */
const NAME_PART_PATTERN = /^[A-Z][A-Za-z]{1,40}$/;

/** @type {number} The longest uuid of an entry, in characters. */
const UUID_MAX_CHARS = 300;

/** @type {number} The most entries a record may hold; a longer record is corrupt. */
const ENTRIES_MAX = 1000;

/** @type {number} The longest `createdBy` text of an entry, in characters. */
const CREATED_BY_MAX_CHARS = 64;

/** @type {number} The most leftovers or violations a failure message lists. */
const REPORT_MAX = 10;

/**
 * @typedef {Record<string, { field: string, prefix: string }>} IdentityRules
 * The field that must start with a prefix for a document of a type to count as an e2e document.
 */

/**
 * @typedef {object} RegistryEntry
 * @property {string} documentName - The leaf's document class: the second-to-last uuid part; for a world entry one of
 * `ALLOWED_DOCUMENT_NAMES`.
 * @property {string} id - The leaf's document id: the last uuid part; for a `Compendium` the pack collection id
 * `world.<name>`.
 * @property {string} uuid - The document uuid, which alone names the parent chain and the pack: `<documentName>.<id>`,
 * `Compendium.world.<name>`, `<Root>.<id>(.<Name>.<id>)+` or `Compendium.world.<pack>.<Name>.<id>(.<Name>.<id>)*`;
 * resolved with `fromUuid` at teardown, except a `Compendium`, which is resolved by its id with `game.packs.get`.
 * @property {string} createdBy - The spec that created it.
 */

/**
 * @typedef {RegistryEntry & { kind: 'world' | 'embedded' | 'packDocument' }} KindedEntry
 * A validated entry with its kind from `entryKind`, as the page functions receive it.
 */

/**
 * @typedef {object} RegistryRecord
 * @property {boolean} pending - True while recorded documents may still exist.
 * @property {string} world - The id of the world the documents belong to.
 * @property {RegistryEntry[]} entries - The documents created and not yet torn down.
 */

/**
 * @typedef {object} RegistryOptions
 * @property {string} [file] - The running-list file; defaults to `test/state/registry.json`.
 * @property {string} [world] - The only world that may be touched; defaults to `TEST_WORLD`.
 */

/**
 * @typedef {RegistryOptions & { runFile?: string, crashedRun?: boolean }} SettleOptions
 * The options of a settle: the running list and world, the run file (`test/state/run.json` by default) and whether
 * the settle cleans up after a crashed run, which leaves the settings and the run file alone.
 */

/**
 * @typedef {{ evaluate: (fn: Function, arg?: unknown) => Promise<unknown> }} EvaluatePage
 * The part of a Playwright page this module uses; unit tests pass a stand-in that runs the function in place.
 */

/**
 * Tell an entry's kind from its uuid alone, by the count of its dot-separated parts. A uuid starting `Compendium.` is a
 * whole pack with 3 parts (`Compendium.world.<name>`) and a document inside a pack with an odd count of 5 or more; any
 * other uuid is a world document with 2 parts and an embedded document with an even count of 4 or more.
 * @param {string} uuid - The recorded uuid.
 * @returns {'world' | 'embedded' | 'packDocument' | null} The kind, or null when the part count fits none.
 */
export function entryKind(uuid) {
   /** @type {number} The count of dot-separated parts. */
   const count = uuid.split('.').length;
   if (uuid.startsWith(`${PACK_DOCUMENT_NAME}.`)) {
      if (count === 3) {
         return 'world';
      }
      return count >= 5 && count % 2 === 1 ? 'packDocument' : null;
   }
   if (count === 2) {
      return 'world';
   }
   return count >= 4 && count % 2 === 0 ? 'embedded' : null;
}

/**
 * Judge a world entry (`<Name>.<id>` or `Compendium.world.<name>`): an allowed type, an id of its kind and a uuid
 * built from them.
 * @param {Record<string, unknown>} fields - The entry, whose uuid has the world kind.
 * @returns {string | null} Why the entry is refused, or null when it is well formed.
 */
function worldEntryProblem(fields) {
   if (typeof fields.documentName !== 'string' || !ALLOWED_DOCUMENT_NAMES.includes(fields.documentName)) {
      return `documentName '${String(fields.documentName).slice(0, 40)}' is not an allowed world document type`;
   }
   if (fields.documentName === PACK_DOCUMENT_NAME) {
      if (typeof fields.id !== 'string' || !PACK_ID_PATTERN.test(fields.id)) {
         return 'a Compendium entry id is not a world pack id';
      }
   } else if (typeof fields.id !== 'string' || !ID_PATTERN.test(fields.id)) {
      return 'an entry id is not a 16-character document id';
   }
   if (fields.uuid !== `${fields.documentName}.${fields.id}`) {
      return `uuid '${String(fields.uuid).slice(0, 60)}' is not '${fields.documentName}.<id>' of its own id`;
   }
   return null;
}

/**
 * Judge an embedded or pack-document entry, or one whose uuid has no kind: every name part a class name, every id part
 * a document id, an embedded root of an allowed world type other than `Folder` and `Compendium`, a pack document in a
 * world pack, and a leaf (the last two parts) equal to `documentName` and `id`. The leaf class is not limited to
 * `ALLOWED_DOCUMENT_NAMES`; the page checks it against the resolved document.
 * @param {Record<string, unknown> & { uuid: string }} fields - The entry, whose uuid is a string of at most 300
 * characters.
 * @param {'embedded' | 'packDocument' | null} kind - The kind of its uuid.
 * @returns {string | null} Why the entry is refused, or null when it is well formed.
 */
function leafEntryProblem(fields, kind) {
   /** @type {string[]} The dot-separated uuid parts. */
   const parts = fields.uuid.split('.');
   if (parts[0] === PACK_DOCUMENT_NAME && parts.length >= 5 && parts[1] !== 'world') {
      return 'a pack document entry is not in a world pack';
   }
   /** @type {string[]} The alternating class names and ids, from the first document to the leaf. */
   const chain = kind === 'packDocument' ? parts.slice(3) : parts;
   if (
      kind === null ||
      chain.some((part, index) => !(index % 2 === 0 ? NAME_PART_PATTERN : ID_PATTERN).test(part))
   ) {
      return `uuid '${fields.uuid.slice(0, 60)}' is not a world, embedded or pack document uuid`;
   }
   if (
      kind === 'embedded' &&
      (!ALLOWED_DOCUMENT_NAMES.includes(parts[0]) || parts[0] === 'Folder')
   ) {
      return `an embedded entry's root '${parts[0]}' is not an allowed world document type`;
   }
   if (kind === 'packDocument' && !PACK_ID_PATTERN.test(`world.${parts[2]}`)) {
      return `a pack document entry's pack 'world.${parts[2]}' is not a world pack id`;
   }
   /** @type {string} The leaf, `<Name>.<id>`. */
   const leaf = chain.slice(-2).join('.');
   if (leaf !== `${fields.documentName}.${fields.id}`) {
      return `the uuid's last document '${leaf}' is not the entry's documentName and id`;
   }
   return null;
}

/**
 * Judge one recorded entry without touching the world.
 * @param {unknown} entry - The candidate entry.
 * @returns {string | null} Why the entry is refused, or null when it is well formed.
 */
export function entryProblem(entry) {
   if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return 'an entry is not an object';
   }
   /** @type {Record<string, unknown>} The entry as a plain record. */
   const fields = entry;
   if (typeof fields.uuid !== 'string') {
      return `uuid '${String(fields.uuid).slice(0, 60)}' is not a world, embedded or pack document uuid`;
   }
   if (fields.uuid.length > UUID_MAX_CHARS) {
      return `uuid is longer than ${UUID_MAX_CHARS} characters`;
   }
   /** @type {'world' | 'embedded' | 'packDocument' | null} The kind of the uuid. */
   const kind = entryKind(fields.uuid);
   /** @type {string | null} Why the uuid, type or id is refused. */
   const problem = kind === 'world' ? worldEntryProblem(fields) : leafEntryProblem(fields, kind);
   if (problem !== null) {
      return problem;
   }
   if (typeof fields.createdBy !== 'string' || fields.createdBy.length > CREATED_BY_MAX_CHARS) {
      return 'createdBy is not a short string';
   }
   return null;
}

/**
 * Judge a parsed running list without touching the world.
 * @param {unknown} record - The parsed file content.
 * @param {string} world - The only world that may be touched.
 * @returns {string | null} Why the record is refused, or null when it is well formed.
 */
export function recordProblem(record, world) {
   if (typeof record !== 'object' || record === null || Array.isArray(record)) {
      return 'the record is not an object';
   }
   /** @type {Record<string, unknown>} The record as a plain object. */
   const fields = record;
   if (typeof fields.pending !== 'boolean') {
      return 'pending is not a boolean';
   }
   if (fields.world !== world) {
      return `the record belongs to world '${String(fields.world).slice(0, 40)}', not '${world}'`;
   }
   if (!Array.isArray(fields.entries) || fields.entries.length > ENTRIES_MAX) {
      return `entries is not a list of at most ${ENTRIES_MAX}`;
   }
   for (const entry of fields.entries) {
      /** @type {string | null} Why this entry is refused. */
      const problem = entryProblem(entry);
      if (problem !== null) {
         return problem;
      }
   }
   return null;
}

/**
 * Read the running list.
 * @param {string} file - The running-list file.
 * @returns {unknown} The parsed record, or null when no file exists.
 * @throws {Error} When the file is not valid JSON.
 */
function readRecord(file) {
   if (!fs.existsSync(file)) {
      return null;
   }
   try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
   } catch {
      throw new Error(`e2e registry refuses a record that is not valid JSON: ${file}`);
   }
}

/**
 * Overwrite the running list.
 * @param {string} file - The running-list file.
 * @param {RegistryRecord} record - The record to write.
 * @returns {void}
 */
function writeRecord(file, record) {
   fs.mkdirSync(path.dirname(file), { recursive: true });
   fs.writeFileSync(file, JSON.stringify(record, null, 3));
}

/**
 * Read the running list and refuse a corrupt one.
 * @param {string} file - The running-list file.
 * @param {string} world - The only world that may be touched.
 * @returns {RegistryRecord | null} The validated record, or null when no file exists.
 * @throws {Error} When the record is corrupt, belongs to another world, or holds an entry the teardown must not touch.
 */
export function readValidRecord(file, world) {
   /** @type {unknown} The parsed file. */
   const record = readRecord(file);
   if (record === null) {
      return null;
   }
   /** @type {string | null} Why the record is refused. */
   const problem = recordProblem(record, world);
   if (problem !== null) {
      throw new Error(`e2e registry refuses its running list (${file}): ${problem}.`);
   }
   return record;
}

/**
 * Throw unless the page is in the world the e2e suite may modify.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {string} world - The only world that may be touched.
 * @returns {Promise<string>} The world id.
 */
export async function assertTestWorld(page, world = TEST_WORLD) {
   // The registry deletes by name prefix, so it only runs in a world that is marked as a test world by its id, or that
   // the environment names exactly. A human-made document named with the prefix in such a world is deleted.
   if (!world.startsWith('test-') && process.env.WIRETAP_E2E_ALLOW_WORLD !== world) {
      throw new Error(
         `e2e registry refuses world '${world}': its id must start with 'test-' ` +
            'or WIRETAP_E2E_ALLOW_WORLD must name it.',
      );
   }
   /** @type {string} The id of the world the page is in. */
   const actual = await page.evaluate(() => game.world.id);
   if (actual !== world) {
      throw new Error(`e2e registry refuses to run in world '${actual}'; it only runs in '${world}'.`);
   }
   return actual;
}

/**
 * Format a bounded list for a failure message.
 * @param {string[]} lines - The items.
 * @returns {string} The first items and the count of the rest.
 */
export function listed(lines) {
   /** @type {string} The shown items. */
   const shown = lines.slice(0, REPORT_MAX).join('; ');
   return lines.length > REPORT_MAX ? `${shown}; and ${lines.length - REPORT_MAX} more` : shown;
}

/**
 * Record a document an e2e flow created, as soon as its id is known. The record survives a spec, a reload and a crash,
 * so the next run can tear the document down. An entry the teardown would refuse is refused here.
 * @param {EvaluatePage} page - The logged-in GM page, used for the world id.
 * @param {RegistryEntry} entry - The created document.
 * @param {RegistryOptions} [options] - The file and world.
 * @returns {Promise<void>} Resolves once the record is written.
 * @throws {Error} When the entry is malformed or the page is not in the test world.
 */
export async function recordDocument(page, entry, { file = DEFAULT_RECORD_FILE, world = TEST_WORLD } = {}) {
   /** @type {string | null} Why the entry is refused. */
   const problem = entryProblem(entry);
   if (problem !== null) {
      throw new Error(`e2e registry refuses to record a document: ${problem}.`);
   }
   await assertTestWorld(page, world);
   // An earlier record that cannot be read, belongs to another world or is invalid may hold pending entries: it is
   // never replaced, so the failure surfaces instead of the entries being forgotten.
   /** @type {RegistryRecord | null} The earlier record, validated. */
   const previous = readValidRecord(file, world);
   /** @type {RegistryEntry[]} Earlier entries that are still pending. */
   const kept = previous !== null && previous.pending ? previous.entries : [];
   if (kept.length + 1 > ENTRIES_MAX) {
      throw new Error(`e2e registry refuses to record more than ${ENTRIES_MAX} documents in one running list.`);
   }
   writeRecord(file, {
      pending: true,
      world,
      entries: [
         ...kept,
         entry,
      ],
   });
}

/**
 * Inspect the recorded documents in the page or, with `remove`, delete them. Runs in the browser: it reads only its
 * argument and the Foundry globals. Both modes judge an embedded or pack-document entry with the same `judgeLeaf`, so
 * the inspection and the check repeated right before each delete cannot drift apart.
 * Without `remove` it checks that every recorded document is still one the teardown may delete and deletes nothing. A
 * pack is safe only when it is a world pack whose title starts with the e2e prefix. A User is safe only when it is
 * neither the signed-in user nor a Gamemaster (role 4), so a prefixed Assistant test user can be deleted. An embedded
 * or pack-document entry whose leaf or pack is gone is skipped.
 * With `remove` it deletes the recorded documents through `document.delete()` and the recorded packs through
 * `pack.deleteCompendium()`, unlocking a locked pack first because `deleteCompendium` throws for a locked one
 * (`client/documents/collections/compendium-collection.mjs`). Embedded and pack-document entries go first, in reverse
 * record order, so a leaf recorded after its own recorded parent is deleted before it; a leaf whose parent or pack is
 * already gone resolves to nothing and is skipped. A document in a locked world pack is deleted with the pack unlocked,
 * and the pack is locked again even when the delete throws. Then the key of each recorded pack that was deleted or was
 * already gone, and no other key, is removed from the core setting `configSetting`; the setting is written only when
 * one of those keys is present. When the removal leaves no key and `configStored` is false, the stored Setting is
 * deleted instead, so the setting is left as the run found it: unstored, reading its default.
 * @param {{ entries: KindedEntry[], order: string[], prefix: string, rules: IdentityRules, packType: string,
 * configSetting: string, configStored: boolean | null, remove: boolean }} input - The recorded entries, the type
 * deletion order, the e2e name prefix, the identity rules of the types that do not carry it in `name`, the document
 * name of a recorded pack, the core setting that holds the pack configurations, whether the pending run's snapshot
 * stored that setting (null: no run is pending) and whether to delete.
 * @returns {Promise<string[]>} Without `remove`, one line per document that must not be deleted (empty when all are
 * safe); with `remove`, empty once the documents and packs are gone and their pack keys removed.
 * @throws {Error} With `remove`, when a document or pack no longer passes the identity test just before its deletion.
 */
async function inspectOrDeleteRecorded({
   entries,
   order,
   prefix,
   rules,
   packType,
   configSetting,
   configStored,
   remove,
}) {
   /**
    * Resolve an embedded or pack-document entry in the page and judge it by the identity test. A pack document needs a
    * world pack (the pack itself need not carry the prefix); an embedded document needs a root that is in no pack; both
    * need the recorded class and the e2e prefix on the leaf by its identity rule. The parent's prefix is not checked.
    * @param {KindedEntry} entry - The embedded or pack-document entry.
    * @returns {Promise<{ problem: string | null, leaf: any, pack: any }>} Why the leaf must not be deleted (null when
    * it is safe or gone), the leaf (null when it or its pack is gone) and, for a pack document, its pack (else null).
    */
   async function judgeLeaf(entry) {
      /** @type {any} The pack of a pack-document entry; null for an embedded entry or a pack that is gone. */
      let pack = null;
      if (entry.kind === 'packDocument') {
         pack = game.packs.get(entry.uuid.split('.').slice(1, 3).join('.')) ?? null;
         if (!pack) {
            return {
               problem: null,
               leaf: null,
               pack,
            };
         }
         if (pack.metadata.packageType !== 'world') {
            return {
               problem: `${entry.uuid} is not in a world pack`,
               leaf: null,
               pack,
            };
         }
      }
      /** @type {any} The resolved leaf, or null when it no longer exists. */
      const leaf = await fromUuid(entry.uuid);
      /** @type {string | null} Why the leaf must not be deleted. */
      let problem = null;
      if (leaf) {
         /** @type {any} The top document of the leaf's parent chain. */
         let root = leaf;
         while (root.parent) {
            root = root.parent;
         }
         /** @type {{ field: string, prefix: string }} The field that must carry the e2e prefix. */
         const rule = rules[entry.documentName] ?? {
            field: 'name',
            prefix,
         };
         if (leaf.documentName !== entry.documentName) {
            problem = `${entry.uuid} resolves to a ${leaf.documentName}, not a ${entry.documentName}`;
         } else if (entry.kind === 'embedded' && root.pack) {
            problem = `${entry.uuid} is in a compendium`;
         } else if (typeof leaf[rule.field] !== 'string' || !leaf[rule.field].startsWith(rule.prefix)) {
            problem = `${entry.uuid} is not named with the e2e prefix`;
         }
      }
      return {
         problem,
         leaf,
         pack,
      };
   }

   if (!remove) {
      /** @type {string[]} The violations found. */
      const violations = [];
      for (const entry of entries) {
         if (entry.kind !== 'world') {
            /** @type {{ problem: string | null }} The judged leaf. */
            const { problem } = await judgeLeaf(entry);
            if (problem !== null) {
               violations.push(problem);
            }
            continue;
         }
         if (entry.documentName === packType) {
            /** @type {any} The recorded pack, or undefined when it no longer exists. */
            const pack = game.packs.get(entry.id);
            if (
               pack &&
               (
                  pack.metadata.packageType !== 'world' ||
                  typeof pack.title !== 'string' ||
                  !pack.title.startsWith(prefix)
               )
            ) {
               violations.push(`${entry.id} is not a world pack titled with the e2e prefix`);
            }
            continue;
         }
         /** @type {any} The resolved document, or null when it no longer exists. */
         const document = await fromUuid(entry.uuid);
         if (!document) {
            continue;
         }
         if (document.documentName !== entry.documentName) {
            violations.push(`${entry.uuid} resolves to a ${document.documentName}, not a ${entry.documentName}`);
         } else if (document.pack) {
            violations.push(`${entry.uuid} is in a compendium`);
         } else if (document.parent) {
            violations.push(`${entry.uuid} is not a world document`);
         } else if (
            document.documentName === 'User' &&
            (document.id === game.user.id || document.role === CONST.USER_ROLES.GAMEMASTER)
         ) {
            violations.push(`${entry.uuid} is the signed-in user or a game master`);
         } else {
            /** @type {{ field: string, prefix: string }} The field that must carry the e2e prefix. */
            const rule = rules[entry.documentName] ?? {
               field: 'name',
               prefix,
            };
            if (typeof document[rule.field] !== 'string' || !document[rule.field].startsWith(rule.prefix)) {
               violations.push(`${entry.uuid} is not named with the e2e prefix`);
            }
         }
      }
      return violations;
   }
   /** @type {KindedEntry[]} The embedded and pack-document entries, the last recorded first. */
   const leaves = entries.filter((entry) => entry.kind !== 'world').reverse();
   for (const entry of leaves) {
      // The same test as the inspection, repeated for this leaf immediately before it is deleted.
      /** @type {{ problem: string | null, leaf: any, pack: any }} The judged leaf. */
      const { problem, leaf, pack } = await judgeLeaf(entry);
      if (problem !== null) {
         throw new Error(`${problem}.`);
      }
      if (!leaf) {
         continue;
      }
      if (pack?.locked) {
         await pack.configure({ locked: false });
         try {
            await leaf.delete();
         } finally {
            await pack.configure({ locked: true });
         }
      } else {
         await leaf.delete();
      }
   }
   /** @type {KindedEntry[]} The world entries sorted so that each type is deleted in its place in the order. */
   const sorted = entries
      .filter((entry) => entry.kind === 'world')
      .sort((a, b) => order.indexOf(a.documentName) - order.indexOf(b.documentName));
   /** @type {string[]} The ids of the recorded packs deleted here or already gone. */
   const gonePackIds = [];
   for (const entry of sorted) {
      if (entry.documentName === packType) {
         /** @type {any} The recorded pack, or undefined when it no longer exists. */
         const pack = game.packs.get(entry.id);
         if (pack) {
            // The same test as the inspection, repeated for this pack immediately before it is deleted.
            if (
               pack.metadata.packageType !== 'world' ||
               typeof pack.title !== 'string' ||
               !pack.title.startsWith(prefix)
            ) {
               throw new Error(`${entry.id} is no longer a world pack titled with the e2e prefix.`);
            }
            if (pack.locked) {
               await pack.configure({ locked: false });
            }
            await pack.deleteCompendium();
         }
         gonePackIds.push(entry.id);
         continue;
      }
      /** @type {any} The resolved document, or null when it no longer exists. */
      const document = await fromUuid(entry.uuid);
      if (!document) {
         continue;
      }
      // The same test as the inspection, repeated for this document immediately before it is deleted.
      /** @type {{ field: string, prefix: string }} The field that must carry the e2e prefix. */
      const rule = rules[entry.documentName] ?? {
         field: 'name',
         prefix,
      };
      if (
         document.documentName !== entry.documentName ||
         document.pack ||
         document.parent ||
         typeof document[rule.field] !== 'string' ||
         !document[rule.field].startsWith(rule.prefix) ||
         (entry.documentName === 'User' &&
            (document.id === game.user.id || document.role === CONST.USER_ROLES.GAMEMASTER))
      ) {
         throw new Error(`${entry.uuid} is not named with the e2e prefix or is no longer a deletable world document.`);
      }
      await document.delete();
   }
   /** @type {Record<string, object>} The pack configurations, keyed by pack id. */
   const configuration = game.settings.get('core', configSetting);
   if (gonePackIds.some((id) => Object.hasOwn(configuration, id))) {
      /** @type {Record<string, object>} The configurations of every other pack. */
      const kept = Object.fromEntries(Object.entries(configuration).filter(([id]) => !gonePackIds.includes(id)));
      if (configStored === false && Object.keys(kept).length === 0) {
         // The run started with no stored Setting for the key, so removing its last key deletes the Setting again.
         await game.settings.storage.get('world').getSetting(`core.${configSetting}`)?.delete();
      } else {
         await game.settings.set('core', configSetting, kept);
      }
   }
   return [];
}

/**
 * Tell whether the pending run's settings snapshot holds a stored world Setting for `core.compendiumConfiguration`, so
 * the teardown and the sweep leave that setting as the run found it when they remove the last pack key from it, as the
 * gate restore does for its settings.
 * @param {SettleOptions} options - The world and run file.
 * @returns {boolean | null} Whether the snapshot holds the Setting; null when no run is pending, and the removal then
 * writes the emptied value.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
function packConfigStored({ world = TEST_WORLD, runFile = DEFAULT_RUN_FILE }) {
   /** @type {import('./runRecord.js').RunRecord | null} The run file, validated. */
   const record = readValidRunRecord(runFile, world);
   if (record === null || !record.pending) {
      return null;
   }
   return record.settings.some((setting) => setting.key === `core.${PACK_CONFIG_SETTING}` && setting.user === null);
}

/**
 * Delete every recorded document and pack through a Foundry call, never by touching files, then mark the record as
 * restored. Every entry is validated first (uuid grammar of its kind, world document, embedded document outside any
 * pack, document in a world pack or world pack, e2e prefix); if any is not safe, nothing is deleted, the record stays
 * pending and the call throws.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettleOptions} [options] - The file, world and run file (read for `packConfigStored`).
 * @returns {Promise<void>} Resolves once the recorded documents are gone; does nothing when nothing is pending.
 * @throws {Error} When the record or run file is corrupt, belongs to another world, or names a document that must not
 * be deleted.
 */
export async function teardownRecorded(page, {
   file = DEFAULT_RECORD_FILE,
   world = TEST_WORLD,
   runFile = DEFAULT_RUN_FILE,
} = {}) {
   /** @type {RegistryRecord | null} The validated running list, or null when no file exists. */
   const record = readValidRecord(file, world);
   if (record === null || !record.pending) {
      return;
   }
   await assertTestWorld(page, world);
   /** @type {KindedEntry[]} The entries with their kinds, for the page functions. */
   const entries = record.entries.map((entry) => ({
      ...entry,
      kind: entryKind(entry.uuid),
   }));
   /** @type {Omit<Parameters<typeof inspectOrDeleteRecorded>[0], 'remove'>} The page input of both modes. */
   const input = {
      entries,
      order: [...ALLOWED_DOCUMENT_NAMES],
      prefix: E2E_PREFIX,
      rules: IDENTITY_RULES,
      packType: PACK_DOCUMENT_NAME,
      configSetting: PACK_CONFIG_SETTING,
      configStored: packConfigStored({
         world,
         runFile,
      }),
   };
   /** @type {string[]} The documents the teardown must not delete. */
   const violations = await page.evaluate(inspectOrDeleteRecorded, {
      ...input,
      remove: false,
   });
   if (violations.length > 0) {
      throw new Error(`e2e registry refuses to delete: ${listed(violations)}. Nothing was deleted.`);
   }
   await page.evaluate(inspectOrDeleteRecorded, {
      ...input,
      remove: true,
   });
   writeRecord(file, {
      ...record,
      pending: false,
      entries: [],
   });
}

/**
 * Find and delete, in the page, the world documents named with the e2e prefix and the packs titled with it. Runs in
 * the browser. A candidate is deleted only when it is a world document of an allowed type or a world pack; anything
 * else named with the prefix is reported as a violation and left alone. A User that is the signed-in user or holds
 * game-master powers (`isGM`: an Assistant or a Gamemaster) is a violation too: an unrecorded one is reported, never
 * deleted. A locked pack is unlocked first because
 * `deleteCompendium` throws for a locked one (`client/documents/collections/compendium-collection.mjs`). The key of
 * each deleted pack, and no other key, is then removed from the core setting `configSetting`; the setting is written
 * only when one of those keys is present. When the removal leaves no key and `configStored` is false, the stored
 * Setting is deleted instead, so the setting is left as the run found it: unstored, reading its default.
 * @param {{ prefix: string, order: string[], rules: IdentityRules, packType: string, configSetting: string,
 * configStored: boolean | null }} input - The e2e name prefix, the allowed types in deletion order, the identity rules
 * of the types that do not carry it in `name`, the document name of a pack, the core setting that holds the pack
 * configurations and whether the pending run's snapshot stored that setting (null: no run is pending).
 * @returns {Promise<{ swept: string[], violations: string[] }>} The documents and packs deleted and the ones left
 * alone.
 */
async function sweepPrefixed({ prefix, order, rules, packType, configSetting, configStored }) {
   /** @type {string[]} The documents deleted. */
   const swept = [];
   /** @type {string[]} The documents named with the prefix that were not deleted. */
   const violations = [];
   /** @type {Array<{ document: any, line: string }>} The documents to delete, in deletion order. */
   const doomed = [];
   /** @type {Array<{ pack: any, line: string }>} The world packs to delete after the documents. */
   const doomedPacks = [];
   for (const documentName of order) {
      if (documentName === packType) {
         for (const pack of [...game.packs]) {
            if (typeof pack.title !== 'string' || !pack.title.startsWith(prefix)) {
               continue;
            }
            if (pack.metadata.packageType !== 'world') {
               violations.push(`${packType} ${pack.collection}`);
               continue;
            }
            doomedPacks.push({
               pack,
               line: `${packType} ${pack.title}`,
            });
         }
         continue;
      }
      /** @type {any} The world collection of this type, or undefined when the world has none. */
      const collection = game.collections.get(documentName);
      /** @type {{ field: string, prefix: string }} The field that must carry the e2e prefix. */
      const rule = rules[documentName] ?? {
         field: 'name',
         prefix,
      };
      for (const document of [...(collection ?? [])]) {
         if (typeof document[rule.field] !== 'string' || !document[rule.field].startsWith(rule.prefix)) {
            continue;
         }
         if (
            document.documentName !== documentName ||
            document.pack ||
            document.parent ||
            (documentName === 'User' && (document.id === game.user.id || document.isGM))
         ) {
            violations.push(`${documentName} ${document.uuid}`);
            continue;
         }
         doomed.push({
            document,
            line: `${documentName} ${document[rule.field]}`,
         });
      }
   }
   // Nothing is deleted when any document named with the prefix must not be.
   if (violations.length === 0) {
      for (const { document, line } of doomed) {
         await document.delete();
         swept.push(line);
      }
      for (const { pack, line } of doomedPacks) {
         if (pack.locked) {
            await pack.configure({ locked: false });
         }
         await pack.deleteCompendium();
         swept.push(line);
      }
      /** @type {string[]} The ids of the packs deleted. */
      const deletedIds = doomedPacks.map(({ pack }) => pack.collection);
      /** @type {Record<string, object>} The pack configurations, keyed by pack id. */
      const configuration = game.settings.get('core', configSetting);
      if (deletedIds.some((id) => Object.hasOwn(configuration, id))) {
         /** @type {Record<string, object>} The configurations of every other pack. */
         const kept = Object.fromEntries(Object.entries(configuration).filter(([id]) => !deletedIds.includes(id)));
         if (configStored === false && Object.keys(kept).length === 0) {
            // The run started with no stored Setting for the key, so removing its last key deletes the Setting again.
            await game.settings.storage.get('world').getSetting(`core.${configSetting}`)?.delete();
         } else {
            await game.settings.set('core', configSetting, kept);
         }
      }
   }
   return {
      swept,
      violations,
   };
}

/**
 * Sweep the world documents named with the e2e prefix and the packs titled with it that no running list recorded,
 * deleting them through Foundry calls (`document.delete()`, `pack.deleteCompendium()`) with the same validation as the
 * recorded teardown. Call it after `teardownRecorded`: whatever it finds is unrecorded.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettleOptions} [options] - The world and run file (read for `packConfigStored`).
 * @returns {Promise<string[]>} `<DocumentName> <name>` of each unrecorded document and `Compendium <title>` of each
 * unrecorded pack that was deleted.
 * @throws {Error} When a document named with the prefix is not a world document of an allowed type, or a pack titled
 * with it is not a world pack, or when the run file is corrupt or belongs to another world.
 */
export async function sweepUnrecorded(page, { world = TEST_WORLD, runFile = DEFAULT_RUN_FILE } = {}) {
   await assertTestWorld(page, world);
   /** @type {{ swept: string[], violations: string[] }} What the sweep did. */
   const outcome = await page.evaluate(sweepPrefixed, {
      prefix: E2E_PREFIX,
      order: [...ALLOWED_DOCUMENT_NAMES],
      rules: IDENTITY_RULES,
      packType: PACK_DOCUMENT_NAME,
      configSetting: PACK_CONFIG_SETTING,
      configStored: packConfigStored({
         world,
         runFile,
      }),
   });
   if (outcome.violations.length > 0) {
      throw new Error(`e2e sweep refuses to delete: ${listed(outcome.violations)}.`);
   }
   return outcome.swept;
}

/**
 * @typedef {{ from: number, to: number | null }} ChatWindow
 * The run window of the chat sweep, in page-clock ms since the epoch: messages stamped at or after `from` and, when
 * `to` is a number, at or before `to`.
 */

/**
 * Find the chat window of a settle from the run file: none when the file is missing or not pending, the run start
 * onward during a run, and the run start to the last settle in a crashed-run recovery. Deleting messages by time is
 * the one exception to the e2e prefix rule, so it is bounded to the run: between runs other suites and people use the
 * world.
 * @param {SettleOptions} options - The world, run file and crashed-run flag.
 * @returns {ChatWindow | null} The window, or null when the settle touches no message by time.
 * @throws {Error} When the run file is corrupt or belongs to another world.
 */
function chatWindow({ world = TEST_WORLD, runFile = DEFAULT_RUN_FILE, crashedRun = false }) {
   /** @type {import('./runRecord.js').RunRecord | null} The run file, validated. */
   const record = readValidRunRecord(runFile, world);
   if (record === null || !record.pending) {
      return null;
   }
   return {
      from: record.runStartedAt,
      to: crashedRun ? record.lastActiveAt : null,
   };
}

/**
 * List, and with `clear` remove, in the page, the chat messages in the run window and the hotbar slots of the e2e
 * users whose Macro is gone. The e2e users are every User whose name starts with the e2e prefix, plus the signed-in
 * user. Messages go in one `ChatMessage.deleteDocuments` call; a slot is emptied with `assignHotbarMacro(null, slot)`,
 * because deleting a Macro leaves its slot. Messages stamped after a bounded window's end are only listed in `late`.
 * Runs in the browser.
 * @param {{ prefix: string, window: ChatWindow | null, clear: boolean }} input - The e2e name prefix, the chat window
 * (null: no message is touched) and whether to remove what is found.
 * @returns {Promise<{ lines: string[], late: string[] }>} `ChatMessage <id> (since run start)` per message in the
 * window and `Hotbar <user name> slot <n>` per broken slot; `ChatMessage <id> at <ISO time> by <author name>` per
 * message after the window's end.
 */
async function windowAndHotbar({ prefix, window, clear }) {
   /** @type {string[]} The messages and slots found. */
   const lines = [];
   /** @type {string[]} The messages stamped after the window's end. */
   const late = [];
   if (window !== null) {
      /** @type {string[]} The ids of the messages in the window. */
      const ids = [];
      for (const message of game.messages) {
         if (message.timestamp < window.from) {
            continue;
         }
         if (window.to !== null && message.timestamp > window.to) {
            // The author of a message can be a deleted user; the stored id then names it.
            late.push(`ChatMessage ${message.id} at ${new Date(message.timestamp).toISOString()} by ${
               message.author?.name ?? message._source.author
            }`);
            continue;
         }
         ids.push(message.id);
      }
      if (clear && ids.length > 0) {
         await ChatMessage.deleteDocuments(ids);
      }
      lines.push(...ids.map((id) => `ChatMessage ${id} (since run start)`));
   }
   /** @type {Set<User>} The e2e users, the signed-in user included once. */
   const users = new Set([...game.users].filter(
      (user) => typeof user.name === 'string' && user.name.startsWith(prefix),
   ));
   users.add(game.user);
   for (const user of users) {
      for (const [slot, macroId] of Object.entries(user.hotbar)) {
         if (game.macros.has(macroId)) {
            continue;
         }
         if (clear) {
            await user.assignHotbarMacro(null, Number(slot));
         }
         lines.push(`Hotbar ${user.name} slot ${slot}`);
      }
   }
   return {
      lines,
      late,
   };
}

/**
 * Delete the chat messages of the run window and empty the e2e users' hotbar slots whose Macro is gone. Call it after
 * `sweepUnrecorded`: recorded and prefixed messages are gone by then, so the window finds only messages nothing else
 * accounted for. In a crashed-run recovery, the messages after the run's last settle are left and logged.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettleOptions} options - The world, run file and crashed-run flag.
 * @returns {Promise<string[]>} `ChatMessage <id> (since run start)` per message deleted and
 * `Hotbar <user name> slot <n>` per slot emptied.
 * @throws {Error} When the page is not in the test world or the run file is corrupt.
 */
async function sweepWindowAndHotbar(page, options) {
   await assertTestWorld(page, options.world ?? TEST_WORLD);
   /** @type {{ lines: string[], late: string[] }} What the sweep removed and the later messages it left. */
   const outcome = await page.evaluate(windowAndHotbar, {
      prefix: E2E_PREFIX,
      window: chatWindow(options),
      clear: true,
   });
   if (outcome.late.length > 0) {
      e2eLog(`left ${outcome.late.length} chat messages created after the crashed run's last settle: ${
         listed(outcome.late)
      }`);
   }
   return outcome.lines;
}

/**
 * List, in the page, what the census counts. Runs in the browser.
 * @param {{ prefix: string, order: string[], rules: IdentityRules, packType: string, configSetting: string,
 * packIdPrefix: string }} input - The e2e name prefix, the world document types to scan, the identity rules of the
 * types that do not carry it in `name`, the document name of a pack, the core setting that holds the pack
 * configurations and the id prefix of an e2e pack.
 * @returns {string[]} One line per leftover.
 */
function countLeftovers({ prefix, order, rules, packType, configSetting, packIdPrefix }) {
   /** @type {string[]} The leftovers found. */
   const found = [];
   for (const documentName of order) {
      if (documentName === packType) {
         for (const pack of game.packs) {
            if (
               pack.metadata.packageType === 'world' &&
               typeof pack.title === 'string' &&
               pack.title.startsWith(prefix)
            ) {
               found.push(`${packType} ${pack.title}`);
            }
         }
         for (const id of Object.keys(game.settings.get('core', configSetting))) {
            if (id.startsWith(packIdPrefix) && !game.packs.has(id)) {
               found.push(`${configSetting} ${id}`);
            }
         }
         continue;
      }
      /** @type {{ field: string, prefix: string }} The field that must carry the e2e prefix. */
      const rule = rules[documentName] ?? {
         field: 'name',
         prefix,
      };
      for (const document of game.collections.get(documentName) ?? []) {
         if (typeof document[rule.field] === 'string' && document[rule.field].startsWith(rule.prefix)) {
            found.push(`${documentName} ${document[rule.field]}`);
         }
      }
   }
   for (const combat of game.combats ?? []) {
      found.push(`Combat ${combat.id}`);
   }
   for (const scene of game.scenes ?? []) {
      for (const token of scene.tokens ?? []) {
         if (token.actorId && !game.actors.has(token.actorId)) {
            found.push(`Token ${scene.id}.${token.id} (orphan)`);
         }
      }
   }
   return found;
}

/**
 * Count what a finished run must not leave in the test world: world documents named with the e2e prefix, world packs
 * titled with it, `compendiumConfiguration` keys of e2e pack ids whose pack no longer exists, every combat, every
 * token whose actor no longer resolves, every chat message in the run window (see `chatWindow`) and every hotbar slot
 * of an e2e user whose Macro is gone. A non-empty result means a flow created something it did not record, a teardown
 * failed, or another run left combats behind.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettleOptions} [options] - The world, run file and crashed-run flag.
 * @returns {Promise<string[]>} One line per leftover: `<DocumentName> <name>`, `Compendium <title>`,
 * `compendiumConfiguration <pack id>`, `Combat <id>`, `Token <scene>.<id>`, `ChatMessage <id> (since run start)`,
 * `Hotbar <user name> slot <n>`.
 * @throws {Error} When the page is not in the test world or the run file is corrupt.
 */
export async function censusPrefixed(page, {
   world = TEST_WORLD,
   runFile = DEFAULT_RUN_FILE,
   crashedRun = false,
} = {}) {
   await assertTestWorld(page, world);
   /** @type {string[]} The leftover documents, packs, keys, combats and tokens. */
   const found = await page.evaluate(countLeftovers, {
      prefix: E2E_PREFIX,
      order: [...ALLOWED_DOCUMENT_NAMES],
      rules: IDENTITY_RULES,
      packType: PACK_DOCUMENT_NAME,
      configSetting: PACK_CONFIG_SETTING,
      packIdPrefix: E2E_PACK_ID_PREFIX,
   });
   /** @type {{ lines: string[], late: string[] }} The messages in the run window and the broken hotbar slots. */
   const extra = await page.evaluate(windowAndHotbar, {
      prefix: E2E_PREFIX,
      window: chatWindow({
         world,
         runFile,
         crashedRun,
      }),
      clear: false,
   });
   return [
      ...found,
      ...extra.lines,
   ];
}

/**
 * List the setting keys a settle leaves out of its compare because their own record is still pending and its owner
 * puts them back later: the gate record's keys, the fixture record's key, and `core.compendiumConfiguration` while the
 * running list is pending with a world pack entry, whose teardown removes the pack's key.
 * @param {RegistryOptions} [options] - The running-list file and world.
 * @returns {Set<string>} The skipped keys, `<namespace>.<name>`.
 * @throws {Error} When the running list is corrupt or belongs to another world.
 */
export function settingsSkip({ file = DEFAULT_RECORD_FILE, world = TEST_WORLD } = {}) {
   /** @type {Set<string>} The keys of the gate and fixture records that are still pending. */
   const skip = new Set([
      ...pendingGateSettingKeys(),
      ...pendingFixtureSettingKeys(),
   ]);
   /** @type {RegistryRecord | null} The running list, validated. */
   const record = readValidRecord(file, world);
   if (record !== null && record.pending && record.entries.some((entry) => entry.documentName === PACK_DOCUMENT_NAME)) {
      skip.add(`core.${PACK_CONFIG_SETTING}`);
   }
   return skip;
}

/**
 * Put back every setting that differs from a pending run's snapshot, then move the run's `lastActiveAt` to the page
 * clock. The restore runs against the run's own snapshot and leaves out the keys of `settingsSkip`, whose owners put
 * them back later. A crashed-run settle, a missing run file and one that is not pending restore nothing.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettleOptions} [options] - The running-list file, world, run file and crashed-run flag.
 * @returns {Promise<string[]>} One line per setting restored; empty when nothing was due.
 * @throws {Error} When the page is not in the test world or the run file or running list is corrupt.
 */
async function restoreRunSettings(page, {
   file = DEFAULT_RECORD_FILE,
   world = TEST_WORLD,
   runFile = DEFAULT_RUN_FILE,
   crashedRun = false,
} = {}) {
   if (crashedRun) {
      return [];
   }
   /** @type {import('./runRecord.js').RunRecord | null} The run file, validated. */
   const record = readValidRunRecord(runFile, world);
   if (record === null || !record.pending) {
      return [];
   }
   /** @type {string[]} The lines of the settings put back. */
   const lines = await restoreSettings(page, await compareSettings(page, record.settings, settingsSkip({
      file,
      world,
   })));
   await touchRun(page, {
      file: runFile,
      world,
   });
   return lines;
}

/**
 * Tear down the recorded documents, sweep the unrecorded e2e documents, the chat messages of the run window and the
 * e2e users' broken hotbar slots, census the world and, while the run file is pending, put back the settings changed
 * since the run started and move its `lastActiveAt`, as the end of a spec or a run does.
 * @param {EvaluatePage} page - The logged-in GM page.
 * @param {SettleOptions} [options] - The running-list file, world, run file and crashed-run flag.
 * @returns {Promise<{ swept: string[], census: string[], settings: string[] }>} The unrecorded documents, messages and
 * slots removed, the remaining leftovers and the settings restored.
 */
export async function settleRegistry(page, options = {}) {
   await teardownRecorded(page, options);
   /** @type {string[]} The unrecorded documents, messages and slots removed. */
   const swept = [
      ...(await sweepUnrecorded(page, options)),
      ...(await sweepWindowAndHotbar(page, options)),
   ];
   /** @type {string[]} The leftovers the census found. */
   const census = await censusPrefixed(page, options);
   /** @type {string[]} The settings put back. */
   const settings = await restoreRunSettings(page, options);
   return {
      swept,
      census,
      settings,
   };
}

/**
 * Throw when a settle found anything the running list did not record, left anything behind or restored a setting.
 * @param {{ swept: string[], census: string[], settings: string[] }} result - The outcome of `settleRegistry`.
 * @returns {void}
 * @throws {Error} Listing the unrecorded documents that were deleted, the leftovers and the settings restored.
 */
export function assertSettled({ swept, census, settings }) {
   /** @type {string[]} The problems found. */
   const problems = [];
   if (swept.length > 0) {
      problems.push(`the sweep removed ${swept.length} unrecorded e2e items: ${listed(swept)}`);
   }
   if (census.length > 0) {
      problems.push(`the census found ${census.length} leftovers: ${listed(census)}`);
   }
   if (settings.length > 0) {
      problems.push(`the settle restored ${settings.length} settings the spec changed: ${listed(settings)}`);
   }
   if (problems.length > 0) {
      throw new Error(`e2e registry: ${problems.join('. ')}.`);
   }
}
