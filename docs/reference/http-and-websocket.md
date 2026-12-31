---
title: HTTP API, WebSocket, and SDK
sidebar_label: HTTP, WebSocket, and SDK
description: Reference for BxvttClient, TableConnection, the HTTP endpoints, WebSocket messages, problem codes, what players see, monster targets, battle round previews, rejoin flows, and return links.
sidebar_position: 1
---

# HTTP API, WebSocket, and SDK

Use the schemas in `@bxvtt/shared/protocol` for HTTP and WebSocket messages. The SDK in `@bxvtt/shared/client` provides typed methods for common requests. Use `BxvttClient.request` for the [campaign routes](#campaigns-and-visits).

## End-to-end TypeScript SDK example

```ts
import { BxvttClient, TableConnection, isProblem } from '@bxvtt/shared/client';

// Omit baseUrl inside a browser served by the bxvtt server itself.
const referee = new BxvttClient({ baseUrl: 'http://127.0.0.1:8660' });
const { token } = await referee.createUser('Rhea');
const table = await referee.createTable({ name: 'Thursday barrow' });

const player = new BxvttClient({ baseUrl: 'http://127.0.0.1:8660' });
await player.createUser('Alice');
await player.joinTable(table.invite_code);

// A character comes from an ability roll at the table, under the table's rules.
const roll = await player.rollAbilities(table.id);
await player.rollHitPoints(roll.id, { class_id: 'fighter' });
await player.rollStartingGold(roll.id, { class_id: 'fighter' });
const brenna = await player.createCharacter({
  name: 'Brenna',
  class_id: 'fighter',
  alignment: 'lawful',
  ability_roll_id: roll.id,
  purchases: [{ item_id: 'leather' }, { item_id: 'sword' }],
  equip_item_ids: ['leather', 'sword'],
});
await player.addToRoster(table.id, brenna.id);

const connection = new TableConnection({
  url: 'ws://127.0.0.1:8660/ws',
  token,
  tableId: table.id,
});
connection.on('game', ({ game }) => console.log('revision', game?.revision, 'mode', game?.mode));
connection.on('feed', ({ entry }) => console.log(entry.kind));
connection.connect();

let game = await referee.startGame(table.id, { adventure_id: 'builtin-barrow' });

try {
  const result = await player.sendCommand(
    table.id,
    { command_type: 'enter_dungeon', dungeon_id: 'barrow' },
    game.revision,
  );
  if (!result.accepted) console.log(result.rejections);
  game = result.game;
} catch (error) {
  if (isProblem(error, 'revision_conflict')) {
    console.log('Current revision:', error.problem.revision);
  }
}
```

## HTTP endpoints

All paths below sit under `/api` (for example, `GET /api/health`), and `{t}` denotes a table ID. Every route requires `Authorization: Bearer <token>` except `GET /api/health`, `GET /api/rules/{path}`, `GET /api/catalogs/{catalog}`, `GET /api/adventures`, `GET /api/adventures/{id}`, `POST /api/users`, the two endpoints that open a return link (`POST /api/return-links/lookup` and `POST /api/return-links/sign-in`), and the four visitor rejoin endpoints (`POST /api/rejoin/lookup`, `POST /api/rejoin`, `POST /api/rejoin/{request_id}/status`, and `POST /api/rejoin/{request_id}/cancel`).

### Health, users, return links, and rejoin

| Method and path | `BxvttClient` method | Authorization | Response |
| --- | --- | --- | --- |
| `GET /health` | `health()` | Public (`bxapi` details require a user token) | `Health`. Anyone gets `status`, `version`, `host_key_required`, `bxapi.reachable`, and `bxapi.outdated` (bxapi answers, but it is older than 0.29.0 or runs an `osrlib` older than 4.3.0, so no game runs). A user token adds `bxapi.meta` and the cause in `bxapi.error`. |
| `POST /users` | `createUser(name?)` | Public (rate-limited) | `CreateUserResponse` (includes `token`). Without a `name`, the user's name is `""`. See [A person with no name](#a-person-with-no-name). |
| `GET /users/me` | `me()` | User | `User` |
| `PATCH /users/me` | `updateMe(body)` | User | `User` |
| `DELETE /users/me` | `deleteMe()` | User (except sole referee of a table while others remain) | `204` |
| `POST /users/me/sign-out` | `signOut()` | User | `204` |
| `POST /users/me/sign-out-others` | `signOutOthers()` | User | `204` |
| `GET /users/me/table-defaults` | `getTableDefaults()` | User | `TableDefaultsResponse` |
| `PUT /users/me/table-defaults` | `setTableDefaults(body)` | User | `TableDefaultsResponse` |
| `DELETE /users/me/table-defaults` | `clearTableDefaults()` | User | `204` |
| `POST /users/me/return-links` | `createReturnLink()` | User | `201 ReturnLink`: `{ secret }`, shown only here |
| `DELETE /users/me/return-links` | `turnOffReturnLinks()` | User | `204` |
| `POST /users/me/return-links/revoke` | `revokeReturnLinks()` | User | `RevokeReturnLinksResponse`: `{ signed_out }`, how many other browsers it signed out |
| `POST /return-links/lookup` | `lookupReturnLink(secret)` | Return link secret (rate-limited) | `User`: the person whose link it is |
| `POST /return-links/sign-in` | `signInWithReturnLink(secret)` | Return link secret (rate-limited) | `201 CreateUserResponse` (includes a new `token`) |
| `POST /rejoin/lookup` | `lookupRejoin(code)` | Invite code (rate-limited) | `RejoinLookup`. For a game with no referee, `game` has what the invite page shows: the adventure's name, description, hooks, party, and town, the names and avatar colors of the people, the names and classes of the living party, the phase, and what the party is doing. `members` leaves out people with no name there, and is empty when the game has only one member. |
| `POST /rejoin` | `requestRejoin(code, userId)` | Invite code (rate-limited) | `RejoinTicket`. For a game with no referee, a request with a token asks as that user. Without one, the server creates a user, and the ticket has their `token` and `user`. |
| `POST /rejoin/{request_id}/status` | `rejoinStatus(id, secret)` | Ticket secret | `RejoinStatus` |
| `POST /rejoin/{request_id}/cancel` | `cancelRejoin(id, secret)` | Ticket secret (accepts JSON or `text/plain` beacon) | `204` |
| `GET /tables/{t}/rejoin-requests` | `listRejoinRequests(tableId)` | Referee, or any member of a game with no referee | `RejoinRequestList` |
| `POST /tables/{t}/rejoin-requests/{id}/approve` | `approveRejoin(tableId, id)` | Referee, or any member of a game with no referee (other than requested member) | `RejoinRequestList` |
| `POST /tables/{t}/rejoin-requests/{id}/decline` | `declineRejoin(tableId, id)` | Referee, or any member of a game with no referee (other than requested member) | `RejoinRequestList` |
| `POST /tables/{t}/moved-place/take-back` | `takePlaceBack(tableId)` | User whose place in the game moved | `TableDetail` |
| `POST /tables/{t}/moved-place/accept` | `acceptMovedPlace(tableId)` | User whose place in the game moved | `204` |

`POST /users/me/sign-out` makes the server stop accepting the request's token, and closes the WebSocket connections that authenticated with it with `auth_failed`. The user's other browsers stay signed in, and the user, their memberships, seats, and characters stay. Because bxvtt has no passwords, only a return link or an approved rejoin request signs the user in again at that browser. `signOut()` clears the SDK client's token before the request leaves, so later calls on that client send no token.

`POST /users/me/sign-out-others` does the same for every other browser where the user is signed in, and the request's own token keeps working. The user's return links keep working too, so after a link leaked, call `POST /users/me/return-links/revoke` instead. It turns the links off and signs out the other browsers in one step. A user can be signed in at 20 browsers. Signing in at another signs out the one unused longest. A browser that any of these signed out gets `401 signed_out_elsewhere`, and its open connection receives an `error` frame with the same code before the server closes it with `auth_failed`.

A return link signs a user in from another browser. Anyone who has the link can sign in as that user. `returnLink` builds the link from the secret, and `readPastedLink` reads a pasted return link or invite link, whatever server address it has:

```ts
import { readPastedLink, returnLink } from '@bxvtt/shared/client';

// In a browser where the user is signed in:
const { secret } = await client.createReturnLink();
const text = returnLink(location.origin, secret); // https://table.example/return#bxr_...

// In another browser:
const link = readPastedLink(text);
if (link.kind === 'return') {
  const person = await other.lookupReturnLink(link.secret);
  const { token } = await other.signInWithReturnLink(link.secret); // `other` now acts as `person`
}
```

- `readPastedLink` returns `{ kind: 'return', secret }`, `{ kind: 'invite', code }`, `{ kind: 'empty' }`, or `{ kind: 'unknown' }`.
- A user has at most 10 return links. Making another ends the oldest.
- `DELETE /users/me/return-links` ends all of them and signs no browser out. To replace a user's links, call it and then make a new one.
- `lookup` and `sign-in` share one limit of 20 failed attempts per 10 minutes for each IP address. Past the limit, a link that doesn't work gets `429 rate_limited` with the reason `return_link_invalid`, and a link that works still opens. Each user can also sign in with a link 20 times per 10 minutes, and the next sign-in gets the reason `return_link_fast`.
- Both answer `404 return_link_invalid` with the same text for a wrong secret, a link that has ended, and a link of a deleted user.

`DELETE /users/me` deletes the calling user. The server checks every table the user belongs to first, and when the user is the only referee of a table with other members it answers `409 last_referee`, names those tables in `detail`, and changes nothing. The user can make another member a referee or delete the table, then try again. If a leave or the row deletion fails, the server accepts the user's tokens and return links again and answers with the error. Tables the user already left stay left, and the user can try again. Otherwise it does the following:

1. Stops accepting the user's tokens and return links.
2. Takes the user out of each table exactly as `POST /tables/{t}/leave` does. A table where the user is the last member is deleted with its saves. At every other table, the user's seats become empty (a referee controls those characters), their characters leave the lobby roster, they stop being the caller, a `member_left` notice joins the feed, their connections receive `removed` with reason `left`, and the other members receive `presence`, `table`, and `game` updates.
3. Replaces the user's ID in the rows of every remaining table, including tables the user left earlier, with a new, unassigned user ID (one per table). Chat, whispers, rolls, notices, saves, notes, pins, and declarations stay, and clients show their author as a former member. A table the user created names its first referee as `created_by` instead.
4. Deletes the user's stored characters (also from `bxapi`), ability rolls, sign-ins, return links, retired tokens, and user row. A game in progress keeps its copy of each character.
5. Cancels pending rejoin requests for the user.

When a member leaves (`POST /tables/{t}/leave`) or a referee removes them (`DELETE /tables/{t}/members/{user_id}`), the server cancels the table's rejoin requests for that member, including an approval that no browser has claimed yet. It also cancels a pending request that no remaining referee could approve, which happens when the only other referee leaves, is removed, or becomes a player. The referees receive the new `rejoin_requests` list, and the visitor's next poll reads `cancelled`. Deleting a table cancels all of its requests. A request that names a member who is no longer at the table is refused with `404 not_found` (or `404 invite_invalid` after a removal, which gives the table a new invite code).

A `cancelled` answer has a `cancel_reason`, and every other answer has `null`:

| `cancel_reason` | When |
| --- | --- |
| `member_returned` | The member came online at the table. |
| `member_left` | The member left, a referee removed them, or the table was deleted. The reason doesn't say which. |
| `no_referee` | No referee other than the member is left to approve. In a game with no referee, no other member is left. |
| `visitor` | The visitor's browser cancelled, stopped polling, or asked again. |

Each reason tells the visitor only what `POST /rejoin/lookup` already shows anyone with the invite code: which members are offline and could be approved.

The battle declarations that a leaver saved for the current round stay. The leaver's characters stay in the battle in empty seats, which a referee controls, so a referee can replace or clear those declarations, and the round resolves with them.

### Coming back to a game with no referee

A person who lost their browser comes back to a game with no referee when another member approves. [Coming back through a friend](../architecture.md#coming-back-through-a-friend) in the architecture document states the rules. The endpoints are the same as at a refereed table, but the answers differ:

1. The visitor's browser calls `lookupRejoin(code)` and then `requestRejoin(code, userId)`. When the client has no token, `requestRejoin` stores the one in the ticket, so the client then acts as the new user.
2. Every member receives `rejoin_requests`. Any member except `userId` calls `approveRejoin` or `declineRejoin`.
3. The next `rejoinStatus` answers `approved` with `token: null`. The visitor's own user is a member now, and the client opens the table with the token it already has.

`POST /rejoin` answers `403 forbidden` when the visitor is already in the game, or when their own place in it moved to someone else and they ask for a different one. While one visitor's request for a member is pending, another visitor's gets `409 rejoin_pending`.

The connections of the member's old browser receive `removed` with the reason `moved`. A later connection from it receives the same, and other requests about the table answer `404 not_found`. `moved` in the `TableList` has `{ table_id, name, moved_at }` for each move that the user hasn't answered. The client then calls one of these:

- **`takePlaceBack(tableId)`** gives the user their place back. The visitor's connections receive `removed` with the reason `taken_back` and the user's `name`, and the feed gets a `place_taken_back` notice. `joinTable(code)` with the game's invite code has the same effect.
- **`acceptMovedPlace(tableId)`** leaves the place where it is and takes it out of `moved`.

Both answer `404 not_found` for a user who has no place to take back.

Until the user calls one of them, `renameSave` and `deleteSave` answer `403 forbidden` to everyone for a save that the user made before the move. When a member starts a finished game again, `moved` lists the user's place in the new game too. The user takes each place back separately, and `startAgain(tableId)` on the old game also takes back the place in the new one.

### A game that can't be loaded

For an unreachable service, or a missing game at a refereed table outside a campaign visit, the server sends an `error` frame and closes the socket.

- **`bxapi_unavailable`, closed with `try_again_later`:** The server can't reach `bxapi` right now. This ends by itself when `bxapi` answers again, and `TableConnection` keeps reconnecting.
- **`game_missing`, closed with `game_missing`:** `bxapi` answered that it has no such session, for example because its database was reset. Waiting doesn't help, so `TableConnection` stops with the close reason `game_missing`, and calling `connect()` again tries once more. The server doesn't tell a closed connection about a restored save, so read `getTable` from time to time and call `connect()` when `game.missing` is no longer `true`. The server records it, and `GameSummary.missing` is `true` in `GET /tables` and `GET /tables/{t}` until a referee ends the game or `bxapi` has the session again. Game requests answer `410 game_missing`. A server that holds the game in memory learns of the loss with the next action, and then closes every connection of the table with `resync`, so open screens reconnect and hear why.

In a game with no referee or during a campaign visit at either kind of table, `game_missing` doesn't close the socket. The server sends a `snapshot` with `game: null` and `table.game.missing: true`, so the members stay connected and can restore a save. When `bxapi` has the session again, or a restore replaces it, every member receives the new `table` and `game`.

The same applies in both cases when `bxapi` has the session but can't read it, for example after an update of its rules engine. `bxapi` answers `session_unreadable`, game requests answer `502 game_unreadable`, and `table.game.unreadable` is `true`. Outside a campaign visit, a table with a referee gets `bxapi_unavailable` on the WebSocket and `502 bxapi_error` over HTTP, and has no mark.

A referee can use `DELETE /tables/{t}/game` to return to the roster after losing a standalone session. During a visit this route needs a readable game to save. Restore a current save or undo the visit instead. See [Campaigns and visits](#campaigns-and-visits).

### Tables, members, roster, and characters

| Method and path | `BxvttClient` method | Authorization | Response |
| --- | --- | --- | --- |
| `GET /tables` | `listTables()` | User | `TableList` includes `online_count`. Between adventures a game with no referee has `card.adventure_id: null`. |
| `POST /tables` | `createTable(body)` | User (`host_key` required when configured) | `RefereeTableDetail` (a `TableDetail` with `invite_code`). A body with `kind: "no_referee"` and an `adventure_id` from `GET /adventures` in place of `name` creates a [game with no referee](../architecture.md#games-with-no-referee). The table starts with the user's default settings, if any. See [Table settings files and defaults](#table-settings-files-and-defaults). |
| `GET /tables/{t}` | `getTable(tableId)` | Table member | `TableDetail`, with `invite_code` for a referee, and for every member of a game with no referee who has a name. In a game with no referee where someone [came back through a friend](../architecture.md#games-with-no-referee), `earlier_profiles` has the `user_id`, `name`, and `color` of each earlier profile, and the `member_user_id` of the member who has its place. Show the earlier profile's name on what it wrote. |
| `PATCH /tables/{t}` | `updateTable(tableId, body)` | Referee. In a game with no referee, any member before the start, and only `ruleset`, `ability_score_rerolls`, and `sub_par_restart`. | `TableDetail`. See [Table rules](#table-rules) for the ruleset settings. |
| `DELETE /tables/{t}` | `deleteTable(tableId)` | Referee, or the starter of a game with no referee | `204` |
| `POST /tables/{t}/again` | `startAgain(tableId, body?)` | Any member of a finished game with no referee (`host_key` required when configured) | `201` `TableDetail` of a new game with the same adventure, rules, and people. `200` with the game that someone already made this way, which needs no key. A user who left that game, or was removed from it, gets a new game with nobody else in it. |
| `POST /tables/{t}/invite-code` | `regenerateInviteCode(tableId)` | Referee, or any member of a game with no referee | `RefereeTableDetail` |
| `POST /join` | `joinTable(code)` | User (rate-limited) | `TableDetail` |
| `PUT /tables/{t}/away` | `setAway(tableId, away)` | Member of a game with no referee, for themselves | `Presence`. `404 not_found` at a refereed table. See [People who are away](#people-who-are-away). |
| `POST /tables/{t}/leave` | `leaveTable(tableId)` | Table member (except sole referee while others remain) | `204` |
| `PATCH /tables/{t}/members/{user_id}` | `setMemberRole(tableId, userId, role)` | Referee | `TableDetail` |
| `DELETE /tables/{t}/members/{user_id}` | `removeMember(tableId, userId)` | Referee, or the starter of a game with no referee | `TableDetail` |
| `POST /tables/{t}/roster` | `addToRoster(tableId, characterId)` | Character owner, in the lobby or during a game | `TableDetail`. During a game, the entry waits for a referee to add it (`member_id` is `null`). Each offer writes a feed line, so a user has a budget of offers and withdrawals per minute, and `429 rate_limited` answers an offer beyond it. |
| `PUT /tables/{t}/roster` | `reorderRoster(tableId, entryIds)` | Referee, or any member of a game with no referee (in lobby) | `TableDetail`. In a game with no referee, a list that doesn't match the roster gets `409 revision_conflict`, with no `revision`, because someone else changed the party first. |
| `PUT /tables/{t}/roster/{entry_id}/player` | `setRosterPlayer(tableId, entryId, userId)` | In a game with no referee before the start: the character's player, or any member for a character with no player, who takes it for themselves | `TableDetail` |
| `PUT /tables/{t}/roster/{entry_id}/name` | `renameRosterEntry(tableId, entryId, name)` | In a game with no referee before the start: the owner of a stored character, or the player of a ready-made one | `TableDetail`. `name` is 1-100 characters. |
| `DELETE /tables/{t}/roster/{entry_id}` | `removeFromRoster(tableId, entryId)` | Character owner or referee. In a game with no referee, the character's player, or any member when it has no player. | `TableDetail`. During a game, an entry that is in the game stays (`409 game_active`). An entry that waits, or that left the game (`left_game`), can be deleted. Deleting a waiting entry writes a withdrawal or decline notice and counts against the offer budget. Deleting an entry that left writes no notice. |
| `POST /tables/{t}/roster/roll` | `rollParty(tableId, body?)` | Member of a game with no referee, before the start (rate-limited) | `TableDetail`. See [Ready-made parties](#ready-made-parties). |
| `POST /tables/{t}/roster/roll-again` | `rollPartyAgain(tableId, body?)` | Member of a game with no referee, before the start (rate-limited) | `TableDetail`. See [Ready-made parties](#ready-made-parties). |
| `GET /rulesets` | `listRulesets()` | User | `StartingRulesetList`: the `standard` and `creation_house_rules` starting rulesets |
| `POST /tables/{t}/ability-rolls` | `rollAbilities(tableId, body?)` | Table member, in any phase | `201` `AbilityRoll`: `bxapi`'s roll, whose `rolls` hold the dice behind each score, with `table_id`, the recorded `rules`, and `rerolls_left` |
| `GET /tables/{t}/ability-rolls/current` | `getCurrentAbilityRoll(tableId)` | Table member | `AbilityRoll`: the user's newest open roll at the table, or `null` when there is none |
| `GET /ability-rolls/{roll_id}` | `getAbilityRoll(rollId)` | Roll owner, still a member of the roll's table | `AbilityRoll` |
| `GET /ability-rolls/{roll_id}/starting-rolls` | `getStartingRolls(rollId)` | Roll owner | `StartingRollsStatus` |
| `GET /ability-rolls/{roll_id}/adjustment-limits?class_id=` | `getAdjustmentLimits(rollId, query)` | Roll owner (rate-limited) | `AdjustmentLimits`: `bxapi`'s limits on the ability score trade for the roll and class |
| `POST /ability-rolls/{roll_id}/hit-points` | `rollHitPoints(rollId, body)` | Roll owner (rate-limited) | `StartingRolls` |
| `POST /ability-rolls/{roll_id}/gold` | `rollStartingGold(rollId, body)` | Roll owner (rate-limited) | `StartingRolls` |
| `POST /characters/preview` | `previewCharacter(body)` | User | `bxapi` generated character, from a `CharacterPreviewRequest` with an optional `ruleset` and `seed` and no roll |
| `POST /characters/check` | `checkCharacter(body)` | Roll owner (rate-limited) | `CharacterCheck` |
| `POST /characters` | `createCharacter(body)` | Roll owner | `bxapi` `StoredCharacter`. The body needs `ability_roll_id`. |
| `GET /characters` | `listCharacters()` | User | Stored character list |
| `GET /characters/{id}` | `getCharacter(id)` | Owner, referee of a table rostering the character, or any member of a game with no referee rostering it | `bxapi` `StoredCharacter` |
| `DELETE /characters/{id}` | `deleteCharacter(id)` | Owner | `204`. A character whose roster entry is in a running game's party stays (`409 game_active`). So does one that another person plays in a game with no referee (`403 forbidden`). An entry that only waits goes with the character. |

Every route that answers with a `TableDetail` builds it for the caller's role after the change, and the `table` message that follows is built for each recipient's role. At a refereed table, only a referee's copy has `invite_code`, so a player's `POST /join` response leaves out the code they just used. A referee who makes themselves a player gets a response without the code. A member whom a referee promotes receives the code in their new snapshot without reloading, and `RefereeTableDetail.parse` from `@bxvtt/shared/protocol` checks that a response has it.

### A person with no name

A user with an empty `name` can create a game with no referee and play it alone. The server answers `403 name_required` to a request that would show them to someone else: `POST /join` for a table they aren't in, `POST /tables` for a refereed table, and `POST /tables/{t}/invite-code`. The `TableDetail` of their own game has no `invite_code`. After `PATCH /users/me` sets a name, the server sends each of their connections a `table` message with the code.

### Rules, adventures, sessions, saves, feed, and annotations

| Method and path | `BxvttClient` method | Authorization | Response |
| --- | --- | --- | --- |
| `GET /rules/{path}` | `rules(path, query?)` | Public | Proxied `bxapi` `/v1/rules/{path}` with `ETag` |
| `GET /rules/encounter-table?level_number={n}` | `getEncounterTable(levelNumber)` | Public | `bxapi` `EncounterTable`: the standard wandering monster table that `bxapi` rolls on for dungeon level `n`, with `ETag`. See [Standard wandering table](#standard-wandering-table) |
| `GET /rules/adventure-sizes` | `getAdventureSizes()` | Public | The number of levels and the layout of a level for each `size` of a rolled dungeon, from `bxapi`'s `GET /v1/generate/adventure-sizes`, with `ETag` |
| `GET /rules/wilderness` | `rules('wilderness')` | Public | `bxapi` `WildernessRules`: the travel cost and the chances of each terrain, with `ETag` |
| `GET /rules/wilderness/march` | `rules('wilderness/march', query)` | Public | `bxapi` `MarchResponse`: the time to leave a hex. It takes `terrain`, `rate`, `road`, `crossed`, and `rounds`. |
| `GET /rules/wilderness/evasion` | `rules('wilderness/evasion', query)` | Public | `bxapi` `EvasionChance`: the chance to escape outdoors. It takes `terrain`, `fleeing`, `pursuers`, `fleeing_rate`, `pursuit_rate`, `fleeing_surprised`, and `pursuers_surprised`. |
| `GET /catalogs/{catalog}` | `fullCatalog(catalog)` | Public | `FullCatalog` (`classes`, `equipment`, `monsters`, `spells`, `magic-items`) |
| `POST /dice/roll` | `rollDice(body)` | User | `bxapi` `DiceRollResponse` |
| `POST /tables/{t}/generate/{kind}` | `generate(tableId, kind, body)` | Referee | `bxapi` generator output. `kind` is `treasure`, `npc-party`, `room`, `monsters`, `character`, `wilderness-roll`, `wandering-encounter`, or `high-level-party`. |
| `GET /tables/{t}/adventures` | `listAdventures(tableId)` | Table member | `AdventureList`. A referee gets every adventure the table can play, with an empty `license_notice`, and each one that isn't rolled has `referee_text`, the counts of its referee text (see [Reading an adventure before a game](#reading-an-adventure-before-a-game)). A player gets no adventure before a game starts, and the adventure being played after, with only its name, its `map_name`, and each dungeon's `id` and `name`: the description, hooks, party, and town fields are empty. `map_name` is the name of the adventure's map, or `null` for an adventure with no map. During a game, the listing whose `id` is the game's `adventure_id` has the map name and the dungeons of the game itself, and in a game on a map only the ones on the players' chart. Its `id` is empty when `adventure_id` is `null`. A player's copy has no `size`. Find it by `id`, because two adventures can share a title. |
| `GET /adventures` | `listPlayableAdventures()` | Public, or User | `PlayableAdventureList`: the user's own adventures, newest first, and then the server's. Without a token, only the server's. See [A person's own adventures](#a-persons-own-adventures). |
| `GET /adventures/{id}` | `getPlayableAdventure(id)` | Public for the server's adventures, or the adventure's owner | `PlayableAdventure` |
| `POST /adventures` | `addPlayableAdventure(doc, hostKey?)` | User (`X-Host-Key` required when configured) | `AddedAdventure`: `201` for a new adventure, and `200` with `added: false` when the user already has one from the same file |
| `POST /adventures/roll` | `rollPlayableAdventure(body, hostKey?)` | User (`X-Host-Key` required when configured) | `201` `PlayableAdventure` |
| `DELETE /adventures/{id}` | `removePlayableAdventure(id)` | Owner | `204`. One of the server's adventures gets `403 adventure_read_only`. |
| `POST /tables/{t}/adventures/validate` | `validateAdventure(tableId, doc, hostKey?)` | Referee (`X-Host-Key` required when configured) | `AdventureValidation`. A valid file has `referee_text`. A refused file can have `problems` and `problems_more` (see [Checking an adventure file](#checking-an-adventure-file)). |
| `POST /tables/{t}/adventures` | `uploadAdventure(tableId, doc, hostKey?)` | Referee (`X-Host-Key` required when configured) | `AdventureListing`, with `referee_text` |
| `GET /tables/{t}/adventures/{id}/document` | `getAdventureBook(tableId, id)` | Referee | `bxapi` `Adventure`, compressed, with a weak `ETag`. See [Reading an adventure before a game](#reading-an-adventure-before-a-game). |
| `DELETE /tables/{t}/adventures/{id}` | `deleteAdventure(tableId, id)` | Referee | `204` |
| `POST /tables/{t}/game` | `startGame(tableId, body)` | Referee, or any member with a character on the roster of a game with no referee | `GameState`. The game plays by the table's `settings.ruleset`, and the body takes no `ruleset`. `GameState.ruleset` holds the ruleset the game plays by, and `GameState.max_party_size` the most members a party can have. In a game with no referee, `GameState.last_standing` states [who is left](../architecture.md#from-gathering-to-finished) when no player character stands. |
| `GET /tables/{t}/game` | `getGame(tableId)` | Table member | `GameState` |
| `DELETE /tables/{t}/game` | `endGame(tableId)` | Referee | `204`. Returns to the roster. During a visit, makes a save with `lobby_return: true` and leaves the visit open. |
| `POST /tables/{t}/game/payment/preview` | `previewPayment(tableId, command, expectedRevision?)` | The person who can give the order in a game with no referee | [`PaymentPreview`](#payments) |
| `POST /tables/{t}/game/commands` | `sendCommand(tableId, cmd, expectedRevision?, walk?)` | Command permission class | `CommandResult` |
| `POST /tables/{t}/game/members` | `addGameMember(tableId, characterId, expectedRevision?)` | Referee, or a player for their own character in town. Nobody in a game with no referee. | `CommandResult`. See [Adding a character to a running game](#adding-a-character-to-a-running-game). |
| `POST /tables/{t}/game/members/{member_id}/remove` | `removeGameMember(tableId, memberId, giveTo, expectedRevision?)` | Referee, or the player who gives the member's orders, with limits. Nobody in a game with no referee. | `CommandResult`. See [Removing a member from a running game](#removing-a-member-from-a-running-game). |
| `GET /tables/{t}/game/events` | `listEvents(tableId, query?)` | Table member (`referee` visibility requires referee) | `bxapi` `EventPage` |
| `GET /tables/{t}/game/referee` | `getRefereeState(tableId)` | Referee | `RefereeState` |
| `GET /tables/{t}/game/adventure` | `getAdventureDocument(tableId)` | Referee | `bxapi` `Adventure`, compressed, with a weak `ETag` |
| `GET /tables/{t}/game/rules/spells/{spell_id}` | `getSessionSpell(tableId, spellId)` | Table member | `bxapi` `SpellTemplate` from the session's catalog, with `ETag` |
| `PUT /tables/{t}/game/seats/{member_id}` | `setSeat(tableId, memberId, userId)` | Referee. In a game with no referee, the user in the seat, or any member who takes an empty seat for themselves. | `SeatList` |
| `GET /tables/{t}/game/declarations` | `getDeclarations(tableId)` | Table member | `DeclarationsState` or `null` |
| `PUT /tables/{t}/game/declarations/{member_id}` | `declare(tableId, memberId, decl, round?)` | The user who gives the member's orders, or a referee | `DeclarationsState` |
| `DELETE /tables/{t}/game/declarations/{member_id}` | `clearDeclaration(tableId, memberId)` | The user who gives the member's orders, or a referee | `DeclarationsState` |
| `POST /tables/{t}/game/declarations/preview` | `previewCandidates(tableId, candidates)` | The user who gives the member's orders, or a referee, for each candidate's member | `PreviewCandidatesResult` |
| `POST /tables/{t}/game/declarations/check` | `checkDeclaration(tableId, memberId, declaration)` | The user who gives the member's orders, or a referee | `DeclarationCheck` |
| `POST /tables/{t}/game/declarations/resolve` | `resolveRound(tableId, fillWithHold?)` | Party-command sender (early fill requires referee) | `ResolveRoundResult` |
| `GET /tables/{t}/game/battle-end` | `getBattleEnd(tableId)` | Table member | `BattleEnd` (the player view's encounter and party just before the command that ended the last battle, while that command is the game's newest) or `null`. The server holds it in memory, so it is `null` after a restart. |
| `POST /tables/{t}/game/declarations/hold-for-away` | `holdForAway(tableId, round?)` | Member of a game with no referee who is present | `DeclarationsState`. `404 not_found` at a refereed table. See [People who are away](#people-who-are-away). |
| `GET /tables/{t}/game/tactical` | `getTactical(tableId)` | Table member | `TacticalState` or `null` outside a tactical battle |
| `PUT /tables/{t}/game/tactical/declarations/{member_id}` | `declareTactical(tableId, memberId, decl, expectedRevision?)` | The user who gives the member's orders, or a referee | `TacticalState`. `{}` is a valid declaration. |
| `DELETE /tables/{t}/game/tactical/declarations/{member_id}` | `clearTacticalDeclaration(tableId, memberId, expectedRevision?)` | The user who gives the member's orders, or a referee | `TacticalState` |
| `PUT /tables/{t}/game/tactical/guards/{member_id}` | `chooseGuard(tableId, memberId, guard, state)` | The user who gives the member's orders, in a game with no referee | `TacticalState`. `404 not_found` at a refereed table. |
| `POST /tables/{t}/game/tactical/round` | `openTacticalRound(tableId, expectedRevision?, byItself?)` | Party-command sender | `OpenTacticalRoundResult` |
| `POST /tables/{t}/game/tactical/area-preview` | `previewTacticalArea(tableId, action)` | The user who gives the member's orders, or a referee, for the action's member | `TacticalAreaResult` |
| `GET /tables/{t}/saves` | `listSaves(tableId)` | Table member | `SaveList` |
| `POST /tables/{t}/saves` | `createSave(tableId, label?)` | Table member | `SaveEntry` |
| `PATCH /tables/{t}/saves/{save_id}` | `renameSave(tableId, saveId, label)` | Save creator or referee. In a game with no referee, any member for an autosave or a save whose creator left. | `SaveEntry` |
| `DELETE /tables/{t}/saves/{save_id}` | `deleteSave(tableId, saveId)` | Save creator or referee. In a game with no referee, any member for an autosave or a save whose creator left. | `204` |
| `POST /tables/{t}/saves/{save_id}/restore` | `restoreSave(tableId, saveId)` | Referee | `GameState` |
| `POST /tables/{t}/saves/{save_id}/restore` | `askToRestore(tableId, saveId)` | Member of a game with no referee who is present | `RestoreAnswer`, with `201` for a restored game and `202` for a question. See [Restoring by agreement](#restoring-by-agreement). |
| `POST /tables/{t}/restore-question/{question_id}/answer` | `answerRestore(tableId, questionId, answer)` | Member of a game with no referee: `agree` or `refuse` for anyone present except the asker, and `withdraw` for the asker | `RestoreQuestionResponse` |
| `POST /tables/{t}/order-questions` | `askOrder(tableId, command, expectedRevision?)` | Member of a game with no referee who acts for the party | `AskOrderResponse`, with `201`. See [Asking a friend for an order](#asking-a-friend-for-an-order). |
| `POST /tables/{t}/order-questions/{question_id}/answer` | `answerOrder(tableId, questionId, answer)` | In a game with no referee, the member's player can `agree` to an order, `pay` a share or `refuse` either. The person who asked can `withdraw`. | `AnswerOrderResponse` |
| `GET /tables/{t}/saves/{save_id}/document` | `exportSave(tableId, saveId)` | Referee | `bxapi` save JSON document |
| `GET /tables/{t}/feed` | `getFeed(tableId, query?)` | Table member | `FeedPage` |
| `POST /tables/{t}/feed` | `postFeed(tableId, body)` | Table member | `FeedEntry` |
| `GET /tables/{t}/annotations` | `getAnnotations(tableId, level)` | Table member (mapped levels only for players) | `LevelAnnotations` |
| `POST /tables/{t}/annotations` | `createAnnotation(tableId, body)` | Table member (mapped levels only for players) | `Annotation` |
| `DELETE /tables/{t}/annotations/{id}` | `deleteAnnotation(tableId, id)` | Annotation author, the member who has the author's place in a game with no referee, or referee | `204` |
| `POST /tables/{t}/annotations/clear` | `clearAnnotations(tableId, level)` | Referee | `204` |
| `GET /tables/{t}/notes/{kind}` | `getNotes(tableId, kind)` | Table member (`referee` kind requires referee) | `Notes` |
| `PUT /tables/{t}/notes/{kind}` | `updateNotes(tableId, kind, text, version)` | Table member (`referee` kind requires referee) | `Notes` |

Pins and drawings belong to an adventure at a table. Annotation responses and `annotations` frames include `adventure_id`. Two adventures can use the same dungeon ID and level without sharing marks. See [Marks on a map](../architecture.md#marks-on-a-map).

`GET /api/rules/{path}` proxies `classes`, `monsters`, `spells`, `equipment`, `magic-items`, `languages`, `tables`, `commands`, `adventure-sizes`, and `license` (plus optional `/{id}` and query filters). It also proxies the rules of `wilderness`, which have no IDs, and two calculations that take their numbers in the query: `wilderness/march` and `wilderness/evasion`. It caches entries in memory and revalidates them with `bxapi` every 5 minutes. The rules and catalog responses set `Cache-Control: private, no-cache`, so a browser checks each one with its `ETag` before it uses a stored copy. `GET /api/rules/license` and `GET /api/rules/tables/dungeon-design` ignore their query strings. `GET /api/catalogs/{catalog}` bundles every full entry of `classes`, `equipment`, `monsters`, `spells`, or `magic-items` into a single gzip-compressed, `ETag`-cached response so the client never issues N+1 entry fetches.

Both routes answer a visitor with no token, so anyone can read the rules reference from the home page. They return the rulebook's text and tables, which are the same for everyone. A request with a token that the server doesn't know still gets `401 unauthorized`. One IP address can read 300 responses a minute without a token, not counting `license` and `tables/dungeon-design`, and gets `429 rate_limited` beyond that.

`GET /api/tables/{t}/game/rules/spells/{spell_id}` proxies `bxapi`'s `GET /v1/sessions/{id}/rules/spells/{spell_id}` for the table's game, so it returns a spell that the adventure bundles, which `GET /api/rules/spells/{id}` doesn't have. Any member of the table, player or referee, may read it. It answers for a spell that the player view names in `spell_names`, and answers `404 not_found` for any other spell, and for an ID that no catalog has. An adventure's author chooses the IDs of its spells, so an ID can contain any characters. The ID of a spell that the party brought from another adventure has that adventure's key in front, such as `@mines/glow`. Encode the whole ID, so the slash is `%2F`. A non-member gets the same `404` as for a table that doesn't exist. The response has `Cache-Control: private, no-cache` and an `ETag`, and a matching `If-None-Match` gets `304`.

### Campaigns and visits

Read `TableDetail.campaign` or the snapshot's `campaign` for the choices this member can make. Replace that state on each `campaign` frame. Use `ServerMessage` for the full union of frames and `TableList` for `GET /api/tables`. At `phase: "between"` the party has no active session. Read `campaign.party`, `waiting` and `map` instead. Check `unavailable` before showing the party.

When `campaign.adventures_pending` is true, request `GET /tables/{t}?campaign=adventures` when you open the list or the referee chooses **Go on**. The SDK call is `getTable(id, { campaign: 'adventures' })`. Wait for the full list before you show the losses or confirm a choice.

The [route table](../architecture.md#going-on-to-another-adventure) lists paths and permissions. Send the current [protocol header](#an-order-names-its-game) and send the value of `campaign.game_number` as `game_number` in the body of each order, even between adventures. Use the version of the choice the member saw.

1. For `POST /tables/{t}/campaign/go-on`, send `adventure` with the destination's `listing.id` and its `version`. To leave without choosing the next adventure, omit `adventure` and use `going_on.version`. A referee always omits the destination. Without a referee the first departure needs one.
2. If `question` appears, send `POST /tables/{t}/questions/{id}/answers` with the question's `version` and `answer` set to `agree`, `refuse` or, for the asker, `withdraw`. A change can clear earlier answers. If `confirmed` becomes false, the asker must confirm the revised choice with the original route.
3. If `act.status` is `pending`, wait for the result. For `failed` with `may_retry`, send the displayed `attempt` to `POST /tables/{t}/acts/{id}/retry`. Read the updated state before another order.
4. Between adventures, use `POST /tables/{t}/campaign/visits` with the chosen `adventure` and `version` to begin or resume.

When a `starts_over` loss includes `cause`, the party can't return to the adventure. The party has no map (`no_map`), the adventure has no place on the map (`unplaced`) or the adventure uses another map (`other_map`). When the party resumes an adventure, `GameEntry.adventure_name` gives its title at the time. Older entries can omit it.

After a fall, send the selected `character_ids` and `revision` to `POST /tables/{t}/campaign/carry-on/preview`. Show the losses or rejections. To confirm, add the returned `version` and post to `/tables/{t}/campaign/carry-on`. To undo an eligible visit, check `visit.may_undo` and send `visit.version` as `version` to `POST /tables/{t}/campaign/undo`.

Use `SaveEntry.current` to group saves. Check `restore` before offering an action.

| Value | Action |
| --- | --- |
| `game` | Restore a standalone game. |
| `visit` | Restore the party in its open visit. |
| `new_game` | With no referee, post to `/tables/{t}/saves/{save_id}/new-game` with a fresh `request_id` and any required `host_key`. Repeat the same ID for a retry. At a refereed table, return to the roster before restoring. |
| `apart` | Restore a separate game. It can't go on while the original party exists. |
| `busy` | Wait for campaign deletion to finish. |

For a party the referee set aside, show `SaveEntry.adventure_name` and the names in `party` when present. Check `last_for_visit` before deleting a save. It marks the last way back to a party the referee set aside.

### Reading an adventure before a game

`GET /api/tables/{t}/adventures/{id}/document` returns an adventure that the table can play, before a game starts, so a referee can read it. `{id}` is an `id` from `GET /api/tables/{t}/adventures`. The response is the adventure as `osrlib` reads it, with no envelope:

- **A built-in or uploaded adventure, or a sample bxvtt has uploaded:** The server returns `bxapi`'s `GET /v1/adventures/{id}/parsed`, which fills in every field that the document leaves out with its default.
- **A sample bxvtt hasn't uploaded:** `bxapi` doesn't have the sample yet, so the server returns the `payload` of the sample's file. The file can leave out any field that has a default, such as `referee_sections`, `roster`, a level's `name`, an area's `referee_notes`, or a wandering table's `dice`, even though the `Adventure` type lists the field as present. Read a missing field as its default: `""`, `[]`, or `"1d20"` for `dice`.

A player gets `403 referee_required`, and a non-member gets the same `404 not_found` as for a table that doesn't exist. A rolled dungeon gets `404 not_found` with `resource: "adventure document"`, because a referee reads a rolled dungeon's stocking instead, and an unread dungeon asks the referee to confirm first.

A referee's listing gives each adventure that isn't rolled a `referee_text` object, which the server counts from the same document: `sections` (entries in `referee_sections`), `npcs` and `factions` (`roster` entries of each `kind`), `rooms` (areas on every level of every dungeon), and `rooms_with_notes` (areas whose `referee_notes` contains text). The field is missing when the server can't read the document, or can't read it within 2 seconds. In that case the server goes on reading it and includes the counts in a later listing, and after a failure it tries again a minute later. A missing field means that the counts are unknown, not 0. A player's listing never includes it.

This route and `GET /api/tables/{t}/game/adventure` answer with brotli or gzip, as the request's `Accept-Encoding` allows, and set `Vary: Accept-Encoding` and `Cache-Control: private, no-cache`. A body smaller than 1 KB isn't compressed. The `ETag` is weak (`W/"..."`), and every encoding of the same document shares it, so a matching `If-None-Match` gets `304` whichever encoding the cached copy uses. For `GET /api/tables/{t}/adventures/{id}/document`, the server keeps up to 100 documents in memory, and keeps a built-in adventure's document and counts for 5 minutes, because updating `bxapi` can change them. For `GET /api/tables/{t}/game/adventure`, the server keeps the documents of up to 100 game sessions in a separate cache.

### A person's own adventures

The routes under `/api/adventures` serve the adventures that a person can create a [game with no referee](../architecture.md#games-with-no-referee) from. Pass an adventure's `id` as `adventure_id` to `POST /api/tables` with `kind: "no_referee"`. Another person's adventure gets `404 not_found`.

A `PlayableAdventure` has only these fields:

- **`id`, `name`, `description`, and `hooks`:** `hooks` lists the author's reasons for the party to go.
- **`source`:** `included` for one of the server's adventures, `added` for one from the user's file, and `rolled` for a dungeon the user rolled.
- **`party`:** `min_level`, `max_level`, `min_size`, and `max_size`, or `null` when the adventure states no party. Either size can be `null`.
- **`size`:** `small`, `medium`, or `large`, or `null` until the server has read it from `bxapi`. The server never sends the counts of levels and rooms behind it.
- **`author`, `based_on`, `license_notice`, and `document_version`:** the credit, the source, the licence, and the version that the file states, each as its author wrote it, or an empty string. The items of `GET /api/adventures` have no `license_notice`, because its length has no limit but the file's. Read the adventure itself to show its licence.
- **`town`:** the town's `name` and `description`.
- **`map_name`:** the name of the map that the party crosses. An unnamed map can have an empty string. An adventure with no map has `null`. It's also `null` for an adventure that an earlier release stored, until the server has read it again, and for a built-in adventure whose document the server can't read within 2 seconds. The server sends nothing else of the map.
- **`added_at`:** when the user added or rolled the adventure, or `null` for one of the server's.
- **`ignored_fields`:** how many fields of the user's file the game ignores.
- **`wins_on_return`:** `true` for an adventure from the user's file with a quest that wins only when the party is in town with no expedition under way. It is `false` for every other adventure, and `null` until the server has read the file's quests.
- **`check`:** what stands in the adventure's way with no referee, or `null` when nothing does or the server has no result yet. `verdict` is `unfinishable`, `not_checked`, or `some_gaps`. With the last two, `needs_referee` is how many things need a referee. In the items of `GET /api/adventures`, `check` is the verdict alone, and `null` in place of `some_gaps`. The server never sends the rest of `bxapi`'s review, which names rooms and creatures.

On a server with a host key, `POST /api/adventures` and `POST /api/adventures/roll` need it in the `X-Host-Key` header, percent-encoded as `encodeURIComponent` does it. A missing or wrong key gets `403 host_key_required`. Its [reason](#reasons-and-names-in-a-refusal) tells the two apart.

Every route that takes an adventure file accepts up to 8 MiB. When a file is larger, the server reads the rest of the upload, for at most 10 seconds, before it answers `413 content_too_large`. An earlier answer could close the connection before the client reads it.

`POST /api/adventures` takes the parsed JSON file as its body. When it refuses a file, the response never says where a problem is:

| Refusal | Problem |
| --- | --- |
| The file isn't JSON, or is cut off | `400 bad_request` |
| The file is too large | `413 content_too_large` |
| The JSON isn't an adventure | `422 content_invalid` with `reason: "not_adventure"` |
| The adventure has problems that `bxapi` finds | `422 content_invalid` with `reason: "problems"` and `problem_count` |
| The adventure has no name | `422 content_invalid` with `reason: "name_empty"` |
| The adventure's name is longer than 80 characters | `422 content_invalid` with `reason: "name_too_long"` and `limit` |
| The description is longer than 10,000 characters | `422 content_invalid` with `reason: "description_too_long"` and `limit` |
| The adventure has more than 20 hooks | `422 content_invalid` with `reason: "too_many_hooks"` and `limit` |
| A hook is longer than 10,000 characters | `422 content_invalid` with `reason: "hook_too_long"` and `limit` |
| The town's name or description is longer than 10,000 characters | `422 content_invalid` with `reason: "town_too_long"` and `limit` |
| The file needs a newer version of the game service | `409 version_unsupported` |
| The user has as many adventures as the server allows | `403 forbidden` |

The server checks the name, the texts, and the number of hooks before it sends the file to `bxapi`. When several of those limits apply, the response has the first one in the order of the table.

`POST /api/adventures/roll` takes the fields of `RollDungeonRequest` except `unread`. An empty `name` gives the dungeon the name of its rolled setting. The server never returns the dungeon's document or its stocking.

Removing an adventure takes it off the list. A game created from it goes on, and can still start.

### Standard wandering table

A level whose `wandering.table` is `null` rolls its wandering monster checks on a standard table, which `bxapi` chooses from the level's `number`. `GET /api/rules/encounter-table?level_number={n}` returns that table as `bxapi` sends it from `GET /v1/rules/encounter-table`, so a client never works out the table from the `min_level` and `max_level` of `GET /api/rules/tables/encounters`. The response has the same `id` as one entry of that catalog's `tables`, and its rows cover the totals of its `dice` (`1d20` for every standard table), each row from `roll` to `roll_max`, or `roll` alone when `roll_max` is `null`. The route passes only `level_number` to `bxapi`, and no `q`, `limit`, or `offset`. It answers `422 validation_error` for a `level_number` that is missing, empty, not a whole number, or below 1, and `404 not_found` for any sub-path. No other rules route passes `level_number`. It takes the same token, cache, and `If-None-Match` handling as every other rules route.

### Checking an adventure file

`POST /api/tables/{t}/adventures/validate` checks an adventure document with `bxapi` and stores nothing. Only a referee of the table can call it, and a player gets `403 referee_required`. A body that isn't a JSON object with a `kind` gets `422 validation_error`, and the server doesn't send it to `bxapi`.

On a server with a host key, this route and `POST /api/tables/{t}/adventures` need the key in the `X-Host-Key` header, percent-encoded as `encodeURIComponent` does it. A missing or wrong key gets `403 host_key_required` with `add_adventure` in `act`. `POST /api/tables/{t}/adventures/roll` needs no key, because `bxapi` writes the document. Its response has a `seal`, a keyed hash of the document. `POST /api/tables/{t}/adventures/rolled` needs no key when the dungeon comes back with its seal and an unchanged document. Otherwise it needs the key, as the other two routes do. A seal stops working when the server restarts.

When `bxapi` accepts the file, the response has `valid: true`, the adventure's `AdventureInfo` in `adventure`, and `referee_text`, the same counts a referee's listing has, which the server counts from the `payload` of the file you sent. `POST /api/tables/{t}/adventures` returns the same counts in its listing, counted from the file it stored.

When `bxapi` refuses the file with `content_invalid`, the response has `valid: false`, and:

- `detail` is "This adventure file isn't valid."
- `engine_detail` is `bxapi`'s `detail` as `bxapi` sent it, at most 1,000 characters.
- `problems` lists each problem when the file's `payload` doesn't fit the engine's `Adventure` schema. Each entry has `place`, where the problem is in the author's words, such as `The Cellar, level 1 “The Oil Store”, room “Oil store”, referee notes`, and `message`, `bxapi`'s message for it without osrlib's `Value error, ` prefix. `place` is `null`, never empty, for a problem with the adventure as a whole, such as duplicate roster IDs. The server builds `place` from each entry's `loc` in `bxapi`'s `errors` and the names in the file:
  - A field reads as its name in plain words, such as `referee notes`, and `guidance` reads `narration notes`.
  - A key the author wrote in a mapping reads in quotes after its field, such as `edges “1,0:west”, kind`. A key of `travel_turns` names its dungeon when the file has a dungeon with that ID, such as `Wickmoor, travel turns to the Cellar`.
  - A position in a list that has no name of its own reads `item {n}`, such as `monster ids, item 1`.
  - A name or key from the file loses its format characters (such as a right-to-left override or a zero-width space), has its line breaks and control characters turned into spaces, and is cut to 80 characters. The server reads only the file's own members, so a key named `constructor` prints as written. The browser shows `place` inside a `<bdi>` element.
- `problems_more` counts the problems that the list leaves out. `bxapi` lists at most 20 problems, each message at most 256 characters, and states the total in `error_count`, so `problems_more` is `error_count` minus the length of `problems`.

Any other `content_invalid` refusal, such as a monster ID that the catalog doesn't have or an envelope of another kind, has no `problems` or `problems_more`, and `engine_detail` alone describes it. A `version_unsupported` refusal, for a file made for a newer version of the game service, has the `detail` "This adventure file was made for a newer version of the game service. Ask the server host to update it." and `bxapi`'s message in `engine_detail`. Both kinds of refusal can have `unknown_fields` and `unknown_field_count`, as a valid file can.

`POST /api/tables/{t}/adventures/rolled` refuses a rolled dungeon that `bxapi` won't load with `content_invalid` and the `detail` "The game service can't load this dungeon. Roll another, or ask the server host to update the game service.", because no one wrote the dungeon as a file.

## WebSocket protocol (`/ws`)

Clients send `auth` as their first frame within 10 seconds of connecting. `TableConnection` handles heartbeats, exponential-backoff reconnection, and `feed_after` catch-up automatically.

| Direction | `type` | Payload fields |
| --- | --- | --- |
| Client to server | `auth` | `token`, `table_id`, optional `feed_after` (`seq` cursor), and optional `report`, which has the last input on the page in the fields of a `heartbeat`: `idle_ms`, and the optional `input`, `ends_absence`, `page`, and `check`. |
| Client to server | `heartbeat` | Keepalive frame (sent every 20 seconds by `TableConnection`), with the optional `idle_ms`, the milliseconds since the last input in the tab, or `null` when it has had none since the last report on this connection, the optional `input`, an ID that the page makes for that input, the optional `ends_absence`, the name of the absence that an input ended, the optional `page`, an ID that the page keeps when it reconnects, and the optional `check`, the `id` of the `idle_check` that it answers. |
| Client to server | `ping` | `dungeon_id`, `level_number`, `x`, `y` cell coordinates. |
| Client to server | `resync` | Optional `feed_after`; requests a fresh `snapshot`. |
| Client to server | `activity` | Set `activity` to the place you have open in town, the orders you take, or `null` to end a visit. To end your walk, set it to `null` and put the walk's ID in `walk_id`. Include the current holder's user ID in `take_over_from` when you take over. Orders need [`protocol`](#an-order-names-its-game) too. See [What people see of each other](#what-people-see-of-each-other). |
| Client to server | `stop_walk` | `user_id` of the walker, the `walk_id` of their walk in `activities`, and [`protocol`](#an-order-names-its-game). |
| Server to client | `snapshot` | `user`, `role`, `table`, `presence`, `game`, `declarations`, `tactical`, `feed`, `annotations`, `notes`, `server_time`, `rejoin_requests` (referees, and every member of a game with no referee), and `activities`, `restore_question`, and `order_questions` (games with no referee only). |
| Server to client | `presence` | `presence.online` list of connected user IDs. A game with no referee also has `presence.away` and `presence.long_waits`. |
| Server to client | `table` | Complete updated `TableDetail`, built for the recipient's current role (`invite_code` for referees only). |
| Server to client | `game` | Complete role-projected `GameState`, or `null` in the lobby. |
| Server to client | `feed` | Single new `FeedEntry` visible to the recipient. |
| Server to client | `declarations` | Complete `DeclarationsState`, or `null` outside battle. |
| Server to client | `tactical` | Complete `TacticalState`, or `null` after a tactical battle. The server sends it after the `game` message of the same revision, and a table that has never fought on a grid receives none. |
| Server to client | `annotations` | Full annotation list for one dungeon level in the adventure identified by `adventure_id`. A player gets it only for a level on the party's map. |
| Server to client | `ping` | Map ping with `user_id` and `at` timestamp (delivered to players only on mapped levels). |
| Server to client | `notes` | Updated `Notes` document (`party` or `referee`). |
| Server to client | `rejoin_requests` | Pending rejoin requests for the table (referees, and every member of a game with no referee). |
| Server to client | `activities` | In a game with no referee, replace your list with `activities`. It includes everyone's orders and the other players' walks and visits in town. |
| Server to client | `walk_stopped` | `walk_id` of the recipient's walk, and `user_id` of the person who stopped it. |
| Server to client | `campaign` | Replace the member's `campaign` state. Optional `ended` identifies a question and why it ended. See [Campaigns and visits](#campaigns-and-visits). |
| Server to client | `restore_question` | `question`, the open `RestoreQuestion` or `null`, and `ended`, which states how the last one ended. Games with no referee only. See [Restoring by agreement](#restoring-by-agreement). |
| Server to client | `order_questions` | `questions`, every open `OrderQuestion` that the recipient asked or has to answer, oldest first, and `ended`, which states how one ended or is `null`. Only those two people receive it, in games with no referee. See [Asking a friend for an order](#asking-a-friend-for-an-order). |
| Server to client | `notice` | `code` (`table_changed`, `game_restored`, `game_started`, or `game_ended`) and `detail`. In a game with no referee that has one member, the browser that asked for a restore doesn't receive `game_restored`. |
| Server to client | `heartbeat` | `server_time`. |
| Server to client | `idle_check` | `id`. In a game with no referee, the server asks whether the person has done something on this page before it counts them as idle. Answer at once with a `heartbeat`. `TableConnection` does so. |
| Server to client | `error` | `code` and `detail` when a client frame fails validation or rate limits, or before the server closes a socket whose snapshot it can't build (`bxapi_unavailable`, `bxapi_outdated`, or `game_missing`; see [A game that can't be loaded](#a-game-that-cant-be-loaded)). When the client sends one kind of frame too often, `refused` has that kind (`activity`, `stop_walk`, `ping`, or `resync`), and `retry_after` has the seconds to wait. When an IP address sends too many tokens that don't work, the answer to `auth` is `rate_limited` with `retry_after` and `reason: "unauthorized"`. |
| Server to client | `removed` | `reason` (`left`, `kicked`, `table_deleted`, or, in a game with no referee, `moved` or `taken_back`), followed by socket closure. `taken_back` comes with the `name` of the person who took the place back. |

### WebSocket close codes (`WS_CLOSE_CODES`)

| Code | Name | Client behavior in `TableConnection` |
| --- | --- | --- |
| `1001` | `server_shutdown` | Reconnects with backoff. |
| `1009` | `message_too_large` | Frame exceeded 16 KiB or used binary encoding. |
| `1013` | `try_again_later` | Reconnects with backoff. |
| `4001` | `auth_failed` | Stops reconnecting (invalid, retired, or signed-out token). |
| `4003` | `removed` | Stops reconnecting (user left, was removed, or no longer has the place, or table was deleted). |
| `4008` | `rate_limited` | Exceeded connection quota or 40 frames per 2 seconds. |
| `4010` | `resync` | Reconnects immediately (sent when a member's role changes, and when the server finds the table's game missing). |
| `4012` | `game_missing` | Stops reconnecting (`bxapi` no longer has the table's game). `connect()` tries once more. |

## Problem responses (`PROBLEM_CODES`)

Every HTTP error returns an RFC 9457 `application/problem+json` object containing `status`, `title`, `detail`, `code`, and `request_id` (matching the `X-Request-Id` response header), wrapped as `BxvttProblemError` in the SDK:

- **400:** `bad_request`
- **401:** `unauthorized`, `token_retired`, `signed_out_elsewhere` (another browser signed this one out, or the limit of 20 browsers did, and then the problem has `limit`)
- **403:** `forbidden`, `referee_required`, `name_required`, `host_key_required`, `referee_command`, `adventure_read_only`
- **404:** `not_found`, `invite_invalid`, `return_link_invalid`
- **405:** `method_not_allowed`
- **409:** `last_referee`, `game_active`, `no_game`, `duplicate_character`, `roster_empty`, `revision_conflict` (includes `revision` and, in a game with no referee, `acted_first`), `walk_stopped` (includes `stopped_by` or `acted_first`; see [What people see of each other](#what-people-see-of-each-other)), `stale_version`, `not_in_battle`, `not_a_declarer`, `declarations_incomplete`, `use_declarations` (also for a direct `declare_tactical_round`), `ability_roll_used` (also for a roll that a later character or a sub-par restart closed), `ability_roll_locked` (includes `class_id`), `ability_rerolls_used` (includes `ability_score_rerolls` and `roll_id`), `ability_roll_superseded` (includes `roll_id`), `hit_points_not_rolled`, `gold_not_rolled`, `version_unsupported`, `session_busy`, `campaign_refused`, `campaign_conflict`, `campaign_busy`, `hand_off_refused`, `session_in_campaign`, `question_pending`, `rejoin_member_online`, `rejoin_pending`, `rejoin_not_pending`, `rejoin_no_approver`, `restore_pending` (a question about restoring a save is already open)
- **410:** `game_missing` (`bxapi` no longer has the table's game; see [A game that can't be loaded](#a-game-that-cant-be-loaded))
- **413:** `content_too_large`
- **415:** `unsupported_media_type`
- **422:** `validation_error` (includes `errors`, each with `path` and `message`; an error about a command's dice also has a `type`, `dice_invalid` or `dice_out_of_range`, and the second has `ctx` with the `highest` roll, the `limit`, and the `minimum`, and `diceIssueText` from `@bxvtt/shared/text` words both), `unknown_command`, `content_invalid` (when `bxapi` refuses an adventure that a referee checks, uploads, or starts a game from, or a save that a referee restores, `detail` says who fixes the file, and `engine_detail` contains `bxapi`'s own message, cut to 1,000 characters; an invalid `AdventureValidation` has the same two members, and its list of problems is described in [Checking an adventure file](#checking-an-adventure-file)), `character_invalid` (includes `rejections` or `field`/`index`/`id`), `party_invalid`
- **429:** `rate_limited` (includes `retry_after`, the seconds to wait, which the `Retry-After` header also has)
- **500:** `internal_error`, `campaign_unreadable`
- **502:** `bxapi_error`, `game_unreadable` (`bxapi` has the game but can't read it in a game with no referee or during a campaign visit. See [A game that can't be loaded](#a-game-that-cant-be-loaded)), `save_unreadable` (`bxapi` can't read the save to restore, because its rules engine was updated after the save was made), `invalid_response` (synthesized by SDK when a 2xx body is not JSON)
- **503:** `restore_not_saved` (the server couldn't save the current moment before a restore, so nothing changed), `bxapi_unavailable` (the server can't reach `bxapi`), `bxapi_outdated` (`bxapi` is older than 0.29.0 or runs an `osrlib` older than 4.3.0, so the server serves no game and rolls no ability scores until the host updates it; the WebSocket `error` message uses the same code), `server_unavailable` (synthesized by SDK when a proxy/tunnel returns non-JSON 502/503/504)
- **507:** `bxapi_storage_full` (includes `used_bytes` and `max_bytes`)

### Reasons and names in a refusal

A problem has `no_referee: true` when the request was about a game with no referee. Its `detail` then uses that game's words, and a client that writes its own text can do the same. The routes under `/api/adventures` always send it with a refusal, because only games with no referee use those adventures. Someone who isn't in a game doesn't get the member, unless they hold the game's invite code.

One `code` can cover several causes. For the causes in this table, the problem has a `reason` and the values that the sentence needs. A client that doesn't know a `reason` can use the `code` and `detail`:

| `reason` | `code` | Cause | Other members |
| --- | --- | --- | --- |
| `adventure_added` | `content_invalid` | `bxapi` refuses to start the game with an adventure that a person added from a file. | None |
| `adventure_rolled` | `content_invalid` | `bxapi` refuses to start the game with a dungeon that a person rolled. | None |
| `adventure_included` | `content_invalid` | `bxapi` refuses to start the game with an adventure included with bxvtt. The server host has to update bxvtt. | None |
| `roll_refused` | `content_invalid` | `bxapi` refuses to store a dungeon that a person just rolled for their own adventures. | None |
| `key_missing` | `host_key_required` | The request has no host key. | `act` |
| `key_wrong` | `host_key_required` | The host key is wrong. | `act` |
| `starter_only` | `forbidden` | Only the person whose game it is can remove someone or delete the game. | `act`, and `name` of that person |
| `not_offered` | `forbidden` | The request isn't one that the person can make, such as an answer to a question they asked themselves. | None |
| `person_gone` | `validation_error` | The person who would get the character has left the game. | `name`, or `null` when the server has no name |
| `seed_not_allowed` | `validation_error` | The request to start a game with no referee has a `seed`, and the server doesn't accept one. | `errors` |
| `played_in_game` | `forbidden` | Another person plays the character that the sender wants to delete. | `character`, `game`, and `name`, or `null` when the server has no name or the sender isn't in that game |
| `party_room` | `forbidden` | The party of a game with no referee has too few places left. | `places`, the number left |
| `marks_full` | `content_too_large` | The table, or the level, has as many map annotations as the server keeps. | None |
| `rolling_fast` | `rate_limited` | A person in a game with no referee rolls characters too quickly. | `retry_after` |
| `acting_fast` | `rate_limited` | A person starts walks too quickly. | `retry_after` |
| `return_link_invalid` | `rate_limited` | The return link doesn't work, and the address has sent too many that don't. | `retry_after` |
| `unauthorized` | `rate_limited` | The token doesn't work, and the address has sent too many that don't. | `retry_after` |
| `return_link_fast` | `rate_limited` | The return link works, and the person signed in with one too often. | `retry_after` |

`act` is what the request would have done: `create_table`, `start_game`, `add_adventure`, `roll_dungeon`, `remove_person`, or `delete_game`. A `name_required` refusal has `act: "create_table"` when the request would create a table with a referee.

[A person's own adventures](#a-persons-own-adventures) lists the reasons for refusing a file. In a game with no referee, `rejoin_member_online`, `rejoin_pending`, and `rejoin_no_approver` have the `name` of the member whose place the visitor asks for, and `restore_pending` has the `name` of the person who asked first.

## Key server protocols

### What players see, treasure commands, and monster targets

The player view (`game.view`) states everything the party perceives, and the server sends it to every member as `bxapi` returns it, adding nothing derived from the referee view. A client reads these fields from the view:

- **Areas:** `explored[].areas`, each entered area with its name, description, walked cells, and `trap_state`: `found` or `sprung` for a room trap the party knows, and `null` otherwise, including for a room with no trap. A room never shows `removed`.
- **Features:** `explored[].features`, each visible feature with an opaque `feature:` handle in `id`, its `description`, its `trap_state`, and `emptied`, which is `true` for an authored treasure cache the party has emptied. An emptied cache stays in the list under the same handle.
- **Caches in reach:** `features_here`, the `feature:` handles that `take_treasure`, `inspect_treasure`, and `remove_treasure_trap` accept from where the party stands. It's empty unless the game is exploring.
- **Features to work:** a feature in `explored[].features[]` or `town_features` that has `uses` is one the party can work with `use_feature`, such as a lever. Each use has a `use:` handle in `id`, the author's `label`, and a `price` (`value_cp` and `items`) or `null`. `rejections` has the rejections that `use_feature` would get now when it names nobody, and `member_rejections` has them for each member it could name. Send the handle in `use_id` every time, because the use on offer can change before the command arrives. `use_label` and `use_rejections` describe a feature with one use, and are empty for one with several. `features_here` doesn't list these features.
- **What a town offers:** `town_service_kinds`, the kinds of service that the town has, and `town_offered_services`, the places that the author named, each with its `kind`, `name`, and `description`. A town with no places of its own has every kind. In town, `GameState.commands` leaves out a command whose `town_service` in the command catalog is a kind that the town lacks, and `bxapi` refuses one that you send anyway with `town.service.not_offered`. `town_healing_funds_gp` has what the whole party can pay, and `town_sell_rejections` has the rejections that selling each valuable alone would get.
- **Item names:** `item_names` and `item_names_plural`, the singular and plural name of every item ID that the view shows, such as `vial of holy water` and `vials of holy water`. An unidentified magic item has its masked name, such as `potion`. `PileView.contents` lists each `item_id` and `quantity` in a pile of dropped goods.
- `party_light` reports `daylight`, `campfire`, `carried` or `none`. A light in `effects` keeps its `light_radius_feet` even when darkness covers the party or the bearer dies.
- **The rest of the map:** `explored[].transitions`, `explored[].entrance`, `dungeons`, and `can_travel_to_town`. A transition doesn't say where it leads, and a trap doesn't state its trigger.

A player's `take_treasure`, `inspect_treasure`, or `remove_treasure_trap` names a `feature:` handle or `pile` in `feature_id`, and a player's `use_feature` names a `feature:` handle, and in `use_id` a `use:` handle. The server answers any other `use_id` from a player with `accepted: false` and `exploration.feature.use_unknown`. For any other `feature_id` from a player, the server answers `accepted: false` with `exploration.feature.unknown` and doesn't call `bxapi`, because raw authored feature IDs still reach players in trap and search events and in `PlayerView.emptied_caches` ([osrlib-python#322](https://github.com/mmacy/osrlib-python/issues/322)). A referee can send either form, and the referee's tools send the handle from `RefereeState.feature_handles`, which maps each raw feature reference (`{dungeon}:{level}:{feature id}`, or a generated cache's ID) to its handle. `osrlib` refuses a hidden or guessed cache with `exploration.feature.unknown`, answers `remove_treasure_trap` with the same code whether the cache has no trap or an unfound one, and refuses to take an emptied cache with `exploration.feature.emptied`.

A player names a monster or NPC adventurer by the ID that the view lists in `view.encounter.groups[].members` (`{ id, status }`), in `targets` of `cast_spell`, `use_item`, and a battle declaration, and in `target_id` of `use_item`.

- **Refusals:** The server doesn't check targets. `bxapi` refuses an ID that the view doesn't list with the same rejection whether the creature exists or not: `magic.cast.unknown_target` for the target of a spell or a scroll, `items.use.unknown_target` for another device's `target_id` outside a battle, and `battle.declaration.unknown_group` for a group ID in a declaration's `target_group_id`. A referee's command gets the same refusal.
- **What players receive:** The server forwards a player's commands as they are. It stores a declaration with whatever target it names, keeping only the fields that `bxapi`'s `BattleDeclaration` defines and dropping any other, and sends every member the same declarations state. Rejections and preview refusals reach a player as `bxapi` returns them, and each one names only what the command or declaration named.
- The server makes **player copies** of events with `redactForPlayers` in `@bxvtt/shared/protocol`. Each command returns events for one role, so the server requests the full events from `bxapi` as a referee. It removes private details from events and their lines in `messages` for command results, WebSocket messages, feed history, and `GET /api/tables/{t}/game/events`. Server tests compare these events with the player copies from `bxapi`. Your client must handle missing fields in `GameEvent`.
- Players see the results of a monster's **attacks, saving throws, and damage**. They see the rolls, modifiers, and totals for party members whose sheets they can read.
  - The server omits `roll`, `modifier`, `total`, `required`, and `natural` when a monster or NPC attacks. It omits `defender_ac`, `required`, and `natural` when a monster or NPC defends.
  - The server omits `roll`, `modifier`, and `required` for a monster's saving throw. It sends an empty `rolls` list for a monster's damage.
  - The server sends `hit_points_reported` and its line in `messages` only for party members.
- The server omits details of **energy drain, defeat, and turning** that could identify a disguised monster or reveal its Hit Dice.
  - The server omits `new_level` and `hp_lost` when a monster loses a level. It omits `spawn_consequence` for every drain because the description can identify the undead creature.
  - When the party defeats a monster, players receive `family_id` and `group_id`. The server omits `xp` and `template_id`. Players still receive the party's `xp_awarded`.
  - When a cleric turns undead, players see the cleric's roll and the outcome for each kind of undead. Each kind includes `family_id` and `group_ids`. The server omits `template_id`, `column`, and `threshold`.
- Read `area_handle` or `feature_id` for a **trap** and `finds` for a **search**. The server omits `trap_ref` and `found`.
- Players receive the monsters' **initiative** dice and totals (`rolls`, `modifier`, and `total`) in `initiative_rolled` and `tactical_initiative_rolled`. The `rolls` list includes rolls that break ties.
  - With **side initiative**, compare the `party` and `monsters` totals when both sides roll. A slow weapon can put a member of the winning side last in `order`. Older feed entries can omit the monsters' numbers. In that case, use `winner` (`party` or `monsters`) if present. If you have neither, leave the winner unknown.
  - With **individual initiative**, read `order` for the result of a roll-off. A roll-off leaves the original totals unchanged. If players can't see a companion's sheet, they receive only the companion's `key` in `entries`.
  - In **battles on a grid**, the server removes each unseen monster's ID from `entries`, `order`, and `fixed`. It sends an empty `unseen` list. If the monsters roll as a side, the server includes the `monsters` entry even if the party sees none of them.
- **An event type from a newer engine:** A player's copy of an event whose type this build of bxvtt doesn't know keeps only `event_type`, `code`, and `visibility`, and its line in `messages` is empty, as osrlib's own player copy does for a type it can't read. The feed reads such an event from its code. The referee's copy stays whole.
- **Names:** `creatureNames` in `@bxvtt/shared/text` builds names such as `Goblin 2` from the view's groups and numbers them by ID, so a number doesn't change when a group splits. A creature that is alone with its label reads by the label, such as `Ogre`. A feed entry records each monster's name in `names.monsters[id].name` (`EntryLabel.name`), so the entry reads the same after the encounter ends. It also records each group's living count before the command (`count_before`), the group of each monster it names (`group_id`, with `defeated_before` for one that was already down), and the new group of a living monster that the command moved (`group_after`), so a line reads one creature or several as the group stood at that event. A command that ended the encounter records the groups open before it, without a count, so the entry still names whom the party got away from or came to terms with. While an encounter is open, the entry records its stance in `names.stance`, such as `hostile`, so a talk that changes nothing says how the groups stay.

### First arrivals and level names

A game feed entry has two fields for the places the party reaches, and the game state has one. The server fills all three from the player view after the command, so a player's copy and a referee's copy carry the same values:

- **`names.levels`:** The name of each level that the entry's events name and that is on the party's map, keyed `"{dungeon_id}:{level_number}"`, such as `{"kiln:2": "The Cinder Vault"}`. A level whose author gave it no name has `""`. A level the party hasn't reached has no key. For an entry written before the server recorded level names, the server fills this in when it serves an entry of the table's current game. An entry of an earlier game has none.
- **`arrival`:** The places that the command put on the party's map for the first time, where the party stands after it: `{ dungeon: { id, name, description } | null, level: { dungeon_id, level_number, name, description } | null, area_id: string | null }`. A dungeon arrival sets `level` too. A first visit to a room sets only `area_id`, and the room's name and text are in the player view. An entry whose command reached no new place has no `arrival`, and neither does an entry written before the server recorded arrivals.
- **`GameState.arrival`:** The arrival whose texts the players are being shown, or `null`. The server sets it to an entry's `arrival` when the command first took the party into a dungeon or onto a level. It stays while the party walks outside every room of that level, or stays in the room it landed in, and it doesn't change for a command that doesn't move the party. It clears when the party walks into a room, leaves the room it landed in, goes to another level, or leaves the dungeon. The server reads it back from the feed after a restart, so every snapshot carries it. A session that a save restored, before its first move, reads the entries of the session the save was made in, up to the `save_created` notice that the server wrote when it made the save. So a save made during an arrival, such as the autosave made on entering a dungeon, restores with that arrival. A save without that notice restores with `null`, and so does a new game.
- **`RefereeState.hooks_in_journal`:** The hooks that are in the party's journal, in a referee's state only. It lists, in ascending order and once each, the position in the adventure's `hooks`, counting from 0, of each accepted `add_journal_entry` command whose `source` is `hook:{n}`. The server reads it from the game service's command log. A save holds the command log, so after a restore it lists only the hooks added before the save.

Two limits apply. A command that moves the party twice, such as an authored teleport that fires on arrival, records an arrival only for the place where the party stands after the command. A command whose result the server lost, such as one that bxapi applied while the server was down, writes no entry and so records no arrival.

The `game_started` system notice has `adventure_description` in `params`, the adventure's text for the players from the player view, or `""` when the author wrote none.

### Hit points before a command

In a battle on a grid, a game feed entry whose command led the session to play a confused member's turn has `confused_turns`: the IDs of those members, in the order their turns ended, such as `["character-0001"]`. Both copies of the entry carry the same IDs. The events alone don't tell such a turn from one that a person gave and ended, because both have the same `tactical_turn` events. `describeGameEntry` in `@bxvtt/shared/text` reads the field and opens each of these turns with a line, such as "Wren acts in confusion." An entry with no such turn has no `confused_turns`, and neither does an entry written before the server recorded it.

A game feed entry whose command changed the game's mode has `mode_change` in both copies, such as `{"from": "battle", "to": "tactical"}`. The server reads both modes under the table's lock, so they're the ones just before and just after the command. When a fight on a hex moves from ranges to the battlefield, `describeGameEntry` says "The fight continues on open ground." at the entry's `battlefield_set` event. An entry whose command left the mode as it was has no `mode_change`, and neither does an entry written before the server recorded it.

`names.towns` has the names of the towns where the party stood before and after the command, by the address of the town's hex in the player view, such as `{"0103": "Wethercote"}`. A `hex_entered` event states only the address, so `describeGameEntry` finds the town there. The field is missing when the party stood in no town.

`names.town` has the name of the town where the party was after the command, or of the last one where it was, with a map or without. A line about a character who waits in town takes the town from here, so it reads the same after the party moves to another town, restores a save, or plays another adventure.

When the party completes the last required quest and still needs to return, both copies of that feed entry include `victory_pending`. The object records `winning_town`, `town_name`, `in_town`, `expedition_open` and `party_fallen` at that moment. For the current state, read the boolean `view.victory_pending`.

The `party_reordered` event lists the whole party in `order`. If a member of `PlayerView.party` or a companion in `PlayerView.companions` is dead when the order changes, the server includes `dead_members` in both the player's and the referee's feed entries. This array lists the IDs of the dead, such as `["character-0002"]`. `describeGameEntry` skips those IDs when it writes the marching order. If the field is absent, as in older entries, the story lists everyone in `order`.

A game feed entry whose player events include `battle_started` or `hit_points_reported` has `hit_points_before`: each party member's hit points from the player view before the command, keyed by member ID, such as `{"character-0001": {"current_hp": 7, "max_hp": 7}}`. The players' `hit_points_reported` events state a member's `current_hp` and `max_hp` only after each change. To follow a member through the entry, start from `hit_points_before` and set both values from each of the member's reports in order. The last report equals the member's hit points in the player view after the command. The battle board does this to play back the free round that monsters take in the same command when they surprise the party, and the monsters' account does it to state what each member lost, which stops at the hit points the member had. A level drain in that round lowers `max_hp`, so the maximum after the command can be lower than the one recorded. Both copies of the entry carry the same values, which come from the player view. An entry with neither event has no `hit_points_before`, and neither does an entry written before the server recorded it for that entry's events: for `battle_started`, or for every change to a member's hit points.

### Adding a character to a running game

`POST /api/tables/{t}/game/members` with `{ "character_id": "chr_...", "expected_revision": 12 }` adds a character to the game in progress. `expected_revision` is optional, as on a command. The server calls `bxapi`'s `POST /v1/sessions/{id}/members`, which adds a copy of the stored character at the back of the marching order.

- **Who may add:** a referee may add any character on the table's roster, or one of their own stored characters. A player may add only their own stored character, and only while the game is in `town`. `add_member` is a referee command, so the server checks these conditions and then sends it for the player. A player's request for another user's character gets `404 not_found`, as for a character that doesn't exist, and a player's request outside town gets `403 forbidden` with a sentence. The server sends nothing to `bxapi` for a refused request. It doesn't check how many characters a player already has in the party.
- **A character that isn't on the roster:** when the caller's own stored character isn't on the roster, the server puts it there once `bxapi` accepts the add, in the caller's name and with no `character_offered` notice. A full roster gives `403 forbidden` before the server calls `bxapi`.
- **Which characters a player offers:** one on the table's roster. A player puts a character there with `POST /api/tables/{t}/roster`, which stays open during a game. Each roster entry has `member_id`, the party member it became (`character-0003`), or `null` while it isn't in the game, and `left_game`, which is `true` for a character whose member a referee removed and who hasn't been added again, so a client can list it apart from one that waits. The owner withdraws a waiting entry, and a referee declines it, with `DELETE /api/tables/{t}/roster/{entry_id}`, which refuses an entry that is in the party. The same call takes an entry that left the game off the roster (the owner's withdrawal or the referee's removal), and a referee, or its owner in town, brings it back with `POST /api/tables/{t}/game/members`. While a game runs, the roster routes wait for the table's other game work, so a withdrawal never lands between a referee's add and its seat. The feed shows an offer, a withdrawal, and a decline as system notices (`character_offered`, `character_withdrawn`, `character_declined`, with `name`, `class_id`, and `level`).
- **The seat:** the new member's seat goes to the roster entry's owner. A character in the game is the one a seat records (`seats.character_id`, which the server keeps and doesn't send), so the server refuses a character that is already a member with `409 duplicate_character`, before it calls `bxapi`. A member who died counts until someone removes it, and after that the character can be added again. A member that a referee made with the `add_member` command from a character's document has no stored character behind it, so a roster character with that member's name is refused as well. Each save records its seats and the characters that had left, when it is made, and a restore puts them back as recorded, so a character in the restored party can't be added again. A save made before the server recorded seats restores the seats that its game has now.
- **The answer:** a `CommandResult`, with the `member_added` event, the new `game` state, and `accepted: true`. When `bxapi` refuses, the answer has `accepted: false` and `bxapi`'s rejections, such as `session.command.wrong_mode` (the game accepts a new member in town and while exploring) or `party.add.under_effects` (the character has a condition, a modifier, or a magic item or valuable). Nothing changes and nobody else hears of it. A full party, with dead members counted until someone removes them, gives `422 party_invalid`. For a referee, a character that is neither on the roster nor the referee's own gives `404 not_found`.
- **What the table receives:** after an accepted add, every member gets a `game` message with the new member and seat (a player's has `referee: null`), a `table` message with the roster's `member_id`, and a feed entry for `member_added`. Any accepted command that changes a roster entry's `member_id` or `left_game`, such as `remove_member`, pushes a `table` message after its `game` message, so every browser lists the entry as it stands. The server reads no referee data for a player, and the browser never calls `bxapi`.

### New characters and goodbyes with no referee

In a [game with no referee](../architecture.md#who-may-do-what), the routes that add and remove a member answer `403 referee_required`. Send these commands to `POST /api/tables/{t}/game/commands` while the game is in `town`:

| Command | What it does | What the player view states |
| --- | --- | --- |
| `roll_recruit` | Rolls ability scores for a new character. A new roll replaces scores that wait. | `town_recruit` has the scores and each class's choices. `town_roll_recruit_rejections` has the reasons against a roll. |
| `enrol_recruit` | Gives the scores a name and a class, and adds the character to the party in the sender's seat. | `town_enrol_recruit_rejections` has the reasons against each class. |
| `leave_behind` | Leaves a member in town, where they wait. A member whom a fallen party leaves is gone for good. | `town_leave_behind_rejections` has the reasons against each member. |
| `rejoin` | Brings a character who waits back into the party, with their seat. | `away` lists who waits. |

`GameState.waiting` has a seat for each player character who waits, with the `user_id` of the person who played them, or `null` when nobody did. Only that person sends `rejoin`, or anyone who is here when `user_id` is `null`. At a table with a referee, only a referee sends `leave_behind` and `rejoin`. A `RosterEntry` has `away_member_id` while its character waits.

Three fields of a feed entry say what the events leave out. Each one is missing on every other entry and on entries from before database layout version 26:

- **`waits_in_town`** on a `leave_behind`: whether the character can come back.
- **`returned_from_kind`** on a `rejoin`: `player_character`, `retainer`, or `companion`, the kind of member that the character was before they stayed.
- **`dead_on_arrival`** on an entry that brings the party to town: the `id` and `name` of each member who was dead then.

The scores belong to the whole party. Send `expected_revision` with `enrol_recruit`, so that a friend's roll gives you `409 revision_conflict` and doesn't add a character with other scores. While a game with no referee runs, `POST /api/tables/{t}/roster` refuses a stored character with `409 game_active`.

### Ready-made parties

Two routes make complete, outfitted characters before the start of a [game with no referee](../architecture.md#ready-made-parties). The caller plays the characters they make. Each one has the level that the game's adventure asks for, or level 1 when it asks for none, and has its spells memorized. A refereed table answers `404 not_found`.

`TableDetail.ready_made_party` is `{ "size": 6 }`: the number of characters that a ready-made party has for the game's adventure. It is `null` at a refereed table. A roster entry with `ready_made: true` is a ready-made character.

| Route | Body, every field optional | What it does |
| --- | --- | --- |
| `POST /api/tables/{t}/roster/roll` | `size` or `count` (1-20, not both), `seed` | Adds characters before the start. `size` fills the party up to that number, and the default is `ready_made_party.size`. `count` adds that many more. |
| `POST /api/tables/{t}/roster/roll-again` | `entry_id`, `seed` | Replaces the ready-made character in a roster entry before the start. The entry keeps its ID and its place. Without `entry_id`, it replaces every ready-made character that the caller plays or that has no player. |

- **Repeating a request:** a request with `size`, or with no `size` or `count`, makes only the characters still missing, so sending it twice makes one party. Each request with `count` makes more characters.
- **All or none:** when `bxapi` can't make the characters, the response is the error, and the party stays as it was. Otherwise every member receives one `table` message.
- **Order:** new characters go after the ones on the roster, in `bxapi`'s marching order. Characters from `roll-again` take the places of the ones they replace.
- **Refusals:** both routes answer `409 game_active` once the game has started. A roster with too few of its 20 places left gets `403 forbidden` before the server makes any character. So does an `entry_id` whose character another person plays. An `entry_id` that isn't a ready-made character gets `404 not_found`.
- **Limits:** each request counts once toward the caller's 60 character checks and starting rolls a minute, and `429 rate_limited` answers a request beyond it. Ready-made characters don't count toward the caller's 200 characters and aren't in `GET /api/characters`.
- **`seed`:** makes the characters repeatable for the same party. The server refuses it with `403 forbidden` unless `BXVTT_ALLOW_GAME_SEEDS` is `true`.

### Ordering retainers and companions

`GameState.seats` lists player characters only. For every other member of the party, `@bxvtt/shared/protocol` has functions that say who gives the orders. Each takes the player view and applies the rule in [Who gives a member's orders](../architecture.md#who-gives-a-members-orders):

- **`orderSeat(view, memberId)`** returns the player character whose seat gives the member's orders, which is `bxapi`'s `ordered_by` except for a deserter during an encounter. It returns `null` when only a referee gives them, and in a game with no referee when anyone does.
- **`orderedBy(view, seats, memberId)`** returns the user in that seat, or `null`.
- **`membersOrderedBy(view, seats, userId)`** returns the members whose orders a player gives, in the order of `view.party`.
- **`marchingMembers(view)`** returns the whole party in marching order. Each entry has a `member` from `view.party` or a `companion` from `view.companions`, because a companion whom the referee controls isn't in `party`.

A player who orders someone else's member gets `403 forbidden` with a sentence, such as "Hild takes orders from Wren." or "The referee controls Mirel." The server sends nothing to `bxapi`. The other commands follow the class in `GameState.commands`:

- **`seek_retainers` and `settle_retainers`** are `party` commands.
- **`offer_retainer`** is a `member` command of the hiring character.
- **`dismiss_retainer`, `promote_retainer`, and `choose_class`** are `member` commands of the retainer or the character they name.
- **`take_control`** is a `member` command whose `member_field` is `member_id`, the companion.

A full party gives `422 party_invalid` for `offer_retainer` and `join_party`, as it does for a new character, and the sentence identifies who can't join.

### Removing a member from a running game

`POST /api/tables/{t}/game/members/{member_id}/remove` with `{ "give_to": "character-0002", "expected_revision": 12 }` takes a member out of the party for good. Both fields are optional. `give_to` names the member who takes everything the leaving member carries. Leave it out or pass `null`, and the belongings leave the game with the member.

- **Who may remove:** a referee may remove any member. A player may remove only a player character in their own seat, in `town`, or while `exploring` when the member has `dead` in `conditions`. A player may also remove a dead retainer or companion whose orders they gave, but not a living one, because a retainer leaves with `dismiss_retainer`. `remove_member` is a referee command, so the server checks these conditions and then sends it for the player. Any other request from a player gets `403 forbidden` with a sentence, such as "You can retire a character only in town.", and the server sends nothing to `bxapi`.
- **What `bxapi` checks:** the mode for a referee, `give_to`, the last member standing, and an item the adventure needs. Its refusal comes back as `accepted: false` with the rejections, such as `party.remove.same_member` or `party.remove.carries_quest_item`, and nothing changes.
- **What the table receives:** the same as for an accepted `remove_member` command. The seat goes with the member, the roster entry gets `left_game: true`, and the feed shows `member_removed`, written in the sender's name.

### People who are away

In a game with no referee, `Presence` states who is away and whose orders anyone may give. [People who are away](../architecture.md#people-who-are-away) in the architecture document states the rules. Every member receives a new `presence` frame when one of these lists changes, and the `snapshot` has the same object:

- **`away`** lists `{ user_id, since, stepped_away, absence }` for each absent player. `since` records when the absence began. `absence` is the name of an absence that began because the player gave no input, and other absences don't have it. If you step away, `stepped_away` stays `true` until you take back your characters' orders or send `PUT /api/tables/{t}/away` with `{ "away": false }`. You can appear in both `online` and `away` or in neither.
- **`long_waits`** lists member IDs. The server adds a member's ID when the round waits five minutes for that member to act or declare. Anyone present can then give that member's orders for the rest of the round. On a grid, you can end that permission for all your characters by taking back their orders.

A refereed table's `Presence` has neither field.

Call `trackInput()` on `TableConnection` when the page opens, and `noteInput()` each time the person moves the pointer, presses a key, clicks, or touches the page. Its `auth` message then has a `report` of the last input, and its heartbeats have `idle_ms`. The server reads the `report` before it decides whether the person is idle, so an input that the last connection lost still counts. Each input has an ID, and the server counts each ID once. When a page replaces another in a reload, keep the last input of the old one, which the server may not have heard of. To do that, make each input with `newInput()`, pass it to `noteInput()`, store it when the page unloads, and pass it to `trackInput()` on the new page. Pass the old page's ID too, as `pageId` in the options of `TableConnection`. Make the ID with `newPageId()`. After a page loses its connection, the server waits up to 30 seconds for a report with the same `page` before it counts the person as idle. Call `report()` when the browser hides the page. A tab that never reports `idle_ms` counts as one in use.

When the presence lists the person with an `absence`, the next `noteInput()` sends a heartbeat at once with that name in `ends_absence`, which ends the absence. The connection repeats the name in its later heartbeats until the presence no longer lists it. If you write your own client, send `report` in each `auth` message, and answer each `idle_check` at once. A check lasts at most 30 seconds, and the server counts only the inputs that it reads before the check ends. [How the server decides that a player is idle](../architecture.md#how-the-server-decides-that-a-player-is-idle) has the whole rule. Send `ends_absence` only for an input that came after the client received the name. An order doesn't end an `absence`.

An order for a member whose player is present gets `403 forbidden` with a sentence such as "Bob plays Odo." Orders in place of a player add these fields, and each one is absent when nobody stood in:

- **`for_user_id`** on a game feed entry: the player of `actor_id`, when the entry's `user_id` stood in for them.
- **`declared_for`** in `DeclarationsState` and `TacticalState`: the player each declaration was made for, by member ID, beside `declared_by`.
- **`stood_in`** on the feed entry of a resolved battle round or an opened tactical round: a list of `{ member_id, user_id, for_user_id }`.

`POST /api/tables/{t}/game/declarations/hold-for-away` takes an optional `round`, the `round` of the `DeclarationsState` that the user acted on, and answers `409 revision_conflict` when another round is open. It stores `hold` for each member who has no declaration, or one that `bxapi` refuses, and whose player is away or who has no player. A member whose hold `bxapi` refuses and who can retreat, such as a deserting retainer, retreats instead. The round then resolves if every declarer has declared.

The feed gets a `member_away` notice when a person becomes away during a game and a `member_back` notice when they return, at most one of each for a person in 2 minutes. `params.user_id` identifies the person. `params.characters` on `member_away` has the names of the living members whose orders the others may give, such as "Garrick and Wren", and is absent when there are none.

### What people see of each other

In a game with no referee, each person sees what the others are doing. [What people see of each other](../architecture.md#what-people-see-of-each-other) in the architecture document states the rules. A refereed table ignores the frames and the `walk` field in this section.

The server sends the same list of `{ user_id, activity }` entries in `snapshot` and `activities` frames. Your entry appears only when you give orders for others.

- **A walk:** `{ "kind": "walk", "walk_id": "3f0c9a52-6a1e-4b7d-9d55-0c5a2f1e7b10", "dungeon_id": "mill", "level_number": 1, "to": { "kind": "room", "area_id": "yard" } }`. `to` can also be `{ "kind": "transition", "x": 4, "y": 2 }`, `{ "kind": "square", "x": 4, "y": 2 }`, or `{ "kind": "way_out" }`. Find the name of a room or a transition in the player view.
- **A place in town:** `{ "kind": "town_place", "place": "temple", "service": 2 }`. `place` is `outfitter`, `temple`, `treasure`, or `retainers`. `service` is the zero-based position in the player view's `town_offered_services` of the entry that names the place, or `null` when the page has a general name.
- **Orders on a grid:** `{ "kind": "orders", "character_ids": ["character-0003", "character-0004"] }`. Each member appears under at most one `user_id`.

**To share a place in town,** call `sendActivity(activity)` on `TableConnection` when the page opens and every 5 seconds while it stays open, because the server drops a notice after 10 seconds without a renewal. Call `sendActivity(null)` when it closes.

**To take a friend's orders,** call `sendActivity({ kind: 'orders', character_ids, game_number, revision })`. Put the acting member's ID in the `character_ids` array. Read `game_number` and `revision` from the latest `GameState`. The server accepts earlier revisions of the same battle. It ignores requests from before a restore or the start of the battle.

The server includes every member the absent friend plays. It skips members you can't stand in for. To take over from another player, pass their `user_id` as the second argument to `sendActivity`.

**To take back your characters' orders** after you step away or the round waits five minutes, put one of their IDs in `character_ids`. Pass the `user_id` of the player who gives that character's orders as the second argument to `sendActivity`. The server returns all your characters' orders and restarts each character's five-minute wait. If you went idle, the request alone leaves you away. [Report the input that ends the absence](#people-who-are-away).

**To renew the orders,** call `sendActivity` every 5 seconds. Send all the member IDs in your entry in the latest `activities` list. Use `game_number` and `revision` from the latest `GameState`. Omit `take_over_from`. The server sends an update only when the list changes. The orders expire 10 seconds after the last renewal. Calling `sendActivity(null)` ends only a visit.

The server still accepts an order from anyone who may stand in, even when someone else has the orders.

**To share a walk,** make a UUID for the walk and pass `{ id, dungeon_id, level_number, to }` as `walk` to `sendCommand` with each `move_party` or `open_door` of the walk. Call `endWalk(walkId)` when the walk is over. It ends no other walk. A `walk` on another command, or to a place that the party doesn't know, gets `422 validation_error`.

**To stop someone's walk,** call `stopWalk(userId, walkId)` with the `walk_id` from `activities`. Nothing happens when that walk is over, even if the walker has begun another. Otherwise the walker's tabs receive `walk_stopped`. Every later step with that walk's ID gets `409 walk_stopped`, with one of these members:

- **`stopped_by`:** the user who stopped it.
- **`acted_first`:** `{ user_id, seq }`, when someone else's command for the party ended it. `seq` is that command's feed entry.

Neither member is present when the walk ended in another way, such as after a refused step.

A `revision_conflict` has the same `acted_first` for the first command that someone else sent after `expected_revision`, and no such member when the server can't name one, such as when only the sender acted since or the game was restored. A command that still means the same after the acts it missed gets no `revision_conflict` in such a game, and the server sends it to `bxapi`. See [What people see of each other](../architecture.md#what-people-see-of-each-other). One person can send 20 notices, new walks, and stops in 10 seconds. After that the server answers `rate_limited`.

The feed gets an `action_refused` notice when the game refuses something that a person tried for the party. The entry's `user_id` is the person, and `params.command_type` is the command. `rejections` has the reasons, each with a `code` and `params`, and `names` has the names for their IDs, in the form of a `game` entry's `names`. To get the sentence, call `describeRecordedRejections` from `@bxvtt/shared/text`. It uses the third person and gives no advice, unlike the sentence that `describeRejections` writes for the person who tried. The server leaves out a reason that has no such sentence, such as a step into a wall, and adds no notice when none is left. It also adds none while only one person is in the game.

### Marks on doors

`GameState.door_marks` lists the doors that wouldn't open for the party, in a game with no referee. It's `[]` when there are none, and absent at a table with a referee. Each `DoorMark` has these members:

- **`dungeon_id`** and **`level_number`:** the door's level.
- **`edge`:** the door's key in the `edges` of that level in `view.explored`, such as `4,7:north`.
- **`mark`:** `stuck` or `locked`, as the party discovered. A door can have both marks.

When the party discovers an obstacle, bxapi accepts the command and advances the revision. Check `door_open` before moving. When a refusal changes the marks, every member receives a new `game` frame with the same `revision`. [Marks on doors](../architecture.md#marks-on-doors) in the architecture document states when a mark goes away.

### An order names its game

The revision starts at 0 in every game, at a table with a referee too, so an old `expected_revision` can match a restored or a new game by accident. `GameState.game_number` tells the games of a table apart. The table gets a higher number each time a game starts, ends, or gives way to a restored save, and never the same number twice. In the lobby, `TableDetail.game_number` has the lobby's own number.

Every order needs the header `X-Bxvtt-Protocol` with the current `PROTOCOL_VERSION` from `@bxvtt/shared/protocol`, which is `1`. Without it, or with another version, the server answers `400 bad_request` before it looks at anything else in the order. The version tells the server that the client names the game that the person chose in, and not only the newest one. An `activity` message about orders and a `stop_walk` message have the version in `protocol` instead, and a refused one gets an `error` message with `bad_request`.

Every order needs the number, as `game_number`. An order without it gets `400 bad_request`. The server compares it with the table's number once no other work on the table runs. When they differ, the server does nothing and answers `409 revision_conflict` with the `revision` of the game that is on, and the user receives the new state. In the lobby, a restore, a start, or a change that turns `auto_resolve` on gets `409 revision_conflict` with no `revision` when its number is old, and any other order gets `409 no_game`. A start while a game is on gets `409 game_active`, whatever its number.

| Orders | Where `game_number` goes |
| --- | --- |
| `POST …/game/commands`, `POST …/game/members`, `POST …/game/members/{member_id}/remove`, `PUT …/game/seats/{member_id}` | Body |
| `PUT …/game/declarations/{member_id}`, `POST …/game/declarations/resolve`, `POST …/game/declarations/hold-for-away` | Body |
| `PUT …/game/tactical/declarations/{member_id}`, `PUT …/game/tactical/guards/{member_id}`, `POST …/game/tactical/round` | Body |
| `POST …/game/payment/preview` | Body |
| `POST …/order-questions` | Body |
| Orders under `…/campaign`, `POST …/questions/{id}/answers`, `POST …/acts/{id}/retry`, `POST …/saves/{id}/new-game` | Body |
| `PATCH /api/tables/{t}` with `settings.ruleset` for a lasting party at a refereed table | Body |
| `POST …/game`, which starts a game, with the lobby's number | Body |
| `DELETE …/game/declarations/{member_id}`, `DELETE …/game/tactical/declarations/{member_id}` | Query string |
| `PATCH /api/tables/{t}` with `settings.auto_resolve: true` at a table with a referee, with the number of the game or of the lobby | Body |
| `DELETE …/game`, which returns the table to its lobby, and `POST …/saves/{save_id}/restore`, with the number of the game or of the lobby | Query string |

An `end_expedition` command, and a `place_party` command with `ends_expedition`, needs `expected_revision` too, and gets `422 validation_error` without it. On other orders `expected_revision` is optional. An answer to a restore or order question has the question's ID in place of a number, and a request to stop a walk has the walk's ID.

`BxvttClient` sends the version with every request, and `TableConnection` sends it in the messages that need it. With `request`, supply `game_number` yourself. The typed order methods use the highest number the SDK has received for that table. Call `getGame` or `getTable` before the first order. To name the game or the lobby that a person acted in, wrap the call in `orderIn(gameNumber, () => ...)`. It learns the number from every `GameState` and `TableDetail` in a response, including the `game` in the `result` that `answerOrder` returns, and from the WebSocket when you pass it to the connection: `new TableConnection({ token, tableId, client })`. A client that reads the game only over HTTP isn't told when someone restores a save, or ends the game and starts another, so its next order gets a `revision_conflict`. Call `getGame` again before you send another order. Until then, the client still sends the old number. After `endGame`, the client has the number of the game that ended until it hears of the lobby from `getTable` or the WebSocket, so call `getTable` before you start or restore a game over HTTP alone.

### Asking a friend for an order

In a game with no referee, `askOrder` asks a member's player to have the member talk or search. [Asking a friend for an order](../architecture.md#asking-a-friend-for-an-order) in the architecture document states the rules. `command` is one of these:

- `{ "command_type": "parley", "character_id": "character-0002" }`
- `{ "command_type": "search", "character_id": "character-0002", "kind": "secret_doors" }`, where `kind` can also be `room_traps` or `construction`

An `OrderQuestion` has the question's `id`, the `user_id` of the person who asked, the `player_id` of the member's player, the `command`, and `asked_at`. Asking for the same order again returns the open question.

`askOrder` answers `403 forbidden` when the person can give the order themselves, doesn't act for the party, or stepped away, and when the command isn't available now. It answers `409 revision_conflict` when the game has moved on.

`answerOrder` returns `result`. After `agree` it is the `CommandResult` of the order, with `accepted: false` when `bxapi` refused it, and otherwise it is `null`. The request answers `404 not_found` for a question that isn't open or that involves two other people (with the `name` of the person who asked, when they cancelled it), and `403 forbidden` for an answer that isn't the person's to give.

When a question ends, `ended.reason` in the `order_questions` frame is one of these:

| `reason` | Cause |
| --- | --- |
| `answered` | The member's player gave the order. If the game refused it, `ended.rejections` has the reasons, as in a `CommandResult`. Otherwise `ended.rejections` is empty, as it is for every other `reason`. |
| `refused` | The member's player refused. |
| `withdrawn` | The person who asked withdrew the question, asked something else, became away, or left. |
| `over` | The question no longer fits the game, or the member's player left or no longer plays the member. |
| `away` | The member's player is away, so anyone who is here can give the order. |

A question also ends when the server restarts, and no frame says so.

### Payments

In a game with no referee, `previewPayment` accepts `purchase_equipment`, `purchase_healing`, `seek_retainers` and `use_feature`. Send `command`, `game_number` and optionally `expected_revision`. A preview spends nothing and asks nobody. In the returned `PaymentPreview`, the same index in `payers`, `payments_cp` and `item_ids` gives a member's ID, the copper value they would pay after change and the goods they would give. An empty list of payers means the order costs nothing or `rejections` explains why it would fail.

Call `sendCommand` to place the order. If a friend needs to agree, the response has `accepted: false`, empty `rejections` and a question ID in `pending_payment`. The order is still open. In the `order_questions` message, the question's `payment` holds only the current friend's shares. Use `answerOrder` with `pay`, `refuse` or, for the buyer, `withdraw`. The server rejects `agree` on a payment, so an older page cannot authorize a payment by agreeing to a search. Its `result` is `null` for a payment.

The server asks each friend under the same question ID. When the question ends, `ended.payment` is `true`. Match `ended.id` to `pending_payment`. Only the buyer receives `ended.payment_result`, the final `CommandResult` when the order goes through. See [Paying together](../architecture.md#paying-together) for what happens if someone leaves or the game changes.

### Restoring by agreement

For a [restorable save](#campaigns-and-visits) in a game with no referee, `askToRestore` either restores the save or asks the others who are present. [Restoring by agreement](../architecture.md#restoring-by-agreement) in the architecture document states the rules. `RestoreAnswer` has two members, and one of them is always `null`:

- **`game`:** the restored `GameState`. It's set when nobody else is present or the game is finished.
- **`question`:** the `RestoreQuestion` that the server opened.

A `RestoreQuestion` has these members:

- **`id`:** the ID to pass to `answerRestore`.
- **`save`:** the `SaveEntry` the question is about.
- **`user_id`:** the person who asked.
- **`asked_at`** and **`ends_at`:** when the question opened, and when it ends if someone hasn't answered.
- **`waiting`:** the IDs of the people who still have to answer. It can include a person who is in `presence.away` because a battle round or the party waited for them, until 2 minutes after the question opened.
- **`agreed`:** the IDs of the people who agreed.

Every member receives a `restore_question` frame when the question opens, when `waiting` or `agreed` changes, and when the question ends. The last frame has `question: null` and an `ended` object. `ended.id` and `ended.user_id` identify the question and the asker, and `ended.reason` is one of these:

| `reason` | Cause | Other members of `ended` |
| --- | --- | --- |
| `restored` | The server restored the save. | `by_user_id` is the asker, or the person who restored a save at once while the question was open. |
| `refused` | One person refused. | `by_user_id` is that person. |
| `withdrawn` | The asker withdrew the question or is no longer in the game, or the game finished. | `by_user_id` is the asker, or `null` when the game finished. |
| `lapsed` | Five minutes passed. | `unanswered` lists the people who were still in `waiting`. |
| `failed` | Everyone agreed, but the restore failed, or somebody deleted the save. | `problem` has the `code` and `detail`. After a deletion the code is `not_found`, and `by_user_id` is the person who deleted the save, or `null` when the server doesn't know. |

A question also ends when the server restarts, and no frame says so. The `snapshot` after the reconnect has `restore_question: null`.

`answerRestore` returns `{ "question": null }` when the answer ended the question. It answers `404 not_found` for a question that isn't open, and `403 forbidden` when the person stepped away or gave an answer that isn't theirs. `askToRestore` answers `409 restore_pending` while another question is open, and its `detail` states who asked.

### Battle round preview and refusals

The server asks `bxapi` to preview the stored declarations (`POST /v1/sessions/{id}/battle-round/preview`) whenever it builds `DeclarationsState` with at least one stored declaration, once for each revision and set of declarations. A refused declaration stays stored, because another member's declared move can make it legal.

- **`refusals`:** the preview's rejections, each with `member_id` (from `params.character`), `code`, and `params`. The list is empty when the session would accept the declarations.
- **`projection`:** `RoundProjection | null`, with `advance_feet` by member (where each living member would stand, in feet forward of the party line), `front_rank` by group (the members who would stand in its front rank), and `ranks` (every row of the party toward the nearest group, nearest first, each in marching order), after the declared moves, and `can_hide` and `can_back_stab`, the preview's lists of declarers who could declare a `hide` or an `attack` with `back_stab` beside the other stored declarations, in marching order. `attack_kinds` gives, by member, whether each stored `attack` on a group would be a `melee` or a `missile` attack. `ranks` is absent when the preview states no rows. It is `null` when nobody has declared or the preview failed.
- **`previous`:** each member's declaration in the last round the battle resolved, by member ID, with the same fields as a stored declaration. A member that a referee's `fill_with_hold` left to hold has `hold`. It's empty in the first round and outside a battle, and every table member receives it, as they receive `declarations`.
- **A failed preview:** `refusals` is empty, `projection` is `null`, and `preview_unavailable` is `true`, so a client can tell that nothing was checked from a preview that refused nothing. The server asks again after 5 seconds. Auto-resolve then goes ahead and leaves the judgment to `bxapi`. A preview without `can_hide` and `can_back_stab`, from a `bxapi` built on an `osrlib` older than 2.8, counts as a failed preview.
- **Storing a declaration for one round:** the body of `PUT /api/tables/{t}/game/declarations/{member_id}` may have `round`, the `round` of the `DeclarationsState` that the user chose from. When another round is open by the time the request arrives, the server answers `409 revision_conflict` and stores nothing. Without `round`, the declaration is for the round that is open.
- **Candidate preview:** `POST /api/tables/{t}/game/declarations/preview` takes `candidates`, a list of `PreviewCandidate` objects: `member_id`, a `declaration` that leaves out its target, `target_field` (`target_group_id` or `targets`, where each target goes), and `target_ids`. A request holds at most 64 candidates and 256 target IDs over all of them. A fighting withdrawal or a retreat can't be a candidate, because it takes no target, and the server answers it with `422 validation_error`. The server asks `bxapi` to judge each candidate at each of its targets, in place of the member's stored declaration and beside everyone else's, and stores nothing. The answer has the `revision`, one `judgements` entry per candidate in the order of the request, and `unavailable`, which is `true` when `bxapi`'s preview failed. A judgement has `rejections`, a list for each judged target that is empty when the session would accept the candidate there, and `attack_kinds`, `melee` or `missile` for an attack at each target that `bxapi` judged that far. An entry is `null` for a candidate for a member who can't act, and every entry is `null` when the battle has ended or the preview failed. For a player, the server judges only the targets the player view lists (the encounter's groups, the creatures in them, and the party) and drops every other ID before it asks `bxapi`, so the answer never mentions an ID the view doesn't show. The web client uses it to mark each target in the action composer and to pick the quick action.
- **Declaration check:** A judgement reports only the candidate's own rejections, so it doesn't say whether the candidate makes another member's saved declaration fail ([mmacy/osrlib-python#424](https://github.com/mmacy/osrlib-python/issues/424)). `POST /api/tables/{t}/game/declarations/check` takes `member_id` and one `declaration`, previews it in the whole plan in place of the member's own, and stores nothing. `accepted` is `true` when the preview refuses neither the declaration nor any saved declaration that the stored plan's preview accepts. It is `false` when the member can't act, the battle has ended, or the preview failed, and `unavailable` then says whether the preview failed. `rejections` lists bxapi's reasons for refusing the declaration itself, and is empty when only another member's saved declaration would fail. The web client checks each quick action this way before it offers it, and checks last round's action this way when it has no single target, such as a hide or a magic missile at several monsters.
- **Resolving:** the server resolves a round automatically (with `auto_resolve` on) only when every declarer has declared and `refusals` is empty. `POST /api/tables/{t}/game/declarations/resolve` with `fill_with_hold: true` declares `hold` only for members who haven't declared and never replaces a stored declaration, so a round with a refused declaration stays refused until its member declares again.
- **A refused round:** when `bxapi` still refuses `resolve_battle_round`, `accepted` is `false`, the declarations stay, and `declarations.refusals` lists each rejection with the member in `params.character`. A rejection of the whole round, such as `battle.declaration.roster_mismatch`, has `member_id: null`.
- **A failed automatic resolution:** when the server resolves a round by itself and `bxapi` fails instead of refusing it, the request that led to it still succeeds, the declarations stay, and `resolve_failed` in `DeclarationsState` holds a problem code: `bxapi_unavailable`, `bxapi_outdated`, `bxapi_storage_full`, or `session_busy`, and `bxapi_error` for anything else. Every member receives it. The server doesn't try again by itself. `resolve_failed` goes back to `null` when a declaration changes or the round resolves, and the caller or a referee can try again with the resolve route.
- **Hide and back-stab:** `declaration.action` accepts `hide`. A hiding member appears in `view.encounter.hiding`, and the view never says whether a hide worked. Offer a hide or a back-stab to the members in `projection.can_hide` and `projection.can_back_stab` when `projection` isn't `null`, and to the members in `view.encounter.can_hide` and `view.encounter.can_back_stab` otherwise.

### Tactical battles

A table whose ruleset has `combat_mode: "tactical"` fights a dungeon battle on a grid of 5-foot squares, in session mode `tactical`. A fight in the wilderness can start in mode `battle` and move to the grid in the command that resolves a round. That entry's `mode_change` is `{"from": "battle", "to": "tactical"}`, and its first `battlefield_set` event is the end of the round by range. The server applies no rule. It stores declarations, asks `bxapi` what each member may do, and sends everyone the answers.

- **Commands:** `move_combatant`, `take_tactical_action`, and `end_tactical_turn` go through `POST /api/tables/{t}/game/commands`. `GameState.commands` states who may send each one: `move_combatant` is a `member` command with `member_field` `character_id`, and `take_tactical_action` is a `member` command with `member_field` `action.character_id`, a dotted path into the command's `action`. `end_tactical_turn` is a `party` command with `member_field` `character_id`: it ends the turn of every member who may act when it names no member, and then the caller, a referee, or anyone when `party_control` is `anyone` may send it. When it names a `character_id`, it is that member's command, and only the user who gives the member's orders or a referee may send it. A player's command without a member gets `403 forbidden` while it would end the turn of a member whom only a referee orders. During that time, whoever acts for the party may end the turn of each member whom a player orders, by name, but may not delay it. `set_battlefield` is a `referee` command. The feed entry of each command records the acting member in `actor_id`, and `end_tactical_turn` without a member records none.
- **Opening a round:** `declare_tactical_round` has the class `battle`, so a direct send gets `409 use_declarations`. `POST /api/tables/{t}/game/tactical/round` opens the round: the caller, a referee, or anyone when `party_control` is `anyone` sends it, and the server sends `declare_tactical_round` with the stored declarations that declare something. The server never opens a round by itself, because it can't know that a member with nothing stored has decided to declare nothing. The body may carry `expected_revision`, the revision of the state the sender acted on. When the game has moved on, the server sends nothing to `bxapi` and answers `409 revision_conflict`, so a second click can't open the next round with nothing stored. A refusal for an old revision also sends the user a `notice` with the code `table_changed`. A client that opens the round without the user asking sends `by_itself: true`: the server then sends no notice, and a person who is away stays away. `OpenTacticalRoundResult` has `accepted`, the new `TacticalState`, and the new `GameState`. When `bxapi` refuses, `accepted` is `false`, the stored declarations stay, and `tactical.refusals` lists the rejections.
- **Storing a declaration:** `PUT /api/tables/{t}/game/tactical/declarations/{member_id}` stores what a member declares between rounds: a spell, a scroll, a slow weapon, a fighting withdrawal or a retreat, or a guard against a gaze. The user who gives the member's orders or a referee sends it, and the body's `declaration` has only the fields of `bxapi`'s `TacticalDeclaration`. The server drops any other field. A declaration is stored even when `bxapi` would refuse it, because the owner can change it. A member with nothing stored hasn't decided. `{}` stores a declaration with no field but the member, which means the owner decided to declare nothing, and the state lists it as stored. The server leaves an empty declaration out of the `declare_tactical_round` it sends. `DELETE` clears a stored declaration, so the member has decided nothing. Both refuse a member who isn't on the field and able to act with `409 not_a_declarer`, and the `PUT` refuses a declaration while a round is open with the same code. Set `expected_revision` to the `revision` of the `TacticalState` you see on screen. Send it in the body of the `PUT` or the query string of the `DELETE`. The server refuses a stale revision with `409 revision_conflict`. If a friend opens the round, a `DELETE` with the old revision can't clear your new guard.
- **Choose a guard against a gaze.** In a game with no referee, send `PUT /api/tables/{t}/game/tactical/guards/{member_id}` for a member whose orders you give. Set `guard` in the body to `avert_eyes`, `mirror` or `null` for no guard. Set `revision` and `round` to those of the `TacticalState` your screen shows. The server refuses a choice from another battle or another round with `409 revision_conflict`. During a round, `TacticalState.guards` lists each new choice by member ID for the next round. Between rounds, the server updates the stored declaration. You can also set `gaze_defense` with `PUT …/declarations/{member_id}`. The server declares the guard each round that `gaze_defenses` lists it. If `bxapi` refuses a member's declaration between rounds, the server checks it again without the guard. If `bxapi` then accepts the declaration, the server drops the guard and omits the refusal from `TacticalState.refusals`. When you choose a guard for an absent friend, the server records your ID in `declared_by` and your friend's ID in `declared_for`. The server lists both IDs in `stood_in` each round you stand in. Your friend takes over when they declare or choose a guard. To cancel the guard, send `guard: null` or clear the declaration with `DELETE …/declarations/{member_id}`. The choice expires when the battle ends or you restore a save.
- **Declare a slow weapon.** At the start of each declare step, the server checks `TacticalDeclarationPreview` for each member without a stored declaration. It selects last round's weapon if `slow_weapons` still lists it. It also selects a slow weapon if it's the only weapon in `weapons`. The server stores `weapon_id` alongside any guard. The server credits the player in the member's seat unless a friend chooses the guard for that player. If the seat is empty, the server credits whoever starts the declare step. You can change or clear the declaration. The server skips this step when you restore a save between rounds.
- **`TacticalState`:** the same object in `GET /api/tables/{t}/game/tactical`, in every response that changes it, in the `tactical` message, and in the snapshot. Every member receives the same state, because `bxapi`'s previews answer with what the party may see and the party plans together.
  - `session_id` and `revision` say which game the server built the state for, and at which revision. A client offers no command unless both are those of the game state it shows. A restored save has another session, and it can be at the same revision. A stored declaration changes the state without changing the game's revision, so a client replaces the whole object whenever one arrives.
  - `round` and `round_open` come from `encounter.tactical`. Between rounds, `options` is `bxapi`'s `TacticalDeclarationPreview`, `declared` lists the members who have a stored declaration, `declarations` and `declared_by` are the stored declarations and who stored each, `refusals` are the rejections that `bxapi`'s command preview gives a `declare_tactical_round` built from them, and `previous` holds the declarations sent when the last round opened, with an entry only for a member who declared something. For a companion whom the referee controls, a player's state has the ID in `declared` and leaves out the declaration, but once a round is open, the player view's `encounter.tactical.declarations` shows it. While a round is open, `turns` holds `bxapi`'s `TacticalTurnPreview` of each member in `encounter.tactical.acting`, and `declared`, `declarations`, `declared_by`, and `refusals` are empty.
  - `unavailable` is `true` when a preview failed. The state then lacks that part, and the server asks `bxapi` again after 5 seconds and sends the new state.
- **Area preview:** `POST /api/tables/{t}/game/tactical/area-preview` takes a `TacticalAction`, the object `take_tactical_action` takes in its `action` field, and passes it to `bxapi`'s `tactical-area/preview`. The answer has `revision`, `rejections` (empty when the session would accept the action), `squares`, `affected`, and `unavailable`. The server keeps each answer for the revision and the body, so the same question costs one call to `bxapi`. An action that names its targets places no area, so `squares` is empty and `affected` lists the creatures it can reach. A spell whose dice decide how many creatures it takes, such as *sleep*, can take fewer of them, and the answer doesn't say how many.
- The server builds the **player's state** from `bxapi`'s player previews. Only referees receive `battle.grid` in `GameState.referee`. The server makes one change to `bxapi`'s player copies of tactical events. It omits a companion's individual initiative numbers when players can't see the companion's sheet. A monster's path includes only the squares where a party member could see it.
- **Autosave and the end of a battle:** A tactical battle gets the autosave from before the command that starts it and the `GET /api/tables/{t}/game/battle-end` record after it ends, as an abstract battle does. The record's `encounter` includes `tactical`, the battlefield as it stood before the command that ended the battle.

### Table rules

Each table stores one whole osrlib `Ruleset` and two creation settings in `TableDetail.settings`. Every member can read them. At a refereed table, only a referee can change them with `PATCH /api/tables/{t}`. In a game with no referee, any member can change them before play begins.

- **`ruleset`:** the table's `Ruleset`, with every field. In `PATCH`, `settings.ruleset` holds only the rules to change, and the server merges them into the stored ruleset. Each key must be a field of `bxapi`'s OpenAPI `Ruleset` schema, and each value must be that field's type or one of its values, or the server answers `422 validation_error` with the field's path. The server starts every game with this ruleset.
- **`ability_score_rerolls`:** how many times a member may roll new ability scores at the table after the first roll, from 0 to 99, or `null` for no limit.
- **`sub_par_restart`:** whether a member may discard a roll that `bxapi` reports as sub-par (`rolls.sub_par`) and roll again without using a reroll.

Unless the creator has [saved defaults](#table-settings-files-and-defaults), a new table starts with the `standard` ruleset, `ability_score_rerolls: 0`, and `sub_par_restart: false`. For tables that predate these settings, the migration uses the same values except for `combat_mode: "abstract"` and `individual_initiative: false`.

`GET /api/rulesets` returns two complete `Ruleset` objects without display text. Both use `combat_mode: "tactical"`, `individual_initiative: true`, and `hp_reroll_at_first_level: true`.

- **`standard`** uses the defaults from the `bxapi` `Ruleset` schema for all other fields.
- **`creation_house_rules`** uses the other values from osrlib's `examples/rulesets/creation_house_rules.json` at tag v2.9.0. It sets `ability_score_method` to `4d6_drop_lowest` and `max_hp_at_first_level` to `true`. Missing fields take their schema defaults.

The client matches the character creation preset by `ability_score_method`, `hp_reroll_at_first_level`, and `max_hp_at_first_level`. The **Rules of play** tab shows **Default rules** when every rule you can set on that tab matches `standard`. This comparison excludes `referee` and, in a game with no referee, `companion_control`.

`GameState.ruleset` is the `Ruleset` that the game plays by, read from `bxapi`'s session info each time the server loads the game, so a restored save shows the rules it started with. It reaches every member. Don't read its `referee` to learn whether a game has a referee: a game with no referee that began on bxvtt 0.25.0 or earlier has `present` there. Read the table's `kind`. A later change to `settings.ruleset` doesn't change it.

### Table settings files and defaults

A table settings file is JSON with `format: "bxvtt-table-settings"`, `version: 1`, and `settings`, which has every key of `TableDetail.settings` except `caller_user_id`: `party_control`, `auto_resolve`, `autosave`, `ability_score_rerolls`, `sub_par_restart`, and a whole `ruleset`. The `TableSettingsFile` schema in `@bxvtt/shared/protocol` describes it, and `settingsFileOf(settings)` builds one.

`readSettingsFile(text)` reads the text of a file and returns one of these results:

- **`not_settings`:** The text is larger than 64 KiB or isn't JSON, or it has no `format: "bxvtt-table-settings"` or no `settings` object.
- **`newer`:** The file has a `version` greater than 1.
- **`ok`:** `patch` is an `UpdateTableRequest.settings` with every known key that has a valid value. `unknown` lists each key this version doesn't know, and `invalid` lists each known key whose value fails validation, each as `{ key, value }`. A rule's key is its field name alone, such as `weapon_reload`. The function drops `name` and `caller_user_id` without listing them.

The client loads a file by sending `patch` with `PATCH /api/tables/{t}`, so a key the file lacks leaves the table's value as it is.

`PUT /api/users/me/table-defaults` saves a `TableSettingsFile` for the signed-in user. An invalid body gets `422 validation_error`. `GET` returns `{ defaults }`, with `null` when the user has no saved settings. `DELETE` clears them. Saving or clearing defaults leaves existing tables unchanged.

`POST /api/tables` uses the creator's saved settings when available. The server ignores unknown keys and uses built-in values for invalid settings. For a missing or invalid rule, it uses the osrlib schema default, except that `hp_reroll_at_first_level` defaults to `true`. If an older file omits `combat_mode`, the table uses battles fought by range. If it omits `individual_initiative`, the table uses side initiative.

If the server can't read the file, it creates the table as if the user had no saved settings, and `GET` returns `{ defaults: null }`. A new table starts without a caller.

### Ability rolls at a table

An ability roll belongs to a table. `POST /api/tables/{t}/ability-rolls` sends the table's ruleset to `bxapi`, which rolls with its `ability_score_method`, and records the table's rules on the roll as they are at that moment. The response's `rules` is a `CreationRules` object: `ability_score_method`, `hp_reroll_at_first_level`, `max_hp_at_first_level`, `ability_score_rerolls`, and `sub_par_restart`. The server sends the roll's recorded ruleset to `bxapi` for its hit points, gold, checks, and creation, so a later change to the table's settings never changes a roll. It ignores any `ruleset`, `seed`, or `hp_reroll_at_first_level` that a client sends with a check or a creation.

A user's open rolls at a table are the rolls that made no character and weren't closed. The table's reroll limit, read when the user rolls, allows `1 + ability_score_rerolls` open rolls:

- A roll beyond the limit gets `409 ability_rerolls_used`, with the limit and the `roll_id` of the user's newest open roll. `rerolls_left` on a roll says how many more rolls the user may make now under the table's current limit, or `null` without a limit. It doesn't count the sub-par restart below, which allows one more roll when `rerolls_left` is 0.
- Only the user's newest open roll can roll starting rolls, be checked, or make a character. An older open roll gets `409 ability_roll_superseded`, with the newest roll's `roll_id`.
- Creating a character closes the user's other open rolls at the table. A closed roll, and a roll that made a character, gets `409 ability_roll_used`.
- When the user's newest open roll is sub-par and its recorded rules have `sub_par_restart` on, the next roll closes it and doesn't count it against the limit.
- `GET /api/tables/{t}/ability-rolls/current` returns the user's newest open roll, so a wizard that lost its draft can continue it.

A roll from before rolls belonged to tables, and a roll at a table the user has left, answers `404 not_found` on every route, so the player rolls again. Each new character records its roll's `CreationRules`, which its `RosterEntry.creation_rules` shows. A character from before the server recorded them has `creation_rules: null`. `RosterEntry.rolled_at_other_table` is `true` when the character's ability roll belongs to another table, and `false` when it belongs to this table, and also when the server can't tell, as for a character created before rolls belonged to tables. A client compares `creation_rules` with the table's settings to show a referee which characters were built under other rules.

### Starting rolls and character checks

The character wizard checks choices at every step and shows the player their hit points and starting gold before the character exists, without using up the user's ability roll. Both rely on `bxapi`'s `POST /v1/ability-rolls/{roll_id}/preview`, which returns the character that creation would store from the roll and the choices, stores nothing, and returns the same dice for the same class and ruleset every time.

- **`POST /api/characters/check`** sends the choices to the preview and returns `{ valid, problem }`, where `problem` is `bxapi`'s `character_invalid` problem with its `rejections` or `field`, `index`, and `id`. The response never contains the previewed character, hit points, or gold.
- **`GET /api/ability-rolls/{roll_id}/adjustment-limits?class_id=`** returns `bxapi`'s `AdjustmentLimits` for the roll's scores as rolled and the class: `lower_step`, `raise_step`, `can_trade`, `max_points` with `max_points_reason`, and for each ability `can_lower`, `can_raise`, `lowest` with `lowest_reason`, and `highest` with `highest_reason`. The limits don't depend on a trade, so a client reads them once for a roll and class, and the wizard's trade step uses them to enable each control. The route applies the ownership, newest-roll, and fixed-class checks that `POST /api/characters/check` applies, and it requires `class_id`. It answers `404 not_found`, `409 ability_roll_used`, `409 ability_roll_superseded`, `409 ability_roll_locked` (with the fixed `class_id`), `422 validation_error` (no `class_id`), `422 character_invalid` (a class that `bxapi` doesn't know or that the scores don't qualify for), `429 rate_limited`, and `503 bxapi_outdated`. Like every route that calls `bxapi`, it can also answer `401 unauthorized`, `502 bxapi_error`, and `503 bxapi_unavailable`.
- **`POST /api/ability-rolls/{roll_id}/hit-points`** takes `class_id` and an arcane caster's `starting_spell_ids` (because `bxapi` checks the first spell before it rolls hit points). It returns `StartingRolls`: `class_id`, the roll's recorded `rules`, `bxapi`'s `hit_point_roll` (every die in the order thrown, the last one counting, `hit_points`, and `maximized` when the maximum hit points house rule set them), and `gold_roll` (`null` until the gold is rolled). The first request fixes the class for the ability roll. A repeat with the same class returns the same dice, so the wizard sends it again to show the rolls after a reload.
- **`POST /api/ability-rolls/{roll_id}/gold`** takes the same body after the hit points are rolled and returns `StartingRolls` with `bxapi`'s `gold_roll` (`rolls`, `modifier`, `multiplier`, and `total`).
- **`GET /api/ability-rolls/{roll_id}/starting-rolls`** returns `StartingRollsStatus`: `used`, the fixed `class_id` (`null` before the hit points are rolled), the recorded `rules`, and `gold_rolled`. It contains no dice.

The server stores only the fixed class and whether the gold is rolled, on its row for the ability roll. It refuses any request that would reveal a roll the player hasn't made:

- A check, a roll, or a creation from the ability roll with another class than the hit points were rolled for gets `409 ability_roll_locked`, with the fixed `class_id`.
- A check or a creation with `purchases` or `equip_item_ids` before the gold is rolled gets `409 gold_not_rolled`, because a refused purchase leaves the roll unused and reveals the gold.
- Rolling the gold before the hit points gets `409 hit_points_not_rolled`.

Creating a character from an ability roll in one request, with no purchases, needs no starting rolls. Two requests that roll hit points at once fix the class once: the server asks `bxapi` first and records the class only when none is recorded, so the second request either matches the first or gets `ability_roll_locked`. Checks, trade limit reads, and starting rolls share the per-user limit for character checks.
