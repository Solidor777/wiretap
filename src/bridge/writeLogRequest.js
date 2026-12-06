import { BRIDGE_WRITE_LOG } from '$shared/protocol.js';

/**
 * @typedef {object} WriteLogQuery
 * @property {string} [tool] - Only entries of this tool.
 * @property {string} [uuid] - Only entries that touched this uuid.
 * @property {number} [limit] - Most entries returned.
 * @property {string} [cursor] - The `nextCursor` of the previous page.
 */

/**
 * @typedef {object} WriteLogEntry
 * @property {string} time - When the call ended, ISO 8601.
 * @property {string} tool - The tool name.
 * @property {'human' | 'agent' | null} endpoint - The kind of the endpoint that ran the call.
 * @property {string | null} session - The MCP session's connection key.
 * @property {string[]} uuids - The first uuids the call touched.
 * @property {number} uuidCount - How many uuids the call touched in all.
 * @property {string[]} paths - The first changed paths.
 * @property {number} pathCount - How many paths changed in all.
 * @property {string} code - `OK` or the error code that ended the call.
 */

/**
 * @typedef {object} WriteLogPage
 * @property {WriteLogEntry[]} entries - The entries of the page, newest first.
 * @property {string} [nextCursor] - The cursor of the next page; absent on the last page.
 */

/**
 * @typedef {object} WriteLogSocket
 * @property {boolean} connected - Whether the socket is connected to the sidecar.
 * @property {(ms: number) => { emitWithAck: (event: string, payload: unknown) => Promise<unknown> }} timeout -
 * Socket.IO's timed emitter: its `emitWithAck` rejects when no ack arrives within `ms`.
 */

/**
 * How long a write log read waits for the sidecar's ack, in milliseconds.
 * @type {number}
 */
export const WRITE_LOG_REQUEST_MS = 5000;

/** @type {WriteLogSocket | null} The bridge's socket to the sidecar; null until the bridge sets it. */
let writeLogSocket = null;

/**
 * Hold the socket to the sidecar the write log reads go on.
 * @param {WriteLogSocket | null} socket - The bridge's socket.
 * @returns {void}
 */
export function setWriteLogSocket(socket) {
   writeLogSocket = socket;
}

/**
 * Build an error that carries a code for the window to read.
 * @param {string} code - `NOT_CONNECTED` or the code of the sidecar's refusal, which the window shows.
 * @param {string} message - Text for a person reading a log line.
 * @returns {Error & { code: string }} An Error whose `code` property holds the code.
 */
function codedError(code, message) {
   return Object.assign(new Error(message), { code });
}

/**
 * Read one page of the sidecar's write log, newest first.
 * @param {WriteLogQuery} query - The filters, page size and cursor.
 * @returns {Promise<WriteLogPage>} The page. Rejects with code `NOT_CONNECTED` when no socket is connected, with the
 * ack's code when the sidecar refuses the read, and with Socket.IO's timeout error when no ack arrives in time.
 */
export async function readWriteLog(query) {
   if (!writeLogSocket?.connected) {
      throw codedError('NOT_CONNECTED', 'Wiretap is not connected to the sidecar');
   }
   /** @type {{ ok: true, page: WriteLogPage } | { ok: false, code: string }} The sidecar's answer. */
   const ack = await writeLogSocket.timeout(WRITE_LOG_REQUEST_MS).emitWithAck(BRIDGE_WRITE_LOG, query);
   if (!ack.ok) {
      throw codedError(ack.code, `the sidecar refused the write log read (${ack.code})`);
   }
   return ack.page;
}
