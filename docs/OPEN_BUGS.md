# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/e2e/answerButtons.spec.js` "limit 3: a terminal Enter on a long call clears the panel in a
  second page…" (line 242) failed once in a run of the file alone (2026-12-20): `awaitClaudeConnected` saw no MCP
  request from the fourth claude launched in the file within 30,000 ms, while the terminal showed that claude running
  at an empty prompt; the observer listed only the 12 requests of the three earlier launches. The other three tests of
  the file passed.
  - Cause (measured, 44 launches through the tab with no prompt typed, claude 2.1.353,
    `debug/dumps/answer-limit3-readings-20261220T130603Z.json`): a normal claude start can take longer than
    `CONNECT_MS` (30,000 ms). Click to `tools/list`: min 4,916 ms, median 8,827 ms, 90th percentile 14,855 ms, max
    42,919 ms (one launch of 44 past 30 s; it connected on its own). Every launch connected; none needed more than one
    try. Run medians ranged from about 5.6 s to 13.9 s with the state of the machine. claude's debug log shows it
    draws its prompt first and starts its MCP connections a few seconds later, after its background startup work, so
    "claude at an empty prompt, no MCP request yet" is a normal phase of a slow start.
  - Excluded: a previous claude still running at the next click (0 of 44 launches; the old claude ended 5-17 s after
    the close, and the logins before each launch outlast that); the config file rewritten while read (it is written
    synchronously before the spawn, and a second launch is refused while a PTY runs).
  - Proposed: `CONNECT_MS` 60,000 ms (about 1.4 times the slowest start measured), needing an owner or controller
    decision; not changed.
- [Flaky test] `tests/e2e/answerButtons.spec.js` afterAll failed once (2026-12-20, run of the file alone, all four
  test bodies passed): `stopSidecar` threw "process table read failed before taskkill of <pid>; its processes were not
  awaited", cause "process table read took over 10000 ms" (`PROCESS_READ_MS`). The kill ran; afterwards no port of
  30000, 31416-31419 listened and no wired claude ran. The run came right after about 40 claude launches whose
  measurement read the process table with `Get-CimInstance` several times a second. Cause not yet read.
- [Flaky test] `observedRequests` (`tests/e2e/launchedClaude.js`) threw `TypeError: fetch failed`, cause `read
  ECONNRESET`, once in a scratch measurement over the wiring sidecar's observer (2026-12-20), while the launched
  claude had connected normally. Not seen in a real spec run. Cause not yet read.
