/**
 * The store of the questions and permission requests that Claude's hooks post to the sidecar. The sidecar decides for
 * every browser which requests the panel shows: a button answer is sent to Claude, a terminal key that answers the
 * oldest permission request moves it to a held list and keeps its hook connection open until Claude posts the finish
 * (allowed) or hangs up (denied), and a finish of a call a button already answered is consumed by a tombstone. Every
 * answer the store sends on its own is `{}`, so it never gives Claude a decision; every doubtful case leaves a stale
 * panel, whose late button answer Claude ignores, rather than hiding a prompt Claude still shows.
 */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Server, Socket } from 'socket.io';
import { TERMINAL_ANSWER, TERMINAL_REQUESTS } from '../shared/protocol.js';
import { schemaProcessProblem } from '../shared/schemaValidate.js';
import { PERMISSION_HOOK_TIMEOUT_SECONDS, SWEEP_EVENTS } from './mcpWiring.ts';

// The most tombstones kept; adding one past it drops the oldest.
export const HIDDEN_MAX: number = 16;

// The one line logged for an answer that does not fit the open request; it carries no payload text.
const ANSWER_IGNORED_LINE: string =
   'Wiretap sidecar | terminal answer ignored: the payload does not fit the open request';

// The message Claude receives when the GM denies a permission request.
const DENY_MESSAGE: string = 'The GM denied this in the Wiretap tab.';

// The tool whose permission request asks the GM to choose among options.
const QUESTION_TOOL: string = 'AskUserQuestion';

// The tool whose permission request approves a plan; that approval stays in the terminal.
const PLAN_TOOL: string = 'ExitPlanMode';

// The hook events that report the end of a tool call.
const FINISHED_EVENTS: ReadonlySet<string> = new Set(['PostToolUse', 'PostToolUseFailure']);

// The terminal inputs other than a digit that answer Claude's permission dialog: Enter (yes) and Esc (no).
const ANSWER_KEYS: ReadonlySet<string> = new Set(['\r', '\x1b']);

// A digit that picks one of the four options of Claude's permission dialog (measured with Claude Code 2.1.353).
const DIGIT_KEY: RegExp = /^[1-4]$/;

// How much earlier than Claude's hook timeout a held hang-up already counts as that timeout: the post reaches the store
// after Claude starts its timer, so the age the store measures at Claude's timeout falls a little short of it.
const HOOK_TIMEOUT_MARGIN_MS: number = 10_000;

/** One option of a question, as offered to the clients. */
interface ClaudeOption {
   /** The text of the option. */
   label: string;
   /** Claude's description of the option; '' when Claude gave none. */
   description: string;
}

/** One question of an AskUserQuestion request, as offered to the clients. */
interface ClaudeQuestion {
   /** The question text; it also keys the answer Claude receives. */
   question: string;
   /** Whether more than one option may be picked. */
   multiSelect: boolean;
   /** The options, in Claude's order. */
   options: ClaudeOption[];
}

/** One open request, as offered to the clients. */
type ClaudeRequest =
   | { id: string; kind: 'question'; questions: ClaudeQuestion[] }
   | { id: string; kind: 'permission'; toolName: string; input: Record<string, unknown> };

/** A call as the store matches it: a finished call, or the marker of a call a button answered. */
interface Tombstone {
   /** The `session_id` of the hook body. */
   sessionId: string;
   /** The `tool_name` of the hook body. */
   toolName: string;
   /** The `tool_input` of the hook body, exactly as received. */
   toolInput: Record<string, unknown>;
   /** The `tool_use_id` of the hook body, when it is a non-empty string. */
   toolUseId?: string;
}

/** An open or held request with what the store keeps to answer it and to match the end of its call. */
interface OpenRequest {
   /** The request as the clients see it. */
   request: ClaudeRequest;
   /** The `session_id` of the hook body. */
   sessionId: string;
   /** The `tool_name` of the hook body. */
   toolName: string;
   /** The `tool_input` of the hook body, exactly as received. */
   toolInput: Record<string, unknown>;
   /** The `tool_use_id` of the hook body, when it is a non-empty string. */
   toolUseId?: string;
   /**
    * `Date.now()` when the post reached the store; a held hang-up within `HOOK_TIMEOUT_MARGIN_MS` of Claude's hook
    * timeout at this age counts as that timeout.
    */
   receivedAt: number;
   /**
    * Whether the body carries a non-empty string `agent_id`: the request of a background subagent, which Claude answers
    * with no dialog in the terminal. Kept in the store only, never sent to the clients.
    */
   background: boolean;
   /** Sends the hook's answer; called at most once. */
   respond: (answer: object) => void;
}

/** The store of the questions and permission requests Claude's hooks post. */
export interface ClaudeRequests {
   /** Take one hook body; respond is called at most once. The returned function drops the request: Claude hung up. */
   receive: (body: unknown, respond: (answer: object) => void) => () => void;
   /** Send the open requests to a new socket and listen for its answers. */
   handleConnection: (socket: Socket) => void;
   /**
    * Take one terminal input. Enter, Esc or one digit while the oldest open request is a permission request and no
    * request is held moves that request to the held list and sends the new list; Claude is sent nothing, and the held
    * hook connection stays open until Claude posts the finish or hangs up. Any other input does nothing, and so does
    * every input while a background subagent's request is open, since a key then cannot be tied to a dialog.
    */
   terminalKey: (data: string) => void;
   /** Answer every open and held request with no decision and forget every tombstone; called when the terminal ends. */
   clear: () => void;
}

/**
 * Report whether a value is a non-null, non-array object.
 * @param {unknown} value - The value to judge.
 * @returns {boolean} True for a plain-shaped object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
   return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read the questions of an AskUserQuestion input. The input must hold a non-empty `questions` array of objects with a
 * string `question` and a non-empty `options` array of objects with a string `label`.
 * @param {Record<string, unknown>} input - The `tool_input` of the hook body.
 * @returns {ClaudeQuestion[] | undefined} The questions as offered to the clients, or undefined when the input does not
 *          have that shape.
 */
function readQuestions(input: Record<string, unknown>): ClaudeQuestion[] | undefined {
   // The raw questions value.
   const raw: unknown = input.questions;
   if (!Array.isArray(raw) || raw.length === 0) {
      return undefined;
   }
   // The questions read so far.
   const questions: ClaudeQuestion[] = [];
   for (const entry of raw as unknown[]) {
      if (!isRecord(entry) || typeof entry.question !== 'string' || !Array.isArray(entry.options)) {
         return undefined;
      }
      if (entry.options.length === 0) {
         return undefined;
      }
      // The options of this question.
      const options: ClaudeOption[] = [];
      for (const option of entry.options as unknown[]) {
         if (!isRecord(option) || typeof option.label !== 'string') {
            return undefined;
         }
         options.push({
            label: option.label,
            description: typeof option.description === 'string' ? option.description : '',
         });
      }
      questions.push({
         question: entry.question,
         multiSelect: entry.multiSelect === true,
         options,
      });
   }
   return questions;
}

/**
 * Report whether a `picks` value fits a question list: one entry per question, each a non-empty array of distinct
 * in-range integers, of length 1 unless the question is multiple choice.
 * @param {unknown} picks - The `picks` of an answer.
 * @param {ClaudeQuestion[]} questions - The questions of the open request.
 * @returns {boolean} True when the picks fit.
 */
function picksFit(picks: unknown, questions: ClaudeQuestion[]): picks is number[][] {
   if (!Array.isArray(picks) || picks.length !== questions.length) {
      return false;
   }
   return questions.every((question: ClaudeQuestion, index: number): boolean => {
      // The picks of this question.
      const chosen: unknown = (picks as unknown[])[index];
      if (!Array.isArray(chosen) || chosen.length === 0 || (chosen.length > 1 && !question.multiSelect)) {
         return false;
      }
      return (
         new Set(chosen).size === chosen.length &&
         chosen.every(
            (pick: unknown): boolean =>
               Number.isInteger(pick) && (pick as number) >= 0 && (pick as number) < question.options.length,
         )
      );
   });
}

/**
 * Build the hook output that carries a permission decision.
 * @param {object} decision - The decision: `{ behavior: 'allow', updatedInput? }` or `{ behavior: 'deny', message }`.
 * @returns {object} The hook output.
 */
function decisionOutput(decision: object): object {
   return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } };
}

/**
 * Create the store. Each hook body that asks for a decision is offered to every connected client in `open`; the first
 * button answer is returned to Claude, the request is removed and, for an allow or a question answer, a tombstone of
 * the call is kept for its finish to consume. A terminal key moves the oldest open permission request to `held` (see
 * `terminalKey`), whose finish or hang-up later removes it. A finish consumes one entry, from the first list that has a
 * match: `held`, then `tombstones`, then `open`. A `SWEEP_EVENTS` post removes every entry of its session. Processes
 * on this machine are trusted to post (`wiretap:wiretap-sidecar` boundary); a posted body and a client answer are
 * checked before use. Every path that answers an entry removes it from its list first, so the drop its closing response
 * triggers finds nothing.
 * @param {Pick<Server, 'emit'>} io - The Socket.IO server that broadcasts the list of open requests.
 * @returns {ClaudeRequests} The store.
 */
export function createClaudeRequests(io: Pick<Server, 'emit'>): ClaudeRequests {
   // The requests shown on the panel, oldest first.
   let open: OpenRequest[] = [];
   // The permission requests answered in the terminal whose hook connection stays open, oldest first; never broadcast.
   // The key gate keeps it at one entry at most.
   let held: OpenRequest[] = [];
   // The markers of calls a button answered, oldest first, at most HIDDEN_MAX; never broadcast.
   let tombstones: Tombstone[] = [];

   /**
    * Send the open requests to every client.
    * @returns {void}
    */
   function broadcast(): void {
      io.emit(TERMINAL_REQUESTS, { requests: open.map((entry: OpenRequest): ClaudeRequest => entry.request) });
   }

   /**
    * Remove one open request and send the new list.
    * @param {OpenRequest} entry - The request to remove.
    * @returns {void}
    */
   function remove(entry: OpenRequest): void {
      open = open.filter((candidate: OpenRequest): boolean => candidate !== entry);
      broadcast();
   }

   /**
    * Keep a tombstone of a call, dropping the oldest first when HIDDEN_MAX are already kept.
    * @param {Tombstone} call - The call; only its matching fields are copied.
    * @returns {void}
    */
   function addTombstone(call: Tombstone): void {
      if (tombstones.length >= HIDDEN_MAX) {
         tombstones = tombstones.slice(tombstones.length - HIDDEN_MAX + 1);
      }
      // The marker kept for the call's finish.
      const stone: Tombstone = {
         sessionId: call.sessionId,
         toolName: call.toolName,
         toolInput: call.toolInput,
      };
      if (call.toolUseId !== undefined) {
         stone.toolUseId = call.toolUseId;
      }
      tombstones.push(stone);
   }

   /**
    * Report whether a call is the call of a stored entry. The call is matched by content because a permission request
    * carries no call id (measured with Claude Code 2.1.353), so two equal calls cannot be told apart; for
    * AskUserQuestion only the questions are compared, since Claude adds the answers to the input of the finished call.
    * @param {Tombstone} entry - The stored entry: an open or held request, or a tombstone.
    * @param {Tombstone} call - The finished call.
    * @returns {boolean} True when it is the same call.
    */
   function sameCall(entry: Tombstone, call: Tombstone): boolean {
      if (entry.sessionId !== call.sessionId || entry.toolName !== call.toolName) {
         return false;
      }
      return call.toolName === QUESTION_TOOL
         ? isDeepStrictEqual(entry.toolInput.questions, call.toolInput.questions)
         : isDeepStrictEqual(entry.toolInput, call.toolInput);
   }

   /**
    * Consume the one entry a finished call ends: the oldest match in `held` (answered `{}`, which closes its
    * connection), else in `tombstones`, else in `open` (answered `{}` and the new list sent).
    * @param {Tombstone} call - The finished call.
    * @returns {void}
    */
   function finish(call: Tombstone): void {
      // The held request of the call, allowed in the terminal.
      const heldEntry: OpenRequest | undefined = held.find((entry: OpenRequest): boolean => sameCall(entry, call));
      if (heldEntry !== undefined) {
         held = held.filter((candidate: OpenRequest): boolean => candidate !== heldEntry);
         heldEntry.respond({});
         return;
      }
      // The marker of the call, answered by a button.
      const stone: Tombstone | undefined = tombstones.find((entry: Tombstone): boolean => sameCall(entry, call));
      if (stone !== undefined) {
         tombstones = tombstones.filter((candidate: Tombstone): boolean => candidate !== stone);
         return;
      }
      // The open request of the call, answered in the terminal without a key the store acts on.
      const openEntry: OpenRequest | undefined = open.find((entry: OpenRequest): boolean => sameCall(entry, call));
      if (openEntry !== undefined) {
         remove(openEntry);
         openEntry.respond({});
      }
   }

   /**
    * Remove every open request, held request and tombstone of a session, answer each removed request `{}`, and send
    * the new list once when an open request was removed.
    * @param {string} sessionId - The `session_id` of the sweep post.
    * @returns {void}
    */
   function sweep(sessionId: string): void {
      /**
       * Report whether an entry belongs to another session.
       * @param {Tombstone} entry - The entry.
       * @returns {boolean} True when the sweep keeps it.
       */
      const kept = (entry: Tombstone): boolean => entry.sessionId !== sessionId;
      // The requests of the session, answered below.
      const removedOpen: OpenRequest[] = open.filter((entry: OpenRequest): boolean => !kept(entry));
      // The held requests of the session, answered below.
      const removedHeld: OpenRequest[] = held.filter((entry: OpenRequest): boolean => !kept(entry));
      open = open.filter(kept);
      held = held.filter(kept);
      tombstones = tombstones.filter(kept);
      if (removedOpen.length > 0) {
         broadcast();
      }
      for (const entry of [...removedOpen, ...removedHeld]) {
         entry.respond({});
      }
   }

   /**
    * Answer one open request with the decision the answer payload carries, when the payload fits it.
    * @param {unknown} payload - The answer a client sent.
    * @returns {void}
    */
   function answer(payload: unknown): void {
      if (!isRecord(payload) || typeof payload.id !== 'string') {
         console.warn(ANSWER_IGNORED_LINE);
         return;
      }
      // The open request the answer names; a late answer of a second client, or an answer to a request a terminal key
      // moved to `held`, finds none and is ignored silently: Claude already took the first answer.
      const entry: OpenRequest | undefined = open.find(
         (candidate: OpenRequest): boolean => candidate.request.id === payload.id,
      );
      if (entry === undefined) {
         return;
      }
      // The hook output to send, once the payload is known to fit.
      let output: object;
      // Whether the answer lets the call run, so its finish will come and a tombstone must consume it.
      let runs: boolean;
      if (entry.request.kind === 'question') {
         // The questions of the open request.
         const questions: ClaudeQuestion[] = entry.request.questions;
         if (!picksFit(payload.picks, questions)) {
            console.warn(ANSWER_IGNORED_LINE);
            return;
         }
         // The labels of the picks, keyed by the question text.
         const answers: Record<string, string> = {};
         questions.forEach((question: ClaudeQuestion, index: number): void => {
            answers[question.question] = (payload.picks as number[][])[index]
               .map((pick: number): string => question.options[pick].label)
               .join(', ');
         });
         output = decisionOutput({ behavior: 'allow', updatedInput: { ...entry.toolInput, answers } });
         runs = true;
      } else {
         if (typeof payload.allow !== 'boolean') {
            console.warn(ANSWER_IGNORED_LINE);
            return;
         }
         output = decisionOutput(payload.allow ? { behavior: 'allow' } : { behavior: 'deny', message: DENY_MESSAGE });
         // A call denied by a hook posts no finish (measured with Claude Code 2.1.353), so a deny keeps no tombstone.
         runs = payload.allow;
      }
      remove(entry);
      entry.respond(output);
      if (runs) {
         addTombstone(entry);
      }
   }

   return {
      receive(body: unknown, respond: (answer: object) => void): () => void {
         if (!isRecord(body)) {
            respond({});
            return () => undefined;
         }
         if (SWEEP_EVENTS.includes(body.hook_event_name as string)) {
            if (typeof body.session_id === 'string') {
               sweep(body.session_id);
            }
            respond({});
            return () => undefined;
         }
         if (
            typeof body.session_id !== 'string' ||
            typeof body.tool_name !== 'string' ||
            !isRecord(body.tool_input) ||
            // A tool input nested too deep for Socket.IO to serialize would make every later broadcast throw; the walk
            // is bounded by SCHEMA_PROCESS_DEPTH_MAX, so it does not recurse over the untrusted depth.
            schemaProcessProblem(body.tool_input) !== null
         ) {
            respond({});
            return () => undefined;
         }
         // The checked parts of the body.
         const sessionId: string = body.session_id;
         const toolName: string = body.tool_name;
         const toolInput: Record<string, unknown> = body.tool_input;
         // The call id of the body; absent unless it is a non-empty string.
         const toolUseId: string | undefined =
            typeof body.tool_use_id === 'string' && body.tool_use_id !== '' ? body.tool_use_id : undefined;
         if (FINISHED_EVENTS.has(body.hook_event_name as string)) {
            // The finished call.
            const call: Tombstone = {
               sessionId,
               toolName,
               toolInput,
            };
            if (toolUseId !== undefined) {
               call.toolUseId = toolUseId;
            }
            finish(call);
            respond({});
            return () => undefined;
         }
         if (body.hook_event_name !== 'PermissionRequest' || toolName === PLAN_TOOL) {
            respond({});
            return () => undefined;
         }
         // The request to store.
         let request: ClaudeRequest;
         if (toolName === QUESTION_TOOL) {
            // The questions of the body, when they have the expected shape.
            const questions: ClaudeQuestion[] | undefined = readQuestions(toolInput);
            if (questions === undefined) {
               respond({});
               return () => undefined;
            }
            request = { id: randomUUID(), kind: 'question', questions };
         } else {
            request = { id: randomUUID(), kind: 'permission', toolName, input: toolInput };
         }
         // The stored request.
         const entry: OpenRequest = {
            request,
            sessionId,
            toolName,
            toolInput,
            receivedAt: Date.now(),
            background: typeof body.agent_id === 'string' && body.agent_id !== '',
            respond,
         };
         if (toolUseId !== undefined) {
            entry.toolUseId = toolUseId;
         }
         open.push(entry);
         broadcast();
         return (): void => {
            if (open.includes(entry)) {
               remove(entry);
               return;
            }
            if (!held.includes(entry)) {
               return;
            }
            held = held.filter((candidate: OpenRequest): boolean => candidate !== entry);
            // A hang-up at or after Claude's hook timeout (less the margin) is not a deny: the call may still run and
            // post its finish, so a tombstone keeps that finish from consuming an equal open request. A hang-up before
            // it is a terminal deny, which posts no finish, so it leaves nothing that could swallow a later equal
            // finish.
            if (Date.now() - entry.receivedAt >= PERMISSION_HOOK_TIMEOUT_SECONDS * 1000 - HOOK_TIMEOUT_MARGIN_MS) {
               addTombstone(entry);
            }
         };
      },

      handleConnection(socket: Socket): void {
         socket.emit(TERMINAL_REQUESTS, { requests: open.map((entry: OpenRequest): ClaudeRequest => entry.request) });
         socket.on(TERMINAL_ANSWER, answer);
      },

      terminalKey(data: string): void {
         if ((!ANSWER_KEYS.has(data) && !DIGIT_KEY.test(data)) || held.length > 0) {
            return;
         }
         // A background subagent's request has no dialog, so while one is open a key may answer nothing the panel
         // shows; holding a request then could hide a prompt Claude still shows.
         if (open.some((entry: OpenRequest): boolean => entry.background)) {
            return;
         }
         // The request whose dialog Claude shows; only the oldest, since Claude shows one dialog at a time.
         const first: OpenRequest | undefined = open[0];
         if (first === undefined || first.request.kind !== 'permission') {
            return;
         }
         open = open.slice(1);
         held.push(first);
         broadcast();
      },

      clear(): void {
         // Whether the panel showed anything, so the empty list must be sent.
         const hadOpen: boolean = open.length > 0;
         // The requests being answered with no decision.
         const closing: OpenRequest[] = [...open, ...held];
         open = [];
         held = [];
         tombstones = [];
         if (hadOpen) {
            broadcast();
         }
         for (const entry of closing) {
            entry.respond({});
         }
      },
   };
}
