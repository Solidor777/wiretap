# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Write tools] `create_documents` with `documentName: 'Setting'` and a `key` that a stored Setting already has
  reports success but changes nothing the game reads. MEASURED on Foundry 14.364 (a throwaway `world.*` key in the
  `test-titan` world, cleaned up afterwards): Foundry has no unique-key check, so the create adds a second Setting
  document with the same key; the first value stays stored and `getSetting` keeps returning it, before and after a
  reload. The agent is told its write worked, and the dead copy takes effect only if the first one is deleted later.
  Nothing is overwritten, so the tool's no-overwrite promise holds.
