# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Approval text] Unicode direction controls (U+202A-202E, U+2066-2069) and zero-width characters in agent text (the
  reason, document names, the approval detail) are shown as is in the approval window and the MCP approval question.
  `CONTROL_PATTERN` in `shared/logText.js` removes only C0/C1 controls and line separators, and the window cleans
  nothing. A right-to-left override can visually reorder the text after it, so the GM may read a value other than the
  one sent. Markup cannot get in (Svelte text binding). Found by the two-reviewer check of the approval detail line.
- [Write guard] `DATA_URI` in `src/bridge/scripts/writeGuard.js` matches only base64 data URIs, so a non-base64
  `data:image/svg+xml,...` source gets past the `allowFileUpload` gate in every create and update path. Found by the
  code review of `place_tiles`.
