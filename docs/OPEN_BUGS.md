# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Flaky test] `tests/e2e/answerButtons.spec.js` afterAll failed once (2026-12-20, run of the file alone, all four
  test bodies passed): `stopSidecar` threw "process table read failed before taskkill of <pid>; its processes were not
  awaited", cause "process table read took over 10000 ms" (`PROCESS_READ_MS`). The kill ran; afterwards no port of
  30000, 31416-31419 listened and no wired claude ran. The run came right after about 40 claude launches whose
  measurement read the process table with `Get-CimInstance` several times a second.
  - Cause reading (2026-12-22, MEASURED with scratch scripts, 24 logical processors, about 450 processes): on a quiet
    machine a PowerShell start takes 158-183 ms, the CIM query inside PowerShell 162-264 ms, the whole read 497-600 ms
    (about 38 KB of output). Concurrent CIM reads do not reach the limit: 32 at once took 2.3 s at most, and a read
    beside six back-to-back read loops (about 8 reads a second) took 0.66-0.73 s. With 24 busy loops on every
    processor, new processes starve: three PowerShell starts that run nothing took 10.6, 11.3 and 12.9 s, and in a
    second run one `tasklist` took 86.8 s while a `cscript` WMI read took 2.1 s. So WMI contention and the output size
    are ruled out; any process start, the reader's or `taskkill`'s, can pass 10 s on a saturated machine, and a
    cheaper reader (`cscript`, `tasklist`) starves the same way. Cause: machine overload, outside the stop helper.
  - Proposal, no code change: run e2e specs only on a machine not saturated by other work (no load-making measurement
    during or right before a run); the stop already kills on a failed read and only its report fails. Raising
    `PROCESS_READ_MS` or retrying the read would push the stop past the 60 s hook limit and would still not bound a
    starved start. Owner decision: keep the entry open as an environment limit, or close it as not a code defect.
- [Flaky test] `observedRequests` (`tests/e2e/launchedClaude.js`) threw `TypeError: fetch failed`, cause `read
  ECONNRESET`, once in a scratch measurement over the wiring sidecar's observer (2026-12-20, run 3 launch 3 of
  `debug/dumps/answer-limit3-readings-20261220T130603Z.json`), while the launched claude had connected normally. Not
  seen in a real spec run.
  - Cause reading (2026-12-22, MEASURED, Node v26.11.1, undici 8.11.2): the observer's handler cannot throw (two
    string comparisons and `JSON.stringify` of plain rows). Keep-alive is not reachable as a reset source: the server
    sends `Keep-Alive: timeout=5` and closes an idle socket after 6 s (`keepAliveTimeout` 5,000 plus
    `keepAliveTimeoutBuffer` 1,000), while `fetch` drops an idle pooled socket after 3 s (reused after 2.9 s, new
    after 3.1 s), so a 3 s margin; gaps of 4-7 s (33 requests) and client stalls of 2-8 s with the event loop blocked
    gave no error. Polling the real wiring observer (`startWiringSidecar`, `observedRequests`) gave 0 errors in 699
    polls at 250 ms plus 27 at random 0-8 s gaps. The exact error `read ECONNRESET` comes when the server process is
    ended while a request is in flight (a request to an idle ended server gives `ECONNREFUSED`). The scratch script of
    that run is gone and the launched claude's debug log shows no wiretap disconnect, so the cause cannot be read from
    the evidence. Owner decision: keep the entry open until it recurs with a record, or close it as not reproduced.
