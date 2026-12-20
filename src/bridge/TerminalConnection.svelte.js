import {
   TERMINAL_LAUNCH,
   TERMINAL_INPUT,
   TERMINAL_RESIZE,
   TERMINAL_CLOSE,
   TERMINAL_DATA,
   TERMINAL_STATE,
   TERMINAL_EXIT,
   TERMINAL_REQUESTS,
   TERMINAL_ANSWER,
   TERMINAL_SCROLLBACK_DEFAULT,
   TERMINAL_WARNINGS,
   scrollbackChars,
} from '$shared/protocol.js';

/**
 * The launch warning codes this client knows how to show.
 * @type {Set<string>}
 */
const KNOWN_WARNINGS = new Set(Object.values(TERMINAL_WARNINGS));

/**
 * @typedef {'disconnected' | 'connecting' | 'connected'} SocketStatus
 */

/**
 * Reactive wrapper around the Socket.IO connection to the Wiretap sidecar terminal. Tracks socket status
 * and PTY running-state as Svelte 5 runes, buffers PTY output for reattach, and exposes terminal controls.
 * Exported as a shared singleton; the class is exported for tests (which inject a fake io factory).
 */
export class TerminalConnection {

   /**
    * Socket connection status.
    * @type {SocketStatus}
    */
   status = $state('disconnected');

   /**
    * Whether a PTY is currently running on the sidecar.
    * @type {boolean}
    */
   running = $state(false);

   /**
    * Whether the command running in the PTY is `claude`, as the sidecar reports it with each terminal state.
    * @type {boolean}
    */
   claude = $state(false);

   /**
    * The open requests of Claude (questions and permission requests) that this client has not hidden, oldest first.
    * @type {import('$shared/protocol.js').ClaudeRequest[]}
    */
   requests = $state.raw([]);

   /**
    * The active Socket.IO socket, or null when not connected.
    * @type {object | null}
    */
   #socket = null;

   /**
    * Ring buffer of received PTY output, replayed when a terminal sink attaches.
    * @type {string}
    */
   #output = '';

   /**
    * Characters (UTF-16 code units) of output kept in `#output`, and sent with each launch as the sidecar's replay
    * size; set from the GM's terminal scrollback setting.
    * @type {number}
    */
   #scrollback = TERMINAL_SCROLLBACK_DEFAULT;

   /**
    * The most recent terminal size reported by a view, used when launching a new PTY.
    * @type {number}
    */
   #cols = 80;

   /**
    * The most recent terminal row count reported by a view.
    * @type {number}
    */
   #rows = 24;

   /**
    * The command and starting folder to launch once the current PTY exits, set by restart() while a PTY is still
    * running.
    * @type {{ command: string, cwd: string } | null}
    */
   #pendingRelaunch = null;

   /**
    * Every open request in the last list the sidecar sent, oldest first, hidden ones included.
    * @type {import('$shared/protocol.js').ClaudeRequest[]}
    */
   #openRequests = [];

   /**
    * The ids of the requests answered by a button in this browser, hidden at once so a second click cannot answer
    * again; an id leaves the set when the sidecar's list no longer holds it.
    * @type {Set<string>}
    */
   #hiddenIds = new Set();

   /**
    * The known launch warning codes the last terminal state carried; a code is shown again only after a state without
    * it. A reconnect keeps it, so the next state decides; a reloaded page starts with a new connection and an empty
    * set.
    * @type {Set<string>}
    */
   #shownWarnings = new Set();

   /**
    * Active terminal output sinks — one per mounted terminal view (the docked tab and any pop-out).
    * @type {Set<(chunk: string) => void>}
    */
   #sinks = new Set();

   /**
    * Listeners invoked with the live socket whenever a socket is created (and immediately on
    * registration if a socket already exists). Used by the Foundry bridge to share the one connection.
    * @type {Set<(socket: object) => void>}
    */
   #socketListeners = new Set();

   /**
    * Connect to the sidecar and wire terminal events. Idempotent while a socket exists.
    * @param {string} url - The sidecar URL.
    * @param {Function} [ioFactory] - Socket.IO client factory; defaults to Foundry's global `io`.
    * @returns {void}
    */
   connect(url, ioFactory = globalThis.io) {
      if (this.#socket) {
         return;
      }
      if (typeof ioFactory !== 'function') {
         console.warn('Wiretap | Socket.IO client (io) unavailable; cannot connect.');
         return;
      }

      this.status = 'connecting';
      // WebSocket only, never HTTP long-polling: a polling connection has no request open between polls (and none while
      // it upgrades), so a page that closes then sends the sidecar nothing, and the sidecar keeps the socket, and its
      // bridge endpoint, until the ping timeout (pingInterval 25 s plus pingTimeout 20 s). A WebSocket's connection
      // closes with the page, and the sidecar drops the socket at once.
      const socket = ioFactory(url, {
         reconnection: true,
         transports: ['websocket'],
      });
      this.#socket = socket;
      for (const listener of this.#socketListeners) {
         listener(socket);
      }

      socket.on('connect', () => {
         this.status = 'connected';
         this.#output = '';
         this.#openRequests = [];
         // An answer sent just before a disconnect may be lost, so the sidecar's next list decides what shows.
         this.#hiddenIds.clear();
         this.#showRequests();
      });
      socket.on('disconnect', () => {
         this.status = 'disconnected';
      });
      socket.on('connect_error', () => {
         this.status = 'disconnected';
      });
      socket.on(TERMINAL_STATE, (state) => {
         this.running = state.running;
         this.claude = state.claude;
         if (!state.running) {
            this.#output = '';
         }
         this.#showWarnings(state.warnings ?? []);
      });
      socket.on(TERMINAL_REQUESTS, ({ requests }) => {
         /** @type {Set<string>} The ids of the requests the sidecar still holds open. */
         const openIds = new Set(requests.map((request) => request.id));
         for (const id of this.#hiddenIds) {
            if (!openIds.has(id)) {
               this.#hiddenIds.delete(id);
            }
         }
         this.#openRequests = requests;
         this.#showRequests();
      });
      socket.on(TERMINAL_DATA, ({ chunk }) => {
         this.#output += chunk;
         this.#trimOutput();
         for (const sink of this.#sinks) {
            sink(chunk);
         }
      });
      socket.on(TERMINAL_EXIT, () => {
         this.running = false;
         this.claude = false;
         if (this.#pendingRelaunch !== null) {
            const { command, cwd } = this.#pendingRelaunch;
            this.#pendingRelaunch = null;
            this.launch(command, cwd);
         }
      });
   }

   /**
    * Set how many characters of output are kept for replay, here and (from the next launch) on the sidecar. A value
    * that is not a positive integer gives `TERMINAL_SCROLLBACK_DEFAULT`. The kept output is trimmed at once.
    * @param {unknown} value - The terminal scrollback setting.
    * @returns {void}
    */
   setScrollback(value) {
      this.#scrollback = scrollbackChars(value);
      this.#trimOutput();
   }

   /**
    * Drop the oldest kept output past the scrollback size.
    * @returns {void}
    */
   #trimOutput() {
      if (this.#output.length > this.#scrollback) {
         this.#output = this.#output.slice(this.#output.length - this.#scrollback);
      }
   }

   /**
    * Attach a terminal output sink (an xterm writer). Multiple sinks may be attached at once (the docked
    * tab and its pop-out each attach one). Immediately replays the buffered output to the new sink.
    * @param {(chunk: string) => void} sink - Receives output chunks.
    * @returns {() => void} A detach function.
    */
   attach(sink) {
      this.#sinks.add(sink);
      if (this.#output) {
         sink(this.#output);
      }
      return () => {
         this.#sinks.delete(sink);
      };
   }

   /**
    * Register a listener invoked with the live socket each time one is created. If a socket already
    * exists, the listener is invoked immediately. Returns an unsubscribe function.
    * @param {(socket: object) => void} listener - Receives the socket.
    * @returns {() => void} An unsubscribe function.
    */
   onSocket(listener) {
      this.#socketListeners.add(listener);
      if (this.#socket) {
         listener(this.#socket);
      }
      return () => {
         this.#socketListeners.delete(listener);
      };
   }

   /**
    * Request the sidecar spawn a PTY at the most recently reported size, keeping the scrollback size for its replay.
    * The payload carries `cwd` only when a folder is given; the sidecar starts in its own folder without one.
    * @param {string} command - The command line to run.
    * @param {string} [cwd] - The folder to start the command in (the `terminalCwd` setting); empty sends none.
    * @returns {void}
    */
   launch(command, cwd = '') {
      /** @type {import('$shared/protocol.js').TerminalLaunch} The launch payload. */
      const payload = {
         command,
         cols: this.#cols,
         rows: this.#rows,
         scrollback: this.#scrollback,
      };
      if (cwd !== '') {
         payload.cwd = cwd;
      }
      this.#socket?.emit(TERMINAL_LAUNCH, payload);
   }

   /**
    * Restart the terminal: relaunch the command, closing any running PTY first. While a PTY is running the
    * relaunch is deferred until the PTY's exit is observed, so only one PTY exists at a time.
    * @param {string} command - The command line to run.
    * @param {string} [cwd] - The folder to start the command in (the `terminalCwd` setting); empty sends none.
    * @returns {void}
    */
   restart(command, cwd = '') {
      if (this.running) {
         this.#pendingRelaunch = {
            command,
            cwd,
         };
         this.close();
      } else {
         this.launch(command, cwd);
      }
   }

   /**
    * Send input to the PTY. The sidecar decides whether a key answered an open request and sends every browser the
    * same list, so this client hides nothing on a key.
    * @param {string} data - Raw input bytes.
    * @returns {void}
    */
   sendInput(data) {
      this.#socket?.emit(TERMINAL_INPUT, { data });
   }

   /**
    * Send the GM's answer to an open request and hide the request on this client; the sidecar's next list removes it
    * everywhere.
    * @param {import('$shared/protocol.js').ClaudeAnswer} answer - The answer to send.
    * @returns {void}
    */
   answer(answer) {
      this.#socket?.emit(TERMINAL_ANSWER, answer);
      this.#hiddenIds.add(answer.id);
      this.#showRequests();
   }

   /**
    * Show a Foundry warning popup for each known launch warning code that the previous state did not carry, in list
    * order, then remember the known codes of this list. Unknown codes are skipped and never remembered.
    * @param {string[]} codes - The warning codes of a terminal state.
    * @returns {void}
    */
   #showWarnings(codes) {
      /** @type {string[]} The known codes of this state, in the order sent. */
      const known = codes.filter((code) => KNOWN_WARNINGS.has(code));
      for (const code of known) {
         if (!this.#shownWarnings.has(code)) {
            ui.notifications.warn(game.i18n.localize(`WIRETAP.Terminal.Warning.${code}`));
         }
      }
      this.#shownWarnings = new Set(known);
   }

   /**
    * Publish the open requests that are not hidden.
    * @returns {void}
    */
   #showRequests() {
      this.requests = this.#openRequests.filter((request) => !this.#hiddenIds.has(request.id));
   }

   /**
    * Resize the PTY and remember the size for the next launch.
    * @param {number} cols - New columns.
    * @param {number} rows - New rows.
    * @returns {void}
    */
   resize(cols, rows) {
      this.#cols = cols;
      this.#rows = rows;
      this.#socket?.emit(TERMINAL_RESIZE, { cols, rows });
   }

   /**
    * Kill the PTY.
    * @returns {void}
    */
   close() {
      this.#socket?.emit(TERMINAL_CLOSE, {});
   }
}

// Shared singleton used by the tab component and the ready hook.
export const connection = new TerminalConnection();
