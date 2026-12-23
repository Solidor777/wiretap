# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Process leak] A terminal command can outlive the sidecar on Windows. Two of three full `npm test` runs on
  2026-12-23 left `node tests/e2e/marker.js` running (started by `tests/integration/claudeRequests.test.js`, "a
  terminal Enter takes the permission request off every list and keeps its hook connection open"); eight runs of that
  file alone left none. The test closes the terminal within a second of the launch and the sidecar is disposed right
  after. Unverified cause: node-pty delays a `kill()` until its console is ready, and the process ends before that.
