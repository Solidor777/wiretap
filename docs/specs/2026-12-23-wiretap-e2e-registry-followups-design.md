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
A shared Playwright auto fixture (extending `test` in one helper module the specs import) runs the per-test settle and
`assertSettled` after each test, for every spec file. Specs that settle in their own `afterEach` today move to the
fixture, so no test settles twice. The order inside a spec's own cleanup that must run before the settle (the gate
restore, a fixture restore) is kept: the builder reads each spec's current afterEach and keeps that order. Specs whose
tests log in as another user or open extra pages keep working.

### b. Act only on what a run user made
- Run users: the GM the run logs in as (see below), any user named with `E2E_PREFIX`, and a user that no longer exists.
- The chat sweep deletes a message in the window only when its author is a run user; any other message in the window is
  a census line (so the spec fails) and is left.
- The settings restore acts on a difference only when the Setting's `_stats.lastModifiedBy` is a run user (a removed
  setting has no document; the builder decides how it is judged, by the snapshot's last author); any other difference
  is reported in `settings` and left.
- The hotbar sweep reads only run users.
- A Wiretap-only GM user: Wiretap's specs log in as a GM user no other suite uses, so "the signed-in GM" is exactly
  Wiretap's run. It must not carry `E2E_PREFIX` (prefixed users are temporary and swept). It is created once, when
  missing, by global setup through the current default GM, and is never deleted; it holds no password, like the
  current one. The builder reads TITAN's e2e helpers (read only, the TITAN repository on this machine) to confirm a new
  GM user breaks nothing there (a user census or a user count), and reports what it found; if it would break TITAN, it
  stops and reports instead of building this part. `FOUNDRY_USER` still overrides the login user.

### c. One worker
`globalSetup` throws a clear error when the resolved worker count is not 1.

### d. Heartbeat
The runner process (not the worker, so it never races `touchRun`) writes `test/state/heartbeat.json` (gitignored,
overwritten, never deleted) every few seconds while the run is live, holding the run id and `Date.now()` of the page
clock's machine (the same epoch milliseconds as the run file). Crash recovery's upper bound for chat and for changed or
added settings is `max(lastActiveAt, heartbeat)` when the heartbeat names the same run, else `lastActiveAt`. Removed
settings stay logged and left. Every recovery action also obeys b. The builder picks the interval and proves the
heartbeat stops when the run ends or crashes.

### e. Cleanups
- The shared names of `registryCore.js` and `runRecord.js` move to a small module both import, so they no longer
  import each other.
- One helper each for the world-document check and the pack check that are written twice in `registryCore.js`.
- Hotbar lines are reported under their own label, not as "unrecorded e2e documents", and the setup clears only run
  users' slots.
- A report-only log line (not a failure) names unprefixed world documents whose `_stats.modifiedTime` is at or after
  the run start, for document types that carry `_stats` (the builder confirms which).

## Closed with this work
The two held flaky-test entries close: the e2e sidecar stop's slow process read (machine saturation, measured; README
says e2e needs a machine that is not saturated) and the observer's connection reset (not reproducible in 726 polls).

## Left to the builder
The fixture mechanics, the heartbeat interval, the run GM user's name, how a removed setting's author is judged, and
the document types with `_stats`, each recorded in the plan with its reason.
