// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePtyOptions, DEFAULT_BACKEND } from '../../server/ptyOptions.ts';
import { resolveSpawn } from '../../server/spawnCommand.ts';
import { createTerminalManager, TERMINAL_END_LIMIT_MS } from '../../server/terminal.ts';
import { spawnCalls } from './spawnCalls.js';
import {
   TERMINAL_CLOSE,
   TERMINAL_DATA,
   TERMINAL_EXIT,
   TERMINAL_INPUT,
   TERMINAL_LAUNCH,
   TERMINAL_STATE,
   TERMINAL_SCROLLBACK_DEFAULT,
   TERMINAL_SCROLLBACK_WARN,
} from '$shared/protocol.js';

// The fake PTYs have no real process, so `taskkill` only reports that it returned.
vi.mock('node:child_process', async (importOriginal) => ({
   ...(await importOriginal()),
   execFile: vi.fn((file, args, options, done) => done(null)),
}));

describe('resolvePtyOptions', () => {
   it('returns no backend options off Windows', () => {
      expect(resolvePtyOptions('linux', {})).toEqual({});
      expect(resolvePtyOptions('darwin', { WIRETAP_PTY_BACKEND: 'winpty' })).toEqual({});
   });

   it('maps each WIRETAP_PTY_BACKEND value to the right options on Windows', () => {
      expect(resolvePtyOptions('win32', { WIRETAP_PTY_BACKEND: 'conpty' })).toEqual({});
      expect(resolvePtyOptions('win32', { WIRETAP_PTY_BACKEND: 'conpty-dll' })).toEqual({ useConptyDll: true });
      expect(resolvePtyOptions('win32', { WIRETAP_PTY_BACKEND: 'winpty' })).toEqual({ useConpty: false });
   });

   it('falls back to the default backend on an unset or unknown value', () => {
      const expected = resolvePtyOptions('win32', { WIRETAP_PTY_BACKEND: DEFAULT_BACKEND });
      expect(resolvePtyOptions('win32', {})).toEqual(expected);
      expect(resolvePtyOptions('win32', { WIRETAP_PTY_BACKEND: 'bogus' })).toEqual(expected);
      expect(resolvePtyOptions('win32', { WIRETAP_PTY_BACKEND: 'constructor' })).toEqual(expected);
   });
});

describe('resolveSpawn', () => {
   it('returns a verbatim command-line STRING on Windows (avoids node-pty arg re-escaping)', () => {
      expect(resolveSpawn('node -e "x"', 'win32', 'C:\\Windows\\System32\\cmd.exe'))
         .toEqual({ file: 'C:\\Windows\\System32\\cmd.exe', args: '/c node -e "x"' });
   });

   it('defaults to cmd.exe when ComSpec is undefined', () => {
      expect(resolveSpawn('claude', 'win32', undefined)).toEqual({ file: 'cmd.exe', args: '/c claude' });
   });

   it('returns an argument ARRAY via /bin/sh on POSIX', () => {
      expect(resolveSpawn('node -e "x"', 'linux', undefined))
         .toEqual({ file: '/bin/sh', args: ['-c', 'node -e "x"'] });
   });
});

describe('terminal manager dispose', () => {
   it('kills the active PTY and is idempotent', async () => {
      const child = {
         onData: vi.fn(),
         onExit: vi.fn(),
         write: vi.fn(),
         resize: vi.fn(),
         kill: vi.fn(),
      };
      const spawn = vi.fn(() => child);
      const io = { emit: vi.fn() };
      const handlers = {};
      const socket = {
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      };
      const manager = createTerminalManager(io, spawn, { dataFolder: SCRATCH_ROOT });
      manager.handleConnection(socket);
      handlers[TERMINAL_LAUNCH]({ command: 'x', cols: 80, rows: 24 });
      expect(spawn.mock.calls.length).toBe(1);

      const disposing = manager.dispose();
      await vi.waitFor(() => expect(child.kill).toHaveBeenCalledTimes(1));
      child.onExit.mock.calls[0][0]({ exitCode: 0 });
      await disposing;
      // A second dispose is a safe no-op (the term is already cleared).
      await manager.dispose();
      expect(child.kill).toHaveBeenCalledTimes(1);
   });
});

describe('terminal manager dispose and the end of the command', () => {
   /** @type {PropertyDescriptor} The original process.platform descriptor, restored after each test. */
   const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');

   beforeEach(() => {
      execFile.mockClear();
      vi.useFakeTimers();
   });

   afterEach(() => {
      Object.defineProperty(process, 'platform', platformDescriptor);
      vi.useRealTimers();
      vi.restoreAllMocks();
   });

   /**
    * Launch a command on a pretended platform, close it when asked to, dispose the manager and record whether the
    * dispose has settled.
    * @param {string} platform - The platform name to report from process.platform.
    * @param {boolean} [close] - Whether a client closes the terminal before the dispose.
    * @returns {{ child: object, state: { settled: boolean }, disposing: Promise<void> }} The PTY, record and dispose.
    */
   function disposeRunning(platform, close = false) {
      Object.defineProperty(process, 'platform', { ...platformDescriptor, value: platform });
      const child = {
         pid: 4242,
         onData: vi.fn(),
         onExit: vi.fn(),
         write: vi.fn(),
         resize: vi.fn(),
         kill: vi.fn(),
      };
      const handlers = {};
      const manager = createTerminalManager({ emit: vi.fn() }, vi.fn(() => child), { dataFolder: SCRATCH_ROOT });
      manager.handleConnection({
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      handlers[TERMINAL_LAUNCH]({ command: 'x' });
      if (close) {
         handlers[TERMINAL_CLOSE]({});
      }
      const state = { settled: false };
      const disposing = Promise.resolve(manager.dispose()).then(() => {
         state.settled = true;
      });
      return {
         child,
         state,
         disposing,
      };
   }

   it.each([
      ['a dispose', false],
      ['a dispose right after a close', true],
   ])('ends the tree, then the console, and waits for the exit on Windows for %s', async (_label, close) => {
      const { child, state, disposing } = disposeRunning('win32', close);
      await vi.advanceTimersByTimeAsync(TERMINAL_END_LIMIT_MS - 1);
      expect(execFile.mock.calls.map(([file, args]) => [file, ...args])).toEqual([
         ['taskkill', '/PID', '4242', '/T', '/F'],
      ]);
      expect(child.kill).toHaveBeenCalledTimes(1);
      expect(execFile.mock.invocationCallOrder[0]).toBeLessThan(child.kill.mock.invocationCallOrder[0]);
      expect(state.settled).toBe(false);
      child.onExit.mock.calls[0][0]({ exitCode: 1 });
      await disposing;
      expect(vi.getTimerCount()).toBe(0);
   });

   it('shows that the terminal is closing on Windows, and no later output, until it has ended', async () => {
      Object.defineProperty(process, 'platform', { ...platformDescriptor, value: 'win32' });
      const child = {
         pid: 4242,
         onData: vi.fn(),
         onExit: vi.fn(),
         kill: vi.fn(),
      };
      const io = { emit: vi.fn() };
      const handlers = {};
      const socket = {
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      };
      const manager = createTerminalManager(io, vi.fn(() => child), { dataFolder: SCRATCH_ROOT });
      manager.handleConnection(socket);
      handlers[TERMINAL_LAUNCH]({ command: 'x' });
      const onData = child.onData.mock.calls[0][0];
      onData('before');
      handlers[TERMINAL_CLOSE]({});
      onData('after');
      handlers[TERMINAL_CLOSE]({});
      const notice = '\x1b[0m\x1b[2J\x1b[H[Wiretap] Closing the terminal...\r\n';
      const chunks = (emit) => emit.mock.calls
         .filter(([event]) => event === TERMINAL_DATA)
         .map(([, data]) => data.chunk);
      expect(chunks(io.emit)).toEqual(['before', notice]);
      manager.handleConnection(socket);
      expect(chunks(socket.emit)).toEqual([notice]);
      child.onExit.mock.calls[0][0]({ exitCode: 1 });
      await manager.dispose();
   });

   it('closes the console on Windows only after a slow taskkill has ended the tree', async () => {
      execFile.mockImplementationOnce((file, args, options, done) => setTimeout(done, 12_000));
      const { child, disposing } = disposeRunning('win32');
      await vi.advanceTimersByTimeAsync(11_999);
      expect(child.kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(child.kill).toHaveBeenCalledTimes(1);
      child.onExit.mock.calls[0][0]({ exitCode: 1 });
      await disposing;
   });

   it('stops waiting on Windows at the limit and names the process that may still run', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { disposing } = disposeRunning('win32');
      await vi.advanceTimersByTimeAsync(TERMINAL_END_LIMIT_MS);
      await disposing;
      expect(errorSpy.mock.calls).toEqual([
         [`Wiretap sidecar | the terminal did not end within ${TERMINAL_END_LIMIT_MS} ms; process 4242 may still run`],
      ]);
   });

   it('does not wait on Linux, where the kill signals at once', async () => {
      const { child, disposing } = disposeRunning('linux');
      await disposing;
      expect(child.kill).toHaveBeenCalledTimes(1);
      expect(execFile).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
   });
});

describe('terminal manager second launch', () => {
   afterEach(() => {
      vi.restoreAllMocks();
   });

   it('ignores a launch while a terminal runs, logs one line and tells the launching socket', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const child = {
         onData: vi.fn(),
         onExit: vi.fn(),
         write: vi.fn(),
         resize: vi.fn(),
         kill: vi.fn(),
      };
      const spawn = vi.fn(() => child);
      const io = { emit: vi.fn() };
      const manager = createTerminalManager(io, spawn, { dataFolder: SCRATCH_ROOT });
      /** @type {Record<string, Function>} The first socket's handlers. */
      const first = {};
      manager.handleConnection({
         emit: vi.fn(),
         on: (event, fn) => {
            first[event] = fn;
         },
      });
      first[TERMINAL_LAUNCH]({ command: 'x' });
      /** @type {Record<string, Function>} The second socket's handlers. */
      const second = {};
      const socket = {
         emit: vi.fn(),
         on: (event, fn) => {
            second[event] = fn;
         },
      };
      manager.handleConnection(socket);
      socket.emit.mockClear();
      io.emit.mockClear();
      second[TERMINAL_LAUNCH]({ command: 'y' });
      expect(spawn.mock.calls.length).toBe(1);
      expect(warn.mock.calls.map((call) => call[0])).toEqual([
         'Wiretap sidecar | terminal launch ignored: a terminal is already running',
      ]);
      expect(socket.emit.mock.calls).toEqual([
         [
            TERMINAL_DATA,
            { chunk: '\r\n[Wiretap] A terminal is already running; the launch was ignored.\r\n' },
         ],
      ]);
      expect(io.emit).not.toHaveBeenCalled();
      manager.dispose();
   });

   it('writes a bounded number of lines when many launches are ignored, and tells the socket each time', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const child = {
         onData: vi.fn(),
         onExit: vi.fn(),
         write: vi.fn(),
         resize: vi.fn(),
         kill: vi.fn(),
      };
      const spawn = vi.fn(() => child);
      const manager = createTerminalManager({ emit: vi.fn() }, spawn, { dataFolder: SCRATCH_ROOT });
      /** @type {Record<string, Function>} The socket's handlers. */
      const handlers = {};
      const socket = {
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      };
      manager.handleConnection(socket);
      handlers[TERMINAL_LAUNCH]({ command: 'x' });
      socket.emit.mockClear();
      for (let index = 0; index < 50; index += 1) {
         handlers[TERMINAL_LAUNCH]({ command: 'y' });
      }
      expect(spawn.mock.calls.length).toBe(1);
      expect(warn.mock.calls.map((call) => call[0])).toEqual(
         Array(10).fill('Wiretap sidecar | terminal launch ignored: a terminal is already running'),
      );
      expect(socket.emit).toHaveBeenCalledTimes(50);
      manager.dispose();
   });
});

describe('terminal manager scrollback', () => {
   /** @type {import('vitest').MockInstance} Silences and records console.warn output. */
   let warnSpy;

   beforeEach(() => {
      warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
   });

   afterEach(() => {
      vi.restoreAllMocks();
   });

   /**
    * Launch a PTY with a launch payload, feed it output and return what a reattaching socket is replayed.
    * @param {object} launchPayload - The `TERMINAL_LAUNCH` payload the first socket sends.
    * @param {string} output - The PTY output fed to the manager.
    * @returns {string} The replayed chunk, or '' when nothing is replayed.
    */
   function replayAfter(launchPayload, output) {
      /** @type {((chunk: string) => void) | undefined} The manager's PTY data listener. */
      let onData;
      const child = {
         onData: (fn) => {
            onData = fn;
         },
         onExit: vi.fn(),
         write: vi.fn(),
         resize: vi.fn(),
         kill: vi.fn(),
      };
      const manager = createTerminalManager({ emit: vi.fn() }, vi.fn(() => child), { dataFolder: SCRATCH_ROOT });
      const handlers = {};
      manager.handleConnection({
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      handlers[TERMINAL_LAUNCH](launchPayload);
      onData(output);
      const reattached = {
         emit: vi.fn(),
         on: vi.fn(),
      };
      manager.handleConnection(reattached);
      const replay = reattached.emit.mock.calls.find(([event]) => event === TERMINAL_DATA);
      manager.dispose();
      return replay ? replay[1].chunk : '';
   }

   it('keeps 64 KB (65,536 characters) by default', () => {
      expect(TERMINAL_SCROLLBACK_DEFAULT).toBe(64 * 1024);
      const output = `${'a'.repeat(10)}${'b'.repeat(TERMINAL_SCROLLBACK_DEFAULT)}`;
      const replay = replayAfter({ command: 'x' }, output);
      expect(replay).toBe('b'.repeat(TERMINAL_SCROLLBACK_DEFAULT));
   });

   it('keeps the configured number of characters for the reattach replay', () => {
      expect(replayAfter({
         command: 'x',
         scrollback: 10,
      }, 'abcdefghijklmnopqrst')).toBe('klmnopqrst');
   });

   it.each([
      ['zero', 0],
      ['a negative number', -5],
      ['a fraction', 1.5],
      ['not a number', Number.NaN],
      ['a string', '100'],
      ['null', null],
   ])('falls back to the default for %s', (_label, scrollback) => {
      const output = 'c'.repeat(TERMINAL_SCROLLBACK_DEFAULT + 5);
      expect(replayAfter({
         command: 'x',
         scrollback,
      }, output)).toHaveLength(TERMINAL_SCROLLBACK_DEFAULT);
      expect(warnSpy).not.toHaveBeenCalled();
   });

   it('keeps a size past the warning size and writes one warning line at launch', () => {
      const scrollback = TERMINAL_SCROLLBACK_WARN + 10;
      const output = 'd'.repeat(TERMINAL_SCROLLBACK_WARN + 5);
      expect(replayAfter({
         command: 'x',
         scrollback,
      }, output)).toHaveLength(TERMINAL_SCROLLBACK_WARN + 5);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toBe(
         `Wiretap sidecar | terminal scrollback of ${scrollback} characters is more than the ` +
            `${TERMINAL_SCROLLBACK_WARN} recommended; a reattach replays all of it in one message`,
      );
   });
});

/** @type {string} The gitignored scratch root every real config write of these tests lands in. */
const SCRATCH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'tmp', 'terminal');

/** @type {string} An absolute path to an existing folder: the repository's `tests` folder. */
const TESTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @type {string} An absolute path to an existing file: this test file. */
const THIS_FILE = fileURLToPath(import.meta.url);

/** @type {string} An absolute path to a folder that is never created. */
const MISSING_DIR = path.join(SCRATCH_ROOT, 'mock-missing-folder');

describe('terminal manager MCP auto-wiring', () => {
   /** @type {string} The scratch folder passed as `dataFolder`; the real data folder is never reachable. */
   const root = SCRATCH_ROOT;
   /** @type {import('vitest').MockInstance} Silences and records console.error output. */
   let errorSpy;
   /** @type {import('vitest').MockInstance} Silences and records console.warn output. */
   let warnSpy;
   /** @type {PropertyDescriptor | undefined} The original process.platform descriptor, restored after each test. */
   let platformDescriptor;

   beforeEach(() => {
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
   });

   afterEach(() => {
      Object.defineProperty(process, 'platform', platformDescriptor);
      vi.restoreAllMocks();
   });

   /**
    * Pretend the host platform is the given one for the duration of the test.
    * @param {string} platform - The platform name to report from process.platform.
    */
   function usePlatform(platform) {
      Object.defineProperty(process, 'platform', { ...platformDescriptor, value: platform });
   }

   /**
    * Create a manager with a fake spawner and a connected fake socket.
    * @param {object} [options] - The manager options; `dataFolder` defaults to the scratch folder.
    * @returns {{ spawn: Function, handlers: object, child: object, manager: object }} The spies and handlers.
    */
   function createManager(options) {
      const child = { onData: vi.fn(), onExit: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
      const spawn = vi.fn(() => child);
      const handlers = {};
      const socket = {
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      };
      const manager = createTerminalManager({ emit: vi.fn() }, spawn, { dataFolder: root, ...options });
      manager.handleConnection(socket);
      return { spawn, handlers, child, manager };
   }

   /**
    * Launch a command through a manager with a fake spawner and return the spies.
    * @param {unknown} command - The launch command (undefined uses the default).
    * @param {object} [options] - The manager options.
    * @returns {{ spawn: Function, writeConfig: Function, ensureSkillsDir: Function, writeSettings: Function,
    * commandLine: Function }} The spies and the spawned command line getter.
    */
   function launchWith(command, options) {
      const writeConfig = vi.fn(() => '/tmp/mcp-31417.json');
      const ensureSkillsDir = vi.fn(() => '/tmp/Wiretap/skills-31417');
      const writeSettings = vi.fn(() => '/tmp/claude-settings-31417.json');
      const { spawn, handlers } = createManager({
         writeConfig,
         ensureSkillsDir,
         writeSettings,
         ...options,
      });
      handlers[TERMINAL_LAUNCH]({ command, cols: 80, rows: 24 });
      const commandLine = () => {
         const { args } = spawnCalls(spawn)[0];
         return Array.isArray(args) ? args.join(' ') : args;
      };
      return {
         spawn,
         writeConfig,
         ensureSkillsDir,
         writeSettings,
         commandLine,
      };
   }

   it('spawns the wired command with all three flags as a verbatim string on win32', () => {
      usePlatform('win32');
      const cfg = String.raw`D:\Games\Some User\Wiretap\mcp-31417.json`;
      const dir = String.raw`D:\Games\Some User\Wiretap\skills-31417`;
      const writeConfig = vi.fn(() => cfg);
      const ensureSkillsDir = vi.fn(() => dir);
      const { spawn } = launchWith('claude', {
         mcpPort: 31417,
         writeConfig,
         ensureSkillsDir,
      });
      expect(writeConfig).toHaveBeenCalledWith(31417, root);
      expect(ensureSkillsDir).toHaveBeenCalledWith(31417, root);
      expect(spawnCalls(spawn)[0].args).toBe(
         `/c claude --mcp-config "${cfg}" --add-dir "${dir}" --settings "/tmp/claude-settings-31417.json"`,
      );
   });

   it('spawns the wired command with all three flags as an sh -c argument array on POSIX', () => {
      usePlatform('linux');
      const cfg = '/tmp/some user/Wiretap/mcp-31417.json';
      const dir = '/tmp/some user/Wiretap/skills-31417';
      const { spawn } = launchWith('claude', {
         mcpPort: 31417,
         writeConfig: vi.fn(() => cfg),
         ensureSkillsDir: vi.fn(() => dir),
      });
      expect(spawnCalls(spawn)[0].command).toBe('/bin/sh');
      expect(spawnCalls(spawn)[0].args).toEqual([
         '-c',
         `claude --mcp-config "${cfg}" --add-dir "${dir}" --settings "/tmp/claude-settings-31417.json"`,
      ]);
   });

   it('wires a command that passes its own --add-dir, appending all three flags after it', () => {
      const { commandLine } = launchWith('claude --add-dir ../mine', { mcpPort: 31417 });
      expect(commandLine()).toMatch(/claude --add-dir \.\.\/mine --mcp-config "\/tmp\/mcp-31417\.json" --add-dir /);
      expect(commandLine()).toMatch(
         /--add-dir "\/tmp\/Wiretap\/skills-31417" --settings "\/tmp\/claude-settings-31417\.json"$/,
      );
   });

   it('spawns no --add-dir and logs when the skill folder path cannot be quoted', () => {
      const { commandLine } = launchWith('claude', {
         mcpPort: 31417,
         ensureSkillsDir: vi.fn(() => '/tmp/50%/Wiretap/skills-31417'),
      });
      expect(commandLine()).toMatch(
         /claude --mcp-config "\/tmp\/mcp-31417\.json" --settings "\/tmp\/claude-settings-31417\.json"$/,
      );
      expect(warnSpy).toHaveBeenCalledWith(
         'Wiretap sidecar | --add-dir skipped: the skill folder path cannot be safely quoted',
      );
   });

   it('spawns no --add-dir and logs the error when the skill folder cannot be created', () => {
      /** @type {Error} The failure the folder creator throws. */
      const failure = new Error('junction at the data folder');
      const { commandLine } = launchWith('claude', {
         mcpPort: 31417,
         ensureSkillsDir: vi.fn(() => {
            throw failure;
         }),
      });
      expect(commandLine()).toMatch(
         /claude --mcp-config "\/tmp\/mcp-31417\.json" --settings "\/tmp\/claude-settings-31417\.json"$/,
      );
      expect(errorSpy).toHaveBeenCalledWith(
         'Wiretap sidecar | could not create the skill folder; launching claude without --add-dir:',
         failure,
      );
   });

   it('spawns claude unchanged and does not create the skill folder when the config write throws', () => {
      const { commandLine, ensureSkillsDir } = launchWith('claude', {
         mcpPort: 31417,
         writeConfig: () => {
            throw new Error('disk full');
         },
      });
      expect(commandLine()).toMatch(/claude$/);
      expect(ensureSkillsDir).not.toHaveBeenCalled();
   });

   it('does not create the skill folder when the config path cannot be quoted safely', () => {
      const { commandLine, ensureSkillsDir } = launchWith('claude', {
         mcpPort: 31417,
         writeConfig: () => '/tmp/50%/wiretap.json',
      });
      expect(commandLine()).toMatch(/claude$/);
      expect(ensureSkillsDir).not.toHaveBeenCalled();
   });

   it('appends --settings last on a wired launch', () => {
      const { commandLine, writeSettings } = launchWith('claude', { mcpPort: 31417 });
      expect(commandLine()).toMatch(/--add-dir "[^"]+" --settings "\/tmp\/claude-settings-31417\.json"$/);
      expect(writeSettings).toHaveBeenCalledWith(31417, root);
   });

   it('leaves a command that passes its own --settings without a second one', () => {
      const { commandLine, writeSettings } = launchWith('claude --settings mine.json', { mcpPort: 31417 });
      expect(writeSettings).not.toHaveBeenCalled();
      expect(commandLine()).toContain('--mcp-config');
      expect(commandLine().match(/--settings/g)).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalledWith(
         'Wiretap sidecar | answer buttons off: the command already passes --settings',
      );
   });

   it('keeps the MCP wiring when the settings file cannot be written', () => {
      /** @type {Error} The failure the settings writer throws. */
      const failure = new Error('disk full');
      const { commandLine } = launchWith('claude', {
         mcpPort: 31417,
         writeSettings: vi.fn(() => {
            throw failure;
         }),
      });
      expect(commandLine()).toContain('--mcp-config');
      expect(commandLine()).toContain('--add-dir');
      expect(commandLine()).not.toContain('--settings');
      expect(errorSpy).toHaveBeenCalledWith(
         'Wiretap sidecar | could not write the Claude settings file; launching claude without answer buttons:',
         failure,
      );
   });

   it('keeps the MCP wiring when the settings path cannot be quoted', () => {
      const { commandLine } = launchWith('claude', {
         mcpPort: 31417,
         writeSettings: vi.fn(() => '/tmp/50%/s.json'),
      });
      expect(commandLine()).toContain('--mcp-config');
      expect(commandLine()).not.toContain('--settings');
      expect(warnSpy).toHaveBeenCalledWith(
         'Wiretap sidecar | answer buttons off: the settings path cannot be safely quoted',
      );
   });

   it.each(['node --version', 'claude --append-system-prompt "hi"'])('writes no settings file for %j', (command) => {
      const { writeSettings } = launchWith(command, { mcpPort: 31417 });
      expect(writeSettings).not.toHaveBeenCalled();
   });

   it('gives a command with a quoted argument neither flag', () => {
      const { commandLine, ensureSkillsDir } = launchWith('claude --append-system-prompt "hi"', { mcpPort: 31417 });
      expect(commandLine()).not.toContain('--mcp-config');
      expect(commandLine()).not.toContain('--add-dir');
      expect(ensureSkillsDir).not.toHaveBeenCalled();
   });

   it('wires the default command (claude) when no command is given', () => {
      const { commandLine } = launchWith(undefined, { mcpPort: 31417 });
      expect(commandLine()).toContain('claude --mcp-config');
   });

   it('spawns other commands unchanged and writes no config', () => {
      const { writeConfig, commandLine } = launchWith('node --version', { mcpPort: 31417 });
      expect(writeConfig).not.toHaveBeenCalled();
      expect(commandLine()).not.toContain('--mcp-config');
   });

   it('does not wire when no MCP port is configured', () => {
      const { writeConfig, commandLine } = launchWith('claude', undefined);
      expect(writeConfig).not.toHaveBeenCalled();
      expect(commandLine()).not.toContain('--mcp-config');
   });

   it('wires `claude --model opus -c` and bare `claude`', () => {
      const withArgs = launchWith('claude --model opus -c', { mcpPort: 31417 });
      expect(withArgs.commandLine()).toContain('claude --model opus -c --mcp-config');
      const bare = launchWith('claude', { mcpPort: 31417 });
      expect(bare.commandLine()).toContain('claude --mcp-config');
   });

   it.each([
      ['a shell metacharacter', 'claude --model a & b', /allowlist/],
      ['a caret', 'claude a^b', /allowlist/],
      ['a hash', 'claude a#b', /allowlist/],
      ['a trailing backslash', 'claude a\\', /allowlist/],
      ['a double quote', 'claude --append-system-prompt "hi"', /allowlist/],
      ['a single quote', "claude --append-system-prompt 'hi'", /allowlist/],
      ['a percent sign', 'claude %PATH%', /allowlist/],
      ['a dollar sign', 'claude $HOME', /allowlist/],
      ['a backtick', 'claude `id`', /allowlist/],
      ['an unbalanced quote', 'claude "oops', /allowlist/],
      ['a newline', 'claude\nrm x', /allowlist/],
      ['a standalone --', 'claude -- prompt', /standalone --/],
      ['an existing --mcp-config', 'claude --mcp-config my.json', /--mcp-config/],
   ])('spawns a claude command containing %s unchanged and logs the skip', (_label, command, reason) => {
      const { writeConfig, commandLine } = launchWith(command, { mcpPort: 31417 });
      expect(writeConfig).not.toHaveBeenCalled();
      expect(commandLine()).not.toContain('--mcp-config "');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(reason));
   });

   it('spawns unchanged and logs when the config path cannot be quoted safely', () => {
      const { commandLine } = launchWith('claude', { mcpPort: 31417, writeConfig: () => '/tmp/50%/wiretap.json' });
      expect(commandLine()).not.toContain('--mcp-config');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/quoted/));
   });

   it('spawns the claude command unchanged and logs when the config writer throws', () => {
      const { commandLine } = launchWith('claude', {
         mcpPort: 31417,
         writeConfig: () => {
            throw new Error('disk full');
         },
      });
      expect(commandLine()).not.toContain('--mcp-config');
      expect(errorSpy).toHaveBeenCalledTimes(1);
   });

   it('spawns unchanged and logs when the real writer fails because the data folder is a regular file', () => {
      /** @type {string} A regular file standing where the data folder would be. */
      const blocker = path.join(root, 'blocker.txt');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(blocker, 'not a directory');
      const { handlers, spawn } = createManager({ mcpPort: 31417, dataFolder: blocker });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      const { args } = spawnCalls(spawn)[0];
      expect(Array.isArray(args) ? args.join(' ') : args).not.toContain('--mcp-config');
      expect(errorSpy).toHaveBeenCalledTimes(1);
   });

   it('writes the config to <dataFolder>/mcp-<port>.json and wires that path', () => {
      const { handlers, spawn } = createManager({ mcpPort: 31417 });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      /** @type {string} The expected config file path. */
      const file = path.join(root, 'mcp-31417.json');
      const { args } = spawnCalls(spawn)[0];
      expect(Array.isArray(args) ? args.join(' ') : args).toContain(`--mcp-config "${file}"`);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.wiretap.url).toBe('http://127.0.0.1:31417/mcp');
      expect(errorSpy).not.toHaveBeenCalled();
   });

   it('rewrites the config file on every wired launch, restoring changed content', () => {
      const { spawn, handlers, child } = createManager({ mcpPort: 31417 });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      /** @type {string} The config file path. */
      const file = path.join(root, 'mcp-31417.json');
      fs.writeFileSync(file, 'tampered');
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      expect(spawn.mock.calls.length).toBe(2);
      expect(JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.wiretap.type).toBe('http');
      expect(errorSpy).not.toHaveBeenCalled();
   });

   it('calls the writer on every wired launch', () => {
      const writeConfig = vi.fn(() => '/tmp/Wiretap/mcp-31417.json');
      const { handlers, child } = createManager({ mcpPort: 31417, writeConfig });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      expect(writeConfig).toHaveBeenCalledTimes(2);
   });

   it('rethrows the kill error on dispose, clears the terminal and makes a second dispose a no-op', async () => {
      const { handlers, manager, child } = createManager({ mcpPort: 31417, writeConfig: vi.fn(() => '/tmp/c.json') });
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      child.kill.mockImplementation(() => {
         throw new Error('kill failed');
      });
      await expect(manager.dispose()).rejects.toThrow('kill failed');
      await expect(manager.dispose()).resolves.toBeUndefined();
      expect(child.kill).toHaveBeenCalledTimes(1);
   });

   it('disposes cleanly when no config was ever written', async () => {
      const { manager } = createManager({ mcpPort: 31417 });
      await expect(manager.dispose()).resolves.toBeUndefined();
   });

   it.each([[123], [null], [{}], [['claude']], [true]])('launches nothing for a non-string command %j', (command) => {
      const { spawn, handlers } = createManager({ mcpPort: 31417 });
      expect(() => handlers[TERMINAL_LAUNCH]({ command, cols: 80, rows: 24 })).not.toThrow();
      expect(spawn.mock.calls.length).toBe(0);
   });

   it.each([[undefined], [null], ['claude'], [42]])('launches nothing and does not throw for payload %j', (payload) => {
      const { spawn, handlers } = createManager({ mcpPort: 31417 });
      expect(() => handlers[TERMINAL_LAUNCH](payload)).not.toThrow();
      expect(spawn.mock.calls.length).toBe(0);
   });
});

describe('terminal state claude flag', () => {
   /**
    * Create a manager over a fake io whose PTY records its exit callback.
    * @returns {{ io: object, manager: object, handlers: object, child: object }} The fakes.
    */
   function setup() {
      const child = { onData: vi.fn(), onExit: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
      const io = { emit: vi.fn() };
      const handlers = {};
      const manager = createTerminalManager(io, vi.fn(() => child), { dataFolder: SCRATCH_ROOT });
      manager.handleConnection({
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      return { io, manager, handlers, child };
   }

   it('names claude in the launch, reattach and exit state payloads', () => {
      const { io, manager, handlers, child } = setup();
      // Launch 'claude' without an MCP port: the flag names the running program, not the wiring.
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: true, cols: 80, rows: 24 });
      const second = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(second);
      expect(second.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: true, cols: 80, rows: 24 });
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: false, claude: false });
      manager.dispose();
   });

   it('is false while another command runs', () => {
      const { io, manager, handlers } = setup();
      handlers[TERMINAL_LAUNCH]({ command: 'node x.js', cols: 80, rows: 24 });
      expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, { running: true, claude: false, cols: 80, rows: 24 });
      manager.dispose();
   });
});

/**
 * Create a terminal manager over a fake spawner, with MCP wiring on and every file writer faked, and connect one fake
 * socket to it.
 * @param {object} [options] - Manager options that override the wiring defaults.
 * @returns {{ io: object, manager: object, handlers: object, child: object, socket: object, spawn: Function }} Fakes.
 */
function createWiredManager(options) {
   const child = { onData: vi.fn(), onExit: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
   const spawn = vi.fn(() => child);
   const io = { emit: vi.fn() };
   const handlers = {};
   const socket = {
      emit: vi.fn(),
      on: (event, fn) => {
         handlers[event] = fn;
      },
   };
   const manager = createTerminalManager(io, spawn, {
      dataFolder: SCRATCH_ROOT,
      mcpPort: 31417,
      writeConfig: () => '/tmp/mcp-31417.json',
      ensureSkillsDir: () => '/tmp/Wiretap/skills-31417',
      writeSettings: () => '/tmp/claude-settings-31417.json',
      ...options,
   });
   manager.handleConnection(socket);
   return { io, manager, handlers, child, socket, spawn };
}

/**
 * List the payloads of the terminal state broadcasts of a fake io, in order.
 * @param {{ emit: import('vitest').Mock }} io - The fake Socket.IO server.
 * @returns {object[]} The `TERMINAL_STATE` payloads.
 */
function stateCalls(io) {
   return io.emit.mock.calls.filter(([event]) => event === TERMINAL_STATE).map(([, payload]) => payload);
}

/**
 * Throw the mock error a failing file writer throws.
 * @returns {never} Never returns.
 * @throws {Error} Always, with the message MOCK_ERR.
 */
function throwMockError() {
   throw new Error('MOCK_ERR');
}

describe('terminal launch warnings', () => {
   beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
   });

   afterEach(() => {
      vi.restoreAllMocks();
   });

   it.each([
      ['a command line Wiretap does not wire', 'claude --model "x"', {}, 'unwired-command'],
      ['an unquotable MCP config path', 'claude', { writeConfig: () => 'C:/mock"dir/mcp.json' }, 'unwired-path'],
      ['an MCP config write that throws', 'claude', { writeConfig: throwMockError }, 'unwired-write'],
   ])('sends the launch state with the warning for %s', (title, command, options, code) => {
      const { io, handlers } = createWiredManager(options);
      handlers[TERMINAL_LAUNCH]({ command, cols: 80, rows: 24 });
      expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, {
         running: true,
         claude: true,
         cols: 80,
         rows: 24,
         warnings: [code],
      });
   });

   it('sends the same warnings in the state of a socket that attaches later', () => {
      const { manager, handlers } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({ command: 'claude --model "x"', cols: 80, rows: 24 });
      const second = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(second);
      expect(second.emit).toHaveBeenCalledWith(TERMINAL_STATE, {
         running: true,
         claude: true,
         cols: 80,
         rows: 24,
         warnings: ['unwired-command'],
      });
   });

   it('drops the warnings when the PTY exits', () => {
      const { io, manager, handlers, child } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({ command: 'claude --model "x"', cols: 80, rows: 24 });
      expect(stateCalls(io)[0].warnings).toEqual(['unwired-command']);
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      expect(io.emit).toHaveBeenLastCalledWith(TERMINAL_STATE, { running: false, claude: false });
      const later = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(later);
      const state = later.emit.mock.calls.find(([event]) => event === TERMINAL_STATE)[1];
      expect(state).toEqual({ running: false, claude: false, cols: 80, rows: 24 });
      expect(state).not.toHaveProperty('warnings');
   });

   it('does not carry a warning into the next launch', () => {
      const { io, handlers, child } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({ command: 'claude --model "x"', cols: 80, rows: 24 });
      expect(stateCalls(io)[0].warnings).toEqual(['unwired-command']);
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      io.emit.mockClear();
      handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      expect(stateCalls(io)).toHaveLength(1);
      expect(stateCalls(io)[0]).toEqual({ running: true, claude: true, cols: 80, rows: 24 });
      expect(stateCalls(io)[0]).not.toHaveProperty('warnings');
   });

   it.each([
      ['a wired claude', 'claude', {}],
      ['a command that is not claude', 'node tests/e2e/marker.js', {}],
      ['no MCP port', 'claude --model "x"', { mcpPort: undefined }],
      ['a skill folder that cannot be created', 'claude', { ensureSkillsDir: throwMockError }],
      ['a settings file that cannot be written', 'claude', { writeSettings: throwMockError }],
      ['a command that passes its own --settings', 'claude --settings x', {}],
   ])('sends a launch state with no warnings property for %s', (title, command, options) => {
      const { io, handlers } = createWiredManager(options);
      handlers[TERMINAL_LAUNCH]({ command, cols: 80, rows: 24 });
      expect(stateCalls(io)[0]).not.toHaveProperty('warnings');
   });

   it('puts no command text, path or error text on the wire', () => {
      /**
       * Throw a write error whose message holds a path.
       * @returns {never} Never returns.
       * @throws {Error} Always, with a message that holds a path.
       */
      function throwPathError() {
         throw new Error('MOCK_ERR at C:/mock/path');
      }
      const { io, manager, handlers, socket } = createWiredManager({ writeConfig: throwPathError });
      handlers[TERMINAL_LAUNCH]({ command: 'claude --token MOCK_SECRET', cols: 80, rows: 24 });
      const second = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(second);
      expect(stateCalls(io)[0].warnings).toEqual(['unwired-write']);
      const wire = JSON.stringify([...io.emit.mock.calls, ...socket.emit.mock.calls, ...second.emit.mock.calls]);
      for (const secret of ['MOCK_SECRET', 'MOCK_ERR', 'C:/mock/path']) {
         expect(wire).not.toContain(secret);
      }
   });
});

describe('terminal manager onEnd', () => {
   it('calls onEnd when the PTY exits, before the exit is broadcast', () => {
      const child = { onData: vi.fn(), onExit: vi.fn(), write: vi.fn(), resize: vi.fn(), kill: vi.fn() };
      const io = { emit: vi.fn() };
      const handlers = {};
      /** @type {string[]} The events that had been broadcast when onEnd ran. */
      const seen = [];
      const onEnd = vi.fn(() => {
         seen.push(...io.emit.mock.calls.map((call) => call[0]));
      });
      const manager = createTerminalManager(io, vi.fn(() => child), {
         dataFolder: SCRATCH_ROOT,
         onEnd,
      });
      manager.handleConnection({
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      handlers[TERMINAL_LAUNCH]({ command: 'x', cols: 80, rows: 24 });
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(seen).not.toContain(TERMINAL_EXIT);
      expect(io.emit.mock.calls.map((call) => call[0])).toContain(TERMINAL_EXIT);
      manager.dispose();
   });
});

describe('terminal manager onInput', () => {
   /**
    * Build a terminal manager over a fake PTY, a fake io and one fake socket whose handlers are recorded.
    * @returns {{ child: object, handlers: Record<string, Function>, onInput: Function, manager: object }} The parts.
    */
   function inputManager() {
      /** @type {object} The fake PTY the spawn returns. */
      const child = {
         onData: vi.fn(),
         onExit: vi.fn(),
         write: vi.fn(),
         resize: vi.fn(),
         kill: vi.fn(),
      };
      /** @type {Record<string, Function>} The socket handlers by event name. */
      const handlers = {};
      /** @type {Function} The input callback under test. */
      const onInput = vi.fn();
      /** @type {object} The terminal manager under test. */
      const manager = createTerminalManager({ emit: vi.fn() }, vi.fn(() => child), {
         dataFolder: SCRATCH_ROOT,
         onInput,
      });
      manager.handleConnection({
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      });
      return {
         child,
         handlers,
         onInput,
         manager,
      };
   }

   it('calls onInput once per valid input with its data, after writing it to the PTY', () => {
      const { child, handlers, onInput, manager } = inputManager();
      /** @type {number[]} The PTY write count seen by each onInput call. */
      const writesSeen = [];
      onInput.mockImplementation(() => writesSeen.push(child.write.mock.calls.length));
      handlers[TERMINAL_LAUNCH]({ command: 'x', cols: 80, rows: 24 });
      handlers[TERMINAL_INPUT]({ data: '\r' });
      handlers[TERMINAL_INPUT]({ data: 'ab' });
      expect(onInput.mock.calls).toEqual([['\r'], ['ab']]);
      expect(child.write.mock.calls).toEqual([['\r'], ['ab']]);
      expect(writesSeen).toEqual([1, 2]);
      manager.dispose();
   });

   it('does not call onInput for an invalid payload or when no PTY runs', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
         const { child, handlers, onInput, manager } = inputManager();
         handlers[TERMINAL_INPUT]({ data: '\r' });
         handlers[TERMINAL_LAUNCH]({ command: 'x', cols: 80, rows: 24 });
         handlers[TERMINAL_INPUT](null);
         handlers[TERMINAL_INPUT]({ data: 5 });
         handlers[TERMINAL_INPUT]('\r');
         expect(onInput).not.toHaveBeenCalled();
         handlers[TERMINAL_INPUT]({ data: '\r' });
         expect(onInput.mock.calls).toEqual([['\r']]);
         child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
         handlers[TERMINAL_INPUT]({ data: '\r' });
         expect(onInput).toHaveBeenCalledTimes(1);
         manager.dispose();
      } finally {
         warn.mockRestore();
      }
   });
});

describe('terminal start folder', () => {
   beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
   });

   afterEach(() => {
      vi.restoreAllMocks();
   });

   it('starts the PTY in an absolute existing folder the launch names, with no warning', () => {
      const { io, handlers, spawn } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({
         command: 'node x.js',
         cols: 80,
         rows: 24,
         cwd: TESTS_DIR,
      });
      expect(spawnCalls(spawn)[0].cwd).toBe(TESTS_DIR);
      expect(stateCalls(io)[0]).not.toHaveProperty('warnings');
   });

   it.each([
      ['a relative path', 'tests'],
      ['a file', THIS_FILE],
      ['a missing folder', MISSING_DIR],
      ['an empty string', ''],
   ])('starts in the workspace and warns cwd-missing for %s', (title, cwd) => {
      const { io, handlers, spawn } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({
         command: 'node x.js',
         cols: 80,
         rows: 24,
         cwd,
      });
      expect(spawnCalls(spawn)[0].cwd).toBe(path.join(SCRATCH_ROOT, 'workspace'));
      expect(io.emit).toHaveBeenCalledWith(TERMINAL_STATE, {
         running: true,
         claude: false,
         cols: 80,
         rows: 24,
         warnings: ['cwd-missing'],
      });
   });

   it('puts no folder path on the wire', () => {
      const { io, manager, handlers, socket } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({
         command: 'node x.js',
         cols: 80,
         rows: 24,
         cwd: MISSING_DIR,
      });
      const second = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(second);
      expect(stateCalls(io)[0].warnings).toEqual(['cwd-missing']);
      const wire = JSON.stringify([...io.emit.mock.calls, ...socket.emit.mock.calls, ...second.emit.mock.calls]);
      expect(wire).not.toContain(JSON.stringify(MISSING_DIR).slice(1, -1));
      expect(wire).not.toContain(MISSING_DIR.replaceAll('\\', '/'));
   });

   it('starts in the workspace with no warning when the launch sends no cwd', () => {
      const { io, handlers, spawn } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({ command: 'node x.js', cols: 80, rows: 24 });
      expect(spawnCalls(spawn)[0].cwd).toBe(path.join(SCRATCH_ROOT, 'workspace'));
      expect(stateCalls(io)[0]).not.toHaveProperty('warnings');
   });

   it('lists the wiring warning first and cwd-missing second', () => {
      const { io, handlers } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({
         command: 'claude --model "x"',
         cols: 80,
         rows: 24,
         cwd: MISSING_DIR,
      });
      expect(stateCalls(io)[0].warnings).toEqual(['unwired-command', 'cwd-missing']);
   });

   it('keeps cwd-missing in the state of a socket that attaches later and drops it on exit', () => {
      const { manager, handlers, child } = createWiredManager();
      handlers[TERMINAL_LAUNCH]({
         command: 'node x.js',
         cols: 80,
         rows: 24,
         cwd: MISSING_DIR,
      });
      const second = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(second);
      const reattach = second.emit.mock.calls.find(([event]) => event === TERMINAL_STATE)[1];
      expect(reattach.warnings).toEqual(['cwd-missing']);
      child.onExit.mock.calls[0][0]({ exitCode: 0, signal: 0 });
      const later = { emit: vi.fn(), on: vi.fn() };
      manager.handleConnection(later);
      const state = later.emit.mock.calls.find(([event]) => event === TERMINAL_STATE)[1];
      expect(state).not.toHaveProperty('warnings');
   });

   it('keeps the data folder when a folder is named', () => {
      const writeConfig = vi.fn(() => '/tmp/mcp-31417.json');
      const named = createWiredManager({
         writeConfig,
         dataFolder: SCRATCH_ROOT,
      });
      named.handlers[TERMINAL_LAUNCH]({
         command: 'claude',
         cols: 80,
         rows: 24,
         cwd: TESTS_DIR,
      });
      expect(spawnCalls(named.spawn)[0].cwd).toBe(TESTS_DIR);
      expect(writeConfig).toHaveBeenCalledWith(31417, SCRATCH_ROOT);
      writeConfig.mockClear();
      const plain = createWiredManager({
         writeConfig,
         dataFolder: SCRATCH_ROOT,
      });
      plain.handlers[TERMINAL_LAUNCH]({ command: 'claude', cols: 80, rows: 24 });
      expect(writeConfig).toHaveBeenCalledWith(31417, SCRATCH_ROOT);
   });

   it.each([[7], [true], [{}], [['a']], [null]])('launches nothing and writes no config for a cwd of %j', (cwd) => {
      const writeConfig = vi.fn(() => '/tmp/mcp-31417.json');
      const { handlers, spawn } = createWiredManager({ writeConfig });
      handlers[TERMINAL_LAUNCH]({
         command: 'claude',
         cols: 80,
         rows: 24,
         cwd,
      });
      expect(spawn.mock.calls.length).toBe(0);
      expect(writeConfig).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledWith(
         'Wiretap sidecar | terminal launch ignored: the payload cwd is not a string',
      );
   });
});
