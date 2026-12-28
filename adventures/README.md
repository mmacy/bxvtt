# Sample adventures (`adventures/`)

Each `*.json` file in `adventures/` is an `osrlib` schema v7 adventure document offered automatically as a `Sample` module in every table's lobby. When a table starts a game with a sample file, the server validates and uploads it to `bxapi`, caching uploads by content hash so rebuilt files take effect on the next new game.

| Title | File | Recommended party | Scope |
| --- | --- | --- | --- |
| **The Drowned Bell** | `the-drowned-bell.json` | 3-6 characters of level 1 | Hollin Ferry and 3 dungeon levels, 36 keyed areas, 3 quests |
| **The Toll at Crookback Bridge** | `the-toll-bridge.json` | 4-6 characters of levels 1-2 | A map with 2 towns, 2 dungeon levels, 13 keyed areas, 2 quests |

## Rebuild from source scripts

Do not edit `adventures/*.json` directly. Edit the generator scripts in `adventures/src/*.mjs` (`the-drowned-bell.mjs`, `the-toll-bridge.mjs`, `kingsway.mjs`, and `named-monsters.mjs`, backed by `adventures/tools/lib.mjs`), then rebuild from the repository root:

```sh
node adventures/tools/build.mjs          # writes adventures/*.json
node adventures/tools/build.mjs --maps   # writes JSON and prints ASCII level maps
```

Each sample fills in the text fields for the referee and the players: referee notes, referee sections, a roster of NPCs and factions, and dungeon and level descriptions and names. `lib.mjs` writes them with `LevelBuilder`, `section`, `npc`, `faction`, and `prose`. `named` in `named-monsters.mjs` copies a built-in monster under a new name. Its `player_intro` is what the players read when they meet the monster, and its `intro` is for the referee. `retainers` and `character` write the people for hire and the companions, and `wanderingTable` writes a table on any dice, such as the 2d6 table on the Toll's Deck. A row can end with a condition, and brings nothing while the condition doesn't hold.

`feature` takes one `use`, or several under `uses`. `featureUse` writes a use with its `label`, its `price` in coins (`value_cp`) or items, the words the players read, and the conditions in `shown_when` that must hold before the use appears. `flagEquals` with `negate: true` holds while a flag has any other value or none. `keyedGroup` holds while the monsters of a room are in a state such as `calm` or `gone`, and `trapState` holds while the party knows a room's trap to be `found`, `sprung`, or `removed`. `description_when` gives a room, a feature, or an encounter another text while one of these holds, and `description_emptied` gives a cache its text once the party has emptied it. `trap` takes the words for a trap that springs (`sprung_text`) and for one that a search finds (`found_text`). The places in a town are in `town.offered_services`, and its people and things are in `town.features`.

The build reads the `osrlib` version from `GET /v1/meta` on a running `bxapi` (`BXAPI_URL` or `--url`, default port 8651) and writes it into each document's `engine_version`. Pass `--engine-version 2.36.0` to stamp a version and ask no server.

The build also writes `apps/server/test/fixtures/toll-without-map.adventure.json`, a copy of the Toll with no map that bxvtt's tests play. `the-toll-without-map.mjs` makes it from the Toll. No table is offered it.

## Put a second adventure on the Kingsway

`kingsway.mjs` has the map that The Toll at Crookback Bridge is played on: the terrain, the road, the two towns, the named places, and the wandering monster tables. bxapi puts two adventures in one campaign only when their maps are equal, so import `KINGSWAY` into `payload.setting` and don't change it in your adventure. Put anything that only your adventure needs in your own file.

Hex 0404, Aske's Wood, is free for a second adventure's dungeon. Give its address in `payload.placement.dungeons`. The map's texts and its bandits read two flags, `bridge.captain` and `bridge.portcullis`. The Toll sets them through `payload.placement.flags`. In an adventure that doesn't set them, the bandits are still on the bridge.

## Validate and play-test against `bxapi`

Run `adventures/tools/check.mjs` against a `bxapi` server accepting referee commands (such as `npm run dev:bxapi` on port 8651):

```sh
node adventures/tools/check.mjs                                 # check all adventures/*.json
node adventures/tools/check.mjs adventures/the-toll-bridge.json # check one file
node adventures/tools/check.mjs --url http://127.0.0.1:8651 --no-maps
```

The checker asks bxapi to validate each file. It fails on unknown fields and prints their locations. It counts the text for the referee and warns about numbered level names and monsters with an `intro` but no `player_intro`.

For a wilderness adventure, put the map in `payload.setting`. Set `payload.placement.town` to the home town's ID and give each overland entrance an address in `payload.placement.dungeons`. Pass the whole adventure to the checker. The `--no-maps` option hides the drawings of dungeon levels. The party still marches.

The checker prints bxapi's `unfinishable` count and fails on each such finding. For each placed dungeon, the party marches out and home. A note identifies an entrance the party couldn't see on that trip. The checker plays each mapped quest separately and tries the adventure's triggers to reveal hidden entrances and meet the conditions for victory. A concluding quest fails if the party meets its objectives and bxapi doesn't declare victory at the ending you chose.

The report names the seed, combat mode and party. The checker plays one route per seed and fights by range. It doesn't test combat on a grid. The party fights a monster the quest calls for and tries to evade other groups on the road. If a road encounter or a door stops the party, the checker tries up to four seeds in all. The result covers the route, triggers and ending. It doesn't predict how often a party survives.

The five level 8 characters start with 600 hit points each. The checker uses referee commands for isolated dungeon checks and games without a map. Without a referee the party starts with a sword +1 and a silver dagger. It has to earn its flags and find its quest items in play. The checker also tests each quest's failure clause.

Set `wins_on` on the quest that concludes the adventure. With `"completion"`, the party wins when it completes the quest. With `"return"` (the default in schema 7), the party also has to end the expedition at home. The checker waits for bxapi to declare victory in both cases.

Use `--party-hp` to change each character's hit points and `--minutes` to set a time limit. The checker deletes its games and uploads. It exits with status 0 if no check fails, 1 if a check fails or 2 at the time limit.

Read the last line for the counts of checks that passed, failed or were not checked. Each `Not checked` line says why the checker couldn't finish a test. For example, without a referee it can't arrange for someone to join, leave or die. These checks count as neither passes nor failures.

See [Included and custom adventures](../docs/adventures/included-adventures.md) and [Author and validate adventures](../docs/adventures/authoring-and-checking.md) for full details and `osrlib` format links.
