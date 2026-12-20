import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TerminalConnection } from '~/bridge/TerminalConnection.svelte.js';
import {
   TERMINAL_LAUNCH,
   TERMINAL_INPUT,
   TERMINAL_CLOSE,
   TERMINAL_SCROLLBACK_DEFAULT,
   TERMINAL_REQUESTS,
   TERMINAL_ANSWER,
} from '$shared/protocol.js';

/** The two open requests the claude request tests use. */
const REQUEST_A = { id: 'a', kind: 'permission', toolName: 'Bash', input: {} };
const REQUEST_B = { id: 'b', kind: 'permission', toolName: 'Bash', input: {} };

/**
 * Build a connected connection with the two requests open.
 * @returns {{ conn: TerminalConnection, fire: Function, sent: object[] }} The connection and the socket helpers.
 */
function connectedWithRequests() {
   const { socket, fire, sent } = makeFakeSocket();
   const conn = new TerminalConnection();
   conn.connect('http://127.0.0.1:31416', () => socket);
   fire('connect');
   fire(TERMINAL_REQUESTS, { requests: [REQUEST_A, REQUEST_B] });
   return { conn, fire, sent };
}

/**
 * Build a controllable fake Socket.IO socket.
 * @returns {{ socket: object, fire: (event: string, ...args: *[]) => void, sent: object[] }} Test helpers.
 */
function makeFakeSocket() {
   const handlers = {};
   const sent = [];
   const socket = {
      on(event, fn) {
         (handlers[event] ??= []).push(fn);
      },
      emit(event, payload) {
         sent.push({ event, payload });
      },
   };
   const fire = (event, ...args) => {
      (handlers[event] ?? []).forEach((fn) => fn(...args));
   };
   return { socket, fire, sent };
}

describe('TerminalConnection', () => {
   it('tracks running state from TERMINAL_STATE and TERMINAL_EXIT', () => {
      const { socket, fire } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      expect(conn.status).toBe('connected');
      expect(conn.running).toBe(false);
      fire('terminal:state', { running: true, claude: false, cols: 80, rows: 24 });
      expect(conn.running).toBe(true);
      fire('terminal:exit', { code: 0 });
      expect(conn.running).toBe(false);
   });

   it('tracks whether the running command is claude', () => {
      const { socket, fire } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:state', { running: true, claude: true, cols: 80, rows: 24 });
      expect(conn.claude).toBe(true);
      fire('terminal:exit', { code: 0 });
      expect(conn.claude).toBe(false);
      fire('terminal:state', { running: true, claude: false, cols: 80, rows: 24 });
      expect(conn.claude).toBe(false);
   });

   it('buffers output and replays it to a newly attached sink', () => {
      const { socket, fire } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:data', { chunk: 'abc' });
      const writes = [];
      conn.attach((chunk) => writes.push(chunk));
      expect(writes.join('')).toBe('abc');
      fire('terminal:data', { chunk: 'de' });
      expect(writes.join('')).toBe('abcde');
   });

   it('emits launch / input / close events', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      conn.launch('claude');
      conn.sendInput('x');
      conn.close();
      const events = sent.map((s) => s.event);
      expect(events).toContain(TERMINAL_LAUNCH);
      expect(events).toContain(TERMINAL_INPUT);
      expect(events).toContain(TERMINAL_CLOSE);
   });

   it('fans out output to multiple attached sinks (docked + popout)', () => {
      const { socket, fire } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      const a = [];
      const b = [];
      conn.attach((chunk) => a.push(chunk));
      conn.attach((chunk) => b.push(chunk));
      fire('terminal:data', { chunk: 'hello' });
      expect(a.join('')).toBe('hello');
      expect(b.join('')).toBe('hello');
   });

   it('restart while running closes, then relaunches on exit', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:state', { running: true, claude: false, cols: 80, rows: 24 });
      conn.restart('claude');
      let events = sent.map((s) => s.event);
      expect(events).toContain(TERMINAL_CLOSE);
      expect(events).not.toContain(TERMINAL_LAUNCH);
      fire('terminal:exit', { code: 0 });
      events = sent.map((s) => s.event);
      expect(events).toContain(TERMINAL_LAUNCH);
   });

   it('keeps 64 KB (65,536 characters) of output by default and sends that size with the launch', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:data', { chunk: `${'a'.repeat(10)}${'b'.repeat(TERMINAL_SCROLLBACK_DEFAULT)}` });
      const writes = [];
      conn.attach((chunk) => writes.push(chunk));
      expect(writes.join('')).toBe('b'.repeat(TERMINAL_SCROLLBACK_DEFAULT));
      conn.launch('claude');
      expect(sent.find((s) => s.event === TERMINAL_LAUNCH).payload).toEqual({
         command: 'claude',
         cols: 80,
         rows: 24,
         scrollback: TERMINAL_SCROLLBACK_DEFAULT,
      });
   });

   it('keeps the configured number of characters and sends it with the launch', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.setScrollback(10);
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:data', { chunk: 'abcdefghij' });
      fire('terminal:data', { chunk: 'klmno' });
      const writes = [];
      conn.attach((chunk) => writes.push(chunk));
      expect(writes.join('')).toBe('fghijklmno');
      conn.launch('claude');
      expect(sent.find((s) => s.event === TERMINAL_LAUNCH).payload.scrollback).toBe(10);
   });

   it('trims the kept output at once when the size shrinks', () => {
      const { socket, fire } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:data', { chunk: 'abcdefghij' });
      conn.setScrollback(4);
      const writes = [];
      conn.attach((chunk) => writes.push(chunk));
      expect(writes.join('')).toBe('ghij');
   });

   it.each([
      ['zero', 0],
      ['a negative number', -1],
      ['a fraction', 2.5],
      ['not a number', Number.NaN],
      ['null', null],
   ])('falls back to the default size for %s', (_label, value) => {
      const { socket, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.setScrollback(value);
      conn.connect('http://127.0.0.1:31416', () => socket);
      conn.launch('claude');
      expect(sent.find((s) => s.event === TERMINAL_LAUNCH).payload.scrollback).toBe(TERMINAL_SCROLLBACK_DEFAULT);
   });

   it('sends cwd with the launch only when it is not empty', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      conn.launch('claude', 'C:/mock/dir');
      conn.launch('claude');
      conn.launch('claude', '');
      const payloads = sent.filter((s) => s.event === TERMINAL_LAUNCH).map((s) => s.payload);
      expect(payloads[0]).toEqual({
         command: 'claude',
         cols: 80,
         rows: 24,
         scrollback: TERMINAL_SCROLLBACK_DEFAULT,
         cwd: 'C:/mock/dir',
      });
      expect(payloads[1]).not.toHaveProperty('cwd');
      expect(payloads[2]).not.toHaveProperty('cwd');
   });

   it('keeps the folder for the relaunch of a restart', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      fire('terminal:state', { running: true, claude: false, cols: 80, rows: 24 });
      conn.restart('claude', 'C:/mock/dir');
      fire('terminal:exit', { code: 0 });
      expect(sent.find((s) => s.event === TERMINAL_LAUNCH).payload.cwd).toBe('C:/mock/dir');
   });

   it('restarts a stopped terminal with the folder at once', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      conn.restart('claude', 'C:/mock/dir');
      expect(sent.find((s) => s.event === TERMINAL_LAUNCH).payload.cwd).toBe('C:/mock/dir');
   });

   it('restart while idle launches immediately', () => {
      const { socket, fire, sent } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      conn.restart('claude');
      const events = sent.map((s) => s.event);
      expect(events).toContain(TERMINAL_LAUNCH);
   });
});

describe('TerminalConnection requests', () => {
   it('shows the open requests the sidecar sends', () => {
      const { conn } = connectedWithRequests();
      expect(conn.requests).toEqual([REQUEST_A, REQUEST_B]);
   });

   it('answer sends the answer and hides the request', () => {
      const { conn, fire, sent } = connectedWithRequests();
      conn.answer({ id: 'a', allow: true });
      expect(sent.at(-1)).toEqual({ event: TERMINAL_ANSWER, payload: { id: 'a', allow: true } });
      expect(conn.requests).toEqual([REQUEST_B]);
      fire(TERMINAL_REQUESTS, { requests: [REQUEST_A, REQUEST_B] });
      expect(conn.requests).toEqual([REQUEST_B]);
   });

   it.each(['\r', '\x1b', '0', '1', '9', 'a', '\x1b[A', '/compact\r', '12'])('keys hide nothing: %j', (key) => {
      const { conn, sent } = connectedWithRequests();
      conn.sendInput(key);
      expect(sent.at(-1)).toEqual({ event: TERMINAL_INPUT, payload: { data: key } });
      expect(conn.requests).toEqual([REQUEST_A, REQUEST_B]);
   });

   it('a reconnect shows a hidden request again', () => {
      const { conn, fire } = connectedWithRequests();
      conn.answer({ id: 'a', allow: false });
      fire('connect');
      expect(conn.requests).toEqual([]);
      fire(TERMINAL_REQUESTS, { requests: [REQUEST_A] });
      expect(conn.requests).toEqual([REQUEST_A]);
   });

   it('keeps an answered id hidden until the list drops it, then forgets it', () => {
      const { conn, fire } = connectedWithRequests();
      conn.answer({ id: 'a', allow: true });
      fire(TERMINAL_REQUESTS, { requests: [REQUEST_A, REQUEST_B] });
      expect(conn.requests).toEqual([REQUEST_B]);
      fire(TERMINAL_REQUESTS, { requests: [REQUEST_B] });
      fire(TERMINAL_REQUESTS, { requests: [REQUEST_A, REQUEST_B] });
      expect(conn.requests).toEqual([REQUEST_A, REQUEST_B]);
   });
});

describe('TerminalConnection launch warnings', () => {
   /** @type {import('vitest').MockInstance} Records the warning popups. */
   let warn;

   beforeEach(() => {
      warn = vi.spyOn(ui.notifications, 'warn').mockImplementation(() => {});
   });

   afterEach(() => {
      vi.restoreAllMocks();
   });

   /**
    * List the texts of the warning popups shown so far.
    * @returns {string[]} The popup texts, in order.
    */
   function warned() {
      return warn.mock.calls.map(([text]) => text);
   }

   /**
    * Build a connected connection.
    * @returns {{ conn: TerminalConnection, fire: (event: string, ...args: *[]) => void }} The connection and helper.
    */
   function connected() {
      const { socket, fire } = makeFakeSocket();
      const conn = new TerminalConnection();
      conn.connect('http://127.0.0.1:31416', () => socket);
      fire('connect');
      return { conn, fire };
   }

   /**
    * Build a running claude state with the given warning codes.
    * @param {string[]} warnings - The warning codes.
    * @returns {object} The terminal state payload.
    */
   function stateWith(warnings) {
      return {
         running: true,
         claude: true,
         cols: 80,
         rows: 24,
         warnings,
      };
   }

   it('shows one warning per code, in the order sent', () => {
      const { fire } = connected();
      fire('terminal:state', stateWith(['unwired-command', 'cwd-missing']));
      expect(warned()).toEqual([
         'WIRETAP.Terminal.Warning.unwired-command',
         'WIRETAP.Terminal.Warning.cwd-missing',
      ]);
   });

   it('shows nothing for a state without warnings', () => {
      const { fire } = connected();
      fire('terminal:state', { running: true, claude: true, cols: 80, rows: 24 });
      expect(warned()).toEqual([]);
   });

   it('does not show a code again while the next state still carries it', () => {
      const { fire } = connected();
      fire('terminal:state', stateWith(['unwired-write']));
      fire('terminal:state', stateWith(['unwired-write']));
      expect(warned()).toHaveLength(1);
   });

   it('shows a code again once a state without it has arrived', () => {
      const { fire } = connected();
      fire('terminal:state', stateWith(['unwired-path']));
      fire('terminal:state', { running: false, claude: false });
      fire('terminal:state', stateWith(['unwired-path']));
      expect(warned()).toHaveLength(2);
   });

   it('shows only the codes the previous state did not carry', () => {
      const { fire } = connected();
      fire('terminal:state', stateWith(['unwired-command']));
      fire('terminal:state', stateWith(['unwired-command', 'cwd-missing']));
      expect(warned()).toEqual([
         'WIRETAP.Terminal.Warning.unwired-command',
         'WIRETAP.Terminal.Warning.cwd-missing',
      ]);
   });

   it('ignores a code it does not know', () => {
      const first = connected();
      first.fire('terminal:state', stateWith(['mock-unknown']));
      expect(warned()).toEqual([]);
      const second = connected();
      second.fire('terminal:state', stateWith(['mock-unknown', 'cwd-missing']));
      expect(warned()).toEqual(['WIRETAP.Terminal.Warning.cwd-missing']);
   });

   it('does not show a code again after the same page reconnects', () => {
      const { fire } = connected();
      fire('terminal:state', stateWith(['unwired-command']));
      fire('disconnect');
      fire('connect');
      fire('terminal:state', stateWith(['unwired-command']));
      expect(warned()).toHaveLength(1);
   });

   it('shows the codes once more on a new page', () => {
      const first = connected();
      first.fire('terminal:state', stateWith(['unwired-command']));
      const reloaded = connected();
      reloaded.fire('terminal:state', stateWith(['unwired-command']));
      expect(warned()).toHaveLength(2);
   });
});
