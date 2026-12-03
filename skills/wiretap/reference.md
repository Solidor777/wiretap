# Wiretap: more detail

Facts the main guide leaves out, by tool.

- **`mcp__wiretap__delete_pack`.** Deletes the pack and every document in it for good: there is no undo, so back the
pack up first. Its `dryRun` preview lists how many documents the pack holds.
- **`mcp__wiretap__restore_backup`.** `dryRun` checks the real gates and write permissions, as a real run would, and
writes nothing. Embedded documents below the first level (an effect on an item inside an actor) get default ownership.
