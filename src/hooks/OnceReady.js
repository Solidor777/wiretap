import { connection } from '~/bridge/TerminalConnection.svelte.js';
import { initFoundryBridge } from '~/bridge/foundryBridge.js';
import { PLUGIN_HOOK, pluginApi } from '~/bridge/pluginApi.js';
import { registerShippedScripts } from '~/bridge/scripts/index.js';
import { registerShippedSkills } from '~/bridge/shippedSkills.js';
import { noticeSkillReview } from '~/bridge/skillReviewNotice.js';

/**
 * Foundry `ready` handler. On a GM client it connects the persistent sidecar socket using the configured server URL,
 * registers the shipped scripts, starts registering the shipped `wiretap` skill, and wires the Foundry bridge so the
 * user's `claude` can execute tools against this world; the scripts register before the bridge wires the socket, so
 * the first registry push holds them. The shipped skill reaches the skill registry once its file is read from the
 * Foundry server, and the registry push follows. On every
 * client it then fires `wiretap.registerTools` once with the plugin API. The hook fires after every module's code has
 * run, because Foundry calls `ready` after `setup` (read: `client/game.mjs:740, 777-779`), and on a GM client after
 * the shipped scripts are registered; a non-GM client registers no shipped scripts. Last, on a GM client, it starts the
 * notice of the plugin skills that wait for the GM's choice; it runs after the hook so every add-on's `registerSkill`
 * has started, and the notice waits for them to finish.
 * @returns {void}
 */
export default function onceReady() {
   // GM-only: the sidecar exposes a terminal on the host, so non-GM clients never connect.
   if (game.user.isGM) {
      connection.connect(game.settings.get('wiretap', 'serverUrl'));
      registerShippedScripts();
      void registerShippedSkills();
      initFoundryBridge(connection);
   }
   Hooks.callAll(PLUGIN_HOOK, pluginApi);
   if (game.user.isGM) {
      void noticeSkillReview();
   }
}
