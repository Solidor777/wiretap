import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { unchangedByFoundry } from '~/bridge/scripts/foundryDiff.js';
import { batchDocuments } from '~/bridge/scripts/writeBatch.js';
import { foldListPaths } from '~/bridge/scripts/writePaths.js';
import { updateDocuments } from '~/bridge/scripts/writes.js';
import { installWriteWorld } from './mockWriteWorld.js';
import { settingsGetter } from './writePermissionsFixture.js';

/** @type {ReturnType<typeof installWriteWorld>} The mocked world. */
let world;

/** @type {Record<string, unknown>} The stored gates and write permissions. */
let stored;

/** @type {object} A live actor with one weapon. */
let actor;

/** @type {object} A weapon with a list of two attacks, the second holding a list of traits. */
let sword;

beforeEach(() => {
   world = installWriteWorld(vi.fn);
   stored = { allowSettingWrites: true };
   globalThis.game.settings.get = (module, key) => settingsGetter(stored)(module, key);
   actor = world.add('Actor', {
      name: 'MOCK_actor',
      type: 'npc',
      system: { tags: ['a', 'b', 'c'] },
   });
   sword = world.addChild(actor, 'Item', {
      name: 'MOCK_sword',
      type: 'weapon',
      system: {
         attack: [
            {
               label: 'MOCK_cut',
               damage: 1,
            },
            {
               label: 'MOCK_stab',
               damage: 2,
               trait: [{ name: 'MOCK_x' }, { name: 'MOCK_y' }],
            },
         ],
      },
   });
});

afterEach(() => {
   for (const name of ['CONST', 'CONFIG', 'fromUuid', 'game']) {
      delete globalThis[name];
   }
});

/**
 * Update the weapon through one route.
 * @param {'own uuid' | 'parent path' | 'batch'} route - How the weapon is addressed.
 * @param {object[]} patches - The patches, relative to the weapon.
 * @returns {Promise<string[]>} The paths reported as changed, relative to the weapon.
 */
async function patchSword(route, patches) {
   const prefix = route === 'own uuid' ? '' : `items.${sword.id}.`;
   const updates = [{
      uuid: route === 'own uuid' ? sword.uuid : actor.uuid,
      patches: patches.map((patch) => ({
         ...patch,
         path: prefix + patch.path,
      })),
   }];
   const rows = route === 'batch' ? (await batchDocuments({ updates })).updated : await updateDocuments({ updates });
   return rows[0].changed.map((path) => path.slice(prefix.length));
}

describe.each(['own uuid', 'parent path', 'batch'])('a path into a plain list, by %s', (route) => {
   it('changes the one entry and keeps the rest of the list', async () => {
      const before = structuredClone(sword._source.system.attack);
      const changed = await patchSword(route, [
         {
            path: 'system.attack.1.damage',
            value: 9,
         },
         {
            path: 'system.attack.1.trait.0.name',
            value: 'MOCK_z',
         },
      ]);
      expect(sword._source.system.attack).toEqual([
         before[0],
         {
            ...before[1],
            damage: 9,
            trait: [{ name: 'MOCK_z' }, { name: 'MOCK_y' }],
         },
      ]);
      expect(changed).toEqual(['system.attack.1.damage', 'system.attack.1.trait.0.name']);
   });

   it('reports only the paths whose stored value changed', async () => {
      const changed = await patchSword(route, [
         {
            path: 'name',
            value: 'MOCK_sword',
         },
         {
            path: 'system.attack.0.damage',
            value: 5,
         },
      ]);
      expect(changed).toEqual(['system.attack.0.damage']);
   });
});

describe('a path into a plain list', () => {
   it('merges with set, swaps with replace and removes a field of an entry with delete', async () => {
      await patchSword('own uuid', [
         {
            path: 'system.attack.0',
            value: { damage: 4 },
         },
         {
            path: 'system.attack.1.damage',
            op: 'delete',
         },
      ]);
      expect(sword._source.system.attack[0]).toEqual({
         label: 'MOCK_cut',
         damage: 4,
      });
      expect(sword._source.system.attack[1]).not.toHaveProperty('damage');
      await patchSword('own uuid', [{
         path: 'system.attack.0',
         value: { damage: 7 },
         op: 'replace',
      }]);
      expect(sword._source.system.attack[0]).toEqual({ damage: 7 });
      expect(sword._source.system.attack).toHaveLength(2);
   });

   it.each([
      ['a position past the end', { path: 'system.tags.3', value: 'd' }, /3 entries/],
      ['a name that is no position', { path: 'system.tags.first', value: 'd' }, /3 entries/],
      ['the deletion of an entry', { path: 'system.tags.1', op: 'delete' }, /whole list/],
      ['a path below a text entry', { path: 'system.tags.1.name', value: 'd' }, /is a string/],
   ])('refuses %s and writes nothing', async (_label, patch, message) => {
      const refused = updateDocuments({
         updates: [{
            uuid: actor.uuid,
            patches: [patch],
         }],
      });
      await expect(refused).rejects.toMatchObject({ code: 'PATH_INVALID' });
      await expect(refused).rejects.toThrow(message);
      expect(actor.update).not.toHaveBeenCalled();
      expect(actor._source.system.tags).toEqual(['a', 'b', 'c']);
   });

   it('leaves the path of a nested embedded document to Foundry, which updates it by id', () => {
      sword._source.effects = [{
         _id: 'MOCKeffect000001',
         changes: [{ value: 1 }, { value: 2 }],
      }];
      expect(foldListPaths(sword, { 'effects.MOCKeffect000001.name': 'MOCK_e' }).changes).toEqual({
         'effects.MOCKeffect000001.name': 'MOCK_e',
      });
      expect(foldListPaths(sword, { 'effects.MOCKeffect000001.changes.0.value': 5 }).changes).toEqual({
         'effects.MOCKeffect000001.changes': [{ value: 5 }, { value: 2 }],
      });
   });

   it('reads a list the token delta lacks from the actor of the token', () => {
      const token = {
         documentName: 'Token',
         constructor: globalThis.CONFIG.Actor.documentClass,
         _source: { delta: { system: {} } },
         actor,
      };
      expect(foldListPaths(token, { 'delta.system.tags.1': 'z' }).changes)
         .toEqual({ 'delta.system.tags': ['a', 'z', 'c'] });
      token._source.delta.system.tags = ['q', 'r'];
      expect(foldListPaths(token, { 'delta.system.tags.1': 'z' }).changes).toEqual({ 'delta.system.tags': ['q', 'z'] });
   });

   it('reads a list an actor delta lacks from its synthetic actor', () => {
      const delta = {
         documentName: 'ActorDelta',
         constructor: actor.constructor,
         _source: { system: {} },
         syntheticActor: actor,
      };
      expect(foldListPaths(delta, { 'system.tags.1': 'z' }).changes).toEqual({ 'system.tags': ['a', 'z', 'c'] });
   });

   it('judges only the patched entry, so a file stored in another one is no upload', async () => {
      sword._source.system.attack[0].img = 'data:image/png;base64,AAAA';
      expect(await patchSword('own uuid', [{
         path: 'system.attack.1.damage',
         value: 9,
      }])).toEqual(['system.attack.1.damage']);
      await expect(patchSword('own uuid', [{
         path: 'system.attack.1.img',
         value: 'data:image/png;base64,BBBB',
      }])).rejects.toMatchObject({ code: 'GATE_DENIED' });
   });

   it.each([
      ['actors.0.items', { op: 'delete' }],
      ['actors.0.items', { value: [] }],
      ['actors.0.flags', { op: 'replace', value: {} }],
   ])('refuses %s of an Adventure, whose list holds whole documents, with %j', async (path, change) => {
      const adventure = world.add('Adventure', {
         name: 'MOCK_adventure',
         actors: [{
            _id: 'MOCKactor0000001',
            type: 'npc',
            items: [{ _id: 'MOCKitem00000001' }],
         }],
      });
      await expect(updateDocuments({
         updates: [{
            uuid: adventure.uuid,
            patches: [{
               path,
               ...change,
            }],
         }],
      })).rejects.toMatchObject({ code: 'PATH_INVALID' });
      expect(adventure.update).not.toHaveBeenCalled();
   });

   it('compares an entry already equal as unchanged', () => {
      const given = [];
      const document = {
         constructor: sword.constructor,
         _source: sword._source,
         updateSource: (changes) => {
            given.push(changes);
            return {};
         },
      };
      expect(unchangedByFoundry(document, { 'system.attack.0.damage': 1 })).toBe(true);
      expect(given[0].system.attack).toEqual(sword._source.system.attack);
   });
});

describe('a path Foundry drops', () => {
   it.each(['update', 'batch'])('is not reported as changed beside one it applied, by %s', async (route) => {
      const setting = world.add('Setting', {
         key: 'mock.setting',
         value: '1',
      });
      const updates = [{
         uuid: setting.uuid,
         patches: [
            {
               path: 'value',
               value: '2',
            },
            {
               path: 'valeu',
               value: '3',
            },
         ],
      }];
      const rows = route === 'batch' ? (await batchDocuments({ updates })).updated : await updateDocuments({ updates });
      expect(rows[0].changed).toEqual(['value']);
   });
});
