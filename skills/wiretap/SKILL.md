---
name: wiretap
description: Use when working with the live Foundry VTT world through the Wiretap MCP server (tools named mcp__wiretap__*), for example reading, creating, updating, replacing or deleting documents, copying documents by uuid, backing up or restoring documents, opening or closing sheets, rolling dice or drawing from a table, running a macro, creating or deleting a compendium pack, browsing or finding files, viewing a scene as an image, resetting a scene's fog, or reading a large stored result.
---
Wiretap acts on the live Foundry world via a connected GM's browser; with none, a call fails with `NO_ENDPOINT`,
naming what to start. Undeclared arguments are refused. `mcp__wiretap__read_skill` lists and reads the add-on guides.
Deletes, packs, restores: see `reference.md` beside this file (`read_skill` `name: "wiretap"`, `file: "reference.md"`).
- **Read a document.** `mcp__wiretap__get_document` with `uuid`, or `documentName` and `id` (plus `parentUuid` if
embedded, `pack` if in a compendium). Default: a compact view (name, type, `version`, key fields, embedded `[id, name,
type]` rows; `cut: true`: data left out, not just a name shortened with "…"); `paths` (like `items.*.name`, keyed by
`_id`; `derived: true` reads prepared values) and `fields` give `version` too; `mode: "full"` gives all (large becomes a
handle). `version` hashes all you can read, embedded too; `ifChanged: <version>` gives `{unchanged: true}` (derived vs
derived). `maxBytes` allows up to 16,000. `partial: true` (any read): even a full export lacks part. Passwords,
credential and `wiretap.*` settings are unreadable; secret-named setting and flag keys are dropped.
- **Find documents.** `mcp__wiretap__list_document_types` lists classes and subtypes. `mcp__wiretap__search_documents`
needs `documentName`; narrow with `type`, `query` (name text), `filters` (`path=value`), `pack` or `parentUuid`. Rows
are `[uuid, name, type]`, 20 per page by default (`limit`); follow `nextCursor` as `cursor`, also after a `cut`.
`mcp__wiretap__describe_schema` (`documentName`, `subtype`; `path` narrows it) shows the data shape to create.
- **Files, views, fog.** `mcp__wiretap__browse_files` lists a user-data folder; `mcp__wiretap__find_files` finds files
by `name` (text or `/regex/`) below `path`. `mcp__wiretap__view_scene` draws a scene level as a PNG with numbered walls,
tokens, tiles, lights. `mcp__wiretap__reset_fog` (`scene`) resets its fog for all; no undo; asks as a map delete.
- **Create documents.** `mcp__wiretap__create_documents` takes `documentName` and `data`: one JSON object text each,
e.g. `["{\"name\":\"Bob\",\"type\":\"npc\"}"]`. Add `parentUuid` if embedded (an Item in an Actor), `pack` for a
compendium, `keepId` to keep each `_id`. Ack: `{uuid, name, type}` each; `paths` adds those paths. With `idempotencyKey`
(up to 64 letters, digits, `._:-`) a retry after a timeout gets the first ack; same key, other data:
`IDEMPOTENCY_CONFLICT`. **Copy documents.** Pass `fromUuids` (world, embedded or compendium, of `documentName`) instead
of `data`, plus `pack` or `parentUuid` as for `data`: one call; the source body never enters your context. A copy gets a
new `_id` (unless `keepId`), no `folder`, `sort` or `flags.wiretap`, not its source's ownership: Foundry makes the
creating user OWNER. A `User` cannot be copied; rename or adjust a copy with `update_documents`. **Build an actor** in
two calls: the Actor, its items and effects inline in `data`, then `documentName: "Item"`, `parentUuid` the new actor,
`fromUuids` the compendium items. **Re-read only on change:** pass a `get_document` result's `version` as `ifChanged`.
- **Update documents.** `mcp__wiretap__update_documents` takes `updates`, one patch per entry: `uuid`, `path`, `value`
(JSON text, so a string is `"\"x\""`) and `op`: `set` merges (default), `replace` swaps the whole value, `delete`
removes the field (no value). Entries with one uuid form one update; embedded ones use `items.<_id>.system.x` (ids from
`get_document`; no wildcards; `_id` itself is never a path). Ack: `{uuid, changed}`; `changed: []`: Foundry applied
nothing (no change, or a hook cancelled it). `dryRun: true` on a write previews it (even with every gate closed); on
`mcp__wiretap__delete_documents` (irreversible) it lists what would go.
- **Replace and batch.** `mcp__wiretap__replace_document` takes `uuid` and `data`, the JSON text of a full read,
changed: each top-level field is replaced, so one left out resets to its default (omit `items`: they go; omit `flags`:
other modules' flags go). Leave `ownership` out; `_id`, `sort`, `folder` stay. Not for Users: use `update_documents`.
`mcp__wiretap__batch` takes `creates` (`documentName`, `data`, `parentUuid` each), `updates` (patches) and `deletes`,
run in that order; an unlisted key (`parent` for `parentUuid`) is refused. Not atomic: Foundry checks all first, stops
at the first failure and keeps what it did; `WRITE_NOT_APPLIED` says "N of M operations applied". Rows follow the
entries. `actAs` (a user id) on a write only checks that user's permission first (`ACT_AS_DENIED`).
- **Compendium packs.** `mcp__wiretap__create_pack` (`label`, `type` a document type like `Actor`, optional `name`)
makes an empty world pack. `mcp__wiretap__delete_pack` (`id` is `world.<name>`) removes an unlocked world pack and every
document in it; needs `allowPackDeletion`; Claude Code prompts on every call (per its docs; untested here). `dryRun`
works with every gate closed. `PACK_LOCKED`: the GM unlocks it; `PACK_NOT_FOUND`; system and module packs refused.
- **Changes and deletes may need approval.** `update_documents`, `delete_documents`, `replace_document`, `batch` and
`restore_backup` may ask (not creates or `dryRun`; up to 120 s) in a GM tab's window, or the user in your MCP client
on the headless agent. Pass a short `reason` (at most 500 characters); delete related items in one call.
- **Backups.** Before a bulk update (about 10+ documents), any `replace_document`, delete or `delete_pack`, or a
document-changing `execute_macro`, make or offer `mcp__wiretap__backup_documents`: `uuids` (an embedded one saves its
parent) or one `folderUuid`, `documentName` or `pack` (`pack` before `delete_pack`), and a `note`. Tell the user its
`file` and `folder` (`default`: the module's `.wiretap/backups`; `setting`: the GM's folder).
`mcp__wiretap__list_backups` lists them and `mcp__wiretap__delete_backup` moves one to the recycle bin, both also with
no GM (default folder only). Another `folder` needs `allowBackupAnyFolder`. `mcp__wiretap__restore_backup` (`file`,
`uuids`, `dryRun`) only if the user asks: not atomic, hooks run. `allowOwnershipWrites` if ownership differs or to
re-create a deleted document; a pack must be unlocked. Whole world: Foundry's setup screen, world shut down.
- **Save a script.** Code sent twice: `mcp__wiretap__save_script` (`name`, `description`, `inputSchema`: a JSON Schema
object, `code`: async function body of ctx, args, `requires`, `mutates`) makes the tool `agent__<name>`; each save makes
a version. Needs `allowAgentScripts`; the human sees the code. `mcp__wiretap__disable_script` (`name`) turns one off.
- **Read a large result.** A result over 8,000 bytes comes as `{"handle", "bytes", "summary"}`. Call
`mcp__wiretap__read_handle` with that `handle` and `paths` (`*` is one wildcard over a list), or `offset` and `length`
for non-JSON text, or a larger `maxBytes`. A handle expires after 30 minutes unused (`HANDLE_NOT_FOUND`). To write a
stored full read, give `"handle:<handle>"` as a `data` text of `create_documents` or `replace_document`; the gates still
judge it (`HANDLE_TOO_LARGE` past 64,000,000 bytes in all; `HANDLE_NOT_DOCUMENT` if it is not one document).
- **Sheets, dice and macros.** `mcp__wiretap__open_sheet` with `uuid` opens a sheet on the client running the call, or
with `userId` on every tab that connected user has open (who needs OBSERVER; the first answer is reported);
`mcp__wiretap__close_sheet` with the same arguments closes it there. With no human connected no one sees a sheet: read
the data instead. `mcp__wiretap__roll` takes a `formula` (no `@` references), `mcp__wiretap__draw_table` a RollTable
`uuid` (drawn results are marked); `toChat` (default false) posts to chat. `mcp__wiretap__execute_macro` runs a Macro
`uuid` for `actorUuid` / `tokenUuid` (on the viewed scene), needs `allowMacroExecution` and returns its value within
`timeoutMs` (default 8 s). A null chat `value`: no message of its own, or its command failed; a `/macro` or a module may
have. `tooLarge: true` (with `bytes`): it ran, its value dropped: that alone does not show it worked.
- **Errors you may meet.** `ARGS_INVALID` (names the argument), `DOC_NOT_FOUND`, `DOC_EXCLUDED`, `PATH_*`,
`CURSOR_INVALID`, `SCRIPT_BUSY` (retry), `VALIDATION_FAILED` (up to 10 failures and the count; nothing written),
`TABLE_EMPTY` (nothing left to draw), `MACRO_FAILED` (did not compile, so nothing ran; or threw, so it may have partly
run), `USER_OFFLINE`, `SHEET_DENIED` (no OBSERVER), `SHEET_UNAVAILABLE`, `SHEET_QUERY_FAILED`, `DELETE_REFUSED` (the
signed-in user or last GM), `BACKUP_NOT_FOUND`, `BACKUP_BUSY` (one at a time; retry). `RESULT_TOO_LARGE`: read with
`paths`. `WRITE_NOT_APPLIED`, `SCRIPT_TIMEOUT`, `ENDPOINT_TIMEOUT`, or your MCP client giving up before `timeoutMs` (a
macro may run on): it may still have applied; check before retrying. `GATE_DENIED`: a GM setting is closed
(`allowMacroExecution`: execute_macro, writing macro code; a write permission set to Always deny; others), or the write
is never allowed (a `wiretap.*` setting, a User password, the `flags.wiretap` scope, erasing `flags`). Tell the user
which setting; you cannot open it. `APPROVAL_DENIED`: the GM or user said no, or your MCP client cannot ask (the text
names the settings); ask the user before retrying. `APPROVAL_STALE`: targets changed while asked; read, then call again.
