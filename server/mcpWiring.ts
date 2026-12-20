/**
 * Pure helpers that auto-wire Wiretap's MCP endpoint, skill folder and answer hooks into a terminal-launched `claude`
 * command. No fs and no node-pty import, so they are unit-testable without touching the disk or loading the native
 * addon. Flag and schema source: `claude --help` (`--mcp-config <configs...>` loads MCP servers from JSON files,
 * `--add-dir <directories...>` gives access to more directories, `--settings <file-or-json>` loads extra settings
 * such as hooks) and `claude mcp add --help` (`--transport http` is the HTTP transport type).
 */

// Matches an `--mcp-config` argument in either the space-separated or `=` form.
const MCP_CONFIG_FLAG: RegExp = /(?:^|\s)--mcp-config(?:\s|=|$)/;

// Matches a `--settings` argument in either the space-separated or `=` form; `--setting-sources` does not match.
const SETTINGS_FLAG: RegExp = /(?:^|\s)--settings(?:\s|=|$)/;

// The route of the sidecar's MCP HTTP server that receives the Claude hook posts.
export const CLAUDE_HOOK_PATH: string = '/claude-hook';

// Seconds the PermissionRequest hook may stay open: the documented default for an HTTP hook, because the request
// stays open until the question is answered in the terminal or with a button. The request store reads it to tell
// Claude's own timeout from a terminal deny when a held hook connection closes.
export const PERMISSION_HOOK_TIMEOUT_SECONDS: number = 600;

// Seconds the PostToolUse, PostToolUseFailure and sweep hooks may take; a short bound keeps a slow sidecar from
// holding up every finished tool call or the end of a session.
const POST_TOOL_HOOK_TIMEOUT_SECONDS: number = 5;

// The hook events that end every request of a session in the request store (the sweep); the settings file and the
// store read this one list. `SessionEnd` is listed because a permission request denied with feedback in the terminal
// (option No, Tab to amend, text, Enter) keeps its hook connection open with no finish and no hang-up until the session
// ends, and no dialog can be open once the session has ended (measured with Claude Code 2.1.353). `Stop` is not listed
// because it fires while a background subagent's request is still live, and `UserPromptSubmit` is not listed because
// it fires then too and blocks the prompt the GM submits until the hook answers.
export const SWEEP_EVENTS: readonly string[] = Object.freeze(['SessionEnd']);

// The executable must be exactly `claude`: followed by whitespace or the end of the command line.
const CLAUDE_EXECUTABLE: RegExp = /^claude(?=\s|$)/;

// Allowlist of a wireable command line: `claude` followed by space/tab-separated tokens made solely of these
// characters. cmd.exe and sh disagree about quoting and about which characters are special, so the rule names what is
// provably inert in both shells instead of enumerating what is dangerous. Quoted arguments are therefore not wired.
const ALLOWLISTED_COMMAND: RegExp = /^claude(?:[ \t]+[A-Za-z0-9._:=/@+,-]+)*$/;

// A standalone `--` argument ends option parsing, so an appended `--mcp-config` would become a positional argument.
const STANDALONE_DOUBLE_DASH: RegExp = /(?:^|\s)--(?:\s|$)/;

// Characters that cannot be safely placed inside the double-quoted config path on any platform: `"` closes the
// quote, `%` is expanded by cmd.exe even inside quotes.
const UNSAFE_PATH_ANY: RegExp = /["%]/;

// Characters additionally special to `sh` inside double quotes: `$` and the backtick expand, and a backslash escapes
// the following character, so a path containing one would not reach `claude` verbatim.
const UNSAFE_PATH_POSIX: RegExp = /[$`\\]/;

/** The decision for one command line: wire it, skip it for a stated reason, or leave a non-`claude` command alone. */
export type McpWiringPlan = { kind: 'wire' } | { kind: 'skip'; reason: string } | { kind: 'not-claude' };

/**
 * Report whether a command line runs the bare `claude` executable (followed by whitespace or the end of the line).
 * @param {string} command - The command line to judge; surrounding whitespace is ignored.
 * @returns {boolean} True when the executable is exactly `claude`.
 */
export function isClaudeCommand(command: string): boolean {
   return CLAUDE_EXECUTABLE.test(command.trim());
}

/**
 * Report whether a command line already passes `--settings`, in the space-separated or `=` form.
 * @param {string} command - The command line to inspect.
 * @returns {boolean} True when `--settings` is present.
 */
export function passesSettings(command: string): boolean {
   return SETTINGS_FLAG.test(command);
}

/**
 * Build the JSON text of a Claude settings file whose hooks post the permission request, the end of every tool call
 * and each `SWEEP_EVENTS` event to the hook route of the Wiretap MCP server, in that order. `PostToolUseFailure` is
 * included because a tool that was allowed in the terminal and then fails sends no `PostToolUse`, so its request would
 * stay open. The sweep events use the short finish timeout, since the store answers them at once.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @returns {string} The JSON settings text.
 */
export function buildClaudeSettings(mcpPort: number): string {
   // The hook route of this port.
   const url: string = `http://127.0.0.1:${mcpPort}${CLAUDE_HOOK_PATH}`;
   /**
    * Build the matcher group of one HTTP hook.
    * @param {number} timeout - Seconds the hook may take.
    * @returns {object[]} The matcher groups of the event.
    */
   const hook = (timeout: number): object[] => [{ hooks: [{ type: 'http', url, timeout }] }];
   // The hook groups by event name, in the order Claude reads them.
   const hooks: Record<string, object[]> = {
      PermissionRequest: hook(PERMISSION_HOOK_TIMEOUT_SECONDS),
      PostToolUse: hook(POST_TOOL_HOOK_TIMEOUT_SECONDS),
      PostToolUseFailure: hook(POST_TOOL_HOOK_TIMEOUT_SECONDS),
   };
   for (const event of SWEEP_EVENTS) {
      hooks[event] = hook(POST_TOOL_HOOK_TIMEOUT_SECONDS);
   }
   return JSON.stringify({ hooks });
}

/**
 * Derive the Claude settings file name from the MCP port so concurrent sidecars on different ports do not collide.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @returns {string} The file name (no directory).
 */
export function claudeSettingsFileName(mcpPort: number): string {
   return `claude-settings-${mcpPort}.json`;
}

/**
 * Build the JSON text of an MCP config file registering the Wiretap HTTP endpoint.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @returns {string} The JSON config text.
 */
export function buildMcpConfig(mcpPort: number): string {
   return JSON.stringify({
      mcpServers: {
         wiretap: {
            type: 'http',
            url: `http://127.0.0.1:${mcpPort}/mcp`,
         },
      },
   });
}

/**
 * Derive the config file name from the MCP port so concurrent sidecars on different ports do not collide.
 * @param {number} mcpPort - The loopback port the Wiretap MCP server listens on.
 * @returns {string} The file name (no directory).
 */
export function mcpConfigFileName(mcpPort: number): string {
   return `mcp-${mcpPort}.json`;
}

/**
 * Classify a command line for MCP auto-wiring. This is the single place the command line is judged: only the bare
 * `claude` executable followed by allowlisted tokens (`[A-Za-z0-9._:=/@+,-]`) is wired. A standalone `--` and an
 * existing `--mcp-config` are skipped because an appended flag would be ignored or conflict.
 * @param {string} command - The command line to launch.
 * @returns {McpWiringPlan} `wire`, `skip` with the reason, or `not-claude` for any other executable.
 */
export function planMcpWiring(command: string): McpWiringPlan {
   // The command without surrounding whitespace.
   const trimmed: string = command.trim();
   if (!isClaudeCommand(trimmed)) {
      return { kind: 'not-claude' };
   }
   if (!ALLOWLISTED_COMMAND.test(trimmed)) {
      return {
         kind: 'skip',
         reason:
            'the command line has characters outside the allowlist [A-Za-z0-9._:=/@+,-] ' +
            '(quotes and shell metacharacters are never wired)',
      };
   }
   if (STANDALONE_DOUBLE_DASH.test(trimmed)) {
      return { kind: 'skip', reason: 'the command contains a standalone -- argument' };
   }
   if (MCP_CONFIG_FLAG.test(trimmed)) {
      return { kind: 'skip', reason: 'the command already passes --mcp-config' };
   }
   return { kind: 'wire' };
}

/**
 * Report whether a path can be placed inside double quotes in the platform's shell without being altered: rejects `"`
 * and `%` everywhere and, on POSIX, `$`, the backtick and the backslash. This is the only path-safety check, run on
 * the MCP config path and on the skill folder path.
 * @param {string} configPath - The absolute path of the MCP config file or of the skill folder.
 * @param {NodeJS.Platform} [platform] - The host platform; defaults to `process.platform`.
 * @returns {boolean} True when the quoted path reaches `claude` verbatim.
 */
export function isSafeConfigPath(configPath: string, platform: NodeJS.Platform = process.platform): boolean {
   if (UNSAFE_PATH_ANY.test(configPath)) {
      return false;
   }
   return platform === 'win32' || !UNSAFE_PATH_POSIX.test(configPath);
}

/**
 * Append `--mcp-config "<configPath>"` to a command line, followed by `--add-dir "<addDir>"` when an add-dir path
 * is given. Each path is double-quoted so a path containing spaces survives the verbatim Windows command line built by
 * `resolveSpawn` and the POSIX `sh -c` string. Performs no checks: the caller must have received `wire` from
 * `planMcpWiring` and a true `isSafeConfigPath` for each path.
 * @param {string} command - The allowlisted `claude` command line.
 * @param {string} configPath - The absolute, safely quotable path of the MCP config file.
 * @param {string} [addDir] - The absolute, safely quotable skill folder path passed to `--add-dir`.
 * @returns {string} The command line to spawn.
 */
export function wireMcpConfig(command: string, configPath: string, addDir?: string): string {
   // The command line with the MCP config wired in.
   const wired: string = `${command.trim()} --mcp-config "${configPath}"`;
   if (addDir === undefined) {
      return wired;
   }
   return `${wired} --add-dir "${addDir}"`;
}

/**
 * Append `--settings "<settingsPath>"` to a command line. Performs no checks: the caller must have judged the command
 * with `passesSettings` and the path with `isSafeConfigPath`.
 * @param {string} command - The wired `claude` command line.
 * @param {string} settingsPath - The absolute, safely quotable path of the Claude settings file.
 * @returns {string} The command line to spawn.
 */
export function wireClaudeSettings(command: string, settingsPath: string): string {
   return `${command} --settings "${settingsPath}"`;
}
