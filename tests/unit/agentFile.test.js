// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
   AGENT_FILE_NAME,
   DEFAULT_FOUNDRY_URL,
   agentFilePath,
   parseAgentConfig,
   readAgentFile,
} from '../../server/agentFile.ts';
import { ALLOWED_ORIGINS } from '../../server/origins.ts';
import { scratchRoot } from './backupTestHelpers.js';

/** @type {string} The synthetic password every test file carries. */
const SECRET = 'MOCK_SECRET_PW';

/**
 * Write an agent file under a fresh scratch root.
 * @param {string} text - The content written to agent.json.
 * @returns {string} The scratch root that holds `.wiretap/agent.json`.
 */
function rootWithFile(text) {
   /** @type {string} The scratch root. */
   const root = scratchRoot('agent-file');
   fs.mkdirSync(path.join(root, '.wiretap'));
   fs.writeFileSync(path.join(root, '.wiretap', AGENT_FILE_NAME), text);
   return root;
}

/**
 * Parse a value written as JSON and return the problem text, failing the test when the value is accepted.
 * @param {unknown} value - The file content before `JSON.stringify`.
 * @returns {string} The problem text.
 * @throws {Error} When the value is accepted.
 */
function problemOf(value) {
   /** @type {ReturnType<typeof parseAgentConfig>} The parse result. */
   const result = parseAgentConfig(JSON.stringify(value));
   if (result.ok) {
      throw new Error('the value was accepted');
   }
   return result.problem;
}

/**
 * Report whether this platform lets the test process create a symbolic link to a directory.
 * @returns {boolean} True when `fs.symlinkSync` succeeds.
 */
function canSymlink() {
   /** @type {string} A scratch root for the probe link. */
   const root = scratchRoot('agent-file-link-probe');
   fs.mkdirSync(path.join(root, 'target'));
   try {
      fs.symlinkSync(path.join(root, 'target'), path.join(root, 'link'), 'dir');
      return true;
   } catch {
      return false;
   }
}

/** @type {boolean} Whether symbolic links can be created here. */
const SYMLINKS = canSymlink();

describe('agentFilePath', () => {
   it('names agent.json in the .wiretap folder', () => {
      expect(agentFilePath('/x')).toBe(path.join('/x', '.wiretap', 'agent.json'));
      expect(DEFAULT_FOUNDRY_URL).toBe('http://localhost:30000');
   });
});

describe('parseAgentConfig', () => {
   it('reads a full file', () => {
      /** @type {Record<string, string>} A file with every key. */
      const input = {
         user: 'Wiretap E2E Agent',
         password: SECRET,
         foundryUrl: 'http://localhost:30000',
         browserPath: 'C:/Example/browser.exe',
      };
      expect(parseAgentConfig(JSON.stringify(input))).toEqual({
         ok: true,
         config: input,
      });
   });

   it('keeps only the origin of foundryUrl', () => {
      expect(parseAgentConfig(JSON.stringify({
         user: 'MOCK',
         foundryUrl: 'http://127.0.0.1:30000/game?x=1',
      }))).toEqual({
         ok: true,
         config: {
            user: 'MOCK',
            foundryUrl: 'http://127.0.0.1:30000',
         },
      });
   });

   it('defaults foundryUrl and treats an empty password as none', () => {
      /** @type {ReturnType<typeof parseAgentConfig>} The parse result. */
      const result = parseAgentConfig(JSON.stringify({
         user: 'MOCK',
         password: '',
      }));
      expect(result).toEqual({
         ok: true,
         config: {
            user: 'MOCK',
            foundryUrl: 'http://localhost:30000',
         },
      });
      expect(result.ok && 'password' in result.config).toBe(false);
   });

   it('refuses an unparsable file', () => {
      expect(parseAgentConfig('{')).toEqual({
         ok: false,
         problem: 'the file is not valid JSON',
      });
   });

   it('an unparsable file names no file text', () => {
      expect(parseAgentConfig('{"user":"MOCK","password":"MOCK_SECRET_PW"')).toEqual({
         ok: false,
         problem: 'the file is not valid JSON',
      });
   });

   it('refuses a file that is not one object', () => {
      for (const value of [[], null, 'MOCK', 3]) {
         expect(problemOf(value)).toBe('the file must hold one JSON object');
      }
   });

   it('refuses an unknown key', () => {
      expect(problemOf({
         user: 'MOCK',
         colour: 'red',
         other: 1,
      })).toBe('unknown key "colour"');
      expect(parseAgentConfig('{"user":"MOCK","__proto__":{}}')).toEqual({
         ok: false,
         problem: 'unknown key "__proto__"',
      });
   });

   it('cleans and bounds an unknown key name', () => {
      /** @type {string} The problem for a long key with a newline. */
      const problem = problemOf({
         user: 'MOCK',
         ['a\n'.repeat(100)]: 1,
      });
      expect(problem).not.toContain('\n');
      expect(Buffer.byteLength(problem)).toBeLessThanOrEqual(256);
   });

   it('refuses a missing or empty user', () => {
      for (const value of [{}, { user: '' }, { user: 3 }]) {
         expect(problemOf(value)).toBe('"user" must be the name of a Foundry user');
      }
   });

   it('refuses a password that is not a string', () => {
      expect(problemOf({
         user: 'MOCK',
         password: 1,
      })).toBe('"password" must be a string');
   });

   it('refuses a non-http foundryUrl', () => {
      for (const foundryUrl of [
         'ftp://localhost:30000',
         'not a url',
         5,
         null,
      ]) {
         expect(problemOf({
            user: 'MOCK',
            foundryUrl,
         })).toBe('"foundryUrl" must be an http address');
      }
   });

   it('refuses a Foundry address outside the allowed origins', () => {
      /** @type {string} The problem text. */
      const problem = problemOf({
         user: 'MOCK',
         foundryUrl: 'https://foundry.example.com/game',
      });
      expect(problem).toBe(`the Foundry address https://foundry.example.com is not an allowed origin (${
         ALLOWED_ORIGINS.join(', ')})`);
      expect(Buffer.byteLength(problem)).toBeLessThanOrEqual(256);
   });

   it('refuses an empty browserPath', () => {
      for (const browserPath of ['', 7]) {
         expect(problemOf({
            user: 'MOCK',
            browserPath,
         })).toBe('"browserPath" must be the path of a browser executable');
      }
   });

   it('no problem text holds the password', () => {
      /** @type {string[]} Malformed files that each carry the password. */
      const variants = [
         `{"password":"${SECRET}"`,
         `["${SECRET}"]`,
         JSON.stringify({
            password: SECRET,
            [SECRET]: 1,
         }).replace(`"${SECRET}":1`, '"user":"MOCK","extra":1'),
         JSON.stringify({ password: SECRET }),
         JSON.stringify({
            user: 'MOCK',
            password: SECRET,
            foundryUrl: `http://user:${SECRET}@example.com`,
         }),
         JSON.stringify({
            user: 'MOCK',
            password: SECRET,
            foundryUrl: `${SECRET}`,
         }),
         JSON.stringify({
            user: 'MOCK',
            password: SECRET,
            browserPath: '',
         }),
      ];
      for (const text of variants) {
         /** @type {ReturnType<typeof parseAgentConfig>} The parse result. */
         const result = parseAgentConfig(text);
         expect(result.ok).toBe(false);
         expect(result.ok ? '' : result.problem).not.toContain(SECRET);
      }
   });
});

describe('readAgentFile', () => {
   it('reads the file from <root>/.wiretap/agent.json', () => {
      /** @type {string} The scratch root. */
      const root = rootWithFile(JSON.stringify({ user: 'MOCK' }));
      expect(readAgentFile(root)).toEqual({
         kind: 'ok',
         path: agentFilePath(root),
         config: {
            user: 'MOCK',
            foundryUrl: 'http://localhost:30000',
         },
      });
   });

   it('reports a missing file and a missing folder as missing without creating anything', () => {
      /** @type {string} A root with no .wiretap folder. */
      const bare = scratchRoot('agent-file');
      expect(readAgentFile(bare)).toEqual({
         kind: 'missing',
         path: agentFilePath(bare),
      });
      expect(fs.existsSync(path.join(bare, '.wiretap'))).toBe(false);
      /** @type {string} A root with an empty .wiretap folder. */
      const empty = scratchRoot('agent-file');
      fs.mkdirSync(path.join(empty, '.wiretap'));
      expect(readAgentFile(empty)).toEqual({
         kind: 'missing',
         path: agentFilePath(empty),
      });
      expect(fs.readdirSync(path.join(empty, '.wiretap'))).toEqual([]);
   });

   it('reports a file problem as invalid with the path', () => {
      /** @type {string} The scratch root. */
      const root = rootWithFile('{"user":"MOCK","password":"MOCK_SECRET_PW"');
      expect(readAgentFile(root)).toEqual({
         kind: 'invalid',
         path: agentFilePath(root),
         problem: 'the file is not valid JSON',
      });
   });

   it('reports a read error by its code', () => {
      /** @type {string} A root whose agent.json is a folder. */
      const root = scratchRoot('agent-file');
      fs.mkdirSync(path.join(root, '.wiretap', AGENT_FILE_NAME), { recursive: true });
      expect(readAgentFile(root)).toEqual({
         kind: 'invalid',
         path: agentFilePath(root),
         problem: 'the file cannot be read (EISDIR)',
      });
   });

   it.skipIf(!SYMLINKS)('refuses a symbolic link', () => {
      /** @type {string} A real folder holding a valid agent file. */
      const target = rootWithFile(JSON.stringify({ user: 'MOCK' }));
      /** @type {string} A root whose .wiretap is a link to that folder. */
      const linkedFolder = scratchRoot('agent-file');
      fs.symlinkSync(path.join(target, '.wiretap'), path.join(linkedFolder, '.wiretap'), 'dir');
      expect(readAgentFile(linkedFolder)).toEqual({
         kind: 'invalid',
         path: agentFilePath(linkedFolder),
         problem: 'a symbolic link is refused',
      });
      /** @type {string} A root whose agent.json is a link to the real file. */
      const linkedFile = scratchRoot('agent-file');
      fs.mkdirSync(path.join(linkedFile, '.wiretap'));
      /** @type {boolean} Whether a file link could be created (Windows may refuse it without the privilege). */
      let fileLinked = true;
      try {
         fs.symlinkSync(agentFilePath(target), agentFilePath(linkedFile), 'file');
      } catch {
         fileLinked = false;
      }
      if (fileLinked) {
         expect(readAgentFile(linkedFile)).toEqual({
            kind: 'invalid',
            path: agentFilePath(linkedFile),
            problem: 'a symbolic link is refused',
         });
      }
   });
});
