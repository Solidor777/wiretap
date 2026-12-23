# E2E registry follow-ups: design

## Intent
The owner asked for every remaining Wiretap item to be closed and the module release ready. An Opus second opinion on
the e2e registry (`.superpowers/sdd/2026-12-22-flaky-holds/opus-second-opinion.md`) proposed follow-ups; on
2026-12-23 the owner approved five of them (a to e below) and declined a separate e2e world for now. The live world
`test-titan` and its Foundry user data are shared with TITAN's e2e suite and with people, so the goal of every change
here is the registry's own rule: a run never removes or changes what it did not make, and it still reports every leak.

## Goals
- a. Every spec file settles after each test, so a leak fails the spec that made it.
- b. The run deletes or restores only what a run user made; anything else inside the run window is reported, untouched.
- c. A run with more than one worker refuses to start.
- d. Crash recovery has a real upper bound: a heartbeat the runner writes while the run lives.
- e. Smaller cleanups: no module cycle, one copy of each safety check, hotbar lines reported on their own and only for
  run users, and a report-only line for foreign world documents changed during the run.

## Non-goals and anti-goals
- No separate e2e world (declined for now).
- No change to product code under `src/`, `server/` or `shared/`.
- Anti-goal: a run that deletes, restores or rewrites a chat message, setting, hotbar slot, user or document a person or
  TITAN made. Anti-goal: a leak that passes unreported. Anti-goal: a clean run on a fresh world that fails.

## Decisions
### a. Settle every spec
A shared Playwright auto fixture, in a module of its own that the specs import `test` from, reuses the test's own
`page` (Foundry disables a signed-in user on the join form, so a second login as the same GM would hang) and runs the
settle and `assertSettled`. No test settles twice.
- Order: a spec's own `afterEach` runs first (gate and fixture restores), then the fixture settles, so the restored
  gate settings are compared too. Specs that settle before they restore today change to this order.
- Per-file mode: `agentRunner`, `agentRestart`, `agentTools`, `buildScenes` and `searchMatching` share recorded
  documents made in `beforeAll`, which a per-test settle would delete. They name the per-file mode and keep their
  `afterAll` settle.
- A unit scan fails when a spec file neither uses the fixture nor names the per-file mode.

### b. Act only on what a run user made
- Run users are matched by id, never by name. `run.json` holds `runUserIds`: the run's GM and every user named with
  `E2E_PREFIX`, collected before each teardown deletes them. A deleted user that is not in the list is not a run user.
- The chat sweep deletes a message in the window only when its author is a run user. The settings restore undoes a
  changed or added setting only when its last modifier is a run user. The hotbar sweep reads only run users.
- A removed setting has no document that names who removed it: a live run restores and reports it, crash recovery logs
  it and leaves it.
- A foreign item in the window is left, fails the settle that finds it once, and is then accepted in the run file (the
  setting's live value joins the snapshot, the message id joins an accepted list), so later specs do not fail for it.
  Crash recovery only warns about foreign items.
- Wiretap's specs log in as `Wiretap GM`, a Gamemaster no other suite uses. The name does not carry `E2E_PREFIX`
  (prefixed users are swept) and sorts after `E2E GM 1`, because other suites pick the first "GM" on the join list.
  Global setup creates it once, through the current default GM, before the first login that needs it; it has no
  password, like the current one, and is never deleted. Setup refuses when a user of that name lacks the Gamemaster
  role. `FOUNDRY_USER` still overrides the login user.
- Stated limits: the server changes `core.time` without naming a user, and the gate and fixture restores put their own
  settings back whoever changed them since.

### c. One worker, and no teardown after a failed setup
`globalSetup` throws a clear error when the resolved worker count is not 1. It returns the teardown function, and the
`globalTeardown` config entry goes: Playwright runs a configured teardown even when setup threw, and that teardown
treats a crashed run's pending file as live and cleans up with no time bound, while a returned teardown runs only after
setup finished.

### d. Heartbeat
The runner process (not the worker, so it never races `touchRun`) writes `test/state/heartbeat.json` (gitignored,
overwritten, never deleted) every few seconds while the run is live, holding the run's `runStartedAt` as its id and the
current epoch milliseconds. A missing or unreadable heartbeat counts as none. Crash recovery's upper bound for chat and
for changed or added settings is `max(lastActiveAt, heartbeat)` when the heartbeat names the crashed run, else
`lastActiveAt`. Every recovery action also obeys b. Setup refuses to start while a fresh heartbeat shows another
Wiretap run alive. The builder picks the interval and proves the heartbeat stops when the run ends or crashes.

### e. Cleanups
- The shared names of `registryCore.js` and `runRecord.js` move to a small module both import, so they no longer
  import each other.
- One helper each for the world-document check and the pack check that are written twice in `registryCore.js`; a check
  that runs in the page stays nested in the page function that uses it.
- Hotbar lines are reported under their own label, not as "unrecorded e2e documents", and the setup clears only run
  users' slots.
- A report-only log line, printed once at the run's end, names unprefixed world documents whose `_stats.modifiedTime`
  is at or after the run start, split into those last changed by a run user and by anyone else. All 13 world document
  types of the registry carry `_stats`.

## Closed with this work
The two held flaky-test entries close: the e2e sidecar stop's slow process read (machine saturation, measured; README
says e2e needs a machine that is not saturated) and the observer's connection reset (not reproducible in 726 polls).

## Left to the builder
The fixture mechanics and the heartbeat interval, each recorded in the plan with its reason.
