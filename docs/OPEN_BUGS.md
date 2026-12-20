# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/e2e/inspectElement.spec.js` "refuses a picture of the board" (line 193) failed once in a full
  e2e run on its `afterAll`: `stopSidecar` ran past the 60,000 ms hook limit. It passed in the next full run. Cause not
  yet read; the run log is `debug/dumps/e2e-settings-measure-1-*.txt`.

- [Flaky test] `tests/e2e/answerButtons.spec.js` "a permission request is answered with Allow, and New session clears
  the chat" (line 178) failed once in a full e2e run at line 205: the terminal never matched `/❯\s*\/clear/` within
  60,000 ms, while its last frames show the cleared session (fresh header, empty prompt, `777777` gone), so the session
  was cleared but the echo of the typed command was not on screen when sampled. Cause not yet read (inferred: the
  cleared screen replaces the echo before the check sees it; the claude usage-limit banner was also showing). The run
  log is `debug/dumps/e2e-registry-full-20261220T110621Z.txt`.
