---
title: Author and validate adventures
sidebar_label: Author and validate
description: Script dungeon maps and quests with adventures/tools/build.mjs and play-test reachability, encounters, triggers, and quests with check.mjs.
sidebar_position: 2
---

# Author and validate adventures

You can author `osrlib` adventure documents with visual editors (`osr-editor` or `osr-forge`), write JSON against the `osrlib` schema, or build adventures from JavaScript scripts using the tooling in `adventures/tools/`.

## Build adventures from scripts

The bundled modules in `adventures/` are generated from ES modules in `adventures/src/*.mjs` (`the-drowned-bell.mjs` and `the-toll-bridge.mjs`) using helpers in `adventures/tools/lib.mjs`. `adventures/tools/build.mjs` scans `adventures/src/*.mjs` automatically and writes `adventures/<file>` for every module exporting `file` and `document` (modules without a `document` export, such as `named-monsters.mjs`, act as shared helpers).

Edit source scripts rather than editing `adventures/*.json` by hand, then regenerate the JSON files from the repository root. The build reads the `osrlib` version from `GET /v1/meta` on a running `bxapi` and writes it into each document's `engine_version`, so start `bxapi` first (`npm run dev:bxapi`, port 8651) or point the build at another one:

```sh
node adventures/tools/build.mjs                                  # writes adventures/*.json
node adventures/tools/build.mjs --maps                           # writes JSON and prints ASCII maps of every level
node adventures/tools/build.mjs --url http://127.0.0.1:8655      # reads the version from a bxapi on another port (or set BXAPI_URL)
node adventures/tools/build.mjs --engine-version 2.18.0          # stamps a version and asks no server
```

`osrlib` doesn't read a document's `engine_version` when it loads an adventure, so a stale value changes nothing in play. The stamp records which engine you built and checked the adventure against, and `check.mjs` notes a document whose stamp differs from the engine it runs on. Rebuild after you upgrade `bxapi`. A document you haven't edited changes only that line.

### Create a minimal custom module

Add a new script such as `adventures/src/my-crypt.mjs` with a unique output filename so you do not overwrite the bundled samples:

```js
import { LevelBuilder, envelope, feature, monsters } from '../tools/lib.mjs';

const level = new LevelBuilder({
  dungeonId: 'crypt',
  number: 1,
  mask: `
#######
#EEGGG#
#EEGGG#
#######
`,
});

level
  .area('E', { id: 'entry_steps', name: 'Entry steps', description: 'Damp stone steps descend out of the wind.' })
  .area('G', {
    id: 'guardroom',
    name: 'Guardroom',
    description: 'Broken spears litter the flagstones.',
    encounter: monsters([['goblin', '1d4']]),
    features: [
      feature({
        id: 'iron_box',
        kind: 'treasure_cache',
        description: 'A rusted iron box sits under the broken spear rack.',
        referee_notes: "The coins are the goblins' pay, and the box isn't locked.",
        coins: { gp: 40 },
      }),
    ],
  })
  .door([2, 1], 'east');

export const file = 'my-crypt.json';
export const document = envelope({
  name: 'The Old Crypt',
  description: 'A two-room crypt outside Oakhaven.',
  town: { name: 'Oakhaven', description: 'A quiet crossroads village.', travel_turns: { crypt: 1 } },
  dungeons: [{ id: 'crypt', name: 'The Old Crypt', levels: [level.build({ entrance: [1, 1] })] }],
});
```

Build, verify against `bxapi`, and reload the lobby to select **The Old Crypt**:

```sh
node adventures/tools/build.mjs --maps
node adventures/tools/check.mjs adventures/my-crypt.json
```

### How `LevelBuilder` maps work

Each dungeon level starts as an ASCII grid where each character represents one 10-foot cell (`x` increases east from `0` at the left; `y` increases south from `0` at the top):

- `#` and spaces represent solid rock.
- Adjacent cells with the **same** character connect via open edges, while adjacent cells with **different** characters are separated by walls.
- Characters registered with `area()` become keyed dungeon rooms; any other non-rock character becomes an unkeyed corridor cell.
- Helper methods (`open()`, `wall()`, `door()`, `join()`, `feature()`, and `transition()`) carve doors, secret passages, treasure caches, traps, stairs, trapdoors, and chutes by `(x, y)` coordinates and cardinal direction (`north`, `east`, `south`, `west`).
- Document helpers (`coins`, `valuable`, `monsters`, `wanderingTable`, `trap`, `gate`, `hasItem`, `flagEquals`, `narrative`, and `envelope`) assemble the complete `osrlib` schema v4 envelope.

### Design tips for multiplayer fog of war

- **Write each feature's `description` for the players:** The player view shows a feature's authored `description` to every player once the feature is in sight, and for a treasure cache that's before anyone opens it and after the party empties it. Describe the container and where it stands, such as "A rusted iron box sits under the collapsed shelf." Don't list the contents, name a magic item or identify a potion, or describe a trap the party hasn't found.
- **Write what only the referee should know in `referee_notes`:** A feature's `referee_notes` is text for the referee alone, such as what a cache holds, whose money it is, or how its trap is hidden. `osrlib` never reads it and no rule depends on it. The server sends it to referees inside the adventure document, and the player view never contains it. Put the contents themselves in the cache's `coins`, `item_ids`, `magic_item_ids`, and `valuables`, and the trap in `trap`. The caches in the two sample adventures show the split.
- **Set `phrase` on a named valuable when the default reads wrong:** A `valuable` with a `name` shows by that name in lists, such as an inventory row that reads `Silver altar candlestick`. In a feed line, such as "Wren takes a silver altar candlestick.", it shows by its `phrase`. When you leave `phrase` out, `osrlib` lowers the first letter of the name and puts `a` or `an` in front, and it keeps a leading `the`, `a`, or `an` in lowercase. Set `phrase` for a proper name (`Ossor's Eye`), for a name that takes `the` (`the abbot's gold ring` for `Abbot's gold ring`, because the default reads "an abbot's gold ring"), for a plural, and for a name whose first letter gives the wrong article (`a unicorn-horn cup`). The `valuable` helper takes `phrase` as its fifth argument: `valuable('jewellery', "Abbot's gold ring", 150, 0, "the abbot's gold ring")`. `osrlib` trims the spaces around a name and a phrase, and treats a name of spaces alone as no name. A gem or jewellery piece with no name reads by its kind, as "a gem".
- **Move referee text out of an older adventure's descriptions:** An adventure written before `referee_notes` existed might list a cache's contents or describe its trap in `description`, where every player reads it. Read every feature `description` before you run such an adventure for players, and move that text to `referee_notes`.
- **Keep authored IDs neutral:** Players name a cache by an opaque `feature:` handle from the player view, and the server refuses a player's treasure command that names a raw `id`. Authored IDs still reach a player's browser in other places, and [Where private text reaches players](#where-private-text-reaches-players) lists them. Choose an `id` such as `altar_box` or `east_hall`, not `trapped_false_bottom` or `lich_crypt`.
- **Set `family_id` on disguised custom monsters:** When an adventure bundles a custom monster whose template ID would give away a plot twist, set `family_id` on the template (see `drowned_prior` in `adventures/src/the-drowned-bell.mjs`) so player-visible group labels and monster names do not unmask it early. The `family_id` and the monster's categories reach the player's browser with each group, so choose a `family_id` that doesn't give the twist away either.

## Who sees what

Each part of an adventure document has a reader: the players, only the referee, or nobody. This section lists them. Each row comes from the `osrlib` views, the bxvtt server's player projection (`packages/shared/src/protocol/redact.ts` and the routes in `apps/server/src`), and a played test game of an adventure whose every text was a unique marker, which showed which markers the server sent to a player.

"Players" means every member of the table, and a player's browser shows the text when the row says so. "Referee only" means the server sends it to referees alone. "Nobody" means no part of bxvtt shows the text, though it stays in the adventure document. The referee's panel has Now, Story, Key, and Log tabs. Now shows the party's current place and Key shows every area, each with the same area details: the description, features, traps, gates, and triggers.

### Adventure, town, and dungeon

| Part | Who reads it | When |
| --- | --- | --- |
| `name`, `description` | Players | The Journal shows the description from the start of the game. The referee also reads both in the lobby's adventure picker. A player's adventure list holds the name, and only while the game plays this adventure. |
| `hooks` | Referee only | The lobby's adventure picker and the Now tab while the party is in town. |
| `town.name`, `description`, `services` | Players | From the start of the game, on the town screen and in the Journal. |
| `dungeons[].name` | Players | In the town's list of destinations and the level switcher from the start of the game, and in the feed when the party enters the dungeon. |
| Level `guidance` | Referee only | The Now and Key tabs. |
| Wandering table `label` and each row's `name` | Referee only | The Now tab's wandering monster table. Players learn only that monsters arrive. |

### Areas, features, and traps

| Part | Who reads it | When |
| --- | --- | --- |
| Area `name`, `description` | Players | After the party enters the area. The referee reads every area in the Key tab at any time. |
| Feature `description` | Players | Once the party has entered the feature's area, and again after the party empties a cache. The area details label it "Players read". |
| Feature `referee_notes` | Referee only | The area details show them under "Referee notes". The player view never contains them. |
| A cache's `coins`, `item_ids`, `magic_item_ids`, and `valuables` | Referee only until taken | The area details list them. Players learn what a cache held when the party takes it, and a valuable's `name` and `phrase` then show in lists and feed lines. |
| Trap `kind`, `trigger`, `effect`, `manual`, `chance_in_six`, and `resets` | Referee only | The area details. Players learn that a trap exists when the party finds or springs it, and then read its effects as ordinary damage, save, and condition events. |
| A feature with `hidden: true` | Referee only until found | The player view leaves the cache out until a member's `secret_doors` search on its cell finds it or the referee reveals it. The feed then reads "finds hidden treasure". |
| A transition with `hidden: true` | Referee only until found | The player view draws a hidden passage as a wall and leaves hidden stairs out until a `secret_doors` search on its cell finds them or the referee reveals them. |
| Door `key_item_id` and `wizard_lock_level` | Referee only | The area details. The player view marks a wizard lock only once the party knows of it, and the feed says when a carried key unlocks the door. |

A treasure cache without `hidden` is in sight as soon as the party stands where it is and its area is entered. A cache in an area with a keyed encounter is guarded (`guarded`, true by default): once the party has met the area's monsters, players see the cache but can't take it, inspect it, or remove its trap until the monsters are slain or routed or the referee clears the room.

### Gates, triggers, and flags

| Part | Who reads it | When |
| --- | --- | --- |
| Gate `condition` | Referee only | The area details, under "Opens when". |
| Gate `narrative.refusal` | The player who tried | The refusal comes back to the member who tried the door or stairs, not to the table's feed. The referee reads it on the door's row in the area details. |
| Gate `narrative.success` | Players | The feed line for the door or stairs ends with it. |
| Trigger `when`, `conditions`, and `consequences` | Referee only | The Story tab, and the area details list the triggers that fire in the area. |
| Trigger `narrative.fired` ("For you") | Referee only | The Story tab, the area details, and the referee's feed line for the trigger when it fires. |
| Trigger `narrative.journal` | Players | The moment the trigger fires: it joins the party's journal and shows in the feed as "Journal entry". |
| Trigger and flag IDs, flag values | Referee only | The Story tab and the referee's feed. The Story tab shows an underscore in a flag value as a space ([#97](https://github.com/mmacy/bxvtt/issues/97)), so give a flag value no underscore. |
| Trigger `name` | Referee only | The trigger's title in the Story tab and in the referee's feed line when it fires. |
| Trigger `narrative.speaker` | Players | The `journal` entry and its feed line attribute the text to the speaker, such as "Journal entry: Sister Halda says, “…”". The referee's feed line for the trigger attributes the "For you" text the same way. |
| `narrative.guidance` on a gate, trigger, quest, or objective | Nobody | `osrlib` never reads it and bxvtt doesn't show it anywhere ([#98](https://github.com/mmacy/bxvtt/issues/98)). |

A trigger that fires on `area_entered` runs after the engine has opened the area's keyed encounter. In a test run, the feed showed the encounter and the monsters' attack before the trigger line. A trigger can end the encounter afterward with an `end_encounter` consequence, as `gate_surrenders` does in `adventures/src/the-toll-bridge.mjs`, but it can't stop the encounter from opening. A keyed encounter also opens again each time the party walks into its area until the party slays or drives off every monster, or a trigger resolves the area ([osrlib-python#476](https://github.com/mmacy/osrlib-python/issues/476) and [osrlib-python#483](https://github.com/mmacy/osrlib-python/issues/483)). Don't rely on a trigger to clear a room before its monsters act.

### Quests and objectives

| Part | Who reads it | When |
| --- | --- | --- |
| Quest `name`, and `narrative.offer` | Players | When the quest activates. The offer joins the journal and shows on the quest's card. The referee reads the offer on the Story tab. |
| Quest and objective `narrative.speaker` | Players | The feed attributes each quest and objective line's text to the speaker, such as "New quest: Silence the bell. Sister Halda says, “…”". The quest's card in the Journal reads "From" and the speaker. |
| Quest `narrative.completion` | Players | When the quest completes. |
| Objective `name` | Players once revealed | A hidden objective is referee only until `reveal_when` is met or the referee reveals it. |
| Objective `narrative.offer` | Players | When the objective is revealed. |
| Objective `narrative.progress` | Players | When the objective completes. |
| Quest `narrative.progress` and `journal`, and objective `narrative.journal` and `completion` | Nobody | `osrlib` ignores these beats on a quest or an objective. |
| Quest `activation`, objective `when` and `reveal_when`, and `rewards` | Referee only | The Story tab. |

### Monsters and items

| Part | Who reads it | When |
| --- | --- | --- |
| Keyed encounter `requires`, `party_aware`, `stance`, `stance_fixed`, `distance_feet`, and `carried_treasure`, and a keyed monster's `hit_points` | Referee only | The area details. Players see only what follows: whether the monsters appear, where they stand, how they react, and what they drop. |
| A custom monster's `display_name` and `display_name_plural` | Players | When the party meets it, in the encounter panel and the feed. |
| A custom monster's `name`, `intro`, statistics, and template `id` | Referee only | The monster's statistics are in the referee's view of the encounter. The compendium reads bxapi's built-in catalog, which doesn't include an adventure's custom monsters. |
| A custom item's `name` | Players | In an inventory or a feed line once a character carries it. A name that starts with a capital and holds a capitalized possessive, such as "Prior's iron key", reads as written with no article in the feed. To get an article, write the name as "the prior's iron key". A name that starts with "The" reads with a lower-case "the" in the middle of a sentence. |

### Where private text reaches players

These cases send a player's browser text that an author might expect to stay private. The interface doesn't print them, except where the entry says it does.

- **The name and dungeon names of the adventure being played:** `GET /api/tables/{table_id}/adventures` answers a player with no adventure before a game starts, and during a game with the adventure being played, reduced to its `name` and each dungeon's `id` and `name`. The description, hooks, recommended party, and town fields are empty. The town's list of destinations and the level switcher read the dungeon names, so a player knows each dungeon's name from the start of the game, before the party enters it. The server tells referees alone when a referee uploads an adventure, so a player never reads the name of one the table hasn't played.
- **Authored area IDs:** A player view lists each entered area with its `id`, and events name areas by ID (`location_entered`). A trap's `trap` event and a search's `search_completed` event carry no authored ID in a player's copy: the server removes `trap_ref` and `found`, and names a room trap's area by its `area_handle`, which matches the `handle` that the view lists for each area the party has entered. bxapi's English line for each event also reaches the browser in the entry's `messages`, and those lines contain IDs, such as "The party enters area shrine" and "A trap springs (crypt:1:shrine)". The feed shows the text layer's wording instead, which names the area by its `name` ([#100](https://github.com/mmacy/bxvtt/issues/100)).
- **Authored cache IDs after emptying:** `emptied_caches` in the player view lists `{dungeon}:{level}:{id}` for each cache the party emptied ([osrlib-python#322](https://github.com/mmacy/osrlib-python/issues/322)).
- **Quest and objective IDs, and custom item IDs:** The player view and the quest events name them.
- **A custom monster's family and categories:** Each group in the player view has `family_id` and `categories`, such as `undead`, that come from the template, even when `display_name` disguises the monster.

Remove a line from this section when its issue is fixed.

## Validate and play-test with `check.mjs`

Before running a new or edited adventure for players, test it end to end against a running `bxapi` instance with `adventures/tools/check.mjs`. The script requires Node.js 24 (no extra packages) and a `bxapi` server that accepts referee commands, such as one started with `npm run dev:bxapi` on port 8651 or `BXAPI_ALLOW_ANONYMOUS=true uv run bxapi` on port 8640:

```sh
# Check every file in adventures/ against BXAPI_URL (default http://127.0.0.1:8651)
node adventures/tools/check.mjs

# Check one custom file against bxapi on port 8640
node adventures/tools/check.mjs path/to/my-crypt.json --url http://127.0.0.1:8640

# Omit ASCII level maps from the output
node adventures/tools/check.mjs --no-maps

# Give the test party 1,200 hit points each (default 600), and stop a run that takes over 30 minutes
node adventures/tools/check.mjs path/to/my-crypt.json --party-hp 1200 --minutes 30
```

`CHECK_PARTY_HP` and `CHECK_MINUTES` set the same two options. Without `--minutes`, a run has no time limit. With it, the checker deletes its sessions and uploads and exits with status `2` when the time is up.

### What `check.mjs` verifies

For each JSON file, the checker runs static graph analysis followed by automated play sessions using a temporary party of four level-8 characters with 600 hit points each, whose fighter wields a `sword_plus_1` so the party can harm a monster that only magic harms:

1. **Schema validation:** Posts the document to `POST /v1/adventures/validate` and halts on any `osrlib` schema or reference error.
2. **ASCII map rendering:** Prints each level (unless `--no-maps` is passed) using these symbols: `EN` (entrance), numbers (keyed areas listed in the legend below), `D` (normal door), `K` (stuck door), `L` (locked door), `S` (secret door), `G` (gated door), `O` (open door), `P` (walk-through passage), `up` / `dn` (stairs), `td` (trapdoor), and `ch` (chute).
3. **Entrance reachability:** Walks a breadth-first search from each entrance across open edges, doors, passages, stairs, trapdoors, and trap chutes, failing if any keyed area is unreachable and noting isolated corridor cells.
4. **Door and transition landings:** Verifies that every level transition and trap chute arrives on a carved floor cell within map bounds rather than solid rock, and notes one-way drops.
5. **Live transitions:** Uploads the adventure, satisfies any item or flag gates, steps through every staircase, trapdoor, chute, and passage, and confirms the party arrives at `to_position`.
6. **Live keyed encounters:** Walks into every room with keyed monsters and verifies that an encounter or battle starts for that area.
7. **Live triggers:** Opens an isolated session per trigger, satisfies its `when` event and `conditions` recursively, and verifies that the trigger appears in `fired_triggers`.
8. **Live quests:** Opens a session per quest, triggers activation, reveals hidden objectives, completes objectives in order until `bxapi` completes the quest, and confirms that any quest with `concludes_adventure: true` transitions the session to `victory`. The report counts the objectives that were complete when the quest completed, so a quest with `completion: "any"` reads "complete after objective `reach_hall` (1 of 2)" and a quest with `completion: "all"` reads "all 3 objectives complete".

To make a flag, an item, or a monster defeat happen, the checker plays the way a party would and falls back to what the referee does when play can't do it. For a flag it tries each trigger that sets the value, the ones that don't wait on another flag first, and follows a ring of triggers (a visit counter that wraps from its last value to its first) once. A trigger that waits for a write of a flag gets one: when the flag already holds the value, the checker writes it again, because a write that came before the trigger's conditions held doesn't count. For an item it takes it from a cache, then from a trigger that grants it. For a monster defeat it fights the keyed encounter, or spawns the monster in a dungeon when no area keys it. When nothing in the adventure can do it, such as a flag only the referee sets on the Story tab, the checker sets the flag or grants the item with the referee's command and prints a `note` line that says so, once for each document.

The checker leaves these decisions to `bxapi`: whether the document is valid, whether an encounter starts, whether a trigger fires, whether a quest completes, and whether a monster falls. It decides a few things itself. It reads the map to find reachable areas and the cell where each approach enters an area. It guesses that an adventure item reached the party when an inventory lists its ID, and it orders the triggers it tries by how many conditions they have. It also assumes the party can defeat a monster with a magic sword and 600 hit points each, and when `bxapi` ends no battle in 80 rounds, or the party dies, the check fails with that reason. A monster that only silver harms fails that check, as does one that deals more damage than the party's `--party-hp` before it falls.

Every check prints `ok`, `note`, or `FAIL`. In a `finally` block, the tool deletes every temporary session and uploaded adventure it created on `bxapi`, then exits with status `0` if all checks passed or `1` if any check failed.

### Validate schema only with curl

To run a fast schema check without play-testing sessions, post the JSON file directly to `bxapi`:

```sh
curl -sS -X POST http://127.0.0.1:8651/v1/adventures/validate -H "Content-Type: application/json" --data-binary @path/to/my-crypt.json
```

A valid adventure returns `"valid":true`.

## Specification references

- **osrlib adventure models:** `osrlib/crawl/adventure.py`, `dungeon.py`, `gates.py`, `triggers.py`, `quests.py`, and `narrative.py`, documented at [osrlib-python documentation](https://mmacy.github.io/osrlib-python/) (see [Building an adventure](https://mmacy.github.io/osrlib-python/getting-started/building-an-adventure/) and [Gates, triggers, and quests](https://mmacy.github.io/osrlib-python/guides/gates-triggers-quests/)).
- **bxapi adventure endpoints and custom content:** The "Adventures" section of `docs/spec.md` and "Author and upload custom adventures" in `docs/client-guide.md` in the [bxapi repository](https://github.com/mmacy/bxapi).
