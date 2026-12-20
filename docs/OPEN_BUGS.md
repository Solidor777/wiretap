# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/e2e/inspectElement.spec.js` "refuses a picture of the board" (line 193) failed once in a full
  e2e run on its `afterAll`: `stopSidecar` ran past the 60,000 ms hook limit. It passed in the next full run. Cause not
  yet read; the run log is `debug/dumps/e2e-settings-measure-1-*.txt`.
