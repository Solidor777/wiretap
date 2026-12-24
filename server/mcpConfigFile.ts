import fs from 'node:fs';
import path from 'node:path';
import { buildClaudeSettings, buildMcpConfig, claudeSettingsFileName, mcpConfigFileName } from './mcpWiring.ts';

/** Name of the folder inside the data folder that a terminal starts in when the launch names no folder. */
export const WORKSPACE_FOLDER_NAME: string = 'workspace';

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
 * Create the data folder when missing (recursive, mode 0o700 on creation only) and refuse it when it is a symbolic
 * link (on Windows a directory junction counts as one). Every file and folder the sidecar keeps lives in it.
 * @param {string} dataFolder - The data folder.
 * @returns {string} The data folder.
 * @throws {Error} When the data folder is a symbolic link or cannot be created.
 */
export function ensureDataFolder(dataFolder: string): string {
   fs.mkdirSync(dataFolder, { recursive: true, mode: 0o700 });
   refuseSymbolicLink(dataFolder, 'use the data folder');
   return dataFolder;
}

/**
 * Create the terminal's workspace, `<dataFolder>/workspace`, when missing (mode 0o700 on creation only) and refuse it
 * when it, or the data folder, is a symbolic link.
 * @param {string} dataFolder - The data folder.
 * @returns {string} The path of the workspace.
 * @throws {Error} When the data folder or the workspace is a symbolic link or cannot be created.
 */
export function ensureWorkspace(dataFolder: string): string {
   // The workspace folder.
   const workspace: string = path.join(ensureDataFolder(dataFolder), WORKSPACE_FOLDER_NAME);
   refuseSymbolicLink(workspace, 'use the terminal workspace');
   fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
   return workspace;
}

/**
 * Write a file in the data folder and return its path. The folder is created recursively with mode 0o700 and the file
 * is written with mode 0o600 and overwritten on every call (Windows ignores POSIX modes and relies on the folder's
 * ACL). The modes apply only when the folder or file is created; an existing folder or file keeps its mode. The data
 * folder and the file path are each checked with `lstat` and refused when they are symbolic links. Residual risk: the
 * check and the write are separate calls (time-of-check to time-of-use), so a link swapped in between is not caught;
 * no `O_NOFOLLOW` open is used. Nothing is ever removed.
 * @param {string} dataFolder - The data folder.
 * @param {string} name - The file name inside the data folder.
 * @param {string} text - The file content.
 * @param {string} purpose - What the write is for, for the symbolic link message (for example `write the MCP config`).
 * @returns {string} The absolute path of the written file.
 * @throws {Error} When the data folder or the file path is a symbolic link, or the folder cannot be created or the
 *         file written.
 */
function writeOwnerOnlyFile(dataFolder: string, name: string, text: string, purpose: string): string {
   // The directory that holds the file.
   const dir: string = ensureDataFolder(dataFolder);
   // The file path.
   const file: string = path.join(dir, name);
   refuseSymbolicLink(file, purpose);
   fs.writeFileSync(file, text, { mode: 0o600 });
   return file;
}

/**
 * Write the Wiretap MCP config file for the given port to `<dataFolder>/mcp-<port>.json` and return its path, by
 * the rules of `writeOwnerOnlyFile`.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {string} dataFolder - The data folder.
 * @returns {string} The absolute path of the written config file.
 * @throws {Error} When the data folder or the file path is a symbolic link, or the folder cannot be created or the
 *         file written.
 */
export function writeMcpConfig(mcpPort: number, dataFolder: string): string {
   return writeOwnerOnlyFile(dataFolder, mcpConfigFileName(mcpPort), buildMcpConfig(mcpPort), 'write the MCP config');
}

/**
 * Write the Claude settings file (the answer hooks) for the given port to
 * `<dataFolder>/claude-settings-<port>.json` and return its path, by the rules of `writeOwnerOnlyFile`.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @param {string} dataFolder - The data folder.
 * @returns {string} The absolute path of the written settings file.
 * @throws {Error} When the data folder or the file path is a symbolic link, or the folder cannot be created or the
 *         file written.
 */
export function writeClaudeSettings(mcpPort: number, dataFolder: string): string {
   return writeOwnerOnlyFile(
      dataFolder,
      claudeSettingsFileName(mcpPort),
      buildClaudeSettings(mcpPort),
      'write the Claude settings',
   );
}
