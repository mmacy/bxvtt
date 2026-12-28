# Game text (`@bxvtt/shared/text`)

`@bxvtt/shared/text` formats `bxapi` events, rejection codes, commands, and game values into plain B/X sentences so the UI never displays raw internal IDs or dotted codes. It is pure TypeScript with zero runtime dependencies beyond `@bxvtt/shared/bxapi`.

## Describe events and rejections

Build a `TextContext` from `PlayerView`, then format rejections or event outcomes:

```ts
import { contextFromPlayerView, describeEvents, describeRejections } from '@bxvtt/shared/text';

const ctx = contextFromPlayerView(view);

if (!outcome.accepted) {
  const sentences = describeRejections(outcome.rejections, ctx);
  // ["Wren isn't in the front rank."]
}

for (const line of describeEvents(outcome.events, ctx, { messages: outcome.messages })) {
  // line.text          -> "Brenna hits a goblin with a sword for 5 damage."
  // line.detail        -> "Rolled 16 +1 = 17, needed 13 against armour class 6. Damage dice: 5."
  // line.refereeDetail -> optional referee-only coordinates, such as "Cell (14, 17)."
  // line.category | line.tone | line.icon | line.actorIds
}
```

- `rejectionTemplateKey(rejection)` picks the template key: the code itself, or for `no_room_to_raise` and `no_room_to_lower` the code with `.none` when `max_points` is 0 and `.some` otherwise. The ability trade templates read as refusals with the params of a 422 and as disabled reasons with the params of `adjustment_limits` plus the ones `ADJUSTMENT_MERGED_PARAMS` lists (`lowest`, `highest`, `class`, and `prime`), which the wizard adds.
- `describeEvent` formats a single event; `describeEvents` joins attack rolls with immediate damage, collapses empty wandering-monster check runs, and drops redundant `dead` or duplicate HP lines (pass `{ dropRedundant: false }` to retain all lines, or `{ only: 'player' }` to filter out referee events).
- Display `line.refereeDetail` only when the user is a referee with the referee lens enabled.
- A template is a string or a list of variants. The first variant whose `when` params are all present and whose `is` params all have the values it names is used, and the last variant, with neither, is the fallback. `town.healing.no_effect` has a variant for each `reason`, such as `{ is: { reason: 'dead' }, text: ... }`.
- A refusal of a battle declaration names the declaring member in `params.character`, including the kernel checks that a declaration passes through, such as `combat.attack.out_of_reach` and `magic.cast.target_count`. A template that names the member still reads well when the param is missing. `DECLARATION_CODES` lists the codes whose `character` param osrlib adds this way, and `declarationParams(code)` returns the params a declaration adds to a code. A refused `give_item` also names the recipient in `params.target` for `session.command.unknown_member` and `session.command.member_incapacitated`.
- An event that osrlib recorded before 2.7 keeps its older wording. Coins read from the event's `coins` by denomination (`39 copper pieces`), and from `coins_gp_value` when `coins` is missing or empty. An experience award reads from `gained` and says when the one-level limit cut it, and from `modified_award` when `gained` is `null`. An encounter names its groups from `group_labels` and merges groups of one common label into one count (`5 goblins`), and spawned monsters read by `display_name`, with the older fields as the fallback.

### Retainers and companions

`people.ts` words the events about hiring, wages, loyalty, control, and members who join or leave. Several of its lines depend on the other events of the same entry, so pass a whole entry's events to `describeEvents`. A retainer who quits has one line for the `member_removed` event, and the events that led to it have none.

- **`line.importance`** is `minor`, `major`, or `milestone` when the text sets how much the feed emphasizes a line, and is missing otherwise.
- **`describeRejection(rejection, ctx, { command })`** takes the type of the refused command, because `items.purchase.insufficient_funds` reads differently for `seek_retainers` than for a purchase. Always pass it for a command's refusals.
- **`recordRejections(rejections, ctx, { command })`** returns the refusal in the form that a feed entry stores: each code, with only the params that its sentence uses. To show the entry later, add its `names` to the context and call `describeRecordedRejections(rejections, ctx)`.
- **Names:** `ctx.applicants` names the people for hire. They leave `town_applicants` when they're hired or offended, so a feed entry records their names in `names.applicants`. `ctx.cast` names the adventure's characters for a referee.

### Turns that confusion takes

In a battle on a grid, the session plays the turn of a confused member who doesn't make the round's saving throw. The events of that turn don't say so. A feed entry lists the members in `confused_turns`, and `describeGameEntry` opens each of their turns with a line: "Wren acts in confusion." or "Wren is confused and does nothing." When you call `describeEvents` yourself, pass `confusedTurns(events, entry.confused_turns)` as the option `confusedTurns`. Without it, the turns have no line of their own.

### A fight that moves to the battlefield

A fight on a hex of the wilderness starts by range and moves to a grid. The `battlefield_set` event is the same when a referee lays out the battlefield again. A feed entry has the game's mode before and after the command in `mode_change`, and `describeGameEntry` then says "The fight continues on open ground." When you call `describeEvents` yourself, set `modeChange` in the context.

### Towns on the map

A `hex_entered` event states the hex that the party reached and not the town on it. A feed entry has the names of the towns where the party stood before and after the command in `names.towns`, by the address of the hex. `extendContextWithEntryNames` puts them in `hexTowns`. It also puts the entry's `names.town`, the town where the party was after the command, in `townName`, so "Osric waits in Alder." keeps its town when the party is in another one.

### Refused dice

`diceIssueText(issue)` words an entry of a `validation_error` problem's `errors` that's about dice, from its `type` and `ctx`: "These dice can roll 5,999,994, and the limit is 1,000,000." It returns `null` for any other error. The entry's `path` names the field to show the sentence on.

## Carry `TextContext` forward across commands

`contextFromPlayerView(view)` reads the names the player view states: each member's `class_name`, `item_names` and `item_names_plural`, `spell_names` and `reversed_spell_names`, the entered `dungeons`, the entered `areas` of each `explored` level, and the monsters in each encounter group's `members`, which it names with `creatureNames`. These names win over the built-in catalog, so a custom class, a spell the adventure bundles, a dungeon, and an area read correctly without the referee view. With a view from an older bxapi that lacks these names, the catalog names them. A gem or a piece of jewellery that has a name of its own reads in a sentence by its phrase in the view's `valuable_phrases`, as written, such as "Wren takes a silver altar candlestick." or "Wren takes Ossor's Eye."; the text keeps `valuable_names` for lists and labels. A feed entry records the phrases it used in `names.valuable_phrases`. An entry stored before osrlib 2.10.0 has a name and no phrase, so the text words the name itself (a common noun with an article, and `the` for a possessive). One that has none, such as a gem rolled on the treasure tables, reads by its kind in `item_names`: "Wren takes a gem."

Always pass the previous `TextContext` as the second argument to `contextFromPlayerView(nextView, prevCtx)` after describing an outcome so names of consumed potions or defeated monster groups remain available after leaving the live view:

| Function | Added names |
| --- | --- |
| `extendContextWithNames(ctx, names, plurals)` | Item names keyed by ID, and their plurals when you have them, normalized into nouns while keeping masked names (`potion`) and proper capitalization (`Hand of Saint Corvane`). |
| `extendContextWithCatalog(ctx, entries)` | Rules catalog entries (`/v1/rules/equipment`, `magic-items`, `spells`, `monsters`) missing from `data/catalog.json`. |
| `extendContextWithEntryNames(ctx, entry.names)` | Snapshot names stored on a historical feed `game` entry, including what the table called each monster (`Goblin 2`) in `names.monsters[id].name`, and each level's name in `names.levels`, which goes into the context's `levels` keyed `"{dungeon_id}:{level_number}"` (`describeGameEntry` applies this automatically). |
| `extendContextWithEvents(ctx, events)` | Newly identified items, by the event's `display_name` and `display_name_plural`, newly joined party members, and defeated monsters not already named (preserving disguised group labels). |
| `extendContextWithReferee(ctx, refereeView)` | Referee-only monster templates, NPCs, areas, dungeons, trigger titles, and what sets and checks each flag. |

A level's name comes only from the entry that names it. `contextFromPlayerView` never fills `levels`, so the view you hold now never changes what an older line says, and an entry with no `names.levels` leaves `levels` empty.

The location lines name a level the entry recorded with `levelInSentence`, followed by `in` and the dungeon through `placeInSentence`: "The party descends to the Crypts in the priory on Corvane's Holm." A level with no recorded name, or with `""`, keeps the number: "The party descends to level 2 of the Old Saltworks." and "The party enters the Old Saltworks, level 1." The verb comes from the event's `via`: `descends`, `climbs`, `goes through a trapdoor`, `slides down a chute`, `takes a passage`, "A trap sends the party", `is moved` for `placed`, and `enters` (into a dungeon) or `goes` (to a level) for any other `via`. A room line's `detail` names its level with `levelLabel`: "The Crypts, a level of the priory on Corvane's Holm." or "Level 2 of the Old Saltworks." `humanizeMessage` words `bxapi`'s messages for entering a dungeon and reaching a level by the same rule.

To format a historical `game` feed entry, call `describeGameEntry(entry, ctx, { only: 'player' })`.

## Sentence case, proper labels, items, and game time

- **Leading articles:** `nameInSentence(name)` lowercases a leading `"The"` mid-sentence (`"Set out for the priory on Corvane's Holm?"`), and `placeInSentence(name)` supplies the appropriate article after verbs such as `"enters"`.
- **Area names:** `stripAreaKey(name)` removes the key number that a printed adventure puts beside an area (`4. Old kitchen`, `11a. Crypt`, `Guard post (5)`), and `areaPlace(name)` gives the area as it reads after "enters" without the key (`the old kitchen`). A name that is only a key reads as written. The feed words every area in a sentence through `areaPlace`, because the number means something only beside the printed map.
- **Proper vs. common group labels:** `isProperLabel(label)` distinguishes named NPCs (`Mag Corrie`, `Gashnak One-Ear`, which take no article or plural) from common monster groups (`2 goblins`), formatted via `countedLabel(label, plural, count)`. A label that starts with "the" in any case (`isDefiniteLabel`), such as `The warden`, isn't a proper name. It keeps its own article: `the warden`, `the warden's`, and `the 3 wardens`.
- **The company the party faces:** `encounterAudience(ctx)` names the living groups as a list (`the goblins`, `Mag Corrie and Mag's bodyguard`) and says whether a verb after it takes the plural. Feed lines about the other side use it, and read `the monsters` only when the context knows no group. `describeGameEntry` limits it to the groups the entry recorded.
- **Item nouns:** `resolveItemNoun(id, ctx, { name })` returns `{ one, many, noArticle?, proper?, definite?, unnamed? }`. A name an author or the treasure generator wrote reads with its first letter in lower case and an article (`Moonstone` reads `a moonstone`), a lower-case possessive in it takes `the` (`abbot's ring` reads `the abbot's ring`), and a capitalized possessive reads as written with no article (`Morla's jewel box`, `Miller Aske's strongbox`). A built-in item reads by the `display_name` and `display_name_plural` that osrlib states for it, so the feed and the player view's `item_names` give one name (`Torches (6)` resolves to `torch` / `torches` with `equipmentLotSize('torch') === 6`). The text layer has no names of its own for catalog items. An item that nothing names, with no entry in the context's item names and none in the catalog, reads `something` and has `unnamed: true`, never the words of its ID, because an authored ID can say more than the item's display name does. `itemList` collapses the unnamed items of a list into one `something` (or `something else` beside named items) at the end. Format quantities with `itemPhrase(noun, quantity)`, `itemName`, `itemCount`, or `itemList(ids, ctx, { lots })`.
- **Labels, commands, and formatters:** `sessionModeLabel`, `conditionLabel`, `abilityLabel`, `saveLabel`, `alignmentLabel`, `classLabel`, `coinName`, `itemTypeLabel`, `weaponQualityLabel` / `weaponQualityDescription`, `doorStateLabel`, `stanceLabel`, `battleActionLabel`, `battleMoveLabel`, `directionLabel`, `facingLabel`, `timeUnitLabel` / `timeUnitNoun`, `commandInfo`, `commandFieldText`, `commandFieldOptionLabel`, `humanizeMessage`, `formatGameClock` (`60` rounds/turn, `8,640` rounds/day), `formatDuration`, `formatFeet`, `formatDice`, `formatCoins`, `formatCopper` (`2 gp and 5 sp`), `formatCopperSum` (the same, with `0 gp` for 0), `wagePhrase` (`1 gp a day`), `sharePhrase` (`a half share of treasure`), `shareShort` (`half share`), `termsPhrase`, `classLevelLabel` (`Level 3 Fighter`), `classShortLabel` (`Fighter 3`), `classAndLevel` (`level 3 fighter`), `wanderingCheckLine` (`Wandering monsters: 1 in 6 every 2 turns`), `wanderingRangeText` (`31 to 55`), `signed`, `ordinal`, `count`, `pluralize`, and `joinList`.
- **Monsters, spells, and coins:** `creatureNames(view.encounter?.groups)` names each creature of the open encounter, such as `Goblin 2`, or `Ogre` for the only one with its label, numbering a label's creatures in the order of their IDs so a split group keeps its numbers. Event and refusal text names a creature the same way, live and in the feed: its own name first (a referee's NPC name), then a numbered table name (`Goblin 2`), then its label (`an ogre`). `spellFormName(id, reversed, ctx)` names the reversed form by its own name (`Darkness`) when the view states it. `memberClass(id, ctx)` gives a member's class as it reads mid-sentence, from the view's `class_name` first. It goes through `classInSentence(name)`, which lowercases the first word (`Magic-User` gives `magic-user`) but keeps a proper class name's capitals (`Hollow Knight` stays `Hollow Knight`). `coinParts(coins)` gives the coins of a `Coins` object as list items (`['3 gold pieces', '4 silver pieces']`) to join with other goods, and `coinsPhrase(coins)` gives them as a phrase (`3 gold pieces and 4 silver pieces`, or `no coins`). `battleActionLabel('hide')` is `Hide`.
- **When a command works:** `commandModesSentence(type, allowedModes, mode)` turns a command's `allowed_modes` from bxapi's command catalog into a reason, such as "You can search only while exploring." `sessionModeWhen` (`while exploring`) and `sessionModeNow` (`is exploring a dungeon`) give the phrases for one mode.

## Regenerate coverage data (`data/codes.json` and `data/catalog.json`)

When `osrlib` adds or changes event types, rejection codes, commands, or built-in catalog items, regenerate the extracted metadata and run the `shared` test suite. `npm run gen:bxapi` regenerates it with the `bxapi` types, from the same `osrlib`:

```sh
npm run gen:bxapi                     # bxapi checkout at ~/repos/bxapi (or $BXAPI_DIR), through uv
BXAPI_URL=http://127.0.0.1:8651 OSRLIB_PYTHON=<bxapi checkout>/.venv/bin/python npm run gen:bxapi
npx vitest run --project shared
```

With `BXAPI_URL` and no `OSRLIB_PYTHON`, the generator can't reach the server's `osrlib`. It compares the `osrlib_version` in `data/codes.json` with the server's `engine_version`, and when they differ it prints the command to run and exits with status 1. To regenerate only the code list, run the extractor with a Python that has that `osrlib` installed, from the repository root:

```sh
<bxapi checkout>/.venv/bin/python -I packages/shared/src/text/tools/extract-codes.py
npx prettier --write packages/shared/src/text/data
```

Tests fail automatically if any rejection code, event code, battle action, weapon quality, time unit, command, or command field lacks prose or references an unused parameter. The test `covers the number of codes that osrlib defines` states how many event codes osrlib defines. Update that number only after every new code has wording of its own.

The extractor also misses the `character` param of `party.loyalty.not_a_retainer`, which `OPTIONAL_PARAMS` in `rejections.ts` lists. `tools/extract-codes.py` lists the params that osrlib passes where it builds each rejection, so it misses the `character` param that osrlib adds to the refusal of a battle declaration. When osrlib adds a check that a declaration passes through, add its code to `DECLARATION_CODES` in `rejections.ts`, and give its template a variant that names the member.
