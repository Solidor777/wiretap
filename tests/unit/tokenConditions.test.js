import { describe, it, expect } from 'vitest';
import { addCondition } from '~/bridge/scripts/tokenConditions.js';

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
