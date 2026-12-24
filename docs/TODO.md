# Wiretap TODO

## AI bridge roadmap (terminal-relay design)

- [ ] `describe_schema` was exercised against the titan system and the core classes only; the walker on other systems'
      custom field classes is unverified (an unknown class is reported as a leaf with its class name). Kept by the
      owner: check it on the installed dnd5e, pf2e and draw-steel systems, each in a throwaway test world

## After M7: ideas from the foundry-vtt-mcp survey

Accepted by the owner; each needs a design walkthrough when picked up. The survey is kept outside the repository.
Every item stays system agnostic; game-system support goes in separate add-on modules that depend on Wiretap, after
Wiretap is done.

- [ ] Low priority: a player roll-request chat card, chat spoken as a token with whispers that fail on an ambiguous
      name, and installers.

## Deferred (later)

- [ ] File tools beyond listing user data (not built in M23): uploading files, file previews (names are enough for
      now), and file sources other than Foundry user data (core `public` files, S3)

- [ ] The capture status line (`src/components/CaptureControl.svelte`) is a polite live region in both panels, so with
      the pop-out open and the sidebar tab visible a capture change may be announced twice

## Add-on skills (optional later work)

- [ ] Optional (owner: not needed now): a sidecar watcher that restores the skill folder when anything but Wiretap
      changes it, so an agent edit inside `skills-<mcpPort>/` in Wiretap's data folder cannot load a skill that skipped
      the review until the next sync (the README states this limit today)
