# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/e2e/answerButtons.spec.js` afterAll failed once (2026-12-20, run of the file alone, all four
  test bodies passed): `stopSidecar` threw "process table read failed before taskkill of <pid>; its processes were not
  awaited", cause "process table read took over 10000 ms" (`PROCESS_READ_MS`). The kill ran; afterwards no port of
  30000, 31416-31419 listened and no wired claude ran. The run came right after about 40 claude launches whose
  measurement read the process table with `Get-CimInstance` several times a second. Cause not yet read.
  - Held by name: the stop helper already had its one fix this campaign (the bounded read), so per the test rule it
    is held and raised with the owner, not fixed again.
- [Flaky test] `observedRequests` (`tests/e2e/launchedClaude.js`) threw `TypeError: fetch failed`, cause `read
  ECONNRESET`, once in a scratch measurement over the wiring sidecar's observer (2026-12-20), while the launched
  claude had connected normally. Not seen in a real spec run. Cause not yet read.
