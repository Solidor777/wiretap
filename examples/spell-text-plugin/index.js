/**
 * The example module's entry: registers `create_spell`, `spell_card`, `spell_area` and the `spells` guide skill
 * when Wiretap fires `wiretap.registerTools`. Wiretap fires the hook once from its `ready` hook on every client,
 * after its own tools are registered, so a module that loads before or after Wiretap registers the same way. The skill
 * reaches agents as `wiretap-example-spells__spells` once the GM lists this module in `allowedPluginModules`.
 */

import { spellAreaTool } from './areaTool.js';
import { spellCardHandler, spellCardTool } from './spellCardTool.js';
import { createSpellHandler, createSpellTool } from './spellTool.js';

/** @type {string} This module's id, as `module.json` declares it. */
const MODULE_ID = 'wiretap-example-spells';

/** @type {number} The Wiretap plugin API version this module is written for. */
const SUPPORTED_API_VERSION = 1;

/**
 * Register the spell tools and the guide skill on a Wiretap API this module supports, and report a version it does not
 * support or a refused registration on the console (an outside module has no Wiretap logger).
 * @param {{ apiVersion: number, registerTool: Function, registerSkill: Function }} api - The hook's Wiretap API.
 * @returns {Promise<void>} Settles once the skill registration has resolved.
 */
async function registerSpellToolAndSkill(api) {
   if (api.apiVersion !== SUPPORTED_API_VERSION) {
      console.warn(
         `${MODULE_ID} | Wiretap plugin API version ${api.apiVersion} is not supported; this module supports version `
            + `${SUPPORTED_API_VERSION}`,
      );
      return;
   }
   /** @type {{ ok: boolean, name?: string, reason?: string }} The registration outcome. */
   const outcome = api.registerTool({
      ...createSpellTool,
      moduleId: MODULE_ID,
      handler: createSpellHandler,
   });
   if (!outcome.ok) {
      console.warn(`${MODULE_ID} | Wiretap refused create_spell: ${outcome.reason}`);
   }
   /** @type {{ ok: boolean, name?: string, reason?: string }} The spell card registration outcome. */
   const cardOutcome = api.registerTool({
      ...spellCardTool,
      moduleId: MODULE_ID,
      handler: spellCardHandler,
   });
   if (!cardOutcome.ok) {
      console.warn(`${MODULE_ID} | Wiretap refused spell_card: ${cardOutcome.reason}`);
   }
   /** @type {{ ok: boolean, name?: string, reason?: string }} The spell area registration outcome. */
   const areaOutcome = api.registerTool({
      ...spellAreaTool.definition,
      moduleId: MODULE_ID,
      handler: spellAreaTool.handler,
   });
   if (!areaOutcome.ok) {
      console.warn(`${MODULE_ID} | Wiretap refused spell_area: ${areaOutcome.reason}`);
   }
   /** @type {{ ok: boolean, name?: string, reason?: string }} The skill registration outcome. */
   const skillOutcome = await api.registerSkill({
      moduleId: MODULE_ID,
      name: 'spells',
      files: ['skills/wiretap-example-spells/SKILL.md'],
   });
   if (!skillOutcome.ok) {
      console.warn(`${MODULE_ID} | Wiretap refused the spells skill: ${skillOutcome.reason}`);
   }
}

Hooks.once('wiretap.registerTools', registerSpellToolAndSkill);
