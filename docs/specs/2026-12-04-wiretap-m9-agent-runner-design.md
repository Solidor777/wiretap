# M9 — Headless agent runner with agent users: design

Date: 2026-12-04. Status: approved (the owner delegated approval of this design and its plan to the session on
2026-12-04). Replaces the plan's separate M8 (agent users and credentials) and M9 (headless agent runner) with one
milestone, M9.

## 1. Intent

The owner wants Wiretap's agent work to run without a Foundry tab on their screen, for two reasons:

- **Screen space.** Today every tool call runs inside the GM's own Foundry tab, which must stay open and visible.
- **Remote use.** The owner leaves the home machine running Foundry and Wiretap, starts a Claude Code session on that
  machine outside the browser, and talks to it from elsewhere through Claude Code's remote control. That session
  reaches the sidecar over loopback (`claude mcp add --transport http wiretap http://127.0.0.1:31417/mcp`, already
  supported), so no network access to the sidecar is needed.

Success: with no human Foundry tab open, the owner starts the sidecar with one option, and an agent in a Claude Code
session creates, changes and deletes documents in the running world. A change set to "Ask" is put to the owner as a
question in that Claude session, which the agent cannot answer. A Foundry restart does not need the owner.

## 2. Goals, non-goals, anti-goals

Goals:

- G1. The sidecar can run one hidden (headless) browser that logs into Foundry as a dedicated agent user and
  identifies as a Wiretap endpoint of the `agent` kind.
- G2. Setup is one small local file plus one start option.
- G3. The runner recovers on its own from a Foundry restart, a world that is not yet running, and a browser crash.
- G4. A write that needs approval ("Ask") and runs in the agent browser is asked of the person through the MCP
  session that made the call (MCP elicitation), never through a pop-up nobody can see.

Non-goals (left out of this milestone; each stays in `docs/PLAN.md` or `docs/TODO.md`):

- External access to the sidecar (bind address, token, TLS: plan M10).
- The region capture API for screenshots (moves to M15b, the DOM scripts, which is its only user).
- A `list_endpoints` tool.
- A Foundry settings form for agent logins, the `bridge:credentials` push and the env-var credential file of the old
  M8 (D3 as first written).
- More than one agent browser.
- Creating Foundry users or changing roles. The owner creates the agent user by hand.
- Downloading a browser.

Anti-goals (a build that does these fails even if it works):

- A question the agent can answer on the person's behalf. The approval goes through elicitation, which the MCP client
  shows to the person; the model never sees a tool it could call to answer it.
- A change that waits silently: when the person's client cannot show the question, the write is refused at once.
- The agent password in any log line, MCP result, socket payload or error text.
- A browser-crash or login loop that spins the CPU: retries back off.

## 3. Constraints

- Every rule of `.claude/CLAUDE.md` and `docs/PLAN.md` section 5 (TDD, 120 columns, typed and commented
  declarations, no dynamic imports in shipping builds, recycle bin only, e2e in-page waits at most 1,000 ms; browser
  launch, login and Foundry restart are process starts and exempt).
- No backwards compatibility: the protocol version moves to 7 and nothing keeps v6.
- Loopback only stays true for both sidecar ports.
- The runner's Foundry page must load from an origin in `ALLOWED_ORIGINS` (`server/origins.ts`), or the sidecar
  refuses its socket. The runner refuses to start with a Foundry address whose origin is not listed, and logs why.
- E2E runs headless (`headless: true`) and uses the shared Foundry and `test-titan` world; the agent user it needs
  is cleaned up by the section 4.8 pattern of `docs/PLAN.md`.

## 4. Approaches considered

1. **The sidecar runs the agent browser (chosen by the owner).** One start option; one log; the sidecar sees the
   agent's identify directly, so it knows when the agent is ready. A browser crash cannot take the sidecar down
   because the browser is its own process.
2. A separate runner program beside the sidecar (`npm run agent`). Leaves the sidecar unchanged, but means two things
   to start and watch, and the runner can only guess from the page whether the sidecar accepted the agent.
3. Starting Chrome directly with no control library. Dropped: logging in means driving Foundry's join form, which
   would rebuild a browser-control library badly.

Approval of "Ask" writes in the agent browser, options weighed:

- A. Leave it (an unseen pop-up denies after 120 s). Rejected: with the default settings the agent could never change
  or delete.
- B. Forward the pop-up to a human GM's tab. Considered, then replaced by the owner's choice C.
- **C. Ask in the Claude session (chosen by the owner)**, built on MCP elicitation so the person answers, not the
  agent.

## 5. Decided by the owner

- One milestone holds agent users and the runner (old M8 and M9). External access stays out.
- Approach 1; the new runtime dependency `playwright-core` is approved.
- The agent password is optional. With no password the sidecar logs a warning at every start that anyone who can
  reach Foundry's join page can log in as the agent user with Assistant GM powers.
- A write that needs approval while it runs in the agent browser is asked in the Claude session. A human GM tab keeps
  its pop-up.
- Whether Claude Code's remote control shows the question is Anthropic's concern, not Wiretap's.

## 6. The design

### 6.1 Setup

- The owner creates a Foundry user for the agent with the Assistant GM role (D4), with or without a password.
- The agent file `<module root>/.wiretap/agent.json` (gitignored with `.wiretap/`), written by the owner or by
  Claude, read by the sidecar at start:

  ```json
  { "user": "Wiretap Agent", "password": "optional", "foundryUrl": "http://localhost:30000", "browserPath": "optional" }
  ```

  `user` is the Foundry user name (required). `password` is optional. `foundryUrl` defaults to
  `http://localhost:30000`. `browserPath` is optional. Unknown keys, a wrong type, a missing `user` or a file that
  does not parse stop the runner (not the sidecar) with one log line naming the problem, never the password. The
  sidecar never writes this file. A symbolic link at the path is refused (the same `lstat` rule as
  `mcpConfigFile.ts`).
- Start: `npm run server:start -- --agent` (also with `--mcp-only`). Without `--agent` nothing about the runner
  runs. `--agent` with no agent file logs one line saying where the file goes and the sidecar runs without an agent.

### 6.2 The browser

- `playwright-core` launches the installed browser: `browserPath` when set, else the Chrome channel, else the Edge
  channel; never a download. No browser found: one log line naming `browserPath`, and the runner stops (the sidecar
  keeps running).
- Headless, one browser, one context, a fixed 1920x1080 viewport.
- Before any page script runs, the context sets Foundry's `core.noCanvas` client setting on (MEASURED in M0 to take
  effect from a localStorage init script; the key and value format are in the M0 scripts and results,
  `docs/experiments/2026-10-m0-results.md` E3, and the builder confirms them against Foundry's client settings
  storage) and Wiretap's client setting `endpointKind` to `agent` (registered in
  `src/hooks/OnceInit.js` for this purpose).
- Login: open `<foundryUrl>/join`, choose the user by name in the join form's user select, fill the password when
  given, submit, then wait for `game.ready`. The agent is ready only when the sidecar's endpoint registry holds an
  `agent` endpoint for that user id (the identify ack, M1; E3 and E7 showed calls fail between identify sent and
  acked).

### 6.3 Health and recovery (D2, E7)

- Watched: the page navigating to `/join` (Foundry restarted or the session ended: E7 measured the page never
  recovers by itself), the page or browser closing or crashing, and the login failing (no world running, Foundry not
  reachable, wrong password, user not found).
- Recovery: discard the context, log in again in a fresh one; a crashed browser is relaunched. Retries back off
  (from 1 s, doubling, capped at 60 s), and the delay resets after the agent has stayed ready for 5 minutes.
- While recovering, the agent endpoint is gone from the registry, so calls fall back to a human GM tab if one is open
  (D5) or get `NO_ENDPOINT`.
- A wrong password or unknown user is logged at each attempt and keeps backing off at the cap; it never stops the
  sidecar.
- Identify refusals (`NOT_GM`, `PROTOCOL_MISMATCH`) are seen by the sidecar's own identify handler, which tells the
  runner (builder call); the runner never reads the page console for them.
- Role check after login: a GAMEMASTER agent logs a warning (it competes with human GMs, D4); a user who is not a GM
  is refused by identify (`NOT_GM`), logged, and backed off like a wrong password.
- Disposing the sidecar closes the browser before the bridge and the servers close.
- Log lines (sidecar log, plain text, no password): starting, logged in as <user>, ready, lost (with cause), retrying
  in <n> s, stopped.

### 6.4 Approval as a question in the Claude session

- The approval service chosen per client: a client whose `endpointKind` is `agent` uses a new service that asks the
  sidecar; a human tab keeps the window queue (`approvalQueue.js`) unchanged. The call approval, the turn grants
  (kept on the agent client, per connection key, 5 minutes) and every rule in `callApproval.js` stay as they are.
- New client-to-sidecar event `bridge:approvalAsk` in `shared/protocol.js` (protocol version 7), with ack:
  `{ requestId, connection, rows, reason }` → `{ answer: 'once' | 'turn' | 'deny', cause? }`. `requestId` is the
  invocation being approved, so a `bridge:cancel` for that call or the call's signal aborting also ends the question.
- The sidecar accepts it only from a registered GM endpoint of the `agent` kind, only for a request it sent to that
  socket and has not answered, and only when the connection key matches the MCP session that made that request (each
  session has its own random key, `createSession` in `server/mcp.ts`); anything else is acked as `deny` with cause
  `cancelled`. (Builder call:) the sidecar finds the session through the pending invocation of `requestId`, which
  therefore records its session (or the tool handler's request context) when it is sent; the connection key is then
  only checked, never used to search. It sanitizes the rows and the reason (the existing bounds: reason at most 500
  characters, the summary-row limits).
- The sidecar asks through that session's `server.elicitInput` (MCP SDK 1.29, form mode), sent as a request related to
  the pending `tools/call` (`relatedRequestId`) so it travels on that call's open response stream (builder call,
  INFERRED from the SDK's Streamable HTTP transport; the first integration test proves it): a message listing the
  summary rows and the reason as plain text, and one required field with the choices "Approve this request",
  "Approve for this turn" and "Deny". Accept with a choice gives that answer; decline, cancel or a choice of Deny gives
  `deny` (cause `denied`).
- A session whose client did not declare the form elicitation capability (`getClientCapabilities()`) gets an
  immediate `deny` with a cause that makes the write fail with an `APPROVAL_DENIED` text (at most 256 bytes) naming
  the permission setting to set to Always allow, or saying to open a GM tab. No waiting.
- The 120 s approval limit (`APPROVAL_WAIT_MS`) applies to the question; the call's reply hold
  (`bridge:replyWait`) keeps the call alive meanwhile, as for the pop-up.
- Routing is unchanged: `ROUTE_ORDER` prefers the agent, so while the agent is ready every call runs in the agent
  browser and the owner's open tab sees no pop-ups. A human tab only runs a call (and shows its pop-up) when the agent
  is down or the session asks for `?endpoint=human`. This is the screen-space goal.
- "Approve for this turn" keeps its current meaning: a grant of those area and action keys to that connection key for
  `TURN_GRANT_MS` (5 minutes) on the client that runs the writes.
- One question at a time per session, first come first served, re-checking turn grants before each, as the window
  queue does.

### 6.5 Documentation

- `docs/PLAN.md`: M8 and M9 merged into this M9; D2 edited in place (installed browser default, headless shell no
  longer the default) and D3 edited in place (local agent file, optional password, no settings form or push); the
  dropped items moved (capture API to M15b) or logged in `docs/TODO.md`; the order line updated.
- README: a "Headless agent" section (create the user, the file, the start option, the no-password warning, the
  approval questions, the Claude Code client needing elicitation, memory cost about 440 to 550 MB per agent from M0
  E3).
- A new `wiretap:wiretap-agents` skill for the runner files (`docs/PLAN.md` section 6), the core skill's subsystem
  table and the skill list in `.claude/CLAUDE.md`; the write-approval, bridge and sidecar skills updated.

## 7. Tests and acceptance

- Unit: agent file parsing and every refusal; no password in any log line (logger spy over every path); browser pick
  order; the supervisor with a fake launcher (login, ready only after the registry shows the agent, `/join`
  navigation, crash, back-off timings with fake timers, reset after 5 minutes, dispose); the client service choice by
  `endpointKind`; the sidecar's `bridge:approvalAsk` checks; the elicitation message and choice mapping.
- Integration: a fake agent GM client and the SDK MCP client with an elicitation handler: approve once, approve for
  turn (second write asks nothing), deny, decline, a client without the capability (immediate refusal), a wrong
  connection key, a human endpoint sending the event, a cancel during the question.
- E2E (headless, shared Foundry): the runner logs in as an Assistant test user, identifies, and a `create_documents`
  round trip succeeds with no human tab; an update set to Ask is answered through an SDK client's elicitation handler;
  a Foundry restart through the harness, after which the agent is ready again without a human. Test users and
  documents are cleaned up per section 4.8.
- Acceptance: all of the above green; `npm test`, `npm run typecheck`, `npm run eslint`, the e2e suite and
  `npm run check:release` pass; the agent's idle memory and CPU on this machine are measured once and recorded next
  to the M0 E3 numbers.
- Context budget: no new MCP tool; the elicitation message is at most 2,000 bytes; the no-capability refusal and
  every new error text at most 256 bytes.
- Owner check (manual, once): a real Claude Code CLI session shows the question and its answer reaches the write.
  Unverified today: Claude Code's elicitation support is known only from a third-party blog post. It runs last and
  does not block the milestone: if Claude Code does not show the question, the designed immediate refusal is the
  behaviour, and the result is reported to the owner.

## 8. Left to the builder

- Module and file names inside `server/` (for example `server/agentRunner.ts`, `server/agentFile.ts`) and how the
  runner hooks into `createWiretapServer` and `dispose`.
- How the supervisor observes the registry (a subscription on `server/endpoints.ts` or polling it).
- The exact wording of log lines, the elicitation message and the refusal text, within the bounds above.
- How the e2e harness creates and removes its Assistant test user and restarts Foundry, within section 4.8 and the
  shared-resources rules. The restart test runs with no other spec in flight.

Settled facts the builder can rely on (READ): an Assistant GM user has `isGM === true` and identifies as a GM (D4);
the agent file's folder comes from `defaultConfigRoot()` (`server/mcpConfigFile.ts`, from `import.meta.url`), the
same in `full` and `mcp-only` modes.
