// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { errors } from 'playwright-core';
import {
   AGENT_VIEWPORT,
   GAME_READY_WAIT_MS,
   JOIN_SUBMIT_WAIT_MS,
   agentStorageEntries,
   browserCandidates,
   createPlaywrightLauncher,
   launchOptions,
   loginPage,
} from '../../server/agentBrowser.ts';

/** @type {string} The synthetic password the tests type. */
const SECRET = 'MOCK_SECRET_PW';

/** @type {string} The Foundry address the tests log in to. */
const FOUNDRY_URL = 'http://localhost:30000';

/** @type {string} The sidecar address the tests store. */
const SIDECAR_URL = 'http://127.0.0.1:31416';

/** @type {{ value: string, label: string }[]} The user options of the fake join page. */
const USER_OPTIONS = [
   {
      value: 'gmUser000000001',
      label: 'Wiretap E2E GM',
   },
   {
      value: 'agentUser000001',
      label: 'Wiretap E2E Agent',
   },
];

/** @type {number} How many times the fake page checks a waited-for condition before its wait times out. */
const FAKE_WAIT_POLLS = 5;

/**
 * Build a fake login page whose every call succeeds by default: the join page loads, the join click reaches `/game`
 * and the world becomes ready. Its `waitForFunction` runs the waited-for function against a fake `document` and
 * `game`, the way the page would, and checks it again after each step of the page's drawing. `formAfterPolls` is the
 * number of checks that run before the join page draws its user list (0: drawn at once; `Infinity`: never).
 * @param {Record<string, unknown>} [overrides] - Methods replacing the defaults.
 * @param {{ formAfterPolls?: number, gameReady?: boolean }} [state] - Checks before the user list draws, and readiness.
 * @returns {Record<string, import('vitest').Mock>} An object of `vi.fn` methods that walk through a login.
 */
function fakeLoginPage(overrides = {}, { formAfterPolls = 0, gameReady = true } = {}) {
   /** @type {string} The address the fake page shows. */
   let current = 'about:blank';
   /** @type {number} How many checks of a waited-for condition have run. */
   let polls = 0;
   /** @type {boolean} True once the join page has drawn its user list. */
   let formDrawn = formAfterPolls === 0;
   /** @type {Record<string, import('vitest').Mock>} The fake page. */
   const page = {
      goto: vi.fn(async (url) => {
         current = url;
         return null;
      }),
      url: vi.fn(() => current),
      evaluate: vi.fn(async () => {
         if (current.endsWith('/game')) {
            return {
               userId: 'agentUser000001',
               role: 3,
            };
         }
         return formDrawn ? USER_OPTIONS : [];
      }),
      selectOption: vi.fn(async () => []),
      fill: vi.fn(async () => undefined),
      click: vi.fn(async () => undefined),
      waitForURL: vi.fn(async () => {
         current = `${FOUNDRY_URL}/game`;
      }),
      waitForFunction: vi.fn(async (predicate, arg) => {
         for (let poll = 0; poll < FAKE_WAIT_POLLS; poll++) {
            vi.stubGlobal('document', {
               querySelector: (selector) => (selector === 'select[name="userId"]' && formDrawn ? {} : null),
            });
            vi.stubGlobal('game', { ready: gameReady && current.endsWith('/game') });
            try {
               if (predicate(arg)) {
                  return {};
               }
            } finally {
               vi.unstubAllGlobals();
            }
            polls += 1;
            formDrawn = polls >= formAfterPolls;
         }
         throw new errors.TimeoutError('Timeout exceeded');
      }),
   };
   for (const [name, method] of Object.entries(overrides)) {
      page[name] = vi.fn(method);
   }
   return page;
}

/**
 * Build a minimal event emitter standing in for a Playwright object.
 * @returns {object} An object whose `on` and `off` are `vi.fn`s that keep listeners and whose `emit` calls them.
 */
function fakeEmitter() {
   /** @type {Map<string, Function[]>} The listeners by event name. */
   const listeners = new Map();
   return {
      on: vi.fn((event, listener) => {
         listeners.set(event, [
            ...listeners.get(event) ?? [],
            listener,
         ]);
      }),
      off: vi.fn((event, listener) => {
         listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener));
      }),
      emit(event, ...args) {
         for (const listener of listeners.get(event) ?? []) {
            listener(...args);
         }
      },
   };
}

/**
 * Build a fake browser with one fake context and one fake login page that logs in successfully by default.
 * @param {Record<string, unknown>} [pageOverrides] - Methods replacing the fake page's defaults.
 * @param {{ formAfterPolls?: number, gameReady?: boolean }} [pageState] - The fake page's drawing and readiness.
 * @returns {{ browser: object, context: object, page: object, mainFrame: object }} The fake Playwright objects.
 */
function fakeBrowser(pageOverrides = {}, pageState = {}) {
   /** @type {object} The fake page, also an event emitter with a main frame. */
   const page = Object.assign(fakeEmitter(), fakeLoginPage(pageOverrides, pageState));
   /** @type {object} The fake main frame of the page. */
   const mainFrame = { url: () => page.url() };
   page.mainFrame = () => mainFrame;
   /** @type {object} The fake context. */
   const context = Object.assign(fakeEmitter(), {
      addInitScript: vi.fn(async () => undefined),
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => undefined),
   });
   /** @type {object} The fake browser. */
   const browser = Object.assign(fakeEmitter(), {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => undefined),
   });
   return {
      browser,
      context,
      page,
      mainFrame,
   };
}

/** @type {import('../../server/agentFile.ts').AgentConfig} The config of an agent user with a password. */
const CONFIG = {
   user: 'Wiretap E2E Agent',
   password: SECRET,
   foundryUrl: FOUNDRY_URL,
};

/**
 * Launch the fake browser and log in through the launcher's agent browser.
 * @param {ReturnType<typeof fakeBrowser>} fakes - The fake browser.
 * @returns {Promise<{ agent: object, session: object }>} The agent browser and its logged-in session.
 */
async function loggedIn(fakes) {
   /** @type {object | undefined} The launched agent browser. */
   const agent = await createPlaywrightLauncher(async () => fakes.browser).launch();
   /** @type {object} The login outcome. */
   const outcome = await agent.login(CONFIG, SIDECAR_URL);
   expect(outcome.ok).toBe(true);
   return {
      agent,
      session: outcome.session,
   };
}

describe('browser launch', () => {
   it('tries browserPath alone when given', async () => {
      /** @type {import('vitest').Mock} The fake launch, which always fails. */
      const launch = vi.fn(async () => {
         throw new Error('no browser');
      });
      expect(browserCandidates('C:/Browsers/chrome.exe')).toEqual([{ executablePath: 'C:/Browsers/chrome.exe' }]);
      expect(await createPlaywrightLauncher(launch).launch('C:/Browsers/chrome.exe')).toBeUndefined();
      expect(launch).toHaveBeenCalledTimes(1);
      expect(launch.mock.calls[0][0].executablePath).toBe('C:/Browsers/chrome.exe');
      expect(launch.mock.calls[0][0].channel).toBeUndefined();
   });

   it('tries Chrome then Edge', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The browser Edge launches. */
      const fakes = fakeBrowser();
      /** @type {import('vitest').Mock} The fake launch: Chrome fails, Edge launches. */
      const launch = vi.fn(async (options) => {
         if (options.channel === 'chrome') {
            throw new Error('chrome is not installed');
         }
         return fakes.browser;
      });
      expect(await createPlaywrightLauncher(launch).launch()).toBeDefined();
      expect(launch.mock.calls.map(([options]) => options.channel)).toEqual([
         'chrome',
         'msedge',
      ]);
   });

   it('returns undefined when no browser launches and never downloads', async () => {
      /** @type {import('vitest').Mock} The fake launch, which always fails. */
      const launch = vi.fn(async () => {
         throw new Error('no browser');
      });
      expect(await createPlaywrightLauncher(launch).launch()).toBeUndefined();
      expect(launch.mock.calls.map(([options]) => options.channel ?? options.executablePath)).toEqual([
         'chrome',
         'msedge',
      ]);
      expect(browserCandidates()).toEqual([
         { channel: 'chrome' },
         { channel: 'msedge' },
      ]);
   });

   it('launches headless with the signal handlers off', () => {
      expect(launchOptions({ channel: 'chrome' })).toEqual({
         channel: 'chrome',
         headless: true,
         handleSIGINT: false,
         handleSIGTERM: false,
         handleSIGHUP: false,
      });
   });
});

describe('browser context', () => {
   it('stores noCanvas, the agent kind and the sidecar address as Foundry client settings', () => {
      expect(agentStorageEntries(SIDECAR_URL)).toEqual([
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
            '"http://127.0.0.1:31416"',
         ],
      ]);
   });

   it('opens one context at the agent viewport of 1920x1080', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      await loggedIn(fakes);
      expect(AGENT_VIEWPORT).toEqual({
         width: 1920,
         height: 1080,
      });
      expect(fakes.browser.newContext).toHaveBeenCalledTimes(1);
      expect(fakes.browser.newContext.mock.calls[0][0].viewport).toEqual({
         width: 1920,
         height: 1080,
      });
      expect(fakes.context.newPage).toHaveBeenCalledTimes(1);
   });

   it('the init script sets exactly the storage entries and survives a page without storage', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      await loggedIn(fakes);
      expect(fakes.context.addInitScript).toHaveBeenCalledTimes(1);
      /** @type {[Function, unknown]} The init script and its argument. */
      const [script, arg] = fakes.context.addInitScript.mock.calls[0];
      /** @type {import('vitest').Mock} The fake localStorage.setItem. */
      const setItem = vi.fn();
      vi.stubGlobal('localStorage', { setItem });
      try {
         script(arg);
         expect(setItem.mock.calls).toEqual(agentStorageEntries(SIDECAR_URL));
         setItem.mockImplementation(() => {
            throw new Error('SecurityError');
         });
         expect(() => script(arg)).not.toThrow();
      } finally {
         vi.unstubAllGlobals();
      }
   });
});

describe('login', () => {
   it('logs in and reads the user id and role', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page. */
      const page = fakeLoginPage();
      expect(await loginPage(page, CONFIG)).toEqual({
         ok: true,
         userId: 'agentUser000001',
         role: 3,
      });
      expect(page.goto.mock.calls[0][0]).toBe(`${FOUNDRY_URL}/join`);
      expect(page.selectOption).toHaveBeenCalledWith('select[name="userId"]', 'agentUser000001');
      expect(page.fill).toHaveBeenCalledWith('input[name="password"]', SECRET);
      expect(page.click).toHaveBeenCalledWith('button[name="join"]');
      expect(page.waitForURL).toHaveBeenCalledWith('**/game', { timeout: JOIN_SUBMIT_WAIT_MS });
      expect(page.waitForFunction.mock.calls.map((call) => call[2])).toEqual([
         { timeout: GAME_READY_WAIT_MS },
         { timeout: GAME_READY_WAIT_MS },
      ]);
   });

   it('waits for the join page to draw its user list before reading it', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page whose user list is drawn after the first check. */
      const page = fakeLoginPage({}, { formAfterPolls: 1 });
      expect(await loginPage(page, CONFIG)).toEqual({
         ok: true,
         userId: 'agentUser000001',
         role: 3,
      });
      expect(page.selectOption).toHaveBeenCalledWith('select[name="userId"]', 'agentUser000001');
   });

   it('classifies a join page that never draws its user list', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fakes, on a join page that never draws its user list. */
      const fakes = fakeBrowser({}, { formAfterPolls: Infinity });
      /** @type {object | undefined} The launched agent browser. */
      const agent = await createPlaywrightLauncher(async () => fakes.browser).launch();
      expect(await agent.login(CONFIG, SIDECAR_URL)).toEqual({
         ok: false,
         failure: 'timeout',
      });
      expect(fakes.page.selectOption).not.toHaveBeenCalled();
      expect(fakes.page.fill).not.toHaveBeenCalled();
      expect(fakes.context.close).toHaveBeenCalledTimes(1);
   });

   it('types no password when the config has none', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page. */
      const page = fakeLoginPage();
      expect((await loginPage(page, {
         user: CONFIG.user,
         foundryUrl: FOUNDRY_URL,
      })).ok).toBe(true);
      expect(page.fill).not.toHaveBeenCalled();
   });

   it('classifies an unreachable server', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page whose navigation fails. */
      const page = fakeLoginPage({
         goto: async () => {
            throw new Error('net::ERR_CONNECTION_REFUSED');
         },
      });
      expect(await loginPage(page, CONFIG)).toEqual({
         ok: false,
         failure: 'unreachable',
      });
   });

   it('classifies a server with no world', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page sent to the setup screen. */
      const page = fakeLoginPage({ url: () => `${FOUNDRY_URL}/setup` });
      expect(await loginPage(page, CONFIG)).toEqual({
         ok: false,
         failure: 'no-world',
      });
      expect(page.fill).not.toHaveBeenCalled();
   });

   it('classifies an unknown user', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page. */
      const page = fakeLoginPage();
      expect(await loginPage(page, {
         ...CONFIG,
         user: 'Wiretap E2E Agent ',
      })).toEqual({
         ok: false,
         failure: 'unknown-user',
      });
      expect(page.selectOption).not.toHaveBeenCalled();
      expect(page.fill).not.toHaveBeenCalled();
   });

   it('classifies a refused password', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page that stays on the join screen. */
      const page = fakeLoginPage({
         waitForURL: async () => {
            throw new errors.TimeoutError('Timeout exceeded');
         },
      });
      expect(await loginPage(page, CONFIG)).toEqual({
         ok: false,
         failure: 'wrong-password',
      });
   });

   it('classifies a world that never becomes ready', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page whose world never becomes ready. */
      const page = fakeLoginPage({}, { gameReady: false });
      expect(await loginPage(page, CONFIG)).toEqual({
         ok: false,
         failure: 'timeout',
      });
      expect(page.click).toHaveBeenCalledWith('button[name="join"]');
   });

   it('a throwing Playwright call becomes a failure word', async () => {
      /** @type {ReturnType<typeof fakeLoginPage>} The fake page whose password fill throws. */
      const page = fakeLoginPage({
         fill: async () => {
            throw new Error(`typed ${SECRET}`);
         },
      });
      /** @type {unknown} The login outcome. */
      const outcome = await loginPage(page, CONFIG);
      expect(outcome).toEqual({
         ok: false,
         failure: 'unexpected',
      });
      expect(JSON.stringify(outcome)).not.toContain(SECRET);
   });

   it('closes the context of a failed login and never throws', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fakes, on a server with no world. */
      const fakes = fakeBrowser({ url: () => `${FOUNDRY_URL}/setup` });
      /** @type {object | undefined} The launched agent browser. */
      const agent = await createPlaywrightLauncher(async () => fakes.browser).launch();
      expect(await agent.login(CONFIG, SIDECAR_URL)).toEqual({
         ok: false,
         failure: 'no-world',
      });
      expect(fakes.context.close).toHaveBeenCalledTimes(1);
   });
});

describe('session loss', () => {
   it('fires once when the page leaves /game', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ session: object }} The logged-in session. */
      const { session } = await loggedIn(fakes);
      /** @type {import('vitest').Mock} The loss listener. */
      const lost = vi.fn();
      session.onLost(lost);
      fakes.page.emit('framenavigated', { url: () => `${FOUNDRY_URL}/game` });
      expect(lost).not.toHaveBeenCalled();
      fakes.page.emit('framenavigated', fakes.mainFrame);
      expect(lost).not.toHaveBeenCalled();
      fakes.page.goto(`${FOUNDRY_URL}/join`);
      fakes.page.emit('framenavigated', fakes.mainFrame);
      fakes.page.emit('close');
      fakes.page.emit('crash');
      fakes.browser.emit('disconnected');
      expect(lost.mock.calls).toEqual([['left the game page']]);
   });

   it('fires once when the page closes', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ session: object }} The logged-in session. */
      const { session } = await loggedIn(fakes);
      /** @type {import('vitest').Mock} The loss listener. */
      const lost = vi.fn();
      session.onLost(lost);
      fakes.page.emit('close');
      fakes.page.emit('close');
      expect(lost.mock.calls).toEqual([['page closed']]);
   });

   it('fires once when the context closes', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ session: object }} The logged-in session. */
      const { session } = await loggedIn(fakes);
      /** @type {import('vitest').Mock} The loss listener. */
      const lost = vi.fn();
      session.onLost(lost);
      fakes.context.emit('close');
      fakes.page.emit('close');
      expect(lost.mock.calls).toEqual([['page closed']]);
   });

   it('fires once when the page crashes', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ session: object }} The logged-in session. */
      const { session } = await loggedIn(fakes);
      /** @type {import('vitest').Mock} The loss listener. */
      const lost = vi.fn();
      session.onLost(lost);
      fakes.page.emit('crash');
      fakes.page.emit('close');
      expect(lost.mock.calls).toEqual([['page crashed']]);
   });

   it('fires once when the browser disconnects, and tells the browser listener', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ agent: object, session: object }} The agent browser and its session. */
      const { agent, session } = await loggedIn(fakes);
      /** @type {import('vitest').Mock} The loss listener. */
      const lost = vi.fn();
      /** @type {import('vitest').Mock} The browser disconnect listener. */
      const disconnected = vi.fn();
      session.onLost(lost);
      agent.onDisconnected(disconnected);
      fakes.browser.emit('disconnected');
      fakes.page.emit('close');
      expect(lost.mock.calls).toEqual([['browser closed']]);
      expect(disconnected).toHaveBeenCalledTimes(1);
   });

   it('does not fire after the session is closed on purpose', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ session: object }} The logged-in session. */
      const { session } = await loggedIn(fakes);
      /** @type {import('vitest').Mock} The loss listener. */
      const lost = vi.fn();
      session.onLost(lost);
      await session.close();
      fakes.page.emit('close');
      fakes.browser.emit('disconnected');
      expect(lost).not.toHaveBeenCalled();
      expect(fakes.browser.off).toHaveBeenCalledWith('disconnected', expect.any(Function));
      expect(fakes.context.close).toHaveBeenCalledTimes(1);
   });
});

describe('closing', () => {
   it('session close never throws', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ session: object }} The logged-in session. */
      const { session } = await loggedIn(fakes);
      fakes.context.close.mockRejectedValue(new Error('Target closed'));
      await expect(session.close()).resolves.toBeUndefined();
   });

   it('browser close never throws', async () => {
      /** @type {ReturnType<typeof fakeBrowser>} The fake browser, context, page and main frame. */
      const fakes = fakeBrowser();
      /** @type {{ agent: object }} The agent browser. */
      const { agent } = await loggedIn(fakes);
      fakes.browser.close.mockRejectedValue(new Error('Browser has been closed'));
      await expect(agent.close()).resolves.toBeUndefined();
      expect(fakes.browser.close).toHaveBeenCalledTimes(1);
   });
});
