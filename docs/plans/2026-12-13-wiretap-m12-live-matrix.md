# M12 Live e2e Matrix and Documentation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `parallel-subagent-development`.

**Goal:** Every built-in tool proven live through the agent browser within budget, terminal auto-wiring proven with the
real `claude`, token costs measured, README finished.

**Spec:** [`docs/specs/2026-12-13-wiretap-m12-live-matrix-design.md`](../specs/2026-12-13-wiretap-m12-live-matrix-design.md)

## Model/Effort directives

Execution method: parallel. Loop owner: the calling session. Builders: `wiretap:wiretap-coder`; group reviewers:
`wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer`; final: `sdd-final-reviewer`.

## Global Constraints

- Headless only; never the Playwright MCP tools. In-page waits at most 1,000 ms; process starts are exempt.
- No permanent delete call; no test hook in shipping code; no PII in fixtures; names start with `E2E_PREFIX`.
- Code style and comment rules of `.claude/CLAUDE.md`. No unrequested features, shims or defensive code.

## Review Focus

- A tool added later and missing from the matrix: the test fails and names it.
- A human tab still open while the matrix runs: the calls must be shown to run in the agent browser.
- A run that dies midway: the next run's sweep restores settings and documents.
- `claude` missing: the wiring test skips with a message, not a timeout.
- Another Claude client talking to the sidecar: only the launched `claude` counts as proof.

### Task 1: Agent tool matrix

**Files:** Create `tests/e2e/agentTools.spec.js`.

- [ ] Write the spec on the pattern of `tests/e2e/agentRunner.spec.js`; one budget per tool from `BUDGETS`.
- [ ] Assert: listed tool names equal the matrix's names; each call is not an error; its text is within its budget;
      each tool's result shows its effect; no human endpoint exists while the calls run.
- [ ] Show it can fail: lower one budget, and drop one tool from the matrix; both fail; revert.
- [ ] Run `npx playwright test tests/e2e/agentTools.spec.js`: passes, census zero.

### Task 2: Terminal auto-wiring

**Files:** Create `tests/e2e/autoWiring.spec.js`, `tests/e2e/wiringSidecar.mjs`; modify `tests/e2e/sidecar.js`.

- [ ] The test sidecar runs the full-mode composition and reports, on the loopback observer port, the MCP method names
      and user agent it received.
- [ ] The spec launches `claude` from the tab and asserts `initialize` and `tools/list` from `claude-code`.
- [ ] Show it can fail: launch with a command that is not wired; revert. Run the spec: passes, no `claude` left.

### Task 3: README

**Files:** Modify `README.md`.

- [ ] Complete the tool list; add "Context budget" from PLAN 2.6; check the permission guidance against PLAN 2.5.

### Task 4: Measurements (calling session)

**Files:** Create `docs/experiments/2026-12-m12-token-calibration.md`; modify `README.md`, `docs/PLAN.md`.

- [ ] Re-run `measureContext.mjs`; at most 6 Haiku runs; record bytes, tokens and the ratio.

### Task 5: Close (calling session)

- [ ] `npm test`, `npm run typecheck`, `npm run eslint`, `npm run test:e2e` in full, then `npm run build`, recycle the
      e2e chunks, `npm run check:release`.
- [ ] Update PLAN, PROGRESS, TODO, OPEN_BUGS, docs index and the `wiretap-*` skills; `graphify update .`; merge, push.

## Lanes

All lanes share the module's working tree, because the live server serves only that folder; their files are disjoint.

| Task | Writes | Shared resources | Waits on | Review group | Review timing | Risky |
|---|---|---|---|---|---|---|
| T1 | `tests/e2e/agentTools.spec.js` | live server | none | G1 | phase end | no |
| T2 | `tests/e2e/autoWiring.spec.js`, `wiringSidecar.mjs`, `sidecar.js` | live server, after T1 | none | G1 | phase end | no |
| T3 | `README.md` | none | none | G2 | phase end | no |
| T4 | `docs/experiments/`, `docs/PLAN.md`, `README.md` | live server | T1, T3 | G2 | phase end | no |
| T5 | docs, skills | all | T1 to T4 | none (final review) | phase end | no |

No plan stops.
