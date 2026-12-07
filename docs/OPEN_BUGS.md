# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [e2e, intermittent] `tests/e2e/writeApproval.spec.js` failed 2 of 8 tests in one full run on 2026-12-07 (run 3,
  `debug/dumps/m23-e2e-3.json`) with 1,000 ms waits missed on the approval window: line 293 "lists a scene wall
  delete under Maps..." (`.wiretap-approval__count` not found) and line 414 "asks once for a bulk delete of scenes..."
  (the Approve button not yet visible for a click). The spec passed 8 of 8 alone right after, and passed in the full
  run before. Both failing tests work on scenes; inferred, not measured: a scene's canvas draw holds the page past the
  wait. No file the tests reach changed on this branch.
