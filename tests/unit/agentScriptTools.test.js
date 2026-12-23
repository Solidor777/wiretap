// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import { z } from 'zod';
import {
   DISABLE_SCRIPT_DESCRIPTION,
   SAVE_SCRIPT_DESCRIPTION,
   createAgentScriptTools,
} from '../../server/agentScriptTools.ts';
import { createAgentScriptStore } from '../../server/agentScripts.ts';
import { BridgeError } from '../../server/endpoints.ts';
import { closedGateState } from '../../shared/gates.js';
import { defaultBridgeSettings } from '../../shared/bridgeSettings.js';
import { OP_RUN_AGENT_SCRIPT } from '../../shared/protocol.js';
import { scratchRoot } from './backupTestHelpers.js';

/** @typedef {import('../../server/agentScripts.ts').AgentScriptStore} AgentScriptStore */
/** @typedef {import('../../server/agentScriptTools.ts').AgentScriptTools} AgentScriptTools */
/** @typedef {import('../../server/endpoints.ts').EndpointSnapshot} EndpointSnapshot */
/** @typedef {import('../../server/mcp.ts').ToolRegistration} ToolRegistration */
/** @typedef {import('@modelcontextprotocol/sdk/types.js').CallToolResult} CallToolResult */

/**
 * @typedef {object} FakeBridge
 * @property {import('vitest').Mock} snapshot - Answers `snap`, or undefined for a DOM call with no DOM endpoint.
 * @property {import('vitest').Mock} invokeWithImages - Answers every call with `{ doubled: 4 }` and no images unless
 * replaced.
 */

/** @type {string} Base64 text of the PNG signature, standing in for an image the client acked. */
const PNG_DATA = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');

/** @type {string} The connection key of the session the handlers under test belong to. */
const CONNECTION = 'abcdefghijklmnopqrstuv';

/**
 * The approval ask the handlers under test send; it is never called.
 * @returns {Promise<{ answer: 'deny', cause: 'cancelled' }>} A cancelled deny.
 */
const ASK = async () => ({
   answer: 'deny',
   cause: 'cancelled',
});

/**
 * Build the approval ask of a call.
 * @returns {typeof ASK} Always `ASK`.
 */
const ASK_FOR = () => ASK;

/** @type {{ signal: AbortSignal }} The SDK request context a call passes; the handlers read only its signal. */
const EXTRA = { signal: new AbortController().signal };

/** @type {EndpointSnapshot} The snapshot of the one GM endpoint the fake bridge reaches. */
let snap;

/** @type {boolean} Whether a DOM-capable endpoint is connected. */
let domConnected;

/** @type {FakeBridge} The fake Foundry bridge. */
let bridge;

/** @type {AgentScriptStore} The real store over a scratch root. */
let store;

/** @type {string[]} Every line the tools logged. */
let lines;

/** @type {(line: string) => void} The log sink that records each line. */
let log;

/** @type {AgentScriptTools} The tools under test. */
let tools;

/**
 * Build the arguments of a valid save of a script that doubles a number.
 * @param {object} [overrides] - Fields replacing the defaults.
 * @returns {Record<string, unknown>} The arguments.
 */
function saveArgs(overrides = {}) {
   return {
      name: 'double',
      description: 'Double a number.',
      inputSchema: {
         type: 'object',
         properties: {
            n: {
               type: 'number',
            },
         },
         required: ['n'],
         additionalProperties: false,
      },
      code: 'return args.n * 2; // MARKER_CODE_TEXT',
      requires: 'api',
      mutates: false,
      ...overrides,
   };
}

/**
 * Read the text of a tool result's first item.
 * @param {CallToolResult} result - What a tool handler answered.
 * @returns {string} The first item's text.
 */
function text(result) {
   return result.content[0].text;
}

/**
 * Find a registration by name.
 * @param {ToolRegistration[]} registrations - What `tools.fixed()` returned.
 * @param {string} name - The MCP name to look for.
 * @returns {ToolRegistration} The registration.
 */
function byName(registrations, name) {
   return registrations.find((registration) => registration.name === name);
}

/**
 * Call `save_script` of a session with no endpoint restriction.
 * @param {Record<string, unknown>} args - What the agent asks to save.
 * @returns {Promise<CallToolResult>} The result.
 */
function save(args) {
   return byName(tools.fixed(), 'save_script').handler(args);
}

/**
 * Call `disable_script` of a session with no endpoint restriction.
 * @param {Record<string, unknown>} args - The short name to disable.
 * @returns {Promise<CallToolResult>} The result.
 */
function disable(args) {
   return byName(tools.fixed(), 'disable_script').handler(args);
}

beforeEach(() => {
   snap = {
      socketId: 's1',
      gateState: {
         ...closedGateState(),
         allowAgentScripts: true,
      },
      settings: defaultBridgeSettings(),
      skillsPushed: true,
   };
   domConnected = true;
   bridge = {
      snapshot: vi.fn((options) => (options?.dom && !domConnected ? undefined : snap)),
      invokeWithImages: vi.fn(async () => ({
         result: { doubled: 4 },
         images: [],
         kind: 'agent',
      })),
   };
   lines = [];
   log = (line) => {
      lines.push(line);
   };
   store = createAgentScriptStore({
      dataFolder: scratchRoot('agent-script-tools'),
      log,
   });
   tools = createAgentScriptTools({
      bridge,
      store,
      log,
   });
});

describe('save_script and disable_script', () => {
   it('defines save_script with the user-interaction flag and disable_script without it', () => {
      const [saveTool, disableTool] = tools.fixed();
      expect([
         saveTool.name,
         disableTool.name,
      ]).toEqual([
         'save_script',
         'disable_script',
      ]);
      expect(saveTool.requiresUserInteraction).toBe(true);
      expect(disableTool.requiresUserInteraction).toBeUndefined();
      expect(saveTool.description).toBe(SAVE_SCRIPT_DESCRIPTION);
      expect(disableTool.description).toBe(DISABLE_SCRIPT_DESCRIPTION);
      expect(saveTool.description.length).toBeLessThanOrEqual(160);
      expect(disableTool.description.length).toBeLessThanOrEqual(160);
      expect(Object.keys(saveTool.inputSchema).sort()).toEqual([
         'budgetBytes',
         'code',
         'description',
         'gate',
         'inputSchema',
         'mutates',
         'name',
         'requires',
      ]);
      expect(Object.keys(disableTool.inputSchema)).toEqual(['name']);
   });

   it('saves through the store and acks the name and version only', async () => {
      const result = await save(saveArgs());
      expect(JSON.parse(text(result))).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
      });
      expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
      expect(text(result)).not.toContain('MARKER_CODE_TEXT');
      expect(text(result)).not.toContain(store.find('agent__double').entry.sha256);
   });

   it('refuses save_script while the endpoint reports allowAgentScripts closed, in at most 256 bytes', async () => {
      snap.gateState = closedGateState();
      const result = await save(saveArgs());
      expect(result.isError).toBe(true);
      expect(text(result).startsWith('GATE_DENIED: ')).toBe(true);
      expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
      expect(fs.existsSync(store.file)).toBe(false);
   });

   it('answers NO_ENDPOINT for both tools when no GM endpoint is connected', async () => {
      bridge.snapshot.mockReturnValue(undefined);
      expect(text(await save(saveArgs())).startsWith('NO_ENDPOINT: ')).toBe(true);
      expect(text(await disable({ name: 'double' })).startsWith('NO_ENDPOINT: ')).toBe(true);
      expect(fs.existsSync(store.file)).toBe(false);
   });

   it('disables whatever the gate says', async () => {
      await save(saveArgs());
      snap.gateState = closedGateState();
      expect(JSON.parse(text(await disable({ name: 'double' })))).toEqual({
         ok: true,
         name: 'agent__double',
         disabled: 1,
      });
      expect(tools.listed()).toEqual([]);
   });

   it('names what to change in a refused save, writes nothing and never quotes the code', async () => {
      const result = await save(saveArgs({
         name: 'Bad',
         code: '// MARKER_CODE_TEXT',
      }));
      expect(result.isError).toBe(true);
      expect(text(result).startsWith('AGENT_SCRIPT_INVALID: ')).toBe(true);
      expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
      expect(text(result)).not.toContain('MARKER_CODE_TEXT');
      expect(fs.existsSync(store.file)).toBe(false);
   });

   it('accepts a description over 240 characters and a budget over 16000 in the save_script arguments', () => {
      /** @type {z.ZodObject} The argument schema the MCP SDK validates a save_script call against. */
      const schema = z.object(byName(tools.fixed(), 'save_script').inputSchema);
      expect(schema.safeParse(saveArgs({
         description: 'd'.repeat(241),
         budgetBytes: 20_000,
      })).success).toBe(true);
   });

   it.each([
      [
         'a description over 240 characters',
         { description: 'd'.repeat(241) },
         'description is 241 characters, over the 240-character guideline',
      ],
      [
         'a result budget over 16000 bytes, clamped to 16000',
         { budgetBytes: 20_000 },
         'result.budgetBytes is 20000, over the 16000-byte result cap; the cap applies',
      ],
      [
         'code over 8000 bytes',
         { code: '// MARKER_CODE_TEXT ' + '€'.repeat(2667) },
         'code is 8021 bytes, over the 8000-byte guideline',
      ],
   ])('saves %s, returns the warning in the ack and logs it', async (_label, overrides, warning) => {
      const result = await save(saveArgs(overrides));
      expect(result.isError).toBeUndefined();
      expect(JSON.parse(text(result))).toEqual({
         ok: true,
         name: 'agent__double',
         version: 1,
         warnings: [warning],
      });
      expect(text(result)).not.toContain('MARKER_CODE_TEXT');
      expect(store.find('agent__double').entry.version).toBe(1);
      expect(store.find('agent__double').tool.budgetBytes).toBeLessThanOrEqual(16_000);
      expect(lines).toContain(`Wiretap sidecar | agent script agent__double version 1 warning: ${warning}`);
   });

   it('cuts a refusal whose code and store message pass 256 bytes to 256 bytes in all', async () => {
      /** @type {string} A store refusal message at the store's own 256-byte bound. */
      const message = 'é'.repeat(128);
      const capped = createAgentScriptTools({
         bridge,
         log,
         store: {
            ...store,
            save: () => ({
               ok: false,
               code: 'AGENT_SCRIPT_INVALID',
               message,
            }),
         },
      });
      const result = await byName(capped.fixed(), 'save_script').handler(saveArgs());
      expect(Buffer.byteLength('AGENT_SCRIPT_INVALID: ' + message)).toBeGreaterThan(256);
      expect(result.isError).toBe(true);
      expect(text(result).startsWith('AGENT_SCRIPT_INVALID: éé')).toBe(true);
      expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
      expect(text(result)).not.toContain('\u{FFFD}');
   });

   it('answers a disable of a name with no enabled script in at most 256 bytes', async () => {
      const result = await disable({ name: 'x'.repeat(43) });
      expect(result.isError).toBe(true);
      expect(text(result).startsWith('AGENT_SCRIPT_NOT_FOUND: ')).toBe(true);
      expect(Buffer.byteLength(text(result))).toBeLessThanOrEqual(256);
   });
});

describe('saved tools', () => {
   it('lists an enabled script only while its requires can be routed', async () => {
      await save(saveArgs({ name: 'on_api' }));
      await save(saveArgs({
         name: 'on_dom',
         requires: 'dom',
      }));
      domConnected = false;
      expect(tools.listed().map((tool) => tool.name)).toEqual(['agent__on_api']);
      expect(bridge.snapshot).toHaveBeenCalledWith({ dom: true });
      tools.listed('human');
      expect(bridge.snapshot).toHaveBeenCalledWith({
         endpoint: 'human',
         dom: false,
      });
      domConnected = true;
      expect(tools.listed().map((tool) => tool.name)).toEqual([
         'agent__on_api',
         'agent__on_dom',
      ]);
   });

   it('sends the code, hash, definition and arguments of the enabled version to the routed endpoint', async () => {
      await save(saveArgs());
      const listing = store.find('agent__double');
      const result = await tools.handler(listing.tool, 'human', CONNECTION, ASK_FOR)({ n: 2 }, EXTRA);
      expect(bridge.invokeWithImages).toHaveBeenCalledWith(OP_RUN_AGENT_SCRIPT, {
         name: 'agent__double',
         version: 1,
         sha256: listing.entry.sha256,
         code: listing.entry.code,
         definition: listing.definition,
         args: {
            n: 2,
         },
      }, {
         endpoint: 'human',
         dom: false,
         replyWaitMs: 10_000,
         connection: CONNECTION,
         signal: EXTRA.signal,
         ask: ASK,
      });
      expect(text(result)).toBe('{"doubled":4}');
   });

   it('reports the kind of the endpoint that ran a call, and none for a call that failed', async () => {
      await save(saveArgs());
      const saved = store.find('agent__double').tool;
      /** @type {string[]} The kinds the handler reported. */
      const ran = [];
      /**
       * Record one reported kind.
       * @param {string} kind - The kind the handler reported.
       * @returns {void}
       */
      const report = (kind) => {
         ran.push(kind);
      };
      await tools.handler(saved, undefined, CONNECTION, ASK_FOR, report)({ n: 2 }, EXTRA);
      bridge.invokeWithImages.mockRejectedValueOnce(new BridgeError('OP_FAILED', 'the script threw'));
      await expect(tools.handler(saved, undefined, CONNECTION, ASK_FOR, report)({ n: 2 }, EXTRA)).rejects
         .toMatchObject({ code: 'OP_FAILED' });
      expect(ran).toEqual(['agent']);
   });

   it('sends the MCP request signal, the connection key and the approval ask with a saved tool call', async () => {
      await save(saveArgs());
      const saved = store.find('agent__double').tool;
      const controller = new AbortController();
      await tools.handler(saved, undefined, CONNECTION, ASK_FOR)({ n: 2 }, { signal: controller.signal });
      expect(bridge.invokeWithImages.mock.calls[0][2].signal).toBe(controller.signal);
      expect(bridge.invokeWithImages.mock.calls[0][2].connection).toBe(CONNECTION);
      expect(bridge.invokeWithImages.mock.calls[0][2].ask).toBe(ASK);
   });

   it('routes a DOM script with dom set and answers a string result as it is', async () => {
      await save(saveArgs({ requires: 'dom' }));
      bridge.invokeWithImages.mockResolvedValue({ result: 'done', images: [] });
      const result = await tools.handler(store.find('agent__double').tool, undefined, CONNECTION, ASK_FOR)(
         { n: 2 },
         EXTRA,
      );
      expect(bridge.invokeWithImages.mock.calls[0][2]).toEqual({
         dom: true,
         replyWaitMs: 10_000,
         connection: CONNECTION,
         signal: EXTRA.signal,
         ask: ASK,
      });
      expect(text(result)).toBe('done');
   });

   it('answers the images of the client after the text item', async () => {
      await save(saveArgs());
      bridge.invokeWithImages.mockResolvedValueOnce({
         result: { doubled: 4 },
         images: [
            {
               data: PNG_DATA,
               mimeType: 'image/png',
            },
         ],
      });
      const result = await tools.handler(store.find('agent__double').tool, undefined, CONNECTION, ASK_FOR)(
         { n: 2 },
         EXTRA,
      );
      expect(result.content).toEqual([
         {
            type: 'text',
            text: '{"doubled":4}',
         },
         {
            type: 'image',
            data: PNG_DATA,
            mimeType: 'image/png',
         },
      ]);
   });

   it('answers a missing result as null and throws the error of a failed call', async () => {
      await save(saveArgs());
      const saved = store.find('agent__double').tool;
      bridge.invokeWithImages.mockResolvedValueOnce({ result: undefined, images: [] });
      expect(text(await tools.handler(saved, undefined, CONNECTION, ASK_FOR)({ n: 2 }, EXTRA))).toBe('null');
      bridge.invokeWithImages.mockRejectedValueOnce(new BridgeError('OP_FAILED', 'the script threw'));
      await expect(tools.handler(saved, undefined, CONNECTION, ASK_FOR)({ n: 2 }, EXTRA)).rejects.toMatchObject({
         code: 'OP_FAILED',
         message: 'the script threw',
      });
   });

   it('refuses a call of a disabled or replaced version without sending', async () => {
      await save(saveArgs());
      const first = store.find('agent__double').tool;
      await save(saveArgs({ code: 'return args.n * 3;' }));
      await expect(tools.handler(first, undefined, CONNECTION, ASK_FOR)({ n: 1 }, EXTRA)).rejects.toMatchObject({
         code: 'TOOL_GONE',
         message: 'The saved script was disabled or replaced; list the tools again.',
      });
      const second = store.find('agent__double').tool;
      await disable({ name: 'double' });
      await expect(tools.handler(second, undefined, CONNECTION, ASK_FOR)({ n: 1 }, EXTRA)).rejects.toMatchObject({
         code: 'TOOL_GONE',
      });
      expect(bridge.invokeWithImages).not.toHaveBeenCalled();
   });

   it('refuses a call whose stored code no longer matches its sha256, without sending', async () => {
      await save(saveArgs());
      const listing = store.find('agent__double');
      const tampered = createAgentScriptTools({
         bridge,
         log,
         store: {
            ...store,
            find: () => ({
               ...listing,
               entry: {
                  ...listing.entry,
                  code: 'return 0;',
               },
            }),
         },
      });
      await expect(
         tampered.handler(listing.tool, undefined, CONNECTION, ASK_FOR)({ n: 1 }, EXTRA),
      ).rejects.toMatchObject({
         code: 'AGENT_SCRIPT_HASH_MISMATCH',
         message: 'The saved code does not match its sha256; it is not run.',
      });
      expect(bridge.invokeWithImages).not.toHaveBeenCalled();
      expect(lines).toContain('Wiretap sidecar | agent script agent__double version 1 does not match its sha256; the '
         + 'call was refused');
   });

   it('waits timeoutMs plus 2 s for a script that declares and sets timeoutMs', async () => {
      await save(saveArgs({
         inputSchema: {
            type: 'object',
            properties: {
               timeoutMs: {
                  type: 'integer',
                  minimum: 1,
                  maximum: 60000,
               },
            },
         },
      }));
      await tools.handler(store.find('agent__double').tool, undefined, CONNECTION, ASK_FOR)({ timeoutMs: 5000 }, EXTRA);
      expect(bridge.invokeWithImages.mock.calls[0][2].replyWaitMs).toBe(7000);
   });

   it('lets a call already sent finish after a disable', async () => {
      await save(saveArgs());
      let answer;
      bridge.invokeWithImages.mockImplementation(() => new Promise((resolve) => {
         answer = resolve;
      }));
      const pending = tools.handler(store.find('agent__double').tool, undefined, CONNECTION, ASK_FOR)({ n: 2 }, EXTRA);
      await disable({ name: 'double' });
      answer({
         result: { doubled: 4 },
         images: [],
      });
      expect(text(await pending)).toBe('{"doubled":4}');
   });
});
