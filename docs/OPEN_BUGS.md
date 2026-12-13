# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Conditions] When one `edit_tokens` or `place_tokens` call turns on two conditions that exclude each other in the game
  system (half and three-quarters cover on dnd5e), the second replaces the first and the result reports no failure. No
  condition from before the call is lost, and the write log lists the replaced effect. READ, not reproduced live. Found
  2026-12-13 in a review.
