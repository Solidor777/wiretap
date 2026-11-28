# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

## Skill review: two GM clients deciding within one save round trip can lose one decision

- **Seen (by review, read from the code):** each client writes the whole `wiretap.skillDecisions` list, and the
  server keeps the last write. The shared decision store runs one client's writes one at a time, but two GM clients on
  different computers that save within one round trip can each write a list without the other's decision.
- **Status:** owner decision; both fixes are design changes. Options: send every decision write to the active GM
  through a Foundry user query (the sheet queries use this pattern), or store one setting per skill.

## Backup e2e: delete_backup test hit the 60,000 ms test limit in a full run

- **Seen (2026-11-28, full `npm run test:e2e` at `27c4f70`):** `tests/e2e/backupTools.spec.js` "delete_backup moves
  the file to the recycle bin, and a second delete is BACKUP_NOT_FOUND" timed out at 60,000 ms with `MCP error -32000:
  Connection closed`. Its afterEach then reported that `delete_backup` of the test's backup returned
  `BACKUP_NOT_FOUND` while the file still existed. The five backup tests before it took 32.0 to 35.0 s each. It was the
  only failure: `test-results/` held one folder (the end of the run's output was cut).
- **Rerun:** the spec alone, right after: 7 passed in 4.8 minutes. CPU load was 68 % before it started, and Google
  Drive's sync process used the most CPU time on the machine.
- **Status:** cause not measured; one sample. Not excluded: a slow or stuck recycle-bin move in `server/backups.ts`
  under load, a file another process held open, or a test teardown problem. Most of each test's 32 to 35 s is not yet
  explained.
