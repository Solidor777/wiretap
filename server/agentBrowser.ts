import { chromium, errors } from 'playwright-core';
import type { Browser, BrowserContext, Frame, LaunchOptions, Page } from 'playwright-core';
import type { AgentConfig } from './agentFile.ts';

// The agent page's viewport: a desktop size, so Foundry lays out its full interface.
export const AGENT_VIEWPORT: { width: number; height: number } = {
   width: 1920,
   height: 1080,
};

// How long the join click may take to reach `/game` before the login counts as a refused password.
export const JOIN_SUBMIT_WAIT_MS: number = 15_000;

// How long Foundry's client may take to boot: from `/join` loading to its user list being drawn, and from `/game`
// to `game.ready`. The e2e login fixture waits for `game.ready` with the same bound.
export const GAME_READY_WAIT_MS: number = 60_000;

/** Why a login did not reach a ready world. No failure carries text from the page or from Playwright. */
export type LoginFailure = 'unreachable' | 'no-world' | 'unknown-user' | 'wrong-password' | 'timeout' | 'unexpected';

/** Why a logged-in agent session ended without being closed on purpose. */
export type LostCause = 'left the game page' | 'page closed' | 'page crashed' | 'browser closed';

/** One way to start a browser: an executable path, or an installed browser channel. */
export type LaunchCandidate = { executablePath: string } | { channel: 'chrome' | 'msedge' };

/** The part of a Playwright page that the login drives. */
export type LoginPage = Pick<Page, 'goto' | 'url' | 'evaluate' | 'selectOption' | 'fill' | 'click' | 'waitForURL' |
   'waitForFunction'>;

/** The outcome of a login on a page. */
export type LoginPageResult = { ok: true; userId: string; role: number } | { ok: false; failure: LoginFailure };

/** A logged-in agent page in its own browser context. */
export interface AgentSession {
   /** The Foundry id of the logged-in user. */
   userId: string;
   /** The Foundry role of the logged-in user. */
   role: number;
   /** Register a listener called at most once, when the session is lost; never after `close()`. */
   onLost(listener: (cause: LostCause) => void): void;
   /** Close the session's context; never throws. */
   close(): Promise<void>;
}

/** The outcome of a login through the agent browser. */
export type AgentLoginResult = { ok: true; session: AgentSession } | { ok: false; failure: LoginFailure };

/** A launched agent browser. */
export interface AgentBrowser {
   /** Log in on a new context and page; never throws, and closes that context on a failure. */
   login(config: AgentConfig, sidecarUrl: string): Promise<AgentLoginResult>;
   /** Register a listener called when the browser process disconnects. */
   onDisconnected(listener: () => void): void;
   /** Close the browser; never throws. */
   close(): Promise<void>;
}

/** Starts the agent browser. */
export interface BrowserLauncher {
   /** Launch the first candidate that starts; `undefined` when none does. Never throws. */
   launch(browserPath?: string): Promise<AgentBrowser | undefined>;
}

/** The Foundry globals the login reads inside the page. */
type FoundryGlobals = { game?: { ready?: boolean; user: { id: string; role: number } } };

/** One option of the join page's user list. */
type UserOption = { value: string; label: string };

/**
 * List the browsers to try, in order. Playwright never downloads a browser here: an executable path or an installed
 * channel is all it starts.
 * @param {string} [browserPath] - The browser executable the agent file names.
 * @returns {LaunchCandidate[]} The path alone when given, else the Chrome channel then the Edge channel.
 */
export function browserCandidates(browserPath?: string): LaunchCandidate[] {
   if (browserPath !== undefined) {
      return [{ executablePath: browserPath }];
   }
   return [
      { channel: 'chrome' },
      { channel: 'msedge' },
   ];
}

/**
 * Build the launch options of one candidate. The signal handlers are off so the sidecar's own shutdown orders the
 * teardown; Playwright still kills a launched browser when the process exits. The tab capture switch accepts tab
 * sharing without a prompt, which no one is there to answer.
 * @param {LaunchCandidate} candidate - The browser to start.
 * @returns {LaunchOptions} The candidate, headless, with tab capture accepted and Playwright's signal handlers off.
 */
export function launchOptions(candidate: LaunchCandidate): LaunchOptions {
   return {
      ...candidate,
      headless: true,
      args: ['--auto-accept-this-tab-capture'],
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
   };
}

/**
 * Build the localStorage entries the agent page holds before any page script runs. Foundry stores a client setting
 * under `<namespace>.<key>` as `JSON.stringify(value)`.
 * @param {string} sidecarUrl - The address of the sidecar that launched the browser.
 * @returns {[string, string][]} Canvas off, the agent endpoint kind and the sidecar address.
 */
export function agentStorageEntries(sidecarUrl: string): [string, string][] {
   return [
      [
         'core.noCanvas',
         'true',
      ],
      [
         'wiretap.endpointKind',
         '"agent"',
      ],
      [
         'wiretap.serverUrl',
         JSON.stringify(sidecarUrl),
      ],
   ];
}

/**
 * Write the storage entries in the page. Playwright sends this function's source text to the browser, so it uses
 * nothing from this module and holds no named inner function (the TypeScript runner would wrap one in a helper the
 * page does not have).
 * @param {[string, string][]} entries - The entries to write.
 * @returns {void}
 */
function writeAgentStorage(entries: [string, string][]): void {
   try {
      for (const [key, value] of entries) {
         localStorage.setItem(key, value);
      }
   } catch {
      // A page without storage access, such as about:blank, throws SecurityError; it runs no Foundry code.
   }
}

/**
 * Report whether a thrown value is Playwright's timeout error.
 * @param {unknown} error - The thrown value.
 * @returns {boolean} True for a Playwright `TimeoutError`.
 */
function isTimeout(error: unknown): boolean {
   return error instanceof errors.TimeoutError;
}

/**
 * Read the path of a page address.
 * @param {string} url - The page address.
 * @returns {string} The path, or an empty string when the address does not parse.
 */
function pathOf(url: string): string {
   try {
      return new URL(url).pathname;
   } catch {
      return '';
   }
}

/**
 * Log in through Foundry's `/join` screen and wait for the world to be ready. Nothing is logged and no thrown text
 * leaves this function: every throw becomes one failure word, because a Playwright error from the password fill or
 * the join click can quote the typed password.
 * @param {LoginPage} page - The page to drive.
 * @param {AgentConfig} config - The agent user, its optional password and the Foundry address.
 * @returns {Promise<LoginPageResult>} The user's id and role, or the classified failure.
 */
export async function loginPage(page: LoginPage, config: AgentConfig): Promise<LoginPageResult> {
   try {
      try {
         await page.goto(`${config.foundryUrl}/join`);
      } catch {
         return {
            ok: false,
            failure: 'unreachable',
         };
      }
      // Foundry sends a server with no running world to `/setup`, `/auth` or `/license`.
      if (pathOf(page.url()) !== '/join') {
         return {
            ok: false,
            failure: 'no-world',
         };
      }
      // Foundry draws the join form on the client after the page's load event, once its `getJoinData` socket
      // request answers, so the user list is read only after it is drawn. The form draws all its options at once.
      try {
         await page.waitForFunction(
            (): boolean => document.querySelector('select[name="userId"]') !== null,
            null,
            { timeout: GAME_READY_WAIT_MS },
         );
      } catch (error) {
         if (isTimeout(error)) {
            return {
               ok: false,
               failure: 'timeout',
            };
         }
         throw error;
      }
      // The join page's user options.
      const options: UserOption[] = await page.evaluate((): UserOption[] => Array.from(
         document.querySelectorAll<HTMLOptionElement>('select[name="userId"] option'),
         (option: HTMLOptionElement): UserOption => ({
            value: option.value,
            label: option.label,
         }),
      ));
      // The option whose shown text is exactly the agent user's name.
      const match: UserOption | undefined = options.find((option: UserOption): boolean => option.label === config.user);
      if (match === undefined) {
         return {
            ok: false,
            failure: 'unknown-user',
         };
      }
      await page.selectOption('select[name="userId"]', match.value);
      if (config.password !== undefined) {
         await page.fill('input[name="password"]', config.password);
      }
      await page.click('button[name="join"]');
      try {
         await page.waitForURL('**/game', { timeout: JOIN_SUBMIT_WAIT_MS });
      } catch (error) {
         // Inferred from Foundry's join form: a refused join stays on `/join` and shows a notice.
         if (isTimeout(error) && pathOf(page.url()) === '/join') {
            return {
               ok: false,
               failure: 'wrong-password',
            };
         }
         throw error;
      }
      try {
         await page.waitForFunction(
            (): boolean => (globalThis as unknown as FoundryGlobals).game?.ready === true,
            null,
            { timeout: GAME_READY_WAIT_MS },
         );
      } catch (error) {
         if (isTimeout(error)) {
            return {
               ok: false,
               failure: 'timeout',
            };
         }
         throw error;
      }
      // The logged-in user's id and role.
      const user: { userId: string; role: number } = await page.evaluate((): { userId: string; role: number } => {
         // The ready Foundry game.
         const game: NonNullable<FoundryGlobals['game']> = (globalThis as unknown as Required<FoundryGlobals>).game;
         return {
            userId: game.user.id,
            role: game.user.role,
         };
      });
      return {
         ok: true,
         userId: user.userId,
         role: user.role,
      };
   } catch {
      return {
         ok: false,
         failure: 'unexpected',
      };
   }
}

/**
 * Close a context, swallowing any error (the context or its browser may already be gone).
 * @param {BrowserContext} context - The context to close.
 * @returns {Promise<void>} Resolves once the close settles.
 */
async function closeQuietly(context: BrowserContext): Promise<void> {
   try {
      await context.close();
   } catch {
      // A context that is already closed, or whose browser is gone, has nothing left to close.
   }
}

/**
 * Watch a logged-in page and build its session. The session is lost at most once: on a main-frame navigation to a
 * path other than `/game`, on the page closing (closing the context closes its page too), on a page crash or on the
 * browser disconnecting.
 * @param {Browser} browser - The browser that holds the context.
 * @param {BrowserContext} context - The session's context.
 * @param {Page} page - The logged-in page.
 * @param {string} userId - The logged-in user's id.
 * @param {number} role - The logged-in user's role.
 * @returns {AgentSession} The session.
 */
function watchSession(browser: Browser, context: BrowserContext, page: Page, userId: string, role: number):
   AgentSession {
   // The loss listeners.
   const listeners: ((cause: LostCause) => void)[] = [];
   // True once the session was lost or closed; nothing fires after that.
   let ended: boolean = false;

   /**
    * End the session and stop watching the browser, whose listener would otherwise outlive the session.
    * @returns {boolean} True when this call ended it, false when it had already ended.
    */
   const end = (): boolean => {
      if (ended) {
         return false;
      }
      ended = true;
      browser.off('disconnected', onBrowserDisconnected);
      return true;
   };

   /**
    * End the session and tell every listener why.
    * @param {LostCause} cause - Why the session was lost.
    * @returns {void}
    */
   const lose = (cause: LostCause): void => {
      if (!end()) {
         return;
      }
      for (const listener of listeners) {
         listener(cause);
      }
   };

   /**
    * Lose the session when the browser disconnects.
    * @returns {void}
    */
   function onBrowserDisconnected(): void {
      lose('browser closed');
   }

   page.on('framenavigated', (frame: Frame): void => {
      if (frame === page.mainFrame() && pathOf(frame.url()) !== '/game') {
         lose('left the game page');
      }
   });
   page.on('close', (): void => lose('page closed'));
   page.on('crash', (): void => lose('page crashed'));
   browser.on('disconnected', onBrowserDisconnected);
   return {
      userId,
      role,
      onLost(listener: (cause: LostCause) => void): void {
         listeners.push(listener);
      },
      async close(): Promise<void> {
         end();
         await closeQuietly(context);
      },
   };
}

/**
 * Wrap a launched browser as the agent browser.
 * @param {Browser} browser - The launched browser.
 * @returns {AgentBrowser} The agent browser.
 */
function agentBrowser(browser: Browser): AgentBrowser {
   return {
      async login(config: AgentConfig, sidecarUrl: string): Promise<AgentLoginResult> {
         // The login's context, once created.
         let context: BrowserContext | undefined;
         try {
            context = await browser.newContext({ viewport: AGENT_VIEWPORT });
            await context.addInitScript(writeAgentStorage, agentStorageEntries(sidecarUrl));
            // The login page.
            const page: Page = await context.newPage();
            // The login outcome.
            const result: LoginPageResult = await loginPage(page, config);
            if (!result.ok) {
               await closeQuietly(context);
               return result;
            }
            return {
               ok: true,
               session: watchSession(browser, context, page, result.userId, result.role),
            };
         } catch {
            if (context !== undefined) {
               await closeQuietly(context);
            }
            return {
               ok: false,
               failure: 'unexpected',
            };
         }
      },
      onDisconnected(listener: () => void): void {
         browser.on('disconnected', listener);
      },
      async close(): Promise<void> {
         try {
            await browser.close();
         } catch {
            // A browser that already disconnected has nothing left to close.
         }
      },
   };
}

/**
 * Build the launcher that starts the agent browser with `playwright-core`. It tries `browserCandidates` in order and
 * the first that starts wins; a candidate's launch error is dropped, because the caller reports only that no browser
 * started.
 * @param {(options: LaunchOptions) => Promise<Browser>} [launch] - Starts one browser; defaults to `chromium.launch`.
 * @returns {BrowserLauncher} The launcher.
 */
export function createPlaywrightLauncher(
   launch: (options: LaunchOptions) => Promise<Browser> = (options: LaunchOptions): Promise<Browser> =>
      chromium.launch(options),
): BrowserLauncher {
   return {
      async launch(browserPath?: string): Promise<AgentBrowser | undefined> {
         for (const candidate of browserCandidates(browserPath)) {
            try {
               return agentBrowser(await launch(launchOptions(candidate)));
            } catch {
               // This candidate is not installed or did not start; the next one is tried.
            }
         }
         return undefined;
      },
   };
}
