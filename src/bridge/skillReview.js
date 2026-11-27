import { inspectSkill } from '$shared/skills.js';

/**
 * @typedef {import('$shared/skills.js').SkillEntry} SkillEntry
 */

/**
 * @typedef {import('$shared/skills.js').SkillPower} SkillPower
 */

/**
 * @typedef {import('$shared/bridgeSettings.js').SkillDecision} SkillDecision
 */

/**
 * @typedef {object} ReviewRow
 * One risky plugin skill as the review window shows it.
 * @property {string} moduleId - The id of the module that registered the skill.
 * @property {string} name - The registered skill name.
 * @property {string} sha256 - The SHA-256 of the skill's files, which a decision must match.
 * @property {SkillPower[]} powers - The powers the skill holds over this computer.
 * @property {'review' | 'changed' | 'allowed' | 'blocked'} state - `review` with no decision for the name, `changed`
 * when the decision is for another version, else the decision's `allowed` or `blocked`.
 */

/**
 * Build the review rows: one per plugin skill (an entry with an own `moduleId`) that holds at least one power, in
 * registry order. The module gate plays no part, so the GM can decide before allowing a module.
 * @param {SkillEntry[]} entries - The registered skills, in registry order.
 * @param {SkillDecision[]} decisions - The stored skill decisions.
 * @returns {ReviewRow[]} One row per risky plugin skill, in registry order.
 */
export function reviewRows(entries, decisions) {
   /** @type {ReviewRow[]} The rows built so far. */
   const rows = [];
   for (const entry of entries) {
      if (!Object.hasOwn(entry, 'moduleId')) {
         continue;
      }
      const { powers, sha256 } = inspectSkill(entry.files);
      if (powers.length === 0) {
         continue;
      }
      /** @type {SkillDecision | undefined} The decision stored for this skill's name. */
      const decision = decisions.find((candidate) => candidate.name === entry.name);
      /** @type {ReviewRow['state']} The row's state. */
      let state = 'review';
      if (decision !== undefined) {
         if (decision.sha256 !== sha256) {
            state = 'changed';
         } else {
            state = decision.decision === 'allow' ? 'allowed' : 'blocked';
         }
      }
      rows.push({
         moduleId: entry.moduleId,
         name: entry.name,
         sha256,
         powers,
         state,
      });
   }
   return rows;
}

/**
 * Count the rows that wait for the GM's choice: those with no decision and those changed since their decision.
 * @param {ReviewRow[]} rows - The rows `reviewRows` built.
 * @returns {number} The number of `review` and `changed` rows.
 */
export function countNeedingReview(rows) {
   return rows.filter((row) => row.state === 'review' || row.state === 'changed').length;
}

/**
 * Set the decision for one skill name. The decision for `name` is replaced in place, or appended when there is none;
 * every other decision is kept in order, including those of skills not registered now.
 * @param {SkillDecision[]} decisions - The stored skill decisions.
 * @param {string} name - The registered skill name.
 * @param {string} sha256 - The SHA-256 of the version decided on.
 * @param {'allow' | 'block'} decision - The GM's choice.
 * @returns {SkillDecision[]} A fresh array holding the new decision.
 */
export function withDecision(decisions, name, sha256, decision) {
   /** @type {SkillDecision} The new decision. */
   const next = {
      name,
      sha256,
      decision,
   };
   /** @type {number} The index of the decision for `name`, or -1. */
   const index = decisions.findIndex((candidate) => candidate.name === name);
   if (index === -1) {
      return [
         ...decisions,
         next,
      ];
   }
   return decisions.map((candidate, at) => (at === index ? next : candidate));
}

/**
 * Store the skill decisions in the GM-only world setting the sidecar judges.
 * @param {SkillDecision[]} decisions - The decisions to store.
 * @returns {Promise<void>} Resolves once the setting is written.
 */
export async function writeSkillDecisions(decisions) {
   await game.settings.set('wiretap', 'skillDecisions', decisions);
}
