# Wiretap documentation index

Living documents are updated as the work changes; historical records are kept as written and are not edited to track
the current code (the `wiretap:wiretap-*` skills of the user-scope plugin `wiretap@personal-skills` describe the current
code).

## Living documents

| File | Contents |
|---|---|
| [`PLAN.md`](PLAN.md) | Forward-looking plan: goals, context-budget design, decisions log, architecture, risk gates, milestone specifications, risks, deferrals. |
| [`PROGRESS.md`](PROGRESS.md) | Work history: milestone completion table (dates, commits, results), M0 outcomes and deviations, calibration results, plan revision history. |
| [`TODO.md`](TODO.md) | Deferred-work backlog. Bugs never go here. |
| [`OPEN_BUGS.md`](OPEN_BUGS.md) | Currently open bugs. |
| [`POST_WORK_FINDINGS.md`](POST_WORK_FINDINGS.md) | Gotchas and anomalies found in post-work review. Not a to-do list. |

## Historical records

| Path | Contents |
|---|---|
| [`CLOSED_BUGS.md`](CLOSED_BUGS.md) | Fixed bugs with their cause, fix and measurements. |
| [`specs/`](specs/) | Design specs, one per feature (dated `YYYY-MM-DD-wiretap-<topic>-design.md`); the source for the matching plan. Also `2026-10-completed-milestone-specs.md` (specifications of completed and dropped milestones, moved out of PLAN.md) and `2026-10-d21-agent-script-permissions-analysis.md` (D21 analysis). M23 (find, see and safety): `2026-12-05-wiretap-find-see-safety-design.md`. M24 (build scenes and query): `2026-12-05-wiretap-build-scenes-query-design.md`. Terminal buttons and answer buttons (D44): `2026-12-15-wiretap-terminal-buttons-design.md`. Backlog fixes: `2026-12-18-backlog-fixes-design.md`. |
| [`plans/`](plans/) | Step-by-step implementation plans written from the specs (dated `YYYY-MM-DD-wiretap-<topic>.md`). The M23 plan is `2026-12-05-wiretap-m1-find-see-safety.md` (its name keeps the spec's "milestone 1 of four" numbering); the M24 plan is `2026-12-08-wiretap-m24-build-scenes-query.md`; the terminal buttons plan is `2026-12-16-wiretap-terminal-buttons-plan.md`; the backlog fixes plan is `2026-12-18-backlog-fixes.md`. |
| [`experiments/`](experiments/) | Measured results of experiments and live checks: `2026-10-m0-results.md` (M0, Foundry behaviour), `2026-10-m3-results.md` (M3, live MCP sessions with `claude`), `2026-10-m4-keyfields.md` (M4, provenance of the compact-view key-field lists), `2026-10-context-cost-model.md` (context cost measurements behind the budgets), `2026-10-m0-raw-socket-boundary.md` (why raw-socket writes are not used), `2026-11-26-m20-add-dir-results.md` (M20, Claude Code loading skills from an `--add-dir` folder), `2026-12-m12-token-calibration.md` (M12, live token counts of the 32 tools), `2026-12-24-describe-schema-systems.md` (`describe_schema` on pf2e, draw-steel and the data models of dnd5e). |
