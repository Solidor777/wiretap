import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GATE_DENIED, WRITTEN_UUIDS_KEY } from '$shared/protocol.js';
import { APPROVAL_DENIED, DETAIL_WARN_CHARS, permissionDenial } from '$shared/writePermissions.js';
import { createCallApproval } from '~/bridge/approvals/callApproval.js';
import { createGrantStore } from '~/bridge/approvals/grants.js';
import { editConditions } from '~/bridge/scripts/conditions.js';

/** @type {string} The uuid of the world actor named captain. */
const CAPTAIN = 'Actor.ACTOR00000000002';

/** @type {string} The uuid of the world actor named scout. */
const SCOUT = 'Actor.ACTOR00000000004';

/** @type {string} The uuid of the world scene. */
const SCENE = 'Scene.SCENE00000000001';

/** @type {string} The uuid of the unlinked token on the world scene. */
const UNLINKED = SCENE + '.Token.TOKEN00000000001';

/** @type {string} The uuid of the unlinked token's synthetic actor. */
const SYNTHETIC = UNLINKED + '.Actor.ACTOR00000000001';

/** @type {string} The uuid of the token on the world scene linked to the captain. */
const LINKED = SCENE + '.Token.TOKEN00000000003';

/** @type {string} The uuid of the token on the world scene with no actor. */
const ACTORLESS = SCENE + '.Token.TOKEN00000000006';

/** @type {string} The uuid of the compendium actor. */
const PACKED_ACTOR = 'Compendium.world.monsters.Actor.ACTOR00000000009';

/** @type {string} The uuid of the compendium scene. */
const PACKED_SCENE = 'Compendium.world.maps.Scene.SCENE00000000002';

/** @type {string} The uuid of the token on the compendium scene linked to the captain. */
const PACKED_LINKED = PACKED_SCENE + '.Token.TOKEN00000000007';

/** @type {string} The uuid of the unlinked token on the compendium scene. */
const PACKED_UNLINKED = PACKED_SCENE + '.Token.TOKEN00000000008';

/** @type {string} The uuid of the journal entry. */
const JOURNAL = 'JournalEntry.JOURNAL000000001';

/** @type {string} A configured condition id holding a real zero-width space (U+200B). */
const ZWID = 'zero' + String.fromCharCode(0x200b) + 'width';

/** @type {Record<string, unknown>} Stored setting values keyed by setting name. */
let stored;

/** @type {Map<string, object>} The documents `fromUuid` finds, by uuid. */
let table;

/** @type {import('vitest').Mock} Foundry's own toggle, shared by every actor unless a test gives one its own. */
let coreToggle;

/** @type {import('vitest').Mock} The fake approval service's request; it approves each question once. */
let request;

/** @type {Set<string>} The uuids the call's writes record. */
let written;

/** @type {AbortController} The call's abort controller, whose signal the approval checks for a cancel. */
let controller;

/** @type {object} The call approval the tool receives. */
let approval;

/** @type {object} The world actor named captain. */
let captain;

/** @type {object} The world actor named scout. */
let scout;

/** @type {object} The synthetic actor of the unlinked token on the world scene. */
let synthetic;

/**
 * Make a mock actor with no effects, items or statuses, using Foundry's own toggle.
 * @param {string} uuid - The actor's uuid; its last segment is the id.
 * @param {object | null} parent - The token of a synthetic actor, or null for a world actor.
 * @param {string | null} pack - The compendium the actor is in, or null.
 * @returns {object} The mock actor.
 */
function makeActor(uuid, parent, pack) {
   return {
      id: uuid.split('.').at(-1),
      uuid,
      documentName: 'Actor',
      name: 'MOCK_Actor ' + uuid.split('.').at(-1),
      parent,
      pack,
      statuses: new Set(),
      effects: [],
      items: [],
      toggleStatusEffect: coreToggle,
   };
}

/**
 * Make a mock token.
 * @param {string} uuid - The token's uuid; its last segment is the id.
 * @param {object} scene - The scene the token is on.
 * @param {object | null} actor - The token's actor, or null.
 * @returns {object} The mock token.
 */
function makeToken(uuid, scene, actor) {
   return {
      id: uuid.split('.').at(-1),
      uuid,
      documentName: 'Token',
      name: 'MOCK_Token ' + uuid.split('.').at(-1),
      parent: scene,
      pack: scene.pack,
      actor,
   };
}

/**
 * Give an actor an active effect that carries one status, as a condition turned on earlier.
 * @param {object} actor - The mock actor.
 * @param {string} id - The status id.
 * @param {string} [copy] - Tells apart copies of one status.
 * @returns {object} The effect.
 */
function hold(actor, id, copy = '') {
   /** @type {object} The active effect carrying the held status. */
   const effect = {
      uuid: actor.uuid + '.ActiveEffect.HELD' + id + copy,
      statuses: new Set([id]),
      active: true,
   };
   actor.effects.push(effect);
   actor.statuses.add(id);
   return effect;
}

/**
 * Create the effect a toggle makes for a status on an actor.
 * @param {object} actor - The mock actor.
 * @param {string} id - The status id.
 * @returns {object} The effect, already on the actor.
 */
function createEffect(actor, id) {
   /** @type {object} The active effect the toggle creates. */
   const effect = {
      uuid: actor.uuid + '.ActiveEffect.ON' + id,
      statuses: new Set([id]),
      active: true,
   };
   actor.effects.push(effect);
   actor.statuses.add(id);
   return effect;
}

/**
 * Delete effects of an actor and keep its statuses in step.
 * @param {object} actor - The mock actor.
 * @param {object[]} doomed - The effects deleted.
 * @returns {void}
 */
function deleteEffects(actor, doomed) {
   actor.effects = actor.effects.filter((effect) => !doomed.includes(effect));
   actor.statuses = new Set(actor.effects.filter((effect) => effect.active).flatMap((effect) => [...effect.statuses]));
}

/**
 * Act as Foundry's own `Actor#toggleStatusEffect` on `this`: on creates an effect and answers it, or answers `true`
 * when the status is already held; off deletes every effect whose statuses are exactly the id and answers `false`
 * when it deleted one, else nothing.
 * @param {string} id - The status id.
 * @param {{ active: boolean }} options - Whether the status is turned on.
 * @returns {Promise<object | boolean | undefined>} What Foundry's toggle answers.
 * @this {object} The mock actor.
 */
async function foundryToggle(id, { active }) {
   if (active) {
      return this.statuses.has(id) ? true : createEffect(this, id);
   }
   /** @type {object[]} The effects whose statuses are exactly the id. */
   const doomed = this.effects.filter((effect) => effect.statuses.size === 1 && effect.statuses.has(id));
   deleteEffects(this, doomed);
   return doomed.length > 0 ? false : undefined;
}

/**
 * Make a call approval whose service approves every question once, with a signal from a fresh controller.
 * @returns {object} The call approval.
 */
function makeApproval() {
   request = vi.fn(async () => ({
      answer: 'once',
      route: 'window',
   }));
   written = new Set();
   controller = new AbortController();
   return createCallApproval({
      connection: 'A'.repeat(22),
      signal: controller.signal,
      service: {
         request,
         grants: createGrantStore({ now: () => 1000 }),
      },
      written,
   });
}

/**
 * Configure status ids in `CONFIG.statusEffects`, keyed by id as Foundry's array is.
 * @param {string[]} ids - The status ids.
 * @returns {void}
 */
function configure(ids) {
   for (const id of ids) {
      globalThis.CONFIG.statusEffects[id] = { id };
   }
}

beforeEach(() => {
   stored = {
      worldChanges: 'ask',
      worldDeletes: 'ask',
      mapChanges: 'ask',
      mapDeletes: 'ask',
      compendiumChanges: 'ask',
      compendiumDeletes: 'ask',
   };
   coreToggle = vi.fn(foundryToggle);
   globalThis.game = {
      settings: {
         get: vi.fn((module, key) => stored[key]),
      },
   };
   globalThis.CONFIG = { statusEffects: [] };
   configure([
      'poisoned',
      'prone',
      'blinded',
      'deafened',
      ZWID,
   ]);
   globalThis.foundry = {
      ...globalThis.foundry,
      documents: { Actor: { prototype: { toggleStatusEffect: coreToggle } } },
   };
   captain = makeActor(CAPTAIN, null, null);
   scout = makeActor(SCOUT, null, null);
   /** @type {object} The world scene. */
   const scene = {
      id: 'SCENE00000000001',
      uuid: SCENE,
      documentName: 'Scene',
      name: 'MOCK_Scene',
      parent: null,
      pack: null,
   };
   /** @type {object} The unlinked token on the world scene. */
   const unlinked = makeToken(UNLINKED, scene, null);
   synthetic = makeActor(SYNTHETIC, unlinked, null);
   unlinked.actor = synthetic;
   /** @type {object} The compendium scene. */
   const packedScene = {
      id: 'SCENE00000000002',
      uuid: PACKED_SCENE,
      documentName: 'Scene',
      name: 'MOCK_Packed Scene',
      parent: null,
      pack: 'world.maps',
   };
   /** @type {object} The unlinked token on the compendium scene. */
   const packedUnlinked = makeToken(PACKED_UNLINKED, packedScene, null);
   packedUnlinked.actor = makeActor(PACKED_UNLINKED + '.Actor.ACTOR00000000008', packedUnlinked, 'world.maps');
   table = new Map([
      [
         CAPTAIN,
         captain,
      ],
      [
         SCOUT,
         scout,
      ],
      [
         SCENE,
         scene,
      ],
      [
         UNLINKED,
         unlinked,
      ],
      [
         SYNTHETIC,
         synthetic,
      ],
      [
         LINKED,
         makeToken(LINKED, scene, captain),
      ],
      [
         ACTORLESS,
         makeToken(ACTORLESS, scene, null),
      ],
      [
         PACKED_ACTOR,
         makeActor(PACKED_ACTOR, null, 'world.monsters'),
      ],
      [
         PACKED_LINKED,
         makeToken(PACKED_LINKED, packedScene, captain),
      ],
      [
         PACKED_UNLINKED,
         packedUnlinked,
      ],
      [
         JOURNAL,
         {
            id: 'JOURNAL000000001',
            uuid: JOURNAL,
            documentName: 'JournalEntry',
            name: 'MOCK_Journal',
            parent: null,
            pack: null,
         },
      ],
   ]);
   globalThis.fromUuid = vi.fn(async (uuid) => table.get(uuid) ?? null);
   approval = makeApproval();
});

describe('editConditions', () => {
   it('turns a condition on for a world actor with Foundry\'s toggle without asking', async () => {
      const result = await editConditions({
         actors: [CAPTAIN],
         conditions: { on: ['prone'] },
         approval,
      });
      expect(result).toEqual({
         changed: 1,
         [WRITTEN_UUIDS_KEY]: [CAPTAIN + '.ActiveEffect.ONprone'],
      });
      expect(request).not.toHaveBeenCalled();
      expect([...written]).toEqual([CAPTAIN + '.ActiveEffect.ONprone']);
   });

   it('asks once for an off that deletes from several actors', async () => {
      hold(captain, 'poisoned');
      hold(scout, 'poisoned');
      await editConditions({
         actors: [
            CAPTAIN,
            SCOUT,
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual(['world.change']);
      expect(request.mock.calls[0][0].rows[0].count).toBe(2);
      expect(captain.statuses.has('poisoned')).toBe(false);
      expect(scout.statuses.has('poisoned')).toBe(false);
   });

   it('refuses an off that deletes under Always deny, naming the setting', async () => {
      stored.worldChanges = 'deny';
      hold(captain, 'poisoned');
      await expect(editConditions({
         actors: [CAPTAIN],
         conditions: { off: ['poisoned'] },
         approval,
      })).rejects.toMatchObject({
         code: GATE_DENIED,
         message: permissionDenial('world', 'change'),
      });
      expect(coreToggle).not.toHaveBeenCalled();
   });

   it('asks nothing for an off under Always allow', async () => {
      stored.worldChanges = 'allow';
      hold(captain, 'poisoned');
      hold(scout, 'poisoned');
      await editConditions({
         actors: [
            CAPTAIN,
            SCOUT,
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(request).not.toHaveBeenCalled();
      expect(captain.statuses.has('poisoned')).toBe(false);
      expect(scout.statuses.has('poisoned')).toBe(false);
   });

   it('asks under mapChanges and worldChanges once for a token\'s actor and a world actor', async () => {
      hold(synthetic, 'poisoned');
      hold(captain, 'poisoned');
      await editConditions({
         actors: [
            UNLINKED,
            CAPTAIN,
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual([
         'maps.change',
         'world.change',
      ]);
   });

   it('asks for an off and for an on that may replace under a game system\'s toggle', async () => {
      captain.toggleStatusEffect = vi.fn();
      await editConditions({
         actors: [CAPTAIN],
         conditions: { off: ['prone'] },
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual(['world.change']);
      hold(captain, 'poisoned');
      approval = makeApproval();
      await editConditions({
         actors: [CAPTAIN],
         conditions: { on: ['prone'] },
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].keys).toEqual(['world.change']);
   });

   it('repeats a turn-off until nothing more is deleted', async () => {
      const copies = [
         hold(captain, 'prone', '1'),
         hold(captain, 'prone', '2'),
      ];
      // A game system's toggle that deletes one copy per run.
      captain.toggleStatusEffect = vi.fn(async function (id) {
         const copy = this.effects.find((effect) => effect.statuses.has(id));
         if (copy === undefined) {
            return undefined;
         }
         deleteEffects(this, [copy]);
         return false;
      });
      const result = await editConditions({
         actors: [CAPTAIN],
         conditions: { off: ['prone'] },
         approval,
      });
      expect(captain.toggleStatusEffect).toHaveBeenCalledTimes(3);
      expect(result[WRITTEN_UUIDS_KEY]).toEqual(copies.map((copy) => copy.uuid));
      expect(result.changed).toBe(1);
   });

   it('fails an actor whose condition a later condition of the call replaced', async () => {
      stored.worldChanges = 'allow';
      // A game system's toggle whose prone takes away the poisoned effect it created.
      captain.toggleStatusEffect = vi.fn(async function (id) {
         if (id === 'prone') {
            deleteEffects(this, this.effects.filter((effect) => effect.statuses.has('poisoned')));
         }
         return createEffect(this, id);
      });
      const result = await editConditions({
         actors: [CAPTAIN],
         conditions: {
            on: [
               'poisoned',
               'prone',
            ],
         },
         approval,
      });
      expect(result).toMatchObject({
         changed: 0,
         failed: 1,
         failures: [
            {
               actor: CAPTAIN,
               code: 'WRITE_NOT_APPLIED',
               message: 'Condition poisoned was replaced by another condition of this call.',
            },
         ],
      });
   });

   it('resolves a token uuid to its actor on a scene nobody views', async () => {
      const result = await editConditions({
         actors: [UNLINKED],
         conditions: { on: ['prone'] },
         approval,
      });
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([
         'Scene.SCENE00000000001.Token.TOKEN00000000001.Actor.ACTOR00000000001.ActiveEffect.ONprone',
      ]);
   });

   it('dedupes a linked token with its actor and reports the first entry\'s uuid', async () => {
      captain.toggleStatusEffect = vi.fn(async () => undefined);
      const result = await editConditions({
         actors: [
            LINKED,
            CAPTAIN,
         ],
         conditions: { on: ['prone'] },
         approval,
      });
      expect(captain.toggleStatusEffect).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
         changed: 0,
         failed: 1,
         failures: [
            {
               actor: LINKED,
               code: 'WRITE_NOT_APPLIED',
               message: 'Foundry did not add condition prone.',
            },
         ],
         [WRITTEN_UUIDS_KEY]: [],
      });
   });

   it('dedupes an unlinked token with its synthetic actor\'s uuid', async () => {
      hold(synthetic, 'poisoned');
      await editConditions({
         actors: [
            UNLINKED,
            SYNTHETIC,
         ],
         conditions: { off: ['poisoned'] },
         approval,
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].detail.startsWith('edit_conditions: 1 actors')).toBe(true);
      // One turn-off of the one actor: Foundry's toggle deletes the effect, then its repeat finds nothing more.
      expect(coreToggle).toHaveBeenCalledTimes(2);
      expect(coreToggle.mock.contexts).toEqual([
         synthetic,
         synthetic,
      ]);
   });

   it.each([
      [
         'a missing uuid',
         ['Actor.MISSING000000001'],
         { on: ['prone'] },
         'DOC_NOT_FOUND',
         'No document \'Actor.MISSING000000001\'.',
      ],
      [
         'a journal entry',
         [JOURNAL],
         { on: ['prone'] },
         'ARGS_INVALID',
         'JournalEntry.JOURNAL000000001 is a JournalEntry, not an Actor or a Token.',
      ],
      [
         'a compendium actor',
         [PACKED_ACTOR],
         { on: ['prone'] },
         'ARGS_INVALID',
         PACKED_ACTOR + ' is in a compendium: put its actor in the world first with create_documents fromUuids, '
            + 'or place it with place_tokens.',
      ],
      [
         'a linked token on a compendium scene',
         [PACKED_LINKED],
         { on: ['prone'] },
         'ARGS_INVALID',
         PACKED_LINKED + ' is in a compendium: put its actor in the world first with create_documents fromUuids, '
            + 'or place it with place_tokens.',
      ],
      [
         'an unlinked token on a compendium scene',
         [PACKED_UNLINKED],
         { on: ['prone'] },
         'ARGS_INVALID',
         PACKED_UNLINKED + ' is in a compendium: put its actor in the world first with create_documents fromUuids, '
            + 'or place it with place_tokens.',
      ],
      [
         'a token with no actor',
         [ACTORLESS],
         { on: ['prone'] },
         'ARGS_INVALID',
         'Token Scene.SCENE00000000001.Token.TOKEN00000000006 has no actor.',
      ],
      [
         'an unknown condition',
         [CAPTAIN],
         { on: ['nosuch'] },
         'ARGS_INVALID',
         'No condition nosuch.',
      ],
      [
         'no condition lists',
         [CAPTAIN],
         {},
         'ARGS_INVALID',
         'Give at least one condition in on or off.',
      ],
      [
         'empty condition lists',
         [CAPTAIN],
         {
            on: [],
            off: [],
         },
         'ARGS_INVALID',
         'Give at least one condition in on or off.',
      ],
   ])('refuses before any write: %s', async (label, actors, conditions, code, message) => {
      const toggles = [...table.values()]
         .flatMap((document) => [
            document.toggleStatusEffect,
            document.actor?.toggleStatusEffect,
         ])
         .filter((toggle) => toggle !== undefined);
      await expect(editConditions({
         actors,
         conditions,
         approval,
      })).rejects.toMatchObject({
         code,
         message,
      });
      expect(request).not.toHaveBeenCalled();
      expect(coreToggle).not.toHaveBeenCalled();
      for (const toggle of toggles) {
         expect(toggle).not.toHaveBeenCalled();
      }
   });

   it('names at most 3 ids per list in the detail, cleaned, then how many more', async () => {
      hold(captain, 'prone');
      await editConditions({
         actors: [CAPTAIN],
         conditions: {
            on: [
               ZWID,
               'poisoned',
               'prone',
               'blinded',
               'deafened',
            ],
            off: ['prone'],
         },
         approval,
      });
      expect(request.mock.calls[0][0].detail)
         .toBe('edit_conditions: 1 actors; on: zero\\u200bwidth, poisoned, prone and 2 more; off: prone');

      const onIds = Array.from({ length: 10 }, (unused, index) => ('on' + index).padEnd(200, 'x'));
      const offIds = Array.from({ length: 10 }, (unused, index) => ('off' + index).padEnd(200, 'x'));
      configure([
         ...onIds,
         ...offIds,
      ]);
      captain = makeActor(CAPTAIN, null, null);
      table.set(CAPTAIN, captain);
      hold(captain, offIds[0]);
      approval = makeApproval();
      await editConditions({
         actors: [CAPTAIN],
         conditions: {
            on: onIds,
            off: offIds,
         },
         approval,
      });
      const detail = request.mock.calls[0][0].detail;
      expect(detail.split(' and 7 more')).toHaveLength(3);
      expect(detail.length).toBeLessThanOrEqual(DETAIL_WARN_CHARS);
   });

   it('stops with APPROVAL_DENIED when cancelled between actors', async () => {
      captain.toggleStatusEffect = vi.fn(async function (id) {
         controller.abort();
         return createEffect(this, id);
      });
      scout.toggleStatusEffect = vi.fn(foundryToggle);
      await expect(editConditions({
         actors: [
            CAPTAIN,
            SCOUT,
         ],
         conditions: { on: ['prone'] },
         approval,
      })).rejects.toMatchObject({ code: APPROVAL_DENIED });
      expect(scout.toggleStatusEffect).not.toHaveBeenCalled();
      expect([...written]).toEqual([CAPTAIN + '.ActiveEffect.ONprone']);
   });

   it('keys failures by actor, at most 10, with the true count and bounded messages', async () => {
      const uuids = Array.from({ length: 12 }, (unused, index) => 'Actor.ACTOR'
         + String(101 + index).padStart(11, '0'));
      for (const uuid of uuids) {
         const actor = makeActor(uuid, null, null);
         actor.toggleStatusEffect = vi.fn(async () => {
            throw new Error('m'.repeat(300));
         });
         table.set(uuid, actor);
      }
      const result = await editConditions({
         actors: uuids,
         conditions: { on: ['prone'] },
         approval,
      });
      expect(result.failed).toBe(12);
      expect(result.failures).toHaveLength(10);
      for (const failure of result.failures) {
         expect(Object.keys(failure)).toEqual([
            'actor',
            'code',
            'message',
         ]);
         expect(failure.code).toBe('OP_FAILED');
         expect(new TextEncoder().encode(failure.message).length).toBeLessThanOrEqual(120);
      }
   });

   it('dedupes the same uuid given twice', async () => {
      const result = await editConditions({
         actors: [
            CAPTAIN,
            CAPTAIN,
         ],
         conditions: { on: ['prone'] },
         approval,
      });
      expect(coreToggle).toHaveBeenCalledTimes(1);
      expect(result.changed).toBe(1);
   });

   it('turns an id given in both lists on and then off', async () => {
      stored.worldChanges = 'allow';
      const result = await editConditions({
         actors: [CAPTAIN],
         conditions: {
            on: ['prone'],
            off: ['prone'],
         },
         approval,
      });
      expect(result[WRITTEN_UUIDS_KEY]).toEqual([
         CAPTAIN + '.ActiveEffect.ONprone',
         CAPTAIN + '.ActiveEffect.ONprone',
      ]);
      expect(result.failures).toBeUndefined();
      expect(captain.statuses.has('prone')).toBe(false);
   });

   it('keeps the not-found text short for a huge uuid', async () => {
      const failure = await editConditions({
         actors: ['Actor.' + 'X'.repeat(10000)],
         conditions: { on: ['prone'] },
         approval,
      }).catch((error) => error);
      expect(failure.code).toBe('DOC_NOT_FOUND');
      expect(new TextEncoder().encode(failure.message).length).toBeLessThanOrEqual(80);
   });

   it('refuses a call whose last entry is bad before toggling the good ones', async () => {
      await expect(editConditions({
         actors: [
            CAPTAIN,
            JOURNAL,
         ],
         conditions: { on: ['prone'] },
         approval,
      })).rejects.toMatchObject({ code: 'ARGS_INVALID' });
      expect(coreToggle).not.toHaveBeenCalled();
   });
});
