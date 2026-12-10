/**
 * The Wiretap e2e fixture module: a separate Foundry module that registers three plugin tools,
 * `wiretap-e2e-plugin__echo`, an image tool `wiretap-e2e-plugin__pixel` and an approval tool
 * `wiretap-e2e-plugin__approve`, and two skills, `guide` (plain) and
 * `risky` (frontmatter `allowed-tools`, which the GM must allow), through Wiretap's `wiretap.registerTools` hook.
 * The e2e run installs it into the Foundry data folder and enables it only for the spec that uses it. Plain browser
 * module, no imports.
 */

/**
 * @typedef {object} FixtureState
 * @property {boolean} setupSeenAtHook - Whether Foundry's `setup` hook had fired when the Wiretap hook fired.
 * @property {number} hookCalls - How many times the Wiretap hook fired on this client.
 * @property {number | null} apiVersion - The `apiVersion` the Wiretap hook passed; null before the hook fires.
 * @property {{ ok: boolean, name?: string, reason?: string } | null} outcome - What `registerTool` returned; null
 * before the hook fires.
 * @property {{ ok: boolean, name?: string, reason?: string } | null} pixelOutcome - What `registerTool` returned for
 * the image tool; null before the hook fires.
 * @property {{ ok: boolean, name?: string, reason?: string } | null} approveOutcome - What `registerTool` returned
 * for the approval tool; null before the hook fires.
 */

/**
 * @typedef {object} FixtureSkillState
 * @property {{ ok: boolean, name?: string, reason?: string } | null} outcome - What `registerSkill` resolved for the
 * `guide` skill; null until it resolves.
 * @property {{ ok: boolean, name?: string, reason?: string } | null} riskyOutcome - What `registerSkill` resolved for
 * the `risky` skill; null until it resolves.
 */

/** @type {string} This module's id from its module.json. */
const MODULE_ID = 'wiretap-e2e-plugin';

/** @type {boolean} Whether Foundry's `setup` hook has fired on this client. */
let setupSeen = false;

/** @type {FixtureState} What the spec reads back; the object `init` puts on the module's `api`. */
const state = {
   setupSeenAtHook: false,
   hookCalls: 0,
   apiVersion: null,
   outcome: null,
   pixelOutcome: null,
   approveOutcome: null,
};

/** @type {FixtureSkillState} What the spec reads back about the two skill registrations. */
const skillState = {
   outcome: null,
   riskyOutcome: null,
};

/** @type {string} A fixed 1x1 PNG as plain base64; the spec compares the image the agent receives with it. */
const PIXEL_PNG =
   'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * Return a fixed 1x1 PNG beside a small result through Wiretap's image result shape.
 * @param {object} args - The validated arguments (none).
 * @param {{ shape: { images: Function } }} ctx - The Wiretap call context.
 * @returns {object} The result with its image.
 */
function pixelHandler(args, ctx) {
   return ctx.shape.images({ ok: true }, [
      {
         data: PIXEL_PNG,
         mimeType: 'image/png',
      },
   ]);
}

/**
 * Ask the GM to approve a change to one fixture item named by the call's label through Wiretap's core call, stop when
 * the call was cancelled meanwhile, and return the label.
 * @param {{ label: string }} args - The validated arguments.
 * @param {{ core: { approveChange: Function, stopIfCancelled: Function } }} ctx - The Wiretap call context.
 * @returns {Promise<{ approved: string }>} The approved label.
 * @throws {Error} `APPROVAL_DENIED` when the GM denies or the call is cancelled, `GATE_DENIED` under Always deny.
 */
async function approveHandler(args, ctx) {
   await ctx.core.approveChange({
      area: 'world',
      action: 'change',
      items: [
         {
            label: args.label,
            type: 'Fixture item',
         },
      ],
      reason: 'MOCK_REASON',
   });
   ctx.core.stopIfCancelled();
   return { approved: args.label };
}

/**
 * Create one Actor named by the call's text through Wiretap's guarded create, and echo the text.
 * @param {{ text: string }} args - The validated arguments.
 * @param {{ core: { createDocuments: Function } }} ctx - The Wiretap call context.
 * @returns {Promise<{ echo: string, created: object[] }>} The text and the acknowledgement rows of the created Actor.
 */
async function handler(args, ctx) {
   /** @type {string} The first concrete Actor subtype of the world's system, or `base` when it has none. */
   const type = (game.documentTypes.Actor ?? []).find((entry) => entry !== CONST.BASE_DOCUMENT_TYPE) ?? 'base';
   /** @type {object[]} The acknowledgement rows of the created Actor. */
   const rows = await ctx.core.createDocuments({
      documentName: 'Actor',
      data: [
         {
            name: args.text,
            type,
         },
      ],
   });
   return {
      echo: args.text,
      created: rows,
   };
}

Hooks.once('init', () => {
   game.modules.get(MODULE_ID).api = {
      state,
      skillState,
      pixelPng: PIXEL_PNG,
   };
});

Hooks.once('setup', () => {
   setupSeen = true;
});

Hooks.on('wiretap.registerTools', (api) => {
   state.hookCalls += 1;
   state.setupSeenAtHook = setupSeen;
   state.apiVersion = api.apiVersion;
   state.outcome = api.registerTool({
      moduleId: MODULE_ID,
      name: 'echo',
      version: '1.0.0',
      description: 'E2E fixture: creates an Actor named by text and echoes the text.',
      inputSchema: {
         type: 'object',
         properties: {
            text: {
               type: 'string',
               minLength: 1,
               maxLength: 64,
            },
         },
         required: ['text'],
         additionalProperties: false,
      },
      mutates: true,
      requires: 'api',
      handler,
   });
   state.pixelOutcome = api.registerTool({
      moduleId: MODULE_ID,
      name: 'pixel',
      version: '1.0.0',
      description: 'E2E fixture: returns a fixed 1x1 PNG image.',
      inputSchema: {
         type: 'object',
         properties: {},
         additionalProperties: false,
      },
      mutates: false,
      requires: 'api',
      handler: pixelHandler,
   });
   state.approveOutcome = api.registerTool({
      moduleId: MODULE_ID,
      name: 'approve',
      version: '1.0.0',
      description: 'Asks the GM to approve a change to a named fixture item, then returns the label.',
      inputSchema: {
         type: 'object',
         properties: {
            label: { type: 'string' },
         },
         required: ['label'],
         additionalProperties: false,
      },
      mutates: true,
      requires: 'api',
      handler: approveHandler,
   });
   api.registerSkill({
      moduleId: MODULE_ID,
      name: 'guide',
      files: [
         'skills/guide/SKILL.md',
         'skills/guide/references/note.md',
      ],
   }).then((outcome) => {
      skillState.outcome = outcome;
   });
   api.registerSkill({
      moduleId: MODULE_ID,
      name: 'risky',
      files: ['skills/risky/SKILL.md'],
   }).then((outcome) => {
      skillState.riskyOutcome = outcome;
   });
});
