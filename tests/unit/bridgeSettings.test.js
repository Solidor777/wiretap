// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
   BACKUP_FOLDER_MAX_BYTES,
   BRIDGE_SETTING_KEYS,
   defaultBridgeSettings,
   sanitizeBridgeSettings,
   sanitizeSkillDecisions,
} from '../../shared/bridgeSettings.js';
import { SKILL_NAME_MAX_CHARS } from '../../shared/skills.js';

/** @type {string} A well-formed sha256 hex digest. */
const sha = 'a'.repeat(64);

describe('bridge settings', () => {
   it('defaults to an empty Backup folder and no skill decisions, a fresh object each call', () => {
      expect(defaultBridgeSettings()).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      expect(defaultBridgeSettings().skillDecisions).not.toBe(defaultBridgeSettings().skillDecisions);
      expect(BRIDGE_SETTING_KEYS).toEqual([
         'backupFolder',
         'skillDecisions',
      ]);
      expect(Object.isFrozen(BRIDGE_SETTING_KEYS)).toBe(true);
   });

   it('bounds a decision name by the skill-name limit of shared/skills.js', () => {
      /** @type {string} A plugin skill name of exactly the longest length a skill name may have. */
      const longest = `a__${'b'.repeat(SKILL_NAME_MAX_CHARS - 3)}`;
      expect(sanitizeSkillDecisions([
         {
            name: longest,
            sha256: sha,
            decision: 'allow',
         },
         {
            name: `${longest}c`,
            sha256: sha,
            decision: 'allow',
         },
      ]).map((kept) => kept.name)).toEqual([longest]);
   });

   it('keeps well-formed skill decisions as fresh copies and drops every other entry', () => {
      /** @type {object} A well-formed decision. */
      const good = {
         name: 'my-mod__guide',
         sha256: sha,
         decision: 'allow',
      };
      /** @type {object[]} The decisions kept from two well-formed entries. */
      const kept = sanitizeSkillDecisions([
         good,
         {
            ...good,
            name: 'b__s',
            decision: 'block',
         },
      ]);
      expect(kept).toEqual([
         good,
         {
            name: 'b__s',
            sha256: sha,
            decision: 'block',
         },
      ]);
      expect(kept[0]).not.toBe(good);
      for (const bad of [
         {
            ...good,
            name: 'wiretap',
         },
         {
            ...good,
            name: 'a.b__c',
         },
         {
            ...good,
            name: `a__${'b'.repeat(62)}`,
         },
         {
            ...good,
            sha256: 'A'.repeat(64),
         },
         {
            ...good,
            sha256: sha.slice(1),
         },
         {
            ...good,
            decision: 'ask',
         },
         Object.create(good),
         'my-mod__guide',
         null,
      ]) {
         expect(sanitizeSkillDecisions([bad]), JSON.stringify(bad)).toEqual([]);
      }
      expect(sanitizeSkillDecisions([
         good,
         {
            ...good,
            decision: 'block',
         },
      ])).toEqual([good]);
      expect(sanitizeSkillDecisions({
         0: good,
         length: 1,
      })).toEqual([]);
      expect(sanitizeSkillDecisions([
         {
            get name() {
               throw new Error('boom');
            },
         },
         good,
      ])).toEqual([good]);
   });

   it('sanitizes the skill decisions inside the bridge settings', () => {
      /** @type {object} A well-formed decision. */
      const decision = {
         name: 'x__y',
         sha256: sha,
         decision: 'allow',
      };
      expect(sanitizeBridgeSettings({
         backupFolder: '',
         skillDecisions: [
            decision,
            7,
         ],
      })).toEqual({
         backupFolder: '',
         skillDecisions: [decision],
      });
      expect(sanitizeBridgeSettings({ backupFolder: '/b' })).toEqual({
         backupFolder: '/b',
         skillDecisions: [],
      });
   });

   it('keeps a folder of exactly 1024 bytes and refuses 1025 bytes, a control character and a non-string', () => {
      expect(BACKUP_FOLDER_MAX_BYTES).toBe(1024);
      /** @type {string} A folder path of exactly 1024 UTF-8 bytes (a two-byte character, then ASCII). */
      const longest = `C:\\é${'a'.repeat(1019)}`;
      expect(Buffer.byteLength(longest)).toBe(1024);
      expect(sanitizeBridgeSettings({ backupFolder: longest })).toEqual({
         backupFolder: longest,
         skillDecisions: [],
      });
      expect(sanitizeBridgeSettings({ backupFolder: `${longest}a` })).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      expect(sanitizeBridgeSettings({ backupFolder: 'C:\\backups\nx' })).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      expect(sanitizeBridgeSettings({ backupFolder: 5 })).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      expect(sanitizeBridgeSettings('C:\\backups')).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      expect(sanitizeBridgeSettings(null)).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
   });

   it('ignores inherited and unknown keys and never throws on a throwing getter', () => {
      /** @type {object} An input whose folder is inherited, not its own. */
      const inherited = Object.create({ backupFolder: 'C:\\inherited' });
      expect(sanitizeBridgeSettings(inherited)).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      /** @type {Record<string, unknown>} The sanitized result of an input with an unknown key. */
      const sanitized = sanitizeBridgeSettings({
         backupFolder: 'C:\\backups',
         other: 'x',
      });
      expect(sanitized).toEqual({
         backupFolder: 'C:\\backups',
         skillDecisions: [],
      });
      /** @type {object} An input whose folder getter throws. */
      const throwing = {
         get backupFolder() {
            throw new Error('boom');
         },
      };
      expect(sanitizeBridgeSettings(throwing)).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
      /** @type {object} A proxy whose every trap throws. */
      const hostile = new Proxy({}, {
         getOwnPropertyDescriptor() {
            throw new Error('boom');
         },
         get() {
            throw new Error('boom');
         },
      });
      expect(sanitizeBridgeSettings(hostile)).toEqual({
         backupFolder: '',
         skillDecisions: [],
      });
   });
});
