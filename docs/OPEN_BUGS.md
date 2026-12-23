# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [E2E cleanup] When global setup throws after a crashed run, Playwright still runs `tests/e2e/global-teardown.js`,
  which treats the crashed run's pending `test/state/run.json` as live: it deletes every chat message and restores every
  setting changed since the crashed run started, with no upper time bound and whoever made the change. Read from
  Playwright's runner and `tests/e2e/registry.js` (~113-115); not run. Fix: section c of
  `docs/specs/2026-12-23-wiretap-e2e-registry-followups-design.md`.
- [E2E flake] `tests/e2e/toolbar.spec.js` "Restart relaunches the command" sometimes fails at
  `not.toContainText('READY-MARK')`: 2 of 14 runs with the settle fixture, 0 of 24 with the plain Playwright `test`, too
  few to tell whether the fixture matters; it does nothing while a test body runs. Measured in 24 passing runs: Restart
  blanks the terminal for a short time, as little as 0.13 s, before the marker is printed again. Inferred: Playwright's
  samples, up to about 0.5 s apart, miss that blank; no failing run was instrumented. The dots after the marker are too
  few for the first process in both failures, so the relaunch happened. Fix: prove the relaunch by something that stays
  on the screen, such as a process id the marker script prints.
