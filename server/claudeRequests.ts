import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Server, Socket } from 'socket.io';
import { TERMINAL_ANSWER, TERMINAL_REQUESTS } from '../shared/protocol.js';
import { schemaProcessProblem } from '../shared/schemaValidate.js';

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

/** An open request with what the store keeps to answer it and to match the end of its call. */
interface OpenRequest {
   /** The request as the clients see it. */
   request: ClaudeRequest;
   /** The `session_id` of the hook body. */
   sessionId: string;
   /** The `tool_name` of the hook body. */
   toolName: string;
   /** The `tool_input` of the hook body, exactly as received. */
   toolInput: Record<string, unknown>;
   /** Sends the hook's answer; called at most once. */
   respond: (answer: object) => void;
}

/** The store of the questions and permission requests Claude's hooks post. */
export interface ClaudeRequests {
   /** Take one hook body; respond is called at most once. The returned function drops the request: Claude hung up. */
   receive: (body: unknown, respond: (answer: object) => void) => () => void;
   /** Send the open requests to a new socket and listen for its answers. */
   handleConnection: (socket: Socket) => void;
   /** Answer every open request with no decision; called when the terminal ends. */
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
 * Create the store of open requests. Each hook body that asks for a decision is offered to every connected client; the
 * first answer is returned to Claude and the request is removed. Processes on this machine are trusted to post
 * (`wiretap:wiretap-sidecar` boundary); a posted body and a client answer are checked before use.
 * @param {Pick<Server, 'emit'>} io - The Socket.IO server that broadcasts the list of open requests.
 * @returns {ClaudeRequests} The store.
 */
export function createClaudeRequests(io: Pick<Server, 'emit'>): ClaudeRequests {
   // The open requests, oldest first.
   let open: OpenRequest[] = [];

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
    * Report whether a finished call is the call of an open request. The call is matched by content because a
    * permission request carries no call id; for AskUserQuestion only the questions are compared, since Claude adds the
    * answers to the input of the finished call.
    * @param {OpenRequest} entry - The open request.
    * @param {string} sessionId - The `session_id` of the finished call.
    * @param {string} toolName - The `tool_name` of the finished call.
    * @param {Record<string, unknown>} toolInput - The `tool_input` of the finished call.
    * @returns {boolean} True when it is the same call.
    */
   function sameCall(
      entry: OpenRequest,
      sessionId: string,
      toolName: string,
      toolInput: Record<string, unknown>,
   ): boolean {
      if (entry.sessionId !== sessionId || entry.toolName !== toolName) {
         return false;
      }
      return toolName === QUESTION_TOOL
         ? isDeepStrictEqual(entry.toolInput.questions, toolInput.questions)
         : isDeepStrictEqual(entry.toolInput, toolInput);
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
      // The open request the answer names; a late answer of a second client finds none and is ignored silently.
      const entry: OpenRequest | undefined = open.find(
         (candidate: OpenRequest): boolean => candidate.request.id === payload.id,
      );
      if (entry === undefined) {
         return;
      }
      // The hook output to send, once the payload is known to fit.
      let output: object;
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
      } else {
         if (typeof payload.allow !== 'boolean') {
            console.warn(ANSWER_IGNORED_LINE);
            return;
         }
         output = decisionOutput(payload.allow ? { behavior: 'allow' } : { behavior: 'deny', message: DENY_MESSAGE });
      }
      remove(entry);
      entry.respond(output);
   }

   return {
      receive(body: unknown, respond: (answer: object) => void): () => void {
         if (
            !isRecord(body) ||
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
         if (FINISHED_EVENTS.has(body.hook_event_name as string)) {
            // The oldest open request of the finished call.
            const finished: OpenRequest | undefined = open.find((entry: OpenRequest): boolean =>
               sameCall(entry, sessionId, toolName, toolInput),
            );
            if (finished !== undefined) {
               remove(finished);
               finished.respond({});
            }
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
         const entry: OpenRequest = { request, sessionId, toolName, toolInput, respond };
         open.push(entry);
         broadcast();
         return (): void => {
            if (open.includes(entry)) {
               remove(entry);
            }
         };
      },

      handleConnection(socket: Socket): void {
         socket.emit(TERMINAL_REQUESTS, { requests: open.map((entry: OpenRequest): ClaudeRequest => entry.request) });
         socket.on(TERMINAL_ANSWER, answer);
      },

      clear(): void {
         if (open.length === 0) {
            return;
         }
         // The requests being answered with no decision.
         const closing: OpenRequest[] = open;
         open = [];
         broadcast();
         for (const entry of closing) {
            entry.respond({});
         }
      },
   };
}
