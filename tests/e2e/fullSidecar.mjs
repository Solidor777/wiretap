// E2E-only sidecar launcher for the full-mode sidecar `startSidecar` starts: runs what the shipping entry
// `server/index.ts` (`npm run server:start`) runs, with the same ports, mode and signal handling. It passes the e2e
// run's data folder and the e2e Foundry's address in place of the ones the entry resolves (and prints no line for
// either), so the run never reads or writes the owner's own Wiretap files. It names no Foundry user data folder to the
// backups, because the run's scratch folders lie inside Foundry's `Data`, where a backup folder is refused. Implicit
// coupling: a change to the shipping entry is copied here. Started only by tests/e2e/sidecar.js; never part of the
// shipping build.
import { createWiretapServer } from '../../server/server.ts';
import { resolveMode } from '../../server/serverMode.ts';
import { awaitStartup, shutdown } from '../../server/shutdown.ts';
import { E2E_FOUNDRY_ORIGINS } from './ports.js';

/** @type {number} The Socket.IO port the sidecar listens on; overridable via WIRETAP_PORT. */
const port = Number(process.env.WIRETAP_PORT ?? 31416);

/** @type {number} The MCP HTTP port; overridable via WIRETAP_MCP_PORT. */
const mcpPort = Number(process.env.WIRETAP_MCP_PORT ?? 31417);

/** @type {import('../../server/serverMode.ts').ServerMode} The run mode: `--mcp-only` or WIRETAP_MODE=mcp-only|full. */
let mode;
try {
   mode = resolveMode(process.argv.slice(2), process.env);
} catch (error) {
   console.error(`Wiretap sidecar | ${error.message}`);
   process.exit(1);
}

/** @type {string} The data folder of the sidecar: the e2e run's own, which the global setup names. */
const dataFolder = process.env.WIRETAP_E2E_DATA_FOLDER;

/** @type {ReturnType<typeof createWiretapServer>} The started sidecar; `ready` settles once both ports are bound. */
const server = createWiretapServer(port, mcpPort, mode, {
   dataFolder,
   allowedOrigins: E2E_FOUNDRY_ORIGINS,
});
/** @type {() => void} Tears down the PTY and both servers. */
const { dispose } = server;

// Status lines are printed only after both ports are bound; a bind failure logs, disposes and exits 1.
await awaitStartup(
   server,
   () => {
      console.log(`Wiretap sidecar | mode: ${mode}`);
      console.log(`Wiretap sidecar | listening on http://127.0.0.1:${port}`);
      console.log(`Wiretap MCP | ready on http://127.0.0.1:${mcpPort}/mcp`);
      console.log(
         `Wiretap MCP | register once with:  claude mcp add --transport http wiretap http://127.0.0.1:${mcpPort}/mcp`,
      );
   },
   (code) => process.exit(code),
);

// Kill the PTY and close the servers on a graceful termination signal so the PTY child does not orphan.
process.once('SIGINT', () => shutdown(dispose, (code) => process.exit(code)));
process.once('SIGTERM', () => shutdown(dispose, (code) => process.exit(code)));
process.once('SIGHUP', () => shutdown(dispose, (code) => process.exit(code)));
