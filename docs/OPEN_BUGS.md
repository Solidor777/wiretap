# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).
- [e2e harness] When a spec's `beforeAll` hook passes Playwright's 60 s hook limit after it has started its e2e
  sidecar (`tests/e2e/gateSidecar.mjs`), the sidecar is left running on ports 31416, 31418 and 31419, and every later
  spec fails with "port 31416 still occupied". One slow spec under CPU load (`macroTools.spec.js`, `packTools.spec.js`)
  turned into 15 more failures. Found by the M24 full e2e run.
