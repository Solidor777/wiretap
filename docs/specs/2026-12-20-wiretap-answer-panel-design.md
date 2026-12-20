# Answer panel design

Date: 2026-12-20. Status: design. Extends decision D44 in `docs/PLAN.md` (terminal buttons).

## Intent

While the terminal runs `claude`, the answer panel shows Claude's questions and permission requests so the GM can
answer them with a button or in the terminal, whichever comes first. Four limits remain, each listed in the README
"Terminal buttons" section and in `docs/TODO.md`:

1. A key typed in the terminal hides the panel although Claude's prompt is still open (several answers in one question,
   or the first of several questions).
2. With two equal calls open at once, the finish of the one that was answered removes the other one's panel.
3. A tool approved in the terminal and then cancelled with Esc leaves its request in other and reconnected browsers for
   up to 600 s.
4. A finished call whose hook body is over 1,048,576 bytes is refused (413) and does not clear its request.

The root of limits 1 and 3 is that "the GM answered in the terminal" is decided in each browser, from that browser's
own keys. The sidecar sees every key written to the terminal, so it can make that decision once, for every browser.
This design moves the decision to the sidecar and keeps the hook connection of a request answered in the terminal open,
so Claude itself tells the sidecar whether the call was allowed (it posts the finish) or denied (it hangs up). It makes
the matching of a finished call to its request safe for equal calls, stops refusing an oversize hook body, and adds a
sweep only if step 1 shows a request that nothing else would ever remove.

## Goals

- A key typed in the terminal never hides a question; a question leaves the panel when Claude reports its finish, when
  Claude hangs up its hook, or at the sweep (if step 1 enables one).
- A terminal key never hides the panel of a prompt Claude is not showing yet.
- A terminal key that answers a permission request removes it from every browser at once, and a reconnected browser
  sees the same list as the others.
- The finish of an answered call never removes the panel of a different, still open call. Where Claude gives a call id
  this is exact; where it does not, a mistake leaves a stale panel, never a hidden live prompt.
- An oversize hook body gets a success answer, so Claude sees no hook error, and the panel no longer depends on it.
- Every Claude Code fact the design builds on is measured with the installed `claude` before code depends on it.

## Non-goals

- No change to the wire protocol: `terminal:input`, `terminal:requests` and `terminal:answer` keep their shapes,
  and `PROTOCOL_VERSION` stays 7.
- No reading of the terminal screen, and no model of Claude's dialog keys beyond Enter, Esc and one digit.
- No change to the 600 s `PermissionRequest` timeout, to "don't ask again", plan approval or free-text answers (they
  stay in the terminal, D44).
- No streaming JSON parser for hook bodies.
- No compatibility with an older sidecar or client (nothing is published).

## Anti-goals (a failure even if it works)

- A wrong match or a key hides the panel of a prompt Claude is still showing or has not shown yet. The design must
  always fail towards a stale panel (a late button answer is harmless, measured) instead.
- The panel affects what the terminal does: a key or a sweep sends Claude a decision. Every answer the sidecar sends on
  its own is `{}` (no decision).
- A hook added for the sweep can block or slow the GM's prompt.

## Constraints

- Project rules: loopback only, no new dependency, the 1,048,576-byte MCP body (`MCP_BODY_MAX_BYTES`), no timers left
  behind by `dispose`, the 1,000 ms e2e wait rule, headless e2e, debug artifacts only under `debug/dumps/`.
- The installed Claude Code is 2.1.353 (measured: `claude --version`). The earlier measurements behind D44 were made on
  2.1.348.
- Facts already measured (2.1.348, terminal buttons design of 2026-12-15): a `PermissionRequest` body has
  `session_id`, `tool_name`, `tool_input`, `prompt_id` and other keys, and no call id; after a terminal yes or a picked
  option `PostToolUse` arrives and the hook connection stays open; after a terminal No or Esc Claude closes the hook
  connection; a late allow or deny after the terminal answered changes nothing; `SessionEnd` fires for `/clear`; the
  largest finish body seen was 675,945 bytes (an image read).
- Facts read in the code: the store answers an `ExitPlanMode` request `{}` at once and does not keep it
  (`server/claudeRequests.ts`, `PLAN_TOOL`), so today it cannot know that a plan dialog is up. The hook route drops a
  request when its response closes, on a hang-up and on a normal answer alike (`server/mcp.ts`, `serveClaudeHook`).
  xterm sends each typed key as its own input (`src/components/TerminalView.svelte`, `term.onData`), so the text typed
  into a feedback box reaches the sidecar one key at a time.
- A `PermissionRequest` body carries the full `tool_input`, so a request can be oversize too: a `Write` of a file
  over 1 MiB, a large `Edit` or a large MCP tool input.

## Approaches considered

1. **The sidecar owns "the terminal answered", and holds the hook connection (chosen).** The terminal manager hands
   every input to the request store. A terminal key moves the oldest open permission request to a hidden list and keeps
   its hook connection open; Claude then resolves it exactly, by posting the finish (allowed) or hanging up (denied).
   Questions are removed only by their finish, a hang-up or the sweep. A button allow leaves a short-lived marker (a
   tombstone) for the finish to consume, since it closes its own connection and so has no later signal. A call id is
   used when Claude sends one. One decision for every browser, no new protocol, and holding the connection is what the
   store already does while the GM answers in the terminal today.
2. **Keep the decision in the browser and teach it Claude's dialog** (count answered questions, follow Tab and the
   submit screen). Rejected: per browser, so limit 3 and the reconnect case stay; brittle against any change to Claude's
   terminal UI.
3. **Observe `PreToolUse` to learn each call's id and join it to the permission request.** Rejected: the join is by
   content again, so equal calls stay ambiguous, and it costs one HTTP post (up to 1 MB) per tool call.

The owner delegated the how ("pick the best long-term solution"); approach 1 is the controller's call.

## Design

### Step 1: measure the unverified hook facts

Before any product code changes, the builder measures the facts below with the installed `claude` and saves the
readings as JSON under `debug/dumps/answer-panel-hooks/` (never committed; recycled with `trash` when the work is
done). Every reading records the `claude` version.

Unverified (from memory of the Claude Code hooks reference, or inferred from the code; not measured here):

- U1. `UserPromptSubmit`, `Stop` and `SessionEnd` can be HTTP hooks, fire with a small body that holds a string
  `session_id`, and accept `{}` as a no-op answer. `Stop` does not fire when the user interrupts with Esc.
  `UserPromptSubmit` fires for a prompt the GM queues while Claude works. A subagent's hooks share the parent
  `session_id`, so a sweep on `Stop` or `UserPromptSubmit` could remove a subagent's live request.
- U2. `PostToolUse` and `PostToolUseFailure` carry a `tool_use_id`; `PermissionRequest` may carry one on 2.1.353.
- U3. A permission denied by a hook answer produces no `PostToolUse` and no `PostToolUseFailure`.
- U4. Answering `{}` to a `PermissionRequest` while Claude's terminal dialog is open leaves the dialog in place and
  working. This is a reading only: the design never answers on a key, but the bound and the sweep can answer a held
  request `{}`, and the reading says whether that is harmless.
- U5. Whether Claude shows the GM an error for a hook answered 413, what it does when the connection of a
  `PermissionRequest` is reset (the route destroys a body past its drain bound), and what an unknown hook event name
  in the settings file does (ignored, warned, or the whole file refused).
- U6. Whether two equal calls in one assistant message raise their two `PermissionRequest`s at once or one after the
  other.
- U7. What a held hook connection sees on 2.1.353 after each terminal answer: for a terminal allow (Enter, digit 1,
  digit 2), whether the connection stays open until the sidecar answers after the finish, or Claude closes it first;
  for a terminal deny (Esc, digit 3 with feedback text), whether Claude closes it, and whether any finish still
  arrives; for a call allowed in the terminal and then cancelled with Esc while it runs, whether a
  `PostToolUseFailure` arrives, the connection closes, or neither.
- U8. Which dialog Claude shows when the store holds more than one request: with a permission request open behind a
  deny-with-feedback box, behind a plan-approval dialog, and with two subagents asking at once (does the dialog order
  match the order of the posts).

Protocol: a throwaway Node script under `debug/dumps/answer-panel-hooks/` (not committed, recycled with the readings)
serves HTTP on a free loopback port and logs, for every post: arrival time, `hook_event_name`, the sorted top-level
keys, the body size, whether `tool_use_id` is present, and when the connection closes and from which side. It holds
each `PermissionRequest` open (as the store does) and answers every other post `{}` at once, except where a
scenario says otherwise. It spawns `claude` through node-pty with a scratch `--settings` file naming every candidate
event (`PermissionRequest`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `UserPromptSubmit`, `Stop`,
`SessionEnd`) as HTTP hooks to that port, with `--permission-mode default --setting-sources project`, the Haiku model
and the environment the e2e sidecar uses (`CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1`, `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1`),
and drives it by writing keys to the PTY. If the settings file is refused (U5), the builder drops the refused name,
records it, and runs again. Scenarios:

1. A Bash call (a 20 s sleep) approved with Enter, then cancelled with Esc while it runs (U1 `Stop` after interrupt;
   U7 allow, then cancel).
2. A two-question `AskUserQuestion` answered in the terminal; then a multi-select question with one digit toggled
   before submitting (finish timing; nothing arrives between keys).
3. Two identical Bash calls asked for in one message (U6, U2 on both).
4. A Read of an image larger than 1,048,576 bytes, with the logger answering 413 to that finish; then a permission
   request whose connection the logger resets (U5, finish size).
5. `/clear`, then a plain prompt, then quitting (U1 for all three events).
6. The logger answers allow to one permission request and deny to another (U3).
7. The logger answers `{}` to a held `PermissionRequest` while the dialog shows, then Enter is typed (U4).
8. Held connections after terminal answers: one request each answered with Enter, digit 1, digit 2, Esc, and digit 3
   followed by feedback text and Enter (U7).
9. Deny-with-feedback (digit 3, feedback text that holds digits, Enter) while a second permission request is open
   (U8).
10. A plan-approval dialog with a permission request queued behind it, answered in the terminal (U8).
11. Two subagents that each ask for permission at once: which dialog shows first, and does it match the order of the
    posts (U8).
12. A subagent whose permission request is open across the main turn's `Stop` and across a prompt the GM queues while
    Claude works (U1: `session_id` of the subagent's hooks, and whether `Stop` or `UserPromptSubmit` fires while
    that request is live).

A reading that cannot be produced after 3 tries (scenario 3 may not reproduce on demand with Haiku) is recorded as not
observed, and the design takes the safe branch for it: no id match (limit 2 stays a documented heuristic), no sweep on
that event, the README limit stated. The builder reports the readings to the controller with a one-line verdict per U
item before step 2 starts.

### What the readings decide

| Reading | Then |
|---|---|
| U2: `tool_use_id` on `PermissionRequest` and on the finishes | Match by id; limit 2 is closed exactly |
| U2: no id on `PermissionRequest`, or not observed | Match by content; limit 2 stays a documented heuristic |
| U3: a hook deny produces a finish | A button Deny adds a tombstone too |
| U4: the dialog breaks after `{}` | Recorded; the bound and the sweep then say so in the README limits |
| U5: a 413 is shown to the GM | Recorded as the reason for the 200 answer; the 200 answer is built either way |
| U5: a reset `PermissionRequest` connection shows an error | Recorded in the README limit for requests over the bound |
| U6: requests arrive one at a time | Limit 2 needs the first still open; the README limit says so |
| U7: a terminal allow keeps the connection open until answered | Held entries as below |
| U7: a terminal allow closes the connection before the finish | A held entry that hangs up becomes a tombstone |
| U7: a terminal deny posts a finish | The finish consumes the held entry; no change to the rule |
| U7: an allowed call cancelled with Esc sends neither | That held entry is stranded: a stranding case for the sweep |
| U8: a feedback box or plan dialog shows while another request waits | The key gate and plan blocker below are needed |
| U8: plan approval never coexists with a queued request | No plan blocker; the spec records why |
| U8: dialog order differs from post order | The README states that a key answers the oldest panel |
| U1, scenario 12: a sweep event fires while a live request is open | That event is never a sweep event |

### The sweep (only with a stranding case)

The sweep exists only if step 1 shows a stranding case: a question or a held entry left in the store after its flow
ended, with neither a finish nor a hang-up (for example U7's cancelled call). With no such case there is no sweep, and
no hook is added for it: a request Claude abandons stays until the terminal ends or the 600 s timeout, and held entries
and tombstones are dropped only by their bound and at terminal end. The README states that limit.

With a stranding case, `SessionEnd` is the sweep event of choice, since no dialog can be open when the session ends.
`Stop` and `UserPromptSubmit` are added only if scenario 12 shows that neither fires while a live request is open;
`UserPromptSubmit` is a blocking hook, so every prompt the GM submits would wait on the round trip. The events that
qualify are `SWEEP_EVENTS`.

### The request store (`server/claudeRequests.ts`)

`OpenRequest` gains `toolUseId?: string` (the body's `tool_use_id` when it is a non-empty string, else absent) and
`receivedAt: number` (when the post arrived). The store keeps three lists, each oldest first:

- `open`: the requests shown on the panel, broadcast as today.
- `held`: requests answered in the terminal, whose hook connection stays open; never broadcast. Each keeps its
  `respond`, and its hook-route `drop` removes it on a hang-up.
- `tombstones`: markers of calls a button allowed; never broadcast, no connection, no timer.

```ts
interface Tombstone {
   sessionId: string;
   toolName: string;
   toolInput: Record<string, unknown>;
   toolUseId?: string;
}
```

`held` and `tombstones` each hold at most 16 (`HIDDEN_MAX`). Adding a 17th drops the oldest; a dropped held entry is
answered `{}`. A held `ExitPlanMode` entry (below) does not count against the bound.

Matching (`sameCall`, used for all three lists): same `session_id` and `tool_name`; then, when both sides have a
`toolUseId`, the ids are equal; otherwise the content rule of today (deep-equal `tool_input`, only `questions` for
`AskUserQuestion`).

`receive(body, respond)` switches on `hook_event_name` first:

- The names in `SWEEP_EVENTS` (none unless the sweep exists): the body needs only a string `session_id`; anything
  else is answered `{}` and ignored. `sweep(sessionId)` removes every open request, held entry and tombstone of that
  session, answers each removed request and held entry `{}`, broadcasts once when an open request was removed, and
  the hook is answered `{}`.
- `PostToolUse`, `PostToolUseFailure`: today's body checks. The finish consumes the oldest match from the first list
  that has one, in this order: `held` (answered `{}`, which closes its connection), then `tombstones`, then `open`
  (removed, answered `{}`, broadcast). Only one entry is consumed. The hook is answered `{}`.
- `PermissionRequest` for `ExitPlanMode`: kept as a held plan entry instead of being answered at once; its response
  is held until its finish, a hang-up, a sweep or `clear()`, and it is never broadcast. While one is held, keys touch
  nothing. If U8 shows that plan approval never coexists with a queued request, the plan entry is left out and the
  store answers it `{}` at once as today.
- `PermissionRequest` otherwise: today's checks and storage, plus `toolUseId` and `receivedAt`.
- Anything else: answered `{}`.

How each list is fed:

- A terminal key that removes a permission request moves it from `open` to `held` (`terminalKey`, below). Claude
  then resolves it: a finish consumes it (the call was allowed); a hang-up removes it with no tombstone (the call was
  denied, so it can never swallow a later equal finish). A hang-up that comes at or after the 600 s hook timeout
  (`PERMISSION_HOOK_TIMEOUT_SECONDS`, measured from `receivedAt`) is Claude's timeout, not a deny, and leaves a
  tombstone instead; so does any hang-up if U7 shows a terminal allow closes the connection before the finish.
- A button answer that allows a permission request or answers a question (`answer()`) responds, which closes the
  connection, so it adds a tombstone. A button Deny adds one only if U3 shows a denied call still finishes.
- A hang-up of an open request and a sweep add nothing. `clear()` answers every open and held entry `{}` and empties
  all three lists.

New export on `ClaudeRequests`:

- `terminalKey(data: string): void` — acts only when `data` is exactly `'\r'`, `'\x1b'` or one digit
  (`/^[0-9]$/`), `held` is empty, no plan entry is held, and the oldest open request is `kind: 'permission'`. Then it
  moves that request to `held` and broadcasts; it sends Claude nothing. Any other data, an empty list, a question first
  in the list, or a non-empty `held`: nothing happens. Only the oldest request is touched, because Claude shows one
  dialog at a time and the panel shows only the first request.

The key gate (`held` must be empty) covers the keys that follow a terminal answer but do not answer the next dialog:
the text and Enter typed into the box digit 3 opens, and fast keys before Claude draws the next dialog. Each held entry
resolves on its own finish or hang-up, and the gate opens again. A key that does answer the next dialog while the gate
is shut leaves that panel up until its own finish or hang-up: the stale direction.

Trade-off: a stray Enter, Esc or digit while a permission request is open now removes its panel in every browser
instead of only the typing one. The terminal dialog is never affected, and the GM answers it there.

### The terminal manager and server (`server/terminal.ts`, `server/server.ts`)

`TerminalManagerOptions` gains `onInput?: (data: string) => void`, called with `payload.data` after a valid input
payload is written to the PTY (`term?.write`), and only while a PTY runs. An invalid payload is ignored as today and
does not call it. `server.ts` passes `onInput: (data) => claudeRequests?.terminalKey(data)`, next to `onEnd`.

### The settings file (`server/mcpWiring.ts`)

`buildClaudeSettings` keeps `PermissionRequest` (600 s), `PostToolUse` and `PostToolUseFailure` (5 s,
`POST_TOOL_HOOK_TIMEOUT_SECONDS`) and adds each event in `SWEEP_EVENTS`, if any, as an HTTP hook to the same URL with
the 5 s timeout. One exported constant, `SWEEP_EVENTS`, names them in `shared/` or `server/` (the builder's choice) so
the settings file and the store read one list. The doc comment says why each event is there.

### The hook route (`server/mcp.ts`)

`serveClaudeHook` answers a body over `bodyMaxBytes` with status 200 and the body `{}` through the existing
`rejectRequest` path (status at once, `Connection: close`, the rest of the body read and discarded up to
`MCP_DRAIN_MAX_BYTES`, 8 MiB, then the body sent). The store never sees an oversize body. For a finish this loses
nothing. For a `PermissionRequest` it means no decision: Claude shows its terminal dialog and the panel shows nothing,
so a request whose input is over 1,048,576 bytes is answered in the terminal. Past the drain bound the connection is
destroyed as today, which Claude sees as a failed hook for a request too (U5 records what the GM sees). A body that does
not parse stays 400. The `/mcp` route keeps its 413.

### The client (`src/bridge/TerminalConnection.svelte.js`)

- `sendInput` only emits `terminal:input`; the key rule and `#hideOldest` are deleted.
- `#hiddenIds` holds only ids answered by a button in this browser (the optimistic hide that guards a double click).
  Each `terminal:requests` prunes ids no longer in the list. A connect still clears it, since an answer sent just before
  a disconnect may have been lost, and the sidecar's list is then the truth.
- The comment on `sendInput` and on `#hiddenIds` change to match. `ClaudePanel` and `ClaudeToolbar` are unchanged
  (Compact and New session stay disabled while a request is shown).

### Residual limits (stated in the README and the skill)

- Limit 2 without a call id on `PermissionRequest`: a call allowed by a button and then cancelled with Esc may leave a
  tombstone with no finish to consume it; it can swallow the finish of a later equal call and leave that call's panel
  stale until the bound, the sweep (if any) or the terminal end. A stale panel takes a late button answer harmlessly.
- While a call answered in the terminal is unresolved (for example a long command it allowed is still running), keys
  hide nothing, so another request answered in the terminal in that time keeps its panel until its own finish or
  hang-up.
- A terminal key answers a permission request from the panel's view even when the dialog has a follow-up (digit 3 opens
  a feedback box); the request is already denied in effect.
- Between a terminal answer to a question and its finish the panel stays up for the short time Claude takes to post it.
- A permission request whose input is over 1,048,576 bytes gets no panel and is answered in the terminal.
- Without a sweep: a request Claude abandons with neither a finish nor a hang-up stays until the terminal ends or the
  600 s timeout. Further limits from the readings are named in "What the readings decide".

## Tests

Each test fails without the change and passes with it.

- Unit `tests/unit/claudeRequests.test.js` (the store, no network):
  - a two-question request and a multi-select request: Enter and digits through `terminalKey` remove nothing; the
    finish removes it (limit 1);
  - a permission request: `'\r'`, `'\x1b'` and each digit move only the oldest to `held`, broadcast, and send it no
    answer; `'\x1b[A'`, `'ab'`, `'\r\r'`, an empty list and a question first in the list do nothing (limits 1, 3);
  - the key gate: with one entry held, a second key leaves the next open request in place; after the held entry's
    finish or hang-up, the next key moves it;
  - a held entry: a finish answers it `{}` and consumes it; a hang-up removes it with no tombstone, so a later equal
    finish removes the open request; a hang-up at or after 600 s leaves a tombstone;
  - consumption order, one test per source: a finish consumes a matching held entry before a tombstone, a tombstone
    before an open request, and an open request when it is the only match (limit 2);
  - two equal permission requests: Allow by button on the first, then one finish: the second stays; a second finish
    removes it (limit 2);
  - the existing test "removes one of two equal requests, the oldest" is kept for a finish with no prior answer;
  - bounds: `held` and `tombstones` at most 16 each; a dropped held entry is answered `{}`; no tombstone from a
    hang-up of an open request or (unless U3) a button Deny; `clear` answers and empties all three lists;
  - a held `ExitPlanMode` entry (if U8 keeps it): never broadcast, keys move nothing while it is held, and its finish,
    hang-up and `clear` release it;
  - id match: two finishes with equal input and different `tool_use_id` each remove only their own request (when step 1
    shows ids);
  - each sweep event (if any) removes only its session's open requests, held entries and tombstones, answers `{}`,
    accepts a body with only `session_id`, and answers `{}` to a body with no or a non-string `session_id`.
- Unit `tests/unit/mcpWiring.test.js`: `buildClaudeSettings` lists exactly the measured events, each with the URL and
  its timeout.
- Unit `tests/unit/sidecarPty.test.js`: `onInput` is called once per valid input with its data and not for an invalid
  payload or with no PTY.
- Unit `tests/unit/TerminalConnection.test.js`: the "hides on keys" test becomes "keys hide nothing"; an answered id
  stays hidden until the list drops it, then is pruned.
- Integration `tests/integration/claudeRequests.test.js` (real sockets and HTTP): two clients, one sends Enter on
  `terminal:input` with a permission request open: both lists empty, the hook connection still open, and a client
  connecting afterwards gets an empty list (limit 3); an oversize finish post gets 200 `{}` (limit 4); an oversize
  `PermissionRequest` post gets 200 `{}` and nothing is stored; a sweep post over HTTP (if any) empties its session.
- E2E `tests/e2e/answerButtons.spec.js` (real `claude`, skipped without it, Haiku as today):
  - limit 1: a two-question prompt with one digit typed in the terminal keeps the panel shown on the typing page (the
    page that hid it before) for an observation window of 1,000 ms after the key, and finishing in the terminal
    removes it;
  - limit 3: a Bash of a 30 s sleep approved with Enter in the terminal clears the panel in a second page within
    1,000 ms while the command still runs; after Esc cancels it, the panel stays clear and a newly connected page shows
    no request.
- Before the tests, one end-to-end run with the real `claude` is shown to the controller (project testing rule): the
  step 1 readings serve for the hook facts; the product run shows the panel staying through a two-question terminal
  answer and clearing in a second browser after a terminal Enter on a long-running call.

## Documentation

- `docs/PLAN.md` D44: the hook list in place (adds the sweep events, if any) and one clause that the sidecar, not the
  browser, decides that the terminal answered and holds the hook connection until Claude resolves it.
- `README.md` "Terminal buttons": the "hidden by a key" wording, the hook list and the limits list rewritten to the
  residual limits above.
- `docs/TODO.md`: the "Answer panel limits" entry deleted. `docs/PROGRESS.md`: the work and the step 1 readings
  (version, verdict per U item).
- Skills: `wiretap-sidecar` references/answer-buttons.md (store, settings file, route, Known limits, Tests) and
  `wiretap-client` (the hiding rule).

## Left to the builder

- Where `SWEEP_EVENTS` and `HIDDEN_MAX` live, and the exact store-internal names.
- The measurement script's layout and the exact prompts that make Claude ask (Haiku, as the e2e spec does).
- Which conditional branches apply (id match, button Deny tombstone, plan entry, hang-up as tombstone, the sweep and its
  events) is decided by the readings, not by the builder; the builder implements the branches the readings pick and no
  other.
