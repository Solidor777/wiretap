# Changelog

## 1.0.0

The first public release.

- A Wiretap tab in the sidebar, for GMs only, with a real terminal that runs `claude` already connected to Wiretap's
  tools, buttons for common commands and saved prompts, and a panel that answers Claude's questions.
- Tools that let an agent read, search, create, change and delete documents, in the world and in compendiums; place and
  edit tokens, tiles and conditions; look at scenes and at elements of the page; roll dice, draw from tables, run macros
  and open sheets.
- Safety for the GM: risk gates that start closed, six write permissions that ask before a change or a delete, document
  backups kept outside the world, and a log of every tool call that writes.
- A headless agent that signs in as its own Foundry user, so agents can work without a GM's browser tab.
- Scripts an agent saves as new tools, and an API for other modules to add tools and guide skills.
- An MCP endpoint for other clients, with a small mode (`?tools=dispatcher`) that lists a few tools and loads the others
  on request.
- The sidecar needs Node.js `^22.18.0 || >=24.0.0`. It keeps its files in `<user data>/Wiretap` and accepts only the
  Foundry page at the address in Foundry's configuration, or the one `WIRETAP_FOUNDRY_ORIGIN` names.

## 0.0.2

Not published.

- Terminal buttons: while the terminal runs `claude`, a second row of buttons types Stop (Esc), Compact (`/compact`) and
  New session (`/clear`, after a confirmation), and a list of saved prompts pastes the picked prompt into Claude's
  input box as one bracketed paste (the markers are always sent). The prompts are edited in their own window and kept
  per browser.
- Answer panel: Claude's questions and permission requests reach the Wiretap tab through hooks the sidecar adds to a
  wired `claude` launch (`claude-settings-<mcpPort>.json` in Wiretap's data folder, the route `/claude-hook`). An
  option, a Submit or Allow and Deny answers them; the terminal can answer them too, whichever comes first. A command
  that passes its own `--settings` gets no panel.
- ctx.core.approveChange and ctx.core.stopIfCancelled: a plugin tool asks the GM to approve a change that is not a
  document, under the write permission settings.
- ctx.core.approveChange: Approve for this turn is kept per add-on (`<area>.<action>@<moduleId>`); it covers neither
  document writes nor another add-on's questions, and a document write's turn grant does not cover it.
- ctx.core.approveChange refuses with ARGS_INVALID a label or type that is blank once cleaned for the question.
- The approval detail line is never cut or refused for its length: the approval window scrolls a long detail in its
  own box while the buttons stay in view, and the agent client's question carries it whole. update_matching no longer
  refuses long changes; when its detail passes 500 characters, its result (and a dry run's, in advance) starts with
  `warnings` telling the agent the GM was shown a long change.
- The refusal of a value that starts like a data URI while allowFileUpload is closed now says that the value starts
  like an inline file ("data:" followed later by a comma), that this counts as a file upload, and that the agent can
  reword the start of the text or ask the GM to allow file uploads.
- place_tiles accepts only an image path in the Foundry data or an address of a bucket on the world's S3 storage; any
  other address (another website, a local-network address, a protocol-relative address, a data URI, or an S3 address
  whose `..` or `%2e%2e` path segments leave the bucket) is refused with ARGS_INVALID before any image loads.
- place_tokens judges every compendium actor of the call with no world copy exactly as a create_documents fromUuids copy
  of it is judged (the write guard and Foundry validation) before it imports any of them; a refusal imports nothing and
  places no token, with the guard's own code and text.
- edit_tokens asks a condition turned off as a change of the token's actor in the actor's area (World changes for a
  linked actor, Map changes for an unlinked one), not as a delete; removing a token from combat is still asked as a
  World delete.
- place_tokens and edit_tokens read every token's size by Foundry's own token size rule (TokenDocument#getSize) when
  they spread tokens, and on a hex grid take a token's spaces from Foundry's own hex token shape for its size and shape,
  so a large hex token covers exactly the spaces it covers in Foundry; a new token's rectangle uses the grid's hex width
  and height. place_tokens plans a new token with the shape Foundry gives it on that scene (an ellipse on a hex grid).
- search_documents refuses a sorted call that its scan or export cap would cut (SORT_INCOMPLETE) instead of ordering
  only the documents it read; the refusal says which cap stopped it and how to go on: at the scan cap, narrow the scope
  (parentUuid, parentType or pack), since filters do not shorten the scan; at the export cap, narrow type or query; or
  call again with fullSort and timeoutMs. fullSort: true lifts both caps for a sorted call, so the order is exact, and
  its result starts with a warning naming how many documents it read. search_documents takes the shared timeoutMs
  argument. An unsorted search is unchanged.
- update_matching: a real run's result over its budget keeps changed, failed and failures in view and puts only rows,
  the list of changed documents, behind a handle the agent reads with read_handle; the write log still names every
  changed document. The rule is the sidecar's, for update_matching only; every other tool's over-budget result is still
  one handle.
- The write log names every document place_tokens, edit_tokens and place_tiles write (tokens, tiles, an imported actor,
  condition effects created or deleted, a created combat, combatants added or removed). They send the uuids in a
  separate writtenUuids field of their answer, which the sidecar reads for the log line and removes before the agent
  sees the result.
- The write log line of a call that fails after it wrote something, an agent-saved tool's included, names the documents
  already written (the first 20 uuids and the full count). The GM client sends them beside the error, for the log only;
  the agent sees the same error as before. A call whose GM client never answers cannot name its writes, and neither can
  a failed batch name a compendium write.
- edit_tokens reports a token as failed (WRITE_NOT_APPLIED), no longer as changed, when a module stops the removal of
  its condition or of its combatant.
- place_tokens and edit_tokens report a token in failures (WRITE_NOT_APPLIED) when a module stops a condition or a
  combat entry from being added. place_tokens gains failed and failures for this; the token stays placed. The write log
  also names the condition items Pathfinder 2e creates.
- The allowFileUpload setting describes only data URIs in written values; it no longer names a file upload tool, which
  does not exist.
- edit_conditions: a new tool that turns conditions on or off for actors named by actor or token uuid, with no scene or
  token selection needed. It uses the same condition toggle, write permissions and single GM approval as edit_tokens,
  refuses an actor or token in a compendium, and reports failures keyed actor. edit_tokens and edit_conditions share one
  condition implementation. edit_tokens answers as before, except that a cancel between the repeats of a condition
  turn-off ends the call with APPROVAL_DENIED instead of being recorded as that token's failure.

## 0.0.1

- Initial package scaffold: Svelte 5 + SCSS + Vite build, Wiretap sidebar tab with pop-out.
