import { readAgentFile, type AgentConfig, type AgentFileRead } from './agentFile.ts';
import {
   createPlaywrightLauncher,
   type AgentBrowser,
   type AgentLoginResult,
   type AgentSession,
   type BrowserLauncher,
   type LostCause,
} from './agentBrowser.ts';
import type { createFoundryBridge, IdentifyRefusal } from './foundryBridge.ts';

// The first retry delay after a failed login or a lost session, in milliseconds.
export const BACKOFF_FIRST_MS: number = 1_000;

// The longest retry delay, in milliseconds; also the delay after a refused password, an unknown user, a user below
// Assistant GM or a refused identify, which another try soon would not fix.
export const BACKOFF_MAX_MS: number = 60_000;

// How long a session must have been ready, in milliseconds, for its loss to start the delays again from the first.
export const BACKOFF_RESET_MS: number = 300_000;

// How long, in milliseconds, a logged-in agent page has to register its agent endpoint with the sidecar.
export const READY_WAIT_MS: number = 30_000;

// The start of every runner log line.
export const AGENT_LOG_PREFIX: string = 'Wiretap agent | ';

// The Foundry role number of a full Gamemaster.
const GAMEMASTER_ROLE: number = 4;

// The Foundry role number of an Assistant GM, the lowest role whose Wiretap client identifies.
const ASSISTANT_ROLE: number = 3;

// The log text of the login failure word `timeout`, which covers both client boot waits of the login.
const TIMEOUT_TEXT: string = 'timeout (Foundry\'s client did not finish loading)';

/** The supervision state the runner reports. */
export type AgentRunnerState = 'stopped' | 'starting' | 'ready' | 'retrying';

/** Why the runner gave up a session or an attempt: a browser loss, a missing identify, or a throw it caught. */
export type AgentLossCause = LostCause | 'the Wiretap client did not identify' | 'unexpected failure';

/** The bridge members the runner watches. */
export type AgentRunnerBridge = Pick<ReturnType<typeof createFoundryBridge>, 'subscribe' | 'hasEndpoint' |
   'onIdentifyRefused'>;

/** The collaborators of the runner. */
export interface AgentRunnerDeps {
   // The checked agent file.
   config: AgentConfig;
   // The agent file's path, named in the line that asks for `browserPath`.
   filePath: string;
   // The address of this sidecar, handed to every login.
   sidecarUrl: string;
   // Starts the agent browser.
   launcher: BrowserLauncher;
   // The Foundry bridge the agent endpoint registers with.
   bridge: AgentRunnerBridge;
   // Receives one log line.
   log: (line: string) => void;
   // The timer functions (default: the global ones).
   timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
   // The clock, in epoch milliseconds (default: `Date.now`).
   now?: () => number;
}

/** The agent runner. */
export interface AgentRunner {
   /** Start supervising: log in and keep the agent logged in. */
   start(): void;
   /** Stop supervising at once and start closing the session and the browser. */
   stop(): void;
   /** Report the supervision state. */
   state(): AgentRunnerState;
}

/** The options of the agent the sidecar runs; production passes only the data folder and the allowed origins. */
export interface AgentOptions {
   // The data folder, which holds `agent.json`.
   dataFolder: string;
   // The page origins the sidecar accepts; the Foundry address the agent opens is one of them.
   allowedOrigins: readonly string[];
   // Starts the agent browser (default: the `playwright-core` launcher).
   launcher?: BrowserLauncher;
   // Receives one log line (default: `console.log`).
   log?: (line: string) => void;
}

/**
 * Compute the next retry delay: the first delay, then doubling up to the cap.
 * @param {number | undefined} previous - The last delay, or undefined when there was none.
 * @returns {number} The next delay in milliseconds.
 */
export function nextDelay(previous: number | undefined): number {
   if (previous === undefined) {
      return BACKOFF_FIRST_MS;
   }
   return Math.min(previous * 2, BACKOFF_MAX_MS);
}

/**
 * Start closing a session or a browser without waiting, dropping any throw or rejection: whatever is left of it is
 * gone either way.
 * @param {{ close: () => Promise<void> }} target - The session or browser.
 * @returns {void}
 */
function closeQuietly(target: { close: () => Promise<void> }): void {
   try {
      target.close().catch((): void => undefined);
   } catch {
      // A close that throws at once has nothing left to close either.
   }
}

/**
 * Create the agent runner: one agent browser logged into Foundry as the agent user, ready once the sidecar holds the
 * user's agent endpoint, and logged in again after a lost page, a browser crash, a Foundry restart or a world that is
 * not running, with a doubling delay between tries. Only one attempt runs at a time: every attempt and every wait
 * belongs to one cycle, and a result, loss or timer of an earlier cycle is ignored (a session it brings is closed),
 * so one loss reported twice, such as a browser crash that also ends the session, is handled once. No line holds the
 * password or a thrown value's text.
 * @param {AgentRunnerDeps} deps - The collaborators.
 * @returns {AgentRunner} The runner.
 */
export function createAgentRunner(deps: AgentRunnerDeps): AgentRunner {
   // The timer functions.
   const timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } = deps.timers ?? {
      setTimeout,
      clearTimeout,
   };
   // The clock.
   const now: () => number = deps.now ?? Date.now;
   // The agent user's name.
   const user: string = deps.config.user;
   // The reported state.
   let current: AgentRunnerState = 'stopped';
   // True once `stop()` ran; nothing happens after that.
   let stopped: boolean = false;
   // The cycle number; each attempt and each loss starts a new one, so older results are recognized as stale.
   let cycle: number = 0;
   // The launched browser, kept across attempts until it disconnects.
   let browser: AgentBrowser | undefined;
   // The logged-in session of the current cycle.
   let session: AgentSession | undefined;
   // When the current session became ready, in epoch milliseconds.
   let readyAt: number | undefined;
   // The last retry delay, in milliseconds.
   let lastDelay: number | undefined;
   // True once the Gamemaster warning was logged.
   let warnedGamemaster: boolean = false;
   // The timer of the next attempt.
   let retryTimer: ReturnType<typeof setTimeout> | undefined;
   // The timer that ends the wait for the agent endpoint.
   let readyTimer: ReturnType<typeof setTimeout> | undefined;
   // Removes the registry listener.
   let unsubscribeRegistry: (() => void) | undefined;
   // Removes the identify refusal listener.
   let unsubscribeRefused: (() => void) | undefined;
   // The identify refusals that arrive while the current attempt's login runs, by user id. The Wiretap client
   // identifies inside Foundry's ready hook, before the login returns, so a refusal can precede the session it is for.
   const refusedDuringLogin: Map<string, string> = new Map();

   /**
    * Write one runner log line.
    * @param {string} text - The text after the prefix.
    * @returns {void}
    */
   const log = (text: string): void => {
      deps.log(`${AGENT_LOG_PREFIX}${text}`);
   };

   /**
    * Report whether a cycle is still the live one.
    * @param {number} mine - The cycle to check.
    * @returns {boolean} True when the runner is not stopped and no later cycle began.
    */
   const live = (mine: number): boolean => !stopped && mine === cycle;

   /**
    * Clear both timers.
    * @returns {void}
    */
   const clearTimers = (): void => {
      if (retryTimer !== undefined) {
         timers.clearTimeout(retryTimer);
         retryTimer = undefined;
      }
      if (readyTimer !== undefined) {
         timers.clearTimeout(readyTimer);
         readyTimer = undefined;
      }
   };

   /**
    * Remove both bridge listeners.
    * @returns {void}
    */
   const detach = (): void => {
      unsubscribeRegistry?.();
      unsubscribeRefused?.();
      unsubscribeRegistry = undefined;
      unsubscribeRefused = undefined;
   };

   /**
    * End the current session: drop it, start closing it and forget when it became ready.
    * @returns {void}
    */
   const endSession = (): void => {
      if (session !== undefined) {
         closeQuietly(session);
      }
      session = undefined;
      readyAt = undefined;
   };

   /**
    * Begin a new cycle that waits and then attempts again.
    * @param {number} delay - The wait in milliseconds.
    * @returns {void}
    */
   const retryIn = (delay: number): void => {
      clearTimers();
      cycle += 1;
      lastDelay = delay;
      current = 'retrying';
      log(`retrying in ${Math.floor(delay / 1_000)} s`);
      retryTimer = timers.setTimeout((): void => {
         retryTimer = undefined;
         void attempt();
      }, delay);
   };

   /**
    * Handle a loss of the current cycle: log it, end the session and retry, from the first delay when the session had
    * been ready for at least `BACKOFF_RESET_MS`.
    * @param {AgentLossCause} cause - Why the session or attempt was lost.
    * @returns {void}
    */
   const lose = (cause: AgentLossCause): void => {
      log(`lost (${cause})`);
      // True when the lost session had been ready long enough to start the delays again.
      const reset: boolean = readyAt !== undefined && now() - readyAt >= BACKOFF_RESET_MS;
      endSession();
      retryIn(reset ? BACKOFF_FIRST_MS : nextDelay(lastDelay));
   };

   /**
    * Become ready when the session waits for its agent endpoint and the registry holds it.
    * @returns {void}
    */
   const checkReady = (): void => {
      if (stopped || current !== 'starting' || session === undefined) {
         return;
      }
      try {
         if (!deps.bridge.hasEndpoint('agent', session.userId)) {
            return;
         }
      } catch {
         lose('unexpected failure');
         return;
      }
      if (readyTimer !== undefined) {
         timers.clearTimeout(readyTimer);
         readyTimer = undefined;
      }
      current = 'ready';
      readyAt = now();
      log('ready');
   };

   /**
    * Give up the session after its identify was refused: close it and retry after the longest delay.
    * @param {string} code - The refusal code.
    * @returns {void}
    */
   const refuseSession = (code: string): void => {
      log(`Foundry refused the agent's identify: ${code}`);
      endSession();
      retryIn(BACKOFF_MAX_MS);
   };

   /**
    * Handle a refused identify: when it is the session user's, give up the session; while the login still runs, keep
    * it for the session the login brings.
    * @param {IdentifyRefusal} refusal - The refused identify's user id and code.
    * @returns {void}
    */
   const onRefused = (refusal: IdentifyRefusal): void => {
      if (stopped || refusal.userId === undefined) {
         return;
      }
      if (session === undefined) {
         if (current === 'starting') {
            refusedDuringLogin.set(refusal.userId, refusal.code);
         }
         return;
      }
      if (refusal.userId === session.userId) {
         refuseSession(refusal.code);
      }
   };

   /**
    * Take a launched browser into use: it is dropped when it disconnects, which is a loss unless the runner is only
    * waiting to retry.
    * @param {AgentBrowser} launched - The launched browser.
    * @returns {void}
    */
   const useBrowser = (launched: AgentBrowser): void => {
      browser = launched;
      launched.onDisconnected((): void => {
         if (browser !== launched) {
            return;
         }
         browser = undefined;
         if (!stopped && current !== 'retrying') {
            lose('browser closed');
         }
      });
   };

   /**
    * Take a login result of a live cycle into use: retry after a failure, else wait for the agent endpoint.
    * @param {number} mine - The attempt's cycle.
    * @param {AgentLoginResult} result - The login result.
    * @returns {void}
    */
   const useLogin = (mine: number, result: AgentLoginResult): void => {
      if (!result.ok) {
         log(`login failed: ${result.failure === 'timeout' ? TIMEOUT_TEXT : result.failure}`);
         if (result.failure === 'unknown-user' || result.failure === 'wrong-password') {
            retryIn(BACKOFF_MAX_MS);
         } else {
            retryIn(nextDelay(lastDelay));
         }
         return;
      }
      // The new session; its loss listener is registered before anything else can run.
      const loggedIn: AgentSession = result.session;
      session = loggedIn;
      loggedIn.onLost((cause: LostCause): void => {
         if (live(mine) && session === loggedIn) {
            lose(cause);
         }
      });
      log(`logged in as ${user}`);
      if (loggedIn.role < ASSISTANT_ROLE) {
         log(`${user} is not an Assistant GM or Gamemaster; Wiretap connects only GM clients`);
         endSession();
         retryIn(BACKOFF_MAX_MS);
         return;
      }
      if (loggedIn.role === GAMEMASTER_ROLE && !warnedGamemaster) {
         warnedGamemaster = true;
         log(`warning: ${user} is a Gamemaster; an Assistant GM is enough`);
      }
      // The code of a refusal of this user's identify that arrived while the login ran.
      const refusedCode: string | undefined = refusedDuringLogin.get(loggedIn.userId);
      if (refusedCode !== undefined) {
         refuseSession(refusedCode);
         return;
      }
      readyTimer = timers.setTimeout((): void => {
         readyTimer = undefined;
         lose('the Wiretap client did not identify');
      }, READY_WAIT_MS);
      checkReady();
   };

   /**
    * Run one attempt of a new cycle: launch the browser when there is none, log in and wait for the agent endpoint.
    * @returns {Promise<void>} Resolves once the attempt has handed over to a wait, a retry or a stop.
    */
   const attempt = async (): Promise<void> => {
      cycle += 1;
      // This attempt's cycle.
      const mine: number = cycle;
      current = 'starting';
      refusedDuringLogin.clear();
      try {
         if (browser === undefined) {
            // The launched browser, or undefined when none started.
            const launched: AgentBrowser | undefined = await deps.launcher.launch(deps.config.browserPath);
            if (!live(mine)) {
               if (launched !== undefined) {
                  closeQuietly(launched);
               }
               return;
            }
            if (launched === undefined) {
               log(`no browser found: install Chrome or Edge, or set "browserPath" in ${deps.filePath}`);
               current = 'stopped';
               detach();
               return;
            }
            useBrowser(launched);
         }
         // The login outcome.
         const result: AgentLoginResult = await (browser as AgentBrowser).login(deps.config, deps.sidecarUrl);
         if (!live(mine)) {
            if (result.ok) {
               closeQuietly(result.session);
            }
            return;
         }
         useLogin(mine, result);
      } catch {
         if (live(mine)) {
            lose('unexpected failure');
         }
      }
   };

   return {
      start(): void {
         log(`starting as ${user}`);
         if (deps.config.password === undefined || deps.config.password === '') {
            log('warning: the agent user has no password; anyone who can reach Foundry\'s login page can log in '
               + 'as this Assistant GM');
         }
         unsubscribeRegistry = deps.bridge.subscribe(checkReady);
         unsubscribeRefused = deps.bridge.onIdentifyRefused(onRefused);
         void attempt();
      },

      stop(): void {
         if (stopped) {
            return;
         }
         stopped = true;
         current = 'stopped';
         clearTimers();
         detach();
         endSession();
         if (browser !== undefined) {
            closeQuietly(browser);
            browser = undefined;
         }
         log('stopped');
      },

      state(): AgentRunnerState {
         return current;
      },
   };
}

/**
 * Read the agent file and start the runner it describes. A missing or invalid file is reported in one line and starts
 * nothing; the sidecar runs on without an agent. No line holds a value of the file other than what the file check
 * quotes, so the password never reaches the log.
 * @param {AgentOptions & { sidecarPort: number; bridge: AgentRunnerDeps['bridge'] }} options - The agent options, the
 *        bound Socket.IO port of this sidecar and its Foundry bridge.
 * @returns {{ stop(): void } | undefined} The started runner, or undefined when the file is missing or invalid.
 */
export function startAgent(
   options: AgentOptions & { sidecarPort: number; bridge: AgentRunnerDeps['bridge'] },
): { stop(): void } | undefined {
   // Receives one log line.
   const log: (line: string) => void = options.log ?? ((line: string): void => console.log(line));
   // The agent file as read from disk.
   const read: AgentFileRead = readAgentFile(options.dataFolder, options.allowedOrigins);
   if (read.kind === 'missing') {
      log(`${AGENT_LOG_PREFIX}no agent file: create ${read.path} with { "user": "<Foundry user name>" } to run the `
         + 'agent');
      return undefined;
   }
   if (read.kind === 'invalid') {
      log(`${AGENT_LOG_PREFIX}agent file ${read.path}: ${read.problem}; the agent does not start`);
      return undefined;
   }
   // The runner of the agent the file describes.
   const runner: AgentRunner = createAgentRunner({
      config: read.config,
      filePath: read.path,
      sidecarUrl: `http://127.0.0.1:${options.sidecarPort}`,
      launcher: options.launcher ?? createPlaywrightLauncher(),
      bridge: options.bridge,
      log,
   });
   runner.start();
   return runner;
}
