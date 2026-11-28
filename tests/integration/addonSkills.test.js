// @vitest-environment node
/**
 * Add-on skills over real sockets: a fake GM client pushes gates, settings and registries over Socket.IO to a full-mode
 * sidecar, and the MCP SDK client reads `read_skill` over HTTP, while the tests watch the skill folder on disk.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHarness } from './mcpHarness.js';
import { registryPayload, skillEntry, skillText } from '../unit/scriptFixtures.js';
import { fakeTrash, scratchRoot } from '../unit/backupTestHelpers.js';
import { closedGateState } from '../../shared/gates.js';
import { inspectSkill } from '../../shared/skills.js';

/** @type {ReturnType<typeof createHarness>} The harness of the running test. */
let harness;

/** @type {object} A gate state that allows the plugin module `my-mod` and keeps every other gate closed. */
const allow = {
   ...closedGateState(),
   allowedPluginModules: ['my-mod'],
};

/** @type {{ name: string, files: { path: string, text: string }[] }} The shipped `wiretap` skill entry. */
const shipped = {
   name: 'wiretap',
   files: [
      {
         path: 'SKILL.md',
         text: skillText('wiretap'),
      },
   ],
};

/** @type {{ timeout: number }} The bound of every wait on the sidecar. */
const POLL = { timeout: 1000 };

/**
 * Start a full-mode sidecar whose skill folder lives under a fresh scratch root, with a fake recycle bin.
 * @returns {Promise<{ root: string, trash: ReturnType<typeof fakeTrash>, skillsDir: string }>} The scratch root, the
 * recycle bin and the directory holding one folder per skill.
 */
async function startFull() {
   /** @type {string} The scratch root that holds `.wiretap/`. */
   const root = scratchRoot('addonSkills');
   /** @type {ReturnType<typeof fakeTrash>} The recycle bin stand-in. */
   const trash = fakeTrash(path.join(root, 'bin'));
   harness = createHarness();
   await harness.start({
      mode: 'full',
      serverOptions: {
         skills: {
            root,
            trash,
         },
      },
   });
   /** @type {string} The directory holding one folder per skill. */
   const skillsDir = path.join(root, '.wiretap', `skills-${harness.sidecarMcpPort()}`, '.claude', 'skills');
   return {
      root,
      trash,
      skillsDir,
   };
}

/**
 * List what each recycle bin call took: the entries of each held directory the fake bin moved into `<root>/bin`.
 * @param {string} root - The scratch root.
 * @param {ReturnType<typeof fakeTrash>} trash - The recycle bin stand-in.
 * @returns {string[][]} The entry names of each held directory, in call order.
 */
function recycled(root, trash) {
   return trash.calls.map(([held]) => {
      expect(path.basename(path.dirname(held))).toBe(`skills-${harness.sidecarMcpPort()}-holding`);
      return fs.readdirSync(path.join(root, 'bin', path.basename(held)));
   });
}

/**
 * List the entries of a directory, sorted.
 * @param {string} dir - The directory to read.
 * @returns {string[]} The entry names.
 */
function entries(dir) {
   return fs.readdirSync(dir).sort();
}

/**
 * Read a file, or undefined when it does not exist.
 * @param {string} filePath - The path of the file to read.
 * @returns {string | undefined} The text.
 */
function readOrUndefined(filePath) {
   return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : undefined;
}

/**
 * Call `read_skill` and return its result.
 * @param {import('@modelcontextprotocol/sdk/client/index.js').Client} client - The SDK client.
 * @param {object} [args] - The tool arguments.
 * @returns {Promise<{ isError?: boolean, content: { type: string, text: string }[] }>} The tool result.
 */
function readSkill(client, args = {}) {
   return client.callTool({
      name: 'read_skill',
      arguments: args,
   });
}

/**
 * List the skill names `read_skill` returns with no arguments.
 * @param {import('@modelcontextprotocol/sdk/client/index.js').Client} client - The SDK client.
 * @returns {Promise<string[]>} The names, in the tool's order.
 */
async function listed(client) {
   /** @type {{ content: { text: string }[] }} The listing result. */
   const result = await readSkill(client);
   return JSON.parse(result.content[0].text).skills.map((row) => row[0]);
}

afterEach(async () => {
   await harness?.cleanup();
   harness = undefined;
});

describe('add-on skills over real sockets', () => {
   it('creates the empty skills folder at start', async () => {
      const { skillsDir } = await startFull();
      expect(fs.statSync(skillsDir).isDirectory()).toBe(true);
      expect(entries(skillsDir)).toEqual([]);
   });

   it('delivers an allowed plugin skill to the folder and to read_skill', async () => {
      const { skillsDir } = await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(allow);
      await gm.register([], [
         shipped,
         skillEntry({
            files: [
               {
                  path: 'SKILL.md',
                  text: skillText('guide'),
               },
               {
                  path: 'references/a.md',
                  text: 'A',
               },
            ],
         }),
      ]);
      await expect.poll(() => readOrUndefined(path.join(skillsDir, 'my-mod__guide', 'SKILL.md')), POLL)
         .toBe(skillText('my-mod__guide'));
      expect(readOrUndefined(path.join(skillsDir, 'my-mod__guide', 'references', 'a.md'))).toBe('A');
      expect(fs.existsSync(path.join(skillsDir, 'wiretap', 'SKILL.md'))).toBe(true);
      expect(await listed(client)).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);
      const result = await readSkill(client, {
         name: 'my-mod__guide',
         file: 'references/a.md',
      });
      expect(result.content[0].text).toBe('A');
   });

   it('keeps a plugin skill out while its module is not allowed, and recycles it when the gate closes', async () => {
      const { root, skillsDir, trash } = await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(closedGateState());
      await gm.register([], [
         shipped,
         skillEntry(),
      ]);
      await expect.poll(() => fs.existsSync(path.join(skillsDir, 'wiretap', 'SKILL.md')), POLL).toBe(true);
      expect(entries(skillsDir)).toEqual(['wiretap']);
      expect(await listed(client)).toEqual(['wiretap']);

      await gm.pushGates(allow);
      await expect.poll(() => entries(skillsDir), POLL).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);
      expect(await listed(client)).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);

      await gm.pushGates(closedGateState());
      await expect.poll(() => entries(skillsDir), POLL).toEqual(['wiretap']);
      expect(await listed(client)).toEqual(['wiretap']);
      expect(recycled(root, trash)).toEqual([['my-mod__guide']]);
   });

   it('keeps the folder when the GM endpoint leaves, and the next endpoint brings it up to date', async () => {
      const { root, skillsDir, trash } = await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(allow);
      await gm.register([], [
         shipped,
         skillEntry(),
      ]);
      await expect.poll(() => entries(skillsDir), POLL).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);

      gm.socket.disconnect();
      await expect.poll(() => listed(client), POLL).toEqual([]);
      // One more HTTP round trip spans several event-loop turns, so a sync scheduled by the disconnect has run.
      expect(await listed(client)).toEqual([]);
      expect(trash.calls).toEqual([]);
      expect(entries(skillsDir)).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);

      const next = await harness.connectGm();
      await next.pushGates(closedGateState());
      await next.register([], [
         shipped,
         skillEntry(),
      ]);
      await expect.poll(() => entries(skillsDir), POLL).toEqual(['wiretap']);
      expect(recycled(root, trash)).toContainEqual(['my-mod__guide']);
   });

   it('keeps the folder while a new GM endpoint has pushed no registry, and syncs its first push', async () => {
      const { root, skillsDir, trash } = await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(allow);
      await gm.register([], [
         shipped,
         skillEntry(),
      ]);
      await expect.poll(() => entries(skillsDir), POLL).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);
      gm.socket.disconnect();
      await expect.poll(() => listed(client), POLL).toEqual([]);

      const next = await harness.connectGm();
      await next.pushGates(allow);
      // One more HTTP round trip spans several event-loop turns, so a sync scheduled by the identify has run.
      expect(await listed(client)).toEqual([]);
      expect(trash.calls).toEqual([]);
      expect(entries(skillsDir)).toEqual([
         'my-mod__guide',
         'wiretap',
      ]);

      await next.register([], [shipped]);
      await expect.poll(() => entries(skillsDir), POLL).toEqual(['wiretap']);
      expect(recycled(root, trash)).toEqual([['my-mod__guide']]);
   });

   it('empties the folder when a new GM endpoint\'s first push lists no skills', async () => {
      const { root, skillsDir, trash } = await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.register([], [shipped]);
      await expect.poll(() => entries(skillsDir), POLL).toEqual(['wiretap']);
      gm.socket.disconnect();
      await expect.poll(() => listed(client), POLL).toEqual([]);

      const next = await harness.connectGm();
      await next.register([], []);
      await expect.poll(() => entries(skillsDir), POLL).toEqual([]);
      expect(recycled(root, trash)).toEqual([['wiretap']]);
   });

   it('does not write a skill the sidecar refuses', async () => {
      const { root, skillsDir } = await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(allow);
      await gm.registerRaw(registryPayload([], {
         skills: [
            shipped,
            skillEntry({
               files: [
                  {
                     path: 'SKILL.md',
                     text: skillText('guide'),
                  },
                  {
                     path: '../x.md',
                     text: 'x',
                  },
               ],
            }),
         ],
      }));
      await expect.poll(() => fs.existsSync(path.join(skillsDir, 'wiretap', 'SKILL.md')), POLL).toBe(true);
      expect(entries(skillsDir)).not.toContain('my-mod__guide');
      expect(await listed(client)).not.toContain('my-mod__guide');
      expect(fs.existsSync(path.join(root, '.wiretap', 'x.md'))).toBe(false);
      expect(fs.existsSync(path.join(root, 'x.md'))).toBe(false);
   });

   it("holds a risky skill until the endpoint's decisions allow its exact version", async () => {
      const { root, skillsDir, trash } = await startFull();
      /** @type {string} A SKILL.md whose frontmatter grants a tool, which makes the skill risky. */
      const riskyText = '---\nname: risky\ndescription: A risky guide.\nallowed-tools: Read\n---\nBody.\n';
      const risky = skillEntry({
         name: 'my-mod__risky',
         files: [
            {
               path: 'SKILL.md',
               text: riskyText,
            },
         ],
      });
      /** @type {string} The sha256 of the risky skill as sent. */
      const sha = inspectSkill(risky.files).sha256;
      /**
       * Build bridge settings holding one decision for the risky skill.
       * @param {'allow' | 'block'} decision - Whether the GM allows or blocks the skill.
       * @param {string} [sha256] - The version it applies to; defaults to the risky skill's.
       * @returns {object} The settings.
       */
      const decide = (decision, sha256 = sha) => ({
         backupFolder: '',
         skillDecisions: [
            {
               name: 'my-mod__risky',
               sha256,
               decision,
            },
         ],
      });
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(allow);
      await gm.register([], [
         shipped,
         risky,
      ]);
      await expect.poll(() => fs.existsSync(path.join(skillsDir, 'wiretap', 'SKILL.md')), POLL).toBe(true);
      expect(entries(skillsDir)).not.toContain('my-mod__risky');
      expect(await listed(client)).not.toContain('my-mod__risky');

      await gm.pushGates(allow, decide('allow'));
      await expect.poll(() => fs.existsSync(path.join(skillsDir, 'my-mod__risky', 'SKILL.md')), POLL).toBe(true);
      expect(await listed(client)).toContain('my-mod__risky');

      await gm.pushGates(allow, decide('block'));
      await expect.poll(() => entries(skillsDir), POLL).not.toContain('my-mod__risky');
      expect(await listed(client)).not.toContain('my-mod__risky');
      expect(recycled(root, trash)).toEqual([['my-mod__risky']]);

      await gm.pushGates(allow, decide('allow', '0'.repeat(64)));
      await gm.register([], [
         shipped,
         risky,
         skillEntry({ name: 'my-mod__plain' }),
      ]);
      await expect.poll(() => fs.existsSync(path.join(skillsDir, 'my-mod__plain', 'SKILL.md')), POLL).toBe(true);
      expect(entries(skillsDir)).not.toContain('my-mod__risky');
      expect(await listed(client)).not.toContain('my-mod__risky');
   });

   it('returns a handle for a skill file over the result cap', async () => {
      await startFull();
      const gm = await harness.connectGm();
      const { client } = await harness.connectClient();
      await gm.pushGates(allow);
      await gm.register([], [
         shipped,
         skillEntry({
            files: [
               {
                  path: 'SKILL.md',
                  text: skillText('guide'),
               },
               {
                  path: 'big.md',
                  text: 'a'.repeat(200_000),
               },
            ],
         }),
      ]);
      await expect.poll(() => listed(client), POLL).toContain('my-mod__guide');
      const result = await readSkill(client, {
         name: 'my-mod__guide',
         file: 'big.md',
      });
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(result.content[0].text)).toMatchObject({ handle: expect.any(String) });
   });

   it("leaves another port's folder alone and recycles a stale skill of its own port", async () => {
      const { root, skillsDir } = await startFull();
      /** @type {string} A skill file in the folder of another port. */
      const otherPort = path.join(root, '.wiretap', 'skills-1', '.claude', 'skills', 'x__s', 'SKILL.md');
      fs.mkdirSync(path.dirname(otherPort), { recursive: true });
      fs.writeFileSync(otherPort, skillText('x__s'));
      fs.mkdirSync(path.join(skillsDir, 'stale__s'));
      fs.writeFileSync(path.join(skillsDir, 'stale__s', 'SKILL.md'), skillText('stale__s'));
      const gm = await harness.connectGm();
      await gm.register([], [shipped]);
      await expect.poll(() => entries(skillsDir), POLL).not.toContain('stale__s');
      expect(fs.existsSync(otherPort)).toBe(true);
   });
});
