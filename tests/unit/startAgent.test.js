// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { AGENT_LOG_PREFIX, startAgent } from '../../server/agentRunner.ts';
import { TEST_ALLOWED_ORIGINS, scratchRoot } from './backupTestHelpers.js';

// The password every file of these tests holds; no log line may contain it.
const SECRET = 'MOCK_SECRET_PW';

// The Socket.IO port handed to every start.
const SIDECAR_PORT = 31416;

/**
 * Create a data folder, with an agent file of the given text when one is given.
 * @param {string} [text] - The agent file text; no file is written when absent.
 * @returns {string} The data folder.
 */
function folderWith(text) {
   /** @type {string} The new data folder. */
   const dataFolder = scratchRoot('startAgent');
   if (text !== undefined) {
      fs.writeFileSync(path.join(dataFolder, 'agent.json'), text);
   }
   return dataFolder;
}

/**
 * Build a fake launcher whose browser logs in to a session of user `u1`.
 * @returns {{ launch: import('vitest').Mock, login: import('vitest').Mock }} The launcher's `launch` and its browser's
 * `login` spies.
 */
function makeLauncher() {
   /** @type {import('vitest').Mock} The browser's login. */
   const login = vi.fn(async () => ({
      ok: true,
      session: {
         userId: 'u1',
         role: 3,
         onLost: () => undefined,
         close: async () => undefined,
      },
   }));
   /** @type {import('vitest').Mock} The launcher's launch. */
   const launch = vi.fn(async () => ({
      login,
      onDisconnected: () => undefined,
      close: async () => undefined,
   }));
   return {
      launch,
      login,
   };
}

/**
 * Build a fake bridge with no endpoints.
 * @returns {object} The bridge members the runner watches.
 */
function makeBridge() {
   return {
      subscribe: () => () => undefined,
      hasEndpoint: () => false,
      onIdentifyRefused: () => () => undefined,
   };
}

/**
 * Start the agent over a data folder with fakes.
 * @param {string} dataFolder - The folder holding `agent.json`.
 * @param {ReturnType<typeof makeLauncher>} fake - The fake launcher.
 * @param {string[]} lines - Receives every log line.
 * @returns {{ stop(): void } | undefined} The started runner, or undefined.
 */
function start(dataFolder, fake, lines) {
   return startAgent({
      dataFolder,
      allowedOrigins: TEST_ALLOWED_ORIGINS,
      launcher: { launch: fake.launch },
      log: (line) => lines.push(line),
      sidecarPort: SIDECAR_PORT,
      bridge: makeBridge(),
   });
}

describe('startAgent', () => {
   it('says where the file goes when there is none and starts nothing', () => {
      /** @type {string} A data folder without an agent file. */
      const dataFolder = folderWith();
      /** @type {string[]} The logged lines. */
      const lines = [];
      const fake = makeLauncher();
      expect(start(dataFolder, fake, lines)).toBeUndefined();
      expect(lines).toEqual([
         `${AGENT_LOG_PREFIX}no agent file: create ${path.join(dataFolder, 'agent.json')} with { "user": `
            + '"<Foundry user name>" } to run the agent',
      ]);
      expect(fake.launch).not.toHaveBeenCalled();
   });

   it('logs the problem and starts nothing for an invalid file', () => {
      /** @type {string} A data folder whose agent file has no user. */
      const dataFolder = folderWith('{"foundryUrl":"http://localhost:30000"}');
      /** @type {string[]} The logged lines. */
      const lines = [];
      const fake = makeLauncher();
      expect(start(dataFolder, fake, lines)).toBeUndefined();
      expect(lines).toEqual([
         `${AGENT_LOG_PREFIX}agent file ${path.join(dataFolder, 'agent.json')}: "user" must be the name of a `
            + 'Foundry user; the agent does not start',
      ]);
      expect(fake.launch).not.toHaveBeenCalled();
   });

   it('starts the runner for a valid file', async () => {
      /** @type {string} A data folder whose agent file names a browser. */
      const dataFolder = folderWith(JSON.stringify({
         user: 'MOCK_AGENT',
         password: SECRET,
         browserPath: 'C:/mock/browser.exe',
      }));
      /** @type {string[]} The logged lines. */
      const lines = [];
      const fake = makeLauncher();
      const runner = start(dataFolder, fake, lines);
      expect(runner).toBeDefined();
      await vi.waitFor(() => expect(fake.login).toHaveBeenCalled());
      expect(fake.launch).toHaveBeenCalledWith('C:/mock/browser.exe');
      expect(fake.login.mock.calls[0][1]).toBe(`http://127.0.0.1:${SIDECAR_PORT}`);
      expect(lines).toContain(`${AGENT_LOG_PREFIX}starting as MOCK_AGENT`);
      runner.stop();
   });

   it('logs no password on any path', async () => {
      /** @type {string[]} The logged lines of every start. */
      const lines = [];
      const valid = start(folderWith(JSON.stringify({
         user: 'MOCK_AGENT',
         password: SECRET,
      })), makeLauncher(), lines);
      start(folderWith(JSON.stringify({
         user: '',
         password: SECRET,
      })), makeLauncher(), lines);
      start(folderWith(`{"user":"MOCK_AGENT","password":"${SECRET}`), makeLauncher(), lines);
      await vi.waitFor(() => expect(lines.some((line) => line.endsWith('logged in as MOCK_AGENT'))).toBe(true));
      valid.stop();
      expect(lines.length).toBeGreaterThan(3);
      expect(lines.filter((line) => line.includes(SECRET))).toEqual([]);
   });
});
