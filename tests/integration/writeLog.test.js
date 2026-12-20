// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closedGateState } from '../../shared/gates.js';
import { BRIDGE_RESTORE_PIECE, BRIDGE_WRITE_LOG, WRITTEN_UUIDS_KEY } from '../../shared/protocol.js';
import { createBackupStore } from '../../server/backups.ts';
import { fakeTrash, scratchRoot } from '../unit/backupTestHelpers.js';
import { createHarness, entry } from './mcpHarness.js';

/**
 * One line of the write log as the sidecar writes it.
 * @typedef {{ time: string, tool: string, endpoint: 'human' | 'agent' | null, session: string | null,
 * uuids: string[], uuidCount: number, paths: string[], pathCount: number, code: string, dryRun?: true }} LogLine
 */

describe('the sidecar write log', () => {
   /** @type {ReturnType<typeof createHarness>} The sidecar, fake GM clients and cleanup. */
   const harness = createHarness();
   /** @type {string} The scratch root of the sidecar's write log. */
   let root;
   /** @type {{ root: string, trash: Function }} The backup store options of the sidecar. */
   let backups;
   /** @type {Client[]} The SDK clients connected to the sidecar's own MCP server. */
   let clients = [];
   /** @type {Array<ReturnType<typeof ioClient>>} The sockets that never identify. */
   let strangers = [];

   beforeEach(async () => {
      root = scratchRoot('write-log-integration');
      /** @type {string} The scratch root of the sidecar's backup store. */
      const backupRoot = scratchRoot('write-log-backups');
      backups = {
         root: backupRoot,
         trash: fakeTrash(path.join(backupRoot, 'bin')),
      };
      await harness.start({
         serverOptions: {
            writeLog: { root },
            backups,
         },
      });
   });

   afterEach(async () => {
      for (const client of clients) {
         await client.close().catch(() => undefined);
      }
      clients = [];
      for (const socket of strangers) {
         socket.close();
      }
      strangers = [];
      await harness.cleanup();
   });

   /**
    * Connect an SDK client to the sidecar's own MCP server, the one the write log option reaches.
    * @param {string} [query] - Query string appended to the MCP URL.
    * @returns {Promise<Client>} The connected client.
    */
   async function connectSidecarClient(query = '') {
      /** @type {Client} The SDK client. */
      const client = new Client({
         name: 'test',
         version: '0.0.0',
      });
      clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(
         new URL(`http://127.0.0.1:${harness.sidecarMcpPort()}/mcp${query}`),
      ));
      return client;
   }

   /**
    * Read the lines of the write log file, oldest first; none while the file does not exist.
    * @returns {LogLine[]} The parsed lines.
    */
   function readLines() {
      /** @type {string} The log file path. */
      const file = path.join(root, '.wiretap', 'write-log.jsonl');
      if (!fs.existsSync(file)) {
         return [];
      }
      return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
   }

   /**
    * Wait until the write log holds at least a number of lines.
    * @param {number} count - The number of lines to wait for.
    * @returns {Promise<LogLine[]>} The lines once there are enough.
    */
   async function waitForLines(count) {
      await expect.poll(() => readLines().length, { timeout: 1000 }).toBeGreaterThanOrEqual(count);
      return readLines();
   }

   /**
    * Call a tool through an SDK client.
    * @param {Client} client - The SDK client.
    * @param {string} name - The tool name.
    * @param {object} [args] - The arguments.
    * @returns {Promise<object>} The tool result.
    */
   function call(client, name, args = { text: 'x' }) {
      return client.callTool({
         name,
         arguments: args,
      });
   }

   /**
    * Wait until an SDK client lists a tool.
    * @param {Client} client - The SDK client.
    * @param {string} name - The tool that must appear in the listing.
    * @returns {Promise<void>}
    */
   async function waitForTool(client, name) {
      await expect.poll(async () => (await client.listTools()).tools.map((tool) => tool.name), { timeout: 1000 })
         .toContain(name);
   }

   it('logs a mutating registry tool with the endpoint kind, the session and the ack uuids', async () => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: {
               created: [
                  {
                     uuid: 'Actor.MOCKACTOR0000001',
                     name: 'MOCK_NAME_A',
                  },
               ],
            },
         }),
      });
      await gm.register([entry('create_documents', { mutates: true })]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'create_documents');
      await call(client, 'create_documents');
      /** @type {LogLine} The one line of the call. */
      const [line] = await waitForLines(1);
      expect(line).toMatchObject({
         tool: 'create_documents',
         endpoint: 'human',
         code: 'OK',
         uuids: ['Actor.MOCKACTOR0000001'],
      });
      expect(typeof line.session).toBe('string');
      expect(JSON.stringify(readLines())).not.toContain('MOCK_NAME_A');
   });

   it('logs a change run through run_change_script like a direct call', async () => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: { uuid: 'Actor.MOCKACTOR0000001' },
         }),
      });
      await gm.register([entry('mock_write', { mutates: true })]);
      /** @type {Client} The dispatcher session. */
      const client = await connectSidecarClient('?tools=dispatcher');
      await expect.poll(async () => (await call(client, 'list_scripts', {})).content[0].text, { timeout: 1000 })
         .toContain('"mock_write"');
      /** @type {{ isError?: boolean, content: { text: string }[] }} The run tool's result. */
      const result = await call(client, 'run_change_script', {
         name: 'mock_write',
         args: { text: 'x' },
      });
      expect(result.isError, result.content[0].text).toBeFalsy();
      /** @type {LogLine[]} The lines of the log. */
      const lines = await waitForLines(1);
      expect(lines[0]).toMatchObject({
         tool: 'mock_write',
         code: 'OK',
         endpoint: 'human',
      });
      expect(lines[0].session).toMatch(/^[A-Za-z0-9_-]{22}$/);
   });

   it.each([
      [
         'place_tokens',
         {
            groups: [
               {
                  placed: 2,
                  tokens: [
                     {
                        id: 'TOKEN00000000001',
                        label: 't1',
                     },
                     {
                        id: 'TOKEN00000000002',
                        label: 't2',
                     },
                  ],
               },
            ],
         },
         [
            'Scene.MOCKSCENE0000001.Token.TOKEN00000000001',
            'Scene.MOCKSCENE0000001.Token.TOKEN00000000002',
            'Combat.MOCKCOMBAT000001.Combatant.MOCKCOMBATANT001',
         ],
      ],
      [
         'edit_tokens',
         { changed: 1 },
         [
            'Scene.MOCKSCENE0000001.Token.TOKEN00000000001',
            'Scene.MOCKSCENE0000001.Token.TOKEN00000000001.Actor.MOCKACTOR0000001.ActiveEffect.MOCKEFFECT000001',
         ],
      ],
      [
         'edit_conditions',
         {
            changed: 1,
            failed: 1,
            failures: [
               {
                  actor: 'Actor.MOCKACTOR0000002',
                  code: 'WRITE_NOT_APPLIED',
                  message: 'Foundry did not add condition prone.',
               },
            ],
         },
         ['Actor.MOCKACTOR0000001.ActiveEffect.MOCKEFFECT000001'],
      ],
      [
         'place_tiles',
         {
            tiles: [
               {
                  id: 'TILE000000000001',
                  label: 'i1',
               },
            ],
         },
         ['Scene.MOCKSCENE0000001.Tile.TILE000000000001'],
      ],
   ])('logs the documents %s wrote from the written-uuids list and shows the agent the result without it', async (
      name,
      shown,
      written,
   ) => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint, acking the tool's result. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: {
               ...shown,
               [WRITTEN_UUIDS_KEY]: written,
            },
         }),
      });
      await gm.register([entry(name, { mutates: true })]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, name);
      /** @type {{ content: Array<{ text: string }> }} What the agent is shown. */
      const result = await call(client, name);
      expect(JSON.parse(result.content[0].text)).toEqual(shown);
      expect(result.content[0].text).not.toContain(WRITTEN_UUIDS_KEY);
      /** @type {LogLine} The one line of the call. */
      const [line] = await waitForLines(1);
      expect(line).toMatchObject({
         tool: name,
         code: 'OK',
         uuids: written,
         uuidCount: written.length,
      });
   });

   it('does not log a tool whose definition says mutates false', async () => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: { uuid: 'Actor.MOCKACTOR0000002' },
         }),
      });
      await gm.register([
         entry('get_document'),
         entry('create_documents', { mutates: true }),
      ]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'create_documents');
      await call(client, 'get_document');
      await call(client, 'create_documents');
      await waitForLines(1);
      expect(readLines().map((line) => line.tool)).toEqual(['create_documents']);
   });

   it('logs a refused call with GATE_DENIED and a failed call with OP_FAILED', async () => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint, whose every invocation fails. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: false,
            error: {
               code: 'OP_FAILED',
               message: 'MOCK_FAILURE',
            },
         }),
      });
      await gm.register([
         entry('update_documents', {
            mutates: true,
            gate: 'allowUserWrites',
         }),
         entry('create_documents', { mutates: true }),
      ]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'create_documents');
      expect((await call(client, 'update_documents')).isError).toBe(true);
      await waitForLines(1);
      expect((await call(client, 'create_documents')).isError).toBe(true);
      /** @type {LogLine[]} The refused call's line, then the failed call's line. */
      const lines = await waitForLines(2);
      expect(lines.map((line) => [
         line.tool,
         line.code,
      ])).toEqual([
         [
            'update_documents',
            'GATE_DENIED',
         ],
         [
            'create_documents',
            'OP_FAILED',
         ],
      ]);
   });

   it('names the documents a failed call already wrote and shows the agent the error without them', async () => {
      /** @type {string[]} The documents the call wrote before it failed. */
      const written = [
         'Actor.MOCKACTOR0000001',
         'Scene.MOCKSCENE0000001.Token.TOKEN00000000001',
      ];
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint, whose every invocation fails. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: false,
            error: {
               code: 'WRITE_NOT_APPLIED',
               message: 'MOCK_FAILURE',
               [WRITTEN_UUIDS_KEY]: written,
               writtenCount: 30,
            },
         }),
      });
      await gm.register([entry('place_tokens', { mutates: true })]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'place_tokens');
      expect(await call(client, 'place_tokens')).toEqual({
         content: [
            {
               type: 'text',
               text: 'WRITE_NOT_APPLIED: MOCK_FAILURE',
            },
         ],
         isError: true,
      });
      /** @type {LogLine} The one line of the call. */
      const [line] = await waitForLines(1);
      expect(line).toMatchObject({
         tool: 'place_tokens',
         code: 'WRITE_NOT_APPLIED',
         uuids: written,
         uuidCount: 30,
      });
   });

   it('names no document for a call that failed before it wrote', async () => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint, whose every invocation fails. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: false,
            error: {
               code: 'ARGS_INVALID',
               message: 'MOCK_REFUSAL',
            },
         }),
      });
      await gm.register([entry('place_tokens', { mutates: true })]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'place_tokens');
      await call(client, 'place_tokens');
      expect((await waitForLines(1))[0]).toMatchObject({
         code: 'ARGS_INVALID',
         uuids: [],
         uuidCount: 0,
      });
   });

   it('names the documents a failed restore_backup wrote and shows the agent the error without them', async () => {
      /** @type {ReturnType<typeof createBackupStore>} A store over the sidecar's backup folder. */
      const store = createBackupStore(backups);
      /** @type {import('../../server/backups.ts').ResolvedFolder} The default folder. */
      const folder = {
         path: store.defaultFolder,
         kind: 'default',
      };
      store.checkFolder(folder, true);
      /** @type {import('../../server/backups.ts').BackupFileWriter} The writer of a backup of one document. */
      const writer = await store.createFile(folder);
      writer.append(Buffer.from('{"uuid":"Actor.MOCKACTOR0000001","documentName":"Actor","data":{"name":"MOCK_A"}}\n'));
      writer.finish({
         worldId: 'mock-world',
         foundryVersion: '14.364',
         systemId: 'mock-system',
         systemVersion: '1.0.0',
         note: '',
         documents: 1,
      });
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint, which stops at its time limit. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: false,
            error: {
               code: 'SCRIPT_TIMEOUT',
               message: 'MOCK_PARTLY_APPLIED',
               [WRITTEN_UUIDS_KEY]: ['Actor.MOCKACTOR0000001'],
               writtenCount: 1,
            },
         }),
      });
      gm.socket.on(BRIDGE_RESTORE_PIECE, (piece, reply) => {
         reply({ ok: true });
      });
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      /** @type {{ isError?: boolean, content: Array<{ text: string }> }} What the agent is shown. */
      const result = await call(client, 'restore_backup', { file: writer.file });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
         {
            type: 'text',
            text: 'SCRIPT_TIMEOUT: MOCK_PARTLY_APPLIED',
         },
      ]);
      expect((await waitForLines(1))[0]).toMatchObject({
         tool: 'restore_backup',
         code: 'SCRIPT_TIMEOUT',
         uuids: ['Actor.MOCKACTOR0000001'],
         uuidCount: 1,
      });
   });

   it('logs a batch as one line', async () => {
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: {
               results: [
                  { created: [{ uuid: 'Actor.MOCKACTOR0000003' }] },
                  {
                     updated: [
                        {
                           uuid: 'Actor.MOCKACTOR0000004',
                           changed: ['name'],
                        },
                     ],
                  },
               ],
            },
         }),
      });
      await gm.register([entry('batch', { mutates: true })]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'batch');
      await call(client, 'batch');
      /** @type {LogLine[]} The lines once the batch is logged. */
      const lines = await waitForLines(1);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
         tool: 'batch',
         code: 'OK',
         paths: ['name'],
      });
      expect([...lines[0].uuids].sort()).toEqual([
         'Actor.MOCKACTOR0000003',
         'Actor.MOCKACTOR0000004',
      ]);
   });

   it('logs restore_backup, delete_backup and save_script with endpoint null', async () => {
      await harness.connectGm();
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await call(client, 'restore_backup', { file: 'MOCK_MISSING.jsonl' });
      await waitForLines(1);
      await call(client, 'delete_backup', { file: 'MOCK_MISSING.jsonl' });
      await waitForLines(2);
      await call(client, 'save_script', {
         name: 'mock',
         description: 'A mock script.',
         inputSchema: { type: 'object' },
         code: 'return 1;',
         requires: 'api',
         mutates: true,
      });
      /** @type {LogLine[]} The three lines. */
      const lines = await waitForLines(3);
      expect(lines.map((line) => line.tool)).toEqual([
         'restore_backup',
         'delete_backup',
         'save_script',
      ]);
      for (const line of lines) {
         expect(line.endpoint, line.tool).toBeNull();
         expect(typeof line.session, line.tool).toBe('string');
         expect(typeof line.code, line.tool).toBe('string');
      }
   });

   it('logs a saved tool with the kind of the endpoint that ran it', async () => {
      /**
       * The person's GM tab, the only endpoint that can run it.
       * @type {Awaited<ReturnType<typeof harness.connectGm>>}
       */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: true,
            result: { created: [{ uuid: 'Actor.MOCKACTOR0000005' }] },
         }),
      });
      await gm.register([]);
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
      });
      /** @type {Client} The agent session, which routes to no endpoint kind in particular. */
      const client = await connectSidecarClient();
      await call(client, 'save_script', {
         name: 'mock_dom',
         description: 'A mock script that needs the page.',
         inputSchema: { type: 'object' },
         code: 'return 1;',
         requires: 'dom',
         mutates: true,
      });
      await waitForLines(1);
      await waitForTool(client, 'agent__mock_dom');
      await call(client, 'agent__mock_dom', {});
      /** @type {LogLine[]} The save's line, then the saved tool's line. */
      const lines = await waitForLines(2);
      expect(lines[1]).toMatchObject({
         tool: 'agent__mock_dom',
         endpoint: 'human',
         code: 'OK',
         uuids: ['Actor.MOCKACTOR0000005'],
      });
   });

   it('names the documents a failed saved tool already wrote and shows the agent the error without them', async () => {
      /** @type {string[]} The documents the script wrote before it failed. */
      const written = ['Actor.MOCKACTOR0000006'];
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint, whose every invocation fails. */
      const gm = await harness.connectGm({
         answer: () => ({
            ok: false,
            error: {
               code: 'OP_FAILED',
               message: 'MOCK_FAILURE',
               [WRITTEN_UUIDS_KEY]: written,
               writtenCount: 30,
            },
         }),
      });
      await gm.register([]);
      await gm.pushGates({
         ...closedGateState(),
         allowAgentScripts: true,
      });
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await call(client, 'save_script', {
         name: 'mock_fails',
         description: 'A mock script that writes and then fails.',
         inputSchema: { type: 'object' },
         code: 'return 1;',
         requires: 'api',
         mutates: true,
      });
      await waitForLines(1);
      await waitForTool(client, 'agent__mock_fails');
      expect(await call(client, 'agent__mock_fails', {})).toEqual({
         content: [
            {
               type: 'text',
               text: 'OP_FAILED: MOCK_FAILURE',
            },
         ],
         isError: true,
      });
      /** @type {LogLine[]} The save's line, then the saved tool's line. */
      const lines = await waitForLines(2);
      expect(lines[1]).toMatchObject({
         tool: 'agent__mock_fails',
         code: 'OP_FAILED',
         uuids: written,
         uuidCount: 30,
      });
   });

   it('answers bridge:writeLog for a registered GM endpoint, newest first', async () => {
      expect(BRIDGE_WRITE_LOG).toBe('bridge:writeLog');
      /** @type {Awaited<ReturnType<typeof harness.connectGm>>} The GM endpoint. */
      const gm = await harness.connectGm({
         answer: (request) => ({
            ok: true,
            result: { created: [{ uuid: `Actor.${request.params.arguments.text}` }] },
         }),
      });
      await gm.register([entry('create_documents', { mutates: true })]);
      /** @type {Client} The agent session. */
      const client = await connectSidecarClient();
      await waitForTool(client, 'create_documents');
      await call(client, 'create_documents', { text: 'MOCKFIRST' });
      await waitForLines(1);
      await call(client, 'create_documents', { text: 'MOCKSECOND' });
      await waitForLines(2);
      /** @type {{ ok: boolean, page: { entries: LogLine[] } }} The ack of the read. */
      const ack = await gm.socket.timeout(1000).emitWithAck(BRIDGE_WRITE_LOG, {});
      expect(ack.ok).toBe(true);
      expect(ack.page.entries.map((line) => line.uuids[0])).toEqual([
         'Actor.MOCKSECOND',
         'Actor.MOCKFIRST',
      ]);
   });

   it('refuses bridge:writeLog from a socket that is not a registered GM endpoint with NOT_GM', async () => {
      expect(BRIDGE_WRITE_LOG).toBe('bridge:writeLog');
      /** @type {ReturnType<typeof ioClient>} A socket that never identifies. */
      const stranger = ioClient(`http://127.0.0.1:${harness.server().io.httpServer.address().port}`);
      strangers.push(stranger);
      await new Promise((resolve) => stranger.on('connect', resolve));
      expect(await stranger.timeout(1000).emitWithAck(BRIDGE_WRITE_LOG, {})).toEqual({
         ok: false,
         code: 'NOT_GM',
      });
   });
});
