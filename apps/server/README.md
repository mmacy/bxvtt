# `@bxvtt/server`

`@bxvtt/server` is the Fastify HTTP and WebSocket server between browsers and `bxapi`. It stores table state in SQLite (users, tables, memberships, seats, chat feed, notes, map annotations, sign-ins, return links, retired tokens, and pending battle declarations), checks command permissions against `bxapi` schemas, calls `bxapi` with referee authority, and projects responses per recipient role. Browsers communicate exclusively with this server over `/api` and `/ws`.

Every HTTP payload and WebSocket message uses a zod schema in `@bxvtt/shared/protocol`, wrapped by `BxvttClient` and `TableConnection` in `@bxvtt/shared/client`. See [HTTP API, WebSocket, and SDK](../../docs/reference/http-and-websocket.md) for the full endpoint and message reference.

## Run the server

Start Node.js 24+ and a local `bxapi` server from the repository root:

```sh
npm install
npm run dev:bxapi                 # terminal 1: anonymous bxapi on http://127.0.0.1:8651
npm run dev -w @bxvtt/server      # terminal 2: Fastify watch server on http://127.0.0.1:8660
```

`npm run dev` at the repository root starts both `@bxvtt/server` and `@bxvtt/web` together, defaulting `BXAPI_URL` to `http://127.0.0.1:8651`. Verify connectivity with:

```sh
curl -s http://127.0.0.1:8660/api/health
```

Unauthenticated callers receive `"status": "ok"`, `bxapi.reachable: true`, `bxapi.outdated` (whether bxapi's engine is older than bxvtt needs), and `host_key_required`; authenticated callers also receive `bxapi` engine metadata and storage counts from `GET /v1/meta`. When `bxapi` is offline, `/api/health` and `bxapi`-backed routes return HTTP 503 (`bxapi_unavailable`).

To run the production server, build both workspaces first. When `apps/web/dist/index.html` exists, the server pre-compresses text assets (`>= 1024` bytes) in memory with Brotli and gzip, serves hashed files under `assets/` with `Cache-Control: public, max-age=31536000, immutable`, and serves `index.html` with `Cache-Control: no-cache`:

```sh
npm run build
BXAPI_URL=http://127.0.0.1:8651 npm start
```

To share a built server over the internet through a Cloudflare quick tunnel, stop `npm start` and run `npm run share` (see [Play over the internet](../../docs/getting-started/share-online.md) and [Run and maintain a server](../../docs/hosting/running-a-server.md)).

### Settings

Relative paths resolve against the repository root.

| Variable | Default | Purpose |
| --- | --- | --- |
| `BXVTT_PORT` | `8660` | TCP port (`0` selects an ephemeral port). |
| `BXVTT_HOST` | `127.0.0.1` | Bind address. |
| `BXVTT_DATA_DIR` | `.data` | Directory for `bxvtt.db` (mode `0700`, WAL journal). Migrates older schemas at startup and refuses newer schemas. |
| `BXAPI_URL` | `http://127.0.0.1:8640` | Base URL of `bxapi` (`npm run dev` sets `http://127.0.0.1:8651`). |
| `BXAPI_KEY` | unset | `bxapi` bearer key with the `referee` role. Leave unset when `bxapi` runs in anonymous mode. |
| `BXVTT_HOST_KEY` | unset | Secret required in `host_key` on `POST /api/tables`. |
| `BXVTT_PUBLIC_ORIGINS` | unset | Comma-separated origins allowed in WebSocket `Origin` checks. |
| `BXVTT_WEB_DIST` | `apps/web/dist` | Static client bundle directory. |
| `BXVTT_ADVENTURES_DIR` | `adventures` | Directory of `*.json` sample adventures offered to every table. |
| `BXVTT_LOG_LEVEL` | `info` | Pino log level (`debug`, `info`, `warn`, `silent`, and so on). |
| `BXVTT_RELAX_LIMITS` | `false` | Multiplies rate limits (except `failedHostKey`) by `100` for local test suites. Never enable on a public server. |
| `BXVTT_ALLOW_CHARACTER_SEEDS` | `false` | Allows deterministic `seed` fields when rolling abilities or creating characters in tests. |
| `BXVTT_ALLOW_GAME_SEEDS` | `false` | Allows a `seed` when a game with no referee starts and when the server rolls its ready-made characters, in tests. Never enable on a public server. |

Each HTTP request logs one JSON line with method, query-stripped path, status, duration, user ID, and client IP, never tokens, return link secrets, or request bodies. On `SIGINT` or `SIGTERM`, the server closes WebSockets with `1001`, closes SQLite, and exits.

## Who may do what

| Action | Authorized callers |
| --- | --- |
| Read a table, feed, saves, annotations, party notes, and active game | Any member of that table (non-members receive `404`). |
| Rename a table, update settings, rotate invite code, delete table | Referee. |
| Change a member's role or remove a member | Referee (refuses changes leaving zero referees with `409 last_referee`). |
| Leave a table | Any member except the sole referee while others remain (when the final member leaves, the table is deleted). |
| Add a character to the lobby roster | Character owner (in lobby). |
| Remove a character from the lobby roster | Character owner or referee. |
| Reorder the roster, start or end a game, restore a save, assign seats | Referee. |
| Member command (such as `equip_item` or `cast_spell`) | The user who gives the acting member's orders, or a referee (referees also control all empty seats). [Who gives a member's orders](../../docs/architecture.md#who-gives-a-members-orders) covers retainers and companions. |
| Party command (such as `move_party`, and at a table with a referee `search` or `parley`) | Referee, caller, or any seated player when `party_control` is `anyone`. |
| `leave_behind`, `rejoin`, and, once the party has fallen, `leave_adventure` | Referee. In a game with no referee: the person who plays or played the character, anyone present when nobody does, and anyone present for `leave_adventure`. |
| `carry_on` | Never accepted. |
| Referee command (such as `place_party` or `end_encounter`) | Referee (`403 referee_command` for players). |
| `resolve_battle_round` | Never accepted directly (`409 use_declarations`). |
| Save or clear a battle declaration | The user who gives that member's orders, or a referee. |
| Resolve a battle round | Any user authorized for party commands once all declarers submit (referees may pass `fill_with_hold` to resolve early). |
| Create a manual save | Any table member. |
| Rename or delete a save | Save creator or referee. |
| Secret rolls, referee-only pins, referee notes, referee events, adventure JSON, save export, generators | Referee. |
| Read, create, or ping annotations on a dungeon level | Referee on any level; player only on levels present in `PlayerView.explored`. |
| Delete an annotation | Annotation author or referee. |
| Read a stored character | Character owner, or referee of a table whose lobby roster includes the character. |

The server reads each command's `kind`, `order`, and `order_fields` from the catalog at `/v1/rules/commands` (`classify.ts`). `commandOrders` in `packages/shared/src/protocol/authority.ts` works out from them who may send the command, and the same file has the exceptions.

## Key server subsystems

- **Concurrency and retries (`game/service.ts`):** Serializes commands per table via `KeyedMutex`, checks `expected_revision` before calling `bxapi` (returning `409 revision_conflict` and pushing `notice: table_changed` on mismatch), and sends a UUID `Idempotency-Key` with automatic retries on transient connection or `session_busy` responses. Rules refusals return `200 { accepted: false, rejections }` to the sender alone.
- **What players see (`game/service.ts`, `game/labels.ts`):** Every member receives `bxapi`'s player view, which states the party's map, the emptied caches (`MapFeatureView.emptied`), the room traps the party knows (`EnteredAreaView.trap_state`), and item names (`item_names` and `item_names_plural`). The server adds nothing derived from the referee view. A feed entry stores names for the item IDs in its events. It takes them from the player views before and after the command, and from an item-identified event. A gem or a piece of jewellery takes its own name from those views' inventories and piles, because `item_names` names it by its kind. The service refuses a player's `take_treasure`, `inspect_treasure`, or `remove_treasure_trap` whose `feature_id` is neither `pile` nor a `feature:` handle, with `exploration.feature.unknown` and no call to `bxapi`, because raw feature IDs still reach players in some events. A referee sends the handles from the referee state's `feature_handles`.
- **Monster targets:** A player names a monster or NPC adventurer by the ID in `view.encounter.groups[].members`. Since `osrlib` 2.8, `bxapi` refuses any other ID with `magic.cast.unknown_target`, `items.use.unknown_target`, or `battle.declaration.unknown_group`, the same way whether the creature exists or not, so the server forwards a player's targets as they are. `targets.test.ts` checks that a player gets the same answer for an existing unlisted creature as for an ID that doesn't exist, in each mode.
- **Session spells (`game/routes.ts`):** `GET /api/tables/{t}/game/rules/spells/{spell_id}` returns `bxapi`'s `SpellTemplate` from the session's own catalog for any member of the table, so a bundled spell has its details. A spell the player view doesn't name, and a malformed ID, get `404 not_found`, and a non-member gets the table's `404`.
- **Battle declarations and the round preview (`game/battle.ts`, `game/refusals.ts`):** Stores each declaration, including one that `bxapi` would refuse, and previews the stored declarations with `POST /v1/sessions/{id}/battle-round/preview` whenever it builds `DeclarationsState`. The preview's rejections become `refusals`, each with the `member_id` from `params.character`, and its positions become `projection`. Auto-resolve waits until every declarer has declared and the preview refuses nothing. A failed preview leaves `refusals` empty and `projection` `null`, and sets `preview_unavailable`.
- **Wizard checking (`character-check.ts`):** Validates `POST /api/characters/check` with one `bxapi` preview (`POST /v1/ability-rolls/{roll_id}/preview`), which stores nothing and leaves the roll unused, and returns only `valid` and `problem`.
- **Trade limits (`starting-rolls.ts`):** Answers `GET /api/ability-rolls/{roll_id}/adjustment-limits?class_id=` with `bxapi`'s `GET /v1/ability-rolls/{roll_id}/adjustment-limits`, for the user's newest open roll and, once the hit points are rolled, only the class they fixed.
- **Starting rolls (`starting-rolls.ts`):** Rolls hit points and gold through the same preview, records the class and reroll option the hit points fixed on the `ability_rolls` row, and refuses checks, rolls, and creations that would reveal a roll the player hasn't made (`ability_roll_locked`, `gold_not_rolled`, `hit_points_not_rolled`).
- **Sign-ins and return links (`sign-ins.ts`, `return-links.ts`):** `SignIns` stores one token hash per signed-in browser, and closes that browser's WebSockets when it signs out. `ReturnLinks` makes and opens the links that sign a user in from another browser, and is the only module that reads `return_links`.
- **Rejoin flow (`rejoin.ts`):** Manages 5-minute rejoin tickets (`20s` poll abandonment timeout, `30s` approval claim window), replacing the tokens of all the member's browsers only when the polling browser claims approval and retaining retired token hashes for 90 days (`401 token_retired`).
- **Storage cleanup (`cleanup.ts`, `health.ts`):** `BxapiJanitor` runs at startup and hourly to delete stale `bxapi` sessions and retry `bxapi_garbage` deletions; `watchStorage` logs warnings every 10 minutes above 80% quota, and quota exhaustion maps to `507 bxapi_storage_full`.

For rate limits (including `40` WebSocket messages per `2` seconds, IPv6 `/64` buckets, and loopback-only proxy header trust), quotas, and security headers, see [Security and trust model](../../docs/hosting/security.md).

## Tests

Integration tests in `test/` boot the server in-process on an ephemeral port with a temporary SQLite directory against a live `bxapi` at `BXAPI_URL` (default `http://127.0.0.1:8651`):

```sh
npm run dev:bxapi                  # in another terminal if not already running
npx vitest run --project server
```

Call `findRefereeData` (`test/helpers.ts`) in any test verifying payloads delivered to a player.
