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
});
