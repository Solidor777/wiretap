/**
 * The skill folder: the allowed skills written as native Claude Code skills under
 * `<root>/.wiretap/skills-<mcpPort>/.claude/skills/<name>/`, the directory a terminal-launched `claude` receives with
 * `--add-dir`, and the mirror that keeps it equal to the skills the router's default order lists. This is the second
 * importer of the `trash` package (after `server/backups.ts`): a skill, file or folder that is no longer listed leaves
 * through the recycle bin, never by a permanent delete. A sync does not wait on the recycle bin, whose every call on
 * Windows starts a helper process that takes hundreds of milliseconds: it moves each unwanted path at once into a new
 * directory of its own (`fs.mkdtempSync`, so a move never overwrites or merges) in the port's holding area
 * `<root>/.wiretap/skills-<mcpPort>-holding/`, outside the add-dir path, and hands that directory to the recycle bin
 * without awaiting it. A recycle that fails is logged and its directory stays in the holding area; the first sync of a
 * folder (the sync at sidecar start) recycles whatever the holding area holds. Each sync moves before it writes, so a
 * name or path that changed only in case lands correctly on Windows, where the two names share one folder entry.
 * Every directory and file a sync enters or writes is checked with `lstat` first, and a symbolic link (on Windows a
 * directory junction counts as one) is never followed or written through. A link at a skill's own folder, or inside the
 * folder of a listed skill, is left in place and logged, and that skill is left as it is. The folder of a skill that is
 * no longer listed (a removed skill, or a held risky one) is recycled whole, any link inside it included, so the skill
 * leaves the disk: the recycle bin takes the link itself, and what it points to outside the folder is never written,
 * read or recycled. Residual risk, as for the MCP config file: the check and the write are separate calls
 * (time-of-check to time-of-use), so a link swapped in between is not caught; no `O_NOFOLLOW` open is used.
 */

import fs from 'node:fs';
import path from 'node:path';
import trash from 'trash';
import type { TrashFunction } from './backups.ts';
import { createLogThrottle } from './logThrottle.ts';
import { describeCause } from './logText.ts';
import { defaultConfigRoot, refuseSymbolicLink } from './mcpConfigFile.ts';
import type { RegistrySkill } from './skillRegistry.ts';

// Name of the module-local directory holding every Wiretap file, relative to the root.
const WIRETAP_DIR_NAME: string = '.wiretap';

// Suffix of the holding area's directory name, after `skills-<mcpPort>`.
const HOLDING_SUFFIX: string = '-holding';

// The directories below the add-dir path that Claude Code reads skills from.
const SKILLS_SUBPATH: string[] = [
   '.claude',
   'skills',
];

// Longest failure cause written to a log line, in UTF-8 bytes.
const LOG_CAUSE_BYTES: number = 200;

// Lines the skill folder writes per throttle window.
const LOG_LIMIT: number = 10;

// Length of one throttle window in milliseconds.
const LOG_WINDOW_MS: number = 60_000;

/** Injectable dependencies of the skill folder; each has a production default. */
export interface SkillFolderOptions {
   /** The directory holding `.wiretap/`; default the module root. */
   root?: string;
   /** The recycle bin; default the `trash` package. */
   trash?: TrashFunction;
   /** Receives one sidecar log line; default `console.log`. */
   log?: (line: string) => void;
}

/** The skill folder of one MCP port. */
export interface SkillFolder {
   /** The `--add-dir` path, `<root>/.wiretap/skills-<mcpPort>`. */
   addDir: string;
   /** Create the skills directory when missing and return the add-dir path; throws on a symbolic link. */
   ensure(): string;
   /**
    * Make the skills directory hold exactly the given skills; resolves `false` when a step of this sync failed. The
    * recycle bin calls it starts are not awaited: their failures are logged later and do not change the result.
    */
   sync(skills: RegistrySkill[]): Promise<boolean>;
}

/** The mirror that keeps a skill folder equal to the bridge's listed skills. */
export interface SkillMirror {
   /** Resolves once no sync runs or is scheduled. */
   idle(): Promise<void>;
   /** Stop following the bridge; a running sync finishes and none is scheduled after it. */
   dispose(): void;
}

/** What the mirror reads from the Foundry bridge. */
export interface SkillMirrorBridge {
   /** The listed skills; with no options, in the router's default order (agent then human). */
   skills: (options?: object) => RegistrySkill[];
   /**
    * The endpoint a call with no options would reach, or undefined when none is: the same pick `skills` makes.
    * `skillsPushed` is false until that endpoint's first `bridge:registry` push is applied.
    */
   snapshot: (options?: object) => { skillsPushed: boolean } | undefined;
   /** Call the listener whenever the listed skills may have changed; returns the unsubscribe function. */
   subscribe: (listener: () => void) => () => void;
}

/** The existing entries below one skill folder, as forward-slash paths relative to it. */
interface SkillTree {
   /** The files. */
   files: string[];
   /** The directories. */
   dirs: string[];
}

/**
 * The `--add-dir` path of a port's skill folder.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {string} [root] - The directory that contains `.wiretap/`; defaults to the module root.
 * @returns {string} `<root>/.wiretap/skills-<mcpPort>`.
 */
export function skillsAddDir(mcpPort: number, root: string = defaultConfigRoot()): string {
   return path.join(root, WIRETAP_DIR_NAME, `skills-${mcpPort}`);
}

/**
 * Create `<addDir>/.claude/skills` one level at a time (mode 0o700 on creation only), refusing each of `.wiretap`,
 * `skills-<port>`, `.claude` and `skills` when it is a symbolic link before anything is created inside it.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {string} [root] - The directory that contains `.wiretap/`; defaults to the module root.
 * @returns {string} The add-dir path.
 * @throws {Error} When one of the four directories is a symbolic link or cannot be created.
 */
export function ensureSkillsDir(mcpPort: number, root: string = defaultConfigRoot()): string {
   // The add-dir path.
   const addDir: string = skillsAddDir(mcpPort, root);
   // The directory checked and created at each step.
   let dir: string = root;
   for (const name of [
      WIRETAP_DIR_NAME,
      path.basename(addDir),
      ...SKILLS_SUBPATH,
   ]) {
      dir = path.join(dir, name);
      refuseSymbolicLink(dir, 'use the skill folder');
      fs.mkdirSync(dir, {
         recursive: true,
         mode: 0o700,
      });
   }
   return addDir;
}

/**
 * Whether a path is a symbolic link, without following it.
 * @param {string} target - The path to inspect.
 * @returns {boolean} True for a symbolic link (or a Windows junction).
 * @throws {Error} When `lstat` fails, a missing path included.
 */
function isLink(target: string): boolean {
   return fs.lstatSync(target).isSymbolicLink();
}

/**
 * Create the skill folder of one MCP port.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {SkillFolderOptions} [options] - The root, recycle bin and log sink.
 * @returns {SkillFolder} The folder.
 */
export function createSkillFolder(mcpPort: number, options: SkillFolderOptions = {}): SkillFolder {
   // The directory that contains `.wiretap/`.
   const root: string = options.root ?? defaultConfigRoot();
   // The recycle bin.
   const moveToTrash: TrashFunction = options.trash ?? trash;
   // The throttled log sink; a broken folder must not flood the sidecar log on every registry push.
   const log: (line: string) => void = createLogThrottle({
      log: options.log ?? console.log,
      now: Date.now,
      limit: LOG_LIMIT,
      windowMs: LOG_WINDOW_MS,
      noun: 'skill folder lines',
   });
   // The add-dir path.
   const addDir: string = skillsAddDir(mcpPort, root);
   // The directory holding one folder per skill.
   const skillsDir: string = path.join(addDir, ...SKILLS_SUBPATH);
   // The `.wiretap` directory.
   const wiretapDir: string = path.join(root, WIRETAP_DIR_NAME);
   // The holding area: unwanted paths wait here, outside the add-dir path, for the recycle bin.
   const holdingDir: string = `${addDir}${HOLDING_SUFFIX}`;
   // Whether the holding area's leftovers from an earlier run were handed to the recycle bin.
   let leftoversRecycled: boolean = false;

   /**
    * Log a symbolic link that is left in place.
    * @param {string} target - The link's path.
    * @returns {void}
    */
   function logLink(target: string): void {
      log(`Wiretap sidecar | skill folder: ${target} is a symbolic link; it is left in place and not followed`);
   }

   /**
    * Log a failed step.
    * @param {string} verb - What failed: `write`, `recycle`, `read` or `create`.
    * @param {string} target - The path it failed on.
    * @param {unknown} cause - The thrown value.
    * @returns {void}
    */
   function logFailure(verb: string, target: string, cause: unknown): void {
      log(`Wiretap sidecar | skill folder: could not ${verb} ${target}: ${describeCause(cause, LOG_CAUSE_BYTES)}`);
   }

   /**
    * Create the holding area when missing (mode 0o700 on creation only), refusing `.wiretap` and the holding area
    * itself when either is a symbolic link before anything is created inside it.
    * @returns {void}
    * @throws {Error} When either directory is a symbolic link or cannot be created.
    */
   function ensureHoldingDir(): void {
      for (const dir of [
         wiretapDir,
         holdingDir,
      ]) {
         refuseSymbolicLink(dir, 'use the skill holding area');
         fs.mkdirSync(dir, {
            recursive: true,
            mode: 0o700,
         });
      }
   }

   /**
    * Hand one directory of the holding area to the recycle bin without awaiting it; a failure is logged and the
    * directory stays for the next start.
    * @param {string} held - The directory inside the holding area.
    * @returns {void}
    */
   function recycleHeld(held: string): void {
      moveToTrash([held], { glob: false }).catch((cause: unknown) => {
         logFailure('recycle', held, cause);
      });
   }

   /**
    * Move one path at once into a new directory of the holding area and hand that directory to the recycle bin. A
    * failure is logged and the path stays where it is; a directory created for a failed move is recycled too.
    * @param {string} target - The path to recycle.
    * @returns {boolean} Whether the path left its place.
    */
   function recycle(target: string): boolean {
      // The new directory the path moves into.
      let held: string;
      try {
         ensureHoldingDir();
         held = fs.mkdtempSync(path.join(holdingDir, `${path.basename(target)}-`));
      } catch (cause) {
         logFailure('recycle', target, cause);
         return false;
      }
      try {
         fs.renameSync(target, path.join(held, path.basename(target)));
      } catch (cause) {
         logFailure('recycle', target, cause);
         recycleHeld(held);
         return false;
      }
      recycleHeld(held);
      return true;
   }

   /**
    * Hand every entry of the holding area to the recycle bin, once per folder: what an earlier run left behind.
    * @returns {boolean} Whether the holding area could be read; a failure is logged.
    */
   function recycleLeftovers(): boolean {
      leftoversRecycled = true;
      try {
         ensureHoldingDir();
         for (const name of fs.readdirSync(holdingDir)) {
            recycleHeld(path.join(holdingDir, name));
         }
         return true;
      } catch (cause) {
         logFailure('recycle', holdingDir, cause);
         return false;
      }
   }

   /**
    * List the existing files and directories below a skill folder, checking each entry with `lstat`.
    * @param {string} skillDir - The skill folder, known to be a real directory.
    * @returns {SkillTree | null} The entries, or null when a symbolic link or a read failure was logged.
    */
   function readTree(skillDir: string): SkillTree | null {
      // The entries found so far.
      const tree: SkillTree = {
         files: [],
         dirs: [],
      };
      // The relative directories still to read; '' is the skill folder itself.
      const pending: string[] = [''];
      while (pending.length > 0) {
         // The relative directory read now.
         const relDir: string = pending.shift() as string;
         // Its absolute path.
         const absDir: string = path.join(skillDir, relDir);
         try {
            for (const name of fs.readdirSync(absDir)) {
               // The entry's relative path, with forward slashes as skill file paths use.
               const rel: string = relDir === '' ? name : `${relDir}/${name}`;
               // The entry's absolute path.
               const abs: string = path.join(absDir, name);
               // The entry itself, never its link target.
               const stat: fs.Stats = fs.lstatSync(abs);
               if (stat.isSymbolicLink()) {
                  logLink(abs);
                  return null;
               }
               if (stat.isDirectory()) {
                  tree.dirs.push(rel);
                  pending.push(rel);
               } else {
                  tree.files.push(rel);
               }
            }
         } catch (cause) {
            logFailure('read', absDir, cause);
            return null;
         }
      }
      return tree;
   }

   /**
    * Make one skill's folder hold exactly its files.
    * @param {RegistrySkill} skill - The wanted skill.
    * @returns {Promise<boolean>} Whether no failure was logged.
    */
   async function syncSkill(skill: RegistrySkill): Promise<boolean> {
      // The skill's folder.
      const skillDir: string = path.join(skillsDir, skill.name);
      try {
         if (isLink(skillDir)) {
            logLink(skillDir);
            return false;
         }
      } catch (cause) {
         if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
            logFailure('read', skillDir, cause);
            return false;
         }
      }
      try {
         fs.mkdirSync(skillDir, {
            recursive: true,
            mode: 0o700,
         });
      } catch (cause) {
         logFailure('create', skillDir, cause);
         return false;
      }
      // The existing entries below the folder.
      const tree: SkillTree | null = readTree(skillDir);
      if (tree === null) {
         return false;
      }
      // Whether every step succeeded.
      let ok: boolean = true;
      // The wanted file paths.
      const wanted: Set<string> = new Set(skill.files.map((file) => file.path));
      for (const rel of tree.files) {
         if (!wanted.has(rel)) {
            ok = recycle(path.join(skillDir, rel)) && ok;
         }
      }
      // The unwanted directories: those that hold no wanted path.
      const unwantedDirs: string[] = tree.dirs.filter((dir) => {
         return ![...wanted].some((file) => file.startsWith(`${dir}/`));
      });
      for (const dir of unwantedDirs) {
         // Whether an enclosing directory is recycled too, which takes this one with it.
         const enclosed: boolean = unwantedDirs.some((other) => dir.startsWith(`${other}/`));
         if (!enclosed) {
            ok = recycle(path.join(skillDir, dir)) && ok;
         }
      }
      for (const file of skill.files) {
         // The file's absolute path.
         const target: string = path.join(skillDir, ...file.path.split('/'));
         try {
            fs.mkdirSync(path.dirname(target), {
               recursive: true,
               mode: 0o700,
            });
         } catch (cause) {
            logFailure('create', path.dirname(target), cause);
            ok = false;
            continue;
         }
         try {
            if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === file.text) {
               continue;
            }
         } catch (cause) {
            logFailure('read', target, cause);
            ok = false;
            continue;
         }
         try {
            fs.writeFileSync(target, file.text, { mode: 0o600 });
         } catch (cause) {
            logFailure('write', target, cause);
            ok = false;
         }
      }
      return ok;
   }

   /**
    * Make the skills directory hold exactly the given skills. Never rejects: every failure is logged and the sync goes
    * on with the next item.
    * @param {RegistrySkill[]} skills - The wanted skills.
    * @returns {Promise<boolean>} `true` when no step failed, `false` when any failure was logged.
    */
   async function sync(skills: RegistrySkill[]): Promise<boolean> {
      try {
         ensureSkillsDir(mcpPort, root);
      } catch (cause) {
         logFailure('create', skillsDir, cause);
         return false;
      }
      // Whether every step succeeded.
      let ok: boolean = leftoversRecycled || recycleLeftovers();
      // The wanted skill names, compared exactly.
      const names: Set<string> = new Set(skills.map((skill) => skill.name));
      // The entries of the skills directory, or null when it could not be read.
      let entries: string[] | null = null;
      try {
         entries = fs.readdirSync(skillsDir);
      } catch (cause) {
         logFailure('read', skillsDir, cause);
         ok = false;
      }
      for (const name of entries ?? []) {
         if (names.has(name)) {
            continue;
         }
         // The unlisted entry's path.
         const target: string = path.join(skillsDir, name);
         try {
            if (isLink(target)) {
               logLink(target);
               ok = false;
               continue;
            }
         } catch (cause) {
            logFailure('read', target, cause);
            ok = false;
            continue;
         }
         // A real folder is recycled whole, links inside it included, without being walked.
         ok = recycle(target) && ok;
      }
      for (const skill of skills) {
         ok = (await syncSkill(skill)) && ok;
      }
      return ok;
   }

   return {
      addDir,
      ensure: (): string => ensureSkillsDir(mcpPort, root),
      sync,
   };
}

/**
 * The text two skill sets are compared by: their names, module ids and files.
 * @param {RegistrySkill[]} skills - The skills.
 * @returns {string} The serialized set.
 */
function skillsKey(skills: RegistrySkill[]): string {
   return JSON.stringify(skills.map((skill) => [
      skill.name,
      skill.moduleId,
      skill.files,
   ]));
}

/**
 * Keep a skill folder equal to the bridge's listed skills. One sync runs at start, which also recycles skills left from
 * an earlier run and empties the folder when no endpoint is connected yet. After it, a sync while no endpoint is
 * reachable (`bridge.snapshot()` is undefined, as after a page reload drops the GM client) or while the reachable one
 * has not pushed its skills yet (`skillsPushed` false: a reconnecting GM client identifies before its first
 * `bridge:registry` push) writes nothing and the folder keeps the last set it synced; that endpoint's first push brings
 * it up to date. An endpoint whose push lists no skills still empties it. Each bridge notification schedules one sync
 * with `setImmediate`, so notifications in one turn coalesce. At most one sync runs at a time; a change during a sync
 * runs exactly one more sync afterwards, with the skills read when it starts. A set equal to that of the last sync that
 * resolved `true` is skipped; after a sync that resolved `false` nothing is skipped, so the next notification syncs
 * the same set again.
 * @param {SkillMirrorBridge} bridge - The listed skills and their change notifications.
 * @param {SkillFolder} folder - The folder to keep equal to them.
 * @returns {SkillMirror} The mirror.
 */
export function startSkillMirror(bridge: SkillMirrorBridge, folder: SkillFolder): SkillMirror {
   // Whether a sync is running.
   let running: boolean = false;
   // Whether a sync is scheduled with `setImmediate` and has not started.
   let scheduled: boolean = false;
   // Whether a change arrived while a sync ran.
   let changed: boolean = false;
   // Whether the mirror was disposed.
   let disposed: boolean = false;
   // The serialized set of the last sync that resolved `true`, or null when none is to be skipped against.
   let lastSynced: string | null = null;
   // The resolvers of pending `idle()` calls.
   let waiters: Array<() => void> = [];
   // Whether the start sync has run.
   let started: boolean = false;

   /**
    * Resolve every pending `idle()` call when no sync runs or is scheduled.
    * @returns {void}
    */
   function settle(): void {
      if (running || scheduled) {
         return;
      }
      // The resolvers to call.
      const ready: Array<() => void> = waiters;
      waiters = [];
      for (const resolve of ready) {
         resolve();
      }
   }

   /**
    * Run syncs until no change is left to apply.
    * @returns {Promise<void>} Resolves when the last sync has ended.
    */
   async function run(): Promise<void> {
      scheduled = false;
      running = true;
      try {
         do {
            changed = false;
            if (disposed) {
               break;
            }
            // The endpoint the skills are read from, or undefined when none is reachable.
            const reached: { skillsPushed: boolean } | undefined = bridge.snapshot();
            if (started && (reached === undefined || !reached.skillsPushed)) {
               continue;
            }
            started = true;
            // The skills listed now, in the router's default order.
            const skills: RegistrySkill[] = bridge.skills();
            // Their serialized form.
            const key: string = skillsKey(skills);
            if (key !== lastSynced) {
               lastSynced = (await folder.sync(skills)) ? key : null;
            }
         } while (changed);
      } finally {
         running = false;
         settle();
      }
   }

   /**
    * Schedule a sync, or mark a change for the running one.
    * @returns {void}
    */
   function schedule(): void {
      if (disposed) {
         return;
      }
      if (running) {
         changed = true;
         return;
      }
      if (!scheduled) {
         scheduled = true;
         setImmediate((): void => {
            void run();
         });
      }
   }

   // Stops the bridge notifications.
   const unsubscribe: () => void = bridge.subscribe(schedule);
   schedule();

   return {
      idle: (): Promise<void> => {
         return new Promise((resolve) => {
            waiters.push(resolve);
            settle();
         });
      },
      dispose: (): void => {
         disposed = true;
         unsubscribe();
      },
   };
}
