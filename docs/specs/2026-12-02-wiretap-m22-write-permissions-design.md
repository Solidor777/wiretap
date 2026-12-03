# Wiretap: write permissions with GM approval, and images from add-on tools — design

Date: 2026-12-02. Status: design for owner approval. Milestone: the first of two (this one is Wiretap core; the second
is the `wiretap-markup` add-on, designed in that repository).

## Intent and why

The owner wants agents to mark up maps through an add-on module (`wiretap-markup`), and wants that add-on to prove
out the add-on framework. Two things the add-on needs do not exist in Wiretap today:

1. **Images from add-on tools.** A tool registered by an add-on (or shipped as a client script) reaches the agent as
   text only: `makeRegistryToolHandler` in `server/mcp.ts` wraps the client's result in one text item. The sidecar's
   result enforcer already checks PNG images (`server/resultBudget.ts` `checkImages`), but nothing on the client route
   can produce one.
2. **Deletion the GM can approve in the moment.** Today deletion is an on/off gate (`allowDelete`, closed by default).
   Markup replaces its own earlier walls, which is a deletion. The owner does not want an always-open switch; the owner
   wants the GM asked, with a choice that avoids being asked over and over.

While walking through (2) the owner widened it: the same three-way permission applies to **changing** and **deleting**
documents in three areas (world, maps, compendiums), each with an agent-supplied reason shown to the GM.

## Goals

- Add-on and shipped client tools may return PNG images, under the same limits as Wiretap's own image results.
- Six world-scope GM settings, each **Always allow / Ask / Always deny**, default **Ask**:

  | Area | Changes | Deletes |
  |---|---|---|
  | World (documents outside scenes and packs) | ask | ask |
  | Maps (scenes and everything embedded in a scene) | ask | ask |
  | Compendiums (anything inside a pack) | ask | ask |

- **Ask** opens a Foundry dialog for the GM with three buttons: **Approve this request**, **Approve for this turn**,
  **Deny**.
- **Approve for this turn** lasts **5 minutes** and covers **only the agent connection that asked** (owner ruling:
  Wiretap cannot see agent turns, so a time window per connection stands in for one).
- Every write tool accepts an optional **reason** the agent writes for the GM; the dialog shows it.
- The dialog sizes to its content and scrolls past a maximum height.
- One dialog per tool call. Bulk calls already exist: `delete_documents` takes a list of uuids and guards the whole
  call before writing anything; a `batch` likewise gets one dialog listing every area that needs approval.

## Non-goals

- Creating documents is **not** a change and needs no approval (owner ruling). It destroys nothing and can be undone by
  deleting.
- The other gates are unchanged on/off switches: macro execution, user writes, setting writes, file upload, ownership
  writes, module configuration writes, pack deletion, any-folder backups, agent scripts, allowed plugin modules.
- No prompt inside the agent's own client (for example Claude Code's permission prompt). The owner chose the Foundry
  dialog because it works with any agent client and can show what will change.
- No backup API for add-ons. Backups stay agent-driven (owner ruling): the markup guide skill tells the agent to back up
  a scene's walls before committing.

## Anti-goals (a failure even if it works)

- Approval fatigue: a dialog per document, or per call inside one bulk operation.
- An approval that leaks: one agent's "for this turn" letting a different agent connection write.
- An open door by default: any setting defaulting to Always allow, or a dialog that times out into an approval.
- A write that happens before the GM answers, or partly happens after a Deny.

## Constraints

- Project rules (`.claude/CLAUDE.md`): no backwards compatibility, so `allowDelete`, `allowReplace` and
  `allowCompendiumWrites` are **removed**, not aliased; TDD; no dynamic imports; the dialog is Svelte 5 mounted on
  ApplicationV2 with no `:global` styles; e2e waits within the 1,000 ms rule (a test answers the dialog itself, it
  never waits on a human).
- Security-boundary and protocol work: per the project rules this milestone uses `buddy-checking` with the two
  Wiretap reviewers.
- Socket.IO messages are bounded at 1,000,000 bytes (`maxHttpBufferSize`). One image may carry up to 1,000,000 base64
  characters (`IMAGE_DATA_MAX_BYTES`), so the real ceiling for an image coming from the client is a little lower than
  the enforcer's; best practice is one image per result and a longest side of 1,280 px (`IMAGE_MAX_PER_RESULT`,
  `IMAGE_MAX_SIDE_PIXELS`, warnings only).
- `guardWrite` (`src/bridge/scripts/writeGuard.js`) is synchronous and is the single judge of writes. Asking the GM
  makes the decision asynchronous.

## Approaches considered

- **A. Core first, then the add-on, as two milestones (chosen).** This milestone changes Wiretap alone and is reviewed
  as the security work it is; the add-on then builds against a finished core, which is the real test of the add-on
  framework.
- B. One combined milestone across both repositories. Rejected: harder to review apart, and the core design would be
  shaped by one add-on's needs.
- C. Images first, add-on next, permissions last. Rejected: the add-on would ship on the old delete switch and be
  reworked, a temporary hack the project rules forbid.

Within this milestone, the "ask" channel was chosen as a Foundry dialog (over the agent client's prompt), and "this
turn" as 5 minutes per agent connection (over "until disconnect" or "the next N calls").

## Design decided with the owner

### Permission settings

- Six world-scope settings, GM-only, each a choice of `allow`, `ask`, `deny`, default `ask`. Names are the
  builder's, in the existing gate naming style.
- **Changes** means updates and replaces (`update_documents`, `replace_document`, and those inside a `batch`).
  **Deletes** means deletes (`delete_documents`, those inside a `batch`), and, as today, an update or replace that
  removes embedded documents also counts as a delete.
- **Area** of a write:
  - a document inside a compendium pack → Compendiums (a scene stored in a pack is a compendium write);
  - a `Scene` or any document embedded in a world scene (walls, lights, sounds, tiles, drawings, regions, notes,
    templates, tokens) → Maps;
  - any other world document → World.
- `deny` refuses with `GATE_DENIED` and a message naming the setting. `allow` passes. `ask` asks.
- A dry run never asks (it writes nothing), as today's gates do not apply to dry runs.

### The approval dialog

- Opens on the GM client that runs the write. Shows: the agent's reason (if any); per area, the action (change or
  delete), the count, the document types, and the first few names; the scene or pack involved.
- Buttons: **Approve this request**, **Approve for this turn** (label says "for 5 minutes"), **Deny**.
- Closing the dialog, or no answer within the call's time limit, is a **Deny**. Nothing is written before the answer.
- Sizes to its content up to most of the screen height, then scrolls.

### "Approve for this turn"

- Records an approval for that **agent connection** and that **area and action**, expiring 5 minutes after the click.
  Other connections still get asked. (Whether one click covers only the asked area/action or every area in the dialog
  is a builder call; the owner's intent is fewer dialogs without leaking between agents.)

### Reason

- An optional `reason` string argument on every write tool (`create_documents` included for uniformity is the
  builder's call; creates never ask, so a reason there has no reader). Proposed limit 500 characters.

### Images from client tools

- A client tool's handler may return images alongside its text; the sidecar passes them through the existing image
  checks unchanged. This is a public plugin API change: the plugin API documentation and the example plugin show it.


## Builder-check answers (designer's calls, under the owner's delegated authority)

A fresh reader raised these; each is settled here.

1. **Ask timeout.** An ask waits for the GM up to 120 seconds, then counts as Deny and the dialog closes. The call's
   time limit is extended to cover the wait, so the agent never sees a timeout while the dialog is still open. If the
   call is cancelled, the dialog closes as a Deny.
2. **Which GM.** The dialog opens on the GM client that runs the write, which is the bridge endpoint the sidecar picked.
   No answer counts as Deny.
3. **"Approve for this turn" scope.** It covers every area and action listed in that dialog, for that connection, for
   5 minutes.
4. **Connection identity.** The sidecar sends an opaque key for each MCP session with every tool call. The agent can't
   see or choose it. Grants live in the GM client's memory. A page reload or a new MCP session drops them, which fails
   safe.
5. **Other write paths.** Every write goes through the one judgement: shipped scripts, plugin tools through
   `ctx.core`, agent-saved scripts, and `restore_backup`. An approval of one request covers the rest of that tool
   call for the approved areas and actions. A plugin tool that writes in several chunks therefore asks at most once per
   call, plus once for any area or action not yet approved.
6. **After the answer.** The write re-checks its targets after the GM answers. If the set changed, it refuses instead
   of writing.
7. **Concurrent asks.** Dialogs queue, one at a time. Grants are checked again before each queued dialog is shown.
8. **Images.** PNG only. An image that would push the bridge message past the Socket.IO bound is refused on the client
   with an `IMAGE_LIMIT` error, before sending.
9. **Reason.** One reason per tool call, batches included. It is shown as plain text and is never stored.
10. **Old settings.** The three old gates are removed. A world that had them open now asks, which is intended.

## Left to the builder

- The exact result shape for images from a handler, and how it crosses the bridge.
- How the GM client learns which agent connection made a call (the bridge invoke payload carries no session today;
  an opaque per-session key from the sidecar is the likely route).
- Making the write judgement asynchronous without letting a write slip between the answer and the write.
- How plugin tools' writes (they use `ctx.core`), agent-saved scripts and `restore_backup` route through the same
  judgement.
- Setting names, localisation strings, dialog layout within the project's UI rules.
- Updating README, the guide skill `skills/wiretap`, PLAN.md, and the `wiretap-*` codebase skills (write guard,
  writes, scripts, plugin API, MCP bridge, client).
