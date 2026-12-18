import { inspectSkill, SKILL_DESCRIPTION_HOOKS_REASON } from '$shared/skills.js';
import { readBridgeSettings, SETTING_HOOKS } from '~/bridge/bridgeSettings.js';

/**
 * @typedef {import('$shared/skills.js').SkillEntry} SkillEntry
 */

/**
 * @typedef {import('$shared/skills.js').SkillPower} SkillPower
 */

/**
 * @typedef {import('$shared/bridgeSettings.js').SkillDecision} SkillDecision
 */

/** @type {string} The Setting document key of the skill decisions. */
const SKILL_DECISIONS_KEY = 'wiretap.skillDecisions';

/**
 * @typedef {object} DecisionStore
 * The stored skill decisions as the review windows of one client share them.
 * @property {() => SkillDecision[]} read - Reads the stored decisions.
 * @property {(name: string, sha256: string, decision: 'allow' | 'block') => Promise<void>} decide - Stores one
 * decision into the decisions stored when the write starts; rejects when the write fails.
 * @property {(listener: () => void) => () => void} subscribe - Calls the listener after each change of the stored
 * decisions, from any client; returns the unsubscribe.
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
 * The lang key of each power kind's reason under `WIRETAP.SkillReview.Power`. A `hooks` power found on the
 * description line has a key of its own (`DESCRIPTION_HOOKS_KEY`).
 * @type {Readonly<Record<string, string>>}
 */
const POWER_KEYS = Object.freeze({
   'shell': 'WIRETAP.SkillReview.Power.Shell',
   'allowed-tools': 'WIRETAP.SkillReview.Power.AllowedTools',
   'hooks': 'WIRETAP.SkillReview.Power.Hooks',
   'yaml': 'WIRETAP.SkillReview.Power.Yaml',
});

/** @type {string} The lang key of the reason of a `hooks` power found on the description line. */
const DESCRIPTION_HOOKS_KEY = 'WIRETAP.SkillReview.Power.DescriptionHooks';

/**
 * Give a power's reason in the GM's language. The power carries the English reason `shared/skills.js` set; the
 * window maps its kind (and, for `hooks`, that English reason) to a lang key instead. A kind with no key shows the
 * English reason as the power carries it. The snippet is the skill's own text and is not translated.
 * @param {SkillPower} power - The power to describe.
 * @param {(key: string) => string} localize - Translates a lang key.
 * @returns {string} The translated reason, or `power.reason` for a kind with no key.
 */
export function powerReasonText(power, localize) {
   if (!Object.hasOwn(POWER_KEYS, power.kind)) {
      return power.reason;
   }
   if (power.kind === 'hooks' && power.reason === SKILL_DESCRIPTION_HOOKS_REASON) {
      return localize(DESCRIPTION_HOOKS_KEY);
   }
   return localize(POWER_KEYS[power.kind]);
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

/**
 * Build a decision store over a reader and a writer. Writes run one at a time, in call order, and each builds its list
 * from the decisions stored when it starts, after the write before it has landed. So two decisions made within one
 * save round trip, in one window or two, are both kept. A failed write rejects its own call only; the next one still
 * runs.
 * @param {() => SkillDecision[]} read - Reads the stored decisions.
 * @param {(decisions: SkillDecision[]) => Promise<void>} write - Stores the decisions; resolves once a read sees them.
 * @returns {DecisionStore} A store whose writes queue behind one another.
 */
export function createDecisionStore(read, write) {
   /** @type {Promise<void>} The last queued write, settled either way, which the next write waits for. */
   let last = Promise.resolve();
   return {
      read,
      decide(name, sha256, decision) {
         /** @type {Promise<void>} This decision's write. */
         const run = last.then(() => write(withDecision(read(), name, sha256, decision)));
         last = run.catch(() => {});
         return run;
      },
      subscribe(listener) {
         /**
          * Call the listener when the changed Setting document is the skill decisions.
          * @param {{ key?: unknown } | null} document - The created, updated or deleted Setting document.
          * @returns {void}
          */
         const onSetting = (document) => {
            if (document?.key === SKILL_DECISIONS_KEY) {
               listener();
            }
         };
         for (const hook of SETTING_HOOKS) {
            Hooks.on(hook, onSetting);
         }
         return () => {
            for (const hook of SETTING_HOOKS) {
               Hooks.off(hook, onSetting);
            }
         };
      },
   };
}

/**
 * The client's one decision store, shared by every review window so their writes queue together. `game.settings.set`
 * resolves after this client's world collection holds the new value, so the next write reads it.
 * @type {DecisionStore}
 */
export const skillDecisionStore = createDecisionStore(
   () => readBridgeSettings().skillDecisions,
   writeSkillDecisions,
);
