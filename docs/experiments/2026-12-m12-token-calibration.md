# Token calibration of the Wiretap tools

MEASURED 2026-12-13 with the 32 built-in tools. It checks the estimate of `docs/PLAN.md` section 2.1, about 2 bytes of
JSON per token, against the real sidecar.

## Method

Foundry ran the test world (game system titan) and `npm run server:start -- --mcp-only --agent` served the tools through
the agent browser. `claude -p --model haiku --output-format stream-json --verbose --no-session-persistence
--strict-mcp-config --mcp-config <cfg>` (Claude Code 2.1.346, `claude-haiku-5-5`, `MAX_THINKING_TOKENS=0`) made a fixed
list of read-only calls, one per turn. Context of a turn = `input_tokens` + `cache_creation_input_tokens` +
`cache_read_input_tokens`; the difference between two turns is the call plus its result. Five runs: no Wiretap (R1),
Wiretap connected and unused (R2), the call list (R3), the same list again (R4), all definitions loaded (R5). One
model's tokenizer and one world were measured.

## Results

| Item | Bytes | Tokens | Run |
|---|---|---|---|
| Session without Wiretap (this machine's own setup) | — | 67,895 | R1 |
| Wiretap connected, no tool loaded: 32 names and the server instructions | — | +649 | R2 vs R1 |
| Load 4 read definitions (one ToolSearch) | 2,415 | +1,314 and +1,373 | R3, R4 |
| Load all 32 definitions (one ToolSearch) | 20,243 | +10,015 | R5 |
| `search_documents`, 2 rows | 124 | +185 | R3, R4 |
| `get_document`, compact view of a player actor | 707 | +506 | R3, R4 |
| `list_document_types` | 1,522 | +731 | R3, R4 |
| `describe_schema` of the player actor | 5,784 | +2,985 | R3, R4 |
| `get_document`, full export of the player actor | 12,491 | +6,436 | R3, R4 |

R3 and R4 gave the same token count for every tool result. A least-squares line through the five results is
**1.97 bytes per token plus about 75 tokens per call** (the call itself and its wrapper). The estimate of 2 bytes per
token holds, so no budget changes. Small results cost more than bytes / 2 says, because the fixed part dominates.

## Byte report

`npx tsx tests/measure/measureContext.mjs` on the same day (synthetic fixtures at the largest sizes; the token column is
bytes / 2):

```text
Tool definitions (JSON of {name, description, inputSchema}); tokens estimated as bytes / 2
tool                    name chars  desc chars  def bytes  est tokens
read_handle             11          87          752        376
read_skill              10          146         484        242
backup_documents        16          136         719        360
list_backups            12          90          392        196
restore_backup          14          132         791        396
delete_backup           13          38          369        185
save_script             11          154         790        395
disable_script          14          126         396        198
list_document_types     19          96          272        136
get_document            12          99          677        339
search_documents        16          125         1055       528
describe_schema         15          110         411        206
create_documents        16          111         717        359
update_documents        16          156         788        394
delete_documents        16          124         465        233
replace_document        16          159         572        286
batch                   5           133         795        398
open_sheet              10          117         370        185
close_sheet             11          109         363        182
roll                    4           113         368        184
draw_table              10          119         358        179
execute_macro           13          151         489        245
create_pack             11          113         456        228
delete_pack             11          138         388        194
browse_files            12          81          451        226
find_files              10          106         506        253
view_scene              10          101         658        329
reset_fog               9           106         377        189
place_tokens            12          108         1188       594
edit_tokens             11          99          1426       713
place_tiles             11          132         1311       656
update_matching         15          87          1056       528
total: 32 tools, 20210 bytes, about 10105 tokens

Fixture results against their budgets
tool                fixture                                         bytes   budget  est tokens  constant
read_handle         window at the largest per-call cap              15978   16000   7989        RESULT_HARD_CAP_MAX_BYTES
read_handle         default window of a stored result               7977    8000    3989        RESULT_HARD_CAP_DEFAULT_BYTES
read_handle         paths window cut at the cap                     7992    8000    3996        RESULT_HARD_CAP_DEFAULT_BYTES
read_skill          the skill list                                  604     8000    302         RESULT_HARD_CAP_DEFAULT_BYTES
backup_documents    largest ack: longest counts                     132     256     66          BACKUP_RESULT_MAX_BYTES
list_backups        the most rows the budget holds, cut             1971    2000    986         BACKUP_LIST_MAX_BYTES
restore_backup      twenty long rows                                3921    4000    1961        RESTORE_RESULT_MAX_BYTES
delete_backup       trashed ack                                     69      128     35          BACKUP_DELETE_MAX_BYTES
save_script         save ack                                        52      256     26          ACK_MAX_BYTES
disable_script      disable ack                                     53      256     27          ACK_MAX_BYTES
mock_big_document   result over the cap becomes a handle            197     256     99          ACK_MAX_BYTES
list_document_types document classes with the subtypes of a typical system1397    3000    699         DOCUMENT_TYPES_MAX_BYTES
get_document        compact view of an actor with 40 embedded item tuples1981    2000    991         COMPACT_VIEW_MAX_BYTES
get_document        unchanged ack                                   18      256     9           ACK_MAX_BYTES
get_document        ten-path slice of an actor                      422     1000    211         PROJECTION_BYTES_PER_10_FIELDS
get_document        full export over the default cap becomes a handle197     256     99          ACK_MAX_BYTES
get_document        full export of 12 KB with the largest per-call cap stays inline12064   16000   6032        RESULT_HARD_CAP_MAX_BYTES
get_document        document not found                              52      512     26          ERROR_MAX_BYTES
search_documents    page of 20 rows with a cursor                   2039    4000    1020        SEARCH_PAGE_MAX_BYTES
search_documents    empty page                                      21      256     11          ACK_MAX_BYTES
search_documents    invalid cursor                                  65      512     33          ERROR_MAX_BYTES
search_documents    search_documents sorted page                    2079    4000    1040        SEARCH_PAGE_MAX_BYTES
describe_schema     blank example of 5 KB with the outlines         6178    8000    3089        DESCRIBE_SCHEMA_MAX_BYTES
describe_schema     path with constraints                           209     8000    105         DESCRIBE_SCHEMA_MAX_BYTES
describe_schema     path not found                                  46      512     23          ERROR_MAX_BYTES
create_documents    ack of 50 created documents                     3541    4000    1771        ACK_BATCH_MAX_BYTES
create_documents    failure with 30 validation failures             455     512     228         ERROR_MAX_BYTES
create_documents    failure with an oversized message               512     512     256         ERROR_MAX_BYTES
update_documents    ack of 50 updated documents                     3301    4000    1651        ACK_BATCH_MAX_BYTES
delete_documents    ack of 50 deleted documents                     3541    4000    1771        ACK_BATCH_MAX_BYTES
delete_documents    dry run preview of a cascade, cut to the default cap5287    8000    2644        RESULT_HARD_CAP_DEFAULT_BYTES
replace_document    ack of a replaced document with many changed fields131     256     66          ACK_MAX_BYTES
batch               ack of a 50-document batch                      3492    4000    1746        ACK_BATCH_MAX_BYTES
open_sheet          opened on a user's client with a 100-byte app id122     128     61          SHEET_RESULT_MAX_BYTES
open_sheet          user not connected                              214     512     107         ERROR_MAX_BYTES
close_sheet         closed on a user's client                       25      128     13          SHEET_RESULT_MAX_BYTES
roll                roll cut to its budget                          500     512     250         ROLL_RESULT_MAX_BYTES
draw_table          draw of several long results                    993     1000    497         DRAW_RESULT_MAX_BYTES
draw_table          nothing drawable                                78      512     39          ERROR_MAX_BYTES
execute_macro       small value                                     27      8000    14          RESULT_HARD_CAP_DEFAULT_BYTES
execute_macro       a 12 KB value becomes a handle                  135     256     68          ACK_MAX_BYTES
create_pack         dry run with a 64-character name and a label cut to fit256     256     128         ACK_MAX_BYTES
delete_pack         dry run with the largest count and a long label 256     256     128         ACK_MAX_BYTES
delete_pack         locked pack                                     60      512     30          ERROR_MAX_BYTES
browse_files        page of 12 folders and 60 files with a cursor   2738    4000    1369        SEARCH_PAGE_MAX_BYTES
find_files          page of 50 full paths cut at the folder cap     2873    4000    1437        SEARCH_PAGE_MAX_BYTES
view_scene          text part with a legend of 150 numbers and a cut count; the image is not measured68      4000    34          SEARCH_PAGE_MAX_BYTES
reset_fog           reset ack                                       46      256     23          ACK_MAX_BYTES
place_tokens        place_tokens ack of three groups of 20 tokens   2478    4000    1239        ACK_BATCH_MAX_BYTES
edit_tokens         edit_tokens ack with 10 failures                1790    4000    895         ACK_BATCH_MAX_BYTES
place_tiles         place_tiles ack of 20 tiles                     802     4000    401         ACK_BATCH_MAX_BYTES
update_matching     update_matching dry run                         1268    4000    634         ACK_BATCH_MAX_BYTES
update_matching     update_matching ack with 10 failures            2010    4000    1005        ACK_BATCH_MAX_BYTES

Hard failures: 0
Warnings: 5
  tool "search_documents": definition is 1055 bytes, at most 800 bytes (DEFINITION_MAX_BYTES)
  tool "place_tokens": definition is 1188 bytes, at most 800 bytes (DEFINITION_MAX_BYTES)
  tool "edit_tokens": definition is 1426 bytes, at most 800 bytes (DEFINITION_MAX_BYTES)
  tool "place_tiles": definition is 1311 bytes, at most 800 bytes (DEFINITION_MAX_BYTES)
  tool "update_matching": definition is 1056 bytes, at most 800 bytes (DEFINITION_MAX_BYTES)
```
