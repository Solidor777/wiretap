# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/e2e/answerButtons.spec.js` "limit 3: a terminal Enter on a long call clears the panel in a
  second page…" (line 242) failed once in a run of the file alone (2026-12-20): `awaitClaudeConnected` saw no MCP
  request from the fourth claude launched in the file within 30,000 ms, while the terminal showed that claude running
  at an empty prompt; the observer listed only the 12 requests of the three earlier launches. The other three tests of
  the file passed. Cause not yet read.
