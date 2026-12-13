# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Permissions] On dnd5e, `edit_tokens` can delete a condition without asking when it turns another one on. The system's
  `toggleStatusEffect` (`dnd5e/module/documents/actor/actor.mjs:3491`) deletes the other effects of the new condition's
  `exclusiveGroup`, and turning a condition on asks nothing; `place_tokens` turns conditions on too, but only on new
  tokens. The write log does not name the deleted effects. READ, not reproduced live. Found 2026-12-13 in a review.
- [Conditions] On pf2e, turning off a condition a token holds two copies of deletes one, and `edit_tokens` reports the
  condition as removed while the other copy stays. READ in pf2e 8.2.0 (`decreaseCondition` deletes one item), not
  reproduced live. Found 2026-12-13 in the same review.
