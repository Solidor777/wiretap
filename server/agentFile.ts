import fs from 'node:fs';
import path from 'node:path';
import { cleanForLog } from './logText.ts';

// File name of the agent file inside the data folder.
export const AGENT_FILE_NAME: string = 'agent.json';

// Byte bound of a key name or an origin quoted in a problem text.
const QUOTED_VALUE_BYTES: number = 64;

// The keys an agent file may hold.
const AGENT_KEYS: readonly string[] = [
   'user',
   'password',
   'foundryUrl',
   'browserPath',
];

/**
 * The checked content of the agent file. `password` is absent when the file has none or an empty one; `foundryUrl` is
 * the origin of the file's address, or the first allowed Foundry origin when the file names none.
 */
export interface AgentConfig {
   user: string;
   password?: string;
   foundryUrl: string;
   browserPath?: string;
}

/** The result of checking the agent file's text: the config, or one fixed problem text that quotes no file value. */
export type AgentConfigParse = { ok: true; config: AgentConfig } | { ok: false; problem: string };

/** The result of reading the agent file from disk. */
export type AgentFileRead =
   | { kind: 'missing'; path: string }
   | { kind: 'invalid'; path: string; problem: string }
   | { kind: 'ok'; path: string; config: AgentConfig };

/**
 * Build the path of the agent file: `<dataFolder>/agent.json`.
 * @param {string} dataFolder - The data folder.
 * @returns {string} The absolute path of the agent file.
 */
export function agentFilePath(dataFolder: string): string {
   return path.join(dataFolder, AGENT_FILE_NAME);
}

/**
 * Check the text of an agent file. A problem text never holds a value from the file other than a key name or the
 * Foundry origin, each cleaned and cut to 64 bytes: the parser's own message is never used because V8 quotes the source
 * text in it, which can hold the password.
 * @param {string} text - The file text.
 * @param {readonly string[]} foundryOrigins - The page origins the sidecar accepts; the file's address must be one of
 *        them, and the first is used when the file names none.
 * @returns {AgentConfigParse} The config, or the first problem found.
 */
export function parseAgentConfig(text: string, foundryOrigins: readonly string[]): AgentConfigParse {
   // The parsed file.
   let value: unknown;
   try {
      value = JSON.parse(text);
   } catch {
      return {
         ok: false,
         problem: 'the file is not valid JSON',
      };
   }
   if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return {
         ok: false,
         problem: 'the file must hold one JSON object',
      };
   }
   // The parsed object, read by key.
   const record: Record<string, unknown> = value as Record<string, unknown>;
   // The first own key that is not one of the agent keys.
   const unknownKey: string | undefined = Object.keys(record).find((key: string): boolean => !AGENT_KEYS.includes(key));
   if (unknownKey !== undefined) {
      return {
         ok: false,
         problem: `unknown key "${cleanForLog(unknownKey, QUOTED_VALUE_BYTES)}"`,
      };
   }
   if (typeof record.user !== 'string' || record.user === '') {
      return {
         ok: false,
         problem: '"user" must be the name of a Foundry user',
      };
   }
   if (record.password !== undefined && typeof record.password !== 'string') {
      return {
         ok: false,
         problem: '"password" must be a string',
      };
   }
   // The Foundry origin, or null when `foundryUrl` is not an http or https address. Only an absent key takes the
   // default: a present null is a wrong type and is refused like any other non-string.
   const origin: string | null = foundryOrigin(
      record.foundryUrl === undefined ? foundryOrigins[0] : record.foundryUrl,
   );
   if (origin === null) {
      return {
         ok: false,
         problem: '"foundryUrl" must be an http address',
      };
   }
   if (!foundryOrigins.includes(origin)) {
      return {
         ok: false,
         problem: `the Foundry address ${cleanForLog(origin, QUOTED_VALUE_BYTES)} is not an allowed origin (${
            foundryOrigins.join(', ')})`,
      };
   }
   if (record.browserPath !== undefined && (typeof record.browserPath !== 'string' || record.browserPath === '')) {
      return {
         ok: false,
         problem: '"browserPath" must be the path of a browser executable',
      };
   }
   // The checked config, without the optional keys the file leaves out.
   const config: AgentConfig = {
      user: record.user,
      foundryUrl: origin,
   };
   if (typeof record.password === 'string' && record.password !== '') {
      config.password = record.password;
   }
   if (typeof record.browserPath === 'string') {
      config.browserPath = record.browserPath;
   }
   return {
      ok: true,
      config,
   };
}

/**
 * Read the origin of a Foundry address.
 * @param {unknown} url - The `foundryUrl` value of the file.
 * @returns {string | null} The origin, or null when the value is not a string `new URL` parses with protocol
 *          `http:` or `https:`.
 */
function foundryOrigin(url: unknown): string | null {
   if (typeof url !== 'string') {
      return null;
   }
   try {
      // The parsed address.
      const parsed: URL = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
         return null;
      }
      return parsed.origin;
   } catch {
      return null;
   }
}

/**
 * Classify one path of the agent file with `lstat` (the link itself, never its destination). On Windows a directory
 * junction counts as a symbolic link.
 * @param {string} target - The data folder or the agent file.
 * @returns {'present' | 'missing' | { problem: string }} `missing` on ENOENT, a problem for a symbolic link or any
 *          other lstat error (named by its error code only), else `present`.
 */
function inspectPath(target: string): 'present' | 'missing' | { problem: string } {
   try {
      if (fs.lstatSync(target).isSymbolicLink()) {
         return { problem: 'a symbolic link is refused' };
      }
      return 'present';
   } catch (error) {
      return classifyReadError(error);
   }
}

/**
 * Turn a file-system error into `missing` (ENOENT) or a problem naming only the error code.
 * @param {unknown} error - The thrown value.
 * @returns {'missing' | { problem: string }} The classification.
 */
function classifyReadError(error: unknown): 'missing' | { problem: string } {
   // The Node error code, when there is one.
   const code: string | undefined = (error as NodeJS.ErrnoException).code;
   if (code === 'ENOENT') {
      return 'missing';
   }
   return { problem: `the file cannot be read (${cleanForLog(code, QUOTED_VALUE_BYTES)})` };
}

/**
 * Read and check the agent file `<dataFolder>/agent.json`. It creates nothing and never writes: the data
 * folder and then the file are checked with `lstat` and a symbolic link at either is refused. Residual risk: the
 * check and the read are separate calls, so a link swapped in between is not caught.
 * @param {string} dataFolder - The data folder.
 * @param {readonly string[]} foundryOrigins - The page origins the sidecar accepts, passed to `parseAgentConfig`.
 * @returns {AgentFileRead} `missing` when the folder or the file does not exist, `invalid` with one problem text, or
 *          `ok` with the config.
 */
export function readAgentFile(dataFolder: string, foundryOrigins: readonly string[]): AgentFileRead {
   // The agent file path.
   const file: string = agentFilePath(dataFolder);
   for (const target of [
      path.dirname(file),
      file,
   ]) {
      // How this path looks to lstat.
      const state: 'present' | 'missing' | { problem: string } = inspectPath(target);
      if (state === 'missing') {
         return {
            kind: 'missing',
            path: file,
         };
      }
      if (state !== 'present') {
         return {
            kind: 'invalid',
            path: file,
            problem: state.problem,
         };
      }
   }
   // The file text.
   let text: string;
   try {
      text = fs.readFileSync(file, 'utf8');
   } catch (error) {
      // Why the read failed.
      const failure: 'missing' | { problem: string } = classifyReadError(error);
      if (failure === 'missing') {
         return {
            kind: 'missing',
            path: file,
         };
      }
      return {
         kind: 'invalid',
         path: file,
         problem: failure.problem,
      };
   }
   // The checked content.
   const parsed: AgentConfigParse = parseAgentConfig(text, foundryOrigins);
   if (!parsed.ok) {
      return {
         kind: 'invalid',
         path: file,
         problem: parsed.problem,
      };
   }
   return {
      kind: 'ok',
      path: file,
      config: parsed.config,
   };
}
