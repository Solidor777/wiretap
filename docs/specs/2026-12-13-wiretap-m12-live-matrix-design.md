# M12 design: live e2e matrix and documentation

**Intent.** Close the plan's last milestone: show that every built-in tool works live through the agent browser and
keeps its size budget, show that a launched `claude` gets the Wiretap tools, measure what the tools cost in tokens, and
finish the README. For the owner's own use; not a release. The owner approved this design in conversation.

## Goals

1. **Agent tool matrix** (`tests/e2e/agentTools.spec.js`). With no human GM tab open, each of the 32 built-in tools is
   called once, successfully, through the agent browser, and its live result keeps its `shared/budgets.js` budget. A
   tool that is listed but not in the matrix fails the test.
2. **Terminal auto-wiring** (`tests/e2e/autoWiring.spec.js`). Clicking Launch with the command `claude` starts the real
   Claude Code, which connects to the sidecar and asks for the tool list. No prompt is typed. The test skips with a
   message when `claude` is not installed.
3. **Measurements.** `tests/measure/measureContext.mjs` re-run; at most 6 `claude -p` runs on Haiku against the live
   sidecar compare bytes with tokens. A wrong bytes / 2 estimate is reported; no budget changes without the owner.
4. **README.** A "Context budget" section and the complete tool list; the saved-script permission guidance is checked
   against PLAN section 2.5.

## Non-goals

Raw endpoints (dropped by D27); new product features, settings or test modes; size checks added to the human-tab specs
(the matrix covers every tool); a release.

## Constraints

- E2e runs headless, one run at a time, from the module folder Foundry serves.
- In-page waits stay within 1,000 ms; starting `claude` or the agent browser is a process start and is exempt.
- Everything created is on the e2e running list; the census is zero after the run. Files go only to the recycle bin.
- The tests cover behaviour that already exists, so each is shown to fail by a temporary break that is then reverted.

## Approaches

- **Matrix:** one new spec on one agent sidecar (chosen: one login, one teardown), or an agent variant in each tool's
  existing spec (a browser start per file, many files changed).
- **Auto-wiring:** the real `claude` (the owner's pick; a trial saw `tools/list` 1.4 s after start), or a stand-in
  program (would not show that Claude Code accepts the config).
- **Tokens:** bytes only, or bytes plus live counts (the owner's pick).

## Left to the builder

Call order, fixtures, and how the test sidecar observes MCP method names. Shipping code gains no test hook.
