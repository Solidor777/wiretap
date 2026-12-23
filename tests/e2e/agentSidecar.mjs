// E2E-only sidecar launcher for the agent runner spec: the gate sidecar's composition (Socket.IO, bridge, MCP on
// `E2E_MCP_PORT`, `mcp-only`, the e2e run's data folder) plus the agent runner. Before the server starts it writes
// `agent.json` in that folder, naming `AGENT_USER` and the e2e Foundry, with no password because the test world's
// users have none, so the owner's own agent file is never read. The loopback observer on `GATE_OBSERVER_PORT` reports,
// for the user ids a request names, which have an agent or a human endpoint, plus the gate snapshot and the connected
// socket ids. Started only by tests/e2e/sidecar.js; never part of the shipping build.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createWiretapServer } from '../../server/server.ts';
import { isMcpHostAllowed } from '../../server/origins.ts';
import { scratchRoot } from '../unit/backupTestHelpers.js';
import {
   E2E_FOUNDRY_ORIGINS,
   E2E_MCP_PORT,
   GATE_OBSERVER_PORT,
   SIDECAR_PORT,
} from './ports.js';
import { AGENT_USER } from './users.js';

/**
 * The data folder of the sidecar: the run's own, which the global setup names, or a new scratch folder for an add-on
 * repository's e2e run, which starts this launcher without that setup.
 * @type {string}
 */
const dataFolder = process.env.WIRETAP_E2E_DATA_FOLDER || scratchRoot('e2e-data');
fs.writeFileSync(
   path.join(dataFolder, 'agent.json'),
   JSON.stringify({
      user: AGENT_USER,
      foundryUrl: E2E_FOUNDRY_ORIGINS[0],
   }),
);

/** @type {ReturnType<typeof createWiretapServer>} The started sidecar: Socket.IO server, bridge, MCP and agent. */
const server = createWiretapServer(SIDECAR_PORT, E2E_MCP_PORT, 'mcp-only', {
   dataFolder,
   allowedOrigins: E2E_FOUNDRY_ORIGINS,
   agent: {},
});
await server.ready;

/**
 * Read the user ids of an observer request's `ids` query.
 * @param {string | undefined} url - The request URL, path and query.
 * @returns {string[]} The comma-separated ids, empty when none are named.
 */
function requestedIds(url) {
   /** @type {string | null} The raw `ids` value. */
   const ids = new URL(url ?? '/', 'http://127.0.0.1').searchParams.get('ids');
   return ids ? ids.split(',') : [];
}

/**
 * @type {http.Server} The observer: `GET /?ids=<ids>` gives `{ agent, human, gateState, socketIds }`, where `agent` and
 * `human` are the given ids that have an endpoint of that kind; loopback only; refuses a foreign Host.
 */
const observer = http.createServer((request, response) => {
   if (!isMcpHostAllowed(request.headers.host, GATE_OBSERVER_PORT)) {
      response.statusCode = 403;
      response.end();
      return;
   }
   /** @type {string[]} The user ids the request asks about. */
   const ids = requestedIds(request.url);
   response.setHeader('Content-Type', 'application/json');
   response.end(
      JSON.stringify({
         agent: ids.filter((id) => server.bridge.hasEndpoint('agent', id)),
         human: ids.filter((id) => server.bridge.hasEndpoint('human', id)),
         gateState: server.bridge.gateState(),
         socketIds: [...server.io.sockets.sockets.keys()],
      }),
   );
});
observer.listen(GATE_OBSERVER_PORT, '127.0.0.1', () => {
   console.log(`Wiretap e2e | agent observer ready on http://127.0.0.1:${GATE_OBSERVER_PORT}`);
});

/**
 * Stop the observer and the sidecar (which stops the agent runner and starts its browser close), then exit.
 * @returns {never} Never returns; the process exits.
 */
const shutdown = () => {
   observer.close();
   server.dispose();
   process.exit(0);
};
// `stopSidecar` closes the channel to stop this sidecar, and a test worker that dies closes it too. The process is not
// exited here: it ends by itself once the runner has closed its browser, so Chrome closes its connection to Foundry.
process.once('disconnect', () => {
   observer.close();
   server.dispose();
});
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
