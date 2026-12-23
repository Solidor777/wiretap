/**
 * @type {string} Name of the Gamemaster the e2e specs log in as when FOUNDRY_USER is unset. No other suite uses it. It
 * lacks the running-list prefix, so no sweep deletes it, and sorts after `DEFAULT_GM`, because other suites log in as
 * the first "GM" of the join list.
 */
export const RUN_GM = 'Wiretap GM';

/** @type {string} Name of the Gamemaster every test world has, shared with other suites; it only creates `RUN_GM`. */
export const DEFAULT_GM = 'E2E GM 1';

/** @type {string} Name of the Assistant user the e2e agent runner logs in as; it carries the running-list prefix. */
export const AGENT_USER = 'Wiretap E2E Agent';
