import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { addCondition, mayRemoveCondition, removeCondition } from '~/bridge/scripts/tokenConditions.js';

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
      });
   });

   it('is added with nothing created when the status was already on', async () => {
      expect(await addCondition(makeToken(() => true), 'prone')).toEqual({
         added: true,
         created: [],
      });
   });

   it('is added when a game system makes the condition an item and answers nothing', async () => {
      const token = makeToken((actor) => {
         actor.items.push({ uuid: 'Actor.MOCK.Item.PRONE' });
      });
      expect(await addCondition(token, 'prone')).toEqual({
         added: true,
         created: ['Actor.MOCK.Item.PRONE'],
      });
   });

   it('is not added when the toggle answers nothing and the actor holds nothing new', async () => {
      expect(await addCondition(makeToken(() => undefined), 'prone')).toEqual({
         added: false,
         created: [],
      });
   });
});

describe('turning a condition off', () => {
   /**
    * Foundry's own toggle, which an actor of a system without an override has.
    * @returns {Promise<undefined>} Nothing, as when there is no effect to delete.
    */
   const coreToggle = async () => undefined;

   beforeEach(() => {
      globalThis.CONFIG = { statusEffects: { prone: { id: 'prone' } } };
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

   it('lists the item a game system keeps the condition as', async () => {
      const actor = makeActor(false, async () => {
         actor.items = [];
         return false;
      });
      expect(await removeCondition({ actor }, 'prone')).toEqual({
         removed: true,
         deleted: ['Actor.MOCK.Item.OLD'],
      });
   });

   it('is not removed when the toggle answers a removal and the actor lost nothing', async () => {
      expect(await removeCondition({ actor: makeActor(false, async () => false) }, 'prone')).toEqual({
         removed: false,
         deleted: [],
      });
   });

   it('is removed with nothing deleted when the actor did not have it', async () => {
      expect(await removeCondition({ actor: makeActor(false, coreToggle) }, 'prone')).toEqual({
         removed: true,
         deleted: [],
      });
   });
});
