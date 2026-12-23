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
 * Choose the data folder: `WIRETAP_DATA_DIR` when set, else `<user data>/Wiretap` for a module installed at
 * `<user data>/Data/modules/<folder>`. It reads no file system, so symbolic links are the caller's to resolve.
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
      if (userData !== null) {
         // The folder Foundry's web server serves.
         const dataPath: string = p.join(userData, 'Data');
         if (fold(folder) === fold(dataPath) || fold(folder).startsWith(fold(dataPath + p.sep))) {
            throw new Error('WIRETAP_DATA_DIR must not be inside Foundry\'s Data folder, which Foundry serves to every '
               + `visitor; choose a folder outside ${dataPath}`);
         }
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
