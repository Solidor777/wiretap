# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

## [Test] `SuperviseServer.test.js` "stop() kills the spawned server" fails now and then

- **Seen:** 1 of 2 full `npm test` runs on 2026-12-05 (branch `m9-agent-runner`, after `56744d7`): `TypeError: Cannot
  read properties of null (reading 'pid')` at `handle.child.pid` (line 159), then the same for `exitCode` in
  `afterEach`. The file alone passed (12 of 12) and the next full run passed (3853 passed, 3 skipped).
- **Inferred, not checked:** the test takes its port from `listenEphemeral()` (port 0, then closed) and `superviseServer`
  spawns no child when the port is already in use, so another process that took the released dynamic port in between
  would leave `handle.child` null. The alternative not yet excluded is a `superviseServer` path that returns before
  spawning for another reason.
