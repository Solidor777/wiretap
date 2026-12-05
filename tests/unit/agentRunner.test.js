// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
   AGENT_LOG_PREFIX,
   BACKOFF_FIRST_MS,
   BACKOFF_MAX_MS,
   BACKOFF_RESET_MS,
   READY_WAIT_MS,
   createAgentRunner,
   nextDelay,
} from '../../server/agentRunner.ts';

// The agent file content every test starts from.
const CONFIG = {
   user: 'MOCK_AGENT',
   password: 'MOCK_SECRET_PW',
   foundryUrl: 'http://localhost:30000',
};

// The agent file path the runner names in its lines.
const FILE_PATH = 'C:/mock/.wiretap/agent.json';

// The sidecar address handed to every login.
const SIDECAR_URL = 'http://127.0.0.1:31416';

/**
 * Build a fake agent session whose loss the test fires.
 * @param {string} userId - The logged-in user's id.
 * @param {number} role - The logged-in user's role.
 * @returns {object} The session with `lose(cause)` and a `close` spy.
 */
function makeSession(userId, role) {
   /** @type {Function[]} The loss listeners. */
   const listeners = [];
   return {
      userId,
      role,
      onLost: (listener) => listeners.push(listener),
      close: vi.fn(async () => undefined),
      lose: (cause) => {
         for (const listener of listeners) {
            listener(cause);
         }
      },
   };
}

/**
 * Build a fake launcher. Each login takes the next scripted outcome: a failure word, `'ok'` (a session for user
 * `u1`), `{ role }` (a session with that role), an Error (the login rejects with it) or a promise (the login waits on
 * it). With no script left, the login succeeds.
 * @returns {object} The launcher, its browsers, its sessions, its script and a switch that makes launch find nothing.
 */
function makeLauncher() {
   const fake = {
      browsers: [],
      sessions: [],
      script: [],
      noBrowser: false,
      launcher: {
         launch: vi.fn(async () => {
            if (fake.noBrowser) {
               return undefined;
            }
            /** @type {Function[]} The disconnect listeners of this browser. */
            const listeners = [];
            const browser = {
               login: vi.fn(async (config, sidecarUrl) => {
                  const step = fake.script.length > 0 ? fake.script.shift() : 'ok';
                  if (step instanceof Error) {
                     throw step;
                  }
                  const outcome = step instanceof Promise ? await step : step;
                  if (outcome === 'ok' || typeof outcome === 'object') {
                     const session = makeSession('u1', outcome === 'ok' ? 3 : outcome.role);
                     fake.sessions.push(session);
                     return {
                        ok: true,
                        session,
                     };
                  }
                  return {
                     ok: false,
                     failure: outcome,
                  };
               }),
               onDisconnected: (listener) => listeners.push(listener),
               close: vi.fn(async () => undefined),
               disconnect: () => {
                  for (const listener of listeners) {
                     listener();
                  }
               },
            };
            fake.browsers.push(browser);
            return browser;
         }),
      },
   };
   return fake;
}

/**
 * Build a fake bridge: a registry listener list, settable endpoints and identify refusals the test fires.
 * @returns {object} The bridge, an `add(kind, userId)` that registers and notifies, and `refuse(refusal)`.
 */
function makeBridge() {
   /** @type {Set<Function>} The listeners `subscribe` added, told about every endpoint change. */
   const listeners = new Set();
   /** @type {Set<Function>} The listeners `onIdentifyRefused` added, told about every refusal. */
   const refusalListeners = new Set();
   /** @type {Set<string>} Registered endpoints as `kind:userId`. */
   const endpoints = new Set();
   return {
      listeners,
      refusalListeners,
      bridge: {
         subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
         },
         hasEndpoint: (kind, userId) => endpoints.has(`${kind}:${userId}`),
         onIdentifyRefused: (listener) => {
            refusalListeners.add(listener);
            return () => refusalListeners.delete(listener);
         },
      },
      add: (kind, userId) => {
         endpoints.add(`${kind}:${userId}`);
         for (const listener of listeners) {
            listener();
         }
      },
      remove: (kind, userId) => {
         endpoints.delete(`${kind}:${userId}`);
      },
      refuse: (refusal) => {
         for (const listener of refusalListeners) {
            listener(refusal);
         }
      },
   };
}

/** @type {ReturnType<typeof makeLauncher>} The launcher of the current test. */
let fake;
/** @type {ReturnType<typeof makeBridge>} The bridge of the current test. */
let watch;
/** @type {import('vitest').Mock} The runner's log sink. */
let log;

/**
 * Create a runner over the current fakes.
 * @param {object} [config] - The agent file content.
 * @returns {ReturnType<typeof createAgentRunner>} A runner over the fake launcher and bridge, logging to `log`.
 */
function makeRunner(config = CONFIG) {
   return createAgentRunner({
      config,
      filePath: FILE_PATH,
      sidecarUrl: SIDECAR_URL,
      launcher: fake.launcher,
      bridge: watch.bridge,
      log,
      now: Date.now,
   });
}

/**
 * Read the logged lines without their prefix.
 * @returns {string[]} The text after `AGENT_LOG_PREFIX` of each line.
 */
function lines() {
   return log.mock.calls.map(([line]) => {
      expect(line.startsWith(AGENT_LOG_PREFIX)).toBe(true);
      return line.slice(AGENT_LOG_PREFIX.length);
   });
}

/**
 * Read the delays of the `retrying in` lines, in seconds.
 * @returns {number[]} The delays in log order.
 */
function retryDelays() {
   return lines()
      .filter((line) => line.startsWith('retrying in '))
      .map((line) => Number(/^retrying in (\d+) s$/.exec(line)[1]));
}

/**
 * Let pending promise callbacks run without moving the clock.
 * @returns {Promise<void>}
 */
async function settle() {
   await vi.advanceTimersByTimeAsync(0);
}

/**
 * Start a runner and bring it to ready.
 * @returns {Promise<ReturnType<typeof createAgentRunner>>} The ready runner.
 */
async function startReady() {
   const runner = makeRunner();
   runner.start();
   await settle();
   watch.add('agent', 'u1');
   expect(runner.state()).toBe('ready');
   return runner;
}

beforeEach(() => {
   vi.useFakeTimers();
   fake = makeLauncher();
   watch = makeBridge();
   log = vi.fn();
});

afterEach(() => {
   vi.useRealTimers();
});

describe('nextDelay', () => {
   it('starts at the first delay, doubles, and caps', () => {
      expect(nextDelay(undefined)).toBe(BACKOFF_FIRST_MS);
      expect(nextDelay(1_000)).toBe(2_000);
      expect(nextDelay(32_000)).toBe(BACKOFF_MAX_MS);
      expect(nextDelay(BACKOFF_MAX_MS)).toBe(BACKOFF_MAX_MS);
   });
});

describe('createAgentRunner', () => {
   it('is ready only once the registry shows an agent endpoint for the user', async () => {
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(fake.browsers[0].login).toHaveBeenCalledWith(CONFIG, SIDECAR_URL);
      expect(runner.state()).toBe('starting');
      expect(lines()).not.toContain('ready');
      watch.add('agent', 'u1');
      expect(runner.state()).toBe('ready');
      expect(log).toHaveBeenCalledWith('Wiretap agent | ready');
      expect(lines()).toEqual([
         'starting as MOCK_AGENT',
         'logged in as MOCK_AGENT',
         'ready',
      ]);
   });

   it('is ready at once when the endpoint is already registered at login', async () => {
      watch.add('agent', 'u1');
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(runner.state()).toBe('ready');
   });

   it('does not count a human endpoint of the same user', async () => {
      const runner = makeRunner();
      runner.start();
      await settle();
      watch.add('human', 'u1');
      expect(runner.state()).toBe('starting');
   });

   it('recovers by a fresh login when the page leaves the game', async () => {
      const runner = await startReady();
      fake.sessions[0].lose('left the game page');
      expect(lines().slice(-2)).toEqual([
         'lost (left the game page)',
         'retrying in 1 s',
      ]);
      expect(runner.state()).toBe('retrying');
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(999);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(2);
      expect(fake.launcher.launch).toHaveBeenCalledTimes(1);
   });

   it('relaunches the browser after it crashes', async () => {
      await startReady();
      fake.browsers[0].disconnect();
      fake.sessions[0].lose('browser closed');
      expect(lines().filter((line) => line.startsWith('lost ('))).toEqual(['lost (browser closed)']);
      expect(retryDelays()).toEqual([1]);
      await vi.advanceTimersByTimeAsync(BACKOFF_FIRST_MS);
      expect(fake.launcher.launch).toHaveBeenCalledTimes(2);
      expect(fake.browsers[1].login).toHaveBeenCalledTimes(1);
   });

   it('drops a browser that disconnects while waiting to retry and relaunches it', async () => {
      fake.script.push('unreachable');
      const runner = makeRunner();
      runner.start();
      await settle();
      fake.browsers[0].disconnect();
      expect(lines().filter((line) => line.startsWith('lost ('))).toEqual([]);
      await vi.advanceTimersByTimeAsync(BACKOFF_FIRST_MS);
      expect(fake.launcher.launch).toHaveBeenCalledTimes(2);
   });

   it('backs off 1, 2, 4 ... 60 s and caps there', async () => {
      fake.script.push(...Array(8).fill('unreachable'));
      const runner = makeRunner();
      runner.start();
      await settle();
      await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000 + 8_000 + 16_000 + 32_000 + 60_000);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(8);
      expect(retryDelays()).toEqual([
         1,
         2,
         4,
         8,
         16,
         32,
         60,
         60,
      ]);
      expect(lines()).toContain('login failed: unreachable');
   });

   it('resets the delay after 5 minutes ready, and not before', async () => {
      fake.script.push('unreachable', 'unreachable', 'unreachable');
      const runner = makeRunner();
      runner.start();
      await settle();
      await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000);
      watch.add('agent', 'u1');
      expect(runner.state()).toBe('ready');
      expect(retryDelays()).toEqual([
         1,
         2,
         4,
      ]);
      await vi.advanceTimersByTimeAsync(BACKOFF_RESET_MS - 1);
      fake.sessions[0].lose('page crashed');
      expect(retryDelays().at(-1)).toBe(8);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(runner.state()).toBe('ready');
      await vi.advanceTimersByTimeAsync(BACKOFF_RESET_MS);
      fake.sessions[1].lose('page crashed');
      expect(retryDelays().at(-1)).toBe(1);
   });

   it('keeps retrying while Foundry has no world, then becomes ready', async () => {
      fake.script.push('no-world', 'no-world', 'no-world');
      const runner = makeRunner();
      runner.start();
      await settle();
      await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(4);
      expect(lines().filter((line) => line === 'login failed: no-world')).toHaveLength(3);
      watch.add('agent', 'u1');
      expect(runner.state()).toBe('ready');
   });

   it('backs off at the cap for a wrong password or unknown user and logs each attempt', async () => {
      fake.script.push('wrong-password', 'unknown-user', 'unreachable');
      const runner = makeRunner();
      runner.start();
      await settle();
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS - 1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1 + BACKOFF_MAX_MS);
      expect(lines().filter((line) => line.startsWith('login failed: '))).toEqual([
         'login failed: wrong-password',
         'login failed: unknown-user',
         'login failed: unreachable',
      ]);
      expect(retryDelays()).toEqual([
         60,
         60,
         60,
      ]);
   });

   it('says Foundry did not finish loading for a login timeout', async () => {
      fake.script.push('timeout');
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(lines().find((line) => line.startsWith('login failed: timeout'))).toMatch(/did not finish loading/);
   });

   it('backs off at the cap when identify is refused', async () => {
      const runner = makeRunner();
      runner.start();
      await settle();
      watch.refuse({
         userId: 'other',
         code: 'NOT_GM',
      });
      expect(runner.state()).toBe('starting');
      watch.refuse({
         userId: 'u1',
         code: 'NOT_GM',
      });
      expect(lines().slice(-2)).toEqual([
         'Foundry refused the agent\'s identify: NOT_GM',
         'retrying in 60 s',
      ]);
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
      expect(runner.state()).toBe('retrying');
   });

   it('backs off at the cap when identify is refused while the login is still running', async () => {
      /** @type {Function} Resolves the scripted login. */
      let finishLogin;
      fake.script.push(new Promise((resolve) => {
         finishLogin = resolve;
      }));
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(fake.sessions).toHaveLength(0);
      watch.refuse({
         userId: 'u1',
         code: 'NOT_GM',
      });
      watch.refuse({
         userId: 'other',
         code: 'PROTOCOL_MISMATCH',
      });
      finishLogin('ok');
      await settle();
      expect(lines().slice(-3)).toEqual([
         'logged in as MOCK_AGENT',
         'Foundry refused the agent\'s identify: NOT_GM',
         'retrying in 60 s',
      ]);
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
      expect(runner.state()).toBe('retrying');
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS - 1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(1);
      expect(lines().some((line) => line.startsWith('lost ('))).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(2);
   });

   it('treats a missing identify as a loss after 30 s', async () => {
      const runner = makeRunner();
      runner.start();
      await settle();
      await vi.advanceTimersByTimeAsync(READY_WAIT_MS - 1);
      expect(runner.state()).toBe('starting');
      await vi.advanceTimersByTimeAsync(1);
      expect(lines().slice(-2)).toEqual([
         'lost (the Wiretap client did not identify)',
         'retrying in 1 s',
      ]);
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
   });

   it('backs off a user below Assistant GM like a wrong password, with no identify wait', async () => {
      fake.script.push({ role: 1 });
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(lines().slice(-3)).toEqual([
         'logged in as MOCK_AGENT',
         'MOCK_AGENT is not an Assistant GM or Gamemaster; Wiretap connects only GM clients',
         'retrying in 60 s',
      ]);
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
      expect(runner.state()).toBe('retrying');
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS - 1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(1);
      expect(lines().some((line) => line.startsWith('lost ('))).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(2);
   });

   it('warns when the agent user is a Gamemaster', async () => {
      fake.script.push({ role: 4 }, { role: 4 });
      const runner = makeRunner();
      runner.start();
      await settle();
      fake.sessions[0].lose('page closed');
      await vi.advanceTimersByTimeAsync(BACKOFF_FIRST_MS);
      expect(fake.sessions).toHaveLength(2);
      expect(lines().filter((line) => line.startsWith('warning: '))).toEqual([
         'warning: MOCK_AGENT is a Gamemaster; an Assistant GM is enough',
      ]);
   });

   it('does not warn about an Assistant GM', async () => {
      await startReady();
      expect(lines().filter((line) => line.startsWith('warning: '))).toEqual([]);
   });

   it('warns at start when there is no password', () => {
      for (const config of [
         {
            user: 'MOCK_AGENT',
            foundryUrl: 'http://localhost:30000',
         },
         {
            user: 'MOCK_AGENT',
            password: '',
            foundryUrl: 'http://localhost:30000',
         },
      ]) {
         log = vi.fn();
         makeRunner(config).start();
         expect(lines()).toEqual([
            'starting as MOCK_AGENT',
            'warning: the agent user has no password; anyone who can reach Foundry\'s login page can log in as this '
               + 'Assistant GM',
         ]);
      }
      log = vi.fn();
      makeRunner().start();
      expect(lines()).toEqual(['starting as MOCK_AGENT']);
   });

   it('stops when no browser is found and names browserPath', async () => {
      fake.noBrowser = true;
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(runner.state()).toBe('stopped');
      expect(lines().at(-1)).toBe(
         `no browser found: install Chrome or Edge, or set "browserPath" in ${FILE_PATH}`,
      );
      expect(vi.getTimerCount()).toBe(0);
      expect(watch.listeners.size).toBe(0);
      expect(watch.refusalListeners.size).toBe(0);
   });

   it('stop closes the browser, clears timers and logs stopped', async () => {
      const runner = makeRunner();
      runner.start();
      await settle();
      expect(vi.getTimerCount()).toBe(1);
      runner.stop();
      expect(vi.getTimerCount()).toBe(0);
      expect(runner.state()).toBe('stopped');
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
      expect(fake.browsers[0].close).toHaveBeenCalledTimes(1);
      expect(watch.listeners.size).toBe(0);
      expect(watch.refusalListeners.size).toBe(0);
      expect(lines().at(-1)).toBe('stopped');
      runner.stop();
      expect(lines().filter((line) => line === 'stopped')).toHaveLength(1);
   });

   it('closes and ignores a login that resolves after stop', async () => {
      /** @type {Function} Resolves the pending login. */
      let finish;
      fake.script.push(new Promise((resolve) => {
         finish = resolve;
      }));
      const runner = makeRunner();
      runner.start();
      await settle();
      runner.stop();
      const before = log.mock.calls.length;
      finish('ok');
      await settle();
      expect(fake.sessions[0].close).toHaveBeenCalledTimes(1);
      expect(log.mock.calls.length).toBe(before);
      expect(vi.getTimerCount()).toBe(0);
      expect(runner.state()).toBe('stopped');
   });

   it('ignores close rejections on stop', async () => {
      const runner = makeRunner();
      runner.start();
      await settle();
      fake.sessions[0].close.mockRejectedValue(new Error('gone'));
      fake.browsers[0].close.mockRejectedValue(new Error('gone'));
      runner.stop();
      await settle();
      expect(runner.state()).toBe('stopped');
   });

   it('runs one attempt at a time and handles a loss during an attempt once', async () => {
      /** @type {Function} Resolves the second, pending login. */
      let finish;
      fake.script.push('ok', new Promise((resolve) => {
         finish = resolve;
      }));
      const runner = makeRunner();
      runner.start();
      await settle();
      fake.sessions[0].lose('page crashed');
      await vi.advanceTimersByTimeAsync(BACKOFF_FIRST_MS);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(2);
      fake.browsers[0].disconnect();
      fake.browsers[0].disconnect();
      fake.sessions[0].lose('page crashed');
      expect(lines().filter((line) => line.startsWith('lost ('))).toEqual([
         'lost (page crashed)',
         'lost (browser closed)',
      ]);
      expect(retryDelays()).toEqual([
         1,
         2,
      ]);
      finish('ok');
      await settle();
      expect(fake.sessions[1].close).toHaveBeenCalledTimes(1);
      expect(lines().filter((line) => line.startsWith('logged in as '))).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fake.launcher.launch).toHaveBeenCalledTimes(2);
      expect(fake.browsers[1].login).toHaveBeenCalledTimes(1);
      expect(fake.browsers[0].login).toHaveBeenCalledTimes(2);
   });

   it('never logs the password', async () => {
      fake.script.push(
         'unreachable',
         'wrong-password',
         new Error('MOCK_SECRET_PW'),
         { role: 4 },
         'ok',
         'ok',
      );
      const runner = makeRunner();
      runner.start();
      await settle();
      await vi.advanceTimersByTimeAsync(BACKOFF_FIRST_MS);
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS);
      expect(lines()).toContain('lost (unexpected failure)');
      expect(retryDelays().at(-1)).toBe(60);
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS);
      watch.refuse({
         userId: 'u1',
         code: 'NOT_GM',
      });
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS + READY_WAIT_MS);
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS);
      watch.add('agent', 'u1');
      expect(runner.state()).toBe('ready');
      fake.browsers[0].disconnect();
      runner.stop();
      expect(lines().filter((line) => line.startsWith('lost ('))).toEqual([
         'lost (unexpected failure)',
         'lost (the Wiretap client did not identify)',
         'lost (browser closed)',
      ]);
      expect(log.mock.calls.some(([line]) => line.includes('MOCK_SECRET_PW'))).toBe(false);
   });
});
