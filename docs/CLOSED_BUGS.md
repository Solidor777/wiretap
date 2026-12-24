# Closed bugs

## describe_schema called a validated field free-form

- **Was:** an object whose entries all follow one field (`TypedObjectField` and its subclasses) was reported as
  `free: true` with only the element's class name, and a path below it was refused as free-form data. Foundry validates
  the entries: a write made from that answer was refused (draw-steel `system.power.effects`: "does not have a valid
  type") or lost its values without an error (`prototypeToken.detectionModes`, a core field). A system's own class that
  keeps its inner fields in its own properties (pf2e `RecordField`, `DataUnionField`) was reported as free-form or as a
  bare leaf, with no inner field named. A field with one schema per type (`TypedSchemaField`, such as the shapes of a
  Region) named its types but was also called `free: true`, and no path led to the fields of a type.
- **Cause (read):** `src/bridge/scripts/schemaWalk.js` treated every subclass of `ObjectField` as free-form and never
  looked at the fields such a class holds; it treated `TypedSchemaField` as free-form too.
- **Fixed:** the walker describes `element` like the element of a list, and a path steps into it by any key or `*`. For
  a class it does not know, it lists the fields found in the instance's own properties under `inner`. An object whose
  entries are themselves free-form (`flags`) stays `free`. A field with one schema per type keeps `types` without
  `free`, and a path steps into a type by its name (`shapes.*.rectangle`), as Foundry's own schema lookup does; any
  other segment is `PATH_NOT_FOUND` with the valid names. No system or system class is named in the code. Tests:
  "describeField: fields that hold other fields" and the `stepInto` cases in `tests/unit/schemaWalk.test.js`, and the
  Region case in `tests/e2e/searchSchema.spec.js`. Live readings:
  [`experiments/2026-12-24-describe-schema-systems.md`](experiments/2026-12-24-describe-schema-systems.md).

## A terminal command could outlive the sidecar on Windows

- **Was:** two full `npm test` runs on 2026-12-23 each left `node tests/e2e/marker.js` running, started by
  `tests/integration/claudeRequests.test.js`. A user's sidecar did the same: a command launched just before Ctrl-C
  stayed.
- **Cause (measured):** node-pty holds a `kill()` back until the console's first output and runs it in the sidecar's own
  process, and the sidecar exited right after `dispose()`. With an exit before the first output the command was still
  running 10 s later in 16 of 16 runs, 4 of them through `server/index.ts` and its SIGINT handler; with an exit after
  the output, in 0 of 12.
- **Fixed:** closing the terminal and `dispose()` share one path on Windows: `taskkill /T /F` on the PTY's process, then
  node-pty's `kill()`, then a wait for the PTY's exit, all within 30 s (`TERMINAL_END_LIMIT_MS`), after which the
  process that may still run is logged. `dispose()` is asynchronous, and `shutdown` and `awaitStartup` exit only after
  it. Waiting for node-pty's kill alone was not enough: 2 of 72 runs left a program the shell was just starting. With
  both steps none of 188 runs left a process. Tests: "has ended a command disposed before its first output"
  (`tests/integration/terminal.test.js`), "terminal manager dispose and the end of the command"
  (`tests/unit/sidecarPty.test.js`) and `tests/unit/shutdown.test.js`. `claudeRequests.test.js` awaits the dispose of
  its sidecar.

## A failed e2e setup cleaned up a crashed run with no time bound

- **Was:** when the global setup threw after a crashed run, Playwright still ran `tests/e2e/global-teardown.js`, which
  took the crashed run's pending `test/state/run.json` for a live one: it would delete every chat message and restore
  every setting changed since the crashed run started, with no upper time bound and whoever made the change. Read from
  Playwright's runner and `tests/e2e/registry.js`; never seen in a run.
- **Cause (read):** `playwright.config.mjs` named the teardown under `globalTeardown`, and Playwright runs a configured
  teardown even when the setup threw.
- **Fixed:** the global setup returns the teardown and the config names none, so it runs only after a setup that
  finished (`11af935`). The cleanup itself is now bounded to what the run's own users made (`fee31dc`), and crash
  recovery to the run's last settle or heartbeat (`f400961`). Unit tests: "global setup returns the teardown, and the
  config names none" and "a setup step that throws runs no teardown step" (`tests/unit/e2eRegistry.test.js`). Not run
  live: a setup that fails after a real crash.

## The toolbar e2e looked for a blank screen shorter than its sampling

- **Was:** `tests/e2e/toolbar.spec.js` "Restart relaunches the command" sometimes failed at
  `not.toContainText('READY-MARK')`: 2 of 14 runs with the settle fixture, 0 of 24 with the plain Playwright `test`, too
  few to tell whether the fixture matters; it does nothing while a test body runs.
- **Cause:** the test looked for the blank terminal between the two launches. Measured in 24 passing runs: the blank can
  last as little as 0.13 s. Inferred: Playwright's samples, up to about 0.5 s apart, missed it; no failing run was
  instrumented. The dots after the marker were too few for the first process in both failures, so the relaunch happened.
- **Fixed:** `tests/e2e/marker.js` prints its process id, and the test compares the id on the screen before and after
  the restart, which stays there (`c2efaf4`). It passed live on 2026-12-23
  (`debug/dumps/e2e-followups-fixwave.txt`).

## The e2e sidecar stop's process read and the observer's connection reset (closed by the owner)

- **Was:**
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
- **Cause:** the slow read is machine saturation, measured: the read alone takes 0.5-0.6 s idle and at most 2.3 s
  with 32 reads at once, while an empty PowerShell start took 10.6-12.9 s and one `tasklist` 86.8 s with every
  processor busy, so any process-table reader starves the same way. The reset did not reproduce in 726 polls of the
  real observer over 5 minutes; that error appears only when the sidecar is killed mid-request
  (`.superpowers/sdd/2026-12-22-flaky-holds/flaky-report.md`).
- **Closed:** the owner closed both on 2026-12-23. The README says e2e runs need a machine that is not saturated; the
  reset is reopened if it is seen again.

## Crash recovery re-created removed settings with no time bound

- **Was:** `restoreCrashedRun` (`tests/e2e/runRecord.js`) re-created every setting the crashed run's snapshot held and
  the world no longer stored, with no time bound, so a Setting that another suite or a person deleted between the
  crash and the next run came back with its old value. It also counted a `changed` or `added` setting with no
  `modifiedTime` as inside the crash window (`null <= lastActiveAt` is true).
- **Cause (read):** a `removed` difference has no live Setting and so no time; the window filter let every `removed`
  difference through, and compared `modifiedTime` without checking it for null.
- **Fixed:** `restoreCrashedRun` restores only `changed` and `added` differences whose `modifiedTime` is a number at
  or before `lastActiveAt`; `removed` ones and untimed ones are listed as `left as it is` and logged by
  `restorePendingRun` (`left <n> settings the crashed run may not have changed: ...`). Unit test: "restoreCrashedRun
  restores up to the last settle and leaves removals, untimed and later changes" (`tests/unit/e2eRegistry.test.js`).
  The crashed-run chat window test there now stamps its in-window messages just before the last settle, the only
  ones a live run can leave.

## The pack teardown and sweep deleted `core.compendiumConfiguration`, leaving Foundry's cached copy stale

- **Was:** when removing the last e2e pack key left `core.compendiumConfiguration` empty and the run's snapshot held no
  stored Setting for it (a fresh world), the e2e teardown and sweep (`tests/e2e/registryCore.js`) deleted the Setting.
  Every open client then kept the deleted pack's key in its cached configuration, and the next `pack.configure()`
  wrote the Setting back with that key: the census reported `compendiumConfiguration world.wiretap-e2e-...` and the
  settle an `added` setting, a false failure in a later spec. test-titan stores the setting, so its runs never took
  this path.
- **Cause (read):** `compendiumConfiguration` is registered with `onChange: CompendiumCollection._onConfigure`
  (`client/game.mjs`), the client `Setting` calls `onChange` only in `_onCreate` and `_onUpdate`
  (`client/documents/setting.mjs`), and `configure()` writes a deep clone of the cached `#config`
  (`client/documents/collections/compendium-collection.mjs`); a delete never refreshes that cache.
- **Fixed:** the teardown and the sweep remove the keys through one page function, `removePackKeys`, which always writes
  the emptied value with `game.settings.set`. `compareSettings` (`tests/e2e/runRecord.js`) counts a stored value equal
  to the setting's registered default as no stored Setting, so the written `{}` on a world that never stored the setting
  is not an `added` difference. `restoreSettings` undoes an `added` setting by updating it to its registered default,
  which fires its `onChange`, and deletes only a key with no registered JSON default. `packConfigStored` is gone. Unit
  tests: "compareSettings counts a stored value equal to the registered default as no stored Setting", "the sweep and
  the teardown write the emptied setting while the pending run's snapshot lacks it" and "restoreSettings writes an added
  setting's registered default, deleting it only without one" (`tests/unit/e2eRegistry.test.js`).

## The answer buttons e2e waited 30 s for a claude start that can take 43 s

- **Was:** `tests/e2e/answerButtons.spec.js` "limit 3: a terminal Enter on a long call clears the panel in a
  second page…" (line 242) failed once in a run of the file alone (2026-12-20): `awaitClaudeConnected` saw no MCP
  request from the fourth claude launched in the file within 30,000 ms, while the terminal showed that claude running
  at an empty prompt; the observer listed only the 12 requests of the three earlier launches. The other three tests of
  the file passed.
- **Cause (measured):** a normal claude start can take longer than `CONNECT_MS` (30,000 ms). 44 launches through the
  tab with no prompt typed (claude 2.1.353, `debug/dumps/answer-limit3-readings-20261220T130603Z.json`): click to
  `tools/list` min 4,916 ms, median 8,827 ms, 90th percentile 14,855 ms, max 42,919 ms; every launch connected.
  claude draws its prompt before it starts its MCP connections. Excluded: a previous claude still running (0 of 44),
  the config file rewritten while read (written before the spawn, a second launch refused while a PTY runs).
- **Fixed:** `CONNECT_MS` in `tests/e2e/launchedClaude.js` is 60,000 ms, about 1.4 times the slowest start measured.

## The New session check of the answer buttons e2e waited for an echo claude does not always draw

- **Was:** `tests/e2e/answerButtons.spec.js` "a permission request is answered with Allow, and New session clears the
  chat" failed once in a full e2e run: the terminal never matched `/❯\s*\/clear/` within 60,000 ms, while its last
  frames showed the cleared session (fresh header, empty prompt, `777777` gone)
  (`debug/dumps/e2e-registry-full-20261220T110621Z.txt`).
- **Cause (read, part inferred):** New session sends `/clear` and Enter in one write (`ClaudeToolbar.svelte`
  `newSession`). In the failing run the frame sampled just before the clear still showed claude's turn running
  (`Pouncing… (5s)` under `777777`), and the frames after it showed a fresh header and an empty prompt with no echo of
  the command. Inferred: a `/clear` typed while the turn is still finishing runs once the turn ends, and the screen
  claude draws then carries no `❯ /clear` line; typed at an idle prompt, the echo shows. The check waited for the echo,
  which is not part of every cleared screen.
- **Fixed:** the check polls the screen until one sample shows claude's session header (`Claude Code`) and its input
  prompt (`❯`) without `777777`; only a live claude that ran the clear draws that, and before the clear the header can
  sit above `777777` only together with it. One run of the spec passed this test (24.4 s); the flake was seen once in
  full runs, so one run does not prove it gone.

## The inspect element e2e afterAll ran past its hook limit while stopping the sidecar

- **Was:** `tests/e2e/inspectElement.spec.js` failed once in a full e2e run on its `afterAll`: `stopSidecar` ran past
  the 60,000 ms hook limit (`debug/dumps/e2e-settings-measure-1-20261220T102056Z.txt`; the log holds no step timings).
- **Cause (read and measured; the stalled step in that run inferred):** `stopSidecar` reads the process table with
  `Get-CimInstance Win32_Process` in a new PowerShell before the kill and on every step of the wait
  (`tests/e2e/sidecar.js`). That read had no bound: `waitForProcessesGone` checked its 30 s deadline only after a read
  returned, and a read stalled before the kill held the kill itself; the `taskkill` run had no bound either. The port
  waits are bounded (10 s per port). MEASURED with a scratch script over the gate sidecar: a read takes 0.78 to 0.82 s
  idle and 4.1 to 4.8 s with all 24 logical processors busy, the tree (`cmd.exe`, `node.exe` ×3, `cmd.exe`) ends by the
  first read after the kill, the ports are free 0 to 1 ms later, and a whole stop takes 1.8 s idle and 9.6 to 10.6 s
  under that load. CPU load alone does not reach 60 s; an unbounded read is the one step that can.
- **Fixed:** each table read is bounded by `PROCESS_READ_MS` (20 s): `readWithin` fails a read still running then, and
  `execFile` ends its PowerShell. An overlong read before the kill is handled as a failed read (the kill runs, then the
  stop throws with the read error as its `cause`); one during the wait fails the wait naming the limit. The
  `taskkill` run is bounded by `KILL_MS` (10 s) and the wait by `PROCESS_END_MS` (60 s). A failed stop reports within
  about 110 s, inside the 120 s hook limit (`playwright.config.mjs`). Tests:
  `tests/unit/e2eSidecarStop.test.js` "rejects when a table read does not finish within its limit" and "kills when the
  table read before the kill stalls, then reports the overlong read" (both time out without the change); one run of the
  spec passed.

## The e2e gate restore left a stored Setting behind

- **Was:** `restoreGateSettings` in `tests/e2e/gates.js` put a gate back with `game.settings.set`, which creates a
  stored Setting document where none existed before the spec opened the gate (MEASURED in a full e2e run:
  `wiretap.allowPackDeletion` logged `added` after `agentTools.spec.js`, `debug/dumps/e2e-settings-measure-1-*.txt`).
  On a world with no stored document for a gate, the first spec that opened it left one behind.
- **Cause (read):** the gate record held only values read through `game.settings.get`, which gives the registered
  default when no document is stored, so the restore could not tell "no stored document" from a stored default.
- **Fixed:** the record also holds `stored`, whether each recorded setting had a stored world Setting document, and the
  restore deletes the stored document of a key that had none, else sets the old value as before. Tests:
  `tests/unit/e2eGateRestore.test.js` (fails without the change), and a full e2e run with the settle restoring and
  failing on any changed setting reported none (`debug/dumps/e2e-registry-full-20261220T110621Z.txt`).

## create_documents refused a Folder into a compendium pack

- **Was:** `create_documents` and the core op `ctx.core.batchDocuments` refused a Folder create into a compendium pack
  with `ARGS_INVALID` "Pack '<id>' holds another class.", although a Foundry pack holds Folders of its own
  (`CompendiumCollection#folders`).
- **Cause (read):** `resolveCreateTarget` in `src/bridge/scripts/writes.js` compared the pack's `documentName` with
  the created class for every class. Foundry's server routes a Folder in a pack to the pack's Folder store
  (`dist/database/backend/server-backend.mjs`) and only requires the Folder's type to be the pack's class
  (`dist/database/documents/folder.mjs` `_preCreate`).
- **Fixed:** `resolveCreateTarget` lets a Folder into any pack, and `refuseFolderTypes` refuses a pack Folder whose type
  is not the pack's class (`ARGS_INVALID` naming both types) after the `PACK_LOCKED` check. Tests:
  `tests/unit/writePackFolder.test.js` (both routes), `tests/e2e/writeTools.spec.js` (a Folder created in a throwaway
  pack and found in `pack.folders`).

## An answer panel integration test assumed the order of two sockets

- **Was:** `tests/integration/claudeRequests.test.js` "the first of two clients answers and both lists empty" failed
  once in a focused run: the hook got the second client's deny instead of the first client's allow.
- **Cause (inferred):** the test sent both answers at once on two separate socket connections, which give no order
  between their messages.
- **Fixed:** the second answer is sent after the first one has been applied, so it names a request the store no longer
  holds; 5 of 5 runs of the file passed.

## batch counted compendium pack operations as applied after a failed batch

- **Was:** after a failed `batch`, an operation on a compendium pack document (or on a document embedded under one) was
  counted as applied even when the server wrote nothing (`tests/unit/writtenOnFailure.test.js` pinned "1 of 2" for a
  true 0), and the GM client kept the dry-run echoes of the failed batch: a pack document the batch deleted stayed gone
  from the pack collection and its index until reload (MEASURED live on Foundry 14.370 with the earlier settle file:
  `debug/dumps/batch-pack-echo-2026-12-20T05-22-56Z.json`, `withoutRepair`, `deletedPackActor` `inCollection: false`,
  `inIndex: false`).
- **Cause (read):** `confirm` in `src/bridge/scripts/writeBatchSettle.js` returned early for any operation with
  `operation.pack`, so pack operations were never checked against the server, and only world ghost creates and phantom
  deletes were repaired.
- **Fixed:** `decideOutcome` tells the server's two outcomes of a failed batch apart (an answer after the failed
  operation proves the validation pass that wrote nothing; otherwise the first answered operation whose write
  `checkWritten` can tell against the server decides all of them), and after a validation pass `repairEcho` puts every
  echoed operation back to the server's state, packs, world updates and embedded documents included, with the pack
  index, the search index, open windows and the viewed scene; an operation whose outcome cannot be told is `unverified`,
  never applied. Tests: `tests/unit/writeBatchPack.test.js`, `tests/unit/writtenOnFailure.test.js`,
  `tests/unit/writeBatchStrict.test.js`, `tests/integration/writeToolsB.test.js`, `tests/e2e/writeTools.spec.js`.

## The measure script did not run under tsx

- **Was:** `npx tsx tests/measure/measureContext.mjs` exited 1 before measuring anything:
  `ERR_MODULE_NOT_FOUND: Cannot find package '~' imported from src/bridge/inspect/cascade.js`. MEASURED.
- **Cause (measured, read):** the harness the script imports reaches client code that imports through the Vite aliases
  `~/` and `$shared/`; vitest and Vite resolve them from `resolve.alias`, Node and tsx do not.
- **Fixed:** the script registers a Node resolve hook (`registerHooks`) built from the aliases of `vite.config.mjs`,
  then imports the harness. `npx tsx tests/measure/measureContext.mjs` exits 0 with 0 hard failures (MEASURED).

## inspect_element named a display: contents ancestor as the clipping box

- **Was:** an element under a `display: contents` ancestor that sets `overflow` was reported `hidden: 'outside parent'`
  while it showed.
- **Cause (read):** `clippingAncestor` (`src/bridge/inspect/elements.js`) tested such an ancestor as a possible
  containing block and clipper, but CSS Display Level 3 gives `display: contents` no box of its own.
- **Fixed:** `clippingAncestor` skips a `display: contents` ancestor both as a containing block and as a clipper. Tests:
  `inspectElements` unit tests.

## inspect_element missed some containing blocks of a fixed or absolute element

- **Was:** an element the browser clips could lack its `outside parent` reason when its containing block came from
  `will-change` naming `translate`, `rotate`, `scale`, `backdrop-filter` or `contain`, or from `container-type`.
- **Cause (read):** `establishesBlock` read `will-change` for `transform`, `perspective` and `filter` only and did not
  read `container-type`. The properties `translate`, `rotate`, `scale`, `backdrop-filter` and `contain` were already
  read.
- **Fixed:** `establishesBlock` matches whole names in `will-change` (CSS Will Change Level 1) and reads
  `container-type` `size` or `inline-size` (CSS Containment Level 3). Tests: `inspectElements` unit tests.

## A Setting create with a stored key added a second copy

- **Was:** `create_documents` (and `batch` creates) with `documentName: 'Setting'` and a `key` that a stored Setting
  already had reported success but changed nothing the game reads. MEASURED on Foundry 14.364.
- **Cause (measured, read):** Foundry has no unique-key check on Setting documents, so a second document with the key
  was created; `WorldSettings#getSetting` returns the first match of `key` and `user`, so the first value stayed.
- **Fixed:** `refuseTakenSettingKeys` (`src/bridge/scripts/writes.js`) refuses, with `ARGS_INVALID` and on a dry run
  too, a key and user that a stored world Setting has or that the call gives twice. Tests: `writeCreate` unit tests.

## A failing spawn assertion printed the test process environment

- **Was:** a failing assertion on the node-pty `spawn` mock in `tests/unit/sidecarPty.test.js` printed the whole spawn
  options object, and with it every environment variable of the test process, into the vitest output.
- **Cause (measured):** `expect(spawn).not.toHaveBeenCalled()` and the other matchers that take the mock print its
  calls when they fail, and the third argument of each call holds `env: process.env`.
- **Fixed:** `sidecarPty` and `terminalPayloads` read spawn calls only through `spawnCalls`
  (`tests/unit/spawnCalls.js`: command, args, cwd, cols, rows) and count them with `spawn.mock.calls.length`.

## A path into one entry of a list erased the other entries

- **Was:** `update_documents` and `batch` with a path such as `system.attack.1.damage` left only that entry in the list,
  and so did `update_matching` and the `values` of `place_tokens` and `edit_tokens`. No error was reported.
- **Cause (measured in Node with Foundry's own code):** Foundry replaces an array whole, and the path went to it as
  given.
- **Fixed:** `foldListPaths` (`src/bridge/scripts/writePaths.js`) turns the path into a write of the whole list with the
  one entry changed. A position the list lacks and the deletion of an entry are `PATH_INVALID`. Tests:
  `writeListPaths` and `placeTokens` unit tests, and `writeTools.spec.js` in a live world.

## A dropped path was reported as changed

- **Was:** a misspelled path was listed in `changed` when another path of the same document was applied.
- **Cause (read):** every path of a document counted as applied once Foundry returned the document.
- **Fixed:** `watchPaths` compares the stored value of each path before and after the write. Tests as above.

## Two conditions that exclude each other in one call reported no failure

- **Was:** when one `edit_tokens` or `place_tokens` call turned on two conditions the game system lets an actor have only
  one of (half and three-quarters cover on dnd5e), the second replaced the first and the result reported no failure.
  READ; not run in a live dnd5e world.
- **Cause (read):** each condition was checked right after its own toggle, before the later one deleted its effect.
- **Fixed:** `createConditionRecord` (`src/bridge/scripts/tokenConditions.js`) keeps what gives each token each condition
  of the call; both tools then fail a token whose condition a later one took away. Tests: `tokenConditions`,
  `editTokens` and `placeTokens` unit tests.

## place_tokens and edit_tokens refused every condition on Pathfinder 2e

- **Was:** any call with `conditions` failed with `OP_FAILED: CONFIG.statusEffects.some is not a function`. Reproduced in
  a live pf2e 8.2.0 world on Foundry 14.370.
- **Cause (read):** pf2e deletes `CONFIG.statusEffects` and puts a plain object keyed by status id in its place;
  Wiretap searched it as an array.
- **Fixed:** `isCondition` (`src/bridge/scripts/tokenConditions.js`) looks the id up by key, which both forms have.
  Test: `tokenConditions` unit test. The same live world then placed a token with a condition.

## edit_tokens could delete a condition without asking when it turned another one on

- **Was:** a game system's `toggleStatusEffect` can delete the conditions a new one excludes (dnd5e's
  `exclusiveGroup`, `dnd5e/module/documents/actor/actor.mjs:3491`), but turning a condition on asked nothing, and the
  write log did not name the deleted effects. READ; not run in a live dnd5e world.
- **Fixed:** `mayReplaceCondition` adds the change need when the game system replaces Foundry's toggle and the actor has
  an effect with another status. `place_tokens` never asks, so it leaves such a condition off a linked token, with a
  failure that names `edit_tokens`, unless the actor's change permission is Always allow. Both tools list the deleted
  effects. Tests: `tokenConditions`, `editTokens` and `placeTokens` unit tests.

## edit_tokens left the second copy of a condition on Pathfinder 2e

- **Was:** pf2e deletes one copy of a condition per toggle, so a condition held twice stayed while `edit_tokens`
  reported it removed.
- **Fixed:** `removeCondition` repeats the toggle until it deletes nothing more. A condition another effect still gives
  the actor is now a failure too, on every game system. Tests: `tokenConditions` and `editTokens` unit tests; in the
  live pf2e world both copies were removed.

## edit_tokens could turn a condition off without the change permission on some game systems

- **Was:** on a game system that keeps conditions as items (Pathfinder 2e), `edit_tokens` looked only at the actor's
  effects, found nothing to delete and asked nothing, so the system deleted the item even under Ask or Always deny. The
  write log did not name the item, and a removal a hook stopped was not reported. READ in pf2e 8.2.0.
- **Fixed:** `mayRemoveCondition` (`src/bridge/scripts/tokenConditions.js`) adds the change need whenever the game
  system replaces Foundry's `toggleStatusEffect`, because what the replacement deletes cannot be read beforehand. Such
  a system (dnd5e and draw-steel too) is therefore asked even when the token does not have the condition.
  `removeCondition` compares the actor's effects and items before and after. Tests: `tokenConditions` and
  `editTokens` unit tests; in a live pf2e 8.2.0 world Always deny refused, Ask opened the window, and Deny kept the
  item.

## An expired approval question stayed on screen in the MCP client

- **Was:** when the first approval question of a session ran out of time or its call was cancelled, the client kept
  showing it.
- **Cause (read):** `Protocol#_oncancel` of `@modelcontextprotocol/sdk` 1.29.0 ignores a cancel notice for request id
  0, and a server's first request has that id.
- **Fixed:** `createApprovalAsk` (`server/approvalElicit.ts`) sends a ping before a session's first question, so no
  question has id 0. Tests: `approvalElicit` unit test and `approvalAsk` integration test, both with the real SDK
  client. Not checked again in Claude Code itself.

## edit_tokens and place_tokens did not report a condition or combatant a module kept from being added

- **Was:** when a module's hook stopped the creation of a condition effect or a combatant, `edit_tokens` counted the
  token in `changed` and `place_tokens` said nothing. When the hook stopped a new scene combat, `sceneCombat` threw a
  `TypeError`.
- **Fixed:** `addToCombat` (`src/bridge/scripts/combat.js`) answers with the tokens Foundry made no combatant for, and
  both tools list those tokens, and the ones whose condition was not added, as `WRITE_NOT_APPLIED` failures
  (`src/bridge/scripts/tokenFailures.js`). `place_tokens` has new `failed` and `failures` fields (owner decision).
  `addCondition` (`src/bridge/scripts/tokenConditions.js`) also looks at the actor's new effects and items, because
  Pathfinder 2e keeps conditions as items and its toggle answers nothing for one it added; the write log now names
  those items. Tests: `placeTokens`, `editTokens`, `sceneCombat` and `tokenConditions` unit tests.

## edit_tokens counted a token as changed when a module stopped its removal

- **Was:** when a module's hook stopped the deletion of a combatant or a condition effect, `edit_tokens` still counted
  the token in `changed`, so the agent was told the removal happened.
- **Fixed:** `editTokens` (`src/bridge/scripts/tokenEdits.js`) compares what Foundry deleted with what it was asked to
  delete; a token with an effect or combatant left over is a `WRITE_NOT_APPLIED` failure. Tests: two cases in
  `tests/unit/editTokens.test.js`.

## Tests that start a process timed out in full `npm test` runs

- **Was:** full runs failed now and then (1 to 8 tests) with time-outs in `terminal.test.js`, `serverModes.test.js`,
  `SuperviseServer.test.js` and the integration `mcp.test.js`; the same files passed alone.
- **Cause (measured 2026-12-12, 24 logical processors):** vitest's default of one worker per processor slows every
  process start. "forwards input to the PTY" took 3,222 and 3,630 ms of its 5,000 ms limit with the default, 1,550 and
  1,103 ms with 12 workers, and under 1,000 ms with 8; `getAncestors` took 6,313 and 5,436 ms, 2,946 and 3,143 ms, and
  2,012 ms. The time-outs themselves did not recur in the measured runs. Inferred: other work on the machine (a Rust
  build was running) used up the margin that was left.
- **Fixed:** `vitest.config.mjs` takes its worker count from the processors that are free when a run starts
  (`scripts/lib/testWorkers.mjs`: half of them, at most a third of all, at least two) and allows a test 20 s. A fixed
  half of all processors was not enough: with other builds running, a test still timed out with 6 workers. `waitForData`
  of `terminal.test.js` had its own 8 s limit, which two tests passed in one full run (a start takes about 1.2 s alone);
  it now waits 18 s. The runs keep their normal priority: at below-normal priority on an overloaded machine a process
  got 0 to 16 ms of processor time in 5 s, against 1,453 to 3,891 ms at normal, and a full run failed with 12 time-outs
  and 7 workers that never started.

## An e2e sidecar was left running after a spec's beforeAll timed out

- **Was:** when a spec's `beforeAll` hook passed Playwright's 60 s hook limit after it had started its e2e sidecar
  (`tests/e2e/gateSidecar.mjs`), the sidecar was left running on ports 31416, 31418 and 31419, and every later spec
  failed with "port 31416 still occupied". The hook's `sidecar = await startGateSidecar()` never assigned the
  sidecar, so the spec's `afterAll` called `stopSidecar` with nothing to stop. One slow spec under CPU load
  (`macroTools.spec.js`, `packTools.spec.js`) turned into 15 more failures. Found by the M24 full e2e run.
- **Fix:** `tests/e2e/sidecar.js` records every launch in `launches` from its start. `stopSidecar` stops every
  recorded sidecar not stopped yet, whatever the spec holds: a spawned child is stopped and its ports awaited, and a
  launch still waiting on a port spawns nothing and rejects with "e2e sidecar: stopped while starting". Playwright
  runs a file's `afterAll` in the same worker after its `beforeAll` fails, so no spec changes. Tests:
  `tests/unit/e2eSidecarStop.test.js` (a stop during a launch's port probe, and before its spawn).

## Hidden characters in agent text were shown as is in the approval window and question

- **Was:** Unicode direction controls (U+202A-202E, U+2066-2069), zero-width characters and other format characters in
  agent text (the reason, document names, scene and pack names, the approval detail) were shown as is in the approval
  window and the MCP approval question, and the line separators became spaces. A right-to-left override can visually
  reorder the text after it, so the GM may read a value other than the one sent. Found by the two-reviewer check of
  the approval detail line.
- **Fix:** one set in `shared/logText.js`, `HIDDEN_CHARACTERS` (every Unicode format character, category Cf, plus
  U+2028 and U+2029), shown as `\uXXXX` escapes by `escapeHidden`. `cleanForApproval` escapes then cleans: names
  (`needOf`), containers (`containerOf`) and the sidecar's copy of an ask (`sanitizeApprovalAsk`) use it; the window
  escapes the reason and the detail; `quote()` of `update_matching` escapes the same set plus DEL and the C1
  controls. `cleanForLog` is unchanged. Tests: `WriteApprovalApp.test.js`, `tests/integration/approvalAsk.test.js`,
  `updateMatching.test.js`.

## The write guard let a data URI that is not base64 past allowFileUpload

- **Was:** `DATA_URI` in `src/bridge/scripts/writeGuard.js` matched only base64 data URIs, so a non-base64
  `data:image/svg+xml,...` source got past the `allowFileUpload` gate in every create and update path. Found by the
  code review of `place_tiles`.
- **Fix:** `DATA_URI` matches every data URI (RFC 2397 `data:[<media type>][;base64],<data>`), any media type,
  base64 or not, any letter case. `urlText` reads each written string as Foundry stores it and a browser reads it:
  `String.prototype.trim` (a string field trims when cleaned), then the URL parser's stripping of leading C0 controls
  and spaces and of every ASCII tab and newline. Tests: `writeCreate.test.js`, `writeUpdate.test.js`,
  `placeTokens.test.js`.

## Other e2e specs drew a scene canvas they do not use

- **Was:** `tests/e2e/resetFog.spec.js`, `tests/e2e/viewScenes.js` (used by `viewScene.spec.js`) and
  `tests/e2e/writeTools.spec.js` created scenes without `active: false`, so Foundry activated the first one and the GM
  page drew its canvas, the same cause as the write approval wait misses.
- **Shown:** under 10x Chrome CPU throttling, the resetFog "Approve this request resets the fog" test missed its
  1,000 ms click wait, and six tests drew a canvas; with the change, 29 of 29 passed with no canvas drawn.
- **Fix:** those scenes are created inactive; `macroTools.spec.js` already was and views its scene on purpose.

## The write approval e2e missed its 1,000 ms waits on scene tests in a full run

- **Was:** `tests/e2e/writeApproval.spec.js` failed 2 of 8 in one full run (`debug/dumps/m23-e2e-3.json`): line 293
  (`.wiretap-approval__count` not found) and line 414 (the Approve click not done) within 1,000 ms. Both tests created
  scenes with no `active` key in a world with no active scene, so Foundry activated the first one
  (`Scene._preCreateOperation`, read: `client/documents/scene.mjs`) and the GM page drew its canvas while the window
  was open; the render loop then held the page's main thread.
- **Shown:** with a Long Tasks observer in the spec, only those two tests ended with a drawn canvas and long tasks
  inside the window's open time. Under 10x CPU throttling (Chrome DevTools `Emulation.setCPUThrottlingRate`) exactly
  those two failed with the same symptoms while the four actor tests passed; unthrottled they passed with draw tasks of
  up to 247 ms, so the full-run miss needs a slower machine.
- **Cause:** the test data, not Wiretap: creating a scene activates it when none is active, as in Foundry's own UI.
- **Fix:** the two tests create their scenes with `active: false`. Under the same 10x throttling both passed in two
  runs with no canvas drawn; the failing order and a full run (123 passed) pass.

## view_scene crashed numbering two placeables of one kind on a level

- **Was:** `viewNumbersOf` (`src/bridge/view/numbers.js`) sorted by `_stats.createdTime`; Foundry v14 walls, tokens,
  tiles and lights have no `_stats` (read: `common/documents/{wall,token,tile,ambient-light}.mjs`), so a level with two
  of one kind failed with `OP_FAILED: Cannot read properties of undefined (reading 'createdTime')`
  (`tests/e2e/viewScene.spec.js:108`).
- **Fix:** numbers follow the scene collection's order, which is creation order (`embedded-collection.mjs` `_set`
  appends). Unit test in `tests/unit/viewNumbers.test.js`.

## replace_document returned no read-back values beside the `_stats` warning

- **Was:** `updateRow` (`src/bridge/scripts/writeAck.js`) filled the `changed` list to the 256-byte row bound without
  counting `warnings` or the read-back values, so a replace of a full read with `paths` was cut and lost `values`
  (`tests/e2e/writeTools.spec.js:656`).
- **Fix:** the row counts its trailing members and a replace row fits its read-back values first. Unit test in
  `tests/unit/writeScripts.test.js`.

## create_documents refused a full export by `_stats` before the ownership gate

- **Was:** create data holding `_stats` was refused with `STATS_READ_ONLY`, so a read document could not be created
  back and the ownership refusal was never reached (`tests/e2e/writeTools.spec.js:1523`).
- **Fix (owner decision, 2026-12-07):** `create_documents` and batch creates drop `_stats` with the warning
  `_stats is read-only: it was dropped from the created data and not written`; the guard then judges the rest. Tests in
  `tests/unit/statsGuard.test.js`.

## The write log e2e check read no uuid from the window text

- **Was:** `tests/e2e/writeLog.spec.js:118` matched a word-bounded uuid regex over the window's `textContent`, which
  joins table cells with no separator, so it found none. The window itself showed the uuid link.
- **Fix:** the test reads the first `.wiretap-write-log__link`.

## A script's create params could mark its data as a Wiretap copy and write `_stats`

- **Was:** `createChecked` in `src/bridge/scripts/writes.js` treated create data as the agent's only when
  `requestData` was undefined, because the `fromUuids` copy of `create_documents` passes `requestData`.
  `ctx.core.createDocuments(params)` passes a script's params through (`bindCore` only adds the approval), so a
  plugin or agent-saved script that set `requestData` skipped both the `_stats` drop and the guard's `_stats`
  refusal, and its `_stats` reached Foundry (found by reading).
- **Shown:** the unit test "drops _stats from a script's ctx.core.createDocuments call that sets requestData, with the
  warning" (`tests/unit/statsGuard.test.js`) failed before the fix: `expected [ '_stats' ] to deeply equal []`.
- **Fix:** `copyDataFromUuids` (`writeCopy.js`) records each data list it returns in a module-private `WeakSet`,
  and `createChecked` passes `agentData: !isBuiltCopy(data)`, so only the list a copy built keeps its `_stats`.
  Batch creates already pass `agentData: true` after the entry spread, and the backup restore calls `prepareCreate`
  itself, so neither changed.

## `SuperviseServer.test.js` "stop() kills the spawned server" fails now and then

- **Was:** 1 of 2 full `npm test` runs on 2026-12-05 (after `56744d7`): `TypeError: Cannot read properties of null
  (reading 'pid')` at `handle.child.pid`, then the same for `exitCode` in `afterEach`. The file alone passed.
- **Cause (MEASURED, 2026-12-05):** `superviseServer` returns `child: null` only when `isPortInUse` reports the port in
  use (READ: `scripts/lib/superviseServer.mjs`). A temporary dump in the three spawning tests recorded the port's
  `netstat -ano` lines whenever no child was spawned; in 15 full `npm test` runs it fired once (run 15, the "stop()"
  test, port 56054) and the only line for the port was `127.0.0.1:56054 127.0.0.1:56054 TIME_WAIT`: the probe socket
  had been given the target port as its own local port and connected to itself (TCP simultaneous open), with no
  listener on the port. That excludes another process taking the released port (no listener existed) and the test's
  unawaited `server.close()` (the test's listener was not the peer). The tests take their port from `listen(0)`, so it
  lies in the dynamic range Windows also assigns to outgoing sockets; Foundry's :30000 is outside it. A standalone
  close-then-probe loop did not reproduce it (0 of 5,000 alone, 0 of 21,000 beside a full run).
- **Fix:** `isPortInUse` counts a connection whose local and remote address and port are equal as a free port. The new
  test "isPortInUse reads a probe that connected to itself as a free port" pins the probe's local port to the target
  port (a spy on `net.connect` that calls the real connect), which makes the self-connection happen every time; it
  failed before the fix (`expected true to be false`).
- **Measured after the fix:** 13 of 13 full `npm test` runs passed (3854 passed, 3 skipped each). Inferred: at the
  measured rate of 1 in 15 runs, 13 clean runs alone would not prove the fix (about 0.41 chance of 13 clean runs
  without it); the deterministic test is the proof of the cause.

## A GM login after an agent spec waits for a join page user list that never appears

- **Was:** in the spec right after an agent spec's `afterAll` (`agentRestart.spec.js` or `agentRunner.spec.js`), a
  GM `login` (`tests/e2e/fixtures.js`) waited at `select[name="userId"]` until the hook or test limit. Seen in 3 of
  3 full `npx playwright test` runs (2 at `89dd74e`, 1 at `13d36d8`); 0 of 8 runs of the agent specs in smaller
  sets (alone, the three agent specs, or after `addonSkills.spec.js`).
- **Cause (MEASURED, 2026-12-05, a temporary join-page trace of every `login`: WebSocket frames, page errors, console;
  a temporary `stopSidecar` trace: the sidecar's process tree, `taskkill` output and the agent's Chrome processes):**
  the stalled page received its join data at once, then threw `TypeError: Cannot set properties of undefined
  (setting 'active')` and drew no user list. Foundry's `getJoinData` sends `activeUsers`, the ids of
  `game.activity.users`, which keeps a user until that user's last socket closes; the join page's
  `Users#_initialize` sets `this.get(id).active = true` for each id, so an id with no User throws (READ: Foundry 14
  `dist/server/views/join.mjs`, `dist/components/activity.mjs`, `public/scripts/foundry.mjs`). The agent specs'
  teardown stops the agent sidecar with `taskkill /T /F`, which returns while the agent's Chrome processes still
  exist (5 of 6 agent sidecar stops: still listed when `stopSidecar` returned, though `taskkill` reported them
  terminated; gone 3.2 to 26.3 s later in 4, not seen gone within the probe in 1), then deletes the agent user.
  In the failing run the agent user was deleted at 06:53:35.747 and the agent's socket closed at 06:53:37.496 (the
  `userActivity` `active: false` broadcast the stalled page received); the stalled page read its join data at
  06:53:36.739, between the two. A throwaway spec that made the server hold activity for a missing user id
  (`userActivity` for `MOCKMISSING00001`) gave a join page with 0 options and the same `TypeError`. What the
  measurements ruled out: Foundry not answering the join data request (it answered in 1 ms); the restarted Foundry as
  a cause (the agent's Chrome outlived the stop in a run of `agentRunner.spec.js` alone, with no restart); load from
  another Playwright run as a requirement (the deleted-but-connected id alone reproduces the throw); a change between
  `47c9521` and `89dd74e` (that diff is docs, `endProcessTree` with the same `taskkill` call, and its unit test).
  Deleting the agent user while its browser was live did not stall the next join page: Foundry's client logs out when
  its own user is deleted, which closes the socket.
- **Fix:** `stopSidecar` (`tests/e2e/sidecar.js`, through `killAndAwaitTree`) reads the sidecar's process tree before
  `taskkill` (each process an id plus creation time) and waits in Node, up to 60 s, until none of them runs, throwing
  with the name and id of each one still alive. The agent sidecar first gets 30 s (`SELF_CLOSE_MS`) to close itself and
  is killed only when it does not. A sidecar that has already exited is neither killed nor awaited (its id may belong to
  another program by then); a failed table read still lets the kill run and is reported after it, and a failed stop
  after a failed launch rides along as the launch error's `cause`. Both agent specs' `afterAll` then restore the gate
  settings, and only then run `waitForAgentLogout(page, userId)` (`tests/e2e/agentUser.js`, an in-page check of at most
  1000 ms that Foundry no longer counts the agent user active) right before the settle deletes the user; a failed check
  skips the deletion but never the settings restore, and a failed restore is thrown after the settle (with a later
  failure, both in one `AggregateError`). `tests/unit/e2eSidecarStop.test.js` covers the tree, the wait, the exited
  child and the failed read on synthetic process tables; `tests/unit/e2eAgentLogout.test.js` runs the page predicate
  against a stubbed `game`, so a wrong condition fails it (checked by mutating it two ways). Measured over 3 runs of the
  three agent specs: 6 agent sidecar stops waited 1.3 to 8.1 s in Node after `taskkill`, and the GM page then saw the
  agent user inactive at its first look in 6 of 6 (7 to 30 ms). After the fix: 2 full `npx playwright test` runs in a
  row, 107 passed and 1 skipped each.

## A closed GM tab stays a human endpoint for about 45 s

- **Was:** when a GM's Foundry page closed, navigated away or its browser closed, the sidecar sometimes kept that GM's
  socket, and so its human endpoint, until the Socket.IO ping timeout (pingInterval 25 s plus pingTimeout 20 s), and
  calls could route to the dead human endpoint instead of the agent.
- **Cause (MEASURED, 2026-12-05, throwaway e2e diagnostic: an instrumented sidecar logging each socket's Engine.IO
  transport, upgrade and close reason, plus `Get-NetTCPConnection` on both ends):** the client
  (`TerminalConnection.connect`) used Socket.IO's default transports, so every connection started as HTTP long-polling
  and upgraded to WebSocket a few tens of milliseconds later. A long-polling socket has no request open between polls
  or while it upgrades, so a page that closes in that window sends the sidecar nothing: its TCP connections were gone
  on both ends, yet the sidecar's socket stayed until `ping timeout`. Closing a page right after it connected: 6 of 8
  sockets were still `polling` and each was dropped only after 45.1 to 45.5 s (`ping timeout`); the 2 that had
  upgraded were dropped at once (`transport close`). Closing pages whose socket had upgraded (page close, context
  close, `about:blank`, browser close; with and without the agent runner): 16 of 16 dropped at once, `transport
  close`, within 5 to 1,043 ms. What told the explanations apart: the transport at the moment of the close, not the way
  the page closed and not the agent.
- **Fix:** `TerminalConnection.connect` opens its socket with `transports: ['websocket']`, so the connection is a
  WebSocket from the first packet and its TCP close always reaches the sidecar. After the fix the same early-close
  diagnostic dropped 8 of 8 at once (`transport close`, 5 to 31 ms).
  `tests/integration/terminalConnectionDrop.test.js` cuts a real client's connections right after it connects and
  needs the sidecar to drop it within 1,000 ms; `tests/e2e/agentRunner.spec.js` closes its GM pages and polls until
  the GM has no human endpoint.

## E2E setup fails on the join screen after the e2e Foundry moved to 14.370

- **Was:** `npx playwright test` failed in the global setup at `login` (`tests/e2e/fixtures.js`): `page.selectOption`
  timed out at 30000 ms waiting for `select[name="userid"]` on `/join`. Two causes, MEASURED with a headless probe
  of `/join` and the server log:
  1. The 14.370 server did not auto-launch the `test-titan` world (log: `The requested World "test-titan" is not
     available to auto-launch`), so `/join` showed "There is currently no active game session". 14.370's
     `World#canAutoLaunch` (`dist/packages/world.mjs`) is false when the world's `compatibility.verified` is older
     than the running build; `world.json` of `test-titan` said `14.364`.
  2. With the world launched, the 14.370 join form names its user select `userId` (14.364: `userid`), and
     `dist/sessions.mjs` `authenticateUser` reads `userId` from the `POST /join` body.
- **Fix:** (1) `compatibility.verified` of `worlds/test-titan/world.json` set to `14.370` (the world data is outside
  this repository and shared with the titan project; a Foundry upgrade needs this once per world, and Foundry
  migrated the world to 14.370 on that launch); (2) `login` waits for `select[name="userId"]`, and PLAN.md names the
  `POST /join` field `userId`. The full e2e suite then passed on 14.370 (103 passed, 1 skipped).

## Placeable writes fail during the GM client's first canvas draw on Foundry 14.364

- **Was:** updating or deleting a placeable (wall, light, tile) while the GM client draws its first canvas of the
  session failed with `OP_FAILED: Cannot read properties of undefined (reading 'OBJECTS')`. The fault is in Foundry
  14.364: `RenderFlags#set` and `RenderFlags#clear` (`client/canvas/interaction/render-flags.mjs:99` and `:70` of the
  14.364 install the e2e server runs) read `canvas.pendingRenderFlags[this.priority]`, which exists only after the
  first `Canvas#draw` activates the ticker. MEASURED on the e2e world: a direct `scene.deleteEmbeddedDocuments('Wall',
  ids)`, `wall.delete()` and wall or light updates throw the same error during the first draw, with no Wiretap code on
  the stack; once `canvas.ready` is true the same `delete_documents` call succeeds; a wall delete on a scene that is
  not viewed succeeds.
- **Resolution (2026-12-03, dispatcher under the owner's delegated authority):** an upstream Foundry defect, already
  fixed in Foundry 14.370 (the same lines read `canvas.pendingRenderFlags?.[...]`). No Wiretap change: a Wiretap-side
  wait or refusal would be a workaround around a Foundry bug. README "Known limits" states it. The shared e2e
  Foundry install (also used by the titan project) is now 14.370.

## E2E build wrote into the repo root and accumulated stale hashed chunks

- **Was:** `tests/e2e/global-setup.js` runs `npm run build:e2e` (`vite build --mode e2e`); `vite.config.mjs` set
  `build.outDir` to the repo root with `emptyOutDir: false`, and the e2e build code-splits the gated probe import into
  `[name]-[hash].js` chunks. Measured on 2026-10-11 and again on 2026-10-13 before the fix: the root held
  `TerminalConnection.svelte-BqIjz3bZ.js`, `TerminalConnection.svelte-mN39lUcZ.js`, `registerProbe-B0zWb1xU.js`,
  `registerProbe-gFiVeMjW.js` (each with a `.js.map`) from different builds, next to the shipping `index.js`,
  `index.js.map` and `style.css`. Every build with new content added files and nothing removed the old ones.
- **Fix:** (1) `build.outDir` is `dist/` for the production and the e2e build (`scripts/lib/buildOutput.mjs`, used by
  `vite.config.mjs`), `emptyOutDir` stays false so Vite deletes nothing; (2) `module.json` `esmodules` and `styles`
  are `dist/index.js` and `dist/style.css` (Foundry loads them relative to the module root); `lang/` and the other
  static paths stay where they were; (3) the e2e build emits hash-free names (`[name].js`, `[name][extname]`) so each
  build overwrites the previous one; the production build keeps the bundler's default naming and has no dynamic import,
  so it emits only `index.js`, `index.js.map` and `style.css`; (4) `scripts/check-module-build.mjs`
  (`npm run check:build`, run by the e2e global setup after the build) fails when a file `module.json` names does not
  exist; `tests/unit/buildOutput.test.js` asserts the output directory, the hash-free e2e names, the production
  naming, the manifest paths and the check itself.
- **Measured after the fix (2026-10-13):** `npm run build` wrote `dist/index.js`, `dist/index.js.map`, `dist/style.css`
  only. Two consecutive `npm run build:e2e` runs left the same seven files in `dist/` (`index.js`, `style.css`,
  `TerminalConnection.svelte.js`, `registerProbe.js` and their maps) with no hashed name, and the root listing did not
  change. `npm run test:e2e` (headless, Foundry started by the harness) passed 14 of 14 loading the module from `dist/`.
- **Recycled with `trash` afterwards (2026-10-13), no longer in the root:** `index.js`, `index.js.map`,
  `style.css`, `TerminalConnection.svelte-BqIjz3bZ.js(.map)`, `TerminalConnection.svelte-mN39lUcZ.js(.map)`,
  `registerProbe-B0zWb1xU.js(.map)` and `registerProbe-gFiVeMjW.js(.map)` in the repo root. They were no longer loaded (the manifest points at `dist/`); their `.gitignore` and eslint ignore lines were removed once they were gone.
- **Release check:** `npm run check:release` fails while `dist/` holds anything but `index.js`, `index.js.map` and
  `style.css`; packaging runs `npm run build` and then `npm run check:release`, after the e2e leftovers are recycled.
- **Owner decision:** `.claude/CLAUDE.md` says test and e2e code builds to `test/build/` and stale built files are
  deleted after every build. The e2e bundle now shares `dist/` with the shipping build because Foundry loads the module
  from the paths in `module.json`, so `test/build/` cannot be the e2e output directory without a second manifest, and
  hash-free names replace "delete stale files" (nothing here deletes). The rule text needs rewording by the owner. A
  production build after an e2e build leaves the e2e-only `registerProbe.js` chunk in `dist/`; the production
  `index.js` does not import it (dead-code eliminated).

## `npm run foundry:start` did not stop Foundry when the invoking process was stopped

- **Was:** the supervisor (`scripts/e2e-foundry-server.mjs`) watched the nearest non-shell ancestor (`pickWatchPid`).
  Under `npm run foundry:start` that is npm's own `node.exe`, which waits for the supervisor and survives a killed
  invoker, so the watch never fired.
- **Measured (2026-10-11):** the chain is supervisor <- `cmd.exe /d /s /c node ...` <- npm `node.exe npm-cli.js` <- outer
  `cmd.exe` (or harness shell) <- invoker. After killing only the outer `cmd`, npm node, the supervisor and Foundry were
  all still alive and :30000 still listened.
- **Fix:** `package.json` `foundry:start` passes `--standalone`. In that mode the launcher watches
  `pickStandaloneWatchPid(ancestors, viaNpm)` (`scripts/lib/superviseServer.mjs`): skip leading shells, skip the npm
  wrapper when `npm_execpath` is set, take the next ancestor (shells included); without npm the nearest ancestor;
  `process.ppid` when the chain is exhausted. Playwright's `webServer` command is unchanged and still uses
  `pickWatchPid`.
- **Measured after the fix:** `tests/unit/SuperviseServer.test.js` `pickStandaloneWatchPid` tests (5) failed before the
  implementation (4 failed, 8 passed in the file; the `pickWatchPid` regression test passed already) and pass after
  (12 of 12); changing the wrapper skip (`wrapperIndex + 1` to `wrapperIndex`) fails 3 of them.
- **Measured (2026-10-11):** launched `cmd /c npm run foundry:start`, waited for :30000, then killed only the outer
  `cmd`. All five processes in the chain (outer cmd, npm node, shim cmd, supervisor, Foundry) exited within 5 s and
  :30000 stopped listening. Before the fix the same test left npm node, supervisor and Foundry running.

## Terminal socket handlers did not validate payloads

- **Was:** `server/terminal.ts` read `payload.data`, `payload.cols` and `payload.rows` from untrusted `TERMINAL_INPUT`,
  `TERMINAL_RESIZE` and `TERMINAL_LAUNCH` events without validation. Reading a property of an `undefined` payload throws
  inside a Socket.IO listener (inferred, not run against a live process, to terminate the sidecar), and a non-numeric
  size reached node-pty and the stored `size`.
- **Fix:** a payload that is not an object, input whose `data` is not a string, and a `cols` or `rows` that is not an
  integer within 1..`MAX_TERMINAL_DIMENSION` (1000) are ignored with one fixed `console.warn` line; a launch with an
  invalid size spawns nothing; an absent launch `cols`/`rows` keeps the stored size (default 80x24). Input `data` has no
  length cap: Socket.IO's `maxHttpBufferSize` (not overridden in `server/`; its default is inferred to be 1 MB) already
  bounds one event.
- **Measured:** `tests/unit/terminalPayloads.test.js` failed 48 of 50 tests before the fix (the 2 valid-input tests
  passed) and passes 50 of 50 after; removing the upper-bound check fails 4 of them (sizes 1001 and 1e9 for resize and
  launch).

## Sidecar Socket.IO server was not bound to loopback

- **Was:** `server/server.ts` passed no host to `new Server(port, { cors })`, so Node bound all interfaces; the
  unauthenticated terminal launch and bridge `isGM` identify events were reachable from the network.
- **Measured before the fix:** `server.io.httpServer.address()` returned `{ address: '::', family: 'IPv6' }`, and a TCP
  connection to this machine's non-loopback IPv4 address on the Socket.IO port was accepted
  (`tests/integration/serverModes.test.js`, both assertions failed).
- **Fix:** `createWiretapServer` creates an `http.Server`, calls `listen(port, '127.0.0.1')` and attaches Socket.IO to
  it; the bind address is not configurable.
- **Measured after the fix:** `address()` returns `{ address: '127.0.0.1', family: 'IPv4' }`; a loopback connection and
  a socket.io client connect; a connection to the non-loopback IPv4 address is refused (the test skips on a machine
  without one); `dispose()` stops the HTTP server and releases the port.

## `create_pack` accepted a name that differs from a world pack's only in case

- **Was:** `src/bridge/scripts/createPack.js` checked a collision with `game.packs.has('world.<name>')`, the same
  case-sensitive test the Foundry server makes. The server stores a world pack in the folder `packs/<name>`, and
  folder names ignore case on Windows, so `create_pack` with `name: "Monsters"` beside an existing `world.monsters`
  passed the check and would point the new pack at the existing pack's folder. Found and fixed before the live e2e run.
- **Fix:** the handler compares the new id with every key of `game.packs` in lowercase and refuses a match with
  `ARGS_INVALID` naming the existing pack id, on a real run and a dry run (`b41ab2e`).
- **Verified:** `tests/unit/createPack.test.js` "refuses a name that equals a world pack name when case is ignored, on
  a real run and on a dry run" asserts `ARGS_INVALID` with "already exists" for `name: "Foo"` beside `world.foo`, and
  that `createCompendium` is not called.

## `mcpConfigFile.test.js` failed when a process id was reused

- **Was:** `tests/unit/mcpConfigFile.test.js` `freshRoot(name)` named roots `test/tmp/mcpConfigFile/<pid>-<counter>`. One
  full `npm test` run (2026-10-11) failed 7 tests on the "scratch root must not exist yet" assertion while the file
  passed alone and in the next two full runs; `test/tmp/mcpConfigFile/` held 121 leftover directories that the
  no-deletion rule forbids removing, so a reused pid plus counter collided with an older run's directory.
- **Fix:** roots are now `<timestamp>-<pid>-<counter>`; the timestamp is taken once when the test module loads.
- **Measured after the fix:** three consecutive runs of the file passed (8 passed, 1 skipped on Windows), and the new
  directories have the `<13-digit timestamp>-<pid>-<counter>` form. The collision itself depends on pid reuse and was
  not reproduced on demand, so the fix is verified by construction, not by reproducing the failure.

## An Adventure with an empty `macros` set needed `allowMacroExecution`

- **Was:** `guardWrite` asked for `allowMacroExecution` on any Adventure create whose data held a `macros` key, even
  an empty one: `writesField` of `src/bridge/scripts/writeGuard.js` tested only that the key exists, so `macros: []`
  counted as writing macro code. Foundry defaults the set to `[]` (`common/data/fields.mjs` 2289-2297, 2329-2333;
  READ), so an Adventure's `toObject()` always holds the key (INFERRED, not measured live) and every `fromUuids` copy
  of an Adventure, and any `data` create that included `macros: []`, was refused while the gate was closed. Found in
  M15a.
- **Fix:** `writesAdventureMacros` in `writeGuard.js` counts a `macros` key only when its value, an update operator
  unwrapped, is not an empty array; a dotted key into the set and a deletion still count. An Adventure whose `macros`
  hold a macro, by create, update `set` or update `replace`, is still refused while the gate is closed.
- **Verified:** `tests/unit/macroCommandGate.test.js` "create of an Adventure whose macros list is empty needs no
  macro gate", "update of an Adventure's macros to an empty list with op set / replace needs no macro gate" and
  "update of an Adventure's macros with op replace and a macro is denied while the gate is closed";
  `tests/unit/writeCopyCreate.test.js` "copies an Adventure whose macros set is empty with every gate but the
  compendium gate closed". Before the fix every case but the denial failed with `Gate allowMacroExecution is closed`.

## `create_documents` rows came back out of input order

- **Was:** a `parentUuid` copy of `fromUuids: [A, B]` acked rows `[B, A]` in one of two live runs of
  `tests/e2e/copyTools.spec.js` (MEASURED; the other run gave `[A, B]`). `runCreate` of `src/bridge/scripts/writes.js`
  mapped the documents in the order Foundry answered, while its JSDoc promised data order. READ in the 14.364 tree:
  the client keeps the server's order (`client/data/client-backend.mjs` 53-65 and 158-169); the server's
  `_createDocuments` (`dist/database/backend/server-backend.mjs`, minified, offsets 4537-6250) builds each document
  inside `Promise.all(data.map(async ...))` and pushes it only after `await createNewId()`, a database lookup
  (`sublevel-database.mjs`, offset 203: `randomID(16)` until `!await this.has(id)`), so documents whose ids the server
  generates come back in the order those lookups finish. With `keepId` and an `_id` there is no await before the push.
  World, embedded and pack creates take that path (`common/abstract/document.mjs` 606-610 and 863-869 send all three
  to `DatabaseBackend#create`), for `data` and `fromUuids` alike; idempotent creates and the backup restore, which send
  ids under `keepId`, were not affected (INFERRED from the same code).
- **Fix:** `runCreate` sends every document with an id under `keepId: true`: the kept `_id` when the call has `keepId`,
  else a fresh `foundry.utils.randomID()` in place of any `_id` the data holds (the server ignores that `_id` without
  `keepId`, so the caller-facing meaning of `keepId` is unchanged). It then matches the created documents to the data
  by id, so row i is data i whatever order Foundry answers in. `refuseTakenIds` and the ack shape are unchanged.
- **Verified:** `tests/unit/writeCreate.test.js` "createDocuments: rows follow the order of the data" (world,
  embedded, pack and keepId creates with `world.createOrder.reverse`, which makes the mocked server answer in reverse,
  and a data `_id` replaced without keepId). Before the fix all five failed (the order cases with
  `[ 'MOCK_2', 'MOCK_1', 'MOCK_0' ]`); after it they pass. On the live world (MEASURED, three runs of
  `tests/e2e/copyTools.spec.js` after the fix, 2 passed each) the `parentUuid` copy's rows followed `fromUuids` every
  time.

## The copy header described a create's ownership wrongly

- **Was:** the header of `src/bridge/scripts/writeCopy.js` said a create whose data holds no `ownership` gets only the
  schema initial `{ default: NONE }`, and that a copy differs there from Foundry's world import, which grants the
  importing user OWNER; `references/copies.md` of the `wiretap-writes` skill did not say what that ownership is. On the
  live titan world (14.364) a world Item the GM created from data with no `ownership`, and a world copy made by
  `fromUuids` from a pack document, both store `{ default: 0, <GM user id>: 3 }` (MEASURED by
  `tests/e2e/copyTools.spec.js`, its log lines). READ: the Foundry server's `_preCreate`
  (`dist/database/backend/server-document.mjs`, minified, offset 16411) sets `ownership.<creating user id>` to OWNER
  when the document has an `ownership` value that does not name the user. The copy carries no `ownership` key, so it
  gets what a plain create gets and no gate was affected; only the text was wrong.
- **Fix:** the `writeCopy.js` header states the server's OWNER grant with that citation and that a copy, like a plain
  create, ends up with the ownership Foundry's world import grants; `references/copies.md` states the stored value,
  measured and read. No code changed. Embedded copies' stored ownership is not measured (Inferred: the server runs the
  same `_preCreate` for them).

## batch created rows did not follow the entries

- **Was:** `batch` sent its creates without ids (`keepId` false) and listed the `created` rows in the order Foundry
  answered each create operation (`acknowledge` in `src/bridge/scripts/writeBatch.js` mapped
  `states[index].documents`). READ in the 14.364 tree (`dist/database/backend/server-backend.mjs`, minified): the
  batch handler runs each operation through `modifyDocument`, which reaches `_createDocuments`, and that answers
  documents whose ids the server generates in the order its `createNewId` lookups finish. On top of that,
  `groupCreates` (`src/bridge/scripts/batch.js`) merges the entries into one create per class and parent in first-use
  order, so `[Actor A, Item B, Actor C]` came back `A, C, B`. Found in M15a; not measured live.
- **Fix:** `buildOperations` sends every created document with an id from `createId` (`writeArgs.js`) under
  `keepId: true`, as `runCreate` does, and `acknowledge` matches each group's answer by id, so each group's rows follow
  its data. `groupCreates` also returns `rowOrder`, the place of each entry's row among the group-by-group rows, and
  `batchHandler` puts the `created` rows back in entry order, dry run included. The grouping, the operations sent
  (beyond the ids and `keepId`) and the row shape are unchanged; updated rows stay one per uuid in first-patch order
  and deleted rows in the order given.
- **Verified:** `tests/unit/writeBatch.test.js` "batch: created rows follow the order of the entries", with
  `world.createOrder.reverse` (the mocked `modifyBatch` now answers creates in reverse too): one group of three creates
  and the mixed `[Actor A, Item B, Actor C]` through `batchHandler` (dry run and real). Before the fix both failed
  (`[ 'MOCK_2', 'MOCK_1', 'MOCK_0' ]` and `[ 'MOCK_A', 'MOCK_C', 'MOCK_B' ]`); after it they pass. Not re-measured on
  the live world here.

## contextBudget.test.js timed out inside a default-worker npm test

- **Was:** a default-worker `npm test` failed now and then in `tests/unit/contextBudget.test.js` with "Test timed out
  in 5000ms" and passed on a rerun; the file passed alone. Captured in `debug/dumps/m15a-npmtest-1.txt` for "accepts a
  skills directory whose tool mentions all exist and none when the directory is absent"; reproduced once more, in a
  full run that also timed out "keeps the listed production tools and their fixtures inside every budget". Found in
  M15a.
- **Cause (MEASURED with vitest JSON durations and per-phase timing written to `debug/dumps/`):** every report of
  `collectReport` ran every fixture of every tool, and the `list_backups` fixture
  (`tests/unit/contextBudgetHarness.js`) made 50 real backups (an MCP call, two Socket.IO pieces and a file write
  each) and then read 50 headers. One report took 0.24 to 0.42 s alone and 0.9 to 4.5 s in a full run; the 50-backup
  fixture was 72 to 74% of the fixture time of the file's reports, alone and in full runs. In a full run, steps that touch the disk slowed far more than plain tool calls: a
  backup's median went from 2.5 to 24 ms and the 50-header list call from 35 ms to 2.7 s, while a plain tool call's
  median went from 1.5 to 2.0 ms. The skills test runs two reports, and the file's first tests run while the other
  workers are busiest, so they reached 3.2 to 4.8 s. Excluded: harness start, including the port reservation (31 to
  602 ms per start), the skills directory read (0.2 to 91 ms), timers and the tool-list debounce (none on the report
  path; `nextToolListChange` is not used by the failing test), and the plain tool calls through the fake GM (1.5 to
  2.0 ms median). Unverified: why disk steps slow so much (real-time antivirus scanning is on for this machine; its
  exclusions were not readable).
- **Fix:** the `list_backups` fixture makes 17 backups, one more than the 16 rows that fit in
  `BACKUP_LIST_MAX_BYTES`, and fails unless the listing is cut. The result is the same 1,971 bytes it was with 50.
  `collectReport` takes `runFixtures` (true, false, or the names of the tools whose fixtures run). The test file's
  `reportWith` and `reportOn` run none unless asked: the production-budget test runs all, and the four registry tests
  and "fails a fixture result over its budget" run only their own tools. The production-budget test, the one test that
  runs every fixture (40 tool calls, 20 backup files written and 18 headers read), has a 10 s limit, with the
  measured 1.7 to 4.2 s full-run time in a comment.
- **Verified:** a new test, "checks that every tool has a fixture without running any when fixtures are not run",
  failed before `runFixtures` existed and passes now. After the fix the file takes 2.3 s alone and 10.0 to 11.6 s in a
  full run (it took 21 to 23 s before). The skills test takes 0.6 s or less in a full run. Three default-worker
  `npm test` runs passed: 2956 passed and 2 skipped in each (`debug/dumps/flaky-ctx-npmtest-{1,2,3}.txt`).

## searchDocuments.test.js scan-cap test timed out inside a default-worker npm test

- **Was:** a default-worker `npm test` failed in `tests/unit/searchDocuments.test.js` ("search_documents work bounds >
  stops after the scan cap, reports cut and scanned, and a cursor resumes to cover every document") with "Test timed
  out in 5000ms" in 2 of 5 full runs (`debug/dumps/m15a-npmtest-2..6.txt`). Found in M15a.
- **Cause (MEASURED with vitest JSON durations and temporary timing written to `debug/dumps/`):** needless work in
  the test. It built 4,500 actors and drained them 80 rows a call: 57 calls, each of which orders the whole
  collection with a yield every 25 documents, 13,790 yields in all. The test took 306 to 1,168 ms alone and 2,165 to
  5,198 ms in six full runs, the same on `main` (743, 306, 341 ms alone; 5,198 failed, 4,380 and 3,701 ms in full runs)
  as on this branch (1,168, 336, 310 ms; 2,165, 3,624 and 4,116 ms), so the M15a content version is not the cost:
  `search.js` and `searchDocuments.js` are unchanged since `main` and call neither `shape.compact` nor
  `contentVersion`. In full runs the same drain took 2.0 to 3.0 s, against 0.25 s alone.
- **Fix:** the test holds `SEARCH_SCAN_MAX` + `SEARCH_MAX_LIMIT` actors (2,100: one page more than the scan cap, the
  least that makes the first call stop at the cap) and drains them at `SEARCH_MAX_LIMIT` rows a call: 21 calls and
  2,684 yields. Its assertions are unchanged. The drain takes 0.05 s alone and 0.49 to 0.51 s in full runs; the test
  takes 86 ms alone. In the same work, two backup tests measured near their limits got a limit with the measured
  reason in a comment: "stops reading headers after 1000" (`tests/unit/backups.test.js`, 11 to 31 s in full runs, one
  on `main` failed at 31 s against its 30 s limit; now 60 s) and "refuses more than 10000 documents and more than 64000000
  bytes" (`tests/unit/exportBackup.test.js`, up to 5.1 s in a full run; now 15 s). Their fixtures are the least
  that reach each cap.
- **Verified:** three default-worker `npm test` runs passed: 2956 passed and 2 skipped in each
  (`debug/dumps/flaky-search-npmtest-{1,2,3}.txt`).

## A keyed keepId retry of create_documents was refused as an overwrite

- **Was:** a `create_documents` retry with `keepId: true`, an explicit `_id` (in `data`, or the kept source id of a
  `fromUuids` copy) and the same `idempotencyKey` was refused with `ARGS_INVALID` "keepId: <Class> '<id>' already
  exists and would be overwritten" instead of replaying the first call's rows, as the tool description and the skill
  say repeats do. MEASURED with `npx vitest run tests/unit/writeKeepId.test.js tests/unit/writeCopyCreate.test.js -t
  "replays a keyed keepId"`: both second calls threw that `ARGS_INVALID` from `refuseTakenIds` (world Actor
  `MOCKFREEID000003`; embedded Item `MOCKITEM00000002` copied under another actor). Found in M15a.
- **Cause:** `prepareCreate` (`src/bridge/scripts/writes.js`) ran `refuseTakenIds` before `applyIdempotency` looked
  the key up, so the documents the first call created made the retry look like an overwrite.
- **Fix:** `refuseTakenIds` runs after the key lookup. A keyed retry whose key and request hash match stored records
  returns the replay first; a call with no matching record (no key, or a key with no record yet) still meets
  `refuseTakenIds` before any write. `refuseUnsafeData`, target resolution and the first `guardWrite` still run before
  the lookup. The record, the hash and the ack are unchanged.
- **Verified:** the two tests "replays a keyed keepId retry whose ids the first call took, and writes once"
  (`tests/unit/writeKeepId.test.js`) and "replays a keyed keepId copy retry whose kept source id the first call took
  under the parent" (`tests/unit/writeCopyCreate.test.js`) failed before the fix and pass now; "refuses on a dry run
  too, and under an idempotency key" (a taken id with a key and no record) still passes. `npm test`: 133 files, 2958
  passed and 2 skipped.

## `get_document` with `ifModifiedSince` missed embedded changes

- **Was:** `get_document` with `ifModifiedSince` returned `{unchanged:true}` for a parent document whose embedded
  document had changed, and the compact view's `modified` field had the same blind spot. `getDocument.js` compared only
  the parent's `_stats.modifiedTime`, and Foundry 14.364 leaves that stamp unchanged when an embedded Item is updated
  (MEASURED on the live titan world: actor `before` = `after` = 1795310889255, item 1795310889307). Found before M15a;
  fixed in M15a.
- **Measured in M15a:** `tests/e2e/readTools.spec.js` records whether the parent's `_stats.modifiedTime` moves for an
  embedded Item update, an embedded ActiveEffect create and the delete of that ActiveEffect; on the live world it moved
  for none of the three (`{"update":false,"create":false,"delete":false}`, the same in two runs). A timestamp check
  cannot see any embedded change, and a delete leaves no timestamp behind at all.
- **Fix:** `ifModifiedSince` and `modified` are gone. `get_document` computes a content `version` (`contentVersion` of
  `src/bridge/scripts/contentHash.js`: cyrb53 over the export with every object's keys sorted, 14 hex digits) of the
  whole export the read returns, embedded collections and `_stats` included and redacted values excluded; the compact,
  `paths` and `fields` results carry it, and `ifChanged` equal to it returns `{unchanged:true}`.
- **Verified:** `tests/unit/getDocument.test.js` "changes the version when an embedded item is updated, created or
  deleted" and the rest of its `get_document version and ifChanged` block; `tests/e2e/readTools.spec.js` "ifChanged on
  a parent sees an embedded update, an embedded create and an embedded delete" (6 passed on the live world), where each
  step's control read with the old version answers `{unchanged:true}` before the change and not after it.

## `getAncestors` test timed out in full `npm test` runs

- **Was:** `tests/unit/SuperviseServer.test.js` "process helpers > getAncestors starts with the real parent process"
  passed alone but went past the default 5,000 ms limit in default-worker `npm test` runs: twice in M15a (5,622 ms at
  the M15a close, `debug/dumps/m15a-close-npmtest.txt`) and once more while it was being measured (5,414 ms,
  `debug/dumps/flaky-supervise-default-1.txt`).
- **Cause (measured):** CPU contention slowing the start of a real PowerShell. `getAncestors`
  (`scripts/lib/superviseServer.mjs:132-174`) runs one `powershell -NoProfile -NonInteractive -Command` through
  `execFileSync`, with two `Get-CimInstance Win32_Process` queries for one level, and has no wait or retry. With nothing
  else running the call took 0.8 to 1.5 s (an empty PowerShell 0.3 to 0.65 s, the first query 0.42 to 0.54 s, the
  second 0.22 to 0.30 s). Under CPU load alone (48 busy loops on 24 logical CPUs, no file activity) it took 1.4 to
  5.8 s, while the two queries stayed at 0.2 to 0.8 s: the PowerShell start grows, not the queries. A default run uses
  23 workers (vitest `availableParallelism() - 1`) and kept the CPU at 87 to 96 % on average, on a machine where other
  processes already used 60 to 98 %.
- **Excluded:** a wait or retry in the product (none in `getAncestors`); repeated spawns (one PowerShell per test); a
  slow CIM query (the queries did not grow under load); antivirus as the main cause (pure CPU load with no new files
  reproduces the slowdown; a per-start scan is in every measurement and cannot be removed without admin rights, so
  its share is not measured).
- **Fix:** the test keeps the real PowerShell (it checks the real parent process) and has a 15,000 ms limit, about two
  and a half times the worst measurement, with the measured reason in a comment. No product code changed.
- **Verified:** three default-worker `npm test` runs passed (133 files, 2958 passed, 2 skipped each; the test took
  1,732, 1,990 and 1,544 ms; `debug/dumps/flaky-supervise-fixed-{1,2,3}.txt`). Measurements are in
  `.superpowers/sdd/2026-11-21-wiretap-m15a-plan/flaky-supervise-report.md`.

## The `tools/list_changed` debounce scheduled a negative timer delay

- **Was:** `createDebouncer().trigger` in `server/mcpSessions.ts` computed its delay as
  `Math.min(quietMs, burstStart + maxWaitMs - current)`, which is negative for a trigger made after the maximum wait
  had passed. Node clamps a negative delay to 1 ms and prints `TimeoutNegativeWarning`. Seen about 3 times in about 6
  runs of the four session test files during M7; traced to that line.
- **Fix:** the delay is `Math.max(0, Math.min(quietMs, burstStart + maxWaitMs - current))` (`d60adf1`), so a late
  trigger is scheduled with a delay of 0 and the debouncer still holds at most one timer.
- **Verified:** the new test "schedules a trigger made after the maximum wait has passed with a delay of zero"
  (`tests/unit/mcpSessions.test.js`) failed before the fix (expected 0, received -100) and passes;
  `tests/unit/mcpSessions.test.js` and `tests/integration/mcpSessions.test.js`: 61 passed. The controller then saw 0
  `TimeoutNegativeWarning` lines in 4 runs of the four-file set (271 tests).

## Two comments contradicted the code (registry push order, gate wording)

- **Was:** the `sendRegistry` JSDoc in `src/bridge/foundryBridge.js` said plugin definitions are left out of an over-size
  registry push "newest first", while `buildRegistryPayload` (`src/bridge/scripts/registryPayload.js`) leaves out the
  largest listed definition first, the later registration first only among equal sizes. The `denyWiretapSettingWrite`
  JSDoc in `shared/gates.js` said "no skill can change a gate"; the rule covers every Wiretap tool. Found in M7.
- **Fix:** both comments state the code's behaviour.
- **Verified:** both comments read against the code (`2657996`): the `sendRegistry` JSDoc says plugin definitions are
  left out largest listed definition first, the later registration first among equal sizes, as
  `buildRegistryPayload` does; the `denyWiretapSettingWrite` JSDoc says no Wiretap tool can change a gate.

## Hostile-registries session test timed out in full runs

- **Was:** `tests/integration/mcpSessions.test.js` "keeps the session and its tools working when the endpoint sends
  hostile registries" passed alone but timed out at the 5,000 ms per-test limit in several full `npm test` runs.
- **Cause (measured with temporary laps):** the test opened 16 sender sockets plus `gm` one after another over
  engine.io long polling, and sent the 458 KB bulk payload before the WebSocket upgrade. Alone, one connect took about
  31 ms and the test 852 to 1,536 ms; in a loaded full run one connect took 50 to 110 ms, the bulk push 1,068 ms and
  the test 2,733 ms. A fixed 150 ms sleep waited on time, not on an event. The product's sanitize of the bulk payload
  takes 71 to 80 ms over a WebSocket, so no product code changed.
- **Also found:** the test could not fail on a hostile payload: the session listed only `gm`'s tools, and the acks
  were discarded. Measured: making the `apiVersion: 2` payload valid still passed.
- **Fix:** `connectGm` takes an optional `transports` setting; the senders use `['websocket']`. The sleep is gone.
  Each sender's ack is compared whole (refused, or accepted 0); the 2,000-entry sender is the only `agent` endpoint and
  its tools are read through `server.bridge.tools({ endpoint: 'agent' })`; the session connects with
  `?endpoint=human` (`cf1586b`, `72c8880`, `c3053bd`).
- **Verified:** the test takes 276 to 289 ms alone and 305 and 449 ms in two full `npm test` runs (152 files passed).
  Three payload mutations (the `apiVersion: 2` payload made valid, a bad name made good, the plain array wrapped in a
  valid payload) each fail the test.

## Skill review window: lost click, stale states, silent write failure

- **Was:** each click wrote a list built from the decisions stored at click time, so a second click before the first
  write landed lost the first (`game.settings.set` resolves only after the Setting update round trip); an open window
  did not refresh when a decision was made elsewhere; a failed write of `wiretap.skillDecisions` showed nothing.
- **Fix:** `createDecisionStore(read, write)` in `src/bridge/skillReview.js` and the client's shared
  `skillDecisionStore`, which every review window uses: writes run one at a time, each built from the stored list when
  it starts, and a failed write rejects only its own call. The window re-reads the decisions on the
  `createSetting`, `updateSetting` and `deleteSetting` hooks for `wiretap.skillDecisions` (`SETTING_HOOKS`, now
  exported by `src/bridge/bridgeSettings.js`). A failed write shows the error notice `WIRETAP.SkillReview.WriteFailed`
  (`d7b14fd`, `254e13c`).
- **Verified:** the new tests in `tests/unit/SkillReview.test.js` (two windows sharing storage, refresh on the setting
  hook, the failure notice) failed before the fix (3 failed plus an unhandled rejection) and pass; "runs the next queued
  write after a failed one" (`tests/unit/skillReviewRows.test.js`) fails when the queue does not catch a failure.
- **Not covered:** two GM clients on different computers deciding within one round trip (see `OPEN_BUGS.md`).

## Risky-skill detection gaps

- **Was:** a fence opened with three backticks or tildes, then a space, then `!` was not detected as a shell power;
  `shellSnippet` (`shared/skills.js`) copied the rest of the file for each fence line opened with `!`, so its cost
  grew with the square of such lines.
- **Fix:** `FENCE_SHELL_PATTERN` is `/^\s*(`{3,}|~{3,})\s*!/`. Claude Code's documentation shows only the form with no
  space and does not rule the spaced form out; whether it runs the spaced form is not measured (the probe run was
  refused by the permission check), and a false hold only asks the GM. `shellSnippet` scans forward from the fence
  line without copying (`47a1493`, `ab0f231`).
- **Verified:** the new `tests/unit/skills.test.js` cases (```` !` and `~~~\t!`) failed before the fix and pass.
  Measured once with a scratch script, 52,000 fence lines: 1,036 ms before, 69 ms after.

## Test defects in the add-on skills tests

- **Was:** `tests/integration/addonSkills.test.js` checked the wrong landing paths for a `../x.md` write and did not
  assert the trash calls of the "recycles" test; two keep-the-folder tests relied on one extra HTTP round trip;
  `tests/e2e/addonSkills.spec.js` test 1 asserted the guide's absence, which also passed before the guide arrived;
  `tests/unit/foundryBridge.scripts.test.js` did not release the registry push hold in a `finally`; untyped locals.
- **Fix:** the `../x.md` test checks that the skill folder holds only `wiretap` (measured: such a write lands at
  `<skillsDir>/x.md`); the recycle test polls the trash calls; `watchMirror()` spies on the mirror's no-argument
  `snapshot()` and `skills()` reads, so the keep tests wait on the keep branch running; e2e test 1 opens the module
  gate, waits for the guide to be listed (a sign only the reloaded page's endpoint can give), then closes the gate and
  waits for it to go; the hold is released in `finally`; every local is typed (`7ffa495`, `08b2238`, `27c4f70`).
- **Verified:** each fix was shown by a mutation the old test missed and the new one caught (recycle skipped; a forced
  throw inside the hold, which failed 6 tests before and 1 after; the mirror's keep condition removed), and the
  `../x.md` landing path was measured. Test 1 no longer checks the state where the gate was never opened: that needs
  a sign that the pre-reload endpoint is gone, which no e2e tool gives.

## Code style violations in M20 code

- **Was:** lines over 120 columns in `src/bridge/scripts/registryPayload.js`, `server/toolRegistry.ts`,
  `tests/unit/skillFolder.test.js`, `src/bridge/foundryBridge.js` and `src/hooks/OnceReady.js`; a mid-sentence line
  break in the `OnceReady.js` doc comment; untyped locals in `tests/integration/addonSkills.test.js`; the example's
  `registerSpellTool` also registered the guide skill.
- **Fix:** the lines are rewrapped, the comment reflowed, the locals typed, and the function renamed
  `registerSpellToolAndSkill` (`75e7a68`, `7ffa495`).
- **Verified:** a line-length check finds no line over 120 columns in the changed files; eslint is clean.

## e2e sidecar stop waited for one port only

- **Was:** `stopSidecar` in `tests/e2e/sidecar.js` waited only for port 31416, not the MCP port 31417.
- **Fix:** `launch` records each child's ports and `stopSidecar` waits for every one; `startSidecar` launches with
  both ports, so it also waits for 31417 to be free and probes it (`7ffa495`).
- **Verified:** by reading: every `stopSidecar` caller passes a child from `launch` or `null`.

## Add-on skills e2e: an allowed risky skill missed the 1,000 ms poll under CPU load (not a defect)

- **Seen:** `tests/e2e/addonSkills.spec.js` test 3 "holds the risky fixture skill until the GM allows it in the
  review window, and holds it again once it changes": after a click on Allow, the skill's `SKILL.md` is not in the
  skill folder within the 1,000 ms poll, only while a looping `npx vitest run` loads the CPU.
- **Measured (temporary hop timestamps, 3 quiet runs and 11 loaded runs of that test):** quiet, 3 of 3 passed, click
  to file 33 to 80 ms. Loaded, 4 of 11 failed. Every hop ran once and in order on the reloaded page's endpoint, with
  the expected hash; no logic difference. Two hops grew: Foundry's own setting save (`game.settings.set` to the
  Setting hook) took up to 903 ms, and the sidecar's skill folder sync took up to 1,240 ms, most of it re-checking
  skills that had not changed. Failing runs took 1,244 to 1,387 ms from click to file.
- **Closed by owner ruling (2026-11-28):** not a defect. A run under high CPU load, as in these runs, is outside the
  1,000 ms wait rule, and the rule is waived for it. No Wiretap change can bound how long Foundry's own setting save
  takes. Options not taken: the test waiting in two steps, and the sync writing changed skills first.

## Skill review: two GM clients deciding within one save round trip can lose one decision

- **Seen (by review, read from the code):** each client writes the whole `wiretap.skillDecisions` list, and the
  server keeps the last write. The shared decision store runs one client's writes one at a time, but two GM clients on
  different computers that save within one round trip can each write a list without the other's decision.
- **Closed by owner ruling (2026-11-28):** a known limit, not fixed. The case needs two GMs on different computers
  choosing within a fraction of a second, and a lost Allow leaves the skill held, so nothing unsafe runs. `README.md`
  ("Skills that can run commands") states it. Options not taken: sending every decision write to one GM through a
  Foundry user query, and one setting per skill.

## Backup e2e: delete_backup test hit the 60,000 ms test limit in a full run

- **Seen (2026-11-28, full `npm run test:e2e` at `27c4f70`):** `tests/e2e/backupTools.spec.js` "delete_backup moves
  the file to the recycle bin, and a second delete is BACKUP_NOT_FOUND" timed out at 60,000 ms with `MCP error -32000:
  Connection closed`. Its afterEach then reported that `delete_backup` of the test's backup returned
  `BACKUP_NOT_FOUND` while the file still existed. The five backup tests before it took 32.0 to 35.0 s each. It was the
  only failure: `test-results/` held one folder (the end of the run's output was cut).
- **Rerun:** the spec alone, right after: 7 passed in 4.8 minutes. CPU load was 68 % before it started, and Google
  Drive's sync process used the most CPU time on the machine.
- **Diagnosis (2026-11-28, measured; full report <home>/.claude/work/m20-bugs/backup-timeout-diagnosis.md):**
  on this machine every move to the Windows recycle bin takes 31 to 60 s to return, though the file is gone after
  about 1 s. `trash`'s own `windows-trash.exe` run alone took 54.8 to 59.5 s; the VB `SendToRecycleBin` delete took
  42.1 s and the Explorer delete verb 57.6 s, so it is Windows, not the package, Wiretap or the folder. The wait did
  not follow CPU load (50 to 60 s at 27 % CPU; about 25 s, inferred, in the failed run at 68 %). Every backup test
  makes one `delete_backup` call, and beforeEach, body and afterEach share the 60 s limit, so a test is about 7 s of
  login plus one recycle wait; the delete test fails once that wait passes about 52 s. Every other backup call took
  under 160 ms.
- **The two error texts (inferred from the code and the timings):** the limit ends the test while its
  `delete_backup` still waits; afterEach then deletes the same backup, which is already in the recycle bin, so it gets
  `BACKUP_NOT_FOUND` (the earlier "while the file still existed" is very likely wrong: the file is always gone after
  about 1 s); closing the MCP client then fails the pending call with -32000 "Connection closed".
- **Cause found (2026-11-29, measured):** a Windows Settings window (`SystemSettings.exe`) had been "Not
  Responding" since the runs. After it was closed with `Stop-Process`, two `trash` calls took 137 ms and 89 ms, and
  `tests/e2e/backupTools.spec.js` passed 7 of 7 in 47.1 s. What that window held the recycle bin on is not known.
- **Fix (owner rulings 2026-11-29):** `trashPath` in `server/backups.ts` answers as soon as the path is gone,
  checked every 100 ms, or when the recycle bin answers, with no time limit on either; a recycle bin failure that
  arrives after the path is gone is logged. Three unit tests in `tests/unit/backups.test.js` cover the early answer, a
  slow failure while the file is still there, and the late failure's log line (`093397d`). No per-test limit was
  raised.
- **Verified:** `npm test` 152 files, 3,392 passed, 3 skipped; `npm run typecheck` and `npm run eslint` clean;
  `tests/e2e/backupTools.spec.js` 7 passed in 52.1 s; `npm run check:release` passes.

## Write approval e2e: no test approved a wall delete

- **Was:** `tests/e2e/writeApproval.spec.js` tested only the denied wall delete. Deleting walls needs a drawn canvas
  (measured: approving a wall delete on a scene the page does not view fails with
  `OP_FAILED: Cannot read properties of undefined (reading 'OBJECTS')`), and a scene draw in the e2e client takes 770
  to 1,430 ms, past the 1,000 ms in-page wait rule. The approve path for Maps deletes was covered only by a bulk scene
  delete.
- **Owner ruling (2026-12-03):** waits on Foundry drawing a scene's canvas are exempt from the 1,000 ms rule
  (`.claude/CLAUDE.md`, "Test Waits").
- **Fix:** a new test, "deletes the walls of a viewed scene after approve this request and lists them in the ack",
  creates a recorded throwaway scene, views it and waits for the draw (`CANVAS_DRAW_MS` 5,000 ms, commented as the
  canvas-draw exemption), creates two walls, sets Maps deletes to Ask, calls `delete_documents` with a reason,
  checks the window (reason, Maps, scene name, count 2), answers Approve this request, and checks the ack lists both
  wall uuids and the scene holds no walls. The finally restarts the render loop and returns the page to its prior view;
  the afterEach teardown deletes the recorded scene. The denied wall-delete test stays.
- **Render loop paused (measured, 2026-12-03):** with the canvas drawn, the software-rendered e2e browser ran the
  canvas ticker at 10 FPS, page round trips took 28 to 381 ms and the click on Approve this request took 1,175 ms,
  past the 1,000 ms click limit. The test stops `canvas.app.ticker` after the draw (the window and the wall deletion
  do not use it) and starts it again in the finally; every other in-page wait stays at 1,000 ms.
- **Verified (2026-12-03):** `tests/e2e/writeApproval.spec.js` alone, ports 30000 and 31416 to 31419 free before each
  run, three runs in a row: 8 passed each (45.5 s, 37.1 s, 37.2 s); full `npx playwright test`: 103 passed, 1 skipped
  (the opt-in key-field measure spec); `npm test` 176 files, 3,649 passed, 3 skipped; `npm run eslint` clean;
  `npm run check:release` passes after the e2e chunks were recycled.
