/**
 * Shared wire contract between the Wiretap browser module and the Node sidecar. Imported by both sides,
 * so it is plain JS (no TypeScript) and is the single source of truth for socket event names and payload
 * shapes.
 */

// --- Terminal relay events ---

// Client → server: spawn the PTY with a command at an initial size.
export const TERMINAL_LAUNCH = 'terminal:launch';

// Client → server: forward user keystrokes to the PTY stdin.
export const TERMINAL_INPUT = 'terminal:input';

// Client → server: resize the PTY to match the terminal viewport.
export const TERMINAL_RESIZE = 'terminal:resize';

// Client → server: kill the PTY.
export const TERMINAL_CLOSE = 'terminal:close';

// Server → client: a chunk of PTY output (live or replayed scrollback).
export const TERMINAL_DATA = 'terminal:data';

// Server → client: current terminal state (broadcast on change + on connect).
export const TERMINAL_STATE = 'terminal:state';

// Server → client: the PTY process exited.
export const TERMINAL_EXIT = 'terminal:exit';

// Terminal scrollback kept for replay when no usable size is set: 64 KB, counted in characters (UTF-16 code units, the
// unit of a JavaScript string's length), so 65,536 characters. Both the sidecar's reattach replay and the client's
// output buffer keep this many.
export const TERMINAL_SCROLLBACK_DEFAULT = 64 * 1024;

// Scrollback size in characters past which the sidecar writes one warning line at launch. A reattach sends the whole
// replay as one Socket.IO message and the terminal parses it at once; 1,048,576 characters (16 times the default) is
// up to 2 MB of string memory in each buffer and at least 1 MB on the wire. Inferred: past it a reattach is visibly
// slow.
export const TERMINAL_SCROLLBACK_WARN = 1024 * 1024;

/**
 * Turn a scrollback setting into the number of characters a buffer keeps: a positive integer is used as given, any
 * other value (zero, negative, a fraction, not a number, absent) gives `TERMINAL_SCROLLBACK_DEFAULT`.
 * @param {unknown} value - The setting value or the launch payload's `scrollback`.
 * @returns {number} The number of characters to keep.
 */
export function scrollbackChars(value) {
   if (Number.isInteger(value) && value > 0) {
      return value;
   }
   return TERMINAL_SCROLLBACK_DEFAULT;
}

/**
 * @typedef {object} TerminalLaunch
 * @property {string} [command] - Command line to run in the PTY (default 'claude').
 * @property {number} cols - Initial column count.
 * @property {number} rows - Initial row count.
 * @property {number} [scrollback] - Characters of output the sidecar keeps for the reattach replay; a value that is
 * not a positive integer gives `TERMINAL_SCROLLBACK_DEFAULT`.
 * @property {string} [cwd] - The folder to start the PTY in; present only when the client's `terminalCwd` setting is
 * not empty. The sidecar uses it only when it is an absolute path to an existing directory.
 */

/**
 * @typedef {object} TerminalResize
 * @property {number} cols - New column count.
 * @property {number} rows - New row count.
 */

/**
 * @typedef {object} TerminalInput
 * @property {string} data - Raw input bytes to write to the PTY stdin.
 */

/**
 * @typedef {object} TerminalData
 * @property {string} chunk - A chunk of PTY output.
 */

// The codes of the launch warnings the sidecar sends in `TerminalState.warnings`; no code carries command text, a path
// or error text.
export const TERMINAL_WARNINGS = Object.freeze({
   UNWIRED_COMMAND: 'unwired-command',
   UNWIRED_PATH: 'unwired-path',
   UNWIRED_WRITE: 'unwired-write',
   CWD_MISSING: 'cwd-missing',
});

/**
 * @typedef {object} TerminalState
 * @property {boolean} running - Whether a PTY is currently active.
 * @property {boolean} claude - Whether the running command is claude; false when none runs.
 * @property {number} [cols] - Current column count, when running.
 * @property {number} [rows] - Current row count, when running.
 * @property {string[]} [warnings] - The codes (`TERMINAL_WARNINGS` values) of the warnings of the running PTY's launch,
 * sent with every state of that PTY run; present only when not empty.
 */

/**
 * @typedef {object} TerminalExit
 * @property {number|null} code - Process exit code.
 * @property {string} [signal] - Terminating signal, if any.
 */

// Server → client: every open request of the running claude, oldest first; sent on connect and on every change. The
// payload is `{ requests: ClaudeRequest[] }`.
export const TERMINAL_REQUESTS = 'terminal:requests';

// Client → server: the GM's answer to one open request. The payload is a `ClaudeAnswer`.
export const TERMINAL_ANSWER = 'terminal:answer';

/**
 * @typedef {object} ClaudeOption
 * @property {string} label - The text of the option.
 * @property {string} description - Claude's description of the option; '' when Claude gave none.
 */

/**
 * @typedef {object} ClaudeQuestion
 * @property {string} question - The question text.
 * @property {boolean} multiSelect - Whether more than one option may be picked.
 * @property {ClaudeOption[]} options - The options, in Claude's order.
 */

/**
 * @typedef {object} ClaudeQuestionRequest
 * @property {string} id - The id of the request.
 * @property {'question'} kind - A question Claude asks the GM.
 * @property {ClaudeQuestion[]} questions - The questions, in Claude's order.
 */

/**
 * @typedef {object} ClaudePermissionRequest
 * @property {string} id - The id of the request.
 * @property {'permission'} kind - A permission request for a tool call.
 * @property {string} toolName - The name of the tool Claude wants to run.
 * @property {Record<string, unknown>} input - The input of the tool call.
 */

/**
 * @typedef {ClaudeQuestionRequest | ClaudePermissionRequest} ClaudeRequest
 */

/**
 * @typedef {object} ClaudeRequestList
 * @property {ClaudeRequest[]} requests - The open requests, oldest first.
 */

/**
 * @typedef {object} ClaudeQuestionAnswer
 * @property {string} id - The id of the request being answered.
 * @property {number[][]} picks - Per question, the indexes of the picked options.
 */

/**
 * @typedef {object} ClaudePermissionAnswer
 * @property {string} id - The id of the request being answered.
 * @property {boolean} allow - True to allow the tool call, false to deny it.
 */

/**
 * @typedef {ClaudeQuestionAnswer | ClaudePermissionAnswer} ClaudeAnswer
 */

// --- Foundry bridge events (MCP tool execution) ---

// Bridge protocol version carried by every identify; the sidecar refuses any other value (no translation of older
// payloads).
export const PROTOCOL_VERSION = 7;

// Client → server, once per (re)connect, with an ack callback: register this socket as a live Foundry-GM bridge
// endpoint. The sidecar acks after registration (or refusal).
export const BRIDGE_IDENTIFY = 'bridge:identify';

// Client → server, with an optional ack callback: the registered GM endpoint's current risk-gate snapshot and bridge
// settings, a `BridgeStatePush`. Sent when a gate or bridge setting changes; the identify carries the first snapshot. A
// socket that is not a registered endpoint is refused and its snapshot is not applied.
export const BRIDGE_GATE_STATE = 'bridge:gateState';

// Client → server, with an ack callback: read one page of the sidecar's write log, newest first. The payload is a
// `WriteLogQuery` `{ tool?, uuid?, limit?, cursor? }` (`server/writeLog.ts`); the ack is `{ ok: true, page }` with a
// `WriteLogPage` `{ entries, nextCursor? }` (no entries when the sidecar keeps no write log), `{ ok: false, code:
// 'NOT_GM' }` for a socket that is not a registered GM endpoint, or `{ ok: false, code: 'ARGS_INVALID' }` for a
// payload that is not an object or a field of the wrong type.
export const BRIDGE_WRITE_LOG = 'bridge:writeLog';

// The top-level key of a tool result object that lists, for the write log only, the uuids of the documents the call
// wrote: an array of uuid strings. The sidecar records them in the call's write log line and removes the key before
// the agent sees the result (`entryOf` and `withoutWrittenUuids` of `server/writeLog.ts`). The scene building tools
// set it, because their results name tokens and tiles by id and view number only. The same key of an ack error lists
// the documents a failed call had already written (`BridgeAckError`); the agent never sees that list either.
export const WRITTEN_UUIDS_KEY = 'writtenUuids';

// Most uuids one write log line lists; its `uuidCount` counts them all. An ack error lists no more than this, so the
// list cannot take the ack of a failed call past the Socket.IO message bound, however many documents the call wrote.
export const WRITE_LOG_UUIDS_MAX = 20;

// Most refused entries a `bridge:registry` ack names per kind (scripts, skills), in payload order; the ack's `refused`
// and `skillsRefused` still count them all, so a payload of many bad entries cannot grow the ack without bound.
export const REGISTRY_REFUSALS_MAX = 10;

// Client → server, with an optional ack callback: the registered GM endpoint's complete script and skill lists, a
// `ScriptRegistryPayload` `{ apiVersion, scripts, skills }` (see `shared/scripts.js`). Each event replaces the
// endpoint's previous lists; an empty array clears its list. A socket that is not a registered endpoint is refused and
// nothing is applied. The sidecar validates every definition with the shared script validator and every skill entry
// with the shared skill checks (`shared/skills.js`), then tells each open MCP session routed to that endpoint whose
// tool list changed with `notifications/tools/list_changed`.
export const BRIDGE_REGISTRY = 'bridge:registry';

// Server → client, with an ack callback: run a Foundry operation and return its result.
export const BRIDGE_INVOKE = 'bridge:invoke';

// Client → server, with an ack callback: asks the sidecar to keep waiting for the reply and the piece acks of the call
// with this `requestId`, because the call waits for a person (a write approval window, or an approval question in the
// MCP client of an agent client). The payload is a `BridgeReplyWait`; the ack is `{ ok: true }` or
// `{ ok: false, error }`. Sent at once and every `REPLY_HOLD_RENEW_MS` while the wait lasts, and once more with the
// call's remaining time when it ends.
export const BRIDGE_REPLY_WAIT = 'bridge:replyWait';

// Client → server, with an ack callback: an agent-kind GM endpoint asks the person behind the MCP session of one of its
// pending calls to approve writes. The payload is a `BridgeApprovalAsk` (checked by `sanitizeApprovalAsk` of
// `shared/approvalAsk.js`); the ack is a `BridgeApprovalAskAck`. The sidecar accepts it only from a registered agent
// endpoint, for a call it sent to that socket and has not answered, whose connection key matches; anything else is
// acked `{ answer: 'deny', cause: 'cancelled' }`.
export const BRIDGE_APPROVAL_ASK = 'bridge:approvalAsk';

// Server → client, no ack: the MCP request behind the call with this `requestId` was cancelled, so the client should
// stop it. The payload is a `BridgeCancel`.
export const BRIDGE_CANCEL = 'bridge:cancel';

// How long, in milliseconds, a client asks the sidecar to wait for one call while it waits for a person.
export const REPLY_HOLD_MS = 30000;

// How often, in milliseconds, a client renews its `BRIDGE_REPLY_WAIT` request while the wait lasts; shorter than
// `REPLY_HOLD_MS` so a renewal always arrives before the hold it extends runs out.
export const REPLY_HOLD_RENEW_MS = 10000;

// The shape of a connection key: 16 random bytes in base64url, 22 characters. The sidecar makes one per MCP session and
// sends it with every call of that session.
export const CONNECTION_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;

// Server → client, with an ack callback: liveness probe. The client acks `{ ok: true }` at once and does nothing
// else.
export const BRIDGE_PING = 'bridge:ping';

// Operation name dispatched over BRIDGE_INVOKE (shared so both sides agree): runs a script the endpoint registered
// with BRIDGE_REGISTRY. Params are `{ name, arguments }`; the result is shown to the MCP caller as text (a string as
// is, anything else as JSON).
export const OP_CALL_TOOL = 'callTool';

// Client → server, with an ack callback: one `BackupPiece` of the backup stream a running `OP_BACKUP_EXPORT`
// produces, or its end marker. The sidecar acks each piece with a `PieceAck` before the client sends the next.
export const BRIDGE_BACKUP_PIECE = 'bridge:backupPiece';

// Server → client, with an ack callback: one `BackupPiece` of the backup file a running `OP_BACKUP_RESTORE` reads, or
// its end marker. The client acks each piece with a `PieceAck` before the sidecar sends the next.
export const BRIDGE_RESTORE_PIECE = 'bridge:restorePiece';

// Operation name dispatched over BRIDGE_INVOKE: export the named documents and stream them to the sidecar as
// BRIDGE_BACKUP_PIECE events.
export const OP_BACKUP_EXPORT = 'backupExport';

// Operation name dispatched over BRIDGE_INVOKE: receive a backup file as BRIDGE_RESTORE_PIECE events and write its
// documents back through the write code.
export const OP_BACKUP_RESTORE = 'backupRestore';

// Operation name dispatched over BRIDGE_INVOKE: run one agent-saved script, whose code and definition travel in the
// call's `RunAgentScriptParams`.
export const OP_RUN_AGENT_SCRIPT = 'runAgentScript';

// Error code of a `PieceAck`: the receiver refused the piece, and the stream stops.
export const PIECE_REFUSED = 'PIECE_REFUSED';

// Endpoint kinds a client may identify as: a person's browser tab ('human') or an agent-runner browser ('agent').
export const ENDPOINT_KINDS = ['human', 'agent'];

// Error code: no registered endpoint is eligible for the invocation.
export const NO_ENDPOINT = 'NO_ENDPOINT';

// Error code: the chosen endpoint did not ack the invocation in time.
export const ENDPOINT_TIMEOUT = 'ENDPOINT_TIMEOUT';

// Error code: endpoints of the eligible kind are connected but none answered its liveness probe, so the call was
// refused without being sent.
export const ENDPOINT_UNAVAILABLE = 'ENDPOINT_UNAVAILABLE';

// Error code: the endpoint acked the invocation with a failure that carried no code of its own.
export const OP_FAILED = 'OP_FAILED';

// Error code: the chosen endpoint disconnected, or could not be written to, before it acked the invocation.
export const ENDPOINT_GONE = 'ENDPOINT_GONE';

// Error code: the endpoint a registry tool call reached no longer registers that tool.
export const TOOL_GONE = 'TOOL_GONE';

// Error code: an identify payload is not the current protocol version (or is malformed).
export const PROTOCOL_MISMATCH = 'PROTOCOL_MISMATCH';

// Error code: an identify came from a user that is not a GM.
export const NOT_GM = 'NOT_GM';

// Error code: an operation was refused by a risk gate (a closed gate, or a write to a Wiretap setting). Both sides
// may produce it: the sidecar pre-checks the endpoint's snapshot, and the executing client re-enforces every gate from
// its own settings, so a client ack may carry it. It is therefore not reserved, and a received GATE_DENIED is never
// proof that a sidecar check ran.
export const GATE_DENIED = 'GATE_DENIED';

// Error code a client sends: the code of an `OP_RUN_AGENT_SCRIPT` call does not hash to the call's `sha256`. Not
// reserved, because the client produces it.
export const AGENT_SCRIPT_HASH_MISMATCH = 'AGENT_SCRIPT_HASH_MISMATCH';

// Error code a client sends: the code or definition of an `OP_RUN_AGENT_SCRIPT` call cannot be run as a script. Not
// reserved, because the client produces it.
export const AGENT_SCRIPT_INVALID = 'AGENT_SCRIPT_INVALID';

/**
 * @typedef {'human' | 'agent'} EndpointKind
 */

/**
 * @typedef {object} BridgeIdentify
 * @property {number} protocolVersion - Must equal PROTOCOL_VERSION.
 * @property {string} userId - The Foundry user id, at most 64 bytes of UTF-8.
 * @property {string} userName - The Foundry user display name, at most 128 bytes of UTF-8.
 * @property {boolean} isGM - Whether the identifying user is a GM.
 * @property {EndpointKind} kind - Whether this client is a person's tab or an agent runner.
 * @property {boolean} dom - Whether this endpoint is a browser client able to run DOM operations.
 * @property {import('./gates.js').GateState} [gateState] - Risk-gate snapshot; absent or invalid closes every gate.
 * @property {import('./bridgeSettings.js').BridgeSettings} [settings] - Bridge settings; an absent or invalid value
 * leaves that setting unset.
 */

/**
 * The params of a `BRIDGE_INVOKE` for `OP_RUN_AGENT_SCRIPT`.
 * @typedef {object} RunAgentScriptParams
 * @property {string} name - The saved tool name, `agent__<name>`.
 * @property {number} version - The saved version of that name, an integer from 1.
 * @property {string} sha256 - The SHA-256 of the UTF-8 code, 64 lowercase hex digits.
 * @property {string} code - The saved code.
 * @property {import('./scripts.js').ScriptDefinition} definition - The saved script's normalized definition.
 * @property {Record<string, unknown>} args - The call's arguments.
 */

/**
 * A data piece of a backup or restore stream, at most `BACKUP_PIECE_MAX_BYTES` bytes, tied to the invocation's
 * `requestId`.
 * @typedef {{ requestId: string, seq: number, data: Uint8Array }} BackupDataPiece
 */

/**
 * The end marker of a backup or restore stream, carrying the piece count and the byte total.
 * @typedef {{ requestId: string, seq: number, end: true, pieces: number, bytes: number }} BackupEndPiece
 */

/**
 * One piece of a backup or restore stream: a data piece or the end marker.
 * @typedef {BackupDataPiece | BackupEndPiece} BackupPiece
 */

/**
 * The receiver's answer to one `BackupPiece`.
 * @typedef {{ ok: true } | { ok: false, error: { code: string, message: string } }} PieceAck
 */

/**
 * The payload of BRIDGE_GATE_STATE.
 * @typedef {object} BridgeStatePush
 * @property {import('./gates.js').GateState} gateState - The endpoint's risk-gate snapshot.
 * @property {import('./bridgeSettings.js').BridgeSettings} settings - The endpoint's bridge settings.
 */

/**
 * @typedef {object} BridgeGateStateAck
 * @property {boolean} ok - True when the snapshot was applied to the sender's endpoint.
 * @property {{ code: string, message: string }} [error] - NOT_GM when the socket is not a registered endpoint.
 */

/**
 * @typedef {object} RegistryRefusal
 * @property {string} name - The refused entry's label in the sidecar log: its name made safe for one line and cut to
 * the label bound, or `#<index>` when it has no string name.
 * @property {string} reason - Why it was refused, made safe for one line and cut to 200 bytes.
 */

/**
 * @typedef {object} BridgeRegistryAck
 * @property {boolean} ok - True when the endpoint's list was replaced.
 * @property {number} [accepted] - Scripts accepted, when ok is true.
 * @property {number} [refused] - Script entries refused, when ok is true.
 * @property {number} [skillsAccepted] - Skills accepted, when ok is true.
 * @property {number} [skillsRefused] - Skill entries refused, when ok is true.
 * @property {RegistryRefusal[]} [refusals] - The refused scripts, up to `REGISTRY_REFUSALS_MAX` in payload order;
 * present only when not empty, beside the true count `refused`.
 * @property {RegistryRefusal[]} [skillRefusals] - The refused skills, up to `REGISTRY_REFUSALS_MAX` in payload order;
 * present only when not empty, beside the true count `skillsRefused`.
 * @property {{ code: string, message: string }} [error] - NOT_GM for a socket that is not a registered endpoint;
 * OP_FAILED when the payload is not `{ apiVersion, scripts, skills }` of the current api version or could not be
 * processed (the endpoint's tools and skills are then cleared).
 */

/**
 * @typedef {object} BridgeError
 * @property {string} code - A protocol error constant, or an unreserved client code (/^[A-Z][A-Z0-9_]{0,63}$/).
 * @property {string} message - Human-readable text, at most 512 bytes of UTF-8.
 * @property {{ path: string, message: string }[]} [failures] - Up to 10 validation failures.
 * @property {number} [failureCount] - The true number of failures when `failures` is present.
 */

/**
 * @typedef {object} BridgeIdentifyAck
 * @property {boolean} ok - True when the endpoint was registered.
 * @property {{ code: string, message: string }} [error] - The refusal (PROTOCOL_MISMATCH, NOT_GM).
 */

/**
 * @typedef {object} BridgeInvoke
 * @property {string} op - The operation name (one of the OP_* constants).
 * @property {object} params - Operation parameters.
 * @property {string} requestId - A sidecar-generated UUID identifying this invocation in sidecar logs.
 * @property {string} [connection] - An opaque key of the MCP session that made the call; the agent cannot see or
 * choose it. Matches `CONNECTION_KEY_PATTERN`.
 */

/**
 * The payload of BRIDGE_REPLY_WAIT.
 * @typedef {object} BridgeReplyWait
 * @property {string} requestId - The `requestId` of the call that waits for a person.
 * @property {number} waitMs - How long, from now, the sidecar should keep waiting, a positive integer.
 */

/**
 * The payload of BRIDGE_CANCEL.
 * @typedef {object} BridgeCancel
 * @property {string} requestId - The `requestId` of the call to stop.
 */

/**
 * @typedef {object} BridgeAck
 * @property {boolean} ok - Whether the operation succeeded.
 * @property {*} [result] - The operation result when ok is true.
 * @property {{ data: string, mimeType: string }[]} [images] - Images beside the result when ok is true: base64
 * data with its MIME type; the sidecar turns each into an MCP image item.
 * @property {BridgeAckError} [error] - The failure when ok is false; the sidecar normalizes it into a BridgeError.
 */

/**
 * @typedef {object} BridgeAckError
 * @property {string} [code] - The client's error code; OP_FAILED when absent.
 * @property {string} message - The failure text.
 * @property {{ path: string, message: string }[]} [failures] - Validation failures reported by the client.
 * @property {number} [failureCount] - The client's true failure total when `failures` was truncated.
 * @property {string[]} [writtenUuids] - The uuids of the first documents the call wrote before it failed, at most
 * `WRITE_LOG_UUIDS_MAX` (key `WRITTEN_UUIDS_KEY`); absent when it wrote none. For the write log only: the sidecar
 * never shows it to the agent.
 * @property {number} [writtenCount] - How many documents the call wrote; present with `writtenUuids`.
 */

/**
 * The payload of BRIDGE_APPROVAL_ASK.
 * @typedef {object} BridgeApprovalAsk
 * @property {string} requestId - The `requestId` of the pending call whose writes need approval.
 * @property {string} connection - The connection key the call carried; matches `CONNECTION_KEY_PATTERN`.
 * @property {import('./approvalAsk.js').SummaryRow[]} rows - The summary rows of the writes to approve.
 * @property {string} [detail] - The tool's own account of the writes (the count, the filter and the changes), shown as
 * plain text.
 * @property {string} [reason] - The agent's reason for the writes, shown as plain text.
 */

/**
 * The ack of BRIDGE_APPROVAL_ASK.
 * @typedef {object} BridgeApprovalAskAck
 * @property {'once' | 'turn' | 'deny'} answer - Approve this request, approve for this turn, or deny.
 * @property {'denied' | 'cancelled' | 'timeout' | 'unsupported'} [cause] - Why the answer is a deny.
 */
