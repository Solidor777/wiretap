# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Routing] A closed GM tab can stay registered as a human endpoint for about 45 s. Measured with e2e diagnostics on
  2026-12-04 (the e2e agent sidecar, headless Chromium GM pages): after a GM page navigated to `about:blank`, or its
  context or its whole browser closed, the sidecar logged `client disconnected: <id> (ping timeout)` about 45 s later
  in 1 of 4, 4 of 8 and 4 of 6 closes, and `transport close` at once for the rest, while Playwright reported the page's
  sidecar websocket closed at once every time. Inferred, not verified: the closing handshake or TCP close does not reach
  the sidecar, so only the Socket.IO heartbeat (25 s interval plus 20 s timeout) removes the socket; while it stays,
  `hasEndpoint('human', <GM id>)` is true and calls may route to the dead human endpoint instead of the agent.
  `tests/e2e/agentRunner.spec.js` keeps its GM pages off the sidecar (their `serverUrl` points at an unserved port).
