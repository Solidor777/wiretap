import fs from 'node:fs';
import { moduleRoot, resolveDataFolder, type DataFolder } from './dataFolder.ts';
import { resolveFoundryOrigins, type FoundryOrigins } from './foundryOrigins.ts';
import { createWiretapServer } from './server.ts';
import { resolveAgent, resolveMode, type ServerMode } from './serverMode.ts';
import { awaitStartup, shutdown } from './shutdown.ts';

// The Socket.IO port the sidecar listens on; overridable via WIRETAP_PORT.
const port: number = Number(process.env.WIRETAP_PORT ?? 31416);

// The MCP HTTP port; overridable via WIRETAP_MCP_PORT.
const mcpPort: number = Number(process.env.WIRETAP_MCP_PORT ?? 31417);

// The run mode: `--mcp-only` or WIRETAP_MODE=mcp-only|full; an invalid WIRETAP_MODE exits before listening.
let mode: ServerMode;
try {
   mode = resolveMode(process.argv.slice(2), process.env);
} catch (error) {
   console.error(`Wiretap sidecar | ${(error as Error).message}`);
   process.exit(1);
}

// The folder that holds every file the sidecar keeps: WIRETAP_DATA_DIR, else the `Wiretap` folder of the Foundry user
// data the module is installed in; without a usable one the sidecar exits before listening.
let dataFolder: DataFolder;
try {
   dataFolder = resolveDataFolder({
      moduleRoot: fs.realpathSync.native(moduleRoot()),
      env: process.env,
      platform: process.platform,
   });
} catch (error) {
   console.error(`Wiretap sidecar | cannot use a data folder: ${(error as Error).message}`);
   process.exit(1);
}

// The page origins the sidecar accepts: WIRETAP_FOUNDRY_ORIGIN, else the address in Foundry's options file, else
// Foundry's default address; an unusable WIRETAP_FOUNDRY_ORIGIN exits before listening.
let foundry: FoundryOrigins;
try {
   foundry = resolveFoundryOrigins({
      userData: dataFolder.userData,
      env: process.env,
      readOptions: (file) => fs.readFileSync(file, 'utf8'),
   });
} catch (error) {
   console.error(`Wiretap sidecar | cannot use WIRETAP_FOUNDRY_ORIGIN: ${(error as Error).message}`);
   process.exit(1);
}

// The started sidecar: its ports bind asynchronously, so `ready` settles once both are bound or one fails. With
// `--agent` it also reads the agent file and starts the agent browser once both ports are bound.
const server: { ready: Promise<void>; dispose: () => Promise<void> } = createWiretapServer(
   port,
   mcpPort,
   mode,
   {
      dataFolder: dataFolder.folder,
      allowedOrigins: foundry.origins,
      backups: { userData: dataFolder.userData },
      ...(resolveAgent(process.argv.slice(2)) ? { agent: {} } : {}),
   },
);
// Tears down the PTY and both servers.
const { dispose }: { dispose: () => Promise<void> } = server;

// Status lines are printed only after both ports are bound; a bind failure logs, disposes and exits 1.
await awaitStartup(
   server,
   () => {
      console.log(`Wiretap sidecar | mode: ${mode}`);
      console.log(`Wiretap sidecar | data folder: ${dataFolder.folder}`);
      console.log(`Wiretap sidecar | Foundry page: ${foundry.origins.join(', ')} (from ${foundry.source})`);
      if (foundry.note !== undefined) {
         console.log(`Wiretap sidecar | Foundry options: ${foundry.note}; using the default address`);
      }
      console.log(`Wiretap sidecar | listening on http://127.0.0.1:${port}`);
      console.log(`Wiretap MCP | ready on http://127.0.0.1:${mcpPort}/mcp`);
      console.log(
         `Wiretap MCP | register once with:  claude mcp add --transport http wiretap http://127.0.0.1:${mcpPort}/mcp`,
      );
   },
   (code) => process.exit(code),
);

// Kill the PTY and close the servers on a graceful termination signal so the PTY child does not orphan. The
// process exits once the terminal's command has ended; a second signal of the same kind ends it at once. Node reports
// a closed console window as SIGHUP on Windows, and Windows ends the process about 5 s later, finished or not.
process.once('SIGINT', () => shutdown(dispose, (code) => process.exit(code)));
process.once('SIGTERM', () => shutdown(dispose, (code) => process.exit(code)));
process.once('SIGHUP', () => shutdown(dispose, (code) => process.exit(code)));
