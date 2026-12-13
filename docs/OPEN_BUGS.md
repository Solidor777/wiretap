# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

## edit_tokens and place_tokens do not report a condition or combatant a module kept from being added

- **Is:** when a module's hook stops the creation of a condition effect or a combatant, the agent is not told.
  `edit_tokens` counts the token in `changed`; `place_tokens` lists the token as placed and says nothing of the
  condition or combat. The write log line is right: it names only what Foundry created.
- **Where:** `editTokens` in `src/bridge/scripts/tokenEdits.js`, `placeTokens` in `src/bridge/scripts/tokens.js` and
  `addToCombat` in `src/bridge/scripts/combat.js`.
- **Owner decision:** `place_tokens` has no field for a placed token whose condition or combat add failed, so its
  result needs a new one.
- **Found:** 2026-12-13, by reading the code; not reproduced by a test.
