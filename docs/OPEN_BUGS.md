# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

## edit_tokens counts a token as changed when a module stopped its deletion

- **Is:** when a module's hook stops the deletion of a combatant or a condition effect, `edit_tokens` still counts the
  token in `changed`, so the agent is told the removal happened. The write log line is right: it names only what Foundry
  deleted.
- **Where:** `editTokens` in `src/bridge/scripts/tokenEdits.js`.
- **Found:** 2026-12-12, by reading the code; not reproduced by a test.
