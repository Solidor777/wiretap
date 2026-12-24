# Wiretap progress

Work history for the plan in [`PLAN.md`](PLAN.md): which milestones are done, when, with which commits, the results
they produced, and the revision history of the plan. The plan holds the forward-looking design; this file holds what
has happened. Update the completion table when a milestone finishes. Index of all docs: [`README.md`](README.md).

## Milestone completion

Dates and commits are read from `git log` (author dates). A milestone's range lists its feature, documentation and
follow-up commits in order. Test counts at each milestone's completion are not recorded in any commit message or
document, so none are stated here; the count at the time this file was written is below the table.

| Milestone | Status | Date | Commits | Results and specs |
|---|---|---|---|---|
| M0 Experiments against Foundry | Done | 2026-10-11 | `152a0b3` (results and plan revision 5) | [`experiments/2026-10-m0-results.md`](experiments/2026-10-m0-results.md); outcomes below |
| M1 Endpoint registry, routing, protocol v2 | Done | 2026-10-11 | `8039328` (spec), `2f2fd02`, `d8a8c5a`, `f955248`; health addendum `6dfda6c`, `813bcfa`, `235f287`; spec addendum `57d7466` | [`specs/2026-10-11-wiretap-m1-endpoint-registry-design.md`](specs/2026-10-11-wiretap-m1-endpoint-registry-design.md) |
| M13 Context-budget harness, result enforcer, handle store, path resolver | Done | 2026-10-11 | `8dfd583`, `9d5b3c8`, `63dcbd5`, `a6c8bdd`, `7fe196e`, `7c8ecc3` | calibration table below; `tests/measure/measureContext.mjs` |
| M2 Risk-gate options | Done | 2026-10-11 | `b2f47f4`, `507cffe`, `64fdba4`, `c4f88cd` (protocol version 3) | gate table in `shared/gates.js`; PLAN.md section 4.6 |
| M3 Stateful MCP sessions | Done | 2026-10-12 to 2026-10-13 | `ec7c592` (sessions, registry, HTTP hardening), `30843e5` (build output to `dist/`), `633752c` (skills, results, rules) | [`experiments/2026-10-m3-results.md`](experiments/2026-10-m3-results.md) (live check run 2026-10-12) |
| M14 Script runtime and the discovery layer | Done | 2026-10-13 | `23caf65`, `fa5a707`, `3892913`, `b645496` | [`PLAN.md`](PLAN.md) section 4.5 as-built note; client runtime in `src/bridge/scripts/`; user-facing skill `skills/wiretap/SKILL.md` |
| M5 Core write tools | Done | 2026-10-13 to 2026-11-20 | `9b6d091`, `6fca971`, `0edfa07` (phase A); `41e9a9a`, `5396629` (phase B) | [`PLAN.md`](PLAN.md) M5 as-built notes (phase A and review fixes); `create_documents`, `update_documents`, `delete_documents` in `src/bridge/scripts/`; measured after the review fixes: `npm test` 74 files, 2016 passed, 1 skipped; headless e2e 40 passed, 1 skipped; 8 tools, 4,490 B of definitions (`tests/measure/measureContext.mjs`). Phase B and review fixes (2026-10-13, MEASURED): `replace_document`, `batch`, `actAs`, `idempotencyKey`, handle inputs, strict arguments, the `_id` and `flags.wiretap` guard rules, batch settle and repair; `npm test` 89 files, 2274 passed, 1 skipped; headless e2e 54 passed, 1 skipped; 10 tools, 6,202 B of definitions (`replace_document` 562 B, `batch` 795 B); 50-document `create_documents` ack 3,541 B; mutation runs: round 1 `mutation-m5b.txt` (17 killed), round 2 `mutation-m5c.txt` (39, 37 killed, 2 equivalent), round 3 `mutation-m5d.txt` (20 plus 1 re-run, all killed but one equivalent: the `flags` value wrap by prefix-stripped key), round 4 `mutation-m5e.txt` (15, all killed); e2e output in `debug/dumps/e2e-final-m5e.txt`; `allowDelete` and `allowReplace` gates added |
| M4 Core read tools | Done | 2026-10-13 | `9962b95`, `19ebd5b`, `2dbd2d9`, `0a29cbb` | [`PLAN.md`](PLAN.md) M4 as-built notes (phases A and B); [`experiments/2026-10-m4-keyfields.md`](experiments/2026-10-m4-keyfields.md); `list_document_types`, `get_document`, `search_documents`, `describe_schema` in `src/bridge/scripts/` |
| M6 Sheets and gameplay | Done | 2026-11-20 | `28e9d9d` (plan); `ed1d665`, `00f9c97`, `d0ed9b1`, `6c92885`, `1111e3b`, `5c77795` (tasks 1 to 6); `d440b2c`, `45bea6b`, `9eb6132`, `67d9025`, `27e92af`, `cc791f8`, `10c7434`, `8eef884` (buddy-check fixes and plan edits); `36b7ae1`, `4b315cc`, `0ba0023` (e2e); `18ad618`, `e597c03` (docs); `0271675`, `f589a0c` (final-review minors) | [`plans/2026-11-20-wiretap-m6-sheets-gameplay.md`](plans/2026-11-20-wiretap-m6-sheets-gameplay.md); as-built notes below; `open_sheet`, `close_sheet`, `roll`, `draw_table`, `execute_macro` in `src/bridge/scripts/`; 15 tools, 8,149 B of definitions |
| M21 Document backups | Done | 2026-11-21 | `6240fec`, `54c8cf5` (design and plan); `a40549a`, `d5ac6a3`, `f9c9396`, `3f07730`, `e9b43e5`, `e242574`, `878fd7c`, `deab9a2`, `3892a93`, `02559ec`, `ba17214`, `7794af8`, `c23fe86`, `d55b285` (features and fixes); `3ce6382`, `a5d91c7`, `f5af418`, `ab1e290` (tests); merges `03d021d`, `2d94fc4`, `8bece31`, `b0f5801`, `02ebb31`, `427cf3e`, `3ba5819`, `e908f16`, `9080729`, `44c5dd9`; `docs: close M21; progress, README and skills` | [`specs/2026-11-21-wiretap-backups-design.md`](specs/2026-11-21-wiretap-backups-design.md), [`plans/2026-11-21-wiretap-m21-backups.md`](plans/2026-11-21-wiretap-m21-backups.md); as-built notes below; `backup_documents`, `list_backups`, `restore_backup`, `delete_backup` in `server/backupTools.ts`; 19 tools, 10,426 B of definitions |
| M18 Compendium pack tools | Done | 2026-11-21 | `54d4efc`, `d699d10` (design and plan); `c47f724`, `42339c3`, `c403eff`, `c91d3ee`, `6725a83`, `f46ae5f`, `47323be` (features and fix); `88ecf79`, `1dc40d9`, `8ec0fc1`, `783286d`, `0f7a306` (tests); merges `6f7c2fc`, `345deec`, `5cac131`, `725347c`, `4215d0a`, `6dc0c1e`, `9e9d542`, `c817cf0`, `94424ed`, `072c69e`, `ac01f05`; `fa227a6`, `9789438` and the final-review docs commit (docs) | [`specs/2026-11-21-wiretap-pack-tools-design.md`](specs/2026-11-21-wiretap-pack-tools-design.md), [`plans/2026-11-21-wiretap-m18-pack-tools.md`](plans/2026-11-21-wiretap-m18-pack-tools.md); as-built notes below; `create_pack`, `delete_pack` in `src/bridge/scripts/`; the `allowPackDeletion` gate; 21 tools, 11,330 B of definitions |
| M15a Copy by uuid and content versions | Done | 2026-11-21 to 2026-11-22 | `2a3a8d9`, `459296f` (design and plan); `1918444`, `21853aa`, `265f293`, `8dc2a52`, `bc7121d`, `c3ac487`, `de909a5`, `786b1b7`, `7866d14` (features and fixes); `69b51b6`, `0cde13c`, `bbd4fa3`, `716fa1e`, `3c488f1`, `3b7ba54`, `bd69cbb`, `a6031c8` (tests); `2473bc9`, `e5895f8`, `3165866`, `15601f2`, `1a2c3e4` and `docs: close M15a; progress, README and skills` (docs); `5d92760`, `173f932`, `bf3ae62` and `docs: M15a final-review progress` (final-review fixes) | [`plans/2026-11-21-wiretap-m15a-design.md`](plans/2026-11-21-wiretap-m15a-design.md), [`plans/2026-11-21-wiretap-m15a-plan.md`](plans/2026-11-21-wiretap-m15a-plan.md); as-built notes below; `fromUuids` on `create_documents`, `version` and `ifChanged` on `get_document`, the copy, actor and change-only recipes in `skills/wiretap/SKILL.md`; D35; 21 tools, 11,393 B of definitions |
| M7 Plugin tools | Done 2026-11-25 | 2026-11-23 to 2026-11-25 | `65954e5`, `a3a4ae1`, `178705d` (spec and plan edits); `454a901`, `5b6491d`, `401872b`, `bd166b0`, `430451c`, `63bb518`, `8bd344f`, `cd829a2`, `57a053d`, `19fb23f`, `cb7555f`, `bc9ee7d`, `b4ba096`, `d9e4ce7`, `cadd4b5`, `a952f1d` (plugin route, gates, API, no tool cap); `c35f0c5`, `fbf7761`, `2b8a8f9`, `7d1d165`, `04b97d4`, `cee7838`, `5b85fa1`, `9cb9e17` (no limits on the GM's choices); `42199f9`, `f0faf7d`, `ccfdee4`, `059ce17` (no silent cuts); `b07e7b8`, `5cf67e7`, `950b5db` (fixes); `6a821c1`, `3594a0e` (tests); `fa6d4bb` (example); `97937c2`, `8d81c6e`, `13ffc5d`, `f09c1b0`, `3b1637f` (docs, skills and comments); `2cc921a`, `0fcb66a`, `9eac937`, `126ddaf`, `cabb459` (final review fixes); `5ed84ae` (shared resources) | [`specs/2026-11-23-wiretap-m7-plugin-tools-design.md`](specs/2026-11-23-wiretap-m7-plugin-tools-design.md), [`plans/2026-11-23-wiretap-m7-plugin-tools.md`](plans/2026-11-23-wiretap-m7-plugin-tools.md); as-built notes below; `api.registerTool` and the `wiretap.registerTools` hook in `src/bridge/pluginApi.js`; `examples/spell-text-plugin/`; 21 tools, 10,918 B of definitions |
| Titan split | Done 2026-11-26 | 2026-11-25 to 2026-11-26 | `0b328d5`, `2aba396`, `36e2e1d` (design and plan); `40170a4` (the compact view uses the default key-name pattern only; `keyFields.js` and `keyFields.json` recycled); `docs: Wiretap ships no Titan key-field lists`; add-on `wiretap-titan-vttrpg` `09f6109` (the lists stored at `data/keyFields.json`, unread) | [`specs/2026-11-25-wiretap-titan-split-design.md`](specs/2026-11-25-wiretap-titan-split-design.md), [`plans/2026-11-25-wiretap-titan-split.md`](plans/2026-11-25-wiretap-titan-split.md); shipped code references no game system; measured: `npm test` 141 files, 3207 passed, 2 skipped; e2e `readTools.spec.js` and `everyType.spec.js` 7 passed (largest compact view 954 B) |
| M20 Add-on skills | Done 2026-11-29 | 2026-11-26 to 2026-11-27 | `7fab1a2`, `8b13afe`, `7aa7b29`, `b0c6b66` (Task 1 experiment and plan note); `456e5ae`, `6ae628c`, `ae94849`, `a338aea`, `4e965c0`, `0b2f2e5`, `a8b0114`, `7f1bd38`, `b388c97`, `0220d45`, `99e7635`, `f446aa3`, `abbdba5`, `b3be8ae`, `4a1f350` (features and fixes); `e2b5ffd`, `61c8f10`, `12299de`, `8acf2a9` (tests); `1e7559b`, `739d70b`, `94bf155`, `d67ed46`, `1b08ec4`, `2d0b8d4`, `8611203` (owner-ruling fixes and comments); merges `dc3073d`, `49d414b`, `871cdca`, `c706784`, `5c9d332`, `bb37a81`, `73ec761`, `ad89e48`, `0c072b3`, `5abfccc`, `b5e7e75`, `eb114b2`, `e1c7d66`, `22255c8`, `d31a1fa`, `904e80d`, `e04c91f`, `779a75b`, `fb9bed5`, `a60099d`; `docs: M20 add-on skills in the plan, progress, README and skills table` | [`specs/2026-11-26-wiretap-m20-addon-skills-design.md`](specs/2026-11-26-wiretap-m20-addon-skills-design.md), [`plans/2026-11-26-wiretap-m20-addon-skills.md`](plans/2026-11-26-wiretap-m20-addon-skills.md), [`experiments/2026-11-26-m20-add-dir-results.md`](experiments/2026-11-26-m20-add-dir-results.md); as-built notes below; `api.registerSkill`, the skill folder and `--add-dir`, `read_skill`, the review window; 22 tools, 11,402 B of definitions |
| M16 Agent-saved scripts | Done 2026-11-29 | 2026-11-29 | `bf93d2c`, `f60c49d`, `82dfcf7` (design, plan and estimate fix); `373e8d4`, `9c84ceb`, `8af8971`, `a594fd1`, `65f8df7`, `d99549b`, `d80aba8`, `abf52df`, `ed04731` (features and fixes); `5d73e3a`, `6393013`, `5882496`, `f01790e`, `2e6b3ed`, `afc903a` (tests); `8e15fde`, `14bca6e`, `60b6678` (final-review fixes); `54f1bd6`, `3fe7444`, `cee267d`, `596d816` (owner follow-ups: `agent__` reserved, scratch-store e2e sidecar, ask rule tested live); `docs: agent-saved scripts in the README, PLAN gate decision and M16 progress` | [`specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md`](specs/2026-11-29-wiretap-m16-agent-saved-scripts-design.md), [`plans/2026-11-29-wiretap-m16-agent-saved-scripts.md`](plans/2026-11-29-wiretap-m16-agent-saved-scripts.md); as-built notes below; `save_script`, `disable_script` and the saved tools `agent__<name>`; 24 tools, 12,593 B of definitions |
| M22 Write permissions and add-on images | Done 2026-12-03 | 2026-12-02 to 2026-12-03 | `cf0adcb` (plan); `024117c`, `88ac29b`, `c843c21`, `e93919e`, `83e0bc2`, `c573208`, `ede4756`, `129bb51`, `9840817`, `0ea63b1`, `f232450` (features); `a7ae09a`, `75e921c` (e2e); `e74ebf5` (example plugin); `docs: M22 write permissions and add-on images` | [`plans/2026-12-02-wiretap-m22-write-permissions.md`](plans/2026-12-02-wiretap-m22-write-permissions.md); as-built notes below; six write permission settings, the approval window, bridge protocol 6, image results from client tools; D36 |
| M9 Headless agent runner with agent users | Done 2026-12-05 | 2026-12-04 to 2026-12-05 | `6b0e2f4` (elicitation proof); `5af12bd`, `9c3ffe1`, `9512592`, `982684a`, `37e788d`, `a6a081d`, `2210b5d`, `e7f1871` (protocol 7 and approval by elicitation); `0bef91c`, `97c97f8`, `6ca3e22`, `ce95cae`, `0083751`, `3a36603`, `64d338e`, `80a6f69`, `b418074` (agent file, browser, runner and `--agent`); `ef42c56`, `64c7581`, `4486385`, `ab347be`, `db95cdc`, `7330e35` (e2e, the GM-tab drop fix and the idle measurement); `f45259b`, `473f000`, `1eb9c9a` (docs and skills list); `ce0fd3d`, `4f1bd16`, `72b340e`, `e4fb249`, `1859d18`, `2e05630`, `915cb02`, `3e42365`, `6e1f090` (join-page stall fix); `ce795b1`, `7965798`, `06416de` (self-connect fix); `5fcd235`, `3acbcf0`, `c83034e`, `a5c5a08` (final-review fix wave); `e519b84`, `585b523`, `cfd3116`, `392ddb5`, `9c663d9`, `cb6e89c` (closing fixes and tracking files) | [`specs/2026-12-04-wiretap-m9-agent-runner-design.md`](specs/2026-12-04-wiretap-m9-agent-runner-design.md), [`plans/2026-12-04-wiretap-m9-agent-runner.md`](plans/2026-12-04-wiretap-m9-agent-runner.md); as-built notes below; `--agent`, `.wiretap/agent.json`, the agent runner, `bridge:approvalAsk` (protocol 7), Ask by MCP elicitation; no new MCP tool |
| M23 Find, see and safety | Built 2026-12-06; final review pending | 2026-12-05 to 2026-12-06 | `a33e929`, `f3c8012`, `4a5a7bb`, `4c33751`, `2759ad3`, `cc66d7f`, `7dffb2a`, `8658fd5`, `1d4d289` (plan and spec edits); `3412673`, `e491a49`, `6e9003d`, `ea5551e`, `6a0a442`, `209299f`, `d873c5e`, `ae08f00`, `fcc9fa9`, `658ff78`, `027107a`, `523ee05`, `28b02de`, `7c2e7ec`, `98b0287`, `322b938`, `ed9e0b7`, `b9ee49e`, `3ac167a`, `a212128`, `f141180`, `05b0975`, `fde6db2`, `707ac07`, `62b4696`, `1fa8c73` (failing tests first); `d91b14d`, `3dd3319`, `e92a607`, `f738811`, `5687de1`, `547a7b5`, `67da157`, `dfbc1b3`, `897a82b`, `b43595a`, `c49f9b1`, `922b368`, `668ad21` (features); `49bffb2`, `48a26f3`, `99e2fd6`, `3763341`, `00714b8`, `540bf7e`, `49b7cbc`, `63312ad`, `f21cdea` (review fixes); `f086583`, `6fa073b`, `63f0e3e`, `aea7338`, `9e491f6`, `bab95fa`, `c945101`, `555769f`, `644391c`, `ca97ce0`, `d45fa13`, `52af3f5`, `e6c9d7f`, `f79a1de` (second owner gate: pattern worker, hidden player settings, body cap text, core name warning); `c3d8e31`, `cfc460c`, `df84f2c`, `eb3364a`, `8998dcc`, `b940d38`, `5dd147f`, `1149686`, `da2fb52` (fixes of the bugs the live run found); `docs: find, see and safety milestone documentation` | [`specs/2026-12-05-wiretap-find-see-safety-design.md`](specs/2026-12-05-wiretap-find-see-safety-design.md), [`plans/2026-12-05-wiretap-m1-find-see-safety.md`](plans/2026-12-05-wiretap-m1-find-see-safety.md); `browse_files`, `find_files`, `view_scene`, `reset_fog`, the write log and its window, the central query GM check and `api.registerQuery`, the GM-only tab, `_stats` read-only, size rules as warnings; D39, D40, D41. MEASURED (2026-12-07): `npm test` 213 files, 4026 passed, 3 skipped; full headless e2e 123 passed, 1 skipped, 0 failed (`debug/dumps/m23-e2e-2.json`); the `find_files` walk check visited 200 folders, `cut: true`, 1,348 ms (1,715 ms in the first full run), inside the 5,000 ms walk cap; `tests/measure/measureContext.mjs` 0 hard failures, 0 warnings, 28 tools, 14,814 B of definitions (`debug/dumps/m23-measure.txt`); the five bugs the run found are in `CLOSED_BUGS.md` |
| M24 Build scenes and query | Done 2026-12-10 | 2026-12-08 to 2026-12-10 | `803c256`, `ad86765`, `4437cfe`, `40dbd4b`, `bcca3da`, `111c161`, `f4df39a`, `3a41e20`, `8d5f53b`, `d7112f6`, `8360266`, `372a07f`, `d0db62f`, `174a165`, `fb3dd46` (design, plan edits and bug log); `bcd94a5`, `d0dcbbb`, `127b29c`, `3074629`, `39a657f`, `a89e6ec`, `5d78b7e`, `d059c3b`, `95d4e18`, `1986266` (failing tests first); `736d35c`, `10b1d56`, `6172e7d`, `540b406`, `5dea719`, `33d6666`, `905b8e6`, `3e26a04`, `2828284`, `79f14eb`, `64f2bf3` (features); `306e56f`, `cb7769b`, `ef47107`, `b483caf`, `26e9b01`, `9770094`, `10752aa`, `a7f295f`, `3d9607c`, `5827579`, `1a2399b`, `62468d4` (review and live-run fixes); `fae8a98`, `3490c05`, `f61e224`, `d469d75`, `32eeb89`, `bee2e3d`, `21ad39b`, `6f3005a`, `76be8e3`, `02e532b`, `8717638`, `c15ac57`, `a61ef10`, `d78e4c0`, `053f095`, `9498977`, `237365d`, `cf48b1e`, `89f1e6e`, `616618a`, `58588be`, `c4d0c2b`, `4ad7ff7`, `e0d2b6d`, `e5a5040`, `bbd77a9`, `9e1f4cb`, `837a1c1`, `129a840`, `44bc884`, `f61aaa7`, `6b9affd`, `1183fcf` (added cases, test corrections and pinned review findings); `8c1c0e5`, `e5ae0ca` (comment wrapping); `2d4283b`, `6cf1084` (e2e harness: a sidecar left starting by a hook timeout is stopped); `4bfd5ae`, `80a8aaf`, `5b563aa` (final-review fixes: `update_matching` refuses changes too long for the approval detail only when the GM is asked; filter docs); `docs: M24 build scenes and query in the plan, progress, TODO and README` | [`specs/2026-12-05-wiretap-build-scenes-query-design.md`](specs/2026-12-05-wiretap-build-scenes-query-design.md), [`plans/2026-12-08-wiretap-m24-build-scenes-query.md`](plans/2026-12-08-wiretap-m24-build-scenes-query.md); `place_tokens`, `edit_tokens`, `place_tiles`, `update_matching`, the `search_documents` operators, `sort` and `parentType`, the approval detail line; D42, D43. MEASURED (2026-12-10): `npm test` 221 files, 4,260 passed (after the final-review fixes), 3 skipped; typecheck, eslint and stylelint exit 0; full headless e2e on a quiet machine 134 passed, 1 skipped (`keyFields.measure`), 0 failed. Two earlier full runs under heavy CPU load failed on load-only timings and found two real defects, both fixed: `place_tokens` with `values` crashed on a new token's null delta, and the price-sort e2e mapped created items by response order. Listed definitions over the 800 B guideline (warnings only): `search_documents` 860 B, `place_tokens` 1,188 B, `edit_tokens` 1,426 B, `place_tiles` 1,275 B, `update_matching` 1,056 B (`debug/dumps/m24-measure.txt`). Bugs fixed in the milestone: hidden characters in approval text are shown as `\uXXXX` escapes (one set, `shared/logText.js`); non-base64 and browser-normalised data URIs need `allowFileUpload`. 83 commits before the docs commit |
| M25 Multi-level markup (add-on wiretap-markup, its M2) | Done 2026-12-10 | 2026-12-10 | In the wiretap-markup repository: `328c2f1`, `eb83a27`, `ca1d2a1`, `3308a05`, `92050d7` (design, owner calls and plan); `795a265`, `5fd15d0`, `bcc4b6d`, `b34f764`, `b750800`, `919785a`, `5a54897`, `bd4688c` (failing tests first); `6f300d9`, `a1a5d5d`, `0bd3bc4`, `66f3a86`, `43f2490`, `4e03694` (features and guide skill); `fa28944`, `4b1774e`, `26658ab`, `fe985ac`, `9b36223`, `409108a`, `b1df30e`, `2ab3bb6`, `69a644e` (fixes of the bugs the full runs found and their logs); `54c5d1c` (README, progress and TODO); `f0f132b`, `2cbb9f0`, `e6dfdcd`, `34d6748` (the bugs the final review's rounds found and their logs); `9bda0a2` (progress, TODO and guide reference after the final review). In Wiretap: `docs: M25 multi-level markup in the plan and progress`, `docs: M25 done after the final review` | [`wiretap-markup/docs/specs/2026-12-05-wiretap-markup-m2-multilevel-design.md`](../../wiretap-markup/docs/specs/2026-12-05-wiretap-markup-m2-multilevel-design.md), [`wiretap-markup/docs/plans/2026-12-10-wiretap-markup-m2-multilevel.md`](../../wiretap-markup/docs/plans/2026-12-10-wiretap-markup-m2-multilevel.md); level links committed as `changeLevel` regions, shared walls by home level, the `map_check` link and shared rows with the Merge tolerance setting (grid spaces, default 0.5), `map_view` on the core renderer with markup's renderer removed; no Wiretap code change. MEASURED (2026-12-10): markup `npm test` 44 files, 350 passed; markup eslint exit 0; markup headless e2e 24 passed (four multi-level tests included); Wiretap `npm test` 221 files, 4,260 passed, 3 skipped; `npm run build` and `npm run check:release` exit 0 in both repositories. Seven bugs fixed in the milestone (markup `CLOSED_BUGS.md`): `map_edit`'s listed definition over the 800 B guideline with an uncapped `levels` list, the guide `SKILL.md` and then `reference.md` over the 8,000 B `read_skill` cap, an e2e test missing the `links` count, the `map_commit` note after a delete that stopped partway (it now says a failed delete may already have removed some of the old walls and regions and the counts cover only the delete chunks that finished), the `map_commit` description naming only stair regions, a stale comment in the e2e wall helpers. Deferred (markup `TODO.md`): after a delete stops partway through a chunk holding walls and regions, the kept counts report deleted walls as kept |
| M26 Lighting add-on wiretap-lumen | Complete 2026-12-10 | 2026-12-10 | "M26 status" | "M26 status" |
| M12 Live e2e matrix and documentation | Done 2026-12-13 | 2026-12-13 | `fa701d8`, `07cfb92`, `2a3aca2`, `c9d2206` and `docs: M12 done` | [`specs/2026-12-13-wiretap-m12-live-matrix-design.md`](specs/2026-12-13-wiretap-m12-live-matrix-design.md), [`plans/2026-12-13-wiretap-m12-live-matrix.md`](plans/2026-12-13-wiretap-m12-live-matrix.md), [`experiments/2026-12-m12-token-calibration.md`](experiments/2026-12-m12-token-calibration.md) |
| Terminal buttons and answer buttons | Done 2026-12-16 | 2026-12-15 to 2026-12-16 | `196400b`, `4ef2734`, `2f010a6`, `af001d2` (design, measurements and approval); `84b133b` (plan); `1c467be` (launch with the answer hooks, the `claude` terminal state); `2a86784`, `61df53e` (hook route and request store, deep-body fix); `b4631ed`, `56f2e82`, `884a5e8` (second row, saved prompts and their fixes); `c9bb8df`, `1da6096` (answer panel and the test setup fix); `5248344`, `1ee85d8`, `bbe773d`, `924aa42`, `62d4855`, `6d798f5` (live e2e and style); `docs: terminal buttons and answer buttons` | [`specs/2026-12-15-wiretap-terminal-buttons-design.md`](specs/2026-12-15-wiretap-terminal-buttons-design.md), [`plans/2026-12-16-wiretap-terminal-buttons-plan.md`](plans/2026-12-16-wiretap-terminal-buttons-plan.md); "Terminal buttons status" below; D44 |
| Backlog fixes (nine backlog items) | Done 2026-12-18 | 2026-12-17 to 2026-12-18 | `12edd65`, `d229564` (design); `6f8a6d0` (plan); `f274a13` (approval cause); `10345c8`, `8f5bf0c` (Folder types); `5e1b444` (status badge); `1d41f92` (power reasons); `1a1df2c`, `bb3a111` (registry refusals); `9a9923f`, `95acc0a`, `782a85c` (`destructive`); `d99d794`, `8b336ad`, `eed075e`, `577e440` (design and plan updates); `d1113b9` (unwired `claude` popups); `a6a9e17` (`terminalCwd`); `9b4f06c` (reattach measured); `1fdff52`, `53409c9`, `4ca618b` (secrets in test output); `docs: backlog fixes in the README, progress and docs index` | [`specs/2026-12-18-backlog-fixes-design.md`](specs/2026-12-18-backlog-fixes-design.md), [`plans/2026-12-18-backlog-fixes.md`](plans/2026-12-18-backlog-fixes.md); "Backlog fixes status" below |
| Element capture (`inspect_element`) | Done 2026-12-19 | 2026-12-18 to 2026-12-19 | `f359f15`, `8c4746e` (design and plan); `53f20c3` (`html-to-image` and the readings); `75d82e7`, `2d53cf3` (element rows); `0687026`, `3a8af57` (rule finder); `8d978f1`, `0c5ff57` (Allow capture button and tab capture); `19e90a5`, `11997fb` (pictures); `37e17cc`, `76d5332` (the tool); `7bf6b1b`, `9a8d26e` (agent browser switch and e2e); `docs: record the inspect_element milestone` | [`specs/2026-12-18-wiretap-element-capture-design.md`](specs/2026-12-18-wiretap-element-capture-design.md), [`experiments/2026-12-18-element-capture-readings.md`](experiments/2026-12-18-element-capture-readings.md); "Element capture status" below; D37 |
| Dispatcher mode | Done 2026-12-19 | 2026-12-19 | `0f3b70b` (skill table); `d376719` (built-in hints); `8ac18e9`, `8c67c8c` (dispatcher mode and its buddy-check fix); `7e829fb` (spec: the absent `args` exception); `a318926`, `5bed490`, `d0eab5e`, `f06955c` (tests); `41d9701`, `dcb3722`, `3b42b8c` (measure script bug and fix, budget report); `docs: record dispatcher mode` | [`specs/2026-12-19-wiretap-dispatcher-mode-design.md`](specs/2026-12-19-wiretap-dispatcher-mode-design.md), [`plans/2026-12-19-wiretap-dispatcher-mode.md`](plans/2026-12-19-wiretap-dispatcher-mode.md); "Dispatcher mode status" below; D19 DECIDED |
| Edit conditions (`edit_conditions`) | Done 2026-12-19 | 2026-12-19 | `4204372`, `6c9dc9a`, `132cbaf` (design and plan); `310cef3` (design matched to the live reading); `a07365a` (shared condition writes); `472531a` (the tool); `95d750a`, `c439ace`, `fe023af`, `73eddfb` (review fixes); `7cc83cc`, `0bbb51e` (unit and integration tests); `03a8c8b`, `2f32123` (e2e cases); `docs: document edit_conditions` | [`specs/2026-12-20-wiretap-edit-conditions-design.md`](specs/2026-12-20-wiretap-edit-conditions-design.md), [`plans/2026-12-20-wiretap-edit-conditions.md`](plans/2026-12-20-wiretap-edit-conditions.md); "Edit conditions status" below |
| Batch pack repair | Done 2026-12-19 | 2026-12-19 | `b665afa`, `e138066` (the shared lock refusal); `b28503e`, `6da29f5`, `0468d4e`, `bc3b8ed` (mock world packs, server copy and echo); `154c3e9`, `ab0be59`, `7074581` (the outcome check and the repair); `6ca0304`, `1552d35` (unit tests); `2254f48`, `e15e97a` (lock refusal tests); `f76ab38`, `9a97fbd` (e2e); `docs: record the batch pack repair and the shared lock refusal` | [`specs/2026-12-20-wiretap-batch-pack-repair-design.md`](specs/2026-12-20-wiretap-batch-pack-repair-design.md), [`plans/2026-12-20-wiretap-batch-pack-repair.md`](plans/2026-12-20-wiretap-batch-pack-repair.md); "Batch pack repair status" below |
| Answer panel (terminal answers decided by the sidecar) | Done 2026-12-20 | 2026-12-20 | `4204372`, `56bbb26`, `132cbaf` (design and plan); `966e565`, `9e4356a`, `b8a1ae9` (the sidecar decides terminal answers and holds their hook connections, the buddy-check fixes); `80ff959` (the client leaves the panel to the sidecar's list); `f6328fa`, `b9984f6` (store unit tests); `0de5533`, `71b78de` (settings file, terminal input, client and hook route tests); `e23022b`, `eeb461b` (e2e with the real `claude`); `docs: the sidecar decides terminal answers of the answer panel` | [`specs/2026-12-20-wiretap-answer-panel-design.md`](specs/2026-12-20-wiretap-answer-panel-design.md), [`plans/2026-12-20-wiretap-answer-panel.md`](plans/2026-12-20-wiretap-answer-panel.md); "Answer panel status" below; D44 |
| E2E registry (embedded and pack entries, run file, chat, hotbar and settings nets) | Done 2026-12-20 | 2026-12-20 | `d70d56c` (embedded and pack entries by uuid, combats left to their scene); `49d84af`, `37a7476` (run file); `bf537f3`, `9cb57ae` (run start and settle compare); `b2bdfdc`, `6e78769` (chat window and hotbar sweep); `f97ad2f` (measurement runs, two spec leaks fixed); `f735cb2`, `7d33f4d` (flaky test and gate restore bug logged); `b8ad2b4` (Cards notices); `4eaaf3e`, `c4d77c2`, `7e281c0` (restore and failure, gate restore fix); `docs: record the e2e registry run file, chat, hotbar and settings nets`; `4a9c10e` (New session checked by the cleared screen); `af9d420`, `9aa2078` (bounded process table reads and `taskkill`, 60 s claude start); `04af9ac`, `631aa0e`, `b3a6e75` (bug log, limit 3 cause); `19daed4`, `6ec72e4`, `d12ac6d`, `8c1e6cf` (final review fixes: one leaf judge, strict in-test settles, `core.compendiumConfiguration` left as the run found it, closed bug text); `docs: record the e2e registry final review fixes` | [`specs/2026-12-20-wiretap-e2e-registry-design.md`](specs/2026-12-20-wiretap-e2e-registry-design.md), [`plans/2026-12-20-wiretap-e2e-registry.md`](plans/2026-12-20-wiretap-e2e-registry.md); "E2E registry status" below; PLAN.md section 4.8 |
| E2E registry follow-ups (run users, heartbeat, settle after every test) | Built 2026-12-23 | 2026-12-22 to 2026-12-23 | `1e95993`, `aef3b2b`, `5297ef1` (design and plan); `10f2f2b` (one worker, returned teardown); `a0ffe10` (shared module, one check per document); `269d7f1`, `311f9c5` (only what a run user made); `81d2682`, `7d10217` (`Wiretap GM`, heartbeat); `b18bc28` (settle after every test); `cdc44ea`, `1457845` (Restart test); `docs: describe the e2e run users, heartbeat and settle fixture`; `76a390a`, `b17871e` (final review fixes); `docs: bring the e2e registry documents to the final review fixes` | [`specs/2026-12-23-wiretap-e2e-registry-followups-design.md`](specs/2026-12-23-wiretap-e2e-registry-followups-design.md), [`plans/2026-12-23-wiretap-e2e-registry-followups.md`](plans/2026-12-23-wiretap-e2e-registry-followups.md); "E2E registry follow-ups status" below |
| Release preparation (data folder, Node-only sidecar, allowed origins, release workflow) | Built 2026-12-23 | 2026-12-23 | `0a13f8d` (Node floor); `d77259f` (e2e sidecar start); `0e1337a` (npm updates); `85c64fa` (data folder); `896df15`, `b1a70ee` (runtime and install); `30d5d9e` (allowed origins); `de62cb3`, `a9a10b6` (staging, workflow); `016b51e` (terminal end on Windows); `389e8d9`, `a0f83e9`, `1777a1d`, `7f918d2`, `afca3e4` (tests, home paths); `f24a3b9`, `097accc`, `6f57c90`, `40c8d30` (texts, README); `152fd8b` (version 1.0.0); `docs: record the release work` | [`specs/2026-12-20-wiretap-release-design.md`](specs/2026-12-20-wiretap-release-design.md), [`plans/2026-12-20-wiretap-release.md`](plans/2026-12-20-wiretap-release.md); "Release status" below; PLAN.md D45 to D48 |

Suite at the end of M12 (MEASURED on 2026-12-13, on `m12-live-matrix`; later counts are in the milestone sections
below): `npm test` 227 test files, 4,418 tests passed, 3 skipped; headless e2e, full run, 171 passed and 1 skipped (the
opt-in key-field measure) in 8.9 minutes, with a zero census.
`OPEN_BUGS.md` lists the bugs still open.

M20 is built (2026-11-27). The end-of-milestone bug fixes (2026-11-28: `a0c67d0`, `599f9d5`, `97faf97`, `8ce3c23`,
`5566de3`, `bae5593`, `be5b47e`, `40e02b7`, `f136525`, `1aaed2c`, `8001c2f` and their merges) closed six bugs, and the
owner closed the add-on skills e2e load miss as not a defect (`CLOSED_BUGS.md`). The owner recorded the two-GM
decision race as a known limit (`f59e5a6`), and the backup e2e timeout came from Windows recycle moves that stayed slow
until a frozen Settings window was closed; `delete_backup` now answers once the file is gone (`7905789`). M20 closed on 2026-11-29 with
`OPEN_BUGS.md` empty. The next milestone is the owner's
choice; PLAN.md section 5 lists M16 next (D21 chose
option (b)); M16 was built on 2026-11-29 (as-built notes below). In the order of PLAN.md section 5, M17 was dropped by
D29 (revision 7), and M21 (added by D33, revision 8), M18, M15a and M7 are done.

## Terminal buttons status

Done 2026-12-16, on branch `terminal-buttons`. It added the second row of buttons, the answer panel and the sidecar
route and store behind them (D44); no existing tool or bridge event changed, and the protocol version stays 7. The
reference is the `wiretap:wiretap-sidecar` skill, `references/answer-buttons.md`.

- **Measured with the real `claude` before the design was approved:** the `PermissionRequest` hook carries the question
  and the permission request, and the answer returned through it reaches Claude; the largest image hook body was 675,945
  bytes, under the 1,048,576-byte body cap; `claude -p` waits for the hook (with a short hook time-out the wait ended
  and the request was denied).
- **Live e2e** (`tests/e2e/answerButtons.spec.js`, headless, the real `claude` on the Haiku model in permission mode
  `default`): a saved prompt makes Claude ask a question, one click on Wood answers it and Claude replies with it; a
  typed prompt makes Claude ask to run a shell command, Allow runs it, and New session clears the chat. Both passed on
  every run after the last fixes (the run of 2026-12-16: 2 passed in 1.4 minutes). A pasted prompt reached the terminal
  in 10 of 10 early pastes within 6 to 474 ms, so the spec waits on Claude's own drawing, not on a fixed time. A saved
  prompt is always sent as one bracketed paste (markers always sent): without them a terminal view that missed the
  switch submitted the first line of a multi-line prompt by itself.
- **Suite** (2026-12-16, `npm test`): 233 test files, 4,531 tests passed, 3 skipped. `npm run typecheck` and `npx eslint
  shared src tests` exit 0. `graphify update .` exit 0. `npm run build`, recycling the four e2e leftovers of `dist/` and
  `npm run check:release` pass.
- **Known limits** (stated in the skill reference; the first five reach a GM and are in the README): an approved tool
  cancelled with Esc leaves its request on other browsers for up to 600 s; a digit toggling one option of a
  several-answers question in the terminal hides the panel in that browser; two equal calls open at once share one
  finish; an unquoted `claude -p` launch waits for a button up to 600 s; a command with its own `--settings` gets no
  buttons. A finished call whose hook body is over 1,048,576 bytes does not clear its request; outside `default`
  permission mode Claude seldom asks.

## Backlog fixes status

Done 2026-12-18, on branch `backlog-fixes`. It built the nine backlog entries the owner kept; the protocol version stays
7, and the only new setting is `terminalCwd`.

- **The nine items:**
  - Approval cause: the GM client reads the `cause` of a sidecar approval ack only when it is one of
    `APPROVAL_ASK_CAUSES`; any other value is a plain denial, so an unknown cause no longer throws a `TypeError`.
  - Folder types: `prepareCreate` refuses with `ARGS_INVALID`, before any gate, a Folder whose `type` is neither
    `Compendium` nor a world collection (Foundry's server cannot delete such a Folder), naming the batch position; it
    covers `create_documents`, `fromUuids` copies, `batch` creates and the backup restore.
  - Status badge: the connection badge in the tab is a polite live region (`role="status"`), so screen readers announce
    its changes.
  - Power reasons: Review add-on skills shows each power's reason from a lang key under `WIRETAP.SkillReview.Power`; an
    unknown kind shows the English reason.
  - Registry refusals: the `bridge:registry` ack names the first 10 refused scripts and skills (`refusals`,
    `skillRefusals`, `{ name, reason }`, cleaned and bounded) beside the true counts, and the GM client lists them in
    its console warning.
  - `destructive`: a script with `mutates: true` may declare `destructive: false`, and the sidecar lists it with
    `destructiveHint: false`; `create_documents`, `roll`, `create_pack` and `place_tiles` declare it
    (`place_tokens` does not: it can delete a condition a linked token's actor already had). An endpoint whose flag
    differs from the listed one gets `TOOL_GONE`.
  - Unwired `claude`: a `claude` launched without the Wiretap tools shows one Foundry warning popup per code
    (`unwired-command`, `unwired-path`, `unwired-write`), sent with every terminal state of that run.
  - `terminalCwd`: a client-scope setting names the folder the terminal command starts in.
  - Reattach repaint: measured before any change (below); not garbled, so nothing was built.
- **Reattach measurement** (`9b4f06c`, Foundry 14, Claude Code 2.1.352 in the e2e terminal): with the default
  scrollback and a reload, three runs; with `terminalScrollback` 4096, 200 typed characters and a reload, three runs.
  The screen before and after the reload was equal in all six, and the screenshots match. No nudge delay was chosen, no
  resize nudge was built, and the entry's e2e coverage (reattach after a reload, resize reflow) was dropped with it.
- **Real-Foundry checks:** an unwired `claude` launch shows the popup once, and once more after a reload; a command
  other than `claude` shows none. An existing `terminalCwd` folder starts the terminal there with no popup; a missing
  folder and a relative path start it in the sidecar's folder with one popup; empty starts it there with none;
  `tests/e2e/gmOnlyTab.spec.js` passes with five per-client settings.
- **Bug found and fixed:** the open bug "[Secrets in test output]": a failing assertion on the node-pty spawn mock
  printed the test process's environment. The spawn tests now read calls through the `spawnCalls` helper
  (`tests/unit/spawnCalls.js`) (`1fdff52`, `53409c9`, `4ca618b`); `CLOSED_BUGS.md` holds it as "A failing spawn
  assertion printed the test process environment".
- **Decisions:**
  - The launch warnings are Foundry popups, not a line in the terminal stream: the launch clears the terminal
    (`ESC[2J ESC[H`) and Claude Code switches to the alternate screen, so a written line is erased (measured).
  - The `unwired-command` text uses a neutral phrase ("the command line is not one Wiretap adds them to") and names no
    command; no command text, path or error text crosses the socket.
  - The Folder type check judges only a string `type`; a missing or non-string `type` is left to Foundry's validation.
  - A `terminalCwd` that is not an absolute path to an existing folder starts the terminal in the sidecar's folder with
    the `cwd-missing` warning; a non-string `cwd` launches nothing.
  - The reattach entry's e2e coverage was dropped, since the measurement found no garble.
- **Suite** (2026-12-18, `npm test` at `4ca618b`): 235 test files, 4,660 tests passed, 3 skipped (196.5 s).

## Element capture status

`inspect_element` shipped (2026-12-19): one core DOM script that returns layout numbers for an element named by a CSS
selector or an open window's title (box, why hidden or cut off, font and colours, the stylesheet rule behind each
reported property) and, on request, one PNG labelled with its method. D37 now describes it and replaces the M15b
scripts. The agent browser launches with `--auto-accept-this-tab-capture`, so its pictures are exact; a GM tab takes an
exact picture after the GM clicks Allow capture in the Wiretap tab, else the picture is redrawn with `html-to-image`.
Readings taken before the build:
[`experiments/2026-12-18-element-capture-readings.md`](experiments/2026-12-18-element-capture-readings.md).

Phase run (MEASURED, 2026-12-19, start 00:36:46, end 00:40:37 PST, 3 min 51 s, inside the 10-minute limit):

- `npx vitest run` of the milestone's unit tests, `viewScene`, `Wiretap`, `agentBrowser`, `shippedScriptList`,
  `writeScripts`, `contextBudget`, `shippedSkill` and `tests/integration/readTools.test.js`: 15 files, 267 passed.
- `npm run typecheck` and `npm run stylelint`: exit 0. `npx eslint shared src tests`: 0 errors, 1 warning
  (`src/components/terminalController.js` line 23, `jsdoc/require-description-complete-sentence`, a file this milestone
  did not change).
- `npx playwright test tests/e2e/inspectElement.spec.js tests/e2e/viewScene.spec.js tests/e2e/agentTools.spec.js`: 41
  passed.
- After recycling the e2e chunks, `npm run build` and `npm run check:release`: exit 0. `graphify update .`: exit 0.

Open items:

- The Allow capture click was simulated in Playwright GM sessions on the `chrome` (160) and `msedge` (159) channels:
  `tests/e2e/inspectElement.spec.js`, 5 passed on each (readings R8). The share prompt itself is answered by the
  auto-accept switch in those runs, not by a person.
- Tab capture on a custom `browserPath` agent browser: measured on 2026-12-23 with an installed Chrome (readings R9).

## Dispatcher mode status

Done 2026-12-19, on branch `dispatcher-mode`. An MCP client that loads every tool definition at the start asks for a
dispatcher session with `?tools=dispatcher` on the initialize URL (D19 is now DECIDED). The session lists
`read_handle`, `read_skill`, `list_scripts`, `describe_script`, `run_script`, `run_change_script` and every
`requiresUserInteraction` tool; every other tool runs through the dispatcher against its own schema and handler. The
sidecar built-ins carry read-only and destructive hints in every session. In a dispatcher session `read_skill` puts
one line before each guide file telling how to run a `mcp__wiretap__<tool>` named there. The protocol version stays
7; no setting was added. The reference is the `wiretap:wiretap-mcp-sessions` skill.

- **Live run** (on `8ac18e9`, the real Foundry and an agent sidecar, MEASURED,
  `debug/dumps/dispatcher-live-2026-12-20T00-28-50.764Z.json`): the dispatcher session listed 8 tools against 33 in a
  normal one; `list_scripts` returned 29 rows in 4,068 bytes, inline; `describe_script get_document` returned the
  schema the normal session lists; `run_script` gave the same text as a direct call for a good call and for a bad
  argument; `run_script create_documents` was refused with `WRONG_RUN_TOOL` and `run_change_script save_script`
  with `SCRIPT_NOT_FOUND`; a `backup_documents` dry run reached the GM client. After the buddy-check fix a second run
  (`debug/dumps/dispatcher-guide-live-2026-12-20T00-39-32.244Z.json`) paged the `read_skill` handle and showed the
  guide line in front of the guide.
- **Tests** (MEASURED, 2026-12-19, `npx vitest run tests/unit/dispatcher.test.js tests/unit/mcp.test.js
  tests/unit/skillTool.test.js tests/unit/contextBudget.test.js tests/integration/dispatcherMode.test.js
  tests/integration/approvalAsk.test.js tests/integration/writeLog.test.js`): 7 files, 113 passed:
  `dispatcher` 11, `mcp` 15, `skillTool` 8, `contextBudget` 31, `dispatcherMode` 18, `approvalAsk` 14,
  `writeLog` 16.
- **Measure script** (MEASURED, `npx tsx tests/measure/measureContext.mjs`, normal session): 33 tools, 20,830 B of
  definitions, 0 hard failures, 5 warnings (definitions over the 800 B guideline: `search_documents` 1,055 B,
  `place_tokens` 1,188 B, `edit_tokens` 1,426 B, `place_tiles` 1,311 B, `update_matching` 1,056 B). The script
  measures a normal session only.
- **Bug found and fixed:** the measure script did not run under tsx, because Node and tsx do not read the Vite aliases
  (`CLOSED_BUGS.md`, "The measure script did not run under tsx").
- **Decisions:**
  - The mode is chosen per session in the address (owner's choice); a `tools` value other than `dispatcher` gets
    `400`.
  - Two run tools, `run_script` (read-only) and `run_change_script` (changing), so a client's per-tool permission rules
    can allow reads and ask for changes.
  - A `requiresUserInteraction` tool stays listed directly, so the per-call prompt is kept.
  - The unknown-name and wrong-run-tool errors are the new codes `SCRIPT_NOT_FOUND` and `WRONG_RUN_TOOL`.
  - A run call with no `args` is checked as `{}`.

## Edit conditions status

Done 2026-12-19, on branch `edit-conditions`. `edit_conditions` turns conditions on and off for actors named by actor or
token uuid, with no scene, through `Actor#toggleStatusEffect` and the write permissions and single approval of
`edit_tokens`. It closes the condition toggle entry of the deferred-work list. The reference is the
`wiretap:wiretap-build` skill.

- **Shared condition code:** `planConditionNeeds` and `applyConditions` in `tokenConditions.js` hold the need and write
  loops both `edit_tokens` and `edit_conditions` run; `addNeed` moved to `callApproval.js`; the failure factory is
  `createSubjectFailures(key)`, keyed `token` for the token tools and `actor` for `edit_conditions`.
- **`edit_tokens` change:** a cancel between the repeats of a condition turn-off ends the call with `APPROVAL_DENIED`;
  before the shared loops it was recorded as that token's failure.
- **Live readings** (MEASURED, `debug/dumps/edit-conditions-reading-20261220T022600Z.json`): a uuid with an extra
  trailing segment does not resolve in Foundry 14.370, so it is refused as not found. The end-to-end run before the
  tests (`debug/dumps/edit-conditions-run-20261220T025530Z.json`): a world actor on, a token's actor off, one Ask
  window.
- **e2e** (MEASURED, 2026-12-19, `npx playwright test tests/e2e/buildScenes.spec.js`): 9 passed, the three
  `edit_conditions` cases among them: on and off for a world actor and a token's actor (and the token's actor by its own
  uuid), one Ask window with a World row and a Maps row and the detail `edit_conditions: 2 actors; off: <id>`, and
  `GATE_DENIED` under Always deny of World changes with both statuses kept. `agentTools.spec.js` holds an
  `edit_conditions` matrix entry (44 passed with `buildScenes.spec.js` on `03a8c8b`).
- **Unit** (MEASURED, 2026-12-19, `npx vitest run tests/unit/shippedSkill.test.js tests/unit/contextBudget.test.js
  tests/unit/editConditions.test.js tests/unit/tokenFailures.test.js tests/unit/editTokens.test.js
  tests/unit/tokenConditions.test.js`): 6 files, 132 passed.
- **Measure script** (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `edit_conditions` listed definition 569 B
  (under the 800 B guideline); its fixture result with 10 failures 1,999 B of its 4,000 B budget; 34 tools, 21,399 B of
  definitions.

## Batch pack repair status

Done 2026-12-19, on branch `batch-pack-repair`. A failed `batch` is now judged and repaired for compendium pack
operations as for world ones, and every write into a locked pack is refused before anything is sent. It closes the
`batch` pack re-check entry of the deferred-work list and the open bug "[Wrong count] `batch` reports compendium pack
operations as applied" (`CLOSED_BUGS.md`). The reference is the `wiretap:wiretap-writes` skill.

- **Outcome check:** the server answers a failed batch with one of two outcomes, never a mix: a validation pass that
  writes nothing and answers every request with a dry-run echo, or a sequential pass that writes the requests up to the
  first error. `decideOutcome` (`writeBatchSettle.js`) tells them apart: an answer after the failed operation proves the
  validation pass; otherwise the first answered operation before it whose write `checkWritten` can tell against the
  server decides all of them: a create or delete by which of its ids the server holds, an update by the server copy
  against the values recorded before the batch was sent (`recordWrites` in `writeBatch.js`), compared with
  `foundry.utils.equals`. The live client copy is never compared: the dry-run echo of an update left it unchanged on
  Foundry 14.370.
- **Repair:** after a validation pass `repairEcho` puts every echoed operation back to the server's state in the client
  only (it never writes to the server): ghost creates removed, phantom deletes restored (a pack document restored is
  bound to its pack and its index entry is back), echoed updates reverted key by key (a Token's `delta` keys with its
  update), then the pack index, `game.documentIndex`, the open windows of the touched documents and collections, and,
  when a repaired document lies in the viewed scene, one `canvas.draw` of it.
- **`unverified`:** an operation answered before the failure of a batch whose outcome cannot be told (no checkable keys,
  a pack gone, a parent the batch deletes, a value the server stores in another form than the one sent) is counted as
  `unverified` in the `WRITE_NOT_APPLIED` text and is never named as applied. The `unconfirmed` state is gone.
- **Lock refusal:** `refuseLockedPack` (`writes.js`) refuses a create, update, delete, replace, `batch`,
  `update_matching`, `delete_pack` and backup restore into a locked pack with `PACK_LOCKED` "The pack is locked; unlock
  it in Foundry first.", on a dry run too, before the guard or the GM is asked. Wiretap never changes a pack's lock.
- **Readings before the build** (MEASURED, Foundry 14.370,
  `debug/dumps/batch-pack-measure-2026-12-20T04-13-05.443Z.json`): an `_id__in` read found 2 of 2 in the world and 2 of
  2 in a pack; the read of an embedded document through its pack parent returned 1 with no error; an in-place revert of
  the source worked for a world actor, a pack actor and a token (`revert` `worldActor`, `packActor`, `token` all `true`;
  changed keys `name` and `flags`, and `x` and `flags` for the token). Both readings passed, so no bug was logged for a
  pack-parent read or a world update left changed.
- **Live run** (MEASURED, `debug/dumps/batch-pack-live-2026-12-20T05-18-29.723Z.json`): a 7-operation batch over a pack
  and the world answered "WRITE_NOT_APPLIED: 0 of 7 operations applied, 4 failed, 3 not written; the batch is not
  atomic."; afterwards the deleted pack actor was in its collection and index, both renamed actors kept their server
  names in the client, the pack index, `game.documentIndex` and the open sheet title, and the items under the pack actor
  matched the server. A 4-operation token batch answered "0 of 4 operations applied, 4 failed" with the token `x` and
  its delta name equal to the server. A batch, an update and a delete dry run into a locked pack each answered
  `PACK_LOCKED` with the exact text and no Foundry notification. The renamed actors and the items matched the server
  without any repair: the echo changed none of them (the echo reading below), so of this run only the pack delete
  restore and the count show the repair working.
- **Echo reading** (MEASURED, `debug/dumps/batch-pack-echo-2026-12-20T05-22-56Z.json`): the pack and world batch fired 3
  client echo hooks (`updateActor` on the pack actor and the world actor, `deleteActor` on the pack actor). With the
  settle file from before the repair the deleted pack actor stayed gone from the pack collection and index
  (`inCollection: false`, `inIndex: false`); with the repair it was back. The rejected token batch fired 0 echo hooks
  and 0 canvas draws.
- **Unit-tested only:** the canvas redraw, the update reverts and the item repairs under a pack actor. Foundry 14.370
  sent no echo for the rejected token batch (0 client hooks, 0 redraws), so no live token batch reached the redraw, and
  the echo of the pack and world batch changed neither the renamed actors nor the items, so no revert or item repair ran
  live. The redraw and the reverts stay as the safety net for an echo that does change a document; the e2e cases that
  check the viewed canvas after a rejected token batch, and the renamed actors and the pack actor's items after a
  rejected pack batch (`writeTools.spec.js`), pass without the repair too.
- **Tests** (MEASURED, 2026-12-19, `npx vitest run tests/unit/writeBatchPack.test.js tests/unit/packLocked.test.js
  tests/unit/writeBatchStrict.test.js tests/unit/writtenOnFailure.test.js tests/unit/restoreBackup.test.js
  tests/integration/writeToolsB.test.js`): 6 files, 110 passed: `writeBatchPack` 27, `packLocked` 15, `writeBatchStrict`
  20, `writtenOnFailure` 14, `restoreBackup` 21, `writeToolsB` 13. Before the change 26 of the 27 `writeBatchPack` cases
  and 12 of the 15 `packLocked` cases failed.
- **e2e** (MEASURED, `npx playwright test tests/e2e/writeTools.spec.js -g "repairs pack, world and embedded echoes|keeps
  the viewed canvas matching|refuses a batch into a locked pack"`): 3 passed. At the base before the change the pack
  repair and the lock cases failed and the canvas case passed.
- **Update verdict by the server** (final review fix, 2026-12-19): an update before the failed operation was judged
  written when the client copy equalled the server copy, but the echo leaves the client copy unchanged, so a batch whose
  last operation failed with an update answered before it was reported and logged as applied and an earlier phantom
  delete stayed missing. The verdict now reads the server copy only, against the values recorded before the batch.
  MEASURED (`npx playwright test tests/e2e/writeTools.spec.js -g "judges a rename by the server"`): a world rename, a
  world delete and a ghost Item delete sent last answered "WRITE_NOT_APPLIED: 2 of 3 operations applied, 1 failed; the
  batch is not atomic: Actor..., Actor..." before the change and "0 of 3 operations applied, 1 failed, 2 not written"
  after it, with the deleted actor back in the client. The failing operation is a ghost delete because `batch` sends
  updates before deletes, so a failing update cannot follow a delete.
- **Embedded writes under a pack actor** (MEASURED, `debug/dumps/batch-pack-embedded-2026-12-20T06-43-58-261Z.json`,
  Foundry 14.370): a successful batch with an embedded Item create, update and delete under an actor of an unlocked
  world pack answered all three rows; a fresh server read and the client both held the created item and the renamed item
  and lacked the deleted one, and `createItem`, `updateItem` and `deleteItem` fired once each. The server does not
  reject embedded writes under a pack document in a successful batch.
- **Bug found and logged:** `create_documents` and the core op `ctx.core.batchDocuments` refuse a Folder create into a
  compendium pack ("holds another class"), although Foundry packs hold folders; logged in `OPEN_BUGS.md`. The `batch`
  tool takes no `pack` on a create; the repair's Folder-create branch is reached through the core op once that create
  is allowed.
- **Decisions:**
  - The repair compares with `foundry.utils.equals`; `objectsEqual` is deprecated in Foundry 14.365 and later and only
    forwards to it.
  - An update with no checkable keys gives no verdict and reports `unverified`.
  - The `batch` tool schema and every tool description are unchanged.
  - An update is judged by the server copy against the values from before the batch; the client copy is never the
    evidence.
  - A mock pack given no lock is locked unless its package is the world, as Foundry's `CompendiumCollection#locked`
    falls back.

## Answer panel status

Done 2026-12-20, on branch `answer-panel`. It closes the "Answer panel limits" entry of the deferred-work list: the
sidecar, not each browser, now decides that the terminal answered a permission request, so every browser shows the same
list; the protocol version stays 7 and `terminal:input`, `terminal:requests` and `terminal:answer` keep their shapes.
The reference is the `wiretap:wiretap-sidecar` skill, `references/answer-buttons.md`.

- **What changed:**
  - `server/claudeRequests.ts`: three lists (`open`, shown; `held`, answered in the terminal with the hook connection
    kept open; `tombstones`, at most 16 `HIDDEN_MAX` markers of calls a button answered). `terminalKey` moves the oldest
    open permission request to `held` on Enter, Esc or a digit 1 to 4, only while nothing is held and no background
    subagent request (one with `agent_id`) is open. A finish consumes one entry: `held`, then `tombstones`, then `open`.
    A held hang-up from 590 s after arrival counts as Claude's 600 s timeout and leaves a tombstone. `SessionEnd` sweeps
    its session. Every answer the store sends on its own is `{}`.
  - `server/mcpWiring.ts`: `SWEEP_EVENTS` (`['SessionEnd']`), added to the settings file with the 5 s timeout;
    `PERMISSION_HOOK_TIMEOUT_SECONDS` exported.
  - `server/terminal.ts` and `server/server.ts`: the `onInput` option hands each valid terminal input to
    `terminalKey`.
  - `server/mcp.ts`: a hook body over 1,048,576 bytes is answered 200 `{}` instead of 413.
  - `src/bridge/TerminalConnection.svelte.js`: no hiding rule on keys; `#hiddenIds` holds this browser's button
    answers and is pruned by each list.
- **Branches built** (picked by the readings): the sweep, on `SessionEnd` only. Not built: the call-id match, a
  tombstone for a button Deny, a held plan-approval entry, a tombstone for every held hang-up. The buddy check of the
  store added the background key gate, the digit range 1 to 4 and the 10 s timeout margin.
- **Readings** (claude 2.1.353, `debug/dumps/answer-panel-hooks/verdicts.json`, one line per item):
  - U1: `UserPromptSubmit`, `Stop` and `SessionEnd` post as HTTP hooks with a string `session_id` and take `{}`;
    `Stop` and `UserPromptSubmit` fire while a background subagent's request is live, so only `SessionEnd` sweeps.
  - U2: `PermissionRequest` never carries `tool_use_id`; the finishes do. Matching stays by content.
  - U3: a call denied by a hook posts no finish.
  - U4: answering `{}` to a held request while the dialog shows leaves the dialog working.
  - U5: a 413 finish answer is shown to the GM as a hook error; a reset request connection shows nothing; an unknown
    event name gives a settings warning at start and is skipped.
  - U6: two equal calls in one message ask one after the other.
  - U7: a terminal allow (Enter, 1, 2) keeps the connection open until the sidecar answers after the finish; a terminal
    deny (Esc, 4) closes it with no finish; a deny with feedback does neither until the session ends; Esc on an allowed
    running call closes it with no finish.
  - U8: no request posts while a feedback box or a plan dialog shows; the dialog order of two background subagents was
    not observed.
- **Live run** (`debug/answer-panel-live.mjs`, two runs): a two-question prompt stayed on both clients through every
  terminal key until its finish; a terminal Enter on a 30 s call emptied both lists while the call ran, they stayed
  empty after Esc, and a client connecting later got an empty list; a late button Allow to a request denied with
  feedback did not run the call. `sleep` raised no permission request under claude 2.1.353, so the long call is a
  `node -e` timer.
- **Tests:** `npm test` at `0de5533`: 248 test files, 4,994 passed, 3 skipped. `tests/e2e/answerButtons.spec.js` at
  `eeb461b`: 4 passed (2.1 minutes). At `eeb461b` (2026-12-20), the six answer panel files
  (`tests/unit/claudeRequests.test.js`, `tests/integration/claudeRequests.test.js`, `mcpWiring`, `sidecarPty`,
  `TerminalConnection`, `terminalPayloads`): 357 passed.
- **Readings kept for the owner** (gitignored): `debug/dumps/answer-panel-hooks/` (`verdicts.json`,
  the scenario readings and logs, the logger), `debug/answer-panel-live.mjs`,
  `debug/dumps/answer-panel-live-2026-12-20T07-56-40.380Z.json` and `-output.txt`,
  `debug/dumps/answer-panel-live-2026-12-20T07-58-51.062Z.json` and `-output.txt`,
  `debug/dumps/answer-panel-task7-e2e-run2.txt`, `debug/dumps/answer-panel-task7-e2e-limit1-at-base.txt`.
- **Known limits:** the README "Terminal buttons" list.

## E2E registry status

Done 2026-12-20, on branch `e2e-registry`. It closed the e2e registry backlog item: the running list records embedded
documents and documents inside world packs by uuid, the run file `test/state/run.json` holds the run stamps and a
settings snapshot, every settle sweeps the run's chat messages and the E2E users' broken hotbar slots and puts back
every setting a spec changed (failing that spec), the global teardown does the same for the whole run, and the global
setup recovers a crashed run up to its last settle. No shipping code changed. The design is PLAN.md section 4.8; the
reference is the `wiretap:wiretap-build-test` skill, `references/e2e-registry.md`.

- **Addition beyond the backlog item:** `tests/e2e/buildScenes.spec.js` no longer deletes the combats it makes; the
  recorded test scene's teardown removes them, because Foundry deletes a scene's combats with the scene.
- **Readings before the build** (live `test-titan`, MEASURED,
  `debug/dumps/e2e-registry-readings-2026-12-20T09-28-22.538Z.json`): a world pack document's uuid is
  `Compendium.world.<pack>.Item.<id>`; a scene's combat left `game.combats` 14.4 ms after the scene delete (the
  `deleteCombat` hook at 13.9 ms); the world held 81 Setting documents, none of them user scope; `game.time.serverTime`
  read 9397 (milliseconds since the world launched, not epoch time), so the run stamps read the page's `Date.now()`
  (the message timestamp and the Setting's modified time were 25 ms apart, the two page reads 24 ms).
- **Settings sort** (two full e2e runs with the settle only logging setting differences, MEASURED,
  `debug/dumps/e2e-settings-measure-1-20261220T102056Z.txt` (cold Foundry start: 198 passed, 2 failed, 1 skipped) and
  `-measure-2-20261220T104145Z.txt` (200 passed, 1 skipped); sort table
  `debug/dumps/e2e-settings-sort-20261220T105157Z.md`):
  - Setting keys logged: 1 (`wiretap.allowPackDeletion`, `added`, run 1, first after `agentTools.spec.js`), a spec
    leak: `gates.spec.js` test 3 deleted the stored gate Setting and did not put it back, and the gate restore could not
    restore "no stored Setting". Fixed in that test and in the gate restore (`CLOSED_BUGS.md`, "The e2e gate restore
    left a stored Setting behind").
  - Keys Foundry, the system or a module wrote on their own: 0, so `SETTINGS_IGNORED` is empty.
  - Chat messages swept: 3 (run 1, `everyType.spec.js`): the recall notices Foundry posts when the teardown deletes a
    Cards deck, hand and pile; the spec now deletes its Cards with `chatNotification: false`.
  - Hotbar slots: 0. Run 2 logged no setting and swept nothing.
- **Full run with restore and failure on** (MEASURED, `debug/dumps/e2e-registry-full-20261220T110621Z.txt`): 200
  passed, 1 failed, 1 skipped (18.0 min); no settle and no run end restored a setting, and the run file ended not
  pending. The failure was `answerButtons.spec.js` line 178 (the `/clear` echo), unrelated to the registry.
- **Bugs this work closed** (`CLOSED_BUGS.md`): the gate restore that left a stored Setting behind; the
  `inspectElement.spec.js` `afterAll` sidecar stop past its hook limit (each process table read bounded by
  `PROCESS_READ_MS`, `taskkill` by `KILL_MS`); the `answerButtons.spec.js` New session check that waited for a
  `/clear` echo claude does not always draw; and the `answerButtons.spec.js` connect wait of 30 s for a claude start
  that can take 43 s (now 60 s).
- **Open bugs left by this work** (`OPEN_BUGS.md`, both flaky tests held by name, not caused by the registry): the
  `answerButtons.spec.js` `afterAll` process table read past `PROCESS_READ_MS`, and the `observedRequests`
  `fetch failed` (`read ECONNRESET`) seen once in a scratch measurement over the wiring sidecar's observer.
- **Final review fixes** (MEASURED: `npx playwright test tests/e2e/registry.spec.js tests/e2e/gates.spec.js`, 12
  passed): the in-test settles and sweeps of `registry.spec.js` assert their whole result, so an earlier spec's leak
  is reported; the inspection and the delete of recorded documents share one leaf judge; and when the teardown or the
  sweep removes the last e2e pack key from `core.compendiumConfiguration` on a run whose snapshot stored no such
  Setting, it deletes the stored Setting instead of writing `{}` (unit-tested; `test-titan` stores the setting, so
  the e2e run did not reach that case).
- **Decisions:**
  - The run stamps read the page clock (`Date.now()`), not `game.time.serverTime`; a server on another machine with a
    skewed clock would shift the run window (a known limit).
  - The setting restore skips the settings of a user who no longer exists, with one log line per user; no user is
    recreated.
  - The gate restore records whether each gate had a stored Setting and deletes the stored Setting when none existed.

## E2E registry follow-ups status

Built 2026-12-23, on branch `e2e-followups`. The owner approved five follow-ups to the e2e registry and declined a
separate e2e world for now. No shipping code changed. The design is PLAN.md section 4.8; the reference is the
`wiretap:wiretap-build-test` skill, `references/e2e-registry.md`.

- **What changed:**
  - A run deletes or restores only what its own users made, matched by user id. A message, setting change, combat or
    token without its actor of anyone else is left, fails one settle and is then accepted.
  - The specs log in as `Wiretap GM`, a permanent Gamemaster with no password that the setup added to `test-titan`.
  - The runner writes a heartbeat: crash recovery reaches to the last beat, and a second run refuses to start beside a
    live one.
  - Every spec settles after each test through one fixture; five specs whose tests share documents settle once per file.
  - The setup refuses more than one worker and returns the teardown. The registry modules no longer import each other.
    The run ends with a line naming other world documents changed since it started.
- **Crash proof** (MEASURED, live, `debug/dumps/e2e-followups-20261223-task4-heartbeat.txt` and `-recovery.txt`): a
  second run beside a live one exited 1 before the build; after the first runner was ended, the next setup removed the
  message its user wrote after the last settle and left the one `E2E GM 1` wrote.
- **Torn heartbeat reads** (MEASURED in a stress run): 1,114 of 3,010 reads were broken with a plain overwrite, 0 of
  10,934 with the write beside the file and the rename.
- **Settle after every test** (MEASURED, live, three runs over 18 different spec files,
  `debug/dumps/e2e-followups-20261223-task5-*.txt`): 30 passed, 1 skipped, 1 failed; 28 passed, 1 failed; 49 passed.
  Both failures were the Restart test (`CLOSED_BUGS.md`). A throwaway spec that left an unrecorded actor failed with the
  sweep's message; no other settle failed.
- **Final review** (`0c694f5..1457845`): one important finding and seven minor ones, all fixed in `76a390a`.
  - Important: a run still in its setup was invisible to a second run, which then cleaned it up as a crashed one. The
    setup now looks for a live run three times, and the first beat is written before the setup's browser closes. A small
    window stays as a stated limit (PLAN.md section 4.8).
  - Someone else's combat, or token without its actor, fails one settle instead of every one.
  - The live test of a setting another GM changed is gone; a unit test proves the rule.
  - A first beat that cannot be written fails the setup, `FOUNDRY_PASSWORD` is typed only for the user `FOUNDRY_USER`
    names, the wait time in the live-run refusal comes from the heartbeat constant, five specs share one teardown helper
    (`tests/e2e/teardownSteps.js`), and overlapping unit tests were merged.
  - MEASURED, live, `debug/dumps/e2e-followups-fixwave.txt`: 15 passed, the Restart test among them, and 2 failed.
    `terminal.spec.js` failed on a process table read over 10 s and `toolbar.spec.js` "Clear wipes the on-screen
    scrollback" on a marker missing after 15 s. Inferred: slow process starts on a loaded machine.
- **Bugs this work closed** (`CLOSED_BUGS.md`): the cleanup after a failed setup, and the Restart test.

## Release: measurements

Taken 2026-12-23, on branch `e2e-followups`, for the release design
(`specs/2026-12-20-wiretap-release-design.md`, "Measurements before building"). Each ran on a copy under `test/tmp/`
with a portable Node 22.18.0 (npm 10.9.3) on Windows x64, on sidecar ports 31516 and 31517.

- **Plain `node` runs the sidecar on 22.18.0** (MEASURED, `npm ci`, `npm run typecheck`, `node server/index.ts` and the
  same with `--mcp-only`, `debug/dumps/release-m1-20261223T142248Z.txt`): both starts reached `Wiretap MCP | ready on`,
  nothing was printed to stderr, no line held `Warning`, and the type check exited 0 with `erasableSyntaxOnly` and
  `verbatimModuleSyntax` on. No source file needed a change.
- **A user install needs no build tools on Windows x64** (MEASURED, `npm ci --omit=dev`, then `node server/index.ts`,
  `debug/dumps/release-m2-20261223T142619Z.txt`): the sidecar reached its ready line without `tsx` installed. The log
  does not mention `node-gyp`; npm hides the output of install scripts, so the proof is the folder: node-pty's
  `build/Release` holds no compiled `.node` file, only the copied `conpty` files.
- **npm's hidden lockfile matches the lock** (MEASURED, a one-off `node` script over both files, same dump):
  `node_modules/.package-lock.json` exists, and of the 179 required entries of `package-lock.json` none is missing from
  it or listed at another version.
- **An interrupted install leaves no hidden lockfile** (MEASURED, `npm ci --omit=dev` with its process tree ended):
  after 3 seconds neither it nor `node_modules` existed (`debug/dumps/release-m4-20261223T142822Z.txt`). A second run,
  ended once npm had filled `node_modules` (433 entries), left no hidden lockfile either
  (`debug/dumps/release-m4b-20261223T143033Z.txt`).
- **Outcome:** the Node floor is `^22.18.0 || >=24.0.0`, and the sidecar can run without `tsx`. The measurement of the
  `tsx` fallback was not needed.

## Linux CI status

Built 2026-12-23, on branch `e2e-followups` (draft pull request 1). The unit and integration suite had only ever run on
Windows. The design is `specs/2026-12-20-wiretap-linux-ci-design.md`; the reference is the `wiretap:wiretap-build-test`
skill.

- **What changed:**
  - `.github/workflows/ci.yml` (`6a62778`): one job on `ubuntu-26.04` with a read-only token. It runs the type check,
    eslint, stylelint, the unit and integration tests, the build and the release check.
  - The Node floor, `engines.node` `^22.18.0 || >=24.0.0` (`0ecab4e`, raised to 22.18.0 in `0a13f8d`). CI runs on
    exactly 22.18.0.
  - `npm run eslint` fails on any warning and ignores the scratch folders `test/` and `debug/` (`0ecab4e`).
  - The test port pool moved from 32000-48999 to 20000-29999, below the Linux and the Windows dynamic range
    (`e2f50c7`).
  - The mode checks of the backup file and of the agent script store are tests of their own, which Windows reports as
    skipped instead of passed (`58c7de6`).
- **First run** (MEASURED, run 51366578251, `debug/dumps/ci-first-run-20261223T152037Z.log`): red after 131 s, at the
  test step; 252 of 255 test files passed. The five POSIX mode tests ran and passed. The build and the release check did
  not run. The runner has 4 processors, umask 0022 and the dynamic port range 32768 to 60999.
- **Fixes, by triage class:** no product code needed a change.
  - Class 7, a test that needs the licensed Foundry source (`881168f`): `placement.test.js` and `placeTokens.test.js`
    did not load without it. Seven hex tests are now skipped by name when the source is absent; the rest of both files
    runs. The class was added to the design for this case.
  - Class 3, timing (`7fe7c62`): `rowsSpill.test.js` waited for the write log file, which exists before its line is
    written. It now waits for the line. Its time limit is unchanged.
- **Green runs** (MEASURED): run 51373124635 on `7fe7c62`, three attempts of 178, 165 and 168 s. The first attempt's log
  (`debug/dumps/ci-green-run-20261223T155113Z.log`) shows 256 test files, 5,100 tests passed and 7 skipped, and a pass
  mark on each of the five mode tests.
- **Time limit:** 9 minutes, three times the slowest green run (`ef415af`). Run 51376669055 on that commit is green in
  173 s.
- **Limit:** the seven hex placement tests run only on a machine with Foundry installed, so CI does not show a hex
  placement fault.

## Release status

Built 2026-12-23, on branch `e2e-followups`. The module can be installed from a release zip and updated without losing
the user's files. The version is 1.0.0 (`152fd8b`), the owner's choice. No tag is pushed and nothing is published. The
decisions are PLAN.md D45 to D48; the design is `specs/2026-12-20-wiretap-release-design.md`.

- **What changed:**
  - The sidecar keeps every file in one data folder, `<user data>/Wiretap` or `WIRETAP_DATA_DIR` (`85c64fa`). Files in
    the old `.wiretap` folder are not moved by code.
  - The sidecar runs on Node alone, and the start scripts check Node and install only what is missing (`896df15`).
    `allowScripts` approves the install script of node-pty, which has no prebuilt binary for Linux (`b1a70ee`).
  - The accepted Foundry pages follow Foundry's own port and scheme, or `WIRETAP_FOUNDRY_ORIGIN` (`30d5d9e`).
  - A release is staged from an allow-list and smoke-tested (`de62cb3`); `.github/workflows/release.yml` publishes it
    from a version tag, or keeps the zip on a dry run by hand (`a9a10b6`).
  - The README has "Install and quick start" and "Releasing" (`6f57c90`). Tracked files hold no personal home path
    (`7f918d2`, `afca3e4`).
  - The e2e run fails when it changes the owner's data folder (`1777a1d`).
- **Tests** (MEASURED, `npx vitest run` of the nine files): 9 files, 72 tests passed. In `tests/unit/`: `dataFolder`,
  `foundryOrigins`, `dataFolderGuard`, `checkNode`, `checkInstall`, `runtimeDependencies`, `releaseStage`,
  `releaseFiles` and `noPersonalPaths`.
- **Live runs** (MEASURED on Windows, Node 26.11.1):
  - A user install in a scratch copy (`debug/dumps/release-runtime-20261223T182112Z.txt`): the first start installed 176
    packages and reached the MCP ready line; the second start installed nothing.
  - Data folder and origins (`debug/dumps/release-live-20261223T192115Z.txt`): with Foundry's port 30000, a request from
    a page on port 31000 got 403; with `WIRETAP_FOUNDRY_ORIGIN` on port 31000, the page on port 30000 got 403. A
    `WIRETAP_DATA_DIR` inside `Data` ended the sidecar with exit code 1.
  - Staging (`debug/dumps/release-stage-20261223T192816Z.txt`): 68 files, none from `src/`, `tests/`, `docs/` or
    `.claude/`; the smoke test passed on the staged files; a second run into the same folder was refused.
  - `terminal`, `toolbar` and `spawn` e2e specs (`debug/dumps/task5-e2e-20261223T210244Z.txt`): 9 passed.
- **Terminal command on Windows** (`016b51e`): a command launched just before the sidecar stopped kept running. Cause,
  fix and readings are in `CLOSED_BUGS.md`.
- **One-process sidecar start in the e2e suite** (`d77259f`): a full run earlier that day had 56 passed, 32 failed and
  114 not run (`debug/dumps/e2e-followups-full.txt`). 28 of the failures followed one stop that ended only the outer
  command wrapper, so the sidecar kept its ports. The helper now starts `node` directly, always ends that process, and
  lets the agent sidecar close itself first. MEASURED, live, four specs on the final code: 14 passed
  (`debug/dumps/sidecar-start-live-20261223T170904Z.txt`).
- **npm updates** (`0e1337a`): `npm audit --omit=dev` reports 0 findings (14 before). The new zod counts string lengths
  in code points, so the client's own argument check does too.
- **Linux CI** (MEASURED): run 51439437522 on `1777a1d` is green, after the green runs 51373124635 and 51376669055
  ("Linux CI status").
- **Release workflow dry run** (MEASURED, run 51494625307 on `main` at `a7442dc`, started by hand, nothing published):
  every step passed, the smoke test of the staged sidecar on Linux included, and `zip` was on the runner. The zip has 69
  files and 602,296 bytes, `module.json` at its root, and nothing from `src/`, `tests/`, `docs/`, `.claude/` or
  `node_modules/` (`debug/dumps/release-dry-run-20261224T025209Z/`). The add-ons' dry runs passed too: wiretap-markup
  51494678923 and wiretap-lumen 51494751746.
- **Not proven yet:** an install and an update through Foundry itself have not been tried.

## Cleanup round status

Built 2026-12-23, on branch `e2e-followups`: the last small items of `TODO.md`.

- **What changed:**
  - The connection badge shows a text from `lang/en.json`, and only the panel that shows the terminal announces a change
    (`305b660`). Before, both open panels held a live region for it (MEASURED in a unit test that renders both).
  - A picture of `inspect_element` stops when its call ends: the font and image downloads, the wait for a frame and the
    redraw (`0732b4f`). A share request the browser does not answer within 2 s is given up, and a grant that comes
    later is stopped. The Allow capture button has no such bound.
  - A redraw also ends at the 8 s limit while it blocks the page (`e0ca26e`). The live reading showed that no abort can
    reach the page during the library's clone.
- **Tests** (MEASURED, `npx vitest run`): `Wiretap`, `captureState`, `inspectPicture`, `inspectElement` and
  `CaptureControl`, 5 files, 78 tests passed; the new tests failed before the change. Live, headless:
  `inspectElement.spec.js` and `toolbar.spec.js`, 10 passed.
- **Full runs over the release and this round** (MEASURED on `716daab`): `npm test` 5,202 passed, 6 skipped, 0 failed
  (`debug/dumps/npm-test-20261224T022234Z.txt`); `npm run test:e2e` 202 passed, 1 skipped (the measuring spec), 0 failed
  in 11.3 min (`debug/dumps/e2e-followups-full.txt`). With the add-ons on the same sidecar: wiretap-lumen
  `presets.spec.js` 4 passed, wiretap-markup `tools.spec.js` 5 passed.
- **Readings** (MEASURED, live, on a busy machine, `debug/dumps/element-capture-20261224T015102Z/`; readings R9 in
  [`experiments/2026-12-18-element-capture-readings.md`](experiments/2026-12-18-element-capture-readings.md)):
  - An agent browser named by the path of an installed Chrome 160 takes exact pictures; the first took 467 to 552 ms.
  - With every sidebar tab and several sheets open, the redraw of one window took 0.6 to 3.6 s and of the sidebar up to
    4.0 s. The redraw of the whole page passes 8 s: it blocked the page for 17 s, and now ends with `SCRIPT_TIMEOUT`
    after 8.0 s. The limit itself is unchanged.

## describe_schema on other systems

Checked 2026-12-24, on branch `schema-systems`: the owner's backlog item, on pf2e 8.2.0 and draw-steel 1.0.2 in
throwaway worlds and on dnd5e 5.3.3 in part. Readings (MEASURED, live, headless):
[`experiments/2026-12-24-describe-schema-systems.md`](experiments/2026-12-24-describe-schema-systems.md).

- **Result:** no call failed, none went behind a handle and no field was missing. One defect: a field that validates its
  entries, or holds one schema per type, was called free-form. It is fixed in `schemaWalk.js`
  ([`CLOSED_BUGS.md`](CLOSED_BUGS.md)) and proved live. The path by type name was proved on the shapes of a Region in
  the titan world, not on pf2e or draw-steel.
- **Open:** Foundry refuses to load the installed dnd5e, a source checkout without its built `dnd5e.css`. Only its data
  models were read, inside another system's page, and no dnd5e document was written ([`TODO.md`](TODO.md)).
- **Tests** (MEASURED): `schemaWalk` and the related files, 8 files, 127 tests passed; after the path by type name,
  10 files, 203 tests passed; the new cases failed before each change. Live, headless: `searchSchema.spec.js`, 6 passed.
  No full test run.

## M12 status

Done 2026-12-13, on branch `m12-live-matrix`. It added tests, measurements and documentation; no shipping code changed,
and the tests found no product defect.

- **Agent tool matrix** (`tests/e2e/agentTools.spec.js`): all 32 built-in tools called once each through the agent
  browser with no human endpoint, each result checked for its effect and against its budget. The largest result was
  `describe_schema` with 5,784 of 8,000 bytes; every write ack of one document stayed under 256 bytes. No tool needs
  Foundry's canvas: `view_scene` returned its PNG with `core.noCanvas` on.
- **Terminal auto-wiring** (`tests/e2e/autoWiring.spec.js`): the real `claude` (2.1.346), launched from the tab with
  nothing typed, sent `initialize` and `tools/list`. With an unwired command (`claude --`) the test fails after 30 s
  and shows the terminal text.
- **Token calibration:** 1.97 bytes per token plus about 75 tokens per call, from five `claude -p` runs on Haiku; the
  bytes / 2 estimate and every budget stay.
- **Known effects of the auto-wiring test:** it ends the `claude` it launched by stopping its process, after which the
  next start showed Claude Code's "fullscreen renderer didn't finish starting last time" notice once. It launches with
  Remote Control off (`tests/e2e/claudeSettings.json`), because a user setting that connects it at startup would leave an
  offline session in the claude.ai list after each run; a run on 2026-12-15 left none.
- **Live bridge e2e:** already covered by `tests/e2e/scripts.spec.js`, so its `TODO.md` entry is closed.

## M26 status

Complete 2026-12-10; the whole-branch final review approved both branches with no Critical or Important
finding. Design and plan in the add-on's repository (`Data/modules/wiretap-lumen`):
`docs/specs/2026-12-05-wiretap-lumen-m1-lighting-design.md`,
`docs/plans/2026-12-10-wiretap-lumen-m1-lighting.md`. The add-on's own record is its `docs/PROGRESS.md` ("M1: lighting
add-on"), which also lists the controller calls and what is open for the owner.

- **The core call (Wiretap):** `ctx.core.approveChange` (`src/bridge/approvals/approveChange.js`) asks the GM about a
  change that is not a document under the write permission of its area and action, and `ctx.core.stopIfCancelled` lets
  the caller stop right before its own write. `bindCore(approval, owner)` binds both; `buildContext` passes the tool's
  `moduleId` (`wiretap` for a shipped tool) as the owner of the items. Items of one owner that share a label count once
  in the question (`eb74e00`).
- **Version 0.0.2:** `module.json`, `package.json`, `package-lock.json`, the MCP server's version text in
  `server/mcp.ts` and `CHANGELOG.md`.
- **The add-on wiretap-lumen:** `place_lights`, `find_lights`, `edit_lights`, `set_mood` and `save_preset`, nine light
  presets and five moods in a world setting with a GM editor, and the guide skill `wiretap-lumen__lumen`; it requires
  Wiretap 0.0.2 and uses `approveChange` for preset saves under World changes.
- **Tests (the full run of 2026-12-10):** Wiretap `npm test` 223 test files, 4,290 passed and 3 skipped; Wiretap
  headless e2e 137 passed and 1 skipped; lumen `npm test` 28 test files, 244 passed; lumen e2e 11 passed. New in
  Wiretap: `tests/unit/approveChange.test.js`, `tests/integration/approveChange.test.js`, the approval tool
  `wiretap-e2e-plugin__approve` of the e2e fixture module and three `pluginTools.spec.js` tests (Approve this request,
  Deny, Always deny).
- **Bugs:** none found in Wiretap. The bugs found and fixed in the add-on are in its `docs/CLOSED_BUGS.md`.

### M26 owner answers and held review notes (2026-12-10 to 2026-12-12)

Built on `m26-owner-answers` (`git log 5ba4c0a..m26-owner-answers`), with `m1-owner-answers` in wiretap-lumen and
`m2-owner-answers` in wiretap-markup. What each change does is in `CHANGELOG.md` (0.0.2).

- **Tests:** Wiretap `npm test` 4,381 passed and 3 skipped. Wiretap e2e, 12 spec files: 73 passed, 1 failed on a
  1,000 ms wait while a Rust build ran on the machine (`writeApproval.spec.js`, "refuses without a window while the
  permission is always deny"); the file then passed three times over (24 of 24). Lumen e2e 10 of 11 and markup e2e 23 of
  24 at first; both failures were in the tests (a Foundry toast over a button, and a check that pinned no size
  warning), and their spec files passed once fixed.
- **Reviews:** two buddy checks, each with one fix round and an approved re-check.
- **Not built:** the long-detail warning stays only on calls whose question was shown; agent-saved tools still show their
  own `writtenUuids` on success; the placement test keeps needing an installed Foundry (owner, 2026-12-12).
- **After the merge (2026-12-13):** `edit_tokens` fails a token whose condition effect or combatant a module kept from
  being deleted (two unit tests). Wiretap `npm test` 4,383 passed, 3 skipped.
- **Two fixes (2026-12-13):** `edit_tokens` asks before turning a condition off on a game system that replaces
  Foundry's toggle, and an ended approval question leaves the MCP client's screen (`CLOSED_BUGS.md`). Live
  `buildScenes.spec.js` and `agentRunner.spec.js` 9 of 9 passed, teardown included.
- **Conditions on other game systems (2026-12-13):** `place_tokens` and `edit_tokens` accept conditions on pf2e, remove
  every copy of one, and ask before a game system's toggle may replace another condition (`CLOSED_BUGS.md`). Checked in
  a live pf2e 8.2.0 world. Wiretap `npm test` 4,412 passed, 3 skipped.
- **Conditions that exclude each other (2026-12-13):** both token tools fail a token whose condition a later one of the
  same call replaced (`CLOSED_BUGS.md`). Wiretap `npm test` 4,418 passed, 3 skipped.
- **Test load (2026-12-12):** the unit tests of Wiretap, wiretap-lumen and wiretap-markup fit their worker count to the
  machine's load. All three suites pass (4,388, 258 and 357 tests).
- **Open for the owner (Wiretap's part):** `approveChange` accepts every area and action (all six permission settings),
  wider than the World changes chosen, and lumen uses only world change; a label or type that is empty after cleaning
  reaches the GM as a blank name (a public call; lumen cannot send one); Approve for this turn on a preset save also
  covers world document changes for that turn, and the reverse; under approveChange an `APPROVAL_STALE` keeps
  approveWrite's text about documents, though its only cause there is the permission setting changing during the
  question.
- **Commits (Wiretap, `m26-approve-change`):** `2fa2421`, `1e9fb93` (failing tests first), `853a487` (the core call),
  `f9506e8` (version 0.0.2), `eb74e00` (the label note), and the docs commit that brings the plan, this file, the README
  and the skills list up to date.

## M0 status and deviations

**Status: DONE 2026-10-11.** Results: [`experiments/2026-10-m0-results.md`](experiments/2026-10-m0-results.md)
(condensed from the raw JSON in the session scratchpad and checked against it). Run on the launcher
(`npm run foundry:start`; spawn → listening 26.5 s cold, 4.9 s warm). Every experiment ran; deviations from the
procedure in the M0 specification (docs/PLAN.md, M0): E2 did not measure delete fidelity; E7 ran one restart (not two) as the pre-existing GAMEMASTER
`E2E GM 1` and used the launcher's `--world` flag instead of `options.json`; the three `wtx-*` users were deleted at the
end through Foundry document deletion (the M0 safety limit said they would be kept). No files were deleted.

**Outcomes:**

| Exp | Outcome (MEASURED (coord.)) | Decision |
|---|---|---|
| P1 | PASS: no password, hash or salt client-visible for any role on any path; an anonymous `/join` session receives the full user list (names, roles) | D3 premise holds |
| E1 | PASS at socket level (12 samples over 55 s, broadcasts in 14–15 ms), but the stock join form refuses an already-active user | D4: dedicated agent users |
| E2 | Every create class differs; valid system-field updates identical; server stores invalid `system` data; unknown subtype rejected; raw Scene broken | D1 boundary (§4.3), D27 |
| E3 | Shell + noCanvas: ready 1.8 s, 438.7 MB WS / 294.8 MB private, 18.2 % of one core idle, 5 processes; drawn canvas on the shell 608 %; an MCP call before identify completes fails | D2 profile; M9 |
| E4 | ASSISTANT `isGM` true, never outranks a GAMEMASTER for `activeGM`, cannot promote to GAMEMASTER; can create Users, Settings, compendium entries | D4 |
| E7 | After a restart the page reconnects in 17.4 s, is then redirected to `/join` and stays there; the bridge does not re-identify; a fresh login recovers in 2.1 s (7.8 s after the restart flag) | M9 recovery design |
| E8 | Actor schema walk 19.9 KB, Items 2.0–2.6 KB, Adventure 26.5 KB; blank export Actor 4.85 KB; 7 classes cannot be constructed blank | D15 |
| E9 | Titan full actor exports 5.7–12.5 KB; compact ≤ 1,574 B; projections 199–1,224 B; `sheet_layout` depth 2 too shallow (≤ 441 B); actor sheet 850×926 PNG 111–115 KB | §2.6 confirmed except D28 |

## M13 calibration

**Shipped surface against the PLAN.md §2.6 budgets (MEASURED 2026-10-11, `npx tsx tests/measure/measureContext.mjs`, in-process
real MCP server with a fake GM client, synthetic `MOCK_` fixtures; sizes are UTF-8 bytes counted as PLAN.md §2.6 counts them;
the token column is bytes / 2, INFERRED from the ratio above, not a live Claude Code count; the live `/context`
comparison of the script's header has not been run):**

| Item | Bytes | Budget | Est. tokens |
|---|---|---|---|
| `create_actor` definition (name 12 chars, description 152 chars) | 503 | 800 | 252 |
| `read_handle` definition (name 11 chars, description 87 chars) | 766 | 800 | 383 |
| All shipped definitions (2 tools) | 1,269 | 16,000 (30 tools) | 635 |
| `create_actor` ack, typical | 61 | 256 | 31 |
| `create_actor` ack, every field at its 256-byte bound (becomes a handle) | 81 | 256 | 41 |
| `create_actor` failure, 2,600-character message | 512 | 512 | 256 |
| `read_handle` default window | 7,977 | 8,000 | 3,989 |
| `read_handle` `paths` window cut at the cap | 7,992 | 8,000 | 3,996 |
| Result of 100 KB, handle response | 197 | 256 | 99 |

## Baseline notes

- The plan was written against HEAD `b525750` (before M1). The line citations in PLAN.md section 1 describe that
  snapshot; M1 replaced `invokeOnGM` and first-socket routing with the endpoint registry and router.
- The plan header stated "draft for approval, revision 5 (2026-10-11: M0 done and folded in, results in
  `experiments/2026-10-m0-results.md`; see section 10)" and "Baseline: HEAD `b525750`". The latest revision entry below
  is revision 6.

## Revision history

### Revision entries (moved from PLAN.md section 10)

**Revision 3 (2026-10-11):**

- Evidence labels: every "MEASURED by user" is now "MEASURED (coord.)" (the coordinator's experiment agents), defined
  in the header.
- Header: the no-backwards-compatibility rule; applied throughout (D16 removal, protocol v1 refused, `create_actor`
  removed in M5, M1/M14 wording).
- Decisions: DECIDED D5, D11, D12, D14 (incl. `keepId`), D16, D18 (incl. skills as discovery), D20 (adoption), D22 (not
  built), D23, D24, D25; D19 DEFERRED; new D12a (delete gate, PENDING-USER), D21 restated around Claude Code
  permissions (PENDING-USER), new D26 path-scoped reads/writes (PENDING-USER).
- §2: path-slice measurements (`pathsizes.mjs`, no new `claude -p` runs); deferral facts cross-checked against the
  Claude Code docs; ranking adds skills and paths; §2.5 rewritten (Claude Code permission facts READ, options a/b/c,
  recommendation b, sidecar store instead of a `wiretap.*` setting, invariants S1–S7); §2.6 final budgets with hard vs
  warning and † changes (core names 32, plugin names 64, description 160/240, compact tuple cap 40, hard cap 8 KB
  default with `maxBytes` ≤ 16 KB); new §2.7 skills as discovery layer; new §2.8 path-scoped reads and writes;
  catalogue renumbered §2.9 (`get_document`/`update_documents`/`delete_documents` rows, `edit` merged into
  `update_documents`, `propose_script` replaced by `save_script`/`disable_script`).
- Architecture: path resolver `shared/docPath.js`; agent-script store replaces the proposal log and the approval UI;
  `bridge:proposals` removed; server `instructions`; gates `allowAgentScripts` (replaces `allowApprovedScripts`),
  `allowAdhocCode` removed; `allowDelete`/`allowUndo` per D12a; new §4.8 test-data cleanup pattern read from TITAN.
- Milestones: shared rules split file deletion (banned) from document deletion (allowed); M0 status and launcher
  prerequisite, delete-only-own-`wtx-` rule, delete in E2/E4, path sizes in E8/E9, no combats/tokens left; M1 v1
  refused; M13 adds `docPath.js`, hard/warn budgets and the skill-reference check; M3 no longer "confirm at start",
  adds `instructions`; M14 adds the discovery layer; M4 `paths`; M5 path writes, `delete_documents`, `create_actor`
  removal; M6 `undo_last` per D12a; M16 rewritten for D21 options; e2e milestones use the §4.8 teardown; M12 census.
- §7–§9: risks for deletes, permission bypass, shared world; C1 and C6 resolved (C1 keeps the pack-deletion residue);
  C7, C8 updated; C9 added.

**Revision 2 (2026-10-10):** added G0 and §2 (cost model, ranking, script verdict, design, catalogue, budgets);
renumbered sections; D17–D25; architecture components for budgets, handles and scripts; milestones M13–M16; a
context-budget criterion in every milestone.

**Revision 4 (2026-10-11):** the user accepted the open recommendations: D12a (no gate for ordinary document
deletes; `User`/`Setting` deletes stay behind their gates; no pack deletion), D20 † value changes (8 KB default hard
cap, name and description limits), D21 option (b) (Claude Code permissions plus the minimal Wiretap safeguards), D26
(`paths` parameter on `get_document`, shared grammar), the three proposed extra gates (`allowOwnershipWrites`,
`allowCompendiumWrites`, `allowModuleConfigWrites`) and the e2e running-list location. No PENDING-USER decisions
remain except those that wait on M0 results.

**Revision 5 (2026-10-11): M0 results folded in.**

- M0 marked DONE with an outcome table and its deviations; results recorded in
  `experiments/2026-10-m0-results.md` (condensed from the raw JSON and checked against it, including E7 and the
  experiment agent's corrections: the E4 role-2 rerun, the E2 malformed-path rerun, the E7 `autoRecovered` false
  positive).
- Decisions now DECIDED with M0 evidence: D1 (B-eligible = source reads only; the per-operation table in §4.3), D2
  (headless shell + `core.noCanvas` as the default agent profile), D3 (P1 PASS), D4 (ASSISTANT agents on dedicated
  users; activeGM implication stated), D15 (E8-driven `describe_schema`: blank export + outline, constraints only with
  `path`). New PENDING-USER: D27 (drop M11, recommended) and D28 (screenshot default as pixel area).
- §2.6: E9 confirms the compact (≤ 1,574 B) and projection budgets; notes that titan full actor exports exceed the 8 KB
  default cap; `sheet_layout` depth to be measured in M15b; screenshot default rephrased (‡, D28).
- Milestones: all BLOCKED-BY-M0 markers removed (M4, M8, M9, M11, M15b); M1 adds an identify acknowledgement; M4
  `describe_schema` design per E8 and compact view from the E9 prototype; M8 role and password warnings; M9 rewritten
  around the default profile, identify-ack wait, `/join`-redirect re-login recovery (E7), measured resource and
  recovery budgets and a restart e2e; M10 anonymous user-listing note; M11 reduced to a read-only form pending D27;
  M15b `sheet_layout` depth measurement.
- §7: risks for server-accepted invalid data, the server `TypeError` noise, anonymous user listing, the agent as
  active GM, login-not-reconnect recovery and the launcher defect; the obsolete "E2 may show" risk removed.

**Revision 6 (2026-10-11):** the user accepted D27 (drop M11, the raw-socket executor; logged in `TODO.md`) and D28
(screenshot default as a pixel area of at most 480,000 px, aspect kept). No PENDING-USER decisions remain.

**Revision 7 (2026-11-21):** the user dropped M17 (multi-step undo). D29 now records the drop; the `allowUndo` gate row,
the `undo_last` tool mentions and the M17 section were removed from PLAN.md; the item is logged in `TODO.md`. The code
already had no undo gate (`shared/gates.js`, `tests/unit/gates.test.js`).

**Revision 8 (2026-11-21):** the user chose document backups in place of undo (D33, new milestone M21 ahead of M18,
design `specs/2026-11-21-wiretap-backups-design.md`), approved the `trash` npm dependency and changed the file rule to
recycle-bin removal only (D34). The user delegated the remaining design calls; they are marked "designer's call" in
the design.

**Revision 9 (2026-11-22):** the user narrowed M15a to the gaps the generic tools leave (D35, design
`plans/2026-11-21-wiretap-m15a-design.md`): `fromUuids` on `create_documents` and a content `version` with `ifChanged`
on `get_document`; the composite tools `build_actor`, `copy_document`, `add_embedded`, `export_to_handle` and
`import_from_handle` were dropped in favour of skill recipes, and `diff_since` was not built (mode 2 logged in
`TODO.md`). PLAN.md section 2.9, rows 5 and 9 of section 2.2, section 4.4 and the M15a section were rewritten to that
scope.

**Revision 10 (2026-11-26):** the owner redefined M20 as add-on skills (design
`specs/2026-11-26-wiretap-m20-addon-skills-design.md`): add-ons are Foundry modules that register tools and guide
skills from the browser, and no add-on Node code runs in the sidecar. D9, D10 and D31 were rewritten, the
`allowSidecarPlugins` gate was removed, section 4.6 gained the `skillDecisions` row and the rule for capabilities
that run outside the browser, and sections 2.7, 2.9 and the M7 and M20 sections were rewritten to that scope.

**Revision 11 (2026-12-05):** the owner dropped M15b, the DOM scripts (D37), and M10, external access (D38). Both
specifications moved to `specs/2026-10-completed-milestone-specs.md`, both are logged in `TODO.md`, the order is now
M19 then M12, D6 says the sidecar stays loopback only, and the four DOM rows left section 2.9.

**Revision 12 (2026-12-05):** the owner dropped M19, persistent handles (D32 rewritten as DROPPED; D23 now says
handles are in memory only). The specification moved to `specs/2026-10-completed-milestone-specs.md`, it is logged in
`TODO.md`, and M12 is the last milestone in the order.

## As-built notes (moved from PLAN.md)

Per-milestone implementation notes: argument shapes, measured results, review fixes. The current state of the code is in the `wiretap-*` skills; this section is the record.

### As-built notes: M14 registry protocol (was PLAN section 4.5)

`apiVersion` is the integer `SCRIPT_API_VERSION` (1) and a payload with another value, or a plain array, is refused
  whole (the endpoint's list is cleared and the ack is `OP_FAILED`). A `ScriptDefinition` (`shared/scripts.js`, one
  validator for both sides) is `{name, version, description, inputSchema, result: {budgetBytes}, requires, mutates,
  gate?, moduleId?}`. `result.shape` of §2.4 is not on the wire (the result shaping runs in the client handler).
  `source` (shipped|plugin|agent) is not a field: the registering route implies it and the validator takes it as an
  argument; only `shipped` is accepted today and a valid plugin or agent definition is refused with "not supported by
  this version of Wiretap". `requires` and `mutates` are required and never defaulted; `requires: 'none'` (sidecar
  scripts) is valid in the shared shape but refused when a client registers it. `version` is a semver-like string of
  at most 32 characters (`SCRIPT_VERSION_MAX_CHARS`); `gate` is a name in `GATES` other than `allowedPluginModules`;
  `moduleId` is plugin-only. Each event replaces the endpoint's whole list (an empty `scripts` clears it); the ack is
  `{ok, accepted, refused}` (`NOT_GM` for an unregistered socket). The sidecar validates every entry with the shared
  validator and the sidecar-only conversion: names of at most 32 characters (`CORE_TOOL_NAME_MAX_CHARS`; plugin and
  agent names would be 64) and at most 30 tools in all (`ALWAYS_LISTED_TOOLS_MAX` less the built-in `read_handle`);
  the JSON Schema is a documented subset (depth 4, 64 nodes, 32 properties, string enums of at most 32 values) and
  `$ref`, combinators, `pattern`, `format`, `default`, `const` and `Object.prototype`-named properties are refused.
  Every script is listed as an MCP tool with `readOnlyHint = !mutates`; `destructiveHint` is not set. A call runs
  the `callTool` op with `{name, arguments}`; the executing endpoint is resolved by name at call time and its own
  declaration of the tool supplies the gate and the result budget (`TOOL_GONE` when it no longer registers the name or
  declares a different argument schema, `requires` or `mutates`; `GATE_DENIED` when its declared gate differs from the
  listed one). `requires: 'dom'` scripts route to a `dom: true` endpoint of the `agent` kind only (D25), or of the
  kind the session fixed with `?endpoint=`; with none, the call fails with `NO_ENDPOINT` naming the missing kind. An
  MCP session picks its endpoint kind with `?endpoint=human|agent` on the initialize URL. No script tool is a
  sidecar handler: the sidecar's only built-in tool is `read_handle`, and the client registers every other tool as a
  script (`src/bridge/scripts/`). The client sends the registry after every acknowledged identify and whenever a script
  registers. Its `callTool` handler finds the script by name, judges the declared gate from its own settings
  (`GATE_DENIED`), validates the arguments with `shared/schemaValidate.js` (`ARGS_INVALID`), and runs the handler under
  an 8 s limit (`SCRIPT_TIMEOUT`); a result that cannot be serialized or exceeds 900,000 bytes is refused
  (`RESULT_INVALID`, `RESULT_TOO_LARGE`).

### As-built notes: M4

**As built, phase A (2026-10-13; `list_document_types` and `get_document`; `search_documents` and `describe_schema`
follow):**

- `src/bridge/scripts/canonical.js` holds the canonical export (`exportDocument`: §4.4 options, `uuid` added, `Set` to
  array) and `resolveDocument` (uuid, world id, `pack`, `parentUuid`). The exclusions apply there: a `Setting` whose key
  starts with `wiretap.` (any case) or has no text key is `DOC_EXCLUDED`; `password` and `passwordSalt` are removed from
  a `User` export, source and derived, so a path to one is in `missing`. `ctx.core.readDocument` is the one entry the
  scripts use; `search_documents` must read through it.
- `get_document` arguments: `uuid`, or `documentName` and `id` with `parentUuid` or `pack`; `mode` (`compact` default,
  `full`), `fields`, `paths` (both up to 20), `derived`, `ifModifiedSince`, `maxBytes` (128 to 16,000, declared so the
  enforcer receives it). `paths`, `fields` and `mode: "full"` are mutually exclusive; `derived` needs `paths` or
  `fields` and reads `toObject(false)`. The result budget is 16,000 B; the sidecar enforcer makes handles.
- `ctx.shape.compact` gained `keyPaths` (exact dotted paths below `system`, in order) and a `modified` header from
  `_stats.modifiedTime`; both count inside the 2,000-byte bound. The key-field lists are paths, not key names: a titan
  Actor holds 44 `baseValue` leaves (MEASURED on the blank export), so a key-name pattern fills the 24 leaves with skill
  rows. The lists exist for the `titan` system only (`docs/experiments/2026-10-m4-keyfields.md`, `docs/TODO.md`).
- `list_document_types` returns `{ system, world, embedded, packOnly?, subtypes, omitted? }` within the new
  `DOCUMENT_TYPES_MAX_BYTES` (3,000) budget. Definitions are in `src/bridge/scripts/definitions.js` (relative imports
  only, so the `tsx`-run context measurement can load them): `get_document` 682 B, `list_document_types` 243 B listed.
- Measured on titan: compact views 60 to 1,191 B, `list_document_types` 1,522 B (`tests/e2e/readTools.spec.js`).

**As built, phase B (2026-10-13; `search_documents` and `describe_schema`):**

- `search.js`: candidates from the world collection, `parent.getEmbeddedCollection` or `pack.getIndex({ fields })` (only
  the filter and field paths; no document loaded; `Setting` and `User` refused with a pack). Live documents pass
  `canonical.unreadable()` and filters and fields read `exportDocument`; a filter or field on a User password path is
  `PATH_EXCLUDED`. Filters are `path=value` strings (<= 5, equality on the scalar as text) because the schema subset has no
  mixed-type value. Order: name cut to 40 B, then uuid; the cursor encodes that key, so it is a position and not an
  offset. Rows are cut from the end to fit `SEARCH_PAGE_MAX_BYTES`. `maxBytes` is not declared (the page budget is the
  tool's cap). See the review fixes below for the work bounds.
- `schemaWalk.js` and `schemaDescribe.js`: the walker reads class names along the prototype chain (free-form: ObjectField,
  AnyField, JSONField, TypedObjectField, TypedSchemaField; referenced by document name: collections, embedded documents,
  foreign keys; TypeDataField resolved by subtype), bounded by depth 3, 150 nodes and a cycle guard. Without `path` the
  result is the blank export (built in memory, canonical export) plus one-level outlines; with `path` the blank subtree
  plus the constraints of the field. `DESCRIBE_SCHEMA_MAX_BYTES` (8,000) is held by cutting the example, then the
  outlines, and by re-walking a path at a smaller depth.
- Measured on titan (`tests/e2e/searchSchema.spec.js`): 105 `describe_schema` calls (every class, its default subtype and
  every subtype), the largest 5,784 B; blank examples exist for every class except `ActorDelta` and `TableResult`. Listed
  definitions: `search_documents` 687 B, `describe_schema` 382 B (measured with `definitionBytes` after the review fixes
  below); the six tools list 3,223 B in all (the earlier 3,268 B minus the 45 B `search_documents` shrank; derived, not
  re-measured as a total; limits: 800 B each, 16,000 B, 30 tools).

**As built, review fixes (2026-10-13):**

- Secrets: see §4.4 (credential denylist, key-name redaction, limitations). The redaction sits in the one export
  function, so it covers every read path; unit tests use `MOCK_` values and e2e writes real `Setting` documents
  (`tests/e2e/readTools.spec.js`).
- `search_documents` work bounds (`shared/budgets.js`: `SEARCH_SCAN_MAX` 2,000, `SEARCH_EXPORT_MAX` 300,
  `SEARCH_BATCH_SIZE` 25): every readable document gets its ordering key from its live name (cheap), the candidates after
  the cursor are examined in that order, `name`, `type` and `folder` filters, the `type` argument and `query` read the live
  document, and a document is exported only for a filter on another path or for a page row with `fields` (once per
  document). The result is `{ rows, total, cut?, scanned?, nextCursor? }`: `total` counts the matches among the
  candidates examined from the cursor on, `cut` and `scanned` appear when a cap stopped the call, and `nextCursor` then
  resumes after the last candidate examined. The loop yields with a `MessageChannel` message (timers are clamped to 4 ms
  once nested) every 25 candidates and throws `SEARCH_ABORTED` when `ctx.signal` aborted, which the 8 s timeout sets.
  Unit tests count `toCompendium` calls over 4,500 and 1,000 synthetic actors.
- More than 5 filters are `ARGS_INVALID` in the engine as well as the schema. Field paths are limited to
  `SEARCH_FIELD_PATH_MAX_BYTES` (64) because rows echo them as keys, and a lone row whose values still overflow the
  page degrades to `[uuid, name, type]`. `maxBytes` is no longer declared by `search_documents`; the SDK strips it.
- Compendium searches ask `getIndex` for at most `SEARCH_INDEX_FIELDS_MAX` (5) distinct paths of at most
  `SEARCH_INDEX_SEGMENTS_MAX` (3) segments, never a whole `system`, `items`, `effects`, `flags`, `pages`, `results`,
  `prototypeToken` or `ownership` subtree. Side effect (READ `compendium-collection.mjs:334-367`): `getIndex` merges the
  requested fields into the pack's one index and records them as indexed for the session, so they stay for every later
  consumer; the bounds keep that growth small.
- `describe_schema`: a step below a list takes an integer index or `*` (else `PATH_NOT_FOUND`; a list without an element
  field is also `PATH_NOT_FOUND`); a path result cuts the example first and keeps the schema depth; a blank example
  that cannot be built is logged once through `ctx.log` (the registry's log sink; bounded and sanitized) and the
  result keeps `example: null`.
- `search_documents` cost and abort: the ordering keys of the whole class are built and sorted on every call, which is
  O(N log N) and uncapped (it yields every 25 documents); the scan after it is capped. The scan continues past `limit`
  matches until a cap or the end because `total` counts what it examined. A compendium `getIndex` is not abortable. The
  cursor is the base64url of the key text (name cut to 40 B, one NUL, uuid), at most 512 characters. A two-segment index
  path may still pull a whole `system.<x>` object into the shared index (whether it is an object is not known from the
  path). A row that lost its `fields` to fit the page sets `fieldsDropped: true` on the result.
- Error codes of the read tools: `ARGS_INVALID`, `DOC_NOT_FOUND`, `DOC_EXCLUDED`, `DOC_UNREADABLE`, `PATH_NOT_FOUND`,
  `PATH_EXCLUDED`, `PATH_EMBEDDED`, `PATH_FREE_FORM`, `PATH_UNSAFE_SEGMENT`, `PATH_INVALID`, `PATH_LIMIT`,
  `CURSOR_INVALID`, `SEARCH_ABORTED`.
- e2e coverage of acceptance (`tests/e2e/everyType.spec.js`): in the titan world every class of
  `CONST.ALL_DOCUMENT_TYPES` and every subtype is created as a recorded `Wiretap E2E ` document except what the spec
  lists: `Adventure` (compendium only) and `FogExploration` (no name field to carry the prefix) are never created, and
  `Folder.ActiveEffect` and `Folder.Adventure` are not attempted because creating one leaves a folder the world cannot
  delete (MEASURED: the client errors in `Folders#_onModifyContents`, and the server's `Folder#_preDelete` throws for a
  type without a world collection). 98 documents in 32 of 34 classes were created (embedded documents under recorded
  parents), each read in the compact view (largest 1,148 B, limit 2,000), and `list_document_types` equals
  `ALL_DOCUMENT_TYPES`. The registry (`tests/e2e/registryCore.js`) now holds `ChatMessage` (identified by `flavor`),
  `Combat`, `Setting` (key prefix `wiretap-e2e.`), `User` (never the signed-in user or a game master) and deletes in the
  order ChatMessage, Combat, Setting, User, Scene, Playlist, RollTable, JournalEntry, Macro, Cards, Actor, Item,
  Folder; embedded documents are never recorded because they go with their parent. The core credential setting
  itself is not created by e2e (a sweep could not tell a test copy from a real one); the denylist is covered by unit
  tests and the secret-key rule by real `Setting` documents.

### As-built notes: M5

**As built, phase A (2026-10-13; `create_documents`, `update_documents`, `delete_documents`):**

- Phase B (`replace_document`, `batch`, idempotency keys, `actAs`, handle inputs) is described below.
- Argument shapes (the argument-schema subset has no free-form object, so structured input is JSON text):
  `create_documents({ documentName, data: string[1..50], parentUuid?, pack?, keepId?, dryRun?, paths? })` with one JSON
  object text per document, at most 200,000 bytes of data in all (`WRITE_DATA_MAX_BYTES`);
  `update_documents({ updates: { uuid, path, value?, op? }[1..200], dryRun?, paths? })` with `value` as JSON text and
  `op` of `set` (default), `replace` or `delete`; `delete_documents({ uuids: string[1..50], dryRun? })`. Definitions
  measure 640 B, 709 B and 381 B (`tests/measure/measureContext.mjs`; 8 tools, 4,490 B in all).
- One choke point, `src/bridge/scripts/writeGuard.js` `guardWrite`, runs before validation and before every write
  API: the `User` password rule and the `wiretap.*` Setting deny (a by-id update resolves the key from the existing
  document; a Setting with no readable key is refused) hold whatever the gates say; then the category gates are read
  from THIS client's settings at call time: `allowUserWrites`, `allowSettingWrites`, `allowModuleConfigWrites`
  (`core.moduleConfiguration`), `allowFileUpload` (a base64 data URI anywhere in the values; a superset of the file
  paths the gate names, because the value scan cannot tell a file field from other text), `allowOwnershipWrites` (an
  `ownership` key in values or paths) and `allowCompendiumWrites` (a `pack`, or a parent inside a pack). No gate is
  declared on the three definitions because no one gate covers a whole tool.
- Validation: Foundry validates the cleaned data without writing; failures return as one `VALIDATION_FAILED` error
  (new code) with at most 10 failures and the true `failureCount` in 512 B, nothing written. `dryRun` returns the
  same ack shape marked `dryRun: true` and calls no create, update or delete API. New codes: `VALIDATION_FAILED`,
  `DELETE_REFUSED` (a compendium pack, the signed-in user, the last game master), `WRITE_NOT_APPLIED` (a hook or the
  system cancelled part of the call).
- Acks: `[{uuid, name, type}]` (a batch of 50 measures 3,541 B), `[{uuid, changed[]}]` (`changed` is empty when Foundry
  applied nothing), and a delete dry run `{dryRun, rows, total, cut?}` within the hard cap. `ScriptError` carries
  `details = { failures, failureCount }`, which `src/bridge/foundryBridge.js` acks (at most 10 failures).
- `create_actor` is removed from code, tests, README and skills.
- Review fixes (2026-10-13): a Setting is judged by its `key` text alone (a `namespace` is never read; Foundry's
  `Setting` schema has no such field and prunes it, MEASURED in the live world by `tests/e2e/writeTools.spec.js`);
  data and path keys are split on `.` and an `ownership` segment (also behind a `-=` or `==` operator prefix) needs
  `allowOwnershipWrites`, because Foundry expands dotted keys (MEASURED: `{ 'ownership.default': 3 }` stored
  `ownership.default` 3); `findUnsafeValue` refuses any dotted segment that is an `UNSAFE_SEGMENTS` entry or an
  `Object.prototype` name; an update resolves each uuid to a document (a compendium pack uuid or a non-document is
  `ARGS_INVALID`) and refuses a document written twice, counted by canonical uuid, embedded documents included; a
  later update that fails after earlier ones applied is `WRITE_NOT_APPLIED` naming the applied uuids; created names
  are cleaned and bounded; a row with read-back stays within 256 B (`cut: true` otherwise).
- MEASURED on Foundry 14.364 (`debug/dumps/probe-validation.json` when kept): `DataModelValidationError.getAllFailures()`
  returns `{}` for a real failure and `getFailure()` with no key returns the root tree, so `failuresOf` walks the tree.

**As built, phase B and its review fixes (2026-10-13; `replace_document`, `batch`, `actAs`, `idempotencyKey`, handle inputs):**

- Argument shapes: `replace_document({ uuid, data, dryRun?, actAs?, paths? })` (`data` is one JSON object text);
  `batch({ creates?: { documentName, data, parentUuid? }[], updates?: { uuid, path, value?, op? }[], deletes?: string[],
  dryRun?, actAs? })`; `actAs?` on `create_documents`, `update_documents` and `delete_documents`; `idempotencyKey?` (1 to
  64 characters) on `create_documents`. The batch schema is flat (one document per create entry, no `pack`, no `keepId`,
  flat patches) because the raw definition must stay within 800 B and depth 4.
- Strict arguments (shared-contract change): a definition with `additionalProperties: false` now REJECTS an undeclared
  argument on both validators (`shared/schemaValidate.js`: "has a property that is not an argument"; the sidecar's zod
  schema is `.strict()` through `argumentSchema`), where it used to drop it silently. A misspelled `dryrun` therefore
  fails instead of running a real write. zod ignores an own `__proto__` key instead of refusing it, so the parity test
  asserts client rejection and absence from the sidecar's parsed data. The client's listed form
  (`shared/schemaValidate.js` `listedNode`) now emits `additionalProperties: false` for a strict object, so the client
  and the sidecar measure the same bytes (`tests/unit/schemaStrict.test.js` compares every shipped definition).
- Batch entries (`strictNested`): MEASURED, an undeclared key inside an entry never reaches a handler: the sidecar's zod
  parse strips it (a `parent` typo for `parentUuid` arrived as a world-level create) and the client validator copies
  declared properties only. Listing the entries strict costs definition bytes (listed 880 B with strict entries, 915 B
  with `required`, about 70 B more with an `op` enum and `maxLength` bounds, against 800 B), so a definition may set
  `strictNested: true` instead (`shared/scripts.js`; not listed, part of `schemaSignature`): every object below the root
  then refuses an undeclared key on both validators, and the sidecar keeps the listed schema free of the nested
  `additionalProperties` by overriding that key in the zod JSON output (`toolRegistry.ts`). Only `batch` sets it. This is
  a new definition field and a deviation from "the handler validates entries": surfaced to the coordinator for
  confirmation. `replace_document` lists at 562 B, `batch` at 795 B.
- `replace_document` (`writeReplace.js`) mirrors `ClientDocument#importFromJSON` in Foundry 14.364
  (`client/documents/abstract/client-document.mjs`, `importFromJSON` and `fromImport`): `fromImport` (strict, with
  `dropInvalidEmbedded`), `toObject`, the steps of `WorldCollection#fromCompendium`, the `metadata.preserveOnImport`
  fields dropped (`_id`, `sort`, `ownership`, `folder`), then `update(data, { diff: false, recursive: false })` WITH hooks
  (the core import passes `noHook: true`; MEASURED by the e2e: a `preUpdateActor` listener saw the new name once).
  Consequence (MEASURED live): every top-level field the data omits resets to its default; omitting `items` or `effects`
  empties the collection and omitting `flags` wipes every module's flags. A full read with one change in it round-trips;
  a sparse object does not (use `update_documents` for a sparse change). `_stats.coreVersion` is always set to
  `game.version`, because another version makes `fromImport` ask the server to migrate the data. Only a
  `DataModelValidationError` becomes `VALIDATION_FAILED`; any other error passes through. Primary classes only
  (embedded uuid: `ARGS_INVALID`); `User` is refused (`ARGS_INVALID`, use `update_documents`) because a replace resets
  the password and role. `guardWrite` judges the given data and again the computed replacement. The incoming
  `flags.wiretap` scope is stripped and the live one carried over, so a full read round-trips and idempotency records
  survive; every other module's flags are replaced like any other field.
- `_id` and `flags` rules (`shared/docPath.js`, `writeGuard.js`, `writeFields.js`): `_id` is refused as a path segment
  at document and embedded level (`PATH_UNSAFE_SEGMENT`), and update operations are built as `{ ...changes, _id }` so the
  planned id always wins. A `flags` value that is not an object and an op `replace` or `delete` on a `flags` object
  (the document's or an embedded one's) or on its `wiretap` scope are refused (`GATE_DENIED`), because each would erase
  the idempotency records. The operator spellings are covered by "Operator spellings" below. MEASURED live on 14.364
  (`tests/e2e/writeTools.spec.js`): `{'==flags': {}}` erases all flags of an Actor and of an embedded Item (other
  modules' flags too), a bare `{'-=flags': null}` changes nothing, and `flags.-=wiretapE2e` removes one scope.
- `batch` (`writeBatch.js`, `writeBatchSettle.js`) is planned by the same planners as the single tools, so each
  sub-operation passes `guardWrite`, validation and the `actAs` check before anything is sent; the order is creates,
  updates, deletes; an operation cannot refer to a document an earlier one creates. READ in the Foundry 14.364 tree
  (`server-backend.mjs`, where the batch handler is the private method `#r`; the 14.369 main tree names it `#a`, so the
  behaviour is cited, not the minified name): the client preprocesses each operation and drops cancelled entries and
  no-op updates (an operation with nothing left stays unsent); the server validates all requests first and writes
  nothing if one fails, but it still answers with dry-run echoes of the requests that passed, which the client handles
  as real (a ghost create, a phantom delete); it then applies the requests one by one and stops at the first failure
  with no rollback: NOT atomic. The client backend shows errors only as notifications and resolves with the answered
  requests only. `batch` therefore matches results to operations by document id (not position), reports an unchanged or
  hook-cancelled update as `changed: []`, asks the server (`database.get`, one `_id__in` list read per operation;
  MEASURED: `$in` finds nothing) which documents exist after a failure, removes ghost creates from the client
  collection, restores phantom-deleted documents (a result is matched to an operation only when its parent is the
  operation's parent and, for a create, none of its ids is touched by another operation: a failed create used to take
  the echo of an update or of a create under another parent; Foundry deletes `operation.parent` while it sends the
  request, so the settle entry keeps the parent itself), and throws `WRITE_NOT_APPLIED` ("N of M operations applied, X
  unchanged, Y partly cancelled by a hook, Z cancelled by a hook, W failed, V not written; the batch is not atomic", at
  most 256 B, with the applied uuids). Compendium pack operations are checked and repaired the same way ("Batch pack
  repair status").
- `actAs` (`writeActAs.js`) is best-effort and advisory (decision D7; section 2.9 does not define it): the write always
  runs as the executing GM client and its gates stay the upper bound. After `guardWrite`, Foundry is asked `canUserModify`
  with `create`, `update` or `delete` for the named user, with dotted keys expanded first, and a refusal is
  `ACT_AS_DENIED` (at most 256 B) with nothing written. It can only add refusals. An unknown user is `ARGS_INVALID`.
- Idempotency (`writeIdempotency.js`), `create_documents` only: the key (`/^[A-Za-z0-9._:-]{1,64}$/`) is stored on every
  created document as `flags.wiretap.idem = { k, i, n, h, u, d }` (key, index, count, hash of the request, the writing
  user, the carrying document id); documents are created with client-chosen ids. A record counts only when `u` is the
  user of this client and `d` is the id of its document, so a copy of a document or a record another user planted is
  ignored (a guard against mistakes, not an authorization boundary). Complete records with the same hash replay the first
  call's rows (the replay honours `dryRun`, `actAs` and read-back); a different hash is `IDEMPOTENCY_CONFLICT` ("used by
  a different request"), and an incomplete set (a hook cancelled a document, or one was deleted since) is
  `IDEMPOTENCY_CONFLICT` saying "created k of n documents ... use a new idempotencyKey": the missing documents are never
  created behind the caller's back, the message names the remedy. The lookup reads at most `IDEMPOTENCY_SCAN_MAX` (20,000) documents of the collection and
  throws `IDEMPOTENCY_UNAVAILABLE` beyond it; calls with one class, parent and key run one after another
  (`withKeyLock`); two GM clients at once are not coordinated. Retention is 24 h by `_stats.createdTime`. The hash is
  cyrb53, non-cryptographic.
- Handle inputs (owner-approved option 1): a definition names up to four string or string-array arguments in
  `handleArgs` (`create_documents.data`, `replace_document.data`; not part of the listed definition, so it costs no
  budget). The sidecar (`server/handleInput.ts`, called by `makeRegistryToolHandler` in `server/mcp.ts`) replaces a text
  that equals `handle:<22-character id>` with the stored text BEFORE `bridge:invoke`, so resolution happens before the
  client's gate checks and the client still runs `guardWrite` on the resolved content. The handle must belong to the
  calling session (a foreign, unknown or expired handle is `HANDLE_NOT_FOUND`); the stored text must be the JSON text of
  ONE document (a `get_document` full read; anything else is `HANDLE_NOT_DOCUMENT`); each text is bounded by 100,000
  bytes and all texts together by `WRITE_DATA_MAX_BYTES` (200,000), checked by `HandleStore.read` before any text is
  returned (`HANDLE_TOO_LARGE`). Messages never carry stored text. Client scripts are unchanged.
- Delete and replace gates (owner decision): world-scope restricted settings `allowDelete` and `allowReplace`, default
  closed (`shared/gates.js`, `lang/en.json`, registered from the registry like every gate). `guardWrite` takes an
  `operation` (`delete` or `replace`) and a `dryRun` flag and reads the gate on the executing client at call time:
  `delete_documents`, the deletes of a `batch` (through `prepareDeletes`) and `replace_document`. A dry run needs no gate
  (chosen so an agent can preview what a deletion or replacement would do, and so it sees the closed gate only on the real
  call). No definition declares `gate`, because that check also stops previews and no one gate covers `batch`. A batch
  that deletes nothing needs neither gate. `tests/unit/riskGates.test.js` runs every risky script (and fails when a
  mutating script named delete, replace and so on, or `batch`, has no closed-gate denial case).
- Gate scope (third review, redone in the fifth): the gates cover every way to remove or replace embedded documents,
  not only the delete and replace tools. See "Operator spellings" below for the mechanism that now decides it. The
  paths `items` and `items.<id>` with any op stay `PATH_INVALID`; field-level `op: 'delete'` or `'replace'` of a plain
  field is an ordinary update, ungated. `replace_document` also needs `allowDelete` when the replacement drops embedded
  documents of any kind and depth (`droppedEmbedded`), and its ack, dry run included, carries `dropped`. `keepId` with an
  `_id` that exists is refused (MEASURED in M7 on 14.364: the server overwrites a stored world document, and the
  client's collection then holds the new one; it refuses a taken embedded id itself). An embedded update group is never `partial`: a dropped entry has no paths in the ack, as
  `changed: []` does for a single update.
- Operator spellings (fifth review round). Four review rounds had each found a new bypass of one class (flags
  operators, collection operators, wrapper objects, operators on nested collections, `==key` on a Setting, delta
  collections) because operator handling was text matching in about eight places. The cause: Foundry reaches one
  operator three ways (a `==` / `-=` key prefix per segment, an operator object, a serialized `__$OPERATOR$__` object),
  and each place knew one or two. Fix, one mechanism: `shared/writeKeys.js` is the only reader of the spellings
  (`isOperatorKey` is Foundry's `isDeletionKey`; `splitKey`, `keyNames`, `canonicalKey`, `hasOperatorSegment`,
  `isOperatorWrapper`); an operator exists only through the explicit `op` of an update patch; any other spelling in a
  path, patch value, create data or replace data is `PATH_OPERATOR`; gates come from the TARGET FIELD TYPE
  (`writeFields.js`: `reachesEmbedded` via `schema.getField`, `containsEmbedded`, `analyzeChanges` over the changes
  after `cleanChanges`, which runs the backend's `cleanData`), so `items.<id>.effects`, `tokens.<id>.delta` and
  `tokens.<id>.delta.items` are covered; `replace_document` counts drops by walking the schema (`walkEmbedded`), single
  embedded documents and the token delta included; a Setting is judged by the key the cleaned change leaves. Removed:
  `collectionOperations`, `rewritesFlags`, `namesReserveFlagScope`'s operator handling, `hasKeyOperator`, the local
  operator regex of `docPath.js`, `droppedBy`, the `paths` and `rewrites` fields of the guard intent and the
  `hierarchy`-based carry of the Wiretap record. MEASURED on 14.364 (e2e `records how Foundry treats every spelling of
  an operator`; table in `docs/POST_WORK_FINDINGS.md`). Tests: red first (`debug/dumps/red-m5f-*.txt`), a generated
  grid (`operatorGrid.test.js`, 2,873 cells, built from the mock schemas), `writeKeys`, `writeBackstop` and `writeFields`
  tests; mutation run `debug/dumps/mutation-m5f.txt` applied 61 mutations: 51 killed at once, 10 survived (nine exposed
  untested branches: the depth bounds, an untyped document, arrays, a cleaning failure, the single embedded document and
  plain schema fields in `walkEmbedded`, the cleaned flag scope in the guard, a Setting renamed by `op: 'replace'`; one,
  an operator inside the value of another, was first judged equivalent for plain schemas and is observable through a
  field class the walker cannot enumerate); tests were added and all 10 were re-run (`mutation-m5f-rerun.txt`): killed.
- Round 6 review fixes (M5 phase B):
  - Dotted wrapper identifier: `hasOperatorSegment` (`shared/writeKeys.js`) also returns true for a segment equal to
    `OPERATOR_IDENTIFIER`, so `flags.__$OPERATOR$__` and the like are `PATH_OPERATOR` in every consumer. MEASURED on
    14.364 (e2e operator-spelling test): a dotted wrapper erases `flags`, empties `items` and an item's `effects`; the
    plain `set` forms (`effects.<id>: null`, `effects: { <id>: null }`, an unlinked token delta merge with `items`) change
    nothing, so no further gate was added. The grid gained a `dottedWrapper` representation for the patch and data tools.
  - Cleaned changes are scanned for ownership, password and data URI keys outside operator values and for the flag scope
    through them (`scanWriteValues` option `operators: 'refuse' | 'descend' | 'skip'` replaced `allowOperators`).
  - One schema traversal (`childrenOf` in `writeFields.js`) serves `containsEmbedded` and `walkEmbedded`, covering
    `ArrayField`, `TypedObjectField` and `TypedSchemaField`; past `DEPTH_MAX` the walk throws `ARGS_INVALID` instead of
    returning (`walkSchema` removed).
  - `FLAGS_KEY` and `FLAG_SCOPE` are exported once from `shared/writeKeys.js`, `isPlainObject` once from
    `writeFields.js` (renamed from `isObjectValue`; the local copies in `writeGuard.js` and `writeReplace.js` were
    removed); the `docPath.js` `WRITE_OPS` comment names the operator objects.
  - `create_documents` with an `idempotencyKey` on a class with no `flags` field (Setting) is `ARGS_INVALID`.
  - Skills: new `wiretap-write-guard` skill (guard, operators, `writeFields.js`, `writeKeys.js`, `docPath.js`, grid);
    `wiretap-writes` absorbed the phase A write scripts; `wiretap-scripts` is 244 lines. `docs/TODO.md`, the README and
    the skills no longer say deletion has no Wiretap gate (`allowDelete` exists).
  - Tests: reds in `debug/dumps/red-m6-*.txt`; mutation run `debug/dumps/mutation-m6.txt` applied 20 mutations: 17
    killed, 3 survived (the cleaned flag scope read through operators at guard level, a typed schema as a child, a typed
    projection that ignored the type); tests were added and the three re-run (`mutation-m6-survivors.txt`): killed.
- New codes: `ACT_AS_DENIED`, `IDEMPOTENCY_CONFLICT`, `IDEMPOTENCY_UNAVAILABLE`, `HANDLE_NOT_DOCUMENT`; the sidecar also
  answers `HANDLE_NOT_FOUND` and `HANDLE_TOO_LARGE` for handle inputs. `WRITE_NOT_APPLIED` is also used by
  `replace_document` and `batch`; `GATE_DENIED` covers the `flags.wiretap` scope.
- Intermittent integration failures: `reservePort` (`tests/portPool.js`) replaced nine copies of a probe that took a
  port from the OS dynamic range; see `docs/POST_WORK_FINDINGS.md`.
- Test order: the second review round wrote red tests first too (`debug/dumps/red-m5d-*.txt`; mutation run
  `debug/dumps/mutation-m5d.txt`); the first review round wrote red tests first (`debug/dumps/red-m5c-*.txt`); the original phase B `actAs` and
  idempotency code was written before its tests, and its red evidence is the mutation run
  (`debug/dumps/mutation-m5b.txt`). The review-fix mutation run (`debug/dumps/mutation-m5c.txt`) applied 39 mutations: 37
  killed, 2 survived as equivalent mutants. `applyUpdate` building the embedded update with `_id` first cannot be observed
  through the public API, because `groupWrites` refuses an `_id` path before it is reached. The batch result match
  ignoring ids gives the same outcome, because the server confirmation after a failure reclassifies a wrongly matched
  echo.

### As-built notes: M6

**As built (2026-11-20; `open_sheet`, `close_sheet`, `roll`, `draw_table`, `execute_macro`, the Macro code gate):**

- Run with the parallel workflow (ten tasks in lanes: sheets, dice, macros), controller in the main session. `undo_last`
  was moved to M17 by the owner and is not built.
- Definition sizes (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `open_sheet` 370 B, `close_sheet` 363 B,
  `roll` 368 B, `draw_table` 358 B, `execute_macro` 488 B; 15 tools, 8,149 B in all (max 30 tools, 16,000 B). Fixture
  results: `open_sheet` with a 100-byte app id 122 B (budget 128), `close_sheet` 25 B (128), `roll` cut to its budget
  500 B (512), `draw_table` of several long results 993 B (1000), `TABLE_EMPTY` 78 B (512), `USER_OFFLINE` 214 B (512),
  `execute_macro` small value 27 B, a 12 KB value as a handle 135 B. Hard failures 0, warnings 0.
- New result budgets: `SHEET_RESULT_MAX_BYTES` 128, `ROLL_RESULT_MAX_BYTES` 512, `DRAW_RESULT_MAX_BYTES` 1000.
  `execute_macro` takes `RESULT_HARD_CAP_MAX_BYTES`; the enforcer turns a value over 8,000 B into a handle.
- e2e on the live world (MEASURED, headless, zero census after each run): `sheetTools.spec.js` 4 passed (two runs),
  `diceTools.spec.js` 6 passed (two runs), `macroTools.spec.js` 6 passed (runs 3 and 4; runs 1 and 2 each failed one
  test on a spec error: a scene created with no active scene in the world became active, fixed with `active: false`
  and a restored view; a token-only macro sees the token's synthetic actor, whose name is the token's). No product
  defect was found by the e2e runs.
- Owner decisions of 2026-11-20:
  - The sheet tools are normal `api` tools, not DOM tools, with an optional `userId`: with it the sheet opens on that
    connected user's client (who needs OBSERVER), without it on the client running the call; never broadcast. They
    stay read-only (no consent prompt: opening a sheet changes no data).
  - `close_sheet` takes `userId` too and uses a second user query, `wiretap.closeSheet`, with the same sender-is-GM
    check as `wiretap.openSheet`.
  - `draw_table` has `toChat`, default false, like `roll`.
  - `execute_macro` takes `uuid`, `actorUuid?`, `tokenUuid?` and `timeoutMs?` (1 s to 5 minutes, default 8 s).
    `timeoutMs` is one shared argument any tool can opt into by declaring it; the sidecar waits `timeoutMs` + 2 s for a
    tool that declares it (10 s otherwise). A value too large for the wire is reported as success with `value: null`,
    `tooLarge: true` and its size in bytes; the user-facing skill says this alone does not show the macro worked.
  - `allowMacroExecution` also gates writing code that later runs: a Macro `command`, a Macro `type` changed to
    `script`, an Adventure's stored `macros`, and a region behavior of type `executeScript` (in a scene, a region or an
    Adventure). Only the type rules are change-only: re-stating the `script` type of a script Macro, or the
    `executeScript` type of a behavior already of that type, is not refused. Any write that carries a Macro's
    `command` or an `executeScript` behavior's `system.source` needs the gate even when the value is unchanged: the
    guard reads the raw values and the cleaned changes, and Foundry's cleaning keeps unchanged values. Author/user
    fields, `_stats.createdTime` and folder/sort stay ungated (`docs/TODO.md`).
  - The user-facing skill limit is 70 lines (was 60).
  - Approved: per-family definition files (`sheetDefinitions.js`, `diceDefinitions.js`, `macroDefinitions.js`) so no
    two lanes write one file; six new error codes (`SHEET_UNAVAILABLE`, `SHEET_DENIED`, `USER_OFFLINE`,
    `SHEET_QUERY_FAILED`, `TABLE_EMPTY`, `MACRO_FAILED`); the `wiretap-gameplay` developer skill.
  - The plan writer's calls, approved with the plan: a token not on the viewed scene is refused; a chat macro speaks as
    the named actor; an e2e defect in risky code stops its lane; the names `actorUuid` and `tokenUuid`.
- Review: Tasks 2 (sheets), 4 (`execute_macro`) and 5 (the Macro write gate) took a buddy check with
  `wiretap-spec-reviewer` and `wiretap-code-reviewer` in place of their normal review. Its fixes: the sheet query's own
  5 s timer (an unanswered query is `SHEET_QUERY_FAILED`, not a misleading 8 s timeout); remote sheet ids bounded by
  their JSON size; `timeoutMs` and the per-call reply wait; `tooLarge` success; macro refusal and failure wording ("is
  a document of type", "did not compile; nothing ran", "threw; it may have partly run"); the region script gate and
  the change-only type rules; the guard walk skipping non-object embedded entries; stale comments; open-gate tests
  that check the write happened; one skill line each for a null chat value, a sheet opening on every tab the user has
  open and the agent's client stopping before `timeoutMs`; the exact timeout text (`limit / 1000`, not rounded).
- Task 6 had to edit three test files outside its file list, because each hard-codes the shipped tool list:
  `tests/unit/contextBudget.test.js`, `tests/unit/writeScripts.test.js`, `tests/integration/readTools.test.js`.
- Final whole-branch review (`sdd-final-reviewer`): approved, Minor findings only. Fixed: documentation that overstated
  the change-only rule, the sidecar skill's missing budgets, the chat-null and macro-result wording. The owner kept any
  write carrying code gated and picked four minors, all fixed and re-checked: a `roll` result over 512 B when trailing
  terms roll no dice (`0d6`); `draw_table` text now decodes character references; one-pass sheet id cut; test polish
  (macro budget fixtures fail with the gate closed, a macro error over 512 B in e2e, the skill description names the
  gameplay tools). After them (MEASURED): macro and sheet e2e 10 passed, zero census; `npm run check:release` clean.

### As-built notes: M21

**As built (2026-11-21; `backup_documents`, `list_backups`, `restore_backup`, `delete_backup`, the
`allowBackupAnyFolder` gate, the Backup folder setting, protocol 5 with the piece transport and the settings carrier,
recycle-bin removal):**

- Dependency: `trash` `^10.1.1` (installed 10.1.1; its `engines` field asks for Node 20 or later), a runtime
  dependency imported only by `server/backups.ts`. Node on this machine: v26.11.1 (MEASURED, `node -v`).
- Definition sizes (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `backup_documents` 800 B, `list_backups`
  378 B, `restore_backup` 730 B, `delete_backup` 369 B, `read_handle` 766 B; 19 tools, 10,426 B in all (max 30 tools,
  16,000 B).
- Transport (MEASURED, `tests/integration/backupTools.test.js`): 2,048,000 bytes in four 512,000-byte pieces took
  12.8 ms and 18.2 ms in two runs. Inferred: about 0.4 to 0.6 s per 64,000,000 bytes (the backup bound) for the
  transport alone, extrapolated linearly from those two samples.
- e2e on the live world (MEASURED, headless): `backupTools.spec.js` 7 passed in three runs (37.2 s, 36.0 s, 32.2 s);
  `gates.spec.js` 4 passed. The largest live pack, `titan-vttrpg-compendium.effects` (199 index entries), measured as
  a dry run 256 documents, 419,426 bytes, in 58 to 63 ms. Inferred: about 9 s of export per 64,000,000 bytes,
  extrapolated linearly from that rate.
- Unit suite after M21 (MEASURED, `npm test`): 123 files, 2779 passed, 2 skipped.
- Designer decisions made during the run (each the designer's call under the user's delegation, not the user's own
  choice):
  - The 800-byte definition budget wins over "every argument has a short describe"; seven arguments carry no describe
    (six names, `timeoutMs` in two tools).
  - A document whose export hits the walk bounds (50,000 nodes, 24 levels, or JSON text nested 4 deep in strings) is
    not backed up: it is counted as unreadable (`DOC_UNREADABLE`), never written cut. Also recorded in the design.
  - Re-creating a deleted document on restore keeps `create_documents` gate parity: it needs `allowOwnershipWrites`.
  - The sidecar accepts only the exact restore result shape the client sends; a backup over 10,000 documents fails
    with `BACKUP_TOO_LARGE`; restore and delete run the same folder link check as backup and list.
  - The `wiretap.backupFolder` world setting is kept in the e2e gate record, so a killed e2e run is recovered.
  - The backups unit test that writes 1,001 files has a 30 s limit (`POST_WORK_FINDINGS.md` has the entry).

### As-built notes: M18

**As built (2026-11-21; `create_pack`, `delete_pack`, the `allowPackDeletion` gate, the definition flag
`requiresUserInteraction` and the sidecar's `_meta` entry, the pack-aware e2e running list):**

- Definition sizes (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `create_pack` 500 B, `delete_pack` 404 B;
  21 tools, 11,330 B in all (max 30 tools, 16,000 B). The fixtures `create_pack` dry run with a 64-character name and a
  cut label and `delete_pack` dry run with the largest count and a long label each measure 256 B of 256 B.
- e2e on the live world (MEASURED, headless, 14.364): `tests/e2e/packTools.spec.js` 6 passed: the listing (only
  `delete_pack` carries the meta entry), a `create_pack` dry run and a denied real run with the gate closed, a real
  create with refusals that raise no GM-screen error, a `delete_pack` dry run with the document count, and the denied,
  refused and real delete.
- `compendiumConfiguration` (MEASURED in that run): a deleted pack's key stays in the core world setting as
  `{"folder":null,"locked":false}`; Foundry does not prune it, and the product's `delete_pack` leaves it too
  (`POST_WORK_FINDINGS.md` has the entry).
- The e2e running list cleans its own pack keys (`0f7a306`, `tests/e2e/registryCore.js`): the teardown removes the
  `compendiumConfiguration` key of each recorded e2e pack it deletes or finds already gone, the sweep the key of each
  pack it deletes, and neither touches any other key; the census reports a stale `world.wiretap-e2e-*` key whose pack
  is gone. Two stale keys left by this milestone's own earlier e2e runs were removed once from the live world (42 to
  40 keys, every other key unchanged). The malformed `create_pack` dry runs and the system-pack and missing-pack
  `delete_pack` dry runs are sent with their gate closed.
- Unit suite after M18 (MEASURED, `npm test` at `783286d`): 129 files, 2876 passed, 2 skipped; at `0f7a306`: 129
  files, 2880 passed, 2 skipped, and `tests/e2e/packTools.spec.js` 6 passed.
- `skills/wiretap/SKILL.md` is 74 lines; its cap in `tests/unit/shippedSkill.test.js` is 75 (the owner ruled such
  limits are the agent's to settle).
- `create_pack` refuses a name equal to an existing pack id's name ignoring case and names that pack id, because the
  server stores a pack in `packs/<name>` and Windows folder names ignore case (`CLOSED_BUGS.md` has the entry).
- `tests/integration/userInteractionMeta.test.js` covers a hostile client that registers its own `_meta` and
  `annotations` (the listing holds only the sidecar's one meta key and `readOnlyHint` from `mutates`) and a flag off,
  on, off sequence with a `tools/list_changed` each time.
- Designer decisions made during the run (each the designer's call under the user's delegation, not the user's own
  choice):
  - Gate before checks, on a real run only: a real run checks its gate first and a closed gate reveals nothing about
    packs; a dry run skips the gate. Rejected: checks first, which would let an agent learn `PACK_LOCKED` before
    `GATE_DENIED`.
  - `delete_pack` refuses a locked pack with `PACK_LOCKED` instead of unlocking and deleting; `PLAN.md` M18 was edited
    to say so. Owner attention: this changes the M18 decision text.
  - The not-found code is `PACK_NOT_FOUND` (the design's word), while `restore_backup` uses `PACK_GONE` for a pack
    that no longer exists; the two codes name the same condition on two tools. Owner attention.
  - Bounds on untrusted input in the schema: `label` 1 to 128 characters, `name` 1 to 64, `id` 1 to 128; `type` is
    unbounded in the schema and checked against the ten Foundry pack types in the handler (an enum would cost about
    150 B of the 800 B definition). A pack name becomes a folder name, so an unbounded name could make the Foundry
    server fail with a GM-screen error.
  - A label that slugs to nothing, with no `name`, is `ARGS_INVALID` ("give a name"), because Foundry would pick
    `<type>-<randomID>`, which a dry run could not report.
  - A derived name over 64 characters is `ARGS_INVALID`, the same bound as an explicit `name`.
  - The handler uses `label.slugify({ strict: true })` (Foundry's own slug, the server's default) and holds its own
    copies of Foundry's name pattern and reserved-name pattern, cited to `common/packages/base-package.mjs`, because
    no public validator is exposed to modules.
  - The ack label is cut with `truncateUtf8` until the whole row is at most 256 B; `id`, `type` and `documents` are
    never cut.
  - The carrier is a boolean (`requiresUserInteraction`), not a free `_meta` object, so no client can attach other MCP
    metadata; the sidecar builds the one `_meta` entry itself. The forced name list is
    `USER_INTERACTION_TOOLS = ['delete_pack']` in `shared/scripts.js`.
  - No `isGM` check in the handlers: the bridge runs scripts only on GM clients, so a non-GM call cannot arrive.
  - The e2e running list records a pack as `{ documentName: 'Compendium', id: 'world.<name>', uuid:
    'Compendium.world.<name>' }`; `Compendium` is the last type in the deletion order (documents inside a pack go with
    it).
  - A new skill `wiretap-packs` holds the pack scripts; the carrier is described in `wiretap-mcp-sessions`, the gate in
    `wiretap-write-guard` and `wiretap-sidecar`.

### As-built notes: M15a

**As built (2026-11-22; `fromUuids` on `create_documents` with `writeCopy.js`, the content `version` and `ifChanged`
on `get_document` with `contentHash.js`, the copy, actor-build and change-only recipes of the user-facing skill):**

- Definition sizes (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `create_documents` 794 B listed (description
  111 characters; it listed 740 B before `fromUuids`, not the 640 B the design stated, and the design's 159-character
  description measured 842 B, over the 800 B limit, so the description was shortened and every bound kept),
  `get_document` 720 B (682 B before `ifChanged`); 21 tools, 11,393 B in all (max 30 tools, 16,000 B); hard failures 0.
  Fixtures: compact view with 40 tuples 1,981 B of 2,000 B, unchanged ack 18 B, ten-path slice 422 B, 50-document
  `create_documents` ack 3,541 B of 4,000 B.
- Integration (MEASURED, `tests/integration/copyTools.test.js`): the largest MCP message the SDK client received during
  the 100 KB copy was 178 B; the actor recipe took exactly two `tools/call` requests.
- e2e on the live world (MEASURED, headless, 14.364): `tests/e2e/readTools.spec.js` 6 passed (52.5 s); the parent's
  `_stats.modifiedTime` moved for none of an embedded update, create and delete, and the `version` changed for all
  three. `tests/e2e/copyTools.spec.js` 2 passed in each of three runs (1.0 min with the e2e build, 32.0 s, 33.2 s): a
  two-item embedded copy acked in 245 B (bound 4,000 B) with rows in `fromUuids` order; embedded copies, a plain GM
  create and a world copy of a pack Item all stored `{ default: 0, <GM id>: 3 }`; the world copy stored `folder: null`,
  `sort: 0` and `_stats.compendiumSource` equal to the pack document's uuid. Census 0 after each run is INFERRED from
  the exit code (the global teardown fails the run on a non-empty census); gates restored after each run.
  `tests/e2e/writeTools.spec.js` ran after `batch` began sending client-chosen ids: 25 passed (3.0 min); after the
  final-review fixes, which add the batch row-order assertion (interleaved Actor, embedded Item, world Item and Actor
  creates; row i names entry i and its uuid stores that name), 25 passed (2.1 min), census 0 (inferred from the exit
  code) and gates restored.
- `skills/wiretap/SKILL.md` is 82 lines; its cap in `tests/unit/shippedSkill.test.js` is 82 (raised from 75 to fit the
  recipes; the limit is agent-set).
- Unit test limits raised with a measured reason in each comment: `tests/unit/backups.test.js` "stops reading headers
  after 1000" 30 s to 60 s (11 to 31 s in full runs), `tests/unit/exportBackup.test.js` "refuses more than 10000
  documents and more than 64000000 bytes" to 15 s (up to 5.1 s in a full run); `contextBudget.test.js`'s
  all-fixtures test has 10 s. After the owner freed a filling disk, one verbose full run measured the header test at
  18,676 ms and the export test at 3,315 ms.
- Bugs found and fixed in M15a (each in `CLOSED_BUGS.md`): the stale `ifModifiedSince` read; an Adventure with an empty
  `macros` set refused without `allowMacroExecution`; `create_documents` rows out of input order; `batch` created rows
  out of entry order; the copy header's wrong ownership text; a keyed `keepId` retry refused as an overwrite; the
  `contextBudget.test.js`, `searchDocuments.test.js` and `SuperviseServer.test.js` full-run timeouts (the last fixed
  in `a6031c8`). None is open.
- Decisions (the owner's own rulings are marked; the rest are designer's or controller's calls):
  - One builder for every target kind (world, pack, embedded): `toCompendium(null, ...)`, then every `ownership`,
    `_id` (unless `keepId`), `sort` and `folder` deleted. Rejected: `fromCompendium`, which keeps `folder`, re-adds a
    top-level `ownership` and exists on world collections only.
  - `ownership` is removed from copies entirely, at every depth and for Adventure content entries too, so a copy needs
    no `allowOwnershipWrites`; the stored copy still gets the creating user as OWNER, as any create does, because the
    server's `_preCreate` adds the creator (`dist/database/backend/server-document.mjs`). Rejected: refusing Adventure
    copies whose content carries ownership.
  - The version is 14 lowercase hex digits (`hashText`, the form `requestHash` already returned); `ifChanged` is
    bounded to 32 characters; the helpers live in `src/bridge/scripts/contentHash.js`.
  - The version hashes the export the read returns: the prepared export for `derived: true` (owner's ruling, "Hash what
    is returned"). Rejected: hashing stored data only, which says "unchanged" after a derived value changes through
    another document.
  - `idempotencyKey` hashes `{ fromUuids }` in place of `data`, so a retry after a source edit replays; a retry after
    the source was deleted is `DOC_NOT_FOUND`, not a replay.
  - `fromUuids` items are bounded to 256 characters and the array to 1 to 50.
  - Copies have no 200,000 B per-call byte bound; the 50-uuid cap is their bound (owner's ruling 2026-11-22, "Write it
    down only").
  - A keyed retry rebuilds the copies and judges them before the replay lookup, the same order as `data` (owner's
    ruling 2026-11-22, "Write it down only").
  - An Adventure whose `macros` list is empty needs no macro gate (owner's ruling 2026-11-22, "Empty list passes");
    a deletion of the set and a dotted path into it stay gated.
  - Create rows follow input order: `runCreate` sends every document with a client-chosen id under `keepId: true` and
    matches the answer by id (owner's ruling 2026-11-22, "Keep the fix"). Rejected: creating one document at a time,
    or dropping the order promise.
  - `batch` created rows follow entry order (option B): ids under `keepId` per group, rows put back in flat entry order
    (owner confirmed 2026-11-25). Rejected: order within each group only, and one create operation per entry.
  - With `keepId`, `refuseTakenIds` runs after the key lookup, so a keyed retry replays; a call with no matching
    record still meets it before any write.
  - The user-facing skill's line cap was raised from 75 to 82 rather than rewording other bullets (owner confirmed
    2026-11-25).
  - The fake GM client of the integration harness may answer asynchronously, so a test can run the real handlers.
  - The backups 1,000-header test limit (60 s) and the exportBackup 10,000-document test limit (15 s) were raised with
    measured reasons after the owner fixed a filling disk.
  - Task 1 (version) and its e2e were separate commits, because the e2e needs a live Foundry and a second agent type.

### As-built notes: M7

**As built (2026-11-23 to 2026-11-25; the plugin route of the script validator and both registries, the public
plugin API, the module and declared gates of a plugin tool, no tool cap, the removal of the GM-choice limits and a
notice at every silent cut):**

- Owner decisions during the run (from the conversation; the design records them): no tool cap for anyone; per-tool
  guidelines warn for plugins and refuse Wiretap's own tools; discovery by descriptions plus an optional guide skill;
  plugin names refused over 50 characters; schema reuse counted each time it appears, refused past about 60,000
  expanded nodes, and depth 32 kept as protection; the push bound leaves out the largest plugin tools first with one
  console line each; no limits on the GM's choices (survey and remove artificial limits, at most warn); shipped names
  refuse `__`; module ids are Foundry's full set; the plugin API gets its own short-name errors and refuses a doubled
  prefix; per-call limits removed with protections kept; session and endpoint counts removed, scrollback a GM setting;
  reply budgets kept; a warning at every silent cut; the 837-byte backup note bound kept; pack and document id length
  caps lifted; the 1,000-item cap lifted for the read and write lists; the 64 MB handle-input total; font size 8 to 32
  kept; `MCP_CONNECTIONS_MAX` 128 kept with a throttled drop line; the compact view's `cut` only for real loss.
- Controller decisions: the image count and image side refusals were removed for every tool, at the owner's word
  (2026-11-25): a result with more than one image, or an image past 1280 px longest side, passes and the sidecar logs
  one warning line for each; plugin results still carry no image; the
  compact view keeps `cut` at the depth bound (an unentered object may hold leaves); the e2e fixture task ran in the
  main tree, because Foundry loads `Data/modules/wiretap`; the new plugin-tool skill goes into the
  `wiretap@personal-skills` plugin with no `paths:` (the owner moved the skills there on 2026-11-25).
- Suite (MEASURED by the controller with `npm test` on `m7` after the last merge, `3ecb865`): 141 test files, 3197
  passed, 2 skipped; `npm run typecheck` and `npm run eslint` clean. Earlier wave ends: 133 files, 3017 passed
  (`a4477d0`); 135 files, 3058 passed (`e958235`); 139 files, 3130 passed (`4efa8f9`); 140 files, 3157 passed
  (`5b85fa1`); 141 files, 3193 passed (`29007fe`); 2 skipped in each.
- e2e (MEASURED, headless): `tests/e2e/pluginTools.spec.js` with the fixture module `wiretap-e2e-plugin`, 9 passed;
  the world's module configuration restored (no prior record); `npm run check:release` 0 afterwards. No full e2e run
  was made during M7.
- Definition sizes (MEASURED, `npx tsx tests/measure/measureContext.mjs` on 2026-11-25): 21 tools, 10,918 B; the
  example plugin's `create_spell` lists 797 B of the 800 B guideline (its own comment).
- `keepId` with a taken id (MEASURED on 14.364, two runs): a world document is overwritten by the server, and the
  client's collection holds the new document after the call and after a reload; an embedded document is refused by
  the server ("The _id [..] already exists within the parent collection"). The `keepId` refusal text no longer claims
  an overwrite (`5cf67e7`).
- The `tools/list_changed` debounce scheduled a negative delay (fixed in `b07e7b8`; see `CLOSED_BUGS.md`).
- Two test families failed only in full runs: duration bounds in the schema scale tests (removed, with a scan test
  `tests/unit/noWallClockBounds.test.js`, `950b5db`) and tests that still asserted a removed bound (`writeUpdate`
  and `readTools`, caught by the wave-end full suite and fixed in `cee7838` and `5b85fa1`).
- Final review: one whole-branch review in three parts (product code, tests, docs; the diff was about 1.2 MB). Its
  Important findings were warning lines that untrusted input can cause written without a throttle (session count,
  endpoint count, `read_handle` paths, skipped registry tools, backup guidelines, dropped result fields), the guide not
  saying where a plugin adds its hook listener, and this file's stale M7 status. All were fixed (`0fcb66a`, `9eac937`,
  `126ddaf`, `2cc921a`, `cabb459`), with Minor fixes to test texts, wraps and the e2e gate start state; one re-check
  found every taken finding resolved.
- Final suite (MEASURED by the controller, `npx vitest run` on `126ddaf`): 141 test files, 3205 passed, 2 skipped;
  `npm run typecheck` and `npm run eslint` exit 0. The plugin e2e spec passed again after the gate start-state change,
  and `npm run check:release` exited 0 (MEASURED by the builder).

### As-built notes: M20

**As built (2026-11-26 to 2026-11-27; `registerSkill`, the skills in the registry push, the sidecar check, the
skill folder and `--add-dir`, `read_skill`, power detection and the GM's decisions, the review window):**

- Task 1 (MEASURED with Claude Code 2.1.332 on Windows 11,
  [`experiments/2026-11-26-m20-add-dir-results.md`](experiments/2026-11-26-m20-add-dir-results.md)): a skill under
  `.claude/skills/` of an `--add-dir` folder loads at launch, and additions, changes and removals are picked up in
  the running session without a restart (a new folder can take some seconds to appear, not measured). An agent edit
  inside the folder was made with no permission prompt (check (e); the session's permission mode was not recorded).
- Owner rulings in the plan (2026-11-26): a risky add-on skill is held, not refused, until the GM allows that exact
  version, and Block keeps it held; `@` file references are a stated README limit, with no rule built;
  `registerSkill` returns a Promise that never rejects; the skill folder exists only in the sidecar's `full` mode
  with an MCP port above 0. Later rulings (2026-11-27): agent edits in the skill folder are a stated README limit, a
  folder watcher only an optional later feature (`TODO.md`); a removed or held skill folder is recycled whole, links
  inside included; a skill folder that is itself a link is left and logged (README limit); a second `name` or
  `description` header is refused; risky-skill lines split at every line break; one shared skill-name length limit;
  a gentler reason for a description that only mentions hooks; a colliding `__` name is a stated limit (the second is
  refused); unwanted skill paths move at once to a holding folder recycled in the background; the folder is not
  emptied when the GM disconnects or before a reconnecting GM's first registry push; the `wiretap.registerTools`
  hook's registrations go to the sidecar in one push.
- Definition size (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `read_skill` lists 484 B (about 242
  tokens by the bytes / 2 estimate), its no-argument fixture result 429 B; 22 tools, 11,402 B of definitions.
- e2e (MEASURED, headless, at `a60099d`): `npx playwright test` 93 passed, 1 skipped;
  `npx playwright test tests/e2e/addonSkills.spec.js tests/e2e/pluginTools.spec.js` 4 passed in each of 3 runs; the
  same two specs under an 82% CPU load from a looping `npx vitest run` 3 passed, 1 failed (`OPEN_BUGS.md`).
- Suite: `npm test` on the merged tree (MEASURED by the controller): 152 files, 3384 passed, 3 skipped, 1 failed (the
  hostile-registries session test, `OPEN_BUGS.md`). At the docs commit (MEASURED, `npm test`): 152 files, 3385
  passed, 3 skipped, 0 failed; `npm run typecheck` and `npm run eslint` exit 0.

### As-built notes: M16

**As built (2026-11-29; the store `server/agentScripts.ts`, the tools `save_script` and `disable_script` and the
saved-tool call route in `server/agentScriptTools.ts`, the merge of the saved tools into the registry sync of
`server/mcp.ts`, the op `runAgentScript`, the client runner `src/bridge/scripts/agentScript.js`, the running count
`createCallTool` shares with it):**

- Store: `.wiretap/agent-scripts.json`, `{ version: 1, entries }`, written whole with mode 0o600; a save appends the
  next version and disables the older ones, a disable sets `enabled: false`, nothing removes an entry or the file. Caps
  8,000 UTF-8 bytes of code and 1,000,000 bytes of file. An unusable file lists nothing, refuses saves and disables and
  is never rewritten; a write over a file that changed on disk since the load is refused.
- Tools: `save_script` is judged on the `allowAgentScripts` gate the routed endpoint reported and listed with
  `_meta["anthropic/requiresUserInteraction"]: true`; `disable_script` is ungated; both ack within 256 bytes with no
  code or hash. A saved tool is listed in every session whose endpoint can run its `requires`, whatever the gates say,
  and a call sends the enabled version's code, hash and definition to the GM client, which checks the gate and the hash,
  compiles the code and runs it through `callTool`.
- Decisions of the plan, one line each:
  1. Names: op `runAgentScript`; wire codes `AGENT_SCRIPT_HASH_MISMATCH`, `AGENT_SCRIPT_INVALID`; store codes
     `AGENT_SCRIPTS_UNUSABLE`, `AGENT_SCRIPTS_FULL`, `AGENT_SCRIPT_TOO_LARGE`, `AGENT_SCRIPT_NOT_FOUND`,
     `AGENT_SCRIPTS_WRITE_FAILED`; a disabled or replaced version is `TOOL_GONE`; `PROTOCOL_VERSION` stays 5.
  2. Caps in bytes of 1,000 per KB: 8,000 bytes of code, 1,000,000 bytes of file (about 120 full-size versions).
  3. The file cap refuses saves only; a disable is never refused for size.
  4. A stored integer `version` is listed as `'<version>.0.0'`; an absent `budgetBytes` is the default 8,000; the
     change signature is `JSON.stringify(['agent', name, '<version>.0.0', sha256])`.
  5. `disable_script` takes the short name, as `save_script` does.
  6. `InvokeOptions` gains `dom`, so a `dom` saved script routes and lists as a registry `dom` script; the sidecar
     judges `allowAgentScripts` on a save only, the executing client on a run.
  7. `createCallTool` takes a `slots` counter shared with the saved-script op, so the limit of 8 counts both.
  8. Code that does not compile is answered with a fixed `AGENT_SCRIPT_INVALID` text that never quotes the code; a
     run-time error keeps the `OP_FAILED` path of every script.
  9. Every test helper that starts an MCP server with a GM passes a `scratchRoot` store root under `test/tmp/`.
  10. `WIRETAP_INSTRUCTIONS` is rewritten, since not every tool but the backup tools and the guide reader is a client
      script any more.
  11. `skills/wiretap/SKILL.md` gains a bullet and its line cap rises by the lines it adds (86).
  12. The `agent__` prefix is reserved for saved scripts (owner decision after the build): the shared definition check
      refuses a plugin tool whose full name starts with `AGENT_PREFIX`, on the client registry and in the sidecar's
      registry sanitizing, so a plugin tool can never take a saved tool's name.
  13. The e2e gate sidecar passes a new scratch store root per launch.
- Controller rulings during the build: an enabled entry carrying `handleArgs` or `requiresUserInteraction` is left
  unlisted with one log line; a save over a store file that changed on disk is refused (two stores on one module root
  never erase each other's entries); the full-mode e2e sidecar runs on a scratch store like the gate sidecar (owner
  decision after the build: `startSidecar` runs `tests/e2e/fullSidecar.mjs`, the shipping entry's composition with a
  `scratchRoot` store root, and `tests/unit/e2eSidecarStore.test.js` fails on a launcher without one); a run-time
  engine message of saved code passes through as for any script, since it can name an identifier of the code but never
  returns the stored code.
- Definition sizes (MEASURED, `npx tsx tests/measure/measureContext.mjs`): `save_script` lists 795 B (description 154
  characters), `disable_script` 396 B (description 126 characters); the save ack fixture 52 B and the disable ack 53 B
  (budget 256 B); 24 tools, 12,593 B of definitions.
- Test files added: `tests/unit/agentScripts.test.js`, `tests/unit/agentScriptTools.test.js`,
  `tests/unit/agentScript.test.js`, `tests/integration/agentScripts.test.js`, `tests/e2e/agentScripts.spec.js`.
- Reviews: Tasks 2 to 5 had a buddy check (`wiretap:wiretap-spec-reviewer` and `wiretap:wiretap-code-reviewer`). Task
  2: 1 Important and 9 Minor findings fixed in 2 rounds; Task 3: 3 Minor fixed in 1 round; Task 4: 1 Important settled
  by the store-root ruling and 2 Minor fixed in 1 round; Task 5: 1 Important settled by the run-time message ruling
  and 3 Minor test fixes in 2 rounds. Tasks 1, 6 and 7 had the ordinary review: Task 1 clean (one Minor routed to
  Tasks 2 and 3), Task 6 4 Minor test fixes, Task 7 3 Minor e2e wording notes left for the final review.
- Suite (MEASURED, `npm test` at `9f889d6`): 156 files, 3477 passed, 3 skipped, 0 failed.
- e2e (MEASURED, headless): `npx playwright test tests/e2e/agentScripts.spec.js` 1 passed;
  `npx playwright test tests/e2e/gates.spec.js tests/e2e/pluginTools.spec.js` 5 passed.

### As-built notes: M22

**As built (2026-12-03; `shared/writePermissions.js`, `src/settings/writePermissions.js`, `src/bridge/approvals/`,
`src/apps/WriteApprovalApp.js`, `src/components/WriteApproval.svelte`, `src/bridge/replyHold.js`,
`src/bridge/scripts/{callDeadline,imageResult}.js`, `server/resultContent.ts`):**

- Six GM world settings (world, maps, compendiums, each for changes and for deletes; Always allow, Ask, Always deny;
  default Ask) replace the gates `allowDelete`, `allowReplace` and `allowCompendiumWrites`, which are removed with no
  alias. `create_pack` needs no gate. `guardWrite` judges the permissions: an Always deny is `GATE_DENIED` naming the
  setting; an Ask adds a need to the call's need list.
- `approveWrite` plans, asks the GM once per call for the needs not yet approved, plans again, and refuses with
  `APPROVAL_STALE` when the targets changed. `APPROVAL_DENIED` covers Deny, a closed window, 120 s without an answer, a
  cancelled call and a dropped socket. "Approve for this turn" lasts 300,000 ms and is kept per MCP connection key in
  GM-client memory. A `dryRun` never asks; the backup restore's dry run prepares as a real run on purpose, so it meets
  Always deny and never asks.
- `reason` (at most 500 characters) on `update_documents`, `delete_documents`, `replace_document`, `batch` and
  `restore_backup`; `create_documents` has none. Every definition stays within 800 B.
- Bridge protocol 6: the sidecar makes a 22-character connection key per MCP session and sends it on `bridge:invoke`;
  the client sends `bridge:replyWait` while it waits for the GM (30,000 ms asked, renewed every 10,000 ms); the sidecar
  sends `bridge:cancel` when the MCP call is aborted or its reply wait runs out, never sends a call whose MCP request
  is already cancelled, and stops a restore's pieces at a cancel; a socket disconnect aborts that socket's invocations.
  The call time limit stops while the GM is asked.
- Image results: a script returns `images(result, [{ data, mimeType }])`; the client accepts PNG only, plain base64 of
  at most 1,000,000 characters each, and the result with its images within 900,000 bytes (`IMAGE_LIMIT`); the sidecar
  checks the count and side with the existing `checkImages` and returns image items. The example plugin gained
  `spell_card`.
- Suite (MEASURED, `npm test`): 176 files, 3634 passed, 3 skipped, 0 failed; `npm run eslint` and
  `npm run typecheck` print no findings.
- e2e (MEASURED, headless, run by the dispatcher): `writeTools`, `backupTools`, `gates`, `packTools`, `copyTools` and
  `macroTools` 50 passed; `writeApproval` and `pluginTools` 9 passed. `writeApproval.spec.js` covers Approve this
  request with the reason shown, Deny, a closed window, a turn grant for one MCP session and not another, a scene wall
  delete listed under Maps once (denied, nothing deleted), a wall delete on a viewed scene approved once (the canvas
  draw waited on under the owner's canvas-draw exemption, the render loop paused while the window is answered), a
  bulk scene delete approved once, and Always deny. The 120 s timeout and a stale target are unit-tested only.
- e2e (MEASURED, 2026-12-03, headless, alone on the machine): `writeApproval` 8 passed in three runs in a row; full
  `npx playwright test` 103 passed, 1 skipped (the opt-in key-field measure); `npm test` 176 files, 3649 passed,
  3 skipped.
- The guide skill's line cap left four facts out of `skills/wiretap/SKILL.md` (a restore dry run checks the real gates
  and permissions and writes nothing; embedded documents below the first level get default ownership on restore;
  `delete_pack` deletes for good; its dry run lists the document count). They now live in
  `skills/wiretap/reference.md`, shipped as the skill's second file (`SHIPPED_SKILL_FILES`); `SKILL.md` stays at 86
  lines with one line pointing to it.

### As-built notes: M9

**As built (2026-12-04; `server/agentFile.ts`, `server/agentBrowser.ts`, `server/agentRunner.ts`,
`server/approvalElicit.ts`, `server/serverMode.ts`, `shared/approvalAsk.js`, `src/bridge/approvals/sidecarApproval.js`,
`src/bridge/approvals/approvalService.js`, `src/bridge/TerminalConnection.svelte.js`):** M8 (agent users and
credentials) and M9 (headless agent runner) were merged into one milestone by the approved design; the old M8 settings
form, `bridge:credentials` push and env-var credential file were not built.

- Protocol 7: `bridge:approvalAsk` `{ requestId, connection, rows, reason }` → `{ answer, cause? }`. The sidecar
  accepts it only from a registered agent endpoint, for a call it sent to that socket and has not answered, with the
  call's connection key; anything else is acked `deny` with cause `cancelled`. It asks the session that made the call
  with a form elicitation related to the call's request (message at most 2,000 bytes, choices "Approve this request",
  "Approve for this turn", "Deny"), ends the question when the call settles or is cancelled, and refuses a session
  without form elicitation at once (cause `unsupported`; the client's `APPROVAL_DENIED` text names the permission
  settings, at most 256 bytes). An agent client (`endpointKind` `agent`) asks through the sidecar with one queue per
  connection key; a human tab keeps its window queue.
- `npm run server:start -- --agent` (also with `--mcp-only`) reads `.wiretap/agent.json` and runs one headless
  browser (`browserPath`, else Chrome, else Edge; 1920x1080; `core.noCanvas`, `wiretap.endpointKind` and
  `wiretap.serverUrl` set in localStorage before any page script). The login waits up to 60 s
  (`GAME_READY_WAIT_MS`) for the join page's user list and for `/game` to reach `game.ready`. The runner logs lines
  prefixed `Wiretap agent | `, is ready only once the registry holds its agent endpoint (30 s identify wait), backs off
  1 s doubling to 60 s (reset after 5 minutes ready), and retries at 60 s after a wrong password, an unknown user or an
  identify refusal. `dispose()` stops the runner before the bridge and servers close.
- The Foundry client connects to the sidecar over WebSocket only (`transports: ['websocket']`). A GM tab closed before
  its long-polling connection upgraded stayed a human endpoint for about 45 s (the ping timeout); found by the e2e work
  of this milestone, fixed in `64c7581` and moved to `CLOSED_BUGS.md`.
- Tests (MEASURED, `npm test` on `7330e35`): 193 files, 3843 passed, 3 skipped; `npm run typecheck` clean.
  E2E (MEASURED, headless): `agentRunner.spec.js` 3 passed (the agent serves `create_documents` with no human tab
  open; an update set to Ask is asked through the MCP client and writes after "Approve this request"; an Ask is
  refused at once for a client without elicitation), with the GM pages closed and their human endpoints dropped;
  `agentRestart.spec.js` passed (Foundry restarted through the e2e launcher, the agent ready again without a human);
  full `npx playwright test` at `db95cdc`: 107 passed, 1 skipped.
- Idle cost (MEASURED once, 2026-12-04): Chrome 158, median working set 594.9 MB, median CPU 12.3 % of one core;
  method in `experiments/2026-10-m0-results.md`, "M9 agent runner idle cost" under E3. Above the M0 E3 headless-shell
  medians (438.7 MB, 18.2 % CPU) in memory and below them in CPU; the two runs used different browser builds.
- Reviews: buddy checks on Tasks 2 to 6, 8 to 11; spec and code reviews on Tasks 1, 7, 12 and 13. Fix rounds per task:
  Task 3, 6, 8, 11 and 13 one each; Tasks 9, 10 and 12 two each (Task 12's first round was the GM-tab drop fix); the
  rest none. Findings fixed included: an aborted question reported as `timeout` instead of `cancelled`; a turn grant
  stored after the queue had sent the next question; `foundryUrl: null` accepted; the login reading the user list
  before Foundry drew it; an identify refusal arriving during the login dropped.
- Rulings recorded during the run: the SDK reads an empty `elicitation: {}` capability as form support, so
  `elicitInput` is used as planned; the MCP SDK 1.29 ignores a cancel notice for request id 0, so the cancel test
  asserts the notice the sidecar sends (`POST_WORK_FINDINGS.md`); the GM-tab drop bug was fixed inside M9 because it
  defeats the screen-space goal; WebSocket-only was accepted for the loopback sidecar; the restart e2e runs only when
  the :30000 Foundry was started by the same run.
- A user below Assistant GM is named right after the login (`<user> is not an Assistant GM or Gamemaster; Wiretap
  connects only GM clients`) and backed off 60 s like a wrong password (design §6.3, final-review fix).
- Open owner questions from the reviews: whether to keep
  `requestSignal`'s guard for an `extra` that production always passes; whether untyped locals in test bodies stay the
  suite convention.
- Owner check (manual, once): whether a real Claude Code CLI session shows the question is not yet run (Unverified).
- The join-page stall after the agent specs (2 of 2 full runs at `473f000`) was measured and fixed: the teardown
  deleted the agent user while its Chrome was still ending, and Foundry's join page throws for an active id with no
  User; `stopSidecar` now waits in Node until the sidecar's processes have ended, and the agent specs check in the page
  (at most 1000 ms) that Foundry logged the agent user out before deleting it (`CLOSED_BUGS.md`). Two full e2e runs in
  a row then passed (107 passed, 1 skipped each).
- Self-connect fix (`ce795b1`, `7965798`, `06416de`): `isPortInUse` in the e2e supervisor read a probe connected to
  itself (a TCP simultaneous self-connect while nothing listened) as a running server, so `SuperviseServer.test.js`
  "stop() kills the spawned server" failed once in a full `npm test`; a self-connected probe now counts as a free port,
  and a test forces the self-connect (`CLOSED_BUGS.md`).
- Final review (whole branch, `ac9d887..6e1f090`): no Critical; one Important (an agent user below Assistant GM looped
  on a vague cause); Minors. One fix wave (`5fcd235`, `3acbcf0`, `c83034e`, `a5c5a08`): such a user is named after
  the login and retried at 60 s; the approval deny texts and the shipped skill's approval lines name who was asked on
  each route (the GM's window or the person in the MCP client); the agent session's context close listener was
  dropped; three long lines wrapped. A scoped re-check of the wave left four Minors, fixed in the closing step
  (`e519b84`, `585b523`, `cfd3116`, `392ddb5`): the `APPROVAL_STALE` text names who was asked, one queue object
  split, the PLAN and README retry lists name a user below Assistant GM, and the write and approval comments state
  both approval routes.
- Review rounds after Task 13: Task 14 one fix round; Task 15b three rounds and a drift check, then one bounded edit
  (its round-3 Minor declined); Task 15c one fix round; the final review one fix wave and one closing round.
- Final-review items not fixed, by ruling: the empty-password check and the `close()` catch stay; four inferred
  findings went to `POST_WORK_FINDINGS.md` (the runner staying ready while its endpoint is gone, the 30 s wait on a
  disabled join option, playwright-core's profile removal, a browser left by a hard kill); four deferrals went to
  `TODO.md` (refusal matched by socket, `APPROVAL_ASK_CAUSES`, `resolveWatchPid`, the owner ruling on sweeping
  unrecorded prefixed Assistants). `OPEN_BUGS.md` holds none.
- Closing tests (MEASURED, `npm test` on `392ddb5` code): 195 files, 3866 passed, 3 skipped; `npm run typecheck`,
  `npm run eslint` and `npm run stylelint` clean; `npm run build` and `npm run check:release` pass. The fix wave's
  `agentRunner.spec.js` and `writeApproval.spec.js` run at `a5c5a08`: 11 passed; no e2e ran in the closing step.

## Decision provenance (moved from PLAN.md section 3)

| # | Source |
|---|---|
| D1 | DECIDED: User 2026-10-10; MEASURED (coord.) M0 E2 (`docs/experiments/2026-10-m0-results.md`) |
| D2 | DECIDED: User; MEASURED (coord.) M0 E3: shell/noCanvas median ready 1.8 s, 438.7 MB working set, 18.2 % of one core idle; full build 2.9 s, 547.3 MB, 42.1 %; shell with a drawn canvas 608 % idle |
| D3 | DECIDED (premise confirmed: P1 PASS): User; READ `foundry/dist/database/documents/user.mjs`; MEASURED (coord.) M0 P1: no password, hash or salt client-visible for any role on any path |
| D4 | DECIDED (per M0 evidence): MEASURED (coord.) M0 E1, E4; READ `users.mjs:70-96`, `common/documents/user.mjs:124` |
| D5 | DECIDED: User 2026-10-11 |
| D6 | DECIDED: User |
| D7 | DECIDED: User |
| D8 | DECIDED (gate list in §4.6; the three proposed additions are DECIDED, see §4.6): User |
| D9 | DECIDED: User |
| D10 | DECIDED: User; MEASURED (coord.) (claude 2.1.296): `.` rewritten to `_`; `__`, `-`, 110-char names work |
| D11 | DECIDED: User 2026-10-11; MEASURED (coord.) (claude 2.1.296): stateless lists tools once; stateful list_changed honoured; sampling `-32601` |
| D12 | DECIDED: User 2026-10-11 |
| D12a | DECIDED (user accepted the recommendation, 2026-10-11): §9 C1 |
| D13 | DECIDED: User; READ `client-document.mjs:1065` |
| D14 | DECIDED (incl. `keepId`): User 2026-10-11; READ `client-document.mjs:928-944,1113-1134` |
| D15 | DECIDED: User; READ: no JSON-Schema export in `common/data/fields.mjs`; MEASURED (coord.) M0 E8 |
| D16 | DECIDED: User 2026-10-11; READ `.claude/claude.md:25` |
| D17 | DECIDED: User 2026-10-10 |
| D18 | DECIDED: User 2026-10-11; MEASURED (coord.) §2.1 R1–R6 |
| D19 | DECIDED: User 2026-12-19 (dispatcher mode, chosen per session in the address); first DEFERRED by the user 2026-10-11 |
| D20 | DECIDED (adoption); the value changes of revision 3 DECIDED (accepted 2026-10-11): User 2026-10-11; MEASURED (coord.) §2.1 |
| D21 | DECIDED: option (b) (accepted 2026-10-11): §2.5; READ Claude Code permission and MCP docs |
| D22 | DECIDED (coordinator's judgement, delegated by the user): User 2026-10-11 |
| D23 | DECIDED: User 2026-10-11 |
| D24 | DECIDED (in principle): User 2026-10-11 ("I think this can work") |
| D25 | DECIDED: User 2026-10-11 |
| D26 | DECIDED (accepted 2026-10-11; recommendation): User request 2026-10-11; READ `helpers.mjs:821-868`, `global.d.mts:6-7` |
| D27 | DECIDED: drop (user accepted, 2026-10-11): MEASURED (coord.) M0 E2, E3 |
| D28 | DECIDED (user accepted, 2026-10-11): MEASURED (coord.) M0 E9: titan actor sheet 850×926 |

## Path resolver notes (moved from PLAN.md section 2.8)

Implemented in `shared/docPath.js`.

- Limits: a path is at most 512 bytes and 16 segments (`PATH_LIMIT`, bytes checked first, before splitting); error
  texts stay within 256 B and never echo more than a refused segment. A `.` always splits segments, so a key
  containing a literal `.` cannot be addressed.
- Refused segments are `prototype` and every member of `Object.prototype` (`__proto__`, `constructor`, `toString`,
  `valueOf`, `__defineGetter__`, `hasOwnProperty`, ...): Foundry's `setProperty` tests for `undefined` and sees
  inherited members (`PATH_UNSAFE_SEGMENT`). Resolution itself reads own properties only.
- Reads: after an array, a canonical integer is an index and any other name is an element `_id`; when an in-range
  index and the `_id` of a different element collide, the lookup is not found. Embedded writes address documents by
  `_id` only: a purely numeric segment after the collection is `PATH_INVALID`.
- Wildcard results are keyed by the element's own string `_id`, else its index. If two resolved elements produce the
  same key, the whole wildcard lookup is not found with code `PATH_AMBIGUOUS` (no silent overwrite; `resolvePaths` lists
  the path in `missing`). An empty array under a wildcard is found as `{}`; a non-empty array where no element resolves
  is not found. Repeated read paths are read once (first kept).
- `groupWrites(patches, embeddedCollections)` returns `{ok, document, embedded}`; `embedded` is
  `[{collection, entries: [{_id, changes}]}]` with paths relative to the embedded document. `collection` is the
  collection name as written in the path (`items`); the client maps it to the document name (`Item`). It refuses a
  path that is a prefix of another patch path (`PATH_CONFLICT`), a set or replace value with an own `__proto__`,
  `constructor` or `prototype` key at any depth up to 32 levels or nested deeper than that (`PATH_UNSAFE_VALUE`), and an
  `embeddedCollections` that is not an array of strings (`PATH_INVALID`, never a throw).
- Error codes: `PATH_INVALID`, `PATH_UNSAFE_SEGMENT`, `PATH_WILDCARD_WRITE`, `PATH_LIMIT`, `PATH_INVALID_OP`,
  `PATH_DUPLICATE`, `PATH_AMBIGUOUS`, `PATH_CONFLICT`, `PATH_UNSAFE_VALUE`.

## Plan baseline text (moved from PLAN.md section 1)

Wiretap at the plan baseline (HEAD `b525750`, before M1; the line citations below describe that snapshot, and M1
replaced `invokeOnGM` and the first-socket routing with the endpoint registry and router): one MCP tool,
`create_actor`. The request path was MCP HTTP (`127.0.0.1:31417/mcp`, stateless; a new
`McpServer` is built per request, READ `server/mcp.ts:95-100`) → `bridge.invokeOnGM` (first identified GM socket, READ
`server/foundryBridge.ts:57-76`) → Socket.IO `bridge:invoke` → `OP_HANDLERS` on a GM browser client (READ
`src/bridge/foundryBridge.js:25-27`; as built the table is `opHandlers` and holds only `callTool`, which runs a
registered script). Socket.IO is bound to `127.0.0.1` (READ `server/server.ts:30`). Identify trusts
the client's `isGM` claim (READ `server/foundryBridge.ts:40-44`).

## Resolved contradictions (moved from PLAN.md section 9)

- **C1 Deletion (resolved, one residue).** The user clarified that the ban is on deleting files; Foundry documents
  may be deleted through Foundry document calls (D12). Residue: `CompendiumCollection#deleteCompendium` (used by
  TITAN's teardown, READ `global-teardown.js:113`) makes the Foundry server delete the pack's LevelDB files on disk
  (INFERRED from what a world pack is; the server code was not read). It is a Foundry call but removes files, so the
  plan does not expose pack deletion; Wiretap tests do not create world packs. Confirm with the user before any pack
  tool exists.
- **C2 Test files.** The brief says "fixed names under `test/tmp`". The `wiretap-build-test` skill says unique
  `<pid>-<counter>` roots that must not pre-exist. The plan follows the skill. The §4.8 running list is a fixed,
  overwritten file outside `test/tmp/` (TITAN uses `test/state/registry.json`); its Wiretap location is DECIDED
  (accepted 2026-10-11): `test/state/registry.json`, gitignored, overwritten, never deleted (same as TITAN).
- **C3 "Authenticated sidecar socket" for credential push.** In the default loopback mode the socket is
  unauthenticated by D6. It is authenticated only in external mode (M10).
- **C4 Build hygiene.** `.claude/claude.md` says stale built files are deleted after every build, which conflicts
  with the no-file-deletion rule. Not touched by this plan.
- **C5 `exportToJSON` format.** It drops `_id`, `sort`, `ownership`, `author` by default (READ
  `client-document.mjs:1113-1134`). Reads keep them (`keepId`, D14 DECIDED). `export_to_handle` keeps ids;
  `import_from_handle` in `create` mode drops them so a copy gets new ids.
- **C6 D14 vs the context priority (resolved).** The user agreed (D24) that the compact view is the default and the
  D14 export is reached with `mode:"full"` or `paths`.
- **C7 Scripts as code execution.** Shipped and plugin scripts are vetted or installed code. Agent-saved scripts are
  arbitrary GM-authority code; under the user's position (D21 a) the only checkpoint is Claude Code's permission
  system, which loopback callers and non-Claude clients bypass and which does not prompt in bypass/auto modes or
  under broad allow rules (§2.5). Option (b) narrows but does not remove this; the residual risk is stated, not
  hidden.
- **C8 Agent-script store growth.** No file or entry deletion is allowed, so `.wiretap/agent-scripts.json` only grows
  with versions; a total-size cap refuses new saves instead of pruning. Clearing it is a manual user action outside
  Wiretap.
- **C9 Rule source for "no backwards compatibility".** READ `.claude/claude.md:25` ("until further notice"). Plan
  items that assumed compatibility (the `create_actor` alias option, protocol v1 support) are removed; the protocol
  version check remains as a refusal, which the rule does not forbid.

## 10. Changes made in this revision

The revision history (revisions 2 to 6) is in [`docs/PROGRESS.md`](PROGRESS.md), section "Revision history". The
section number stays because other documents cite it.

## Debug and handoff notes

None existed in the plan at the time of the split. Open defects are in [`OPEN_BUGS.md`](OPEN_BUGS.md); anomalies found
during work belong in [`POST_WORK_FINDINGS.md`](POST_WORK_FINDINGS.md).
