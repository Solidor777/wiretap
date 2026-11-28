import { connection } from '~/bridge/TerminalConnection.svelte.js';
import { holdRegistryPushes, initFoundryBridge } from '~/bridge/foundryBridge.js';
import { PLUGIN_HOOK, pluginApi } from '~/bridge/pluginApi.js';
import { registerShippedScripts } from '~/bridge/scripts/index.js';
import { registerShippedSkills } from '~/bridge/shippedSkills.js';
import { skillRegistry } from '~/bridge/skillRegistry.js';
import { noticeSkillReview } from '~/bridge/skillReviewNotice.js';

/**
 * Foundry `ready` handler. On a GM client it connects the persistent sidecar socket using the configured server URL,
 * registers the shipped scripts, starts registering the shipped `wiretap` skill, and wires the Foundry bridge so the
 * user's `claude` can execute tools against this world; the scripts register before the bridge wires the socket, so
 * the first registry push holds them. The shipped skill reaches the skill registry once its file is read from the
 * Foundry server. On every
 * client it then fires `wiretap.registerTools` once with the plugin API. The hook fires after every module's code has
 * run, because Foundry calls `ready` after `setup` (read: `client/game.mjs:740, 777-779`), and on a GM client after
 * the shipped scripts are registered; a non-GM client registers no shipped scripts. On a GM client the registry pushes
 * are held from before the hook until the shipped skill and every `registerSkill` started during the hook have settled,
 * so the shipped and add-on tools and skills reach the sidecar in one push, which also answers the identify. Last, on a
 * GM client, it starts the notice of the plugin skills that wait for the GM's choice; it runs after the hook so every
 * add-on's `registerSkill` has started, and the notice waits for them to finish.
 * @returns {void}
 */
export default function onceReady() {
   /** @type {Promise<unknown> | undefined} The shipped skill's registration; undefined on a client that is not a GM's. */
   let shippedSkill;
   /** @type {(() => void) | undefined} Ends the registry push hold; undefined on a client that is not a GM's. */
   let releaseRegistryPushes;
   // GM-only: the sidecar exposes a terminal on the host, so non-GM clients never connect.
   if (game.user.isGM) {
      connection.connect(game.settings.get('wiretap', 'serverUrl'));
      registerShippedScripts();
      shippedSkill = registerShippedSkills();
      initFoundryBridge(connection);
      releaseRegistryPushes = holdRegistryPushes();
   }
   Hooks.callAll(PLUGIN_HOOK, pluginApi);
   if (game.user.isGM) {
      // `settled` waits for the registrations tracked so far: every `registerSkill` the hook started.
      void Promise.allSettled([
         shippedSkill,
         skillRegistry.settled(),
      ]).then(releaseRegistryPushes);
      void noticeSkillReview();
   }
}
