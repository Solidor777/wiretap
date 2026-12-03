import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getBudget } from '$shared/budgets.js';
import { gateDenial, closedGateState } from '$shared/gates.js';
import { AGENT_SCRIPT_HASH_MISMATCH, AGENT_SCRIPT_INVALID, GATE_DENIED, OP_FAILED } from '$shared/protocol.js';
import { sha256Hex } from '$shared/skills.js';
import { createRunAgentScript } from '~/bridge/scripts/agentScript.js';
import { SCRIPT_TIMEOUT_MS } from '~/bridge/scripts/callTool.js';
import { ImageResult } from '~/bridge/scripts/imageResult.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { script } from './scriptFixtures.js';

/**
 * The saved code most cases run: it doubles `args.n` and reports whether `ctx.core` is the script core.
 * @type {string}
 */
const CODE = 'return { doubled: args.n * 2, hasCore: typeof ctx.core.readDocument === "function" };';

/** @type {Record<string, unknown>} The stored gate setting values the fake game returns. */
let stored;

/** @type {(params: unknown) => Promise<unknown>} The `runAgentScript` op handler under test. */
let run;

beforeEach(() => {
   stored = { allowAgentScripts: true };
   globalThis.game = {
      settings: {
         get: (module, key) => {
            if (!Object.hasOwn(stored, key)) {
               return key === 'allowedPluginModules' ? '' : false;
            }
            const value = stored[key];
            if (value instanceof Error) {
               throw value;
            }
            return value;
         },
      },
   };
   globalThis.foundry = { utils: { AsyncFunction: (async function () {}).constructor } };
   run = createRunAgentScript({
      log: () => {},
      slots: { running: 0 },
   });
});

afterEach(() => {
   delete globalThis.game;
   delete globalThis.foundry;
   vi.useRealTimers();
});

/**
 * Build a valid `runAgentScript` request, with fields replaced by `overrides`. A `code` override without a
 * `sha256` one is hashed, so the request stays valid apart from what the case changes.
 * @param {Record<string, unknown>} [overrides] - Request fields replacing the defaults.
 * @returns {Record<string, unknown>} The request params.
 */
function params(overrides = {}) {
   /** @type {string} The code the request carries. */
   const code = typeof overrides.code === 'string' ? overrides.code : CODE;
   return {
      name: 'agent__double',
      version: 1,
      sha256: sha256Hex(code),
      code,
      definition: script('agent__double', {
         inputSchema: {
            type: 'object',
            properties: { n: { type: 'number' } },
            required: ['n'],
            additionalProperties: false,
         },
      }),
      args: { n: 2 },
      ...overrides,
   };
}

/**
 * Wait for a call and return the rejection it produced.
 * @param {Promise<unknown>} promise - The call.
 * @returns {Promise<Error>} The error the call rejected with.
 */
async function failure(promise) {
   try {
      await promise;
   } catch (error) {
      return error;
   }
   throw new Error('the call succeeded');
}

/**
 * A definition whose input schema declares no properties.
 * @param {Record<string, unknown>} [overrides] - Definition fields replacing the defaults.
 * @returns {object} The definition of `agent__double`.
 */
function emptySchemaScript(overrides = {}) {
   return script('agent__double', {
      inputSchema: {
         type: 'object',
         properties: {},
      },
      ...overrides,
   });
}

describe('runAgentScript', () => {
   it('runs the code as an async function of ctx and args and returns its result', async () => {
      await expect(run(params())).resolves.toEqual({
         doubled: 4,
         hasCore: true,
      });
   });

   it('refuses every call while allowAgentScripts is off in this client, before anything else is checked', async () => {
      stored.allowAgentScripts = false;
      /** @type {Record<string, unknown>} A request that fails the hash, compile, definition and argument checks. */
      const request = params({
         code: 'return 1 +;',
         sha256: '0'.repeat(64),
         definition: script('agent__double', { requires: 'none' }),
         args: { n: 'two' },
      });
      const error = await failure(run(request));
      expect(error).toBeInstanceOf(ScriptError);
      expect(error.code).toBe(GATE_DENIED);
      expect(error.message).toBe(gateDenial(closedGateState(), 'allowAgentScripts').message);
   });

   it('refuses code whose sha256 does not match, without running it', async () => {
      const ran = vi.fn();
      globalThis.ran = ran;
      try {
         const error = await failure(
            run(
               params({
                  code: 'globalThis.ran();',
                  sha256: sha256Hex('return 1;'),
               }),
            ),
         );
         expect(error.code).toBe(AGENT_SCRIPT_HASH_MISMATCH);
         expect(ran).not.toHaveBeenCalled();
      } finally {
         delete globalThis.ran;
      }
   });

   it('answers code that does not compile with a fixed text that never quotes the code', async () => {
      const error = await failure(run(params({ code: 'return MARKER_CODE_TEXT +;' })));
      expect(error.code).toBe(AGENT_SCRIPT_INVALID);
      expect(error.message).toBe('The saved code does not compile; save a corrected version.');
   });

   it('refuses a definition the registry refuses, and a malformed request', async () => {
      const refused = await failure(run(params({ definition: script('agent__double', { requires: 'none' }) })));
      expect(refused.code).toBe(AGENT_SCRIPT_INVALID);
      expect(refused.message.startsWith('The saved definition is refused: ')).toBe(true);
      /** @type {unknown[]} Requests that do not have the shape of a run. */
      const malformed = [
         null,
         params({ version: 0 }),
         params({ sha256: 'ABC' }),
         params({ definition: script('agent__other') }),
         params({ args: [] }),
      ];
      for (const bad of malformed) {
         expect((await failure(run(bad))).code).toBe(OP_FAILED);
      }
   });

   it('validates the arguments against the saved schema before the code runs', async () => {
      const error = await failure(run(params({ args: { n: 'two' } })));
      expect(error.code).toBe('ARGS_INVALID');
   });

   it('judges the entry gate from this client', async () => {
      const gated = params({
         definition: emptySchemaScript({ gate: 'allowUserWrites' }),
         args: {},
      });
      expect((await failure(run(gated))).code).toBe(GATE_DENIED);
      stored.allowUserWrites = true;
      await expect(run(gated)).resolves.toEqual({
         doubled: null,
         hasCore: true,
      });
   });

   it('stops a script at 8 s unless it declares and sets timeoutMs', async () => {
      vi.useFakeTimers();
      /** @type {string} Code that never settles. */
      const hanging = 'await new Promise(() => {});';
      const plainError = failure(
         run(
            params({
               code: hanging,
               args: {},
               definition: emptySchemaScript(),
            }),
         ),
      );
      await vi.advanceTimersByTimeAsync(SCRIPT_TIMEOUT_MS);
      expect((await plainError).code).toBe('SCRIPT_TIMEOUT');
      const declared = script('agent__double', {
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
      });
      const long = failure(
         run(
            params({
               code: hanging,
               args: { timeoutMs: 20000 },
               definition: declared,
            }),
         ),
      );
      /** @type {boolean} Whether the long call has settled. */
      let settled = false;
      long.then(() => {
         settled = true;
      });
      await vi.advanceTimersByTimeAsync(SCRIPT_TIMEOUT_MS);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(12000);
      expect((await long).code).toBe('SCRIPT_TIMEOUT');
   });

   it('answers a thrown error and an unserializable result like any script', async () => {
      await expect(run(params({ code: 'throw new Error("boom");' }))).rejects.toThrow('boom');
      expect((await failure(run(params({ code: 'return 10n;' })))).code).toBe('RESULT_INVALID');
   });

   it('shares the concurrency slots with callTool', async () => {
      const slots = { running: getBudget('SCRIPT_CONCURRENCY_MAX').value };
      const busy = createRunAgentScript({
         log: () => {},
         slots,
      });
      expect((await failure(busy(params()))).code).toBe('SCRIPT_BUSY');
      expect(slots.running).toBe(getBudget('SCRIPT_CONCURRENCY_MAX').value);
   });

   it('logs no description warning on a call, and still passes the script\'s own log lines', async () => {
      /** @type {string[]} The lines the per-call registry and the script wrote. */
      const lines = [];
      run = createRunAgentScript({
         log: (line) => lines.push(line),
         slots: { running: 0 },
      });
      /** @type {string} A description of 200 characters, over the 160-character target and under the limit. */
      const description = 'D'.repeat(200);
      await expect(
         run(
            params({
               code: 'ctx.log("Wiretap | saved script line"); return args.n;',
               definition: script('agent__double', {
                  description,
                  inputSchema: {
                     type: 'object',
                     properties: { n: { type: 'number' } },
                     required: ['n'],
                     additionalProperties: false,
                  },
               }),
            }),
         ),
      ).resolves.toBe(2);
      expect(lines).toEqual(['Wiretap | saved script line']);
   });

   it('never puts the code in an error message', async () => {
      /** @type {string} Text that appears only in the code. */
      const marker = 'MARKER_CODE_TEXT';
      /** @type {Record<string, unknown>[]} Calls that fail at compile, hash, definition and argument checks. */
      const cases = [
         params({ code: marker + ' +;' }),
         params({
            code: '// ' + marker,
            sha256: '0'.repeat(64),
         }),
         params({
            code: '// ' + marker,
            definition: script('agent__double', { requires: 'none' }),
         }),
         params({
            code: '// ' + marker,
            args: { n: 'x' },
         }),
      ];
      /** @type {ScriptError[]} The failure of each case, in the order of `cases`. */
      const errors = [];
      for (const call of cases) {
         errors.push(await failure(run(call)));
      }
      for (const error of errors) {
         expect(error.message).not.toContain(marker);
      }
      // The compile failure gives the same code, so the message prefix proves the definition check was reached.
      expect(errors[2].code).toBe(AGENT_SCRIPT_INVALID);
      expect(errors[2].message.startsWith('The saved definition is refused: ')).toBe(true);
   });
});

describe('runAgentScript: images', () => {
   it('lets a saved script return an image through ctx.shape.images', async () => {
      /** @type {string} The base64 of a PNG signature and the start of a header chunk. */
      const png = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52));
      /** @type {unknown} The op's outcome. */
      const outcome = await run(
         params({
            code: 'return ctx.shape.images({}, [{ data: args.png, mimeType: "image/png" }]);',
            definition: script('agent__double', {
               inputSchema: {
                  type: 'object',
                  properties: { png: { type: 'string' } },
                  required: ['png'],
                  additionalProperties: false,
               },
            }),
            args: { png },
         }),
      );
      expect(outcome).toBeInstanceOf(ImageResult);
      expect(outcome.images).toEqual([
         {
            data: png,
            mimeType: 'image/png',
         },
      ]);
   });
});

describe('runAgentScript: invocation', () => {
   it('passes the invocation to the call, so its signal reaches ctx.signal', async () => {
      const controller = new AbortController();
      const code = 'return { aborted: ctx.signal.aborted };';
      controller.abort();
      await expect(run(
         params({
            code,
            definition: emptySchemaScript(),
            args: {},
         }),
         {
            requestId: 'r1',
            pieces: {},
            signal: controller.signal,
            hold: {
               begin: vi.fn(),
               end: vi.fn(),
            },
         },
      )).resolves.toEqual({ aborted: true });
   });
});
