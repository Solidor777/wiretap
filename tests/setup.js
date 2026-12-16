import { beforeEach } from 'vitest';
import { ALLOW_WRITES } from './unit/writePermissionsFixture.js';

/** Minimal stand-in for foundry.abstract.Document (used for instanceof checks). */
class MockDocument {}

/**
 * Minimal recursive merge mirroring foundry.utils.mergeObject for plain objects.
 * @param {object} original - Target object (mutated).
 * @param {object} [other] - Source object.
 * @returns {object} The merged target.
 */
function mergeObject(original, other = {}) {
   for (const [key, value] of Object.entries(other)) {
      const isPlain = value && typeof value === 'object' && !Array.isArray(value);
      if (isPlain && original[key] && typeof original[key] === 'object') {
         mergeObject(original[key], value);
      } else {
         original[key] = value;
      }
   }
   return original;
}

/**
 * Minimal stand-in for foundry.applications.api.ApplicationV2. A render calls _renderHTML then _replaceHTML over a
 * content element attached to the document and registers the window in foundry.applications.instances; a close calls
 * _onClose, detaches the content and unregisters the window.
 */
class MockApplicationV2 {
   /** @type {HTMLElement} The content element the application mounts into. */
   #content = document.createElement('div');

   /** @type {boolean} Whether the application rendered before. */
   #rendered = false;

   /**
    * Keep the options the application was built with.
    * @param {object} [options] - The options the application was built with.
    */
   constructor(options = {}) {
      this.options = {
         ...this.constructor.DEFAULT_OPTIONS,
         ...options,
      };
   }

   /**
    * The application id; Foundry keys its open windows by it.
    * @returns {string | undefined} The id option.
    */
   get id() {
      return this.options.id;
   }

   /**
    * Bring the window in front of the others. A test observes the call with a spy.
    * @returns {void}
    */
   bringToFront() {}

   /**
    * Render the application: build the props, then mount them into the content element.
    * @param {object} [options] - The render options bag.
    * @returns {Promise<MockApplicationV2>} This application.
    */
   async render(options = {}) {
      const renderOptions = {
         ...options,
         isFirstRender: !this.#rendered,
      };
      const result = await this._renderHTML({}, renderOptions);
      document.body.append(this.#content);
      this._replaceHTML(result, this.#content, renderOptions);
      this.#rendered = true;
      globalThis.foundry.applications.instances.set(this.id, this);
      return this;
   }

   /**
    * Close the application: run the close hook, then detach the content element.
    * @param {object} [options] - The close options bag.
    * @returns {Promise<MockApplicationV2>} This application.
    */
   async close(options = {}) {
      this._onClose(options);
      this.#content.remove();
      globalThis.foundry.applications.instances.delete(this.id);
      return this;
   }

   /**
    * Hook run when the application closes; a subclass calls it through super.
    * @param {object} options - The close options bag.
    * @returns {void}
    */
   _onClose(options) {}
}

globalThis.foundry = {
   abstract: { Document: MockDocument },
   utils: { mergeObject },
   applications: { api: { ApplicationV2: MockApplicationV2 }, instances: new Map() },
};

// Minimal game mock: i18n.localize/format return the key so components render deterministically in tests;
// settings.get answers 'allow' for the six write permissions and the sidecar default otherwise, so the offline panel
// can render its target URL and a write never meets an approval window.
globalThis.game = {
   i18n: {
      localize: (key) => key,
      format: (key) => key,
   },
   settings: {
      get: (module, key) => ALLOW_WRITES[key] ?? 'http://127.0.0.1:31416',
      set: () => {},
   },
};

// Minimal notifications mock so components that surface info/warn toasts can run in tests.
globalThis.ui = {
   notifications: {
      info: () => {},
      warn: () => {},
   },
};

/** Minimal Hooks mock supporting on/off/call. */
class HooksMock {
   constructor() {
      this.handlers = {};
   }

   /**
    * Register a handler for a named hook.
    * @param {string} name - The hook name to subscribe to.
    * @param {Function} fn - The handler to invoke when the hook fires.
    * @returns {Function} The registered handler (mirrors Foundry's Hooks.on return).
    */
   on(name, fn) {
      (this.handlers[name] ??= new Set()).add(fn);
      return fn;
   }

   /**
    * Remove a previously registered handler for a named hook.
    * @param {string} name - The hook name to unsubscribe from.
    * @param {Function} fn - The handler to remove.
    * @returns {void}
    */
   off(name, fn) {
      this.handlers[name]?.delete(fn);
   }

   /**
    * Invoke all handlers registered for a named hook.
    * @param {string} name - The hook name to fire.
    * @param {...*} args - Arguments forwarded to each handler.
    * @returns {void}
    */
   call(name, ...args) {
      for (const fn of [...(this.handlers[name] ?? [])]) {
         fn(...args);
      }
   }
}

// Fresh Hooks per test so subscriber registrations never leak across tests.
beforeEach(() => {
   globalThis.Hooks = new HooksMock();
   globalThis.foundry.applications.instances.clear();
});
