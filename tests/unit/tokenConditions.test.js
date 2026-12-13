import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
   addCondition,
   isCondition,
   mayRemoveCondition,
   mayReplaceCondition,
   removeCondition,
} from '~/bridge/scripts/tokenConditions.js';

/**
 * Build a token whose actor answers a toggle as given.
 * @param {(actor: object) => unknown} toggle - What the toggle does and answers.
 * @returns {{ actor: object }} The token stand-in.
 */
function makeToken(toggle) {
   /** @type {object} The actor stand-in, holding one effect and one item from before the toggle. */
   const actor = {
      effects: [{ uuid: 'Actor.MOCK.ActiveEffect.OLD' }],
      items: [{ uuid: 'Actor.MOCK.Item.OLD' }],
   };
   actor.toggleStatusEffect = async () => toggle(actor);
   return { actor };
}

describe('addCondition', () => {
   it('is added with the effect the toggle answers', async () => {
      const token = makeToken((actor) => {
         actor.effects.push({ uuid: 'Actor.MOCK.ActiveEffect.NEW' });
         return actor.effects[1];
      });
      expect(await addCondition(token, 'prone')).toEqual({
         added: true,
         created: ['Actor.MOCK.ActiveEffect.NEW'],
         deleted: [],
      });
   });

   it('is added with nothing created when the status was already on', async () => {
      expect(await addCondition(makeToken(() => true), 'prone')).toEqual({
         added: true,
         created: [],
         deleted: [],
      });
   });

   it('is added when a game system makes the condition an item and answers nothing', async () => {
      const token = makeToken((actor) => {
         actor.items.push({ uuid: 'Actor.MOCK.Item.PRONE' });
      });
      expect(await addCondition(token, 'prone')).toEqual({
         added: true,
         created: ['Actor.MOCK.Item.PRONE'],
         deleted: [],
      });
   });

   it('lists the effect a game system deletes when it adds the condition', async () => {
      const token = makeToken((actor) => {
         actor.effects = [{ uuid: 'Actor.MOCK.ActiveEffect.NEW' }];
         return actor.effects[0];
      });
      expect(await addCondition(token, 'prone')).toEqual({
         added: true,
         created: ['Actor.MOCK.ActiveEffect.NEW'],
         deleted: ['Actor.MOCK.ActiveEffect.OLD'],
      });
   });

   it('is not added when the toggle answers nothing and the actor holds nothing new', async () => {
      expect(await addCondition(makeToken(() => undefined), 'prone')).toEqual({
         added: false,
         created: [],
         deleted: [],
      });
   });
});

describe('isCondition', () => {
   afterEach(() => {
      delete globalThis.CONFIG;
   });

   it('finds a status by id in an object keyed by id and in Foundry\'s array keyed by id', () => {
      /** @type {object} One status. */
      const prone = { id: 'prone' };
      for (const statusEffects of [
         { prone },
         Object.assign([prone], { prone }),
      ]) {
         globalThis.CONFIG = { statusEffects };
         expect(isCondition('prone')).toBe(true);
         for (const other of [
            'stunned',
            '0',
            'length',
         ]) {
            expect(isCondition(other)).toBe(false);
         }
      }
   });
});

describe('turning a condition off', () => {
   /**
    * Foundry's own toggle, which an actor of a system without an override has.
    * @returns {Promise<undefined>} Nothing, as when there is no effect to delete.
    */
   const coreToggle = async () => undefined;

   beforeEach(() => {
      globalThis.CONFIG = {
         statusEffects: {
            prone: { id: 'prone' },
            stunned: { id: 'stunned' },
         },
      };
      globalThis.foundry = { documents: { Actor: { prototype: { toggleStatusEffect: coreToggle } } } };
   });

   afterEach(() => {
      delete globalThis.CONFIG;
      delete globalThis.foundry;
   });

   /**
    * Build an actor with a prone effect or none.
    * @param {boolean} prone - Whether the actor has the effect.
    * @param {(...args: unknown[]) => Promise<unknown>} toggle - Turns a status on or off for the actor.
    * @returns {object} The actor stand-in.
    */
   function makeActor(prone, toggle) {
      return {
         effects: prone
            ? [
               {
                  id: 'PRONE',
                  uuid: 'Actor.MOCK.ActiveEffect.PRONE',
                  statuses: new Set(['prone']),
               },
            ]
            : [],
         items: [{ uuid: 'Actor.MOCK.Item.OLD' }],
         get statuses() {
            return new Set(this.effects.flatMap((effect) => [...effect.statuses]));
         },
         toggleStatusEffect: toggle,
      };
   }

   it('may remove something only when Foundry\'s own toggle finds an effect', () => {
      expect(mayRemoveCondition(makeActor(true, coreToggle), 'prone')).toBe(true);
      expect(mayRemoveCondition(makeActor(false, coreToggle), 'prone')).toBe(false);
   });

   it('may always remove something when a game system replaces the toggle', () => {
      expect(mayRemoveCondition(makeActor(false, async () => false), 'prone')).toBe(true);
   });

   it('may replace another condition only when a game system replaces the toggle', () => {
      expect(mayReplaceCondition(makeActor(true, coreToggle), 'stunned')).toBe(false);
      expect(mayReplaceCondition(makeActor(true, async () => true), 'stunned')).toBe(true);
      expect(mayReplaceCondition(makeActor(false, async () => true), 'stunned')).toBe(false);
      expect(mayReplaceCondition(makeActor(true, async () => true), 'prone')).toBe(false);
   });

   it('replaces nothing when the condition is already on beside another one', () => {
      const actor = makeActor(true, async () => true);
      actor.effects.push({
         id: 'STUNNED',
         uuid: 'Actor.MOCK.ActiveEffect.STUNNED',
         statuses: new Set(['stunned']),
      });
      expect(mayReplaceCondition(actor, 'prone')).toBe(false);
   });

   it('is not removed when an effect the toggle leaves alone still gives the condition', async () => {
      const actor = makeActor(true, coreToggle);
      actor.effects[0].statuses.add('stunned');
      expect(await removeCondition({ actor }, 'prone', vi.fn(), vi.fn())).toBe(false);
   });

   it('stops before the next copy when the call was cancelled', async () => {
      const note = vi.fn();
      const actor = makeActor(false, async () => {
         actor.items = actor.items.slice(1);
         return false;
      });
      actor.items = [
         { uuid: 'Actor.MOCK.Item.A' },
         { uuid: 'Actor.MOCK.Item.B' },
      ];
      const stop = vi.fn(() => {
         throw new Error('cancelled');
      });
      await expect(removeCondition({ actor }, 'prone', note, stop)).rejects.toThrow('cancelled');
      expect(actor.items).toHaveLength(1);
      expect(note.mock.calls.flat(2)).toEqual(['Actor.MOCK.Item.A']);
   });

   it('notes the item a game system keeps the condition as', async () => {
      const note = vi.fn();
      const actor = makeActor(false, async () => {
         if (actor.items.length === 0) {
            return undefined;
         }
         actor.items = [];
         return false;
      });
      expect(await removeCondition({ actor }, 'prone', note, vi.fn())).toBe(true);
      expect(note.mock.calls.flat(2)).toEqual(['Actor.MOCK.Item.OLD']);
   });

   it('removes every copy when the toggle deletes one at a time', async () => {
      const note = vi.fn();
      const actor = makeActor(false, async () => {
         if (actor.items.length === 0) {
            return undefined;
         }
         actor.items = actor.items.slice(1);
         return false;
      });
      actor.items = [
         { uuid: 'Actor.MOCK.Item.A' },
         { uuid: 'Actor.MOCK.Item.B' },
      ];
      expect(await removeCondition({ actor }, 'prone', note, vi.fn())).toBe(true);
      expect(note.mock.calls.flat(2)).toEqual([
         'Actor.MOCK.Item.A',
         'Actor.MOCK.Item.B',
      ]);
   });

   it('is not removed when a copy stays, and notes the copy that went', async () => {
      const note = vi.fn();
      const actor = makeActor(false, async () => {
         actor.items = actor.items.slice(-1);
         return false;
      });
      actor.items = [
         { uuid: 'Actor.MOCK.Item.A' },
         { uuid: 'Actor.MOCK.Item.B' },
      ];
      expect(await removeCondition({ actor }, 'prone', note, vi.fn())).toBe(false);
      expect(note.mock.calls.flat(2)).toEqual(['Actor.MOCK.Item.A']);
   });

   it('is removed with nothing noted when the actor did not have it', async () => {
      const note = vi.fn();
      expect(await removeCondition({ actor: makeActor(false, coreToggle) }, 'prone', note, vi.fn())).toBe(true);
      expect(note.mock.calls.flat(2)).toEqual([]);
   });
});
