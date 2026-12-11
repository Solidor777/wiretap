# Changelog

## 0.0.2

- ctx.core.approveChange and ctx.core.stopIfCancelled: a plugin tool asks the GM to approve a change that is not a
  document, under the write permission settings.
- ctx.core.approveChange: Approve for this turn is kept per add-on (`<area>.<action>@<moduleId>`); it covers neither
  document writes nor another add-on's questions, and a document write's turn grant does not cover it.
- ctx.core.approveChange refuses with ARGS_INVALID a label or type that is blank once cleaned for the question.

## 0.0.1

- Initial package scaffold: Svelte 5 + SCSS + Vite build, Wiretap sidebar tab with pop-out.
