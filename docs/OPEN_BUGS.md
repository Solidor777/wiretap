# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [E2E] A GM login's join page never shows its user list (`select[name="userId"]`), so `login` of
  `tests/e2e/fixtures.js` waits until the hook or test limit, in the spec that runs right after an agent spec's
  `afterAll`. Seen in 2 of 2 full `npx playwright test` runs at `89dd74e` (the run at `47c9521` passed): run 1,
  `agentScripts.spec.js` `beforeEach` (60,000 ms test limit) after `agentRunner.spec.js`; run 2,
  `agentRunner.spec.js` `beforeAll` (180,000 ms hook limit) after `agentRestart.spec.js`. Both runs: the restart
  test ran and passed, every other spec passed. In the Foundry log (`debug/dumps/e2e-server.log`) the stalled page's
  client session is created 0.3 to 3.8 s after the `afterAll` teardown deletes the agent test user, and no user
  authentication follows; a page opened later logs in normally. Cause not found. Inferred, not checked: deleting the
  agent user while its browser session is still closing leaves Foundry's join data request for the next page
  unanswered (the join page runs no Wiretap code). Alternatives not excluded: load from another project's Playwright
  run on this machine (one was running during run 2), and the relaunched Foundry after the restart test.
