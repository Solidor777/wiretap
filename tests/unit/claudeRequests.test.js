// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClaudeRequests } from '../../server/claudeRequests.ts';
import { TERMINAL_ANSWER, TERMINAL_REQUESTS } from '$shared/protocol.js';

/** @type {string} The one line logged for an answer that does not fit the open request. */
const IGNORED_LINE = 'Wiretap sidecar | terminal answer ignored: the payload does not fit the open request';

/** @type {object} A single-choice question with one described and one undescribed option. */
const WALLS = {
   question: 'Which walls?',
   multiSelect: false,
   options: [{ label: 'Stone', description: 'Grey' }, { label: 'Wood' }],
};

/** @type {object} A multiple-choice question with three options. */
const LIGHTS = {
   question: 'Which lights?',
   multiSelect: true,
   options: [{ label: 'Torch' }, { label: 'Lamp' }, { label: 'Cave' }],
};

/** @type {object} A permission request body of Claude's AskUserQuestion tool. */
const ASK = {
   hook_event_name: 'PermissionRequest',
   session_id: 's1',
   tool_name: 'AskUserQuestion',
   tool_input: { questions: [WALLS, LIGHTS] },
};

/** @type {object} A permission request body of Claude's Bash tool. */
const BASH = {
   hook_event_name: 'PermissionRequest',
   session_id: 's1',
   tool_name: 'Bash',
   tool_input: { command: 'node a.js' },
};

/**
 * Build the hook answer that carries a decision.
 * @param {object} value - Either `{ behavior: 'allow' }` with an optional input, or a deny with a message.
 * @returns {object} The hook output.
 */
const decision = (value) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: value } });

/**
 * Build the finish of a call: the body with its hook event name set to a finish event.
 * @param {object} body - The permission request body of the call.
 * @param {string} [event] - The finish event name; PostToolUse when absent.
 * @returns {object} The finish body.
 */
const finished = (body, event = 'PostToolUse') => ({ ...body, hook_event_name: event });

/**
 * Build a permission request body of Claude's Bash tool with a given command.
 * @param {string} command - The command of the call.
 * @returns {object} The request body.
 */
const bash = (command) => ({ ...BASH, tool_input: { command } });

describe('claude requests store', () => {
   /** @type {{ emit: import('vitest').Mock }} The Socket.IO server stand-in. */
   let io;
   /** @type {ReturnType<typeof createClaudeRequests>} The store under test. */
   let store;
   /** @type {import('vitest').Mock} The hook response of the body under test. */
   let respond;
   /** @type {import('vitest').MockInstance} Records console.warn output. */
   let warn;

   beforeEach(() => {
      io = { emit: vi.fn() };
      store = createClaudeRequests(io);
      respond = vi.fn();
      warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
   });

   afterEach(() => {
      vi.restoreAllMocks();
   });

   /**
    * Connect a fake socket to the store.
    * @returns {{ socket: object, answer: (payload: unknown) => void }} The socket and a sender of answers.
    */
   function connect() {
      const handlers = {};
      const socket = {
         emit: vi.fn(),
         on: (event, fn) => {
            handlers[event] = fn;
         },
      };
      store.handleConnection(socket);
      return { socket, answer: (payload) => handlers[TERMINAL_ANSWER](payload) };
   }

   /**
    * Read the last list the store broadcast.
    * @returns {object[]} The requests of that list.
    */
   function lastList() {
      const calls = io.emit.mock.calls.filter((call) => call[0] === TERMINAL_REQUESTS);
      return calls[calls.length - 1][1].requests;
   }

   it('offers a question with its options and no answer yet', () => {
      store.receive(ASK, respond);
      const [request] = lastList();
      expect(lastList()).toHaveLength(1);
      expect(typeof request.id).toBe('string');
      expect(request.kind).toBe('question');
      expect(request.questions).toEqual([
         {
            question: 'Which walls?',
            multiSelect: false,
            options: [{ label: 'Stone', description: 'Grey' }, { label: 'Wood', description: '' }],
         },
         {
            question: 'Which lights?',
            multiSelect: true,
            options: [
               { label: 'Torch', description: '' },
               { label: 'Lamp', description: '' },
               { label: 'Cave', description: '' },
            ],
         },
      ]);
      expect(respond).not.toHaveBeenCalled();
   });

   it('answers a question with the labels of the picks, keyed by the question', () => {
      store.receive(ASK, respond);
      const { id } = lastList()[0];
      connect().answer({ id, picks: [[1], [0, 2]] });
      expect(respond).toHaveBeenCalledTimes(1);
      expect(respond).toHaveBeenCalledWith(
         decision({
            behavior: 'allow',
            updatedInput: {
               ...ASK.tool_input,
               answers: { 'Which walls?': 'Wood', 'Which lights?': 'Torch, Cave' },
            },
         }),
      );
      expect(lastList()).toEqual([]);
   });

   it('offers a permission and answers allow', () => {
      store.receive(BASH, respond);
      const [request] = lastList();
      expect(request).toEqual({
         id: expect.any(String),
         kind: 'permission',
         toolName: 'Bash',
         input: { command: 'node a.js' },
      });
      connect().answer({ id: request.id, allow: true });
      expect(respond).toHaveBeenCalledWith(decision({ behavior: 'allow' }));
   });

   it('answers deny with a message for Claude', () => {
      store.receive(BASH, respond);
      connect().answer({ id: lastList()[0].id, allow: false });
      expect(respond).toHaveBeenCalledWith(
         decision({ behavior: 'deny', message: 'The GM denied this in the Wiretap tab.' }),
      );
   });

   it('uses only the stored input, whatever the client sends', () => {
      store.receive(BASH, respond);
      connect().answer({ id: lastList()[0].id, allow: true, updatedInput: { command: 'other' } });
      expect(respond).toHaveBeenCalledWith(decision({ behavior: 'allow' }));
   });

   it('queues requests oldest first and sends the list to a new socket', () => {
      store.receive(BASH, vi.fn());
      store.receive(ASK, vi.fn());
      const { socket } = connect();
      expect(socket.emit).toHaveBeenCalledTimes(1);
      const [event, payload] = socket.emit.mock.calls[0];
      expect(event).toBe(TERMINAL_REQUESTS);
      expect(payload.requests.map((request) => request.kind)).toEqual(['permission', 'question']);
      const empty = createClaudeRequests(io);
      const fresh = { emit: vi.fn(), on: vi.fn() };
      empty.handleConnection(fresh);
      expect(fresh.emit).toHaveBeenCalledWith(TERMINAL_REQUESTS, { requests: [] });
   });

   it('a second answer to the same request does nothing', () => {
      store.receive(BASH, respond);
      const { id } = lastList()[0];
      const { answer } = connect();
      answer({ id, allow: true });
      answer({ id, allow: false });
      expect(respond).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
   });

   describe('a malformed answer', () => {
      it.each([
         ['undefined', undefined, 'permission'],
         ['a string', 'x', 'permission'],
         ['an array', [], 'permission'],
         ['a numeric id', { id: 1 }, 'permission'],
         ['no id', {}, 'permission'],
         ['only the id', { id: '$ID' }, 'permission'],
         ['allow on a question', { id: '$ID', allow: true }, 'question'],
         ['too few picks', { id: '$ID', picks: [[0]] }, 'question'],
         ['two picks on a single choice', { id: '$ID', picks: [[0, 1], [0]] }, 'question'],
         ['an empty pick', { id: '$ID', picks: [[0], []] }, 'question'],
         ['an out of range pick', { id: '$ID', picks: [[2], [0]] }, 'question'],
         ['a repeated pick', { id: '$ID', picks: [[0], [1, 1]] }, 'question'],
         ['a fractional pick', { id: '$ID', picks: [[0.5], [0]] }, 'question'],
         ['allow that is not a boolean', { id: '$ID', allow: 'yes' }, 'permission'],
         ['picks on a permission', { id: '$ID', picks: [[0]] }, 'permission'],
      ])('ignores %s and leaves the request open', (_name, payload, kind) => {
         store.receive(kind === 'question' ? ASK : BASH, respond);
         const { id } = lastList()[0];
         const sent = payload !== null && typeof payload === 'object' && !Array.isArray(payload) && payload.id === '$ID'
            ? { ...payload, id }
            : payload;
         const { answer } = connect();
         expect(() => answer(sent)).not.toThrow();
         expect(respond).not.toHaveBeenCalled();
         expect(warn).toHaveBeenCalledTimes(1);
         expect(warn).toHaveBeenCalledWith(IGNORED_LINE);
         const { socket } = connect();
         expect(socket.emit.mock.calls[0][1].requests.map((request) => request.id)).toEqual([id]);
      });
   });

   describe('a body it does not offer', () => {
      it.each([
         ['undefined', undefined],
         ['an array', []],
         ['an empty object', {}],
         ['a numeric session id', { ...BASH, session_id: 1 }],
         ['a tool input that is not an object', { ...BASH, tool_input: 'x' }],
         ['another hook event', { ...BASH, hook_event_name: 'Stop' }],
         ['plan approval', { ...BASH, tool_name: 'ExitPlanMode' }],
         ['a question list that is empty', { ...ASK, tool_input: { questions: [] } }],
         [
            'a question without options',
            { ...ASK, tool_input: { questions: [{ question: 'Q', options: [] }] } },
         ],
      ])('gives no decision at once for %s', (_name, body) => {
         store.receive(body, respond);
         expect(respond).toHaveBeenCalledTimes(1);
         expect(respond).toHaveBeenCalledWith({});
         expect(io.emit).not.toHaveBeenCalled();
      });

      it('gives no decision at once for a tool input nested too deep to send, and offers the next request', () => {
         let nested = {};
         for (let depth = 0; depth < 4000; depth += 1) {
            nested = { next: nested };
         }
         store.receive({ ...BASH, tool_input: nested }, respond);
         expect(respond).toHaveBeenCalledTimes(1);
         expect(respond).toHaveBeenCalledWith({});
         expect(io.emit).not.toHaveBeenCalled();
         store.receive(BASH, vi.fn());
         expect(lastList()).toHaveLength(1);
      });
   });

   describe('a finished call', () => {
      it.each(['PostToolUse', 'PostToolUseFailure'])('%s removes its request', (event) => {
         const open = vi.fn();
         store.receive(BASH, open);
         store.receive({ ...BASH, hook_event_name: event }, respond);
         expect(open).toHaveBeenCalledWith({});
         expect(respond).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });

      it('matches a question by its questions alone, since Claude adds answers', () => {
         const open = vi.fn();
         store.receive(ASK, open);
         store.receive(
            {
               ...ASK,
               hook_event_name: 'PostToolUse',
               tool_input: { ...ASK.tool_input, answers: { 'Which walls?': 'Wood' } },
            },
            respond,
         );
         expect(open).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });

      it('of another session, tool or input removes nothing', () => {
         const open = vi.fn();
         store.receive(BASH, open);
         for (const other of [
            { ...BASH, session_id: 's2' },
            { ...BASH, tool_name: 'Write' },
            { ...BASH, tool_input: { command: 'node b.js' } },
         ]) {
            const done = vi.fn();
            store.receive({ ...other, hook_event_name: 'PostToolUse' }, done);
            expect(done).toHaveBeenCalledWith({});
         }
         expect(open).not.toHaveBeenCalled();
         expect(connect().socket.emit.mock.calls[0][1].requests).toHaveLength(1);
      });

      it('removes one of two equal requests, the oldest', () => {
         const first = vi.fn();
         const second = vi.fn();
         store.receive(BASH, first);
         const firstId = lastList()[0].id;
         store.receive(BASH, second);
         const secondId = lastList()[1].id;
         store.receive({ ...BASH, hook_event_name: 'PostToolUse' }, vi.fn());
         expect(first).toHaveBeenCalledWith({});
         expect(second).not.toHaveBeenCalled();
         expect(firstId).not.toBe(secondId);
         expect(lastList().map((request) => request.id)).toEqual([secondId]);
      });
   });

   describe('when Claude hangs up', () => {
      it('drops the request and does not answer it', () => {
         const drop = store.receive(BASH, respond);
         drop();
         expect(lastList()).toEqual([]);
         expect(respond).not.toHaveBeenCalled();
      });

      it('sends no new list after the request was answered', () => {
         const drop = store.receive(BASH, respond);
         connect().answer({ id: lastList()[0].id, allow: true });
         io.emit.mockClear();
         drop();
         expect(io.emit).not.toHaveBeenCalled();
      });
   });

   describe('a terminal key', () => {
      it.each([
         ['Enter', '\r'],
         ['Esc', '\x1b'],
         ['a digit', '1'],
      ])('%s does nothing while a background request is open', (_name, key) => {
         for (const order of [
            [{ ...BASH, agent_id: 'MOCK_AGENT_A' }, BASH],
            [BASH, { ...BASH, agent_id: 'MOCK_AGENT_A' }],
         ]) {
            const local = createClaudeRequests(io);
            const answers = [vi.fn(), vi.fn()];
            local.receive(order[0], answers[0]);
            local.receive(order[1], answers[1]);
            const ids = lastList().map((request) => request.id);
            io.emit.mockClear();
            local.terminalKey(key);
            expect(io.emit).not.toHaveBeenCalled();
            expect(answers[0]).not.toHaveBeenCalled();
            expect(answers[1]).not.toHaveBeenCalled();
            const fresh = { emit: vi.fn(), on: vi.fn() };
            local.handleConnection(fresh);
            expect(fresh.emit.mock.calls[0][1].requests.map((request) => request.id)).toEqual(ids);
         }
      });

      it.each([
         ['Enter', '\r'],
         ['Esc', '\x1b'],
         ['a digit', '1'],
      ])('%s holds the oldest main-thread permission request and sends the shorter list', (_name, key) => {
         const second = vi.fn();
         store.receive(BASH, respond);
         store.receive({ ...BASH, agent_id: '' }, second);
         const ids = lastList().map((request) => request.id);
         io.emit.mockClear();
         store.terminalKey(key);
         expect(io.emit.mock.calls).toEqual([
            [
               TERMINAL_REQUESTS,
               { requests: [expect.objectContaining({ id: ids[1] })] },
            ],
         ]);
         expect(respond).not.toHaveBeenCalled();
         io.emit.mockClear();
         store.terminalKey(key);
         expect(io.emit).not.toHaveBeenCalled();
         expect(second).not.toHaveBeenCalled();
      });

      it.each(['1', '2', '3', '4'])('digit %s acts', (key) => {
         store.receive(BASH, respond);
         io.emit.mockClear();
         store.terminalKey(key);
         expect(lastList()).toEqual([]);
      });

      it.each(['0', '5', '6', '7', '8', '9'])('digit %s does nothing', (key) => {
         store.receive(BASH, respond);
         io.emit.mockClear();
         store.terminalKey(key);
         expect(io.emit).not.toHaveBeenCalled();
      });
   });

   it('clear answers every open request with no decision', () => {
      const second = vi.fn();
      store.receive(BASH, respond);
      store.receive(ASK, second);
      io.emit.mockClear();
      store.clear();
      expect(respond).toHaveBeenCalledWith({});
      expect(second).toHaveBeenCalledWith({});
      expect(io.emit.mock.calls).toEqual([[TERMINAL_REQUESTS, { requests: [] }]]);
      store.clear();
      expect(io.emit).toHaveBeenCalledTimes(1);
   });

   /**
    * Read the commands of the last list the store broadcast.
    * @returns {string[]} The command of each request, in list order.
    */
   function commands() {
      return lastList().map((request) => request.input.command);
   }

   /**
    * Allow the only open request with a button, which keeps a tombstone of its call.
    * @param {{ answer: (payload: unknown) => void }} client - The connected client that answers.
    * @returns {void}
    */
   function allowFirst(client) {
      client.answer({ id: lastList()[0].id, allow: true });
   }

   /**
    * Make `Date.now` return the value of a holder, so a test moves the store's clock by assigning it.
    * @returns {{ now: number }} The holder; its `now` starts at 0.
    */
   function pinClock() {
      /** @type {{ now: number }} The value Date.now returns. */
      const clock = { now: 0 };
      vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
      return clock;
   }

   describe('terminal keys', () => {
      it('keeps a two-question request and a multi-select request through Enter and digits; ' +
         'the finish removes it', () => {
         const a = vi.fn();
         const b = vi.fn();
         store.receive(ASK, a);
         store.receive({ ...ASK, tool_input: { questions: [LIGHTS] } }, b);
         for (const key of ['1', '\r', '2', '3', '\r']) {
            store.terminalKey(key);
         }
         expect(lastList()).toHaveLength(2);
         expect(a).not.toHaveBeenCalled();
         store.receive(
            finished({ ...ASK, tool_input: { questions: [WALLS, LIGHTS], answers: { 'Which walls?': 'Stone' } } }),
            vi.fn(),
         );
         expect(a).toHaveBeenCalledWith({});
         expect(b).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
      });

      it.each(['\x1b[A', 'ab', '\r\r', '12', ''])('does nothing on %j', (key) => {
         store.receive(bash('node a.js'), vi.fn());
         store.receive(bash('node b.js'), vi.fn());
         io.emit.mockClear();
         store.terminalKey(key);
         expect(io.emit).not.toHaveBeenCalled();
      });

      it('does nothing with an empty list or a question first in the list', () => {
         store.terminalKey('\r');
         expect(io.emit).not.toHaveBeenCalled();
         store.receive(ASK, vi.fn());
         store.receive(BASH, vi.fn());
         io.emit.mockClear();
         store.terminalKey('\r');
         expect(io.emit).not.toHaveBeenCalled();
         expect(connect().socket.emit.mock.calls[0][1].requests.map((request) => request.kind)).toEqual([
            'question',
            'permission',
         ]);
      });

      it.each(['PostToolUse', 'PostToolUseFailure'])(
         'leaves the next request while one is held, and moves it after the held one finishes (%s)',
         (event) => {
            const a = vi.fn();
            store.receive(bash('node a.js'), a);
            store.receive(bash('node b.js'), vi.fn());
            store.terminalKey('\r');
            store.terminalKey('\r');
            expect(commands()).toEqual(['node b.js']);
            store.receive(finished(bash('node a.js'), event), vi.fn());
            expect(a).toHaveBeenCalledWith({});
            store.terminalKey('\r');
            expect(lastList()).toEqual([]);
         },
      );

      it('leaves the next request while one is held, and moves it after the held one hangs up', () => {
         const a = vi.fn();
         const dropA = store.receive(bash('node a.js'), a);
         store.receive(bash('node b.js'), vi.fn());
         store.terminalKey('\r');
         store.terminalKey('\r');
         expect(commands()).toEqual(['node b.js']);
         dropA();
         expect(a).not.toHaveBeenCalled();
         store.terminalKey('\r');
         expect(lastList()).toEqual([]);
      });
   });

   describe('held entries', () => {
      it('a finish answers a held entry with no decision and consumes it, leaving an equal open request', () => {
         const a = vi.fn();
         const b = vi.fn();
         store.receive(bash('node a.js'), a);
         store.terminalKey('\r');
         store.receive(bash('node a.js'), b);
         store.receive(finished(bash('node a.js')), vi.fn());
         expect(a).toHaveBeenCalledWith({});
         expect(b).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
      });

      it('a hang-up of a held entry leaves no tombstone, so a later equal finish removes the open request', () => {
         const dropA = store.receive(bash('node a.js'), vi.fn());
         store.terminalKey('\r');
         dropA();
         const b = vi.fn();
         store.receive(bash('node a.js'), b);
         store.receive(finished(bash('node a.js')), vi.fn());
         expect(b).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });

      it('a hang-up at or after 590 s leaves a tombstone, and one at 589,999 ms does not', () => {
         const clock = pinClock();
         const dropA = store.receive(bash('node a.js'), vi.fn());
         store.terminalKey('\r');
         clock.now = 590_000;
         dropA();
         store.receive(bash('node a.js'), vi.fn());
         store.receive(finished(bash('node a.js')), vi.fn());
         expect(lastList()).toHaveLength(1);
         store.receive(finished(bash('node a.js')), vi.fn());
         expect(lastList()).toEqual([]);

         clock.now = 0;
         const dropC = store.receive(bash('node c.js'), vi.fn());
         store.terminalKey('\r');
         clock.now = 589_999;
         dropC();
         store.receive(bash('node c.js'), vi.fn());
         store.receive(finished(bash('node c.js')), vi.fn());
         expect(lastList()).toEqual([]);
      });
   });

   describe('finish consumption order', () => {
      it('consumes a matching held entry before a tombstone', () => {
         const client = connect();
         store.receive(BASH, vi.fn());
         allowFirst(client);
         const b = vi.fn();
         store.receive(BASH, b);
         store.terminalKey('\r');
         const c = vi.fn();
         store.receive(BASH, c);
         store.receive(finished(BASH), vi.fn());
         expect(b).toHaveBeenCalledWith({});
         expect(lastList()).toHaveLength(1);
         store.receive(finished(BASH), vi.fn());
         expect(c).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
         store.receive(finished(BASH), vi.fn());
         expect(c).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });

      it('consumes a tombstone before an open request', () => {
         const client = connect();
         store.receive(BASH, vi.fn());
         allowFirst(client);
         const c = vi.fn();
         store.receive(BASH, c);
         store.receive(finished(BASH), vi.fn());
         expect(c).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
         store.receive(finished(BASH), vi.fn());
         expect(lastList()).toEqual([]);
      });

      it('consumes an open request when it is the only match', () => {
         const c = vi.fn();
         store.receive(BASH, c);
         store.receive(finished(BASH), vi.fn());
         expect(c).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });

      it('keeps the second of two equal requests when the first was allowed by button and one finish arrives', () => {
         store.receive(BASH, vi.fn());
         const firstId = lastList()[0].id;
         const b = vi.fn();
         store.receive(BASH, b);
         connect().answer({ id: firstId, allow: true });
         store.receive(finished(BASH), vi.fn());
         expect(b).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
         store.receive(finished(BASH), vi.fn());
         expect(b).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });
   });

   describe('tombstones and clear', () => {
      it('keeps at most 16 tombstones, dropping the oldest', () => {
         const client = connect();
         for (let index = 0; index < 17; index += 1) {
            store.receive(bash(`node ${index}.js`), vi.fn());
            allowFirst(client);
         }
         store.receive(bash('node 0.js'), vi.fn());
         store.receive(finished(bash('node 0.js')), vi.fn());
         expect(lastList()).toEqual([]);
         store.receive(bash('node 1.js'), vi.fn());
         store.receive(finished(bash('node 1.js')), vi.fn());
         expect(lastList()).toHaveLength(1);
      });

      it('adds no tombstone when an open request hangs up', () => {
         const dropA = store.receive(BASH, vi.fn());
         dropA();
         store.receive(BASH, vi.fn());
         store.receive(finished(BASH), vi.fn());
         expect(lastList()).toEqual([]);
      });

      it('adds no tombstone for a button Deny', () => {
         store.receive(BASH, vi.fn());
         connect().answer({ id: lastList()[0].id, allow: false });
         store.receive(BASH, vi.fn());
         store.receive(finished(BASH), vi.fn());
         expect(lastList()).toEqual([]);
      });

      it('clear answers the open and held entries with no decision and empties every list', () => {
         const client = connect();
         const a = vi.fn();
         store.receive(bash('node a.js'), a);
         store.terminalKey('\r');
         const c = vi.fn();
         store.receive(bash('node c.js'), c);
         allowFirst(client);
         const b = vi.fn();
         store.receive(bash('node b.js'), b);
         store.clear();
         expect(a).toHaveBeenCalledWith({});
         expect(b).toHaveBeenCalledWith({});
         expect(c).toHaveBeenCalledTimes(1);
         expect(lastList()).toEqual([]);
         store.receive(bash('node c.js'), vi.fn());
         store.receive(finished(bash('node c.js')), vi.fn());
         expect(lastList()).toEqual([]);
      });
   });

   describe('review focus', () => {
      it('a drop after the store answered a held entry adds no tombstone, even after 600 s', () => {
         const clock = pinClock();
         const a = vi.fn();
         const dropA = store.receive(BASH, a);
         store.terminalKey('\r');
         clock.now = 600_000;
         store.receive(finished(BASH), vi.fn());
         expect(a).toHaveBeenCalledWith({});
         dropA();
         store.receive(BASH, vi.fn());
         store.receive(finished(BASH), vi.fn());
         expect(lastList()).toEqual([]);
      });

      it('a late button answer to a held request sends nothing and adds no tombstone', () => {
         const a = vi.fn();
         store.receive(BASH, a);
         const id = lastList()[0].id;
         store.terminalKey('\r');
         connect().answer({ id, allow: true });
         expect(a).not.toHaveBeenCalled();
         expect(warn).not.toHaveBeenCalled();
         store.receive(finished(BASH), vi.fn());
         expect(a).toHaveBeenCalledWith({});
         store.receive(BASH, vi.fn());
         store.receive(finished(BASH), vi.fn());
         expect(lastList()).toEqual([]);
      });

      it('a drop after clear does nothing', () => {
         const dropA2 = store.receive(bash('node a2.js'), vi.fn());
         store.terminalKey('\r');
         const dropA = store.receive(bash('node a.js'), vi.fn());
         store.clear();
         io.emit.mockClear();
         expect(() => {
            dropA();
            dropA2();
         }).not.toThrow();
         expect(io.emit).not.toHaveBeenCalled();
      });

      it('a question answered by button leaves a tombstone its finish consumes', () => {
         store.receive(ASK, vi.fn());
         connect().answer({ id: lastList()[0].id, picks: [[0], [1]] });
         const q2 = vi.fn();
         store.receive(ASK, q2);
         store.receive(
            finished({ ...ASK, tool_input: { questions: [WALLS, LIGHTS], answers: { MOCK: 'x' } } }),
            vi.fn(),
         );
         expect(q2).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
         store.receive(
            finished({ ...ASK, tool_input: { questions: [WALLS, LIGHTS], answers: { MOCK: 'x' } } }),
            vi.fn(),
         );
         expect(q2).toHaveBeenCalledWith({});
         expect(lastList()).toEqual([]);
      });
   });

   describe('plan approval', () => {
      it('answers an ExitPlanMode request with no decision at once and offers nothing', () => {
         const b = vi.fn();
         store.receive(BASH, b);
         io.emit.mockClear();
         const p = vi.fn();
         store.receive(
            {
               hook_event_name: 'PermissionRequest',
               session_id: 's1',
               tool_name: 'ExitPlanMode',
               tool_input: { plan: 'MOCK_PLAN' },
            },
            p,
         );
         expect(p).toHaveBeenCalledTimes(1);
         expect(p).toHaveBeenCalledWith({});
         expect(io.emit).not.toHaveBeenCalled();
         store.terminalKey('\r');
         expect(lastList()).toEqual([]);
         expect(b).not.toHaveBeenCalled();
      });
   });

   describe('call ids', () => {
      it('matches a finish by content alone, whatever its tool_use_id', () => {
         const a = vi.fn();
         const b = vi.fn();
         store.receive(BASH, a);
         store.receive(BASH, b);
         store.receive(finished({ ...BASH, tool_use_id: 'toolu_MOCK_B' }), vi.fn());
         expect(a).toHaveBeenCalledWith({});
         expect(b).not.toHaveBeenCalled();
         expect(lastList()).toHaveLength(1);
      });
   });

   describe('sweep', () => {
      it.each(['SessionEnd'])("%s removes only its session's open requests, held entries and tombstones", (event) => {
         const client = connect();
         const a = vi.fn();
         store.receive(bash('node a.js'), a);
         store.terminalKey('\r');
         store.receive(bash('node c.js'), vi.fn());
         allowFirst(client);
         const b = vi.fn();
         store.receive(bash('node b.js'), b);
         const d = vi.fn();
         store.receive({ ...bash('node d.js'), session_id: 's2' }, d);
         const hook = vi.fn();
         store.receive({ hook_event_name: event, session_id: 's1' }, hook);
         expect(hook).toHaveBeenCalledWith({});
         expect(a).toHaveBeenCalledWith({});
         expect(b).toHaveBeenCalledWith({});
         expect(d).not.toHaveBeenCalled();
         expect(commands()).toEqual(['node d.js']);
         store.receive(bash('node c.js'), vi.fn());
         store.receive(finished(bash('node c.js')), vi.fn());
         expect(commands()).toEqual(['node d.js']);
      });

      it.each(['SessionEnd'])('%s answers a body with no or a non-string session_id and removes nothing', (event) => {
         const a = vi.fn();
         store.receive(BASH, a);
         const ids = lastList().map((request) => request.id);
         io.emit.mockClear();
         for (const body of [
            { hook_event_name: event },
            {
               hook_event_name: event,
               session_id: 5,
            },
         ]) {
            const hook = vi.fn();
            store.receive(body, hook);
            expect(hook).toHaveBeenCalledWith({});
         }
         expect(io.emit).not.toHaveBeenCalled();
         expect(a).not.toHaveBeenCalled();
         expect(connect().socket.emit.mock.calls[0][1].requests.map((request) => request.id)).toEqual(ids);
      });
   });
});
