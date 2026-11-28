# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

## Hostile-registries session test times out in full runs

- **Seen:** `tests/integration/mcpSessions.test.js` "keeps the session and its tools working when the endpoint sends
  hostile registries" passes when its file runs alone (772 to 3,877 ms, measured at `164966c` and at `ce650fa`), but
  has timed out at the 5,000 ms per-test limit in several full `npm test` runs on this machine.
- **Status:** cause not measured. To diagnose before M20 closes: what the test waits on in a full run, and whether the
  wait is on an event or on time (`docs/TODO.md` already logs the integration polls capped at 1,000 ms).

## Add-on skills e2e: the allowed risky skill missed its 1,000 ms poll under load

- **Seen:** `tests/e2e/addonSkills.spec.js` test 3 (line 179, failing at line 234) "holds the risky fixture skill until
  the GM allows it in the review window, and holds it again once it changes": after the page reload and a click on
  Allow for the changed version, the changed `SKILL.md` was not in the skill folder within the 1,000 ms poll. Once, in
  a run with a looping `npx vitest run` loading the CPU to 82%. The same specs passed 3 runs of 4 tests each without
  the load, and the whole e2e suite passed (`ce650fa`).
- **Status:** cause not measured; one sample. Not excluded: a logic defect on the reconnect-then-allow path that shows
  only under load. A longer wait is not the fix (project rule: a wait over 1,000 ms is a defect to find).

## Skill review window: lost click, stale states, silent write failure

- Two clicks in the review window within one save round trip can lose one: each click writes a list built from the
  decisions stored at click time, and the second can read the list before the first write lands (Foundry setting
  storage race).
- An open window shows the states it read last until its next click; a decision made in another window does not
  refresh it.
- A failed write of `wiretap.skillDecisions` shows nothing to the GM.
- **Status:** reported by review, not re-measured. Files: `src/components/SkillReview.svelte`,
  `src/bridge/skillReview.js`.

## Risky-skill detection gaps

- A fence opened with three backticks, a space and then `!` is not detected as a shell power (only a `!` right after
  the backticks or tildes is).
  Unverified: whether Claude Code runs such a fence as a command; check its skills page or measure, then detect it or
  close this as not a bug.
- `shellSnippet` (`shared/skills.js`) copies the rest of the file for each fence line opened with `!`, so its
  cost grows with the square of such lines: a 260,031-byte body of 52,000 such lines inspects in 487 ms (measured with a
  scratch script).

## Test defects in the add-on skills tests

- `tests/integration/addonSkills.test.js` test 5 checks `root/.wiretap/x.md` and `root/x.md` for a `../x.md` path,
  but such a write would land at `<skillsDir>/x.md`, which the test does not check.
- The "recycles" integration test does not assert `trash.calls`.
- `tests/e2e/addonSkills.spec.js` test 1 asserts the guide is absent, which also passes when the guide has not
  arrived yet.
- `tests/unit/foundryBridge.scripts.test.js` sets the shared registry push hold and does not release it in a
  `finally`, so a failing test leaves the hold set for the next test.
- Two keep-the-folder integration tests rely on timing (one extra HTTP round trip) to show that nothing happened.
- **Status:** reported by review, not re-measured.

## Code style violations

- Lines over 120 columns: `src/bridge/scripts/registryPayload.js:9` (123), `server/toolRegistry.ts:633` (127),
  `tests/unit/skillFolder.test.js:261` and `:275`, `src/bridge/foundryBridge.js:188`, the `shippedSkill` type line
  in `src/hooks/OnceReady.js`, and the junction regex line in `tests/unit/skillFolder.test.js`.
- `src/hooks/OnceReady.js`: the doc comment breaks a line mid-sentence ("On every" at a line end).
- Untyped locals in `tests/integration/addonSkills.test.js`.
- `examples/spell-text-plugin/index.js`: `registerSpellTool` registers the guide skill too; its name says only the
  tool.
- **Status:** reported by review; line numbers as reported, not re-measured.

## e2e sidecar stop waits for one port only

- `stopSidecar` in `tests/e2e/sidecar.js` waits only for port 31416 to be freed, not the MCP port 31417, so the next
  spec's sidecar can start while the old MCP listener still holds 31417 (Inferred; no spec has failed on it).
