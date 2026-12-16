import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClaudeSettings, buildMcpConfig, claudeSettingsFileName, mcpConfigFileName } from './mcpWiring.ts';

// Name of the module-local directory holding the MCP config file, the Claude settings file and the other Wiretap files
// (backups, skill folders, logs), relative to the config root.
const CONFIG_DIR_NAME: string = '.wiretap';

/**
 * Resolve the module root, the parent of `server/`, from this file's own URL. It never depends on the working
 * directory, so the config lands in the module regardless of where the sidecar is started.
 * @returns {string} The absolute path of the module root.
 */
export function defaultConfigRoot(): string {
   return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

/**
 * Throw when a path is a symbolic link; a missing path (ENOENT) is accepted. On Windows a directory junction counts
 * as a symbolic link (`lstat` reports it as one).
 * @param {string} target - The path to inspect with `lstat` (the link itself, never its destination).
 * @param {string} purpose - What the caller is refusing to do, for the message (for example `write the MCP config`).
 * @returns {void}
 * @throws {Error} When the path is a symbolic link, or `lstat` fails for a reason other than ENOENT.
 */
export function refuseSymbolicLink(target: string, purpose: string): void {
   try {
      if (fs.lstatSync(target).isSymbolicLink()) {
         throw new Error(`refusing to ${purpose}: ${target} is a symbolic link`);
      }
   } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
         throw error;
      }
   }
}

/**
 * Create `<root>/.wiretap` when missing (recursive, mode 0o700 on creation only) and refuse it when it is a symbolic
 * link. The MCP config file and the default backup folder both live under it.
 * @param {string} [root] - The directory that contains `.wiretap/`; defaults to the module root.
 * @returns {string} The absolute path of the `.wiretap` directory.
 * @throws {Error} When `.wiretap` is a symbolic link or cannot be created.
 */
export function ensureWiretapDir(root: string = defaultConfigRoot()): string {
   // The `.wiretap` directory.
   const dir: string = path.join(root, CONFIG_DIR_NAME);
   fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
   refuseSymbolicLink(dir, 'use the .wiretap directory');
   return dir;
}

/**
 * Write a file under `<root>/.wiretap` and return its path. The directory is created recursively with mode 0o700 and
 * the file is written with mode 0o600 and overwritten on every call (Windows ignores POSIX modes and relies on the
 * module directory ACL). The modes apply only when the directory or file is created; an existing directory or file
 * keeps its mode. The `.wiretap` directory and the file path are each checked with `lstat` and refused when they are
 * symbolic links. Residual risk: the check and the write are separate calls (time-of-check to time-of-use), so a link
 * swapped in between is not caught; no `O_NOFOLLOW` open is used. Nothing is ever removed.
 * @param {string} root - The directory that contains `.wiretap/`.
 * @param {string} name - The file name inside `.wiretap/`.
 * @param {string} text - The file content.
 * @param {string} purpose - What the write is for, for the symbolic link message (for example `write the MCP config`).
 * @returns {string} The absolute path of the written file.
 * @throws {Error} When `.wiretap` or the file path is a symbolic link, or the directory cannot be created or the file
 *         written.
 */
function writeOwnerOnlyFile(root: string, name: string, text: string, purpose: string): string {
   // The directory that holds the file.
   const dir: string = ensureWiretapDir(root);
   // The file path.
   const file: string = path.join(dir, name);
   refuseSymbolicLink(file, purpose);
   fs.writeFileSync(file, text, { mode: 0o600 });
   return file;
}

/**
 * Write the Wiretap MCP config file for the given port to `<root>/.wiretap/mcp-<port>.json` and return its path, by
 * the rules of `writeOwnerOnlyFile`.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {string} [root] - The directory that contains `.wiretap/`; defaults to the module root.
 * @returns {string} The absolute path of the written config file.
 * @throws {Error} When `.wiretap` or the file path is a symbolic link, or the directory cannot be created or the file
 *         written.
 */
export function writeMcpConfig(mcpPort: number, root: string = defaultConfigRoot()): string {
   return writeOwnerOnlyFile(root, mcpConfigFileName(mcpPort), buildMcpConfig(mcpPort), 'write the MCP config');
}

/**
 * Write the Claude settings file (the answer hooks) for the given port to
 * `<root>/.wiretap/claude-settings-<port>.json` and return its path, by the rules of `writeOwnerOnlyFile`.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {string} [root] - The directory that contains `.wiretap/`; defaults to the module root.
 * @returns {string} The absolute path of the written settings file.
 * @throws {Error} When `.wiretap` or the file path is a symbolic link, or the directory cannot be created or the file
 *         written.
 */
export function writeClaudeSettings(mcpPort: number, root: string = defaultConfigRoot()): string {
   return writeOwnerOnlyFile(
      root,
      claudeSettingsFileName(mcpPort),
      buildClaudeSettings(mcpPort),
      'write the Claude settings',
   );
}
