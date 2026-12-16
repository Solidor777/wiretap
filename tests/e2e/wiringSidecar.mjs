// E2E-only sidecar launcher for the auto wiring spec and the answer buttons spec: the full-mode sidecar of
// `fullSidecar.mjs` (terminal relay, bridge, MCP on the default port, scratch stores, default skill folder under the
// module root) plus two changes made before it starts. First, every environment variable that starts with CLAUDE,
// except CLAUDE_CONFIG_DIR, is removed from this process, because the terminal passes this process's environment to the
// command it spawns and a test run started from inside Claude Code would otherwise hand its own session variables to
// the launched `claude`; then two documented variables are set for the launched `claude`:
// CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1 keeps Remote Control off without a `--settings` argument, which would turn the
// answer buttons off, and CLAUDE_CODE_SKIP_PROMPT_HISTORY=1 keeps the test chats out of the Claude projects folder.
// Second, a `diagnostics_channel` subscriber reads the JSON-RPC method names of each POST to `/mcp` without changing
// the server: it wraps that one request's `push`, which the HTTP parser calls with each body chunk, and passes every
// chunk on unchanged. The loopback observer on `GATE_OBSERVER_PORT` answers `GET /` with `{ requests }`, one row per
// POST in arrival order: `{ userAgent, methods }`. Implicit coupling: relies on Node publishing
// `http.server.request.start` before the body is parsed. Started only by tests/e2e/sidecar.js; never part of the
// shipping build.
import diagnosticsChannel from 'node:diagnostics_channel';
import http from 'node:http';
import { isMcpHostAllowed } from '../../server/origins.ts';
import { GATE_OBSERVER_PORT } from './ports.js';

/**
 * @typedef {object} ObservedRequest
 * @property {string} userAgent - The request's User-Agent header; empty when absent.
 * @property {string[]} methods - The JSON-RPC method names in the body; empty when the body is not JSON-RPC.
 */

/** @type {ObservedRequest[]} Every POST to /mcp seen so far, in arrival order. */
const requests = [];

/**
 * Read the JSON-RPC method names of a request body, which is one message or a batch of them.
 * @param {string} text - The body text.
 * @returns {string[]} The method names; empty when the text is not JSON or holds none.
 */
function rpcMethods(text) {
   try {
      /** @type {unknown} The parsed body. */
      const body = JSON.parse(text);
      return (Array.isArray(body) ? body : [body])
         .map((message) => message?.method)
         .filter((method) => typeof method === 'string');
   } catch {
      return [];
   }
}

diagnosticsChannel.subscribe('http.server.request.start', ({ request }) => {
   if (request.method !== 'POST' || !request.url?.startsWith('/mcp')) {
      return;
   }
   /** @type {Buffer[]} The body chunks read so far. */
   const chunks = [];
   /** @type {(chunk: Buffer | null) => boolean} The request's own push, called by the parser with each chunk. */
   const push = request.push.bind(request);
   request.push = (chunk, ...rest) => {
      if (chunk === null) {
         requests.push({
            userAgent: request.headers['user-agent'] ?? '',
            methods: rpcMethods(Buffer.concat(chunks).toString('utf8')),
         });
      } else {
         chunks.push(Buffer.from(chunk));
      }
      return push(chunk, ...rest);
   };
});

for (const name of Object.keys(process.env)) {
   if (name.startsWith('CLAUDE') && name !== 'CLAUDE_CONFIG_DIR') {
      delete process.env[name];
   }
}
process.env.CLAUDE_CODE_DISABLE_FEATURE_FLAGS = '1';
process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY = '1';

// The composition starts when this import is evaluated, so the subscriber above is in place before any request.
await import('./fullSidecar.mjs');

/** @type {http.Server} The observer: `GET /` gives `{ requests }`; loopback only; refuses a foreign Host. */
const observer = http.createServer((request, response) => {
   if (!isMcpHostAllowed(request.headers.host, GATE_OBSERVER_PORT)) {
      response.statusCode = 403;
      response.end();
      return;
   }
   response.setHeader('Content-Type', 'application/json');
   response.end(JSON.stringify({ requests }));
});
observer.listen(GATE_OBSERVER_PORT, '127.0.0.1', () => {
   console.log(`Wiretap e2e | wiring observer ready on http://127.0.0.1:${GATE_OBSERVER_PORT}`);
});
process.once('SIGINT', () => observer.close());
process.once('SIGTERM', () => observer.close());
