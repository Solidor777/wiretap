# describe_schema on pf2e, draw-steel and dnd5e (2026-12-24)

Question: does the schema walker of `describe_schema`, exercised so far on titan and the core classes, describe other
systems' own field classes correctly? Foundry 14.370, headless, one throwaway world per system with only Wiretap enabled
(the worlds are recycled). Every call went through the MCP endpoint of an `--mcp-only` sidecar. Raw data:
`debug/dumps/schema-systems-20261224T025955Z/` (before the fix) and
`debug/dumps/schema-systems-20261224T033608Z/` (after it).

Method: one call without a path for every class and subtype, then one call for every path that holds other fields (paths
outside `system` once per class). A scratch script walked the live schema in the page and compared names and classes.

## R0 dnd5e does not start here

Foundry refuses the installed dnd5e 5.3.3: "The file "dnd5e.css" included by system dnd5e does not exist". The folder
is a source checkout without its build output, and no file of the system was changed. So **dnd5e was not checked in a
world of its own**. Instead its script and data models were loaded into the page of the draw-steel world and put in
place of that system's models, in memory only. This shows how the walker reads dnd5e's fields. It does not show blank
examples of its documents (27 of 32 failed, expected under another system's document classes) and no dnd5e document was
written.

## R1 Answers

| | pf2e 8.2.0 | draw-steel 1.0.2 | dnd5e 5.3.3 (models only) |
| --- | --- | --- | --- |
| Class and subtype pairs | 97 | 88 | 32 |
| With a data model | 31 | 45 | 32 |
| Calls before / after the fix | 707 / 713 | 611 / 634 | 470 / 542 |
| Errors, handles | 0, 0 | 0, 0 | 0, 0 |
| Largest answer before / after (limit 8,000 B) | 7,186 / 7,196 B | 7,820 / 7,820 B | 7,833 / 7,833 B |
| Median time, no path / path, before | 127 / 126 ms | 127 / 127 ms | 141 / 139 ms |
| Longest call before / after | 667 / 262 ms | 265 / 279 ms | 291 / 286 ms |
| Paths answered with less depth (`cut`), before and after | 1 | 2 | 2 |
| Schema cycles, unbounded walks | 0 | 0 | 0 |

- No name was missing and no class was wrong. The only differences: the two password fields of `User`, left out by
  design, and `items.*.system` of `Adventure` in draw-steel, where the comparing script (not the tool) looked up the
  wrong class.
- The cut paths, each marked `cut`: pf2e `system.campaign` of a party; draw-steel `system` of a hero and an npc; dnd5e
  `system` of a character and an npc. The inner paths answer in full.
- No blank example (`example: null` with a note): `ActorDelta`, `TableResult` (both core) and pf2e `affliction`.
- Subtypes without a data model (pf2e character, npc, weapon, spell and others): there is no `systemOutline`, and the
  path `system` answers `free: true`. The blank example shows the character's default data; a write of
  `details.level.value` made from it was stored.

## R2 Field classes that hold structure

Classes of the systems themselves, plus `TypedObjectField`, with the number of places over all subtypes. The last column
is the answer of the current code. The part about a path by type name was not run on these two systems: it was read from
the code and measured on core's own such field, the shapes of a Region (R3).

| Class (system) | Places | Holds | Answer before | Answer after |
| --- | --- | --- | --- | --- |
| `MappingField` (dnd5e) | 30 | one element field | free, element class name | `element` described |
| `ActivitiesField`, `AdvancementCollectionField` (dnd5e) | 7, 5 | an element that picks its model in code | free, element class name | the same |
| `RecordField`, `KitEntriesField` (pf2e) | 5, 1 | a key field and a value field | free, nothing named | both under `inner` |
| `DataUnionField` (pf2e) | 3 | a list of alternative fields | class name only | alternatives under `inner` |
| `EffectBadgeField` (pf2e) | 1 | one schema per type | free, type names | type names; a path by type name lists its fields |
| `CollectionField` (draw-steel) | 13 | an element with one schema per type | free, element class name | `element` with the type names; a path by type name lists its fields |
| `MembersField` (draw-steel) | 1 | an element schema without fields | free, element class name | `element` described |
| `TypedObjectField` (core) | 11 pf2e, 9 draw-steel | one element field | free, element class name | `element` described |

Leaves without inner fields, reported with class and constraints as designed: `SlugField` (21), `ProficiencyRankField`
(14) and `RarityField` (6) of pf2e, `FormulaField` of draw-steel (14) and dnd5e (101), `IdentifierField` (18),
`AdvantageModeField` (7) and `LocalDocumentField` (3) of dnd5e. Subclasses of `SchemaField` and `ArrayField` were
expanded correctly before the fix too.

## R3 Writes made from the answer

`create_documents` on throwaway documents, each read back and deleted.

| Field | Written | Result | Was the old text enough? |
| --- | --- | --- | --- |
| draw-steel `system.power.effects` | an entry without `type` | `VALIDATION_FAILED`, "does not have a valid type" | No: the valid types were not named; they are now, and a path by type name lists the fields of each |
| draw-steel `system.skills.modifiers` | `{ value: 1 }` in an entry | accepted, not stored | No: `edges`, `banes`, `bonuses` are named now |
| core `prototypeToken.detectionModes` | an unknown key in an entry | accepted, key dropped | No: `enabled` and `range` are named now |
| pf2e `system.subfeatures.senses` | `{ value: true }` in an entry | accepted, key dropped | No. From the new text, `{ range: 60 }` was stored |
| pf2e `system.items` of a class | `{ name }` in an entry | stored | Only by a lucky guess |
| pf2e `system.attributes.emitsSound` | `true`, `"encounter"`, other text, 5 | all stored | The alternatives are named now; the system enforces none on create |
| pf2e `system.badge` | `{ type, value }` | stored | Yes for these; an unknown key was dropped. A path by type name lists the valid keys now |
| core `shapes` of a Region (titan world) | every field that `shapes.*.rectangle` lists | stored as written | No: the fields of a type were not described; they are now |
| pf2e slug, rank, rarity | `"MOCK Slug Text"`, 9, `"MOCK"` | made a slug; lowered to 4; refused | Yes |

## R4 What is still not described

- The entries of dnd5e `activities` and `advancement` stay free-form: their element picks a model from the entry's type
  in code, and the field instance offers nothing to read.
- A key rule (`validateKey`) is code and is not described: a draw-steel effect under a key that is not a 16-character id
  was dropped without an error.
