# Element capture readings (2026-12-18)

Readings only: no verdicts and no recommendations. Probe: a temporary e2e spec (recycled after the run) on the
live e2e world, logged in as the GM, no sidecar. html-to-image installed: 1.11.13
(`node_modules/html-to-image/dist/html-to-image.js` exists). Raw numbers: `debug/dumps/element-capture/readings.json`;
pictures beside it.

Browsers (Playwright 1.60, all launched headless with `--auto-accept-this-tab-capture`, viewport 1280x720):

- default (no channel): version string 148.0.7778.96
- `channel: 'chromium'`: 148.0.7778.96
- `channel: 'chrome'`: 160.0.8195.44

`test.use({ channel })` and `test.use({ launchOptions })` are refused inside a `describe` group by Playwright ("forces a
new worker"), so the probe launched each browser with `chromium.launch({ channel, args })` inside one test per setting.
R2 to R7 ran in the `chromium` setting (the first of R1 that resolved).

## R1 Tab capture in the e2e browser

`getDisplayMedia({ video: true, audio: false, preferCurrentTab: true })` from `page.evaluate`, no click, on the
logged-in `/game` page:

| Setting | Result | displaySurface | Track width x height | innerWidth x innerHeight | devicePixelRatio |
| --- | --- | --- | --- | --- | --- |
| default (no channel) | rejected, `NotSupportedError: Not supported` | - | - | 1280 x 720 | 1 |
| chromium | resolved | browser | 1280 x 720 | 1280 x 720 | 1 |
| chrome | resolved | browser | 1280 x 720 | 1280 x 720 | 1 |

## R2 Frame timing (chromium setting)

- Time from `play()` to the first `requestVideoFrameCallback`, five runs on an unchanging page: 32, 35, 36, 34, 35 ms.
  No run hit the 3,000 ms limit.
- `videoWidth` x `videoHeight`: 1280 x 720.
- `ImageCapture` exists: yes. `new ImageCapture(track).grabFrame()`: 21 ms, bitmap 1280 x 720.

## R3 Exact crop (chromium setting)

Configure Settings (`game.settings.sheet`) positioned at left 20, top 20, width 600, height 500.
`getBoundingClientRect`: 20, 20, 600 x 500. Scale `videoWidth / innerWidth` = 1, `videoHeight / innerHeight` = 1.
Cropped canvas 600 x 500. `exact-settings.png`, looked at: shows the whole Game Settings window (title bar, category
list, settings column, Reset Defaults and Save Changes buttons, icons and fonts rendered) and nothing else. Nothing
visibly off.

## R4 html-to-image (chromium setting, `toCanvas(app.element, options)`, three calls each)

Option sets: (a) `{ pixelRatio: 1 }`, (b) `{ pixelRatio: 1, skipFonts: true }`, (c) `{ pixelRatio: 1, style: { left:
'0px', top: '0px', margin: '0px', transform: 'none' } }`. No call threw.

| Target | Set | Times (ms) | Canvas size |
| --- | --- | --- | --- |
| Configure Settings | a | 3187, 3081, 3110 | 600 x 500 |
| Configure Settings | b | 2821, 3133, 3259 | 600 x 500 |
| Configure Settings | c | 2810, 3201, 3172 | 600 x 500 |
| DialogV2 | a | 50, 54, 53 | 200 x 160 |
| DialogV2 | b | 44, 53, 53 | 200 x 160 |
| DialogV2 | c | 48, 54, 54 | 200 x 160 |
| Actor sheet | a | 2545, 2512, 2788 | 900 x 720 |
| Actor sheet | b | 2862, 2710, 2759 | 900 x 720 |
| Actor sheet | c | 2491, 2808, 2731 | 900 x 720 |

Console errors during the calls (sets a and c; each call logged the same group): `Error loading remote css TypeError:
Failed to construct 'URL': Invalid base URL` (repeated), `Error inserting rule from remote css` with `SyntaxError ...
Failed to parse the rule '.xterm .xterm-accessibility-tree:not(.debug) ::-moz-selection{color:#0000}'`. Set b logged no
such lines for the dialog; for Settings and Actor, b logged only the sidecar `WebSocket connection to
'ws://127.0.0.1:31416/...' failed: net::ERR_CONNECTION_REFUSED` (no sidecar was running; this line also appears in a and
c).

Pictures, looked at:

- Settings, a, b and c (identical to the eye): the window is drawn offset about 20 px right and 20 px down inside the
  canvas (its left/top position is kept), so the right and bottom edges are cut off (right-hand window buttons and the
  lower part of the Reset Defaults and Save Changes buttons clipped); a white margin does not show but the window's
  shadow does. Every icon (search, buttons, window menu and close) is an empty box glyph. Text wraps differently from
  the real window ("Titan VTTRPG" and "User Interface" wrap to two lines and overlap their neighbours). Dark window
  background and borders are present. Set c's `left/top/margin/transform` style did not change the picture.
- Dialog, a, b and c: a blank white 200 x 160 image.
- Actor sheet, a, b and c (identical to the eye): the sheet is drawn about 190 px from the left edge, with its right and
  bottom cut off at 900 x 720; colours, backgrounds, the portrait image and borders are present; every icon is an empty
  box glyph; text fonts appear to be a fallback sans-serif for some labels.

## R5 Stylesheets (Configure Settings open)

- `document.styleSheets`: 5; sheets whose `cssRules` throw: 0.
- Style rules in a full walk (entering `@media`, `@supports`, `@layer`, `@container` and `@import` sheets): 10,441.
- Style rules with nested `cssRules` (CSS nesting): 0. `CSSScopeRule` defined in the browser: yes; scope rules found: 0.
- Group rules entered: 21 `@media`, 2 `@supports`, 24 `@layer` blocks, 2 `@container`, 5 `@import` (0 import sheets
  unreadable).
- Walk plus `element.matches` of all 10,441 selectors on the Configure Settings root: 31 ms; 7 matched, 0 selectors
  invalid.

## R6 Board

`document.getElementById('board')?.tagName`: `CANVAS`.

## R7 Hit tests (Configure Settings positioned at 20, 20, 600 x 500)

Window: `id` `settings-config`, title "Game Settings", `tagName` `FORM`. `document.elementFromPoint` returned the window
or a descendant at all five points:

- centre (320, 270): `LABEL`
- 10% inset top left (80, 70): `SECTION.window-content standard-form`
- top right (560, 70): `SECTION.window-content standard-form`
- bottom left (80, 470): `BUTTON.reset-defaults`
- bottom right (560, 470): `BUTTON`

## R8: Edge and Chrome channels (2026-12-19)

- Standalone probe, headless, a localhost page, `getDisplayMedia({ video: true, audio: false, preferCurrentTab: true })`:
  - `msedge` 159.0.4402.55 with `--auto-accept-this-tab-capture`: 800x600 frames, `displaySurface` `browser`, from a
    click and from a timer.
  - `chrome` 160.0.8195.44 with the switch: the same.
  - Either channel without the switch: the request does not settle within 5 s (the prompt is never answered).
- `tests/e2e/inspectElement.spec.js` run with its channel set to `chrome` and then `msedge` (the spec unchanged
  otherwise): 5 passed on each, including the Allow capture click and the exact picture.

## R9: a browser named by its path, and redraws on a full page (2026-12-23)

Probe: a temporary e2e spec (recycled after the runs) on the live e2e world with the agent sidecar, its agent file
naming `browserPath` `C:/Program Files/Google/Chrome/Application/chrome.exe` (160.0.8195.44), headless, 1920 x 1080.
Times are from the MCP client, so they hold the whole call: the style rule search, the picture and the transport. The
machine was busy with other work (processor queue 48 to 142), so quiet times are lower. Raw lines:
`debug/dumps/element-capture-20261224T015102Z/agent.txt`, `agent2.txt`, `agent3.txt`.

Exact pictures: `inspect_element` of `body` with `method: exact`, the first call of the page (it starts the share),
552, 489 and 467 ms in three runs, each `exact`. The Game Settings window: 78 and 97 ms. Two of the pictures, looked at:
the page and the window as drawn, nothing cut off.

Time from `getDisplayMedia` to the grant, five in a row in each of three runs, while the page already shared itself:
240 to 281 ms in 14 of 15; one took 4,723 ms.

Redraws. "Full page": every sidebar tab popped out, two actor sheets, an item sheet, a scene sheet and Game Settings
open, 39 rendered applications, 7,657 elements.

| Target | Page | Times (ms) |
| --- | --- | --- |
| Whole page (`body`) | no window open | 4959, 5110, 4270 |
| Game Settings | full | 1933, 1678, 1752, 1642, 1655, 1949 |
| Actor sheet | full | 1524, 1786, 1452 |
| Compendium tab, popped out | full | 709, 721, 595, 705, 590, 575 |
| Chat tab, popped out | full | 3585, 3100, 3165, 3001, 3258, 2911 |
| Sidebar, collapsed | full | 3858, 3971, 3716, 3853, 3501, 3879 |
| Whole page (`body`) | full | not done in 8 s |

The style rule search alone (no picture) took 27 to 118 ms on the full page.

The whole full page: with only the abort signal to stop it, the page answered nothing for 17,154 ms. The agent got
`ENDPOINT_TIMEOUT` after 11,024 ms, and calls until the end got `ENDPOINT_UNAVAILABLE`. The library clones the tree
without giving the page a turn, so the timer of the limit could not run. With the clock read before each cloned node the
call ended with `SCRIPT_TIMEOUT` after 8,006 ms and the page answered 57 ms later.

A cancelled redraw of the whole page with no window open, with `fetch` watched: cancelled at 30 ms, 2 font downloads
had begun and none followed. Cancelled at 2,000 ms (the message reached the page when the clone ended), 121 of 136
downloads ended with `AbortError`. The next redraw loaded all 136 again, so no aborted image was kept as missing.
