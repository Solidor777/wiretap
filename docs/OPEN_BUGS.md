# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Secrets in test output] A failing sidecar unit test in `tests/unit/sidecarPty.test.js` that asserts on the `spawn`
  mock prints the whole spawn options object, and with it every environment variable of the test process (access
  tokens included), into the vitest output. Nothing is written to a file. Seen 2026-12-18 during a failing run.
  Likely fix: the tests' spawn mock records only the fields a test checks (command, args, cwd) or the assertions
  compare those fields, so a failure diff never holds `env`.
