# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [E2E cleanup] When global setup throws after a crashed run, Playwright still runs `tests/e2e/global-teardown.js`,
  which treats the crashed run's pending `test/state/run.json` as live: it deletes every chat message and restores every
  setting changed since the crashed run started, with no upper time bound and whoever made the change. Read from
  Playwright's runner and `tests/e2e/registry.js` (~113-115); not run. Fix: section c of
  `docs/specs/2026-12-23-wiretap-e2e-registry-followups-design.md`.
