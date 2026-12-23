import { bridgeState, reidentifyBridge } from '~/bridge/foundryBridge.js';
import { registerGateSettings } from '~/settings/gates.js';
import { registerWritePermissionSettings } from '~/settings/writePermissions.js';
import { registerBridgeSettings } from '~/settings/bridgeSettings.js';
import { registerSkillReviewMenu } from '~/settings/skillReviewMenu.js';
import { registerWriteLogMenu } from '~/settings/writeLogMenu.js';
import { registerTerminalSettings } from '~/settings/terminalSettings.js';
import { registerSavedPromptsSetting } from '~/settings/savedPrompts.js';
import { registerSheetQueries } from '~/bridge/sheetQuery.js';
import { TERMINAL_THEME_CHOICES, terminalTheme } from '~/components/terminalThemes.svelte.js';
import {
   terminalFontSize,
   FONT_SIZE_MIN,
   FONT_SIZE_MAX,
   FONT_SIZE_STEP,
   FONT_SIZE_DEFAULT,
} from '~/components/terminalFontSize.svelte.js';

/**
 * Foundry `init` handler. Registers the module settings, menus and sheet queries, exposes the module API, and
 * installs the test-only probe when built for e2e. The sidebar tab is registered at `setup`, for GMs only.
 * @returns {void}
 */
export default function onceInit() {
   // The five client-scope terminal settings below register on every client with `config: true`; `onceSetup` hides
   // them from Configure Settings for a player, since `game.user` is still null here.

   // The sidecar URL is per-client (each GM's machine runs its own sidecar), so the setting is client-scoped.
   game.settings.register('wiretap', 'serverUrl', {
      name: 'WIRETAP.Settings.ServerUrl.Name',
      hint: 'WIRETAP.Settings.ServerUrl.Hint',
      scope: 'client',
      config: true,
      type: String,
      default: 'http://127.0.0.1:31416',
   });

   // The command launched in the PTY when the user clicks Launch (per-client; default `claude`).
   game.settings.register('wiretap', 'terminalCommand', {
      name: 'WIRETAP.Settings.TerminalCommand.Name',
      hint: 'WIRETAP.Settings.TerminalCommand.Hint',
      scope: 'client',
      config: true,
      type: String,
      default: 'claude',
   });

   // The folder the terminal command starts in (per-client, since a path belongs to one machine); empty starts it in
   // the workspace folder of Wiretap's data folder. The launch sends it only when it is not empty.
   game.settings.register('wiretap', 'terminalCwd', {
      name: 'WIRETAP.Settings.TerminalCwd.Name',
      hint: 'WIRETAP.Settings.TerminalCwd.Hint',
      scope: 'client',
      config: true,
      type: String,
      default: '',
   });

   // Color theme for the embedded terminal; Foundry renders `choices` as a dropdown. Applied live via the
   // reactive `terminalTheme` store that the tab component observes.
   game.settings.register('wiretap', 'terminalTheme', {
      name: 'WIRETAP.Settings.TerminalTheme.Name',
      hint: 'WIRETAP.Settings.TerminalTheme.Hint',
      scope: 'client',
      config: true,
      type: String,
      choices: TERMINAL_THEME_CHOICES,
      default: 'tokyo-night',
      onChange: (id) => {
         terminalTheme.id = id;
      },
   });

   // Seed the reactive store from the stored value (covers a non-default saved choice on load).
   terminalTheme.id = game.settings.get('wiretap', 'terminalTheme');

   // Terminal font size (px); Foundry renders a slider from the `range`. Applied live via the reactive
   // `terminalFontSize` store that the terminal component observes.
   game.settings.register('wiretap', 'terminalFontSize', {
      name: 'WIRETAP.Settings.FontSize.Name',
      hint: 'WIRETAP.Settings.FontSize.Hint',
      scope: 'client',
      config: true,
      type: Number,
      range: {
         min: FONT_SIZE_MIN,
         max: FONT_SIZE_MAX,
         step: FONT_SIZE_STEP,
      },
      default: FONT_SIZE_DEFAULT,
      onChange: (size) => {
         terminalFontSize.size = size;
      },
   });

   // Seed the reactive store from the stored value (covers a non-default saved size on load).
   terminalFontSize.size = game.settings.get('wiretap', 'terminalFontSize');

   // The GM-only world setting for the terminal scrollback size, applied to the shared terminal connection.
   registerTerminalSettings();

   // The hidden client setting holding the GM's saved prompts, which feeds the Claude toolbar's list.
   registerSavedPromptsSetting();

   // The risk gates: one GM-only world setting per entry of the shared GATES registry, all closed by default.
   registerGateSettings();

   // The write permissions: six GM-only world settings (allow, ask or deny) judging changes and deletes per area.
   registerWritePermissionSettings();

   // The bridge settings the sidecar acts on: the GM-only world setting naming the backup folder.
   registerBridgeSettings();

   // The GM-only settings menu whose button opens the window where the GM allows or blocks risky plugin skills.
   registerSkillReviewMenu();

   // The GM-only settings menu whose button opens the window listing the mutating calls agents made.
   registerWriteLogMenu();

   // The sheet user queries, on every client: a player's client must be able to receive them. The central query
   // guard refuses a sender who is not a GM with QUERY_DENIED.
   registerSheetQueries();

   // Whether this client is a person's tab or an agent-runner browser; sent in the bridge identify. Not shown in the
   // settings UI: the agent runner sets it programmatically.
   game.settings.register('wiretap', 'endpointKind', {
      scope: 'client',
      config: false,
      type: String,
      choices: {
         human: 'human',
         agent: 'agent',
      },
      default: 'human',
      onChange: () => {
         reidentifyBridge();
      },
   });

   // The module entry, used to expose a public API object for downstream features and the e2e probe.
   const module = game.modules.get('wiretap');
   module.api = {
      bridge: {
         // True once the sidecar has acked this client's bridge identify; false after a disconnect or a refusal.
         get identified() {
            return bridgeState.identified;
         },
      },
   };

   // Install the test-only probe harness when built for e2e. `__WIRETAP_PROBE__` is a Vite compile-time
   // constant (true only under `--mode e2e`); the production build sets it false so terser
   // dead-code-eliminates this branch and the dynamic import is never bundled.
   /* global __WIRETAP_PROBE__ */
   if (__WIRETAP_PROBE__) {
      import('~/test-probe/registerProbe.js').then((probe) => {
         probe.default(module.api);
      });
   }
}
