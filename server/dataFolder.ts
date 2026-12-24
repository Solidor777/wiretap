import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Where the sidecar keeps its files: one data folder for the backups, the saved agent scripts, the agent file, the
 * write log, the generated Claude files and the terminal's workspace. By default it is the `Wiretap` folder beside
 * `Data` in the Foundry user data folder. Foundry replaces or removes the whole module folder when it updates or
 * uninstalls the module, and never touches a folder beside `Data`; that folder is also outside `Data`, which Foundry's
 * web server serves to every visitor.
 */

// Name of the data folder inside the Foundry user data folder.
export const DATA_FOLDER_NAME: string = 'Wiretap';

/** The resolved data folder. */
export interface DataFolder {
   /** The absolute path of the data folder. */
   folder: string;
   /** Where the path came from: `WIRETAP_DATA_DIR`, or the module's place in the Foundry user data folder. */
   source: 'env' | 'layout';
   /** The Foundry user data folder the module is installed in; null when the module is not in one. */
   userData: string | null;
}

/**
 * Resolve the links of a path: the real path of its nearest existing folder, followed by the rest of the path.
 * @param {string} target - An absolute path; it need not exist.
 * @param {path.PlatformPath} p - The path rules of the platform.
 * @returns {string} The path without links.
 */
function withoutLinks(target: string, p: path.PlatformPath): string {
   try {
      return fs.realpathSync.native(target);
   } catch {
      // The folder above; a root is its own parent.
      const parent: string = p.dirname(target);
      return parent === target ? target : p.join(withoutLinks(parent, p), p.basename(target));
   }
}

/**
 * Decide whether a folder is Foundry's `Data` folder or inside it, where Foundry's web server hands every file to every
 * visitor. The path as written counts, because Foundry follows a link that lies inside `Data`; so does the path with
 * its links resolved, because a linked parent folder can lead into `Data`.
 * @param {string} folder - The absolute folder; it need not exist.
 * @param {string} userData - The Foundry user data folder.
 * @param {NodeJS.Platform} platform - The platform whose path rules apply.
 * @returns {boolean} True when Foundry serves the folder.
 */
export function isInsideFoundryData(folder: string, userData: string, platform: NodeJS.Platform): boolean {
   // The path rules of the platform.
   const p: path.PlatformPath = platform === 'win32' ? path.win32 : path.posix;
   // Brings a path to the form it is compared in: names differing only in case are one folder on Windows and macOS.
   const fold: (value: string) => string = (value) =>
      (platform === 'win32' || platform === 'darwin' ? value.toLowerCase() : value);
   // Whether one path is another or inside it.
   const holds: (outer: string, inner: string) => boolean = (outer, inner) =>
      fold(inner) === fold(outer) || fold(inner).startsWith(fold(outer + p.sep));
   // The folder with its `.` and `..` parts resolved.
   const written: string = p.resolve(folder);
   // The folder Foundry's web server serves.
   const served: string = p.join(userData, 'Data');
   return holds(served, written) || holds(withoutLinks(served, p), withoutLinks(written, p));
}

/**
 * Choose the data folder: `WIRETAP_DATA_DIR` when set, else `<user data>/Wiretap` for a module installed at
 * `<user data>/Data/modules/<folder>`. The links of the module root are the caller's to resolve.
 * @param {{ moduleRoot: string; env: Readonly<Record<string, string | undefined>>; platform: NodeJS.Platform }} input -
 *        The module root, the environment and the platform whose path rules apply.
 * @returns {DataFolder} The data folder, its source and the Foundry user data folder.
 * @throws {Error} When `WIRETAP_DATA_DIR` is relative or inside Foundry's `Data` folder, or when it is unset and the
 *         module is not inside a Foundry user data folder.
 */
export function resolveDataFolder(input: {
   moduleRoot: string;
   env: Readonly<Record<string, string | undefined>>;
   platform: NodeJS.Platform;
}): DataFolder {
   // The path rules of the platform.
   const p: path.PlatformPath = input.platform === 'win32' ? path.win32 : path.posix;
   // Whether folder names differing only in case name the same folder.
   const ignoresCase: boolean = input.platform === 'win32' || input.platform === 'darwin';
   // Brings a path to the form it is compared in.
   const fold: (value: string) => string = (value) => (ignoresCase ? value.toLowerCase() : value);
   // The folder that holds the module folder; `modules` in a Foundry installation.
   const modulesFolder: string = p.dirname(p.resolve(input.moduleRoot));
   // The folder above it; `Data` in a Foundry installation.
   const foundryData: string = p.dirname(modulesFolder);
   // The Foundry user data folder, or null when the module is not inside one.
   const userData: string | null =
      fold(p.basename(modulesFolder)) === fold('modules') && fold(p.basename(foundryData)) === fold('Data')
         ? p.dirname(foundryData)
         : null;
   // The folder the environment names; an empty value counts as unset.
   const named: string | undefined = input.env.WIRETAP_DATA_DIR;
   if (named !== undefined && named !== '') {
      if (!p.isAbsolute(named)) {
         throw new Error('WIRETAP_DATA_DIR must be an absolute path');
      }
      // The normalised folder.
      const folder: string = p.resolve(named);
      if (userData !== null && isInsideFoundryData(folder, userData, input.platform)) {
         throw new Error('WIRETAP_DATA_DIR must not be inside Foundry\'s Data folder, which Foundry serves to every '
            + `visitor; choose a folder outside ${p.join(userData, 'Data')}`);
      }
      return {
         folder,
         source: 'env',
         userData,
      };
   }
   if (userData !== null) {
      return {
         folder: p.join(userData, DATA_FOLDER_NAME),
         source: 'layout',
         userData,
      };
   }
   throw new Error('the module is not inside a Foundry user data folder (<user data>/Data/modules/wiretap); set '
      + 'WIRETAP_DATA_DIR to an absolute folder for Wiretap\'s data');
}

/**
 * Resolve the module root, the parent of `server/`, from this file's own URL. It never depends on the working
 * directory, so it is the same wherever the sidecar is started.
 * @returns {string} The absolute path of the module root.
 */
export function moduleRoot(): string {
   return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}
