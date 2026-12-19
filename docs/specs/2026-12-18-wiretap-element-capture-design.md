# Wiretap element capture: design

Date: 2026-12-18. Status: approved in the walkthrough (owner rulings below); owner delegated the remaining design,
the plan and the build ("drive this autonomously").

## Intent

An agent working in Foundry meets sheets, dialogs, sidebars and module windows it was never trained on. When something
is drawn wrong, or the agent needs to know how a window is laid out, it has no way to look. This milestone adds one
general tool that lets an agent inspect any rendered element of the Foundry page, in the GM's own browser tab as well
as in the agent browser, and see why it is drawn the way it is.

It replaces the sheet-only DOM scripts of the old M15b plan (`element_size`, `sheet_layout`, `inspect_sheet`,
`screenshot`), which D37 dropped. D37 is edited in place to describe this tool.

## Owner rulings (walkthrough 2026-12-18)

1. Capture must work in the owner's GM tab, not only in the agent browser.
2. The tool returns layout numbers by default and a picture only when the agent asks for one.
3. The picture is made two ways in the GM tab: tab sharing (the browser's screen capture of the current tab, allowed
   once per session by a click) AND a redraw library (`html-to-image`, MIT). Choosing the library is the owner's
   consent to the new dependency. The agent browser uses Playwright's exact screenshot.
4. Accepted from the playback: in the GM tab, tab sharing when allowed and the element is fully on screen, else the
   redraw; the result says which method made the picture; the agent may ask for one method; the share prompt opens
   only from an "Allow capture" button in the Wiretap tab; a core tool; an element is named by a CSS selector or an open
   window's title, several matches give a short list; `view_scene`'s picture limits; the game board is out of scope.

## Goals

- One tool, `inspect_element` (name: my call), registered as a shipped script with `requires: 'dom'`,
  `mutates: false`.
- Layout numbers an agent can reason from: per element, its tag and classes, its box, whether and why it is hidden or
  cut off, its font and colours, and the stylesheet rule that set each reported property.
- An optional picture of the element: exact when it can be, redrawn otherwise, and always labelled with its method.
- Works in a human GM tab and in the agent browser.

## Non-goals

- The game board (the PIXI canvas): `view_scene` covers scenes. A selector that names the board canvas gets the
  numbers of the `<canvas>` element and, for a picture, a refusal pointing at `view_scene`.
- Changing anything on the page. The tool only reads.
- Elements inside shadow roots or iframes (Foundry's own interface uses neither; a selector does not reach them).
- Players' clients: Wiretap runs only on GM clients.

## Anti-goals

- A picture that misleads without saying so. A redrawn picture can miss images from other sites, some effects and some
  fonts; it must always say it was redrawn so the agent does not chase a fault the redraw made.
- Starting a tab share without a click by the GM, or capturing anything while no tool call is running.
- Pictures that blow the token budget by default: the picture is opt-in.

## Constraints

- No dynamic imports in shipping builds: `html-to-image` is a static import bundled into `dist/index.js`.
- Image limits as `view_scene` and the result enforcer: one `image/png`, longest side at most 1,280 px
  (`IMAGE_MAX_SIDE_PIXELS`), base64 at most `IMAGE_BASE64_MAX` (880,000) characters after shrink retries, the whole
  result within `RESULT_WIRE_MAX_BYTES` (900,000). The text part has a byte budget like `VIEW_TEXT_MAX_BYTES`.
- Script time limit `SCRIPT_TIMEOUT_MS` (8 s).
- Code style, comments and tests per the project `CLAUDE.md`; no `:global` CSS.
- Clean-room: the cascade logic is written from the CSS specifications (cite CSS Cascading and Inheritance Level 5 for
  origin, importance, layers, specificity and order; Selectors Level 4 for specificity), not copied from any browser or
  devtools source.

## Approaches considered

- **A. Tab sharing** (`navigator.mediaDevices.getDisplayMedia` with `preferCurrentTab`): exact pixels, no
  dependency; one Allow click per session, a "sharing this tab" bar while on, the element must be visible on screen.
  Foundry's desktop app (Electron) offers it only if the app sets a display-media handler (Electron
  `setDisplayMediaRequestHandler`); inferred that it does not.
- **B. Redraw library** (`html-to-image`, MIT, about 286,000 weekly downloads): no prompt, works on covered or
  off-screen elements; approximate, new dependency.
- **C. In-house redraw**: B's accuracy problems with far more work. Rejected.
- **Owner's pick: A and B.** A where it can give an exact picture, B as the fallback and on request. The agent browser
  uses Playwright's element screenshot, which is exact.

## Design

### The tool

`inspect_element` arguments (strict, no other property):

- `selector` (string, at most 500 characters) or `window` (string, an open window's title, at most 200 characters):
  exactly one. `window` matches Foundry's open application windows (ApplicationV2 instances and the legacy `ui.windows`) by title, case-insensitive, exact first, then
  contains.
- `match` (integer from 1): which match to inspect when several match. Several matches and no `match` returns the
  list (at most 10 rows: number, tag, a short path, title or text start, box) and inspects nothing.
- `depth` (integer 0 to 3, default 1): how many levels of child elements get rows of their own.
- `picture` (boolean, default false).
- `method` (`auto` default, `exact`, `redrawn`): which picture method. `exact` never falls back.

Result text (budgeted, cut from the end with a count, like the `view_scene` legend): the element row, then child rows
in document order up to a row cap (my call: 40 rows), and `picture: { method, scale }` when a picture is attached.
Each row: tag, id, classes (cut), box `[x, y, w, h]` in page pixels, `hidden` with a reason (`display:none`,
`visibility`, `zero size`, `opacity 0`, `outside parent` with the clipping ancestor), `cut` when content
overflows a clipping box (scroll size vs client size), and the computed `display`, `position`, font family and size,
`color`, `background-color`. For the inspected element only, each of a fixed property list (display, visibility,
width, height, overflow, font-family, font-size, color, background-color, position) carries the winning rule: selector,
stylesheet file (or `inline`), layer name if any. A rule from a stylesheet the page cannot read (cross-origin) cannot
be named; the row says `rule unknown`.

### Rule finding

Walk `document.styleSheets` (same-origin only), descending into `@media` (only when it matches), `@supports`,
`@layer` blocks and `@container` (treated as matching; noted as a limit). Collect style rules whose selector matches
the element (`element.matches`) and that declare the property (longhands; a shorthand counts for its longhands).
Order by the cascade: importance, then layer order (unlayered after layered for normal declarations, reversed for
important), then specificity, then order of appearance; inline style above all normal author rules. Properties the
element inherits (font, colour) with no matching rule report the nearest ancestor's rule, marked `inherited`. A work
cap (rules visited) bounds the walk; when hit, the row says `rule search stopped`.

### Pictures

Encoding reuses the view encoder's approach (render, check the base64 size, shrink by 0.85 up to 6 times; at most
1,280 px longest side), refactored to a shared helper if `src/bridge/view/encode.js` fits, else a sibling.

- **Agent browser (exact).** The same in-page tab sharing as the GM tab, auto-accepted: the agent browser launches
  with the Chrome switch `--auto-accept-this-tab-capture` (`server/agentBrowser.ts` `launchOptions`), and the
  client starts sharing by itself on the first picture call when it identified as an `agent` endpoint. No sidecar
  screenshot hook. My call, replacing the playback's "Playwright screenshot": the outcome (exact pixels of the agent
  page) is the same, and it needs no new sidecar channel or endpoint-to-page match. Measured 2026-12-18 (headless
  Chrome channel, playwright-core 1.60, a localhost page): `getDisplayMedia({ video: true, preferCurrentTab: true })`
  resolved with `displaySurface: 'browser'`, 800×600 frames matching the 800×600 viewport at `devicePixelRatio` 1,
  and the page's own colours, both from a click and from a timer; without the switch, `--use-fake-ui-for-media-stream`
  failed (`NotReadableError`). A human GM tab never starts sharing by itself.
- **GM tab, tab sharing (exact).** The "Allow capture" button in the Wiretap sidebar tab calls `getDisplayMedia`
  (current tab preferred, video only) and keeps the track until the GM presses "Stop capture", the track ends, or the page
  reloads. A capture checks the element is fully inside the viewport and not covered (hit tests at sample points
  return the element or a descendant), waits for a fresh video frame, draws it to an off-page canvas, crops to the box
  scaled by the frame-to-viewport ratio, and encodes. The button and a status line show whether capture is on; the GM
  can stop it at any time.
- **GM tab, redraw.** `html-to-image` `toCanvas` on the element, then encode. Resources that fail to load are left
  blank by the library; the result says `redrawn`.
- **`auto`**: exact when sharing is on (or, in the agent browser, starts) and the element is fully visible, else
  redrawn.
- **Where sharing is missing** (`navigator.mediaDevices.getDisplayMedia` absent, as inferred for Foundry's desktop
  app, or the GM cancels the prompt): the button shows that capture is not available or was cancelled; `auto` uses
  the redraw and `exact` is refused with `CAPTURE_NOT_ALLOWED`. My call.
- **A redraw that renders poorly** still ships, labelled `redrawn`: the label is the guard against misleading the
  agent. My call.
- **Refusals**: `exact` in a GM tab without sharing: `CAPTURE_NOT_ALLOWED` ("Ask the GM to press Allow capture in
  the Wiretap tab."); `exact` and the element not fully visible: `CAPTURE_NOT_VISIBLE`; the board canvas:
  `CAPTURE_USE_VIEW_SCENE`; no match: `ELEMENT_NOT_FOUND`; a selector the browser rejects: `ARGS_INVALID`; still too
  large after the shrinks: `CAPTURE_TOO_LARGE`; a redraw that throws: `CAPTURE_FAILED` (the numbers are still useful,
  so the plan decides whether a failed picture refuses the call or returns numbers with a note; my call: numbers with a
  note `picture: { failed: <code> }`).

### Routing

The tool uses the existing DOM route: an agent endpoint first, else a human GM tab, or only the session's
`?endpoint=` kind. A session set to `?endpoint=human` always inspects the GM's tab. (Per-call routing is not added.)

### The shipped skill

`skills/wiretap/SKILL.md` gets one line naming `inspect_element` and when to use it (within its 86-line cap);
detail goes to `reference.md`.

## Measure first (before building on them)

1. Done (see Pictures): headless Chrome with `--auto-accept-this-tab-capture` gives real frames. The e2e launches with
   the same switch (`playwright.config.mjs`) and tests the exact path. Still to check on Foundry: frames of a real
   Foundry page at the e2e viewport.
2. Does `getDisplayMedia` need a click (transient activation) in the owner's Chrome? Assumed yes (hence the button).
3. `html-to-image` on a real Foundry v14 sheet and dialog: does it render, how long does it take, what drops out?
4. Removed: no sidecar screenshot (see Pictures).
5. Whether frame size equals viewport size times `devicePixelRatio` for the crop.

## Tests

- Unit: argument checks, the match list, row building (hidden reasons, cut, depth, row cap, text budget), the cascade
  ordering (importance, layers, specificity, order, inline, inherited), the method choice and refusals, encode shrink.
- e2e (headless, waits at most 1,000 ms inside the page): numbers for a known Foundry window; a redrawn picture;
  tab sharing per measurement 1.
- e2e for tab sharing uses the launch switch; the manual check is the owner's first Allow capture click in their
  own GM tab (it is not required for the milestone to be done; it is on the owner's open list).

## Left to the builder

The file layout under `src/bridge/` (a new `inspect/` folder is my proposal), the exact row format, the rule work
cap, where the capture state lives and how the script reads it, whether the encoder is shared with the view.

## Docs

D37 in `docs/PLAN.md` edited in place; the TODO entry removed; `docs/PROGRESS.md`; README tool list; the
`wiretap-scripts`, `wiretap-client` (button), `wiretap-agents` (the launch switch) and `wiretap-build-test` (the e2e switch)
skills as touched, or a new `wiretap-inspect` skill if the subsystem is large enough.
