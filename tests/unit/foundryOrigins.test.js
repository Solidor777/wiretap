// @vitest-environment node
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { DEV_SERVER_ORIGINS, resolveFoundryOrigins } from '../../server/foundryOrigins.ts';

/** @type {string} A synthetic Foundry user data folder. */
const USER_DATA = 'D:\\Games\\FoundryData';

/** @type {string} The options file of that folder. */
const OPTIONS_FILE = path.join(USER_DATA, 'Config', 'options.json');

/** @type {string[]} The accepted origins of Foundry's default address. */
const DEFAULT_ORIGINS = [
   'http://localhost:30000',
   'http://127.0.0.1:30000',
   ...DEV_SERVER_ORIGINS,
];

/**
 * Resolve the origins with Foundry's options file holding a text.
 * @param {string} text - The options file's text.
 * @param {Record<string, string>} [env] - The environment.
 * @returns {import('../../server/foundryOrigins.ts').FoundryOrigins} The resolved origins.
 */
function withOptions(text, env = {}) {
   return resolveFoundryOrigins({
      userData: USER_DATA,
      env,
      readOptions: () => text,
   });
}

/**
 * Resolve the origins with an options file whose read fails.
 * @param {string} code - The Node error code of the failure.
 * @returns {import('../../server/foundryOrigins.ts').FoundryOrigins} The resolved origins.
 */
function withReadError(code) {
   return resolveFoundryOrigins({
      userData: USER_DATA,
      env: {},
      readOptions: () => {
         throw Object.assign(new Error('MOCK read failure'), { code });
      },
   });
}

describe('resolveFoundryOrigins', () => {
   it('uses WIRETAP_FOUNDRY_ORIGIN alone', () => {
      const readOptions = vi.fn();
      expect(resolveFoundryOrigins({
         userData: USER_DATA,
         env: { WIRETAP_FOUNDRY_ORIGIN: 'http://localhost:31000' },
         readOptions,
      })).toEqual({
         origins: [
            'http://localhost:31000',
            ...DEV_SERVER_ORIGINS,
         ],
         source: 'env',
      });
      expect(readOptions).not.toHaveBeenCalled();
   });

   it('accepts an https origin', () => {
      expect(withOptions('{}', { WIRETAP_FOUNDRY_ORIGIN: 'https://vtt.example.com' })).toEqual({
         origins: [
            'https://vtt.example.com',
            ...DEV_SERVER_ORIGINS,
         ],
         source: 'env',
      });
   });

   it.each([
      'http://localhost:31000/game',
      'http://localhost:31000/',
      'ftp://localhost:31000',
      'http://localhost:31000 http://127.0.0.1:31000',
      'http://LOCALHOST:31000',
      'http://localhost:80',
   ])('refuses an override that is not one origin: %s', (named) => {
      expect(() => withOptions('{}', { WIRETAP_FOUNDRY_ORIGIN: named })).toThrow(new Error(
         'WIRETAP_FOUNDRY_ORIGIN must be one origin such as http://localhost:30000 (scheme, host and port, no path)',
      ));
   });

   it('reads the port from the options file', () => {
      expect(withOptions('{"port": 31000}')).toEqual({
         origins: [
            'http://localhost:31000',
            'http://127.0.0.1:31000',
            ...DEV_SERVER_ORIGINS,
         ],
         source: 'options',
      });
   });

   it('uses 30000 when the port is null', () => {
      expect(withOptions('{"port": null}')).toEqual({
         origins: DEFAULT_ORIGINS,
         source: 'options',
      });
   });

   it('uses https when both TLS files are set', () => {
      expect(withOptions('{"port": 30000, "sslCert": "cert.pem", "sslKey": "key.pem"}')).toEqual({
         origins: [
            'https://localhost:30000',
            'https://127.0.0.1:30000',
            ...DEV_SERVER_ORIGINS,
         ],
         source: 'options',
      });
   });

   it('stays on http with one TLS file', () => {
      expect(withOptions('{"sslCert": "cert.pem", "sslKey": ""}').origins).toEqual(DEFAULT_ORIGINS);
   });

   it('falls back quietly when the file is missing', () => {
      const result = withReadError('ENOENT');
      expect(result).toEqual({
         origins: DEFAULT_ORIGINS,
         source: 'default',
      });
      expect(result.note).toBeUndefined();
   });

   it.each([
      [
         'is not valid JSON',
         '{',
      ],
      [
         'does not hold a JSON object',
         'null',
      ],
      [
         'does not hold a JSON object',
         '[]',
      ],
   ])('falls back with a note when the file %s: %s', (problem, text) => {
      expect(withOptions(text)).toEqual({
         origins: DEFAULT_ORIGINS,
         source: 'default',
         note: `${OPTIONS_FILE} ${problem}`,
      });
   });

   it('falls back with a note when the file cannot be read', () => {
      expect(withReadError('EACCES')).toEqual({
         origins: DEFAULT_ORIGINS,
         source: 'default',
         note: `${OPTIONS_FILE} could not be read (EACCES)`,
      });
   });

   it('uses the default with no user data folder', () => {
      const readOptions = vi.fn();
      const result = resolveFoundryOrigins({
         userData: null,
         env: {},
         readOptions,
      });
      expect(result).toEqual({
         origins: DEFAULT_ORIGINS,
         source: 'default',
      });
      expect(result.note).toBeUndefined();
      expect(readOptions).not.toHaveBeenCalled();
   });

   it('treats an empty WIRETAP_FOUNDRY_ORIGIN as unset', () => {
      expect(withOptions('{"port": 31000}', { WIRETAP_FOUNDRY_ORIGIN: '' }).source).toBe('options');
   });
});
