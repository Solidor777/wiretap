# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

## Backup e2e: delete_backup test hit the 60,000 ms test limit in a full run

- **Seen (2026-11-28, full `npm run test:e2e` at `27c4f70`):** `tests/e2e/backupTools.spec.js` "delete_backup moves
  the file to the recycle bin, and a second delete is BACKUP_NOT_FOUND" timed out at 60,000 ms with `MCP error -32000:
  Connection closed`. Its afterEach then reported that `delete_backup` of the test's backup returned
  `BACKUP_NOT_FOUND` while the file still existed. The five backup tests before it took 32.0 to 35.0 s each. It was the
  only failure: `test-results/` held one folder (the end of the run's output was cut).
- **Rerun:** the spec alone, right after: 7 passed in 4.8 minutes. CPU load was 68 % before it started, and Google
  Drive's sync process used the most CPU time on the machine.
- **Diagnosis (2026-11-28, measured; full report C:/Users/emper/.claude/work/m20-bugs/backup-timeout-diagnosis.md):**
  on this machine every move to the Windows recycle bin takes 31 to 60 s to return, though the file is gone after
  about 1 s. `trash`'s own `windows-trash.exe` run alone took 54.8 to 59.5 s; the VB `SendToRecycleBin` delete took
  42.1 s and the Explorer delete verb 57.6 s, so it is Windows, not the package, Wiretap or the folder. The wait did
  not follow CPU load (50 to 60 s at 27 % CPU; about 25 s, inferred, in the failed run at 68 %). Every backup test
  makes one `delete_backup` call, and beforeEach, body and afterEach share the 60 s limit, so a test is about 7 s of
  login plus one recycle wait; the delete test fails once that wait passes about 52 s. Every other backup call took
  under 160 ms.
- **The two error texts (inferred from the code and the timings):** the limit ends the test while its
  `delete_backup` still waits; afterEach then deletes the same backup, which is already in the recycle bin, so it gets
  `BACKUP_NOT_FOUND` (the earlier "while the file still existed" is very likely wrong: the file is always gone after
  about 1 s); closing the MCP client then fails the pending call with -32000 "Connection closed".
- **Still open:** what Windows waits on. Candidates: a frozen Windows Settings window (seen not responding), a shell or
  cloud-files add-in such as Google Drive's, Defender, or the Everything indexer.
- **Status:** owner decisions needed: (1) a longer per-test limit for the backup tests that recycle a file; (2)
  whether `delete_backup` should answer once the file is gone instead of waiting for the recycle call to return, since
  about 60 s here matches an MCP client's usual request timeout; (3) closing the frozen Settings window or pausing
  Google Drive, then timing one recycle again.
