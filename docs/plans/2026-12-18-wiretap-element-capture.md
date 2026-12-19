# Wiretap Element Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One core tool, `inspect_element`, that gives an agent the layout numbers of any rendered element of the Foundry page (box, why it is hidden or cut, font and colours, and the stylesheet rule behind each key property) and, on request, a picture of it, in the GM's own tab and in the agent browser.

**Architecture:** A new client folder `src/bridge/inspect/` holds the element rows, the rule finder (a stylesheet walk plus a cascade sort written from the CSS specifications), the tab-capture state and the picture pipeline. A thin shipped script (`requires: 'dom'`, `mutates: false`) composes them. Exact pictures come from the browser's capture of the current tab (`getDisplayMedia`), started by an "Allow capture" button in the Wiretap tab or, in the agent browser, by the client itself under the Chrome switch `--auto-accept-this-tab-capture`; redrawn pictures come from `html-to-image`. Both reuse the view encoder (`src/bridge/view/encode.js`).

**Tech Stack:** JavaScript (Foundry v14 client), Svelte 5 runes, SCSS, `html-to-image` 1.11.x (MIT, new runtime dependency, owner-approved), TypeScript sidecar (one launch option), vitest with happy-dom, headless Playwright.

**Spec:** `docs/specs/2026-12-18-wiretap-element-capture-design.md` (the owner's words: `C:/Users/emper/.claude/work/element-capture/user-words.md`).

**Repository:** `C:/FoundryVTT/V14/dev/foundryuserdata/Data/modules/wiretap`, branch `element-capture`. Every path below is relative to it.

## Global Constraints

- The owner's request is the scope: build what the design asks for, nothing more. No unrequested features, shims, defensive code or refactors. Project rules in `.claude/CLAUDE.md` apply to every task (120-column wrap, typed and commented declarations, multi-line `{}` scopes and objects, comments in the present tense with no task or plan references, no `:global` CSS, no test code in shipping builds, no dynamic imports in shipping builds, e2e waits inside a loaded page at most 1,000 ms).
- Tool: `inspect_element`, a shipped core script, `requires: 'dom'`, `mutates: false`.
- Arguments, strict (no other property): `selector` (string, at most 500 characters) or `window` (string, at most 200 characters), exactly one; `match` (integer from 1); `depth` (integer 0 to 3, default 1); `picture` (boolean, default false); `method` (`auto` default, `exact`, `redrawn`; `exact` never falls back).
- `window` matches open application windows (`foundry.applications.instances` and the legacy `ui.windows`) by title, case-insensitive, exact first, then contains. Several matches and no `match` return at most 10 rows (number, tag, short path, title or text start, box) and inspect nothing.
- Child rows: document order, at most 40 rows. The text part is budgeted and cut from the end with a count.
- Fixed property list carrying the winning rule (inspected element only): `display`, `visibility`, `width`, `height`, `overflow`, `font-family`, `font-size`, `color`, `background-color`, `position`.
- Hidden reasons: `display:none`, `visibility`, `zero size`, `opacity 0`, `outside parent` (with the clipping ancestor).
- Image: one `image/png`, longest side at most 1,280 px (`IMAGE_MAX_SIDE_PIXELS`), base64 at most 880,000 characters (`IMAGE_BASE64_MAX`) after shrinking by 0.85 up to 6 renders, whole result within 900,000 bytes (`RESULT_WIRE_MAX_BYTES`). Script time limit `SCRIPT_TIMEOUT_MS` (8 s).
- Codes: `CAPTURE_NOT_ALLOWED` (GM tab text exactly "Ask the GM to press Allow capture in the Wiretap tab."), `CAPTURE_NOT_VISIBLE`, `CAPTURE_USE_VIEW_SCENE`, `ELEMENT_NOT_FOUND`, `ARGS_INVALID`, `CAPTURE_TOO_LARGE`; a redraw or capture that throws gives the numbers with `picture: { failed: 'CAPTURE_FAILED' }`.
- `html-to-image` is a static import bundled into `dist/index.js`.
- Tab sharing: `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, preferCurrentTab: true })`. A human GM tab starts it only from the "Allow capture" button and stops on "Stop capture", track end or reload. A client whose `endpointKind` setting is `agent` starts it by itself on its first picture call. Frames are read only while a tool call runs.
- The agent browser (`server/agentBrowser.ts` `launchOptions`) and the e2e (`playwright.config.mjs`) launch with `--auto-accept-this-tab-capture`.
- Clean-room: the cascade cites CSS Cascading and Inheritance Level 5 (origin, importance, element-attached styles, layers, specificity, order of appearance) and Selectors Level 4 (specificity); nothing is copied from browser or devtools source.
- Shared resources: one e2e run at a time (live Foundry on port 30000, sidecar ports 31416-31419; free when `Get-NetTCPConnection -LocalPort 30000,31416,31417,31418,31419 -State Listen` returns nothing and no other e2e run, this project's or titan's, is active). After an e2e run: recycle the e2e chunks with `trash` (forward-slash paths: `dist/registerProbe.js`, `dist/registerProbe.js.map`, `dist/TerminalConnection.svelte.js`, `dist/TerminalConnection.svelte.js.map`), then `npm run build` and `npm run check:release`.
- Lint only the source folders: `npx eslint shared src tests server` (never `eslint .`: `test/tmp` is huge).

## Plan's calls (the design left these to the builder)

1. Layout: `src/bridge/inspect/` with `elements.js` (targets and rows), `specificity.js`, `cascade.js` (rule finder), `capture.svelte.js` (capture state), `picture.js`; the script in `src/bridge/scripts/inspectDefinitions.js` (imports nothing, so `tsx` loads it) and `inspectElement.js`; the button in `src/components/CaptureControl.svelte`.
2. Text budget `INSPECT_TEXT_MAX_BYTES` = 4,000 UTF-8 bytes, like `VIEW_TEXT_MAX_BYTES`.
3. Row format: one object per row (Task 2 Interfaces); child rows leave out `position: static` and a transparent background; the element row adds `path` and `rules`.
4. Rule work cap `RULE_VISIT_MAX` = 50,000 style rules visited per call, one walk per call.
5. Capture state lives in the module singleton `captureState` of `capture.svelte.js` (a `$state` rune); the button and the script import it statically.
6. The encoder stays in `src/bridge/view/encode.js`: `encodeWithin` gains an optional third parameter naming the refusal, defaulting to today's `VIEW_TOO_LARGE`.
7. The source picture is made once per call (one frame crop or one redraw); each shrink retry only redraws that canvas smaller.
8. `@supports` blocks are entered only when `CSS.supports(conditionText)` is true (a rule in an unsupported block never applies); `@import` sheets are walked at their place; nested style rules (CSS nesting) are not entered.
9. `method` given without `picture: true` is `ARGS_INVALID` ("method needs picture: true."), so an agent never waits for a picture that is not coming.
10. In `auto`, an exact capture that throws falls back to the redraw (labelled `redrawn`).
11. On an agent endpoint `CAPTURE_NOT_ALLOWED` says "The agent browser could not start tab capture." (the GM text would point at a person who is not there).
12. Visibility: the box lies inside the viewport and hit tests at five points (the centre and four points inset 10% of the width and height from each corner) return the element or a descendant.
13. The board: the element whose `id` is `board` (Foundry's `canvas#board`, or its `template#board` placeholder with the canvas off).
14. Capture statuses: `off`, `on`, `cancelled` (any rejection), `unavailable` (no `getDisplayMedia`; the button is disabled).
15. A per-call off-page `<video>` reads one frame, waiting at most `FRAME_WAIT_MS` = 1,000 ms; frames are not decoded between calls.
16. The new shipped script is appended last to `SHIPPED_SCRIPTS`.
17. `skills/wiretap/SKILL.md` is changed in Task 6, not the docs task, because `tests/unit/shippedSkill.test.js` fails while a shipped script is not named in it.

## Review Focus

1. **A GM tab on an origin that is not secure** (Foundry reached at `http://<LAN address>:30000`): `navigator.mediaDevices` is undefined. Expected: the button is disabled and says capture is not available, `auto` redraws, `exact` is refused with `CAPTURE_NOT_ALLOWED`. Tests: Task 4 `it('marks capture unavailable and disables the button without mediaDevices')`; Task 5 `it('refuses exact with CAPTURE_NOT_ALLOWED when sharing is off')`.
2. **The GM stops sharing from the browser's own "Stop sharing" bar.** Expected: the status turns `off` at once, the next `auto` picture is redrawn. Tests: Task 4 `it('turns off when the track ends')`; Task 5 `it('redraws in auto when sharing is off')`.
3. **An element partly off screen** (a long sheet body scrolled inside its window, or a window dragged past the edge). Expected: `exact` refuses with `CAPTURE_NOT_VISIBLE`, `auto` redraws, the numbers are unaffected. Test: Task 5 `it('reads an element past the viewport edge as not fully visible')`.
4. **Two open windows with the same title** (two sheets of "Goblin", plus "Goblin Boss"). Expected: `window: 'goblin'` lists the two exact matches only; `match: 2` inspects the second. Test: Task 2 `it('lists exact title matches before contains matches and picks one with match')`.
5. **A cross-origin stylesheet** (a module that links a web-font CSS from another site): reading its rules throws `SecurityError`. Expected: the walk goes on, `sheetsUnread` counts it, and a property no readable rule sets reads `rule: 'unknown'`, not `'none'`. Test: Task 3 `it('counts an unreadable sheet and reports unknown instead of none')`.

---

### Task 1: Measure what the build stands on (readings, no verdict)

**Implementer:** `wiretap:wiretap-coder`. Load the skills `wiretap:wiretap-codebase-core`, `wiretap:wiretap-build-test` and `foundry-vtt:foundry-vtt` first.

**Brief:** The owner asked for a tool that lets an agent inspect any rendered element of the Foundry page, with an optional picture, in the GM's tab and in the agent browser (design: `docs/specs/2026-12-18-wiretap-element-capture-design.md`). This task only measures, so later tasks build on readings instead of guesses. Record numbers and observations, not conclusions. Already measured, do not repeat: headless Chrome (channel `chrome`, playwright-core 1.60) on an `http://127.0.0.1` page with `--auto-accept-this-tab-capture` resolves `getDisplayMedia({ video: true, preferCurrentTab: true })` with `displaySurface: 'browser'` and 800x600 frames at an 800x600 viewport, `devicePixelRatio` 1, from a click and from a timer; `--use-fake-ui-for-media-stream` fails (`NotReadableError`); on `about:blank` `navigator.mediaDevices` is undefined.

**Files:**
- Modify: `package.json`, `package-lock.json` (through `npm install html-to-image`; the owner consented to this dependency)
- Create: `docs/experiments/2026-12-18-element-capture-readings.md`
- Temporary, recycled with `trash` at the end and never committed: `tests/e2e/elementCaptureProbe.spec.js`; its PNGs and JSON go to `debug/dumps/element-capture/`

**Interfaces:**
- Consumes: `login(page)` from `tests/e2e/fixtures.js`; the running-list helpers of `tests/e2e/registry.js` (read `tests/e2e/viewScenes.js` for how a spec creates, records and settles documents).
- Produces: the readings file, headed R1 to R7 as below; Tasks 3, 4, 5 and 7 cite those headings.

- [ ] **Step 1:** Run `npm install html-to-image` in the repository. Record the installed version. Confirm `node_modules/html-to-image/dist/html-to-image.js` exists (the UMD build that defines the global `htmlToImage`; the probe loads it with `page.addScriptTag({ path })`).
- [ ] **Step 2:** Write the probe spec. It logs in as the GM (no sidecar needed), clears notifications as `openTab` in `tests/e2e/fixtures.js` does, and writes every reading to `debug/dumps/element-capture/readings.json`. It asserts nothing beyond what it needs to keep going. Readings:
  - **R1 Tab capture in the e2e browser.** For each of three browser settings, set with `test.use` in separate `describe` blocks: (a) the config's default (no channel: Playwright's bundled headless Chromium), (b) `channel: 'chromium'`, (c) `channel: 'chrome'`, each with `launchOptions: { args: ['--auto-accept-this-tab-capture'] }`, at the default viewport, on the logged-in `/game` page: call `getDisplayMedia({ video: true, audio: false, preferCurrentTab: true })` from `page.evaluate` (no click). Record resolved or the error name, `displaySurface`, the track settings' `width` and `height`, `innerWidth`, `innerHeight`, `devicePixelRatio`.
  - **R2 Frame timing** (on the first setting of R1 that resolved): five times, create an off-page `<video muted>`, set `srcObject`, call `play()`, and time until the first `requestVideoFrameCallback` on a page where nothing changes. Record each time, or "no callback within 3,000 ms". Record whether `ImageCapture` exists and the time of `new ImageCapture(track).grabFrame()`. Record `videoWidth` and `videoHeight`.
  - **R3 Exact crop.** Open Configure Settings (`game.settings.sheet.render({ force: true })`), then `setPosition({ left: 20, top: 20, width: 600, height: 500 })`. Draw one frame to a canvas, crop to the window's `getBoundingClientRect()` times `videoWidth / innerWidth` and `videoHeight / innerHeight`, save the PNG to `debug/dumps/element-capture/exact-settings.png`, look at it with the Read tool, and record whether it shows the whole window and nothing else, and what is off.
  - **R4 html-to-image.** Targets: the Configure Settings window, a DialogV2 (`new foundry.applications.api.DialogV2({ window: { title: 'Wiretap probe' }, content: '<p>probe</p>', buttons: [{ action: 'ok', label: 'OK', default: true }] }).render({ force: true })`), and the sheet of an Actor the probe creates (first Actor subtype, name starting with the e2e prefix, recorded and settled). For each target and each option set (a) `{ pixelRatio: 1 }`, (b) `{ pixelRatio: 1, skipFonts: true }`, (c) `{ pixelRatio: 1, style: { left: '0px', top: '0px', margin: '0px', transform: 'none' } }`: call `htmlToImage.toCanvas(app.element, options)` three times; record each time in ms, the canvas size and console errors; save one PNG per target and set; look at each with Read and record whether the whole window shows and what is missing or wrong (fonts, icons, images, backgrounds, borders).
  - **R5 Stylesheets.** The number of `document.styleSheets`; how many throw on `cssRules`; the total style rules in a full walk entering `@media`, `@supports` and `@layer` blocks, `@container` and `@import` sheets; how many style rules have nested `cssRules` (CSS nesting); how many `CSSScopeRule`s; the ms of one walk plus `element.matches` of every collected selector on the Configure Settings root.
  - **R6 Board.** `document.getElementById('board')?.tagName`.
  - **R7 Hit tests.** For the positioned Configure Settings window: its `id`, `title`, `tagName`, and for each of the five points (the centre; four points inset 10% of width and height from each corner) whether `document.elementFromPoint` returns the window or a descendant.
- [ ] **Step 3:** Check the shared resource is free, then run `npx playwright test tests/e2e/elementCaptureProbe.spec.js`. Expected: the run finishes and `debug/dumps/element-capture/readings.json` holds R1 to R7. A failure of one reading is itself a reading: record it and go on.
- [ ] **Step 4:** Write `docs/experiments/2026-12-18-element-capture-readings.md`: the date (from `date`), the html-to-image version, the browser versions, and R1 to R7 as headed sections with the raw numbers and the observations from looking at each PNG. No verdicts, no recommendations.
- [ ] **Step 5:** Recycle the probe spec with `trash tests/e2e/elementCaptureProbe.spec.js` and verify it is gone; recycle the e2e chunks, run `npm run build` and `npm run check:release` (expected: passes). Keep `debug/dumps/element-capture/` until the milestone ends (Task 8 recycles it).
- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json docs/experiments/2026-12-18-element-capture-readings.md
git commit -m "chore: add html-to-image and record element capture readings"
```

---

### Task 2: Element targets and rows

**Implementer:** `wiretap:foundry-module-dev`. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`, `wiretap:wiretap-scripts` and `foundry-vtt:foundry-vtt`.

**Brief:** The owner asked for a tool that inspects any rendered element of the Foundry page (design: `docs/specs/2026-12-18-wiretap-element-capture-design.md`, sections "The tool" and "Owner rulings"). This task delivers finding the element (by CSS selector or by open window title) and turning elements into budgeted layout rows. No picture and no rules: later tasks add those.

**Files:**
- Create: `src/bridge/inspect/elements.js`
- Test: `tests/unit/inspectElements.test.js` (happy-dom; computed styles, boxes and hit tests come from a fake `InspectView`, because happy-dom lays nothing out)

**Interfaces:**
- Consumes: `ScriptError(code, message, details?)` from `src/bridge/scripts/registry.js`; `utf8Bytes` (the helper `src/bridge/view/viewCore.js` uses in `fitText`; import it from the module that file imports it from).
- Produces (all exported from `src/bridge/inspect/elements.js`; write real JSDoc per the project style, the block fixes names, parameters and shapes):

```js
/** @typedef {[number, number, number, number]} Box  [x, y, width, height] in page pixels (rect plus scroll), rounded. */
/**
 * @typedef {object} InspectView
 * @property {(element: Element) => CSSStyleDeclaration} getComputedStyle
 * @property {(element: Element) => { x: number, y: number, width: number, height: number }} rectOf - Viewport pixels.
 * @property {() => { width: number, height: number, scrollX: number, scrollY: number }} viewport
 * @property {(x: number, y: number) => Element | null} elementFromPoint - Viewport pixels.
 */
/**
 * @typedef {object} Row
 * @property {string} tag - Lower-case tag name.
 * @property {string} [id]
 * @property {string} [classes] - The first 6 classes joined by spaces, then " +<n>" when there are more.
 * @property {Box} box
 * @property {string} display
 * @property {string} [position] - Left out of child rows when "static".
 * @property {string} font - "<font-size> <first font family>", quotes removed, family cut to 40 characters.
 * @property {string} color
 * @property {string} [background] - The computed background-color; left out of child rows when "rgba(0, 0, 0, 0)".
 * @property {string} [hidden] - "display:none", "visibility", "zero size", "opacity 0" or "outside parent".
 * @property {string} [by] - Short path of the ancestor that hides it, when that is not the element itself.
 * @property {{ scroll: [number, number], client: [number, number] }} [cut]
 * @property {number} [depth] - Child rows only: 1 to 3.
 */
/** @typedef {{ match: number, tag: string, path: string, label: string, box: Box }} ListRow */
/** @typedef {{ element: Element, label: string } | { matches: number, list: ListRow[] }} Target */
export const LIST_MAX = 10;
export const CHILD_ROWS_MAX = 40;
export function browserView() {}                         // InspectView over window and document
export function shortPath(element) {}                    // string
export function resolveTarget(args, deps) {}             // args { selector?, window?, match? }; deps { document, view, foundry?, ui? } -> Target
export function buildRow(element, view, child) {}        // child: boolean -> Row
export function childRows(element, depth, view) {}       // -> { rows: Row[], cut: number }
export function fitReport(base, rows, alreadyCut, budget) {} // -> { ...base, children, rowsCut? }
```

- [ ] **Step 1: Write the failing tests** in `tests/unit/inspectElements.test.js`:

```js
it('builds a short path of the element and its two nearest ancestors', () => {
   // <div id="app-5"><section class="window-content tab"><div class="a b">
   expect(shortPath(inner)).toBe('div#app-5 > section.window-content > div.a');
});
it('refuses both, neither, and a selector the browser rejects', () => {
   expect(() => resolveTarget({ selector: 'a', window: 'b' }, deps)).toThrow(expect.objectContaining({ code: 'ARGS_INVALID' }));
   expect(() => resolveTarget({}, deps)).toThrow(expect.objectContaining({ code: 'ARGS_INVALID' }));
   expect(() => resolveTarget({ selector: 'div[' }, deps)).toThrow(expect.objectContaining({
      code: 'ARGS_INVALID',
      message: 'selector is not a valid CSS selector.',
   }));
});
it('lists up to 10 matches and inspects nothing', () => {
   // 12 matching <li title="Item n">, each with rect { x: 10, y: 20, width: 100, height: 30 }, scroll 0
   const target = resolveTarget({ selector: 'li' }, deps);
   expect(target.matches).toBe(12);
   expect(target.list).toHaveLength(10);
   expect(target.list[0]).toEqual({ match: 1, tag: 'li', path: expect.any(String), label: 'Item 1', box: [10, 20, 100, 30] });
});
it('picks one match and refuses a match past the count', () => {
   expect(resolveTarget({ selector: 'li', match: 3 }, deps).element).toBe(items[2]);
   expect(() => resolveTarget({ selector: 'li', match: 13 }, deps)).toThrow(expect.objectContaining({
      code: 'ELEMENT_NOT_FOUND',
      message: 'Only 12 elements match.',
   }));
});
it('refuses no match with ELEMENT_NOT_FOUND', () => {
   expect(() => resolveTarget({ selector: '#none' }, deps)).toThrow(expect.objectContaining({
      code: 'ELEMENT_NOT_FOUND',
      message: 'No element matches the selector.',
   }));
   expect(() => resolveTarget({ window: 'Nothing' }, deps)).toThrow(expect.objectContaining({
      code: 'ELEMENT_NOT_FOUND',
      message: 'No open window has that title.',
   }));
});
it('lists exact title matches before contains matches and picks one with match', () => {
   // foundry.applications.instances: 'Goblin', 'Goblin Boss'; ui.windows: a legacy app titled 'GOBLIN' whose element is [el]
   const listed = resolveTarget({ window: 'goblin' }, deps);
   expect(listed.matches).toBe(2);
   expect(listed.list.map((row) => row.label)).toEqual(['Goblin', 'GOBLIN']);
   expect(resolveTarget({ window: 'goblin', match: 2 }, deps).element).toBe(legacyElement);
   expect(resolveTarget({ window: 'boss' }, deps).element).toBe(bossElement);
});
it('skips windows that are not rendered', () => {
   // an instance with no element, and one whose element is disconnected, are not matched
});
it('labels a list row by title attribute, then aria-label, then the first 40 characters of its text', () => {});
it('names each hidden reason, first that applies', () => {
   expect(buildRow(noneChild, view, false)).toMatchObject({ hidden: 'display:none', by: 'div#outer' });
   expect(buildRow(invisible, view, false).hidden).toBe('visibility');
   expect(buildRow(empty, view, false).hidden).toBe('zero size');
   expect(buildRow(faded, view, false).hidden).toBe('opacity 0');
   expect(buildRow(clipped, view, false)).toMatchObject({ hidden: 'outside parent', by: 'div.scroller' });
});
it('marks cut when content overflows a clipping box', () => {
   // overflow-y: auto, scrollWidth 200, clientWidth 200, scrollHeight 900, clientHeight 300
   expect(buildRow(scroller, view, false).cut).toEqual({ scroll: [200, 900], client: [200, 300] });
});
it('leaves static position and a transparent background out of child rows only', () => {});
it('walks children in document order to the depth and caps them at 40 with a count', () => {
   // 50 descendants within depth 2
   const { rows, cut } = childRows(root, 2, view);
   expect(rows).toHaveLength(40);
   expect(cut).toBe(10);
   expect(rows.map((row) => row.depth)).toEqual(expectedPreOrderDepths.slice(0, 40));
   expect(childRows(root, 0, view)).toEqual({ rows: [], cut: 0 });
});
it('cuts rows from the end to fit the budget and adds the count', () => {
   const text = fitReport({ element: bigRow }, rows40, 10, 4000);
   expect(new TextEncoder().encode(JSON.stringify(text)).length).toBeLessThanOrEqual(4000);
   expect(text.rowsCut).toBe(10 + (40 - text.children.length));
   expect(fitReport({ element: smallRow }, rows2, 0, 4000)).toEqual({ element: smallRow, children: rows2 });
});
```

- [ ] **Step 2:** Run `npx vitest run tests/unit/inspectElements.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the exports in `src/bridge/inspect/elements.js`. Rules the tests do not show: `resolveTarget` reads `foundry.applications.instances.values()` and `Object.values(ui.windows)`, takes `app.element` when it is an `HTMLElement` and `app.element[0]` otherwise, keeps only connected elements, dedupes by element, and labels a window row with `app.title`. A `querySelectorAll` that throws a `SyntaxError` is the `ARGS_INVALID` refusal. Hidden reasons in this order: computed `display` `none` on the element or an ancestor; computed `visibility` `hidden` or `collapse`; box width or height 0; computed `opacity` 0 on the element or an ancestor; the box does not intersect the box of the nearest ancestor whose `overflow-x` or `overflow-y` is not `visible`. `cut` when `overflow-x` or `overflow-y` is not `visible` and `scrollWidth > clientWidth` or `scrollHeight > clientHeight`. `fitReport` finds the kept row count by bisection, like `fitText` in `src/bridge/view/viewCore.js`, and leaves `rowsCut` out when nothing was cut.
- [ ] **Step 4:** Run `npx vitest run tests/unit/inspectElements.test.js` and `npx eslint shared src tests server`. Expected: all pass, no lint errors.
- [ ] **Step 5: Commit**

```bash
git add src/bridge/inspect/elements.js tests/unit/inspectElements.test.js
git commit -m "feat: find inspected elements and build their layout rows"
```

---

### Task 3: Rule finder (specificity, stylesheet walk, cascade)

**Implementer:** `wiretap:foundry-module-dev`. Load `wiretap:wiretap-codebase-core` and `wiretap:wiretap-client`.

**Brief:** The owner asked that an agent can see why an element is drawn the way it is (design section "Rule finding"). This task finds, for the inspected element, the stylesheet rule that set each of ten properties. It is clean-room work: write it from CSS Cascading and Inheritance Level 5 (https://www.w3.org/TR/css-cascade-5/, section 6) and Selectors Level 4 (https://www.w3.org/TR/selectors-4/, section 17), cite them in the code comments, and do not consult browser or devtools source. Assumes from `docs/experiments/2026-12-18-element-capture-readings.md` R5: the e2e world has at most 25,000 style rules and no nested style rules. If R5 shows more rules or any nested style rules, stop and report to the dispatcher before building, because the work cap or the walk would then be wrong.

**Files:**
- Create: `src/bridge/inspect/specificity.js`, `src/bridge/inspect/cascade.js`
- Test: `tests/unit/inspectSpecificity.test.js`, `tests/unit/inspectCascade.test.js` (fake CSSOM objects: classes named `CSSStyleRule`, `CSSMediaRule`, `CSSSupportsRule`, `CSSLayerBlockRule`, `CSSLayerStatementRule`, `CSSContainerRule`, `CSSImportRule` defined in the test, because the walk classifies a rule by `rule.constructor.name`; native CSSOM class names are not changed by the minifier)

**Interfaces:**
- Consumes: `shortPath(element)` and the `InspectView` typedef from `src/bridge/inspect/elements.js` (Task 2).
- Produces:

```js
// src/bridge/inspect/specificity.js
export function splitSelectorList(text) {}  // string -> string[]; splits at top-level commas only
export function specificity(selector) {}    // string -> [number, number, number]

// src/bridge/inspect/cascade.js
export const INSPECT_PROPERTIES = ['display', 'visibility', 'width', 'height', 'overflow', 'font-family', 'font-size', 'color', 'background-color', 'position'];
export const RULE_VISIT_MAX = 50000;
/** @typedef {{ selectors: string[], style: CSSStyleDeclaration, layer: number[], layerName?: string, order: number, sheet: string }} CollectedRule */
/** @typedef {{ rules: CollectedRule[], stopped: boolean, sheetsUnread: number }} RuleCollection */
/** @typedef {{ important: boolean, inline: boolean, layer: number[], specificity: [number, number, number], order: number }} Declaration */
/** @typedef {{ value: string, declared?: string, rule: string, sheet?: string, layer?: string, inherited?: string }} RuleEntry */
export function collectStyleRules(sheets, deps) {}  // deps { matchMedia(q) -> { matches }, supports(c) -> boolean, maxVisits? } -> RuleCollection
export function compareDeclarations(a, b) {}        // Declaration, Declaration -> number, > 0 when a wins
export function findRules(element, collection, view) {} // -> Record<property, RuleEntry>, keys in INSPECT_PROPERTIES order
```

- [ ] **Step 1: Write the failing tests.** `tests/unit/inspectSpecificity.test.js` (values from Selectors Level 4 section 17 and its examples):

```js
it.each([
   ['*', [0, 0, 0]],
   ['li', [0, 0, 1]],
   ['ul li', [0, 0, 2]],
   ['ul ol+li', [0, 0, 3]],
   ['h1 + *[rel=up]', [0, 1, 1]],
   ['ul ol li.red', [0, 1, 3]],
   ['li.red.level', [0, 2, 1]],
   ['#x34y', [1, 0, 0]],
   ['#s12:not(FOO)', [1, 0, 1]],
   ['.foo :is(.bar, #baz)', [1, 1, 0]],
   [':where(#a, .b) p', [0, 0, 1]],
   [':nth-child(2n+1 of .item)', [0, 2, 0]],
   ['a::before', [0, 0, 2]],
   ['a:before', [0, 0, 2]],
   ['a:hover', [0, 1, 1]],
   ['input[type="a,b"]', [0, 1, 1]],
])('specificity of %s', (selector, expected) => {
   expect(specificity(selector)).toEqual(expected);
});
it('splits a selector list at top-level commas only', () => {
   expect(splitSelectorList('a, :is(b, c), d[x="1,2"]')).toEqual(['a', ':is(b, c)', 'd[x="1,2"]']);
});
```

  `tests/unit/inspectCascade.test.js`:

```js
const decl = (over) => ({ important: false, inline: false, layer: [], specificity: [0, 0, 0], order: 0, ...over });
it('ranks important over normal, then inline, then layers, then specificity, then order', () => {
   expect(compareDeclarations(decl({ important: true, specificity: [0, 0, 1] }), decl({ specificity: [1, 0, 0] }))).toBeGreaterThan(0);
   expect(compareDeclarations(decl({ inline: true }), decl({ specificity: [9, 9, 9], order: 99 }))).toBeGreaterThan(0);
   expect(compareDeclarations(decl({ specificity: [0, 1, 0] }), decl({ specificity: [0, 0, 9] }))).toBeGreaterThan(0);
   expect(compareDeclarations(decl({ order: 2 }), decl({ order: 1 }))).toBeGreaterThan(0);
});
it('puts unlayered after layered for normal and reverses layers for important', () => {
   expect(compareDeclarations(decl({ layer: [] }), decl({ layer: [3], specificity: [5, 0, 0] }))).toBeGreaterThan(0);
   expect(compareDeclarations(decl({ layer: [1] }), decl({ layer: [0], specificity: [5, 0, 0] }))).toBeGreaterThan(0);
   expect(compareDeclarations(decl({ important: true, layer: [0] }), decl({ important: true, layer: [] }))).toBeGreaterThan(0);
   expect(compareDeclarations(decl({ important: true, layer: [0] }), decl({ important: true, layer: [1] }))).toBeGreaterThan(0);
});
it('ranks a layer\'s own rules after its sublayers for normal declarations', () => {
   expect(compareDeclarations(decl({ layer: [2] }), decl({ layer: [2, 0] }))).toBeGreaterThan(0);
});
it('orders layers by first declaration, including statements, nesting and anonymous blocks', () => {
   // @layer reset, base;  @layer base { @layer inner { .x {} } }  @layer reset { .y {} }  @layer { .z {} }  .w {}
   const { rules } = collectStyleRules([sheet], deps);
   expect(rules.map((rule) => [rule.layerName ?? '', rule.layer])).toEqual([
      ['base.inner', [1, 0]],
      ['reset', [0]],
      ['(anonymous)', [2]],
      ['', []],
   ]);
});
it('enters matching @media, supported @supports, @container and @import sheets only', () => {});
it('stops at the visit cap and says so', () => {
   expect(collectStyleRules([bigSheet], { ...deps, maxVisits: 5 })).toMatchObject({ stopped: true });
});
it('counts an unreadable sheet and reports unknown instead of none', () => {
   // the second sheet's cssRules getter throws a SecurityError; no readable rule sets width
   const collection = collectStyleRules([readable, crossOrigin], deps);
   expect(collection.sheetsUnread).toBe(1);
   expect(findRules(element, collection, view).width).toEqual({ value: '120px', rule: 'unknown' });
});
it('reports none for a property no rule sets when every sheet was read', () => {});
it('finds the winning rule with its sheet, layer and declared text', () => {
   // css/foundry2.css: @layer applications { .app .window-content { display: flex } }
   // modules/x/style.css: .window-content { display: grid }
   expect(findRules(element, collection, view).display).toEqual({
      value: 'grid',
      declared: 'grid',
      rule: '.window-content',
      sheet: 'modules/x/style.css',
   });
});
it('counts a shorthand for its longhands', () => {
   // .t { font: 12px Signika }  .u { background: red }
   expect(findRules(element, collection, view)['font-family']).toMatchObject({ rule: '.t' });
   expect(findRules(element, collection, view)['background-color']).toMatchObject({ rule: '.u' });
});
it('matches overflow by overflow, overflow-x or overflow-y', () => {});
it('ranks an inline style above normal author rules and below important ones', () => {
   // style="color: blue; display: inline"; .forced { display: block !important }
   expect(findRules(inlineElement, collection, view).color).toMatchObject({ rule: 'inline' });
   expect(findRules(inlineElement, collection, view).display).toMatchObject({ rule: '.forced' });
});
it('takes the most specific matching selector of a selector list', () => {});
it('reports an inherited property from the nearest ancestor with a rule', () => {
   // css/test.css: #outer { color: red }; inner is a descendant with no color rule
   expect(findRules(inner, collection, view).color).toEqual({
      value: 'rgb(255, 0, 0)',
      declared: 'red',
      rule: '#outer',
      sheet: 'css/test.css',
      inherited: 'div#outer',
   });
   expect(findRules(inner, collection, view).width.inherited).toBeUndefined();
});
it('says search stopped for a property not found when the walk stopped', () => {});
```

- [ ] **Step 2:** Run `npx vitest run tests/unit/inspectSpecificity.test.js tests/unit/inspectCascade.test.js`. Expected: FAIL (modules not found).
- [ ] **Step 3:** Implement. Decisions the tests leave open:
  - `specificity` counts IDs (a); classes, attributes and pseudo-classes (b); type selectors and pseudo-elements, including the legacy single-colon `:before`, `:after`, `:first-line`, `:first-letter` (c). `:is()`, `:not()` and `:has()` count as their most specific argument, `:where()` as zero, `:nth-child()` and `:nth-last-child()` with `of S` as one pseudo-class plus the most specific of `S`. `*` and combinators count nothing. The tokenizer skips strings, escapes and bracket contents.
  - `collectStyleRules` walks sheets in the given order, depth first; a style rule's `order` is its visit index. Layers: each layer name (dotted; also those in `@layer a, b;` statements and `@import ... layer(x)`) gets the rank of its first declaration among its siblings; an anonymous block is a new sibling named `(anonymous)`; `layer` is the array of ranks from the top, `layerName` the dotted name. `sheet` is the sheet URL's path without the leading slash, or `<style>` for a sheet with no `href`. A sheet whose `cssRules` throws adds one to `sheetsUnread`. A visit past `maxVisits` (default `RULE_VISIT_MAX`) sets `stopped` and ends the walk.
  - `findRules`: a rule declares a property when `style.getPropertyValue(name) !== ''` for one of its names: `font-family` and `font-size` also `font`; `background-color` also `background`; `overflow` also `overflow-x` and `overflow-y`. Its specificity is the highest among its selectors for which `element.matches` is true (a selector that throws in `matches` is skipped). The element's `style` attribute is one more declaration with `inline: true`. `value` is the computed value, `declared` the winner's declared text, `rule` the selector text cut to 120 characters with `…`, or `inline`; `layer` is present only for a layered winner. For `visibility`, `font-family`, `font-size` and `color` (the inherited ones) with no declaration on the element, the nearest ancestor with one supplies the entry, plus `inherited: shortPath(ancestor)`. With no declaration found: `'search stopped'` when the walk stopped, else `'unknown'` when a sheet was unreadable, else `'none'`.
  - The comparator, in the order the tests pin, from Cascade 5 section 6.1:

```js
// Algorithm: cascade sort order. Source: CSS Cascading and Inheritance Level 5, section 6.1 (importance, then
// element-attached styles, then layers, then specificity per Selectors Level 4 section 17, then order of appearance).
// A layer is the array of sibling ranks from the top; a missing rank is the implicit final layer (Cascade 5 section
// 6.4: unlayered styles, at the top or directly inside a layer, come after that level's named layers), and important
// declarations reverse the layer order.
export function compareDeclarations(a, b) {
   if (a.important !== b.important) {
      return a.important ? 1 : -1;
   }
   if (a.inline !== b.inline) {
      return a.inline ? 1 : -1;
   }
   const layers = compareLayers(a.layer, b.layer);
   if (layers !== 0) {
      return a.important ? -layers : layers;
   }
   for (let index = 0; index < 3; index += 1) {
      if (a.specificity[index] !== b.specificity[index]) {
         return a.specificity[index] - b.specificity[index];
      }
   }
   return a.order - b.order;
}

function compareLayers(a, b) {
   for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const left = a[index] ?? Infinity;
      const right = b[index] ?? Infinity;
      if (left !== right) {
         return left < right ? -1 : 1;
      }
   }
   return 0;
}
```

- [ ] **Step 4:** Run `npx vitest run tests/unit/inspectSpecificity.test.js tests/unit/inspectCascade.test.js` and `npx eslint shared src tests server`. Expected: all pass, no lint errors.
- [ ] **Step 5: Commit**

```bash
git add src/bridge/inspect/specificity.js src/bridge/inspect/cascade.js tests/unit/inspectSpecificity.test.js tests/unit/inspectCascade.test.js
git commit -m "feat: find the stylesheet rule behind each inspected property"
```

---

### Task 4: Capture state and the Allow capture button

**Implementer:** `wiretap:foundry-module-dev`. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-client`, `web-ui:svelte-5` and `foundry-vtt:foundry-svelte`.

**Brief:** The owner ruled that capture must work in their GM tab, through the browser's sharing of the current tab, allowed once per session by a click on an "Allow capture" button in the Wiretap tab, and that a GM tab never starts sharing by itself (design sections "Owner rulings" and "Pictures"). The agent browser starts sharing by itself on its first picture call. This task delivers the capture state, its start, stop and frame read, and the button with its status line. Assumes from `docs/experiments/2026-12-18-element-capture-readings.md` R2: a first `requestVideoFrameCallback` on an off-page video arrives within 500 ms on a page where nothing changes. If R2 shows no callback or longer times, stop and report before building the frame read.

**Files:**
- Create: `src/bridge/inspect/capture.svelte.js`, `src/components/CaptureControl.svelte`
- Modify: `src/components/Wiretap.svelte` (render `<CaptureControl />` right after `</header>`, outside the terminal conditional, so the docked and popped-out tabs both show it), `lang/en.json`
- Test: `tests/unit/captureState.test.js`, `tests/unit/CaptureControl.test.js`; keep `tests/unit/Wiretap.test.js` passing

**Interfaces:**
- Consumes: `ScriptError` from `src/bridge/scripts/registry.js`.
- Produces (`src/bridge/inspect/capture.svelte.js`):

```js
/** @typedef {'off' | 'on' | 'cancelled' | 'unavailable'} CaptureStatus */
export const FRAME_WAIT_MS = 1000;
export const captureState = $state({ status: 'off' }); // 'unavailable' at load when navigator.mediaDevices?.getDisplayMedia is absent
export async function allowCapture() {}  // Promise<void>: getDisplayMedia({ video: true, audio: false, preferCurrentTab: true })
export function stopCapture() {}         // void: stops the tracks, status 'off'
export async function ensureCapture() {} // Promise<boolean>: starts when not on; concurrent calls share one start; true when on
export async function captureFrame() {}  // Promise<{ frame: HTMLCanvasElement, width: number, height: number }>
```

  `captureFrame` throws `ScriptError('CAPTURE_FAILED', ...)` when sharing is off or no frame arrives within `FRAME_WAIT_MS`. It creates the off-page `<video muted>` for this call only, and releases it (`pause()`, `srcObject = null`) before it returns or throws.

- Lang keys (exact copy): `WIRETAP.Capture.Allow` "Allow capture", `WIRETAP.Capture.Stop` "Stop capture", `WIRETAP.Capture.Status.Off` "Capture is off.", `WIRETAP.Capture.Status.On` "Capture is on: agents can take exact pictures of this tab.", `WIRETAP.Capture.Status.Cancelled` "Capture was cancelled or refused.", `WIRETAP.Capture.Status.Unavailable` "Capture is not available in this browser."
- Markup the e2e relies on: `<div class="wiretap__capture">` holding `<button type="button" class="wiretap__capture-toggle">` and `<span class="wiretap__capture-status" data-status={captureState.status} role="status" aria-live="polite">`.

- [ ] **Step 1: Write the failing tests.** `tests/unit/captureState.test.js` (stub `navigator.mediaDevices` with a fake `getDisplayMedia` resolving a fake stream whose one track is an `EventTarget` with a `stop` spy; re-import the module per test after `vi.resetModules()` so the initial status is read fresh):

```js
it('starts off and turns on after allowCapture', async () => {
   expect(captureState.status).toBe('off');
   await allowCapture();
   expect(getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: false, preferCurrentTab: true });
   expect(captureState.status).toBe('on');
});
it('marks a refused prompt as cancelled', async () => {
   getDisplayMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
   await allowCapture();
   expect(captureState.status).toBe('cancelled');
});
it('stops the tracks and turns off on stopCapture', async () => {
   await allowCapture();
   stopCapture();
   expect(track.stop).toHaveBeenCalled();
   expect(captureState.status).toBe('off');
});
it('turns off when the track ends', async () => {
   await allowCapture();
   track.dispatchEvent(new Event('ended'));
   expect(captureState.status).toBe('off');
});
it('starts once for two concurrent ensureCapture calls', async () => {
   const results = await Promise.all([ensureCapture(), ensureCapture()]);
   expect(results).toEqual([true, true]);
   expect(getDisplayMedia).toHaveBeenCalledTimes(1);
});
it('refuses a frame read while off', async () => {
   await expect(captureFrame()).rejects.toMatchObject({ code: 'CAPTURE_FAILED' });
});
it('marks capture unavailable and disables the button without mediaDevices', async () => {
   // navigator.mediaDevices undefined before the module loads
   expect(captureState.status).toBe('unavailable');
   expect(await ensureCapture()).toBe(false);
});
```

  `tests/unit/CaptureControl.test.js` (testing-library, as `tests/unit/ClaudeToolbar.test.js` does; `game.i18n.localize` returns its key):

```js
it('shows Allow capture while off and calls allowCapture on click', async () => {});
it('shows Stop capture while on and calls stopCapture on click', async () => {});
it('shows the status text and data-status for each status', () => {
   // off, on, cancelled, unavailable -> WIRETAP.Capture.Status.Off / .On / .Cancelled / .Unavailable
});
it('disables the button while unavailable', () => {});
```

- [ ] **Step 2:** Run `npx vitest run tests/unit/captureState.test.js tests/unit/CaptureControl.test.js`. Expected: FAIL (modules not found).
- [ ] **Step 3:** Implement `capture.svelte.js` (signatures above), `CaptureControl.svelte` (Svelte 5 runes, scoped SCSS only, styled like the header button in `Wiretap.svelte`), the `Wiretap.svelte` change and the lang keys. `captureFrame` waits for the first `requestVideoFrameCallback` after `play()`, draws the frame to a new canvas of `videoWidth` by `videoHeight`, and returns it with those sizes. A track's `ended` event clears the stream and sets `off`.
- [ ] **Step 4:** Run `npx vitest run tests/unit/captureState.test.js tests/unit/CaptureControl.test.js tests/unit/Wiretap.test.js`, `npx eslint shared src tests server`, `npm run stylelint` and `npm run build`. Expected: all pass; the build emits only `index.js`, `index.js.map` and `style.css`.
- [ ] **Step 5: Commit**

```bash
git add src/bridge/inspect/capture.svelte.js src/components/CaptureControl.svelte src/components/Wiretap.svelte lang/en.json tests/unit/captureState.test.js tests/unit/CaptureControl.test.js
git commit -m "feat: add the Allow capture button and tab capture state"
```

---

### Task 5: Pictures (method choice, exact crop, redraw, encode)

**Implementer:** `wiretap:foundry-module-dev`. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-view` and `wiretap:wiretap-scripts`.

**Brief:** The owner ruled that the tool returns a picture only on request; in the GM tab it is exact (tab sharing) when sharing is on and the element is fully on screen, else redrawn with `html-to-image`; the result says which method made it; the agent may ask for one method; the picture follows `view_scene`'s limits (design sections "Owner rulings" and "Pictures"). This task delivers the picture of one element. Assumes from `docs/experiments/2026-12-18-element-capture-readings.md`: R3, a frame cropped at the frame-to-viewport ratio shows the element; R4, `html-to-image` renders each target in under 5,000 ms. Option rule from R4: use option set (a) `{ pixelRatio }` if R4 shows the whole window with it, else set (c) with its `style` override; add `skipFonts: true` when R4's time for set (a) on the actor sheet is over 3,000 ms. Name the options used in the commit message. If R4 shows no set renders the window, or times over 5,000 ms, stop and report.

**Files:**
- Modify: `src/bridge/view/encode.js` (optional third parameter of `encodeWithin`)
- Create: `src/bridge/inspect/picture.js`
- Test: `tests/unit/inspectPicture.test.js`; `tests/unit/viewScene.test.js` must still pass (its `VIEW_TOO_LARGE` case pins the default refusal)

**Interfaces:**
- Consumes: `captureState`, `ensureCapture()`, `captureFrame()` (Task 4); `InspectView` (Task 2); `getBudget('IMAGE_MAX_SIDE_PIXELS')` from `$shared/budgets.js`; `toCanvas` from `html-to-image` (static import).
- Produces:

```js
// src/bridge/view/encode.js
export async function encodeWithin(render, budget = IMAGE_BASE64_MAX, refusal = {
   code: 'VIEW_TOO_LARGE',
   message: 'The view does not fit the image size bound; ask for a smaller region.',
}) {} // Promise<{ data: string, factor: number }>

// src/bridge/inspect/picture.js
/** @typedef {{ method: 'exact' | 'redrawn', scale: number, data: string }} Picture  scale: CSS pixels per image pixel, 2 decimals */
export function choosePictureMethod(requested, state) {} // 'auto' | 'exact' | 'redrawn', { sharing, visible, agent } -> 'exact' | 'redrawn'
export function isFullyVisible(element, view) {}         // -> boolean
export async function takePicture(element, requested, deps) {} // deps { view, agent, createCanvas? } -> Promise<Picture | { failed: 'CAPTURE_FAILED' }>
```

  Refusal texts: `CAPTURE_NOT_ALLOWED` "Ask the GM to press Allow capture in the Wiretap tab." (agent: "The agent browser could not start tab capture."); `CAPTURE_NOT_VISIBLE` "The element is not fully on screen and uncovered; pass method auto or redrawn."; `CAPTURE_TOO_LARGE` "The picture does not fit the image size bound; inspect a smaller element."

- [ ] **Step 1: Write the failing tests** in `tests/unit/inspectPicture.test.js` (`vi.mock('html-to-image', () => ({ toCanvas: vi.fn() }))`; `vi.mock` of `~/bridge/inspect/capture.svelte.js`; fake canvases through `createCanvas` whose `toDataURL` returns `'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(n)` and whose context records `drawImage`):

```js
it('chooses exact in auto when sharing and visible, else redrawn', () => {
   expect(choosePictureMethod('auto', { sharing: true, visible: true, agent: false })).toBe('exact');
   expect(choosePictureMethod('auto', { sharing: true, visible: false, agent: false })).toBe('redrawn');
   expect(choosePictureMethod('redrawn', { sharing: true, visible: true, agent: false })).toBe('redrawn');
});
it('redraws in auto when sharing is off', () => {
   expect(choosePictureMethod('auto', { sharing: false, visible: true, agent: false })).toBe('redrawn');
});
it('refuses exact with CAPTURE_NOT_ALLOWED when sharing is off', () => {
   expect(() => choosePictureMethod('exact', { sharing: false, visible: true, agent: false })).toThrow(expect.objectContaining({
      code: 'CAPTURE_NOT_ALLOWED',
      message: 'Ask the GM to press Allow capture in the Wiretap tab.',
   }));
   expect(() => choosePictureMethod('exact', { sharing: false, visible: true, agent: true })).toThrow(expect.objectContaining({
      message: 'The agent browser could not start tab capture.',
   }));
});
it('refuses exact with CAPTURE_NOT_VISIBLE when not fully visible', () => {});
it('reads an element past the viewport edge as not fully visible', () => {
   // viewport 1280x720, rect { x: 20, y: 600, width: 300, height: 200 }
   expect(isFullyVisible(element, view)).toBe(false);
});
it('reads a covered element as not fully visible', () => {
   // elementFromPoint returns an unrelated element at one of the five points
});
it('crops the frame at the frame-to-viewport ratio', async () => {
   // frame 2560x1440, viewport 1280x720, rect { x: 100, y: 50, width: 600, height: 400 }, sharing on, visible
   // expect drawImage(frame, 200, 100, 1200, 800, 0, 0, 1200, 800) on the source canvas,
   // the encoded canvas 1200x800, and the result { method: 'exact', scale: 0.5, data: expect.any(String) }
});
it('starts capture on an agent endpoint before choosing', async () => {
   // agent: true, status off -> ensureCapture called once; requested 'redrawn' -> not called
});
it('redraws with html-to-image at a pixel ratio that keeps the longest side at 1280', async () => {
   // rect 2560x400 -> toCanvas(element, expect.objectContaining({ pixelRatio: 0.5 }))
});
it('falls back to the redraw in auto when the exact capture throws', async () => {});
it('returns failed CAPTURE_FAILED when the redraw throws', async () => {
   toCanvas.mockRejectedValue(new Error('x'));
   await expect(takePicture(element, 'redrawn', deps)).resolves.toEqual({ failed: 'CAPTURE_FAILED' });
});
it('returns failed CAPTURE_FAILED for a zero-size element without drawing', async () => {});
it('shrinks by 0.85 and refuses with CAPTURE_TOO_LARGE after 6 renders', async () => {
   // every toDataURL is longer than 880,000 base64 characters
   await expect(takePicture(element, 'redrawn', deps)).rejects.toMatchObject({ code: 'CAPTURE_TOO_LARGE' });
   expect(renders).toBe(6);
   expect(toCanvas).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2:** Run `npx vitest run tests/unit/inspectPicture.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement `encodeWithin`'s third parameter (it throws `new ScriptError(refusal.code, refusal.message)`; existing callers are unchanged) and `picture.js`. `takePicture`: a zero-size box returns the failed note; on an agent endpoint with `requested !== 'redrawn'`, call `ensureCapture()` first; choose the method with `sharing = captureState.status === 'on'`; build the source canvas once (exact: `captureFrame()` cropped to the element's `rectOf` times the frame's `width / viewport.width` and `height / viewport.height`; redrawn: `toCanvas` at `pixelRatio = min(1, 1280 / longest CSS side)`); then `encodeWithin` whose `render(factor)` draws the source into a new canvas of its size times `min(1, 1280 / longest source side) * factor`, rounded, with the `CAPTURE_TOO_LARGE` refusal. `scale` is the element's CSS width divided by the image width, rounded to 2 decimals. A `CAPTURE_TOO_LARGE` refusal propagates; any other throw from the exact path falls back to the redraw in `auto` and gives the failed note for `exact`; a throw from the redraw gives the failed note.
- [ ] **Step 4:** Run `npx vitest run tests/unit/inspectPicture.test.js tests/unit/viewScene.test.js`, `npx eslint shared src tests server` and `npm run build`. Expected: all pass; the build emits only `index.js`, `index.js.map` and `style.css`.
- [ ] **Step 5: Commit**

```bash
git add src/bridge/view/encode.js src/bridge/inspect/picture.js tests/unit/inspectPicture.test.js
git commit -m "feat: take exact or redrawn pictures of an inspected element"
```

---

### Task 6: The inspect_element tool

**Implementer:** `wiretap:foundry-module-dev`. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-scripts`, `wiretap:wiretap-mcp-sessions` and `wiretap:wiretap-build-test`.

**Brief:** The owner asked for one core tool that inspects any rendered element and returns layout numbers by default and a picture only on request (design "The tool" and "Goals"). This task registers `inspect_element` as a shipped script built from `src/bridge/inspect/`, updates every test that lists the shipped scripts, and names the tool in the shipped skill, whose test fails otherwise.

**Files:**
- Create: `src/bridge/scripts/inspectDefinitions.js` (imports nothing), `src/bridge/scripts/inspectElement.js`
- Modify: `src/bridge/scripts/index.js` (append last), `skills/wiretap/SKILL.md`, `skills/wiretap/reference.md`
- Modify the tests that list shipped scripts: `tests/unit/shippedScriptList.test.js` (`inspect_element` is `requires: 'dom'`, `mutates: false`), `tests/unit/writeScripts.test.js` (order list), `tests/unit/scriptFixtures.js` (`shippedScripts()`), `tests/unit/contextBudget.test.js` (listing), `tests/unit/contextBudgetHarness.js` (a fixture like `view_scene`'s: a text part with an element row carrying all ten rules, 40 child rows and `rowsCut`, plus one PNG; budget `'SEARCH_PAGE_MAX_BYTES'`), `tests/integration/readTools.test.js` (listing, and `readOnlyHint: true`)
- Test: `tests/unit/inspectElement.test.js`

**Interfaces:**
- Consumes: `resolveTarget`, `buildRow`, `childRows`, `fitReport`, `shortPath`, `browserView` (Task 2); `collectStyleRules`, `findRules`, `INSPECT_PROPERTIES` (Task 3); `takePicture` (Task 5); `ImageResult` from `src/bridge/scripts/imageResult.js`; `ScriptError`.
- Produces (written multi-line in the real files, per the project style):

```js
// src/bridge/scripts/inspectDefinitions.js
export const INSPECT_TEXT_MAX_BYTES = 4000;
export const inspectElementDefinition = {
   name: 'inspect_element',
   version: '1.0.0',
   description: 'Inspect a page element by CSS selector or window title: box, why hidden or cut, styles and the rule behind each; optional PNG.',
   inputSchema: {
      type: 'object',
      properties: {
         selector: { type: 'string', maxLength: 500 },
         window: { type: 'string', maxLength: 200 },
         match: { type: 'integer', minimum: 1 },
         depth: { type: 'integer', minimum: 0, maximum: 3 },
         picture: { type: 'boolean' },
         method: { type: 'string', enum: ['auto', 'exact', 'redrawn'] },
      },
      additionalProperties: false,
   },
   result: { budgetBytes: INSPECT_TEXT_MAX_BYTES },
   requires: 'dom',
   mutates: false,
};

// src/bridge/scripts/inspectElement.js
export async function inspectElementHandler(args, ctx) {} // -> Promise<object | ImageResult>
```

  Result text: `{ matches, list }` for a list; otherwise `{ element: Row & { path, rules }, children: Row[], rowsCut?, sheetsUnread?, ruleSearch?: 'stopped', picture?: { method, scale } | { failed: 'CAPTURE_FAILED' } }`, paired with one PNG when a picture was taken.

- [ ] **Step 1: Write the failing tests** in `tests/unit/inspectElement.test.js` (happy-dom document; `vi.mock` of `~/bridge/inspect/picture.js`; `browserView` mocked to a fake view; a `game.settings.get` stub for `endpointKind`; `ctx` is `{ dom: { document }, signal, log }`):

```js
it('keeps the definition valid, small and routed to the DOM', () => {
   expect(validateScriptDefinition(inspectElementDefinition, 'shipped').ok).toBe(true);
   expect(inspectElementDefinition).toMatchObject({ requires: 'dom', mutates: false, result: { budgetBytes: 4000 } });
   expect(inspectElementDefinition.description.length).toBeLessThanOrEqual(160);
   expect(definitionBytes('inspect_element', inspectElementDefinition.description, compileSchema(inspectElementDefinition.inputSchema).listed)).toBeLessThanOrEqual(800);
});
it('refuses method without picture', async () => {
   await expect(inspectElementHandler({ selector: 'div', method: 'exact' }, ctx)).rejects.toMatchObject({
      code: 'ARGS_INVALID',
      message: 'method needs picture: true.',
   });
});
it('returns the match list and takes no picture', async () => {
   // three <li>
   const result = await inspectElementHandler({ selector: 'li', picture: true }, ctx);
   expect(result).toEqual({ matches: 3, list: expect.any(Array) });
   expect(takePicture).not.toHaveBeenCalled();
});
it('returns the element row with its path and ten rules, and depth-1 children by default', async () => {
   const result = await inspectElementHandler({ selector: '#target' }, ctx);
   expect(Object.keys(result.element.rules)).toEqual(INSPECT_PROPERTIES);
   expect(result.element.path).toBe('div#target');
   expect(result.children.length).toBeGreaterThan(0);
   expect(result.children.every((row) => row.depth === 1)).toBe(true);
   expect(result.picture).toBeUndefined();
});
it('refuses a picture of the board with CAPTURE_USE_VIEW_SCENE', async () => {
   await expect(inspectElementHandler({ selector: '#board', picture: true }, ctx)).rejects.toMatchObject({
      code: 'CAPTURE_USE_VIEW_SCENE',
      message: 'The game board is not captured here; use view_scene.',
   });
});
it('pairs one PNG and the picture label with the text', async () => {
   takePicture.mockResolvedValue({ method: 'redrawn', scale: 1, data: 'iVBORw0KGgoAAAA' });
   const result = await inspectElementHandler({ selector: '#target', picture: true }, ctx);
   expect(result).toBeInstanceOf(ImageResult);
   expect(result.result.picture).toEqual({ method: 'redrawn', scale: 1 });
   expect(result.images).toEqual([{ data: 'iVBORw0KGgoAAAA', mimeType: 'image/png' }]);
});
it('returns the numbers with a failed note when the picture fails', async () => {
   takePicture.mockResolvedValue({ failed: 'CAPTURE_FAILED' });
   const result = await inspectElementHandler({ selector: '#target', picture: true }, ctx);
   expect(result.picture).toEqual({ failed: 'CAPTURE_FAILED' });
});
it('passes agent: true when the endpointKind setting is agent', async () => {});
it('keeps the serialized text within 4,000 bytes', async () => {});
```

- [ ] **Step 2:** Run `npx vitest run tests/unit/inspectElement.test.js`. Expected: FAIL (modules not found).
- [ ] **Step 3:** Implement the definition and the handler. Handler order: `method` without `picture` refused; `resolveTarget({ selector, window, match }, { document: ctx.dom.document, view, foundry, ui })`; a list returns at once; `buildRow(element, view, false)` plus `path: shortPath(element)` and `rules: findRules(element, collection, view)` with `collection = collectStyleRules(ctx.dom.document.styleSheets, { matchMedia: (query) => window.matchMedia(query), supports: (condition) => CSS.supports(condition) })`; `childRows(element, args.depth ?? 1, view)`; when `picture`, the board check (`element.id === 'board'`) and `takePicture(element, args.method ?? 'auto', { view, agent })` with `agent = game.settings.get('wiretap', 'endpointKind') === 'agent'`; `sheetsUnread` and `ruleSearch` only when non-zero or stopped; finally `fitReport(base, rows, cut, INSPECT_TEXT_MAX_BYTES)`. Register in `index.js`, appended last. Update the listed tests. In `skills/wiretap/SKILL.md`, name `mcp__wiretap__inspect_element` in the "Files, views, fog" bullet: when to use it (an element drawn wrong, or how an unknown window is laid out), `selector` or `window`, and `picture: true` for a PNG labelled exact or redrawn. `tests/unit/shippedSkill.test.js` pins `text.trimEnd().split('\n').length <= 87` and the file has 87 lines now, so tighten wording to keep the count; add no line. In `skills/wiretap/reference.md`, add a section "Inspecting elements" (the arguments, the list on several matches, the row fields and hidden reasons, the rule values `inline`, `none`, `unknown`, `search stopped` and `inherited`, the picture methods and when `auto` picks each, the Allow capture button, and the limits: `@container` rules are treated as matching, nested style rules are not read, and shadow roots and iframes are not reached) and the tool's codes under "Codes of one tool".
- [ ] **Step 4:** Run `npx vitest run tests/unit/inspectElement.test.js tests/unit/shippedScriptList.test.js tests/unit/writeScripts.test.js tests/unit/contextBudget.test.js tests/unit/shippedSkill.test.js tests/integration/readTools.test.js`, `npx eslint shared src tests server` and `npm run build`. Expected: all pass.
- [ ] **Step 5: Commit**

```bash
git add src/bridge/scripts/inspectDefinitions.js src/bridge/scripts/inspectElement.js src/bridge/scripts/index.js skills/wiretap/SKILL.md skills/wiretap/reference.md tests/unit/inspectElement.test.js tests/unit/shippedScriptList.test.js tests/unit/writeScripts.test.js tests/unit/scriptFixtures.js tests/unit/contextBudget.test.js tests/unit/contextBudgetHarness.js tests/integration/readTools.test.js
git commit -m "feat: ship the inspect_element tool"
```

---

### Task 7: Launch switch and end-to-end tests

**Implementer:** `wiretap:wiretap-coder`. Load `wiretap:wiretap-codebase-core`, `wiretap:wiretap-agents` and `wiretap:wiretap-build-test`.

**Brief:** The owner asked that capture works in the GM tab and in the agent browser (design "Pictures" and "Tests"). This task adds the Chrome switch that accepts tab sharing without a prompt to the agent browser and to the e2e, and proves the tool on the live world: the numbers of a known window with a cascade the test sets up, a redrawn picture, an exact picture after a click on Allow capture, two refusals, and the agent browser's exact picture. Browser for the GM-tab spec, from `docs/experiments/2026-12-18-element-capture-readings.md` R1: if setting (a) resolved, add nothing; otherwise add `test.use({ channel })` with the first of `'chromium'` and `'chrome'` that resolved, in `tests/e2e/inspectElement.spec.js` only, so other specs keep their browser. If none resolved, stop and report. Where the tests below say `settings-config` and `Configure Settings`, use the window id and title R7 recorded.

**Files:**
- Modify: `server/agentBrowser.ts` (`launchOptions` adds `args: ['--auto-accept-this-tab-capture']`), `tests/unit/agentBrowser.test.js` (its `launchOptions` assertion), `playwright.config.mjs` (`use.launchOptions.args: ['--auto-accept-this-tab-capture']`), `tests/e2e/agentTools.spec.js` (one matrix case)
- Create: `tests/e2e/inspectElement.spec.js` (model: `tests/e2e/viewScene.spec.js`: gate sidecar, the human GM tab only, an MCP SDK client)

**Interfaces:**
- Consumes: `inspect_element` over MCP (Task 6); the markup `#sidebar section.wiretap .wiretap__capture-toggle` and `.wiretap__capture-status[data-status]` (Task 4); `INSPECT_TEXT_MAX_BYTES` from `src/bridge/scripts/inspectDefinitions.js`.
- Produces: nothing later tasks consume.

- [ ] **Step 1: Write the failing tests.** In `tests/unit/agentBrowser.test.js` the expected object of `launchOptions({ channel: 'chrome' })` gains `args: ['--auto-accept-this-tab-capture']`. `tests/e2e/inspectElement.spec.js` (every wait inside the page at most 1,000 ms; clear notifications and make `#notifications` non-interactive as `openTab` in `tests/e2e/fixtures.js` does; each test opens Configure Settings with `game.settings.sheet.render({ force: true })`, positions it with `setPosition({ left: 20, top: 20, width: 600, height: 500 })`, and closes it in `afterEach`):

```js
test('reports the numbers and the winning rule of a known window', async ({ page }) => {
   // page.addStyleTag: '@layer wiretape2e { #settings-config { background-color: rgb(1, 2, 3) !important } } #settings-config { background-color: rgb(4, 5, 6) }'
   const text = await inspect({ window: 'Configure Settings' });
   expect(text.element.id).toBe('settings-config');
   expect(text.element.box[2]).toBe(600);
   expect(text.element.rules['background-color']).toEqual({
      value: 'rgb(1, 2, 3)',
      declared: 'rgb(1, 2, 3)',
      rule: '#settings-config',
      sheet: '<style>',
      layer: 'wiretape2e',
   });
   expect(text.children.length).toBeGreaterThan(0);
   expect(new TextEncoder().encode(JSON.stringify(text)).length).toBeLessThanOrEqual(INSPECT_TEXT_MAX_BYTES);
});
test('returns a redrawn picture on request', async () => {
   const { text, images } = await inspectWithImages({ window: 'Configure Settings', picture: true, method: 'redrawn' });
   expect(text.picture.method).toBe('redrawn');
   expect(images).toHaveLength(1);
   expect(images[0].data.startsWith('iVBORw0KGgo')).toBe(true);
});
test('refuses exact before Allow capture', async () => {
   // isError true; the text holds CAPTURE_NOT_ALLOWED and 'Ask the GM to press Allow capture in the Wiretap tab.'
});
test('takes an exact picture after Allow capture', async ({ page }) => {
   // open the Wiretap tab, click .wiretap__capture-toggle, expect data-status 'on' (timeout 1000)
   const { text, images } = await inspectWithImages({ window: 'Configure Settings', picture: true });
   expect(text.picture.method).toBe('exact');
   expect(Math.abs(pngWidth(images[0].data) - Math.round(600 / text.picture.scale))).toBeLessThanOrEqual(1);
   // click Stop capture, expect data-status 'off'
});
test('refuses a picture of the board', async () => {
   // { selector: '#board', picture: true } -> isError; the text holds CAPTURE_USE_VIEW_SCENE
});
```

  `pngWidth(base64)` is a spec-local helper that reads the big-endian width at bytes 16 to 19 of the decoded PNG. In `tests/e2e/agentTools.spec.js` add one matrix case: name `inspect_element`, budget `'INSPECT'` (with `limitOf` returning `INSPECT_TEXT_MAX_BYTES` for it, as it returns `VIEW_TEXT_MAX_BYTES` for `'VIEW'`), arguments `{ selector: 'body', picture: true }`, verified by `JSON.parse(text).picture.method === 'exact'` and one image. `body` always passes the visibility check, so the case proves the agent browser's own start of sharing.

- [ ] **Step 2:** Run `npx vitest run tests/unit/agentBrowser.test.js`. Expected: FAIL on the missing `args`.
- [ ] **Step 3:** Implement the two launch changes.
- [ ] **Step 4:** Run `npx vitest run tests/unit/agentBrowser.test.js`, `npm run typecheck` and `npx eslint shared src tests server`. Expected: all pass.
- [ ] **Step 5:** Check the shared resource is free, then run `npx playwright test tests/e2e/inspectElement.spec.js`. Expected: 5 passed. Then run `npx playwright test tests/e2e/agentTools.spec.js`. Expected: all passed, `inspect_element` included.
- [ ] **Step 6:** Recycle the e2e chunks with `trash`, then run `npm run build` and `npm run check:release`. Expected: passes.
- [ ] **Step 7: Commit**

```bash
git add server/agentBrowser.ts tests/unit/agentBrowser.test.js playwright.config.mjs tests/e2e/inspectElement.spec.js tests/e2e/agentTools.spec.js
git commit -m "test: auto-accept tab capture and prove inspect_element end to end"
```

---

### Task 8: Docs, graph and the phase test run

**Implementer:** `wiretap:wiretap-coder`. Load `wiretap:wiretap-codebase-core` and `wiretap:wiretap-build-test`.

**Brief:** The project requires every plan to end with its tracking docs current (`.claude/CLAUDE.md`, "Documentation"). This task brings the docs in line with the shipped `inspect_element`, refreshes the code graph, and runs the milestone's own tests plus the earlier tests that read what it changed. `docs/PLAN.md` stays forward-looking: no as-built notes, measured results, review fixes, counts or dates of work.

**Files:**
- Modify: `docs/PLAN.md`, `docs/TODO.md`, `docs/PROGRESS.md`, `README.md`

- [ ] **Step 1:** In `docs/PLAN.md`, rewrite row D37 in place as a `DECIDED` decision describing `inspect_element`: one core tool in place of the M15b sheet scripts `element_size`, `sheet_layout`, `inspect_sheet` and `screenshot`, which are not built; numbers by default, a picture on request; exact by tab sharing in the GM tab after Allow capture and in the agent browser under the launch switch, else redrawn with html-to-image and labelled; `view_scene`'s image limits; the board left to `view_scene`; the DOM route of D25. Make the other places that cite D37 agree with it, stating the current decision only: line 77 ("no screenshot tool is built (D37)"), line 195 (the image row's sentence on the 480,000 px default area belonging to the unbuilt screenshot tool), line 597 ("M15b is dropped (D37)") and line 923 ("the region capture API (not built, D37)").
- [ ] **Step 2:** In `docs/TODO.md`, delete the "Element capture tool" entry. In `docs/PROGRESS.md`, add a row to "Milestone completion" and a short status section: what shipped, the readings file `docs/experiments/2026-12-18-element-capture-readings.md`, the phase run's commands and times (from `date`), and the owner's open manual check (the first Allow capture click in their own GM tab). In `README.md`, add `inspect_element` to the tool list near line 752, to the read-only list near line 275, and a short description beside `view_scene`'s near line 499.
- [ ] **Step 3:** Log any bug found during the milestone in `docs/OPEN_BUGS.md` and any anomaly in `docs/POST_WORK_FINDINGS.md`; with none, change neither.
- [ ] **Step 4:** Run `graphify update .`. Expected: exits 0.
- [ ] **Step 5: Phase test run.** Check the shared resource is free. Record the start with `date`, then run in order: `npx vitest run tests/unit/inspectElements.test.js tests/unit/inspectSpecificity.test.js tests/unit/inspectCascade.test.js tests/unit/captureState.test.js tests/unit/CaptureControl.test.js tests/unit/inspectPicture.test.js tests/unit/inspectElement.test.js tests/unit/viewScene.test.js tests/unit/Wiretap.test.js tests/unit/agentBrowser.test.js tests/unit/shippedScriptList.test.js tests/unit/writeScripts.test.js tests/unit/contextBudget.test.js tests/unit/shippedSkill.test.js tests/integration/readTools.test.js`, `npm run typecheck`, `npx eslint shared src tests server`, `npm run stylelint`, `npx playwright test tests/e2e/inspectElement.spec.js tests/e2e/viewScene.spec.js tests/e2e/agentTools.spec.js`, and record the end with `date`. Expected: every command passes, within 10 minutes in total; write the time into `docs/PROGRESS.md`. If it runs longer, report the time to the dispatcher instead of trimming tests.
- [ ] **Step 6:** Recycle the e2e chunks and `debug/dumps/element-capture/` with `trash` (forward-slash paths; verify each is gone), then run `npm run build` and `npm run check:release`. Expected: passes.
- [ ] **Step 7: Commit**

```bash
git add docs/PLAN.md docs/TODO.md docs/PROGRESS.md README.md
git commit -m "docs: record the inspect_element milestone"
```

  Add `docs/OPEN_BUGS.md` or `docs/POST_WORK_FINDINGS.md` to the commit only if Step 3 changed them.

**Plugin skills the calling session updates afterwards** (outside this repository): `wiretap:wiretap-scripts` (the tool, its definition and handler, `SKILL.md` and `reference.md`), `wiretap:wiretap-view` (the encoder's refusal parameter and its second user), `wiretap:wiretap-client` (the button, `capture.svelte.js`, the lang keys, the shipped script count), `wiretap:wiretap-agents` (the launch switch), `wiretap:wiretap-build-test` (the e2e switch, the new spec, the harness fixture), `wiretap:wiretap-mcp-bridge` and `wiretap:wiretap-mcp-sessions` where they list the shipped tools, `wiretap:wiretap-codebase-core` (subsystem map). `src/bridge/inspect/` is a new subsystem folder, so the growth rule calls for a new `wiretap:wiretap-inspect` skill owning it and its tests.

## Model/Effort directives

Execution method: one at a time (superpowers:subagent-driven-development with dispatching-sdd-agents).

- Implementers are the project's agents named in each task: `wiretap:foundry-module-dev` for client `.js` and `.svelte` work (Tasks 2 to 6), `wiretap:wiretap-coder` for everything else (Tasks 1, 7 and 8). The `dispatching-sdd-agents` tiers choose only their model and effort; a BLOCKED, or a DONE_WITH_CONCERNS citing complexity, goes one rung up (Sonnet high, then Opus high), then to the owner.
- Per-task review: `wiretap:wiretap-spec-reviewer`, then `wiretap:wiretap-code-reviewer`; three fix rounds at most per task, then stop and diagnose (`sdd-drift-checker`).
- Final whole-branch review: `sdd-final-reviewer`, with the project rules that apply carried in its dispatch (it starts without any `CLAUDE.md`).
- Tasks 1, 7 and 8 use the shared e2e resource; no other e2e run may overlap them.

## Buddy-check directives

- Plan buddy check: not run (owner away and delegated design and plans; the design had a builder check and its
  measurements were taken before planning).
- Flagged tasks: 7 (changes the agent browser's launch switches: process spawn, a project high-risk category). Per the
  project rule its review is a buddy check with wiretap:wiretap-spec-reviewer and wiretap:wiretap-code-reviewer as the
  two seats, replacing the single review.
- Unflagged tasks showing risk signals: auto-upgrade (the project CLAUDE.md requires buddy-checking for security
  boundary, process spawn and protocol or API changes).
