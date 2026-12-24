# Wiretap TODO

## AI bridge roadmap (terminal-relay design)

- [ ] Check `describe_schema` on dnd5e in a throwaway world of its own, writes included. Kept by the owner. Foundry
      refuses the installed copy, a source checkout without its built `dnd5e.css`; only its data models were read
      (`experiments/2026-12-24-describe-schema-systems.md`). pf2e and draw-steel are done

## After M7: ideas from the foundry-vtt-mcp survey

Accepted by the owner; each needs a design walkthrough when picked up. The survey is kept outside the repository.
Every item stays system agnostic; game-system support goes in separate add-on modules that depend on Wiretap, after
Wiretap is done.

- [ ] Low priority: a player roll-request chat card, chat spoken as a token with whispers that fail on an ambiguous
      name, and installers.

## Deferred (later)

- [ ] File tools beyond listing user data (not built in M23): uploading files, file previews (names are enough for
      now), and file sources other than Foundry user data (core `public` files, S3)

## Add-on skills (optional later work)

- [ ] Optional (owner: not needed now): a sidecar watcher that restores the skill folder when anything but Wiretap
      changes it, so an agent edit inside `skills-<mcpPort>/` in Wiretap's data folder cannot load a skill that skipped
      the review until the next sync (the README states this limit today)
