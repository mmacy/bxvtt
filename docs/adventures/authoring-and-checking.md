---
title: Author and validate adventures
sidebar_label: Author and validate
description: Script dungeon maps and quests with adventures/tools/build.mjs and play-test reachability, encounters, triggers, and quests with check.mjs.
sidebar_position: 2
---

# Author and validate adventures

You can author `osrlib` adventure documents with visual editors (`osr-editor` or `osr-forge`), write JSON against the `osrlib` schema, or build adventures from JavaScript scripts using the tooling in `adventures/tools/`.

For advice on rooms, people, and choices that work without a referee, see [Design an adventure for play with no referee](designing-for-no-referee.md).

## Build adventures from scripts

Edit the samples in `adventures/src/the-drowned-bell.mjs`, `adventures/src/the-toll-bridge.mjs` and `adventures/src/the-second-ram.mjs`. Don't edit the JSON files in `adventures/`. The build script writes a file for each module in `adventures/src/` that exports `file` and `document`. It skips shared modules such as `kingsway.mjs` and `named-monsters.mjs`. The helper functions are in `adventures/tools/lib.mjs`.

The build reads the `osrlib` version from `GET /v1/meta` and writes it into each document's `engine_version`. Start `bxapi` with `npm run dev:bxapi` on port 8651 or use `--url` to specify another server. Run `node adventures/tools/build.mjs` from the repository root:

```sh
node adventures/tools/build.mjs                                  # writes adventures/*.json
node adventures/tools/build.mjs --maps                           # writes JSON and prints ASCII maps of every level
node adventures/tools/build.mjs --url http://127.0.0.1:8655      # reads the version from a bxapi on another port (or set BXAPI_URL)
node adventures/tools/build.mjs --engine-version 2.36.0          # stamps a version and asks no server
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

### Put an adventure on a wilderness map

Include the map in the adventure file you add to bxvtt. Put the hex map and its towns in `payload.setting`. If you have a separate setting document, copy its `payload` there. Use `payload.placement` to choose the home town and put the dungeon entrances on the map. Give the checker the whole adventure file. To [share a map across adventures](shared-adventures.md#share-a-wilderness-map), use the same setting in each document and give each adventure its own placement.

In **The Old Crypt** above, remove `travel_turns` from `town` and add these fields beside `town` and `dungeons`. The party starts in Oakhaven and knows Mill Road. It discovers the entrance when it reaches hex `0301`.

```json
{
  "setting": {
    "id": "moor",
    "name": "The Moor",
    "region": {
      "rows": ["SPP"],
      "legend": { "S": "settled", "P": "clear" },
      "routes": [{ "kind": "road", "name": "Mill Road", "path": ["0101", "0201", "0301"] }],
      "charted": ["0101", "0201", "0301"]
    },
    "towns": [
      { "id": "oak", "at": "0101", "town": { "name": "Oakhaven", "description": "A quiet crossroads village." } }
    ]
  },
  "placement": {
    "town": "oak",
    "dungeons": { "crypt": { "at": "0301", "charted": false } }
  }
}
```

- Each character in `region.rows` stands for one hex. The first two digits of an address give the column and the last two give the row. Both start at 01. Add named places under `region.places` and wandering encounters under `region.zones`. Give a place a `description` for the players if you write `referee_notes`.
- Set `placement.town` to the ID of the home town. Put the town's name, description, services, prices and hiring rules in its `setting.towns` entry. Supply `payload.town` too. bxapi adds its features and named candidates for hire to the home town. The party marches on the map, so omit `travel_turns`.
- Use dungeon IDs as keys in `placement.dungeons`. You can omit a dungeon that the party reaches only through another dungeon. A wilderness adventure can also have no dungeons.
- `region.charted` lists the hexes the party knows at the start. Each site's `charted` controls its entrance separately and defaults to `true`. Set it to `false` for discovery on arrival. Use `shown_when` to hide the entrance until a condition holds.
- A trigger or quest can match arrival on a hex with `{ "pattern_type": "hex_entered", "at": "0201" }`. Setting out from town on that hex doesn't count as an arrival.

For a working example, see `adventures/src/kingsway.mjs` for the country, towns and wandering monsters. In `adventures/src/the-toll-bridge.mjs`, look for `placement` and the `gibbet_watch` trigger. The same file shows [how to make the trip home an objective](#win-the-adventure). [Check the march out and home](#check-the-march-out-and-home) before you offer the adventure to players.

### How `LevelBuilder` maps work

Each dungeon level starts as an ASCII grid where each character represents one 10-foot cell (`x` increases east from `0` at the left; `y` increases south from `0` at the top):

- `#` and spaces represent solid rock.
- Adjacent cells with the **same** character connect via open edges, while adjacent cells with **different** characters are separated by walls.
- Characters registered with `area()` become keyed dungeon rooms; any other non-rock character becomes an unkeyed corridor cell.
- Helper methods (`open()`, `wall()`, `door()`, `join()`, `feature()`, and `transition()`) carve doors, secret passages, treasure caches, traps, stairs, trapdoors, and chutes by `(x, y)` coordinates and cardinal direction (`north`, `east`, `south`, `west`).
- Document helpers (`coins`, `valuable`, `monsters`, `wanderingTable`, `trap`, `featureUse`, `gate`, `hasItem`, `flagEquals`, `keyedGroup`, `trapState`, `narrative`, `section`, `npc`, `faction`, `character`, `candidate`, `retainers`, `prose`, and `envelope`) assemble the complete `osrlib` schema v7 envelope.

### Design tips for multiplayer fog of war

- **Write each feature's `description` for the players:** The player view shows a feature's authored `description` to every player once the feature is in sight, and for a treasure cache that's before anyone opens it and after the party empties it. Describe the container and where it stands, such as "A rusted iron box sits under the collapsed shelf." When that text is wrong for an empty cache, set `description_emptied`. Don't list the contents, name a magic item or identify a potion, or describe a trap the party hasn't found.
- **Give a room another text when its first one stops being true:** Players read a room's `description` on every visit, so a room that says "Two bandits snore in the bunks" still says so after they're gone. List the other texts in `description_when`, each with a `condition` and a `text`. The players read the first one whose condition holds. `keyedGroup` with `gone` covers monsters that died, fled, or were sent away, `flagEquals` covers a change that a trigger makes, and `trapState` covers a trap that has sprung. No condition reads an emptied cache. When a room's text names something in one, give a `valuable` in the cache an `id`, its sixth argument, and set a flag from a trigger on `item_acquired`. See the pay chest in `the-second-ram.mjs` for an example of text that changes with a flag.
- **Write what only the referee should know in `referee_notes`:** A feature's `referee_notes` is text for the referee alone, such as what a cache holds, whose money it is, or how its trap is hidden. `osrlib` never reads it and no rule depends on it. The server sends it to referees inside the adventure document, and the player view never contains it. Put the contents themselves in the cache's `coins`, `item_ids`, `magic_item_ids`, and `valuables`, and the trap in `trap`. The caches in the sample adventures show the split.
- **Set `phrase` on a named valuable when the default reads wrong:** A `valuable` with a `name` shows by that name in lists, such as an inventory row that reads `Silver altar candlestick`. In a story line, such as "Wren takes a silver altar candlestick.", it shows by its `phrase`. When you leave `phrase` out, `osrlib` lowers the first letter of the name and puts `a` or `an` in front, and it keeps a leading `the`, `a`, or `an` in lowercase. Set `phrase` for a proper name (`Ossor's Eye`), for a name that takes `the` (`the abbot's gold ring` for `Abbot's gold ring`, because the default reads "an abbot's gold ring"), for a plural, and for a name whose first letter gives the wrong article (`a unicorn-horn cup`). The `valuable` helper takes `phrase` as its fifth argument: `valuable('jewellery', "Abbot's gold ring", 150, 0, "the abbot's gold ring")`. `osrlib` trims the spaces around a name and a phrase, and treats a name of spaces alone as no name. A gem or jewellery piece with no name reads by its kind, as "a gem".
- **Move referee text out of an older adventure's descriptions:** An adventure written before `referee_notes` existed might list a cache's contents or describe its trap in `description`, where every player reads it. Read every feature `description` before you run such an adventure for players, and move that text to `referee_notes`.
- **Keep authored IDs neutral:** Players name a cache by an opaque `feature:` handle from the player view, and the server refuses a player's treasure command that names a raw `id`. Authored IDs still reach a player's browser in other places, and [Where private text reaches players](#where-private-text-reaches-players) lists them. Choose an `id` such as `altar_box` or `east_hall`, not `trapped_false_bottom` or `lich_crypt`.
- **Set `family_id` on disguised custom monsters:** When an adventure bundles a custom monster whose template ID would give away a plot twist, set `family_id` on the template (see `drowned_prior` in `adventures/src/the-drowned-bell.mjs`) so player-visible group labels and monster names do not unmask it early. The `family_id` and the monster's categories reach the player's browser with each group, so choose a `family_id` that doesn't give the twist away either. To disguise a monster until it dies, set `appears_as` instead, as [Disguise a monster](#disguise-a-monster) describes.

### Name dungeons, levels, and rooms

Players read dungeon, level, and room names in the middle of the story's sentences, so write each one to read correctly there:

- **Level names:** A level's `name` is the level's own name, such as `"The Catacombs"` or `"Hollowdeep"`. Players see it in the story, the map's level selector, and the journal's opening once the party has reached the level. In a story sentence the name prints as you wrote it, with only a leading `The` lowered: "The party descends to the Catacombs in the Old Saltworks." bxvtt adds no article to a level's name, so write `"The "` in front of a name that takes one. Don't end a name with a full stop or a question mark, because the name prints inside a sentence. A level with no name reads as **Level 2** on the map, and in the journal when it has a description. The journal leaves out an unnamed level with no description. In the story, a level with no name reads as "level 2": "The party descends to level 2 of the Old Saltworks." Write the name so that "{level} in {dungeon}" is true, because the story always reads that way, and the level selector does too when the party has entered two or more dungeons, as in **The Catacombs in the Old Saltworks**. A level named the same as its dungeon is named once: "The party enters the Old Saltworks."
- **Leave the number out of a level's name:** The level's `number` already states it, so `"Level 2: The Crypts"` states the number twice. bxvtt adds the number where a reader needs it, such as in the adventure module's heading over a level's page. `check.mjs` warns about a level whose name starts with `Level` and a number, such as `Level 2`, `Level IV`, or `Level two`.
- **Dungeon names:** Write `"The "` in front of a dungeon name that takes an article, such as `"The Isle of Gulls"`. bxvtt still adds `the` in front of some dungeon names without one ([#176](https://github.com/mmacy/bxvtt/issues/176)), so read a story line that names a new dungeon before you publish the adventure. A one-word name such as `"Blackmoor"` reads as "the blackmoor", so write it with `"The "` or name the dungeon in two words.
- **Room names:** Write a room's `name` in sentence case without `"The "`, because bxvtt adds `the` in the middle of a sentence: `"Gallery mouth"` reads "The party enters the gallery mouth."

### Leave key numbers out of room names

The referee map numbers a level's rooms from 1, in the order the level's `areas` lists them. Leave a printed module's key number out of `area.name`, or the number shows twice beside the map's own. In `referee_notes`, refer to another room by its name or by that number. `osrlib` has no field yet for a printed key such as `23a` ([osrlib-python#708](https://github.com/mmacy/osrlib-python/issues/708)).

### Add a custom wandering monster table

A level's `wandering.table` is either `null` or a table of your own. With `null`, the engine rolls the standard table for the level's `number`. Your own table can use other dice than a d20: set `dice`, and give each row the range of totals it covers, from `roll` to `roll_max`. A row that covers one total has a `roll_max` of `null`. The rows have to cover every total of the dice in order, with no gap and no overlap, and the dice can roll at most 100.

`wanderingTable(id, label, levelNumber, rows, { dice })` writes a table from rows of `[lowest total, highest total, name, monster IDs or 'npc:basic', number appearing, condition]`. The condition is optional. While it doesn't hold, the row brings no monsters. Give one to creatures that can be gone for good, so that a band doesn't wander after its chief is beaten. The function throws an error when the rows leave a gap or overlap:

```js
const deck = wanderingTable(
  'deck',
  'The Deck',
  1,
  [
    [2, 2, 'Giant crab', 'crab_giant', 1],
    [3, 5, 'Wolves', 'normal_wolf', '1d2'],
    [6, 8, 'Bandits on their rounds', 'bandit', '1d4', flagEquals('bridge.captain', 'beaten', { negate: true })],
    [9, 12, 'Giant bats', 'giant_bat', '1d3'],
  ],
  { dice: '2d6' },
);
```

On `1d100`, a row such as `[31, 55, ...]` covers 31 to 55. Without `dice`, the table is rolled on `1d20`. bxvtt prints a range as "31 to 55". The Toll at Crookback Bridge rolls the Deck's table on 2d6 and the Pier's on 1d6, and The Drowned Bell rolls on a d20 with ranged rows.

Give a table the same `label` as its level's `name`, and bxvtt doesn't repeat it beside the level's name. Write a different label only when it tells the referee something that the level's name doesn't, such as `"Upper halls"` for one table that serves two levels.

## Write text for the referee

A printed module tells the referee more than it tells the players. Put that text in these fields, which `osrlib` never reads and the player view never contains:

- **`referee_notes` on the town, a dungeon, a level, an area, and a feature:** What the referee needs at that place. Put the most urgent fact first. On an area, follow the order most modules use: what the referee needs to know, then what the creatures do, then the treasure. On a level, open with what every room shares, such as the walls, the doors, the light, and the hazards.
- **`referee_sections`:** The adventure's headed sections, in your order. Each has a `kind` (`background`, `synopsis`, `running`, `approach`, `aftermath`, or `other`), a `title`, which can be empty, and a `text`, which can't.
- **`roster`:** The adventure's NPCs and factions. Each entry has an `id` that is unique in the roster, a `name`, a `kind` (`npc` or `faction`), and `referee_notes` that say who the entry is, what it wants, and what it knows.

Keep a level's `guidance` for instructions to a narrator, such as the mood of a place, and put the module's own text in `referee_notes`.

`LevelBuilder.area()` and `LevelBuilder.build()` take `referee_notes`, and `section`, `npc`, `faction`, and `prose` write the rest. `prose` joins paragraphs with a blank line, and turns an array into a list of lines that start with `- ` after a lead line:

```js
level.area('S', {
  id: 'sluice_room',
  name: 'Sluice room',
  description: 'A great wooden winch fills this room.',
  referee_notes: 'When the party turns the winch, the sluice runs and the flooded stair drains.',
});

level.build({
  entrance: [1, 1],
  wandering,
  name: 'The Crypts',
  description: 'These are the crypts of the priory, below the Undercroft.',
  referee_notes: prose(['What every room on this level shares:', 'Walls: dressed stone.', 'Light: none.']),
});

export const document = envelope({
  // ...
  referee_sections: [section('background', 'The priory and the bell', 'The priory stood on the Holm for three hundred years.')],
  roster: [
    npc('mother-aldis', 'Mother Aldis', 'The priest of the temple. She wants the bell silenced.'),
    faction('drain-folk', 'The Drain Folk', 'Kobolds who trade what they know for food.'),
  ],
});
```

The server sends all of this text to referees alone, in the adventure document. The referee's panel shows the `referee_notes` of an area, a feature, a level, and the town. It shows a level's `guidance` under **Narration notes** only when the level has no `referee_notes`. The adventure module shows every field, a dungeon's `referee_notes`, `referee_sections`, and `roster` included, and a referee can read it in the lobby before a game starts. `check.mjs` counts the text for the referee in each document it checks. The sample adventures use every field.

## Add people for hire and companions

A town can have people for hire, and an adventure can have characters who join the party.

- **`town.retainers`:** What happens when the party looks for retainers. `candidates` are the people the adventure names, who all answer the first search. `applicants_dice` is how many other people a search finds, and `search_fee_gp` is what it costs. A town with no `retainers` finds 1d4-1 people for free.
- **`characters`:** The people who can join as companions. Each has an `id`, a `name`, a `class_id` (a built-in class or `normal_human`), a `level`, and the `xp_share_pct` they keep of each experience award.

```js
export const document = envelope({
  // ...
  town: {
    // ...
    retainers: retainers({
      applicants_dice: '1d4-2',
      search_fee_gp: 2,
      candidates: [
        { id: 'wilf-garth', name: 'Wilf Garth', class_id: 'normal_human', item_ids: ['club', 'lantern'], wage_cp_per_day: 100, treasure_share_pct: 0 },
      ],
    }),
  },
  characters: [
    character({ id: 'ambrose-tew', name: 'Ambrose Tew', class_id: 'magic_user', item_ids: ['dagger'], xp_share_pct: 50, appears_as: 'normal_human' }),
  ],
  triggers: [
    {
      id: 'deal_made',
      when: { pattern_type: 'flag_set', key: 'clerk', value: 'bought' },
      conditions: [],
      repeatable: false,
      consequences: [{ command_type: 'join_party', source: null, character_ref: 'ambrose-tew' }],
      narrative: narrative({ fired: 'Ambrose Tew joins the party.' }),
    },
  ],
});
```

- **Gear:** Each ID in `item_ids` gives the lot the store sells, so one `torch` is six torches. Leave `item_ids` out for the class's usual gear, or write `[]` for none.
- **What bxapi rolls:** Leave out a character's `scores`, `hit_points`, or `alignment`, or a candidate's wage or share of treasure, and `bxapi` rolls it or uses the usual one.
- **A disguise:** The players see the class in `appears_as` while the referee runs the companion.
- **Joining and leaving:** `join_party` and `leave_party` consequences name the character in `character_ref`. During an encounter, they wait until it ends. A character joins once. Without a trigger, the referee adds the character with **Add companion**.
- **Triggers about people:** The patterns `member_joined`, `member_left`, and `member_died` can name a `character_ref`. Without one, they match any member. A character always joins as a companion, so leave out `kind`, or set it to `companion`, when `member_joined` has a `character_ref`.
- **Loyalty:** A `check_loyalty` consequence with `member_id` `@retainers` has every retainer in the party check loyalty, for a danger the rules don't know about. It does nothing in a party with no retainers.

Put what the referee needs to know about a person in `roster`, under the same name. The adventure module links the two.

## Write text for the players

Three fields hold text for the players about a place:

- **A dungeon's `description`:** What the party finds when it arrives at the dungeon.
- **A level's `name` and `description`:** The level's name, and what the party finds when it first reaches the level.

Players read each description when the party first reaches the place. The story shows the dungeon's description and then the level's, each under its place's name. The room the party landed in, with its own text, is above the story. On a phone, a panel over the map opens by itself and shows all three. Outside every room, the room's title is the level's name, or **Level** and its number when the level has none.

The player view contains each one once the party has entered the dungeon or reached the level, and never before. The story shows a dungeon's and a level's description under the line for the party's first arrival there, and the adventure's `description` under the line that starts the game. The journal's opening lists each dungeon the party has entered with its description, and under it each level the party has reached, with the level's name and description. A room's `description` shows above the story while the party is in the room. After the party's first visit it stays in the story, and a player can expand the line for a later visit to read it. Write a level's description so that it's true wherever the party arrives on the level, by any stair, trapdoor, or chute. Keep each passage to about four sentences, and describe what the characters sense. Don't tell the players what their characters do or feel, and leave whatever only the referee should know to `referee_notes`.

## Day, night, and open sky

An adventure has a clock, and a level has a kind of light. Together they decide whether the party needs a torch, and they let an adventure change when the hour changes. At Crookback Bridge, the bridge is open to the sky and the pier under it is dark. Run `node adventures/tools/build.mjs --maps` and read `adventures/src/the-toll-bridge.mjs` for a working example.

### Set the hours

Three whole-number fields on the adventure set its hours:

- **`start_hour`:** The hour of the day when play starts, from 0 (midnight) to 23. The default is 8. The clock counts from the start of play, so the hour of the day is `start_hour` plus the hours that have passed.
- **`dawn_hour`:** The hour day begins, from 0 to 23. The default is 6.
- **`dusk_hour`:** The hour night begins, from 1 to 24. The default is 18.

Day runs from `dawn_hour` up to `dusk_hour`, and night is the rest. The document is invalid when `dawn_hour` isn't earlier than `dusk_hour`. On a wilderness map, bxapi uses `setting.dawn_hour` and `setting.dusk_hour` in place of the adventure's hours. Set both on the map if you want to preserve a short winter day, for example. The hour when the party reaches a dungeon depends on the march.

`start_hour` is also where a day boundary falls for food and a monster's daily uses: each falls 24 hours after play starts, not at midnight.

The players see the hour and whether it's day, in their view and on the clock. They never read the three fields, and the numbers stay in the adventure document that only referees receive.

### Light a level

Each level has a `light` field. Pass it to `LevelBuilder.build()`, which leaves it out for a dark level:

```js
level.build({ light: 'open_sky', entrance: [1, 6], wandering, guidance });
```

- **`dark`:** The default. The party sees only by the light it carries.
- **`daylight`:** The level is lit at every hour, as a sunlit cavern is.
- **`open_sky`:** The level is lit by day and dark at night, as a hillside or a courtyard is. The party needs no torch from `dawn_hour` until `dusk_hour`, and needs its own light for the rest of the day. A darkness effect on a member can still leave that member in the dark by day.

On a lit level, the party can search, read, and pick locks without a torch, and it sees every cell that sight reaches, with no limit from a light's radius. Walls and shut doors still stop sight. A torch or lantern still burns down once lit. In a battle by day, monsters that hate the sun, such as orcs and goblins, fight at a penalty.

Level light belongs to a whole level, so put a place that the sky doesn't reach on its own level, and join the two with stairs or a passage. The Toll keeps the bridge on level 1 (`open_sky`) and the pier undercroft and smugglers' hole on level 2 (`dark`), joined by the iron ladder.

When the clock reaches `dawn_hour` or `dusk_hour` while the party stands on an `open_sky` level, every player's story shows a line that says the light changed. On a `daylight` or `dark` level, or in town, the players read no such line, and they learn the hour only from the clock. A player's view also states each explored level's `light`.

### Test the hour in a gate or trigger

A `time_of_day` condition holds by day or by night. It goes wherever a condition goes: a gate's `condition`, a trigger's `conditions`, and a quest clause.

```json
{ "condition_type": "time_of_day", "period": "night" }
```

Set `period` to `"day"` or `"night"`, and add `"negate": true` to reverse it. A gate with the condition refuses a party at the wrong hour with its `narrative.refusal`, which the player who tried reads. The condition itself, like every condition, is for the referee.

A trigger can also fire when the hour changes. Give it the `dawn_dusk` pattern in `when` and set `moment` to `"dawn"` or `"dusk"`:

```js
{
  id: 'night_falls',
  when: { pattern_type: 'dawn_dusk', moment: 'dusk' },
  conditions: [],
  repeatable: true,
  consequences: [{ command_type: 'set_flag', source: null, key: 'bridge.watch', value: 'night' }],
  narrative: narrative({
    fired: 'The bandits light their lamps and double the watch.',
    journal: 'Lamps flicker on in the toll tower.',
  }),
}
```

A second trigger with `moment: 'dawn'` sets the flag back to `day`, and a gate or trigger elsewhere reads the flag with `flagEquals`. Set `repeatable` to `true`, because the pattern matches at every dawn and dusk the clock passes. A command that passes several, such as a night's rest, fires a repeatable trigger once for each, in order, and a trigger that isn't repeatable fires on the first. The pattern matches in town and underground, and on every kind of level. A `time_of_day` condition on the same trigger reads the hour when the command ended, not the hour of the dawn or dusk.

The document is invalid when it has a `dawn_dusk` pattern and the day has no dawn or dusk, that is, when `dawn_hour` is 0 and `dusk_hour` is 24.

The pattern and the `moment` are for the referee. The players read only the trigger's `narrative.journal`, and they read it wherever the party stands when the clock reaches the hour, including in town, so write it to make sense there.

### Make a trigger fire on some of its matches

Set `chance_in_six` on a trigger, from 1 to 5, to make it fire on only that many matches in six. For example, `"chance_in_six": 2` on an `area_entered` trigger fires on two entries in six.

The roll comes after every other test. The session rolls a six-sided die only when the pattern matches, the trigger hasn't fired or is repeatable, and every condition holds. On a roll at or under the chance, the trigger fires. On a higher roll, nothing happens, the trigger doesn't count as fired, and a trigger that fires once can still fire at a later match. Leave `chance_in_six` out for a trigger that always fires, because 6 isn't a valid value.

The roll is a referee event, so players never see the chance or the roll. They read the trigger's `narrative.journal` when it fires and nothing when it doesn't.

### Disguise a monster

Set `appears_as` on a custom monster to the `id` of another template. The players see the monster as that template while it lives: its name, its `family_id`, and its categories. The rules still use the monster's own template, so its Hit Dice, attacks, and saving throws apply, and what a player sees happen can still give it away, such as a *sleep* spell that fails.

```js
named('medium', {
  id: 'toll_clerk',
  name: 'Toll clerk',
  display_name: 'ink-stained clerk',
  display_name_plural: 'ink-stained clerks',
  appears_as: 'normal_human',
}),
```

When a disguised monster dies, the players read a line that says what it was, and from then on they see its own name, family, and categories. The template named in `appears_as` has to exist, can't be the monster's own template, and can't be disguised itself, or the document is invalid. The older method, a different `family_id` and `display_name` on the template, still works, but it shows the monster's own categories and never ends.

### Set a monster's morale for a leader or a lair

Two fields change the morale score that a group of monsters checks against in a battle. Some SRD monsters have a second score: an orc checks at 6, or 8 with a leader, and a roc at 10, or 12 in its lair.

- **`leader_line`:** A line of a keyed encounter's `monsters` can name the line that leads it, by its position in the list, starting at 0. A group from the line checks at the leader score while a monster of the leader's line stands, and at its usual score once the leader falls or flees. A monster with no second score ignores it. The line can't name itself or a line that leads back to it.
- **`in_lair`:** Set it to `true` on a keyed encounter when the party meets the monsters in their lair. The encounter's monsters check at the lair score. Monsters that the referee adds to the encounter later check at their usual score.

```js
encounter: monsters(
  [
    ['orc', 4, { leader_line: 1 }],
    ['orc', 1],
  ],
  { in_lair: true },
),
```

Players never see either field. They see the monsters stand and fight or turn and run.

## Win the adventure

Set `concludes_adventure: true` on the last quest. Choose when the party wins with `wins_on`.

- `"completion"` ends the adventure when the party completes the quest, even underground.
- `"return"` requires the party to be home with no expedition open. With `ruleset.winning_town` set to `"any"`, the party can win in any town. The story and **Quests** tell the players where to return. Write `narrative.completion` for the **Victory** screen.

Schemas 6 and 7 default to `"return"`. For schema 5 and earlier, bxapi uses `"completion"` even if you write `"return"`. Set the ending explicitly when you upgrade an older file.

If you want the party to collect its reward in town, make the homecoming an objective. Give it a `name` and a `when.pattern` of `{ "pattern_type": "town_entered" }`. Omit `town_id` for home. In `when.conditions`, require the flags or items the party earns on the way. An early visit then leaves the objective open. In [The Toll at Crookback Bridge](included-adventures.md#the-toll-at-crookback-bridge), `bring_word_home` checks both the captain and the portcullis. The quest uses `wins_on: "completion"` because entering Wethercote completes the last objective. Staddon can end an expedition without completing that objective.

## Who sees what

Each part of an adventure document has a reader: the players, only the referee, or nobody. This section lists them. Each row comes from the `osrlib` views, the bxvtt server's player projection (`packages/shared/src/protocol/redact.ts` and the routes in `apps/server/src`), and a played test game of an adventure whose every text was a unique marker, which showed which markers the server sent to a player.

"Players" means every member of the table, and a player's browser shows the text when the row says so. "Referee only" means the server sends it to referees alone. "Nobody" means no part of bxvtt shows the text, though it stays in the adventure document. In the [referee panel](../refereeing/running-the-game.md#tour-the-referee-panel), **Now** shows the party's current place, **Key** shows every area, **Quests** lists the quests, flags, gates and triggers, and **Log** shows the referee's events.

### Adventure, town, and dungeon

| Part | Who reads it | When |
| --- | --- | --- |
| `name`, `description` | Players | The Journal shows the description from the start of the game, and the story shows it under the line that starts the game. Everyone on the server reads both on the home page when the file is in the server's `adventures/` directory. The referee also reads both in the lobby's adventure picker. A player's adventure list at a table holds the name, and only while the game plays this adventure. |
| `hooks` | Players with no referee, otherwise referee only | With no referee, the invitation and the adventure's page list them under **Why go**. At a table with a referee, the lobby's adventure picker and the Now tab show them to the referee while the party is in town, and players read a hook only when the referee adds it to the journal with **Add to journal**, in the words the referee confirms. |
| `start_hour`, `dawn_hour`, `dusk_hour` | Referee only | Players read the hour and whether it's day from their view, so they learn the day's length by watching the clock. They never receive the three fields. |
| `setting.name` | Players | Before play, the adventure's **About** section shows the map's name. Players see the chart when they play. |
| `town.name`, `town.description` | Players | The adventure's page shows the home town before play. On a map, bxapi uses the town in `setting.towns` that you choose with `placement.town`. During play, players read the town's name and description on the town screen and in the Journal. |
| `town.services` | Players | Players read the services on the town screen and in the Journal. |
| `town.offered_services` | Players | On the town screen, a card for each entry with its `name` and `description`. The town offers no other services. A town with no entries has a general card for every kind of service. |
| `town.features` | Players in part | On the town screen, under **People and places**: the `description`, and each use's `label` and `price`. Players don't receive a feature or a use whose `shown_when` conditions aren't met, and `referee_notes` go to referees alone. |
| `town.retainers` | Players in part | Players learn who is for hire when a search finds them: the name, the class and level, and what the person asks. The whole field is in the adventure module and on the Now tab for the referee. |
| `characters` | Referee only | In the adventure module, on the Now tab, and under **Add a companion** on the Act tab. Once a companion joins, players see the name, the class in `appears_as`, and what the party can see the companion wear and hold. |
| `dungeons[].name` | Players | The adventure's page omits dungeons. Without a wilderness map, players see all destinations in town. On a map, bxapi lists only charted entrances without `shown_when` for the lobby. The story names the dungeon on entry. |
| `dungeons[].description` | Players | The story, under the line for the party's first arrival at the dungeon, and the journal's opening, once the party has entered the dungeon. |
| Level `name` | Players | The story's lines for entering the dungeon and changing level, the detail of a room's line, the map's level selector, the room's title outside every room, and the journal's opening, once the party has reached the level. It also heads the level's description in the story. A level with no name reads as **Level** and its number. The referee's panel names the level from the start of the game: in the status strip, in the Key, in the Act tab's lists of areas, as a way out's destination, and as a gate's place on the Quests tab. |
| Level `description` | Players | The story, under the line for the party's first arrival at the level, and the journal's opening, once the party has reached the level. |
| `referee_sections`, `roster` | Referee only | In the adventure module, from the adventure document, which the server sends to referees alone. |
| `referee_notes` on the town | Referee only | The Now tab while the party is in town, and the adventure module. |
| `referee_notes` on a level | Referee only | The level's block on the Now tab while the party is on the level, on the Key tab, and in the adventure module. |
| `referee_notes` on a dungeon | Referee only | In the adventure module, from the adventure document, which the server sends to referees alone. |
| Level `guidance` | Referee only | The level's block on the Now and Key tabs, under **Narration notes**, only when the level has no `referee_notes`, and the adventure module. |
| Level `light` | Players | Each explored level's `light` is in a player's view. On an `open_sky` level, the story also says when dawn or dusk changes the light. |
| Wandering table `label` | Referee only | The Now and Key tabs show it with the table, and the level's chip on the referee map shows it beside the level's name. Both leave it out when it repeats the level's name or the dungeon's name. Players learn only that monsters arrive. |
| Wandering table `dice`, and each row's `name`, `roll`, and `roll_max` | Referee only | The Now and Key tabs' wandering monster table. |

### Areas, features, and traps

| Part | Who reads it | When |
| --- | --- | --- |
| Area `name`, `description` | Players | After the party enters the area. A player reads the description above the story while the party is there, and in the story afterwards. The referee reads every area in the Key tab at any time. |
| Feature `description` | Players | Once the party has entered the feature's area, and again after the party empties a cache. The area details on Now and Key show it on a parchment slip with no visible label. |
| Area `referee_notes` | Referee only | The area details on Now and Key show them under "Referee notes", after the area's description. The player view never contains them. |
| Feature `referee_notes` | Referee only | The area details on Now and Key show them under "Referee notes". The player view never contains them. |
| A cache's `coins`, `item_ids`, `magic_item_ids`, and `valuables` | Referee only until taken | The area details list them. Players learn what a cache held when the party takes it, and a valuable's `name` and `phrase` then show in lists and story lines. |
| Trap `kind`, `trigger`, `effect`, `manual`, `chance_in_six`, and `resets` | Referee only | The area details. Players learn that a trap exists when the party finds or springs it, and then read its effects as ordinary damage, save, and condition events. |
| A feature with `hidden: true` | Referee only until found | The player view leaves the cache out until a member's `secret_doors` search on its cell finds it or the referee reveals it. The story then reads "finds hidden treasure". |
| A transition with `hidden: true` | Referee only until found | The player view draws a hidden passage as a wall and leaves hidden stairs out until a `secret_doors` search on its cell finds them or the referee reveals them. |
| Door `key_item_id` and `wizard_lock_level` | Referee only | The area details. The player view marks a wizard lock only once the party knows of it, and the story says when a carried key unlocks the door. |

A treasure cache without `hidden` is in sight as soon as the party stands where it is and its area is entered. A cache in an area with a keyed encounter is guarded (`guarded`, true by default): once the party has met the area's monsters, players see the cache but can't take it, inspect it, or remove its trap until the monsters are slain or routed or the referee clears the room.

### Gates, triggers, and flags

| Part | Who reads it | When |
| --- | --- | --- |
| Gate `condition` | Referee only | The area details, under "Opens when". |
| Gate `narrative.refusal` | The player who tried | The refusal comes back to the member who tried the door or stairs, not to the table's story. The referee reads it on the door's row in the area details. |
| Gate `narrative.success` | Players | The story line for the door or stairs ends with it. |
| Trigger `when`, `conditions`, and `consequences` | Referee only | The Quests tab, and the area details list the triggers that fire in the area. A `dawn_dusk` pattern and a `time_of_day` condition are part of these. |
| Trigger `chance_in_six` and its roll | Referee only | The roll is a referee event. Players read only the trigger's `narrative.journal` when it fires. |
| Trigger `narrative.fired` ("For you") | Referee only | The Quests tab, the area details, and the referee's story line for the trigger when it fires. |
| Trigger `narrative.journal` | Players | The moment the trigger fires: it joins the party's journal and shows in the story as "Journal entry". |
| Trigger and flag IDs, flag values | Referee only | The Quests tab and the referee's story. The Quests tab shows an underscore in a flag value as a space ([#97](https://github.com/mmacy/bxvtt/issues/97)), so give a flag value no underscore. |
| Trigger `name` | Referee only | The trigger's title in the Quests tab and in the referee's story line when it fires. |
| Trigger `narrative.speaker` | Players | The `journal` entry and its story line attribute the text to the speaker, such as "Journal entry: Sister Halda says, “…”". The referee's story line for the trigger attributes the "For you" text the same way. |
| `narrative.guidance` on a gate, trigger, quest, or objective | Referee only | The Quests tab shows it under **Narration notes**. |

A trigger that fires on `area_entered` runs after the engine has opened the area's keyed encounter. In a test run, the story showed the encounter and the monsters' attack before the trigger line. A trigger can end the encounter afterward with an `end_encounter` consequence, as `gate_surrenders` does in `adventures/src/the-toll-bridge.mjs`, but it can't stop the encounter from opening. A keyed encounter also opens again each time the party walks into its area until the party slays or drives off every monster, or a trigger resolves the area ([osrlib-python#476](https://github.com/mmacy/osrlib-python/issues/476) and [osrlib-python#483](https://github.com/mmacy/osrlib-python/issues/483)). Don't rely on a trigger to clear a room before its monsters act.

### Quests and objectives

| Part | Who reads it | When |
| --- | --- | --- |
| Quest `name`, and `narrative.offer` | Players | When the quest activates. The offer joins the journal and shows on the quest's card. The referee reads the offer on the Quests tab. |
| Quest and objective `narrative.speaker` | Players | The story attributes each quest and objective line's text to the speaker, such as "New quest: Silence the bell. Sister Halda says, “…”". The quest's card in the Journal reads "From" and the speaker. |
| Quest `narrative.completion` | Players | The journal records the words when the quest ends. The story shows them for ordinary quests. For a quest that ends the adventure, **Victory** shows them when the party wins. If several quests end together and the party must return, the story gives the return instruction once and leaves their texts in the journal. |
| Quest `narrative.failure` | Players | When the quest fails. |
| Objective `name` | Players once revealed | A hidden objective is referee only until `reveal_when` is met or the referee reveals it. |
| Objective `narrative.offer` | Players | When the objective is revealed. |
| Objective `narrative.progress` | Players | When the objective completes. |
| Quest `narrative.progress` and `journal`, and objective `narrative.journal`, `completion`, and `failure` | Nobody | `osrlib` ignores these beats on a quest or an objective. |
| Quest `activation` and `failure`, objective `when` and `reveal_when`, and `rewards` | Referee only | The Quests tab. |

### Monsters and items

| Part | Who reads it | When |
| --- | --- | --- |
| Keyed encounter `requires`, `party_aware`, `stance`, `stance_fixed`, `distance_feet`, `carried_treasure`, and `in_lair`, and a keyed monster's `hit_points` and `leader_line` | Referee only | The area details. Players see only what follows: whether the monsters appear, where they stand, how they react, and what they drop. |
| A custom monster's `display_name` and `display_name_plural` | Players | When the party meets it, in the encounter panel and the story. |
| A custom monster's `appears_as` | Players see the disguise | While the monster lives, a player's view and the story show the name, family, and categories of the template that `appears_as` names, never the monster's own. When it dies, the players read what it was. |
| A custom monster's `player_intro` | Players | When the party meets it, on its card in the encounter panel. Without one, the players read no description, even when the monster has an `intro`. |
| A custom monster's `name`, `intro`, statistics, and template `id` | Referee only | The monster's statistics are in the referee's view of the encounter. The compendium reads bxapi's built-in catalog, which doesn't include an adventure's custom monsters. |
| A custom item's `name` | Players | In an inventory or a story line once a character carries it. A name that starts with a capital and holds a capitalized possessive, such as "Prior's iron key", reads as written with no article in the story. To get an article, write the name as "the prior's iron key". A name that starts with "The" reads with a lower-case "the" in the middle of a sentence. |

### Where private text reaches players

These cases send a player's browser text that an author might expect to stay private. The interface doesn't print them, except where the entry says it does.

- **The name and dungeon names of the adventure being played:** `GET /api/tables/{table_id}/adventures` answers a player with no adventure before a game starts, and during a game with the adventure being played, with its `name`, `map_name` and each listed dungeon's `id` and `name`. The description, hooks, recommended party, and town fields are empty. On a wilderness map the list leaves out entrances that the party has to find. The server tells referees alone when a referee uploads an adventure, so a player never reads the name of one the table hasn't played.
- **Authored area IDs:** A player view lists each entered area with its `id`, and events name areas by ID (`location_entered`). A trap's `trap` event and a search's `search_completed` event carry no authored ID in a player's copy: the server removes `trap_ref` and `found`, and names a room trap's area by its `area_handle`, which matches the `handle` that the view lists for each area the party has entered. bxapi's English line for each event also reaches the browser in the entry's `messages`, and those lines contain IDs, such as "The party enters area shrine" and "A trap springs (crypt:1:shrine)". The story shows the text layer's wording instead, which names the area by its `name` ([#100](https://github.com/mmacy/bxvtt/issues/100)).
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

For each JSON file, the checker runs static graph analysis followed by automated play sessions using a temporary party of five level-8 characters with 600 hit points each: a fighter, a cleric, a thief, a dwarf, and a magic-user. [Monsters that only some damage harms](#monsters-that-only-some-damage-harms) says what the party carries into a fight:

1. **Schema validation:** Posts the document to `POST /v1/adventures/validate` and halts on any `osrlib` schema or reference error. The same response lists each unknown field, a field that `osrlib` doesn't define and ignores in play. A misspelling such as `start_hours` for `start_hour` loads without an error and does nothing. The checker prints the count and the `location` of each one, such as `dungeons[0].levels[0].light_level (LevelSpec)`, and fails the run, so you fix the document before you upload it. The list holds at most 100 entries, and the count is the total.
   - For a valid document, the checker prints a count of the text for the referee, such as `Referee text: 5 sections, 6 NPCs, 4 factions, notes on 27 of 36 rooms.` It leaves the line out when the adventure has no sections, no roster, and no notes on its rooms. A low count of rooms with notes can mean that a conversion dropped the room keys.
   - It prints a `warn` line for each level whose name starts with `Level` and a number in digits, Roman numerals, or words, such as `Level 2 of the Old Saltworks is named “Level 2: The Crypts”. Leave the number out of the name. bxvtt adds it where a reader needs it.` A warning doesn't fail the run.
   - It prints a `warn` line for each custom monster that has an `intro` and no `player_intro`, because only the referee reads an `intro`.
2. **ASCII map rendering:** Prints each level (unless `--no-maps` is passed) using these symbols: `EN` (entrance), numbers (keyed areas listed in the legend below), `D` (normal door), `K` (stuck door), `L` (locked door), `S` (secret door), `G` (gated door), `O` (open door), `P` (walk-through passage), `up` / `dn` (stairs), `td` (trapdoor), and `ch` (chute).
3. **Entrance reachability:** Walks a breadth-first search from each entrance across open edges, doors, passages, stairs, trapdoors, and trap chutes, failing if any keyed area is unreachable and noting isolated corridor cells.
4. **Door and transition landings:** Verifies that every level transition and trap chute arrives on a carved floor cell within map bounds rather than solid rock, and notes one-way drops.
5. **Live transitions:** Satisfies any item or flag gates, steps through each staircase, trapdoor and passage, and confirms the party arrives at `to_position`.
6. **Live keyed encounters:** Walks into every room with keyed monsters and verifies that an encounter or battle starts for that area.
7. **Live characters:** Adds each character in `characters` to a party once and verifies that the players see the class in `appears_as`, or the true class without one. It prints a `note` line for a character whom nothing in the adventure adds, because the referee has to add them.
8. **Live triggers:** Opens an isolated session per trigger, satisfies its `when` event and `conditions` recursively, and verifies that the trigger appears in `fired_triggers`. If the checker can't bring about the event, it reports `Not checked` and gives the reason.
9. **Live quests:** Opens a session per quest, triggers activation, reveals hidden objectives, completes objectives in order until `bxapi` completes the quest, and confirms that any quest with `concludes_adventure: true` transitions the session to `victory`. For a quest that wins on return, the checker takes the party home after the quest completes. The report counts the objectives that were complete when the quest completed, so a quest with `completion: "any"` reads "complete after objective `reach_hall` (1 of 2)" and a quest with `completion: "all"` reads "all 3 objectives complete". For a quest with a `failure` clause, the checker opens a second session, makes the clause come true, and confirms that the quest fails.

### Check the march out and home

The checker prints the `unfinishable` count from bxapi's review for tactical combat with no referee. Each such finding fails the check. A `not_checked` finding counts as an unchecked review even if the party later wins by range. The checker plays battles by range (`abstract`). It doesn't test combat on a grid.

The report lists the party, hit points and starting seed. The checker tries one route per seed, starting at 7. The party fights a group that a trigger brings to the road when the quest calls for the defeat of that monster. It tries to evade other groups. If a road encounter or a door stops the party, the checker starts that trip again with the next seed. It stops at the first success or after four seeds and reports how many got through. A failure includes the seed, the last place or chart address and the cause. The verdict tests the route, triggers and ending. It doesn't predict how often a party survives.

Each placed dungeon gets a separate trip from home with no referee. The checker chooses from `travel.moves` after each order and camps when the day ends. A lost party can mistake one hex for another. The checker looks for the entrance in `travel.entrances` and the town in `travel.town_id`. It stops a march after 200 orders. A note identifies an entrance that stayed hidden on the trip.

For a `hex_entered` trigger, the party crosses the hex, finishes any fight and checks the journal entry if you wrote one. Unless victory ends the game, the party crosses a one-time trigger again and walks home. The checker counts how often the trigger fired.

The checker plays each mapped quest with no referee. The party can reach a dungeon with no entrance on the map through another dungeon. The checker fails a quest when play shows that an objective doesn't complete or the expected victory doesn't happen. For a quest with a town objective, the checker also plays an early trip home and warns if that visit completes the town objective.

When an objective, entrance, door, stair or passage needs a flag, the checker tries the triggers that set it. When the party needs an item, it buys it if the local outfitter sells it. Otherwise it looks for a cache or trigger that supplies it, then tries a shop in town. The party pays with its coins. A `note` names the item and town. If the party can't afford the item, the checker reports `Not checked`.

The party prefers ordinary doors. It tries locks, secret doors and gates that need a reusable item before other gates. After each refusal, the checker reads the reason and each member's choices from bxapi. For example, if forcing a stuck door reveals a lock, the party tries to pick it. The party lights a torch when needed. It tries up to 12 orders per door in addition to asking bxapi to open it. A door that stops the party gets a line with its kind, place and the orders tried.

The map check counts routes through traps. The checker reports `Not checked` when the only way to reach a destination in play is to fall through a trap. It also reports `Not checked` if a trap moves the party before the checker can verify where a stair or passage lands.

### Check triggers and objectives

The checker uses referee commands for isolated dungeon checks and games without a map. On a map, it uses `place_party` at the entrance for the isolated checks. The following shortcuts apply only when a referee takes part.

The checker tries to meet each condition through play. It looks for items in caches and then tries triggers that grant them. For a flag it tries the triggers that set the value, starting with those that don't depend on another flag. It follows a ring of triggers once. It leaves negated conditions to bxapi. When a referee has to set a flag or grant an item, the checker prints a `note` once per document.

A trigger that waits for a flag to change may miss a write that happens before its other conditions hold. A referee can write the flag again. A referee can also supply a monster when no area has one. To test `feature_used`, the checker enters the area, stands on the feature's cell, meets the conditions for its use and sends `use_feature`.

To test a change in the party, the referee uses the character the trigger names, the first in `characters` or a member of the test party. The checker hires retainers in town. It reports `Not checked` when nobody takes an offer or a retainer must quit. A `member_joined` trigger with both a `character_ref` and a `kind` other than `companion` can never fire and fails the check.

To walk the party into an area, the checker puts it on a cell beside the area and moves it in. Putting the party there fires the triggers of the area it lands in, as any placement does. When one of them opens an encounter, such as a monster that waits in the next room, the checker ends the encounter before it moves on. When one of them changes a flag that the trigger under test needs, such as a sentry next door who hears the party, the referee sets the flag back, and the checker prints a `note` line that names the flag and the place. The checker also checks flags before it takes stairs or a passage for a trigger. Without a wilderness map it checks them before it leaves or enters town too.

#### Monsters that only some damage harms

Without a referee, the fighter starts with a sword +1 and the thief with a silver dagger, torches and a tinder box. The checker lists both weapons with the party. The party gets no other gear from the checker during play.

A monster template's `defenses.harmed_only_by` lists the kinds of damage that harm it, such as `["fire"]` for a black pudding or `["magic", "silver"]` for a werewolf. In a game with a referee, the checker reads the list of each monster it is about to meet and hands the party a source of each kind it lists, the way a referee hands over gear. The party carries none of it until a fight needs it, so the checker's gear doesn't change what an adventure's items, conditions, and quests see.

| Kind | What the party gets | Who uses it |
| --- | --- | --- |
| `magic` | A `sword_plus_1`, in place of the mundane sword | The fighter, with the usual attack |
| `silver` | A `short_bow` and 40 `silver_tipped_arrow` | The thief, who wields the bow beside the sword |
| `cold` | A `wand_of_cold` | The magic-user, the one member who can use a wand |
| `holy` | 10 `holy_water` | The cleric, against undead only, because holy water harms nothing else |
| `fire` | 10 `oil_flask` each | Every member |

In each round against such a monster, every member who carries a source that gets past its list uses it, and the others hold. `bxapi` decides what each source harms. A monster that any attack harms gets the party's ordinary attacks.

### Read the results

The last line counts the checks that passed, failed or remain unchecked. A warning or a note doesn't count as a check.

- `ok` means the document or the play met the check.
- `FAIL` identifies a problem in the adventure. Examples include an unknown field, a cut-off route and a missing quest item. A finding of `unfinishable` from bxapi fails the check even if the party wins.
- `Not checked` gives the reason the checker couldn't finish. It counts as neither a pass nor a failure, even on the quest that ends the adventure.

The checker can't arrange a treasure sale, the start or end of an encounter on demand, a parley answer, a change of stance, dawn, dusk or the passage of time for a trigger. It can try to meet item and flag conditions. Other conditions, including negated ones, have to hold when the party arrives. Without a referee the checker can't arrange for someone to join, leave or die, reveal a hidden cache or uncover a hidden transition. A check that depends on one of these events can also remain unchecked.

The checker also reports when victory cuts a trip short, the test party falls, it lacks a weapon that can harm a monster or it runs out of attempts. The checker stops a battle after 80 rounds, a march after 200 orders and a dungeon walk after 200 steps. It tries up to 12 turns of rest when the party can't move and up to 100 repetitions of a trigger that raises a flag. If no seed gets the party past a door or a road encounter, the report includes the last seed and place.

The checker deletes its temporary sessions and uploads. It exits with status `0` if no check fails, `1` if any check fails or `2` at the time limit. Read the counts even when the exit status is `0`.

### Validate schema only with curl

To run a fast schema check without play-testing sessions, post the JSON file directly to `bxapi`:

```sh
curl -sS -X POST http://127.0.0.1:8651/v1/adventures/validate -H "Content-Type: application/json" --data-binary @path/to/my-crypt.json
```

A valid adventure returns `"valid":true`. The response also holds `unknown_fields` and `unknown_field_count`, which a warning never turns into `"valid":false`. A clean document has a count of `0`. To print the count from a script:

```sh
curl -sS -X POST http://127.0.0.1:8651/v1/adventures/validate -H "Content-Type: application/json" --data-binary @path/to/my-crypt.json | jq '{valid, unknown_field_count}'
```

An upload with `POST /v1/adventures` returns the same two fields, and `bxapi` doesn't store them.

### Find what needs a referee

When you add an adventure for play with no referee, bxapi checks the map and placement along with the rest of the file. An entrance on water prevents the upload. For a file named `marsh.json` with that problem alone, you see “marsh.json has a problem.”

For a valid file, bxvtt uses the review counts to choose a [badge](../playing/play-with-no-referee.md#what-the-badges-mean). Players can start a game with any verdict. If a count is missing, the upload succeeds without a verdict. The server requests another review when someone reads the listing. Only the adventure's page shows **Some gaps**. To see each finding, run the review on your file.

```sh
curl -sS -X POST "http://127.0.0.1:8651/v1/adventures/validate?referee=absent&combat_mode=tactical" -H "Content-Type: application/json" --data-binary @path/to/my-crypt.json | jq '.review.findings[] | {code: .finding.code, severity: .finding.severity, location: .finding.location, params: .finding.params, message}'
```

The command checks the adventure with battles on a grid, the default for new games. For battles fought by range, use `combat_mode=abstract`. The checker warns about the dungeon findings and fails on an unfinishable quest.

Look up the dungeon or quest in your file using the ID in `finding.params`. For a place, follow `finding.location` from the adventure's `payload`.

| Finding | What it means | Effect on the adventure's page |
| --- | --- | --- |
| `review.dungeon.not_placed` | This dungeon has no entrance on the map. | None |
| `review.dungeon.cut_off` | The party can't walk from its home town to this dungeon. | None |
| `review.dungeon.hard_to_find` | A lost party can miss the entrance to this dungeon. | Counts as a gap |
| `review.quest.no_way_home` | The party can't walk home after this quest. | Unfinishable |
| `review.text.referee_only` on a place | This place has referee notes but no description for players. | Counts as a gap |

A party can miss even a charted entrance. The review counts an unplaced or cut-off dungeon under `never_happens` even when the last quest requires a visit. See [osrlib issue 1080](https://github.com/mmacy/osrlib-python/issues/1080). [Check the march out and home](#check-the-march-out-and-home) even if the adventure has no badge.

## Specification references

- **osrlib adventure models:** `osrlib/crawl/adventure.py`, `dungeon.py`, `gates.py`, `triggers.py`, `quests.py`, and `narrative.py`, documented at [osrlib-python documentation](https://mmacy.github.io/osrlib-python/) (see [Building an adventure](https://mmacy.github.io/osrlib-python/getting-started/building-an-adventure/) and [Gates, triggers, and quests](https://mmacy.github.io/osrlib-python/guides/gates-triggers-quests/)).
- **bxapi adventure endpoints and custom content:** The "Adventures" section of `docs/spec.md` and "Author and upload custom adventures" in `docs/client-guide.md` in the [bxapi repository](https://github.com/mmacy/bxapi).
