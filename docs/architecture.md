---
title: Architecture
description: How the browser client, bxvtt server, and bxapi divide state, permissions, projections, and real-time sync.
sidebar_position: 7
---

# Architecture

bxvtt runs across three components. Browsers communicate exclusively with the bxvtt server over HTTP and WebSocket, and the bxvtt server communicates with `bxapi` over loopback HTTP.

```text
browser (apps/web)  <--HTTP /api, WebSocket /ws-->  bxvtt server (apps/server)  <--HTTP /v1-->  bxapi
     React + canvas                                   Fastify + SQLite                          osrlib rules + SQLite
```

- **`bxapi`** enforces the 1981 B/X rules, rolls dice, and stores characters, adventures, sessions (active games), and saves. It has no user accounts, no WebSocket interface, and scopes data per API client rather than per person.
- **The bxvtt server** stores everything about the people at a table and nothing about game mechanics: users, tables, memberships, seats, chat feed entries, notes, map annotations, pending battle declarations, the declarations that members store between rounds of a battle on a grid, each table's ruleset and creation settings, each user's default table settings, which adventures belong to each user, and the owner of each ability roll. For an ability roll, it also records the table, the creation rules the roll was made under, the class that rolling hit points fixed, and whether the player rolled the gold, but never the dice, which `bxapi` returns again on request. It enforces the table's limit on ability score rerolls, which is table policy and not a game rule, and sends `bxapi` the table's ruleset with each ability roll and the roll's recorded ruleset with every later check and character, so a referee's change to the table's rules doesn't alter a roll in progress. It stores the ruleset without applying any rule in it. For a dungeon that a referee rolls with `bxapi`'s generator, it stores the stocking beside the table's adventure: the setting and what the dice put in each room, such as a lair, a special room, a hidden room, or a trap room's example trap. Only a referee receives the stocking, and none receives it while the dungeon is unread, which lasts until a referee confirms reading it or a game starts on it. Deleting the adventure or the table deletes its stocking. Each save records the adventure its game started on and whether that dungeon was unread then, so a restored game shows that adventure's stocking or none, and starts the referees' lens off again. It calls `bxapi` as a `referee` (via `BXAPI_KEY` or loopback anonymous mode), verifies whether the requesting user has permission to send a command, and filters every response for each recipient's role.
- **The browser client** renders the table, map, sheets, and compendium, and submits user intent. It never evaluates a B/X rule and never contacts `bxapi`.

In production, the bxvtt server also serves the pre-compressed client bundle (`apps/web/dist`), reducing deployment to one bxvtt process and one `bxapi` process on the same host.

## Network topology and trust boundary

Because `bxapi` runs locally against a SQLite database, the bxvtt server runs alongside it on `127.0.0.1`. To invite remote players without opening router ports, the host publishes bxvtt through a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) (`npm run share` launches a quick tunnel automatically), while `bxapi` remains private on `127.0.0.1`.

The bxvtt server treats every incoming request as untrusted:

- Every API route except `GET /api/health`, `GET /api/rules/*`, `GET /api/catalogs/{catalog}`, `GET /api/adventures`, `GET /api/adventures/{id}`, `POST /api/users`, the unauthenticated rejoin endpoints, and the two endpoints that open a [return link](#sign-ins-and-return-links) requires a bearer token, and non-members receive HTTP 404 on table routes.
- Invite codes contain 100 bits of entropy, and IP-based token buckets rate-limit user creation, invite attempts, rejoin requests, return link attempts, and host-key checks.
- At a refereed table, only referees receive the invite code. The server builds each table description for the recipient's current role, so a player's responses and WebSocket messages leave out `invite_code`. A player still knows the code they joined with, so this keeps from players only a code that a referee replaced after they joined. In a [game with no referee](#games-with-no-referee), every member who has a name receives the code.
- Setting `BXVTT_HOST_KEY` restricts creating a table, starting a finished game again, starting a separate game from a save, adding or rolling an adventure of one's own, and checking or adding an adventure file at a table to callers who supply that key (`npm run share` sets one automatically), while players join existing tables with an invite code alone.
- WebSocket handshakes validate `Origin`, enforce a 10-second authentication window, cap frame sizes, and pair with a strict Content Security Policy on client pages.

See [Security and trust model](hosting/security.md) for the complete guarantee matrix and [Environment variables and limits](reference/environment-variables.md) for server settings.

## Domain terms

- **User:** A person at one or more tables, represented by a display name and color. Each browser where the user is signed in has a 256-bit bearer token in `localStorage`, and the server stores the token's SHA-256 hash. See [Sign-ins and return links](#sign-ins-and-return-links).
- **Table:** One group's shared space, with a name, invite code, member list, lobby roster, saved games, and at most one active `bxapi` session.
- **Lasting party.** A table gets a lasting party when it goes on from its first game or carries on after a fall. One bxapi campaign records the party, clock, waiting characters, map and progress across adventures. bxvtt links the table to that campaign and records who plays each character.
- **Visit.** One stay in an adventure, called a run in bxapi. A campaign has at most one open visit. Winning or losing can end the session without closing the visit. A restore can replace the session within that visit.
- **Kind of table:** `refereed` or `no_referee`, chosen when someone creates the table and never changed. A `no_referee` table is a game that nobody referees. See [Games with no referee](#games-with-no-referee).
- **Referee and player:** A member's role at a table. Creating a refereed table makes you its referee; referees can promote other members and can also control characters, enabling solo play.
- **Roster:** In the lobby before a game starts, the ordered list of stored `bxapi` characters (`chr_` IDs) and their owners that will form the party.
- **Seat:** During an active game, the assignment linking a player character (`character-0001`) to the user who plays them. Referees can reassign seats at any time and control every character in an empty seat. Retainers and companions have no seat.
- **Retainer and companion:** A retainer is a person whom a player character hires in town. A companion is a person whom the adventure or the referee adds to the party. The user in one player character's seat gives a retainer's orders, and a player or the referee gives a companion's. [Who gives a member's orders](#who-gives-a-members-orders) states the rule.
- **Caller:** The player designated to speak for the party, issuing party-wide movement, door, search, rest, and encounter commands. In town the caller keeps the role. When a command takes the party out of town and the caller is a player who gives no living member's orders, the server gives the role to the player who gives the orders of the first living member in marching order, passing over a member whom a referee orders, or clears it when no player gives any. A caller whose character died keeps the role while they still order a living retainer. It reads the marching order and who is dead from the player view, and the feed's `caller_changed` notice for the change has no actor.
- **Feed:** A table's single ordered stream of chat messages, whispers, dice rolls, narrated game events, and system notices, filtered per recipient.

## Sign-ins and return links

bxvtt has no passwords. A user is signed in at each browser that has one of their tokens, and can be signed in at several browsers at once.

- **Sign-ins (`apps/server/src/sign-ins.ts`):** The `user_tokens` table has a row for each signed-in browser. Creating a user adds the first row, and opening a return link adds another. Signing out removes the row of the browser that asked, and closes the WebSocket connections that browser opened. `POST /api/users/me/sign-out-others` does the same for every browser except the one that asks. A user can be signed in at 20 browsers. Signing in at another signs out the browser unused longest, and a browser with an open WebSocket connection counts as in use. `user_tokens.last_used_at`, which database layout version 23 adds, has the time of the last request or heartbeat. The server writes it at most once an hour for each browser. A browser that was signed out from another one, or by the limit, gets `401 signed_out_elsewhere`. After the limit, the problem also has `limit`. The server checks a sign-in when a request's headers arrive and again after its body does, so a request that was already open when its sign-in ended changes nothing. When a visitor claims a rejoin request that a referee approved, the server replaces all of the user's rows with one for the visitor, and the other browsers get `401 token_retired`.
- **Return links (`apps/server/src/return-links.ts`):** A return link signs its maker in from another browser, with nobody's approval. The link is the server's address followed by `/return#` and a 256-bit secret, which the server shows once. The `return_links` table stores a hash of each secret, for at most 10 links per user. Making another link ends the oldest. The limit on attempts counts failures by IP address, and a working link opens even from an address that is over the limit, because everyone behind some tunnels has the same address.

A person opens a return link in three steps:

1. The browser opens the address. It never sends the part after `#`, so the secret isn't in the request, the server's log, or a `Referer` header.
2. The page posts the secret to `POST /api/return-links/lookup`, which returns the user whose link it is, so the page can name them before it signs anyone in.
3. The page posts the secret to `POST /api/return-links/sign-in`, which adds a sign-in and returns its token.

A link works in any number of browsers until its maker turns their links off, which ends all of them and leaves every signed-in browser alone. `POST /api/users/me/return-links/revoke` turns the links off and signs out the person's other browsers in one request, for someone whose link leaked. A rejoin approval doesn't end return links. A quick tunnel gets a new address at each start, so a copied link can stop opening while its secret still works. `readPastedLink` in `@bxvtt/shared/client` reads the secret from a pasted link whatever its address is, and tells a return link from an invite link.

Deleting a user also deletes their sign-ins and return links. The server refuses both from the moment the deletion starts, and accepts them again if it fails. Until then a sign-in gets `session_busy`, because a browser that hears `unauthorized` forgets its token. `sign-ins.ts` doesn't depend on return links.

In the browser, any request can be the first to learn that a sign-in ended. `BxvttClient` reports each problem to its `onProblem` option, and `apps/web/src/app/identity.ts` then forgets the user when the server says that the sign-in ended, and keeps the reason, which the home page, the invite page, and the page of a table show.

In a game with no referee, a person can also come back through a friend, without their old sign-in. See [Coming back through a friend](#coming-back-through-a-friend).

## Command authorization

Before forwarding a command to `bxapi`, the server reads whose order it is from `bxapi`'s command catalog (`GET /v1/rules/commands`), and checks the sender's role and whether the sender gives the acting member's orders. This section describes a refereed table. In a game with no referee, other rules decide who may send each command, as [Who may do what](#who-may-do-what) states. `apps/server/src/game/authority.ts` contains the checks for both kinds of table.

| Command class | Examples | Authorized senders |
| --- | --- | --- |
| Member command | `equip_item`, `cast_spell`, `give_items`, `use_item`, `ready_item`, `purchase_equipment`, `force_door`, `pick_lock`, `move_combatant`, `take_tactical_action` | The user who gives the acting member's orders, or a referee. |
| Party command | `move_party`, `turn_party`, `open_door`, `search`, `rest`, `set_out`, `travel`, `enter_town`, `enter_dungeon`, `leave_dungeon`, `engage_battle`, `evade`, `parley`, `wait`, `take_treasure`, `use_feature`, `reorder_party`, `end_tactical_turn` without a `character_id` | A referee, the caller, or any seated player when `party_control` is `anyone`. |
| Referee command | Every command with `kind: "referee"` | A referee. |
| Battle resolution | `resolve_battle_round`, `declare_tactical_round` | Never accepted directly (`409 use_declarations`); assembled by the server from saved declarations. |

Each entry in the catalog has a `kind` (`play` or `referee`), an `order` (`party`, `member`, or `varies`), and `order_fields`, the fields that name the members whose order the command is. `commandOrders(entry, refereed)` in `packages/shared/src/protocol/authority.ts` turns an entry into the class and the `member_field` that `LegalCommand` states. A command that a later `bxapi` adds needs no change to the server when its entry orders nobody, or one member in one field. The server treats a new command with any other entry, such as one that lists several members, as a referee command, so players can't send it. A command whose order varies is the party's when it names nobody. At a refereed table it is also the party's when it names someone, as `take_treasure` does with `recipient_id`.

The same file has every rule that differs from the catalog. `search` and `parley` are party commands at a refereed table, and member commands in a game with no referee. These commands have a rule of their own too:

- **`take_tactical_action`:** a member command whose member is nested, so `member_field` is the dotted path `action.character_id`.
- **`end_tactical_turn`:** a party command whose `member_field` is `character_id`. Without a member it ends the party's turn, and the caller's rule applies. With one, it is that member's command, and only the user who gives the member's orders or a referee may send it. A player's command without a member is refused while it would end the turn of a member whom only a referee orders. During that time, whoever acts for the party may also end the turn of any member whom a player orders, by name. `turnsEndedTogether(view, ruleset)` in `@bxvtt/shared/protocol` lists the members whose turns the unnamed command would end. It leaves out the members in `session_played`, because nobody ends a turn that the session plays.
- **`declare_tactical_round`:** the class `battle`, because the server opens a round from the stored declarations.
- **`resolve_battle_round`:** the class `battle`, for the same reason. The catalog also orders the member in a declaration's `replacement_id`, who trades places with a member who falls back. The server checks only the orders of the member who declares.
- **`take_control`:** a member command whose `member_field` is `member_id`, the companion. The user who gives the companion's orders now hands the companion to the player character in `character_id`.

### Who gives a member's orders

The server sends every command to `bxapi` as a referee, so `bxapi` never refuses a player's order to someone else's retainer. The server checks it instead. `bxapi` states whose orders a member takes in the `ordered_by` field of each member in the player view: a player character's ID, or `null`. `orderSeat(view, memberId)` in `@bxvtt/shared/protocol` reads it, and the web client uses the same function. It adds one rule, for a deserter whose `ordered_by` is `null`:

| Member | Who gives the orders |
| --- | --- |
| Player character | The user in the character's seat. |
| Retainer | The user in the seat of the employer, who is the member's `ordered_by`. The employer's death changes nothing. |
| Companion with an `ordered_by` | The user in the seat of that player character. |
| Companion in the view's `companions`, or any other member whose `ordered_by` is `null` | A referee. |
| Deserting retainer while an encounter is open | The user in the seat of `retainer.employer_id`. `bxapi` accepts only what gets the deserter away. |

A referee may give every member's orders. The rule applies to member commands, to the declarations of a battle round, and to the declarations and turns of a battle on a grid. `search`, `parley`, `take_treasure`, `evade`, and `use_feature` are the party's decisions, and each can name a member who does part of the work. The caller may name any member whom a player orders, and the server refuses a player who names one whom only a referee orders. `purchase_healing` names the patient, so both the user who gives the patient's orders and whoever acts for the party may send it. The patient can be a companion whom the referee controls. The temple's answer about that companion can then tell the caller whether the companion is hurt or cursed, because `bxapi` refuses a service that the patient doesn't need.

When a referee sends a command for a member whom only a referee orders, the players' feed treats it as a referee command. Their entry has the events they may see, with no `command_type` and no `actor_id`, and they get no entry when there are none. Otherwise a `prepare_spells` would tell them that a companion who poses as a fighter casts spells.

Seats change with the party. `offer_retainer`, `join_party`, and a retainer who quits or deserts change no seat. When `promote_retainer` makes a retainer a player character, the user who gave the retainer's orders gets the new character's seat, and the feed has a `seat_changed` notice with no actor. A stored character whom a referee makes a retainer loses the seat, and the server remembers who played them in case the member becomes a player character again. A save records all of this, and a restore puts it back.

At a table with a referee, two referee commands have their own routes, where the server sends the command for a player after it checks the player's request. Each route parses its body with a zod schema from `@bxvtt/shared/protocol`, and the server sends nothing to `bxapi` for a request it refuses:

| Route | Command | A referee may | A player may |
| --- | --- | --- | --- |
| `POST /api/tables/{t}/game/members` | `add_member`, from a stored character | Add any character on the roster, or one of their own stored characters. | Add only their own stored character, and only in `town`. |
| `POST /api/tables/{t}/game/members/{member_id}/remove` | `remove_member` | Remove any member. | Remove only a player character in their own seat, in `town`, or a dead member whose orders they gave, in `town` or `exploring`. |

A player can't remove a living retainer or companion with this route. A retainer leaves with `dismiss_retainer`.

In a game with no referee, both routes answer `403 referee_required`, and the server never sends `bxapi` a referee command at a person's request. A person sends the play commands `roll_recruit`, `enrol_recruit`, `leave_behind`, and `rejoin` instead, in `town`:

- **Who may send them:** anyone who is here may send `roll_recruit` and `enrol_recruit`, including a person with no living character. `leave_behind` needs the person who gives the member's orders, or anyone here when the member has no player. Nobody sends it for a player who is away. `rejoin` needs the person who played the waiting character, or anyone here when nobody played them.
- **Who plays the new character:** `bxapi` has one set of ability scores for the whole party and doesn't record who asked for it. The server gives the seat to the person who sent `enrol_recruit`, from the ID in the `member_added` event, before it stores the event. No stored character stands behind the new member, so the member isn't on the roster.
- **Two people at once:** everyone sees the same scores in `PlayerView.town_recruit`, and a new roll replaces them. A command that names an older `expected_revision` gets `409 revision_conflict`, so nobody adds a character with scores that they didn't see. The browser treats the scores as belonging to the person who rolled them until that person is away or leaves. It finds the person by the feed entry whose `recruit_rolled` event has the same dice, and without that entry the scores are anyone's. That is an agreement among the people at the game, and neither the server nor `bxapi` enforces it.

A game that began on an earlier version of `bxapi` works the same way. At a table with a referee, the server refuses the four commands from a player with `403 referee_command`, and a referee sends `leave_behind` and `rejoin`.

A character who stays in town waits in `bxapi`'s `PlayerView.away`. The server keeps their row in `seats` with `waits` set, a column that database layout version 26 adds, so it knows who gets the seat back. `GameState.waiting` lists these rows apart from `seats`, and nobody acts for the party through them. A save records them, and a restore puts them back. A retainer or a companion who waits has no row. A character whom a fallen party leaves doesn't wait, and the server deletes their row.

A plain command can't bypass the [choice of adventure](#going-on-to-another-adventure). The server refuses `carry_on` on the command route. It accepts `resume_adventure` only in `returning` mode. It accepts a direct `leave_adventure` only for a fallen party. Anyone present can then end the game with no referee. At a refereed table only a referee can do so.

`end_expedition` is an ordinary command of the party, except that it needs `expected_revision`. The server always compares it, because a purchase or a character who stays in town changes what the expedition pays.

A player's request for another user's stored character gets `404 not_found`, the same answer as for a character that doesn't exist. `bxapi` still decides legality within those limits, such as a full party, a wrong mode for a referee, or a member who carries an item the adventure needs.

Rules refusals from `bxapi` return HTTP 200 with `accepted: false` and structured `rejections` to the sender alone, without advancing the session revision or broadcasting to other members.

## Battle round coordination

`bxapi` resolves an entire B/X battle round in one atomic `resolve_battle_round` command containing one declaration per eligible member in `view.encounter.declarers`. bxvtt coordinates multi-player input around that single call:

1. Each player submits declarations for the members whose orders they give (`PUT /api/tables/{t}/game/declarations/{member_id}`). The server keeps only the fields that `bxapi`'s `BattleDeclaration` defines, drops any other field, and stores the declaration even when `bxapi` would refuse it, because another member's declared move can make it legal. A request can name the round that the player chose for, and the server refuses it with `revision_conflict` when that round has resolved, so a late request never declares for the next round. It broadcasts the updated `declarations` to the table so party members can plan together.
2. Whenever the server builds the declarations state with at least one stored declaration, it asks `bxapi` to preview them (`POST /v1/sessions/{id}/battle-round/preview`) and caches the answer for each revision and set of declarations. The preview's rejections become `DeclarationsState.refusals`, each with the `member_id` from `params.character`, and its positions and its hide and back-stab lists become `DeclarationsState.projection`: `advance_feet` by member, `front_rank` by group, `ranks` (the party's rows after the moves), and `can_hide` and `can_back_stab`, the declarers who could declare a hide or a back-stab beside the other stored declarations. The server also sends each stored attack on a group as a candidate, and the answer's attack kind becomes `projection.attack_kinds`, so the board names a declared dagger attack from afar as a throw. If the preview fails, `refusals` is empty, `projection` is `null`, and `preview_unavailable` is `true`, and the server asks again after 5 seconds.
   A client can also ask how `bxapi` would judge a member's choices before anyone saves them (`POST /api/tables/{t}/game/declarations/preview`). Each candidate is an action without its target, with the target IDs to judge it at. The server passes the candidates to `bxapi`'s round preview beside the stored declarations, and stores nothing. The answer has the rejections at each target, and whether an attack there would be a melee or a missile attack. For a player, the server judges only the targets the player view lists and drops every other ID before it asks `bxapi`, so the answer says nothing about a creature the view doesn't show. The composer marks each target row from the answer, and the battle board offers a member's one-click quick action only when the answer accepts it, so the client never judges reach or range itself. A fighting withdrawal or a retreat can't be a candidate, because it has no target, so the preview of the stored declarations judges it once it's declared.
3. Once every declarer has a declaration and the preview refuses none of them, the server calls `resolve_battle_round` automatically when `auto_resolve` is enabled. Otherwise the caller or a referee triggers resolution (`POST /api/tables/{t}/game/declarations/resolve`). A referee can resolve early with `fill_with_hold: true`, which declares `hold` only for members who haven't declared and never replaces a stored declaration.
4. If `bxapi` still refuses the round, the declarations stay and each rejection names its member in `params.character`. A rejection of the round as a whole has `member_id: null`. If `bxapi` fails instead of refusing the round that the server resolves by itself, the declarations also stay, and `DeclarationsState.resolve_failed` says why, so the table knows that the round waits for someone to change a declaration or try again. The server keeps the failure in memory with the declarations it sent, so it applies only to them.
5. Once `bxapi` accepts the round, the server keeps that round's declarations, including the holds that `fill_with_hold` added, as `DeclarationsState.previous` in the `previous_declarations` table, clears the stored declarations, and broadcasts the updated game state and round events. The battle board offers each member's previous declaration as a one-click choice in the next round. The server clears `previous` when the battle ends.

Every member of the table receives the same declarations, because the party plans together. The one exception is a companion whom the referee controls, one in `view.companions`. The players don't see the companion's sheet, and a declaration would state a spell or a weapon on it:

- **The round waits for the companion.** The companion is in `declarers` and, once the referee declares, in `declared`, so the players see whom the round waits for. `fill_with_hold` declares `hold` for the companion as for anyone else.
- **A player's state leaves the content out.** `declarations`, `declared_by`, `previous`, and `projection.attack_kinds` have no entry for the companion, and a refusal of the companion's declaration has only the code `party.control.referee_controls`.
- **The server asks `bxapi` for two previews** while such a companion is in the party: one with `visibility=referee` for the referees and one with `visibility=player` for the players. A player's `projection` comes from the second.

## Tactical round coordination

A battle on a grid (`combat_mode: "tactical"`, session mode `tactical`) is played one command at a time. `bxapi` runs the monsters' turns inside the party's commands, and each round opens with `declare_tactical_round`, which states what members declare before initiative is rolled. bxvtt coordinates the table around that command and applies no rule:

1. **Between rounds,** each person stores what their members declare (`PUT /api/tables/{t}/game/tactical/declarations/{member_id}`): a spell, a scroll, a slow weapon, a fighting withdrawal or a retreat, or a guard against a gaze. The server keeps only the fields that `bxapi`'s `TacticalDeclaration` defines and stores the declaration even when `bxapi` would refuse it. The check is the one for an abstract battle's declarations: the user who gives the member's orders, or a referee. A member with nothing stored hasn't decided. An empty declaration, `{}`, means the owner decided to declare nothing. It counts as stored, and the server leaves it out of the command it sends.
2. **At the start of each declare step**, the server checks `TacticalDeclarationPreview` for each member without a stored declaration. It sets `weapon_id` to the slow weapon the member declared last round if `slow_weapons` still includes it. It also selects a slow weapon if it's the only weapon in `weapons`. In a game with no referee, the server includes the member's guard against a gaze if `gaze_defenses` lists it. A member can declare a guard alone. You can change or clear the declaration.
3. **To open the round**, you need permission to act for the party. Your browser sends `POST /api/tables/{t}/game/tactical/round` with the game's `expected_revision`. The server refuses a stale revision with `409 revision_conflict`. It sends `declare_tactical_round` to `bxapi` with the nonempty declarations. If you send that command directly, you get `409 use_declarations`. When `bxapi` accepts the round, the server moves those declarations to `TacticalState.previous` and clears the stored declarations. If `bxapi` refuses the round, the server retains the declarations and lists the reasons in `TacticalState.refusals`.
4. **During a round,** `move_combatant`, `take_tactical_action`, and `end_tactical_turn` go through the command route and the permission rules above, and the feed entry of each records the acting member.

In a game with no referee, your browser can open the round automatically with `by_itself: true` when nobody can declare a spell, scroll, slow weapon or move. Each browser checks the table's member list in order. It counts only players who are online, aren't away and can act for the party. The first player's browser sends the request without delay. Each player ahead of you adds 3 seconds to your wait. Your browser sends the request only if the round still needs to start.

A confused member who doesn't make the round's saving throw acts by the spell's table, and the session plays the turn. Nobody gives that member an order, and the round doesn't wait for one. The player view's `encounter.tactical.session_played` lists these members while a round is open. The saving throw comes after the round opens, so a confused member can still declare between rounds.

After every accepted command, and whenever someone stores or clears a declaration, the server builds a `TacticalState` and pushes it to every member in a `tactical` frame, after the `game` frame of the same revision. The state holds `bxapi`'s answers, which describe only what the party may see, so every member receives the same one unless a companion whom the referee controls is in the party. Then the server builds a player's state from `bxapi`'s player answers, in which the companion's turn has only the rejection `party.control.referee_controls`, and leaves out the companion's stored declaration. `declared` has the companion's ID, so the players see that the referee has declared. The declaration stays hidden only until the round opens. From then on, `bxapi`'s own player view shows what every member declared, the companion included, in `encounter.tactical.declarations`, and the server sends that view as `bxapi` returns it. Between rounds it has `TacticalDeclarationPreview` (what each member may declare), the stored declarations and the IDs of the members who have one, the rejections that `bxapi`'s command preview gives a `declare_tactical_round` built from them, and the declarations sent for the last round. During a round it has `TacticalTurnPreview` for each member in `encounter.tactical.acting`. It states the session and the revision it was built for, and a client offers no command unless both are those of the game state it shows. While the board plays a feed entry in which a monster, an NPC adventurer, or a confused member takes a turn, the client shows the game and the tactical state from before the entry, and offers no command either. For any other entry, it follows the newest game at once. If a preview fails, the state says so (`unavailable`) and the server asks again after 5 seconds. The server keeps each preview for each revision, and each area preview (`POST /api/tables/{t}/game/tactical/area-preview`) for each revision and body.

The referee view's `battle.grid` reaches referees only, in `GameState.referee`. A tactical event that a player receives equals `bxapi`'s player copy of the event, so a monster's move lists only the squares where a member could see it. A tactical battle gets the same autosave from before the command that starts it and the same end record as an abstract battle, and the server clears every stored tactical declaration when the battle ends.

On a hex, `game.mode` determines which board takes orders. In `battle`, the range track reads each character's gap to a group from `member_distance_feet`. Both the current and projected `advance_feet` measure from the party line. A group can be far from the line and within reach of a character who advanced.

When `mode_change` goes from `battle` to `tactical`, the browser splits the entry at the first `battlefield_set`. If it has the preceding revision of the same session, it plays the last range round up to that event. The story waits there too. The grid opens when the round ends or the viewer skips it. It opens directly if there's no range round, the preceding state is missing or the viewer reduces motion. `useShownMode` in `apps/web/src/app/shownMode.ts` tracks which board the viewer sees.

The grid starts with the figures in place and plays any monster turns that follow placement in the same entry. The player view supplies visible figures and groups. Only `approaching: true` identifies a group still on its way. The turn preview supplies exits. After the fight, `pileHere` in `apps/web/src/app/here.ts` reads the dropped goods at the party's current hex or dungeon square.

The code is in `apps/server/src/game/tactical.ts`: `TacticalService` builds and pushes the state, and `registerTacticalRoutes` adds the routes. Stored declarations live in the `tactical_declarations` table of the server's SQLite database.

## Role-based projections and monster targets

After every accepted command, bxvtt fetches the full outcome from `bxapi` and constructs separate projections:

- **Players** receive `bxapi`'s `PlayerView`, player-visibility events, and the legal commands of kind `play`. In town, `GameState.commands` leaves out each command whose `town_service` in the catalog isn't in the view's `town_service_kinds`, for the referee too, so the browser offers nothing that the town lacks. Their `GameState.referee` is `null`. They also receive `GameState.ruleset`, the ruleset the game plays by, which the server reads from the session's info, and `GameState.max_party_size`, the most members a party can have, from `bxapi`'s `GET /v1/meta`.
- **Referees** also receive dynamic `RefereeState`, referee-visibility events, pending `rejoin_requests`, and HTTP access to the cached full adventure document and full event log. Before a game starts, a referee can also read any adventure that the table can play, except a rolled dungeon, from `GET /api/tables/{t}/adventures/{id}/document`, and the referee's adventure listing counts each adventure's referee text. A player's listing never includes those counts. Both adventure document routes answer compressed with brotli or gzip, with `Vary: Accept-Encoding` and a weak `ETag`.

The `PlayerView` states everything the party perceives, and the server sends it to players as `bxapi` returns it, adding nothing derived from the referee view:

- **The map:** entered `areas` with their names, descriptions, walked cells, and the room trap the party knows (`EnteredAreaView.trap_state`, `found` or `sprung`), visible `features` with opaque `feature:` handles, `trap_state`, and `emptied` for an authored cache the party emptied, known `transitions`, the `entrance`, `dungeons`, and `can_travel_to_town`.
- **What the party can reach:** `features_here` lists the `feature:` handles that the treasure commands accept from where the party stands. A feature that the party can work, such as a lever, isn't in that list. It has `uses` in `explored[].features[]`, one for each act on offer, with a `use:` handle, the author's label, the price, why `use_feature` would refuse the act now (`rejections`), and why it would refuse each member who could be named (`member_rejections`). A use that isn't on offer isn't in the list. The client's buttons read `uses`, because `use_label` and `use_rejections` are empty for a feature with several.
- **Text that changes:** an area's and a feature's `description` and the view's `town_description` can change with the state of the game, and no event reports the change. The client shows the text of the latest view and keeps none of it.
- **Item names:** `item_names` and `item_names_plural` name every item ID the view shows, singular and plural. An unidentified magic item has its masked name.

Without a map of the wilderness, the `PlayerView` doesn't say where the party can go from town, because its `dungeons` are the ones that the party has entered. `GET /api/tables/{t}/adventures` lists the others. During a game, the server never reads that list from the table's copy of the adventure, which can be deleted, replaced, or changed. When the view's `travel` is `null`, the game has no map and no hidden dungeon, so the list has every dungeon of the adventure in the session's referee view. In a game on a map, the list has only the dungeons on the view's chart (`travel.chart.sites`). The server doesn't ask `POST /v1/adventures/validate`, which refuses the reserved IDs (`@<key>/<id>`) that `bxapi` still plays in an older save.

The adventure supplies the country in `payload.setting` and the home town and dungeon entrances in `payload.placement`. The server reads `payload.setting.name` into `AdventureListing.map_name` and `PlayableAdventure.map_name`. During play it uses `travel.chart.name`. A map can have an empty name. `null` means there's no map or the server hasn't reread an older copy. The cleanup checks older copies at startup and hourly.

Before play, someone choosing an adventure with no referee receives the map name and the home town's name and description. The server omits hexes, placements, dungeons and shops. A player at a refereed table receives an empty adventure list before play.

On the road, `PlayerView.travel.at` is the party's estimate. Players get `travel.chart` and the moves and refusals in `travel.moves`. When `bearings_found` corrects earlier discoveries, the browser draws the new chart. Only referees receive `journey` with the true hex in `at`, the party's estimate in `reckoned` when lost and the corrections in `notes`. The referee lens changes what a referee sees. The server filters what it sends by role.

A feed entry records names for the IDs its events name. Each item event names the items it lists in `item_names`, as the party knew them when it happened, and the player view after the command names the rest. Only the player view names a valuable by its own name, so the server also reads the view from before the command for a valuable that the command sold or gave away. The server never reads item names from the referee view. An entry also records the groups of the encounter, so its lines name the people the party faces, and the encounter's stance in `names.stance`.

A feed entry also records the levels its events name and the places its command reached for the first time. `names.levels` maps each level on the party's map to its name, and `arrival` lists the dungeon, the level, and the room that the command put on the party's map for the first time, with the dungeon's and the level's names and texts. The server finds a first arrival by comparing the player view before and after the command, and it reads every name and text from the player view after the command, never from the adventure or the referee view. So a level the party hasn't reached has no name in either copy of an entry, and both copies record the same arrival. `GameState.arrival` names the arrival whose texts the players are being shown. The server sets it when a command first takes the party into a dungeon or onto a level, clears it when the party walks into a room, leaves the room it landed in, or leaves the level, and reads it back from the newest feed entry of the session that moved the party. That way a reload, a late join, and a server restart see the same arrival. A restored session that hasn't moved yet reads the session its save was made in, up to the `save_created` notice the server wrote when it made the save, so a save made during an arrival restores with it. A new game starts with none.

A feed entry also records the members whose turns the session played because of confusion, in `confused_turns`. The players' copies of `tactical_turn` events look the same whether a person or the session gave a turn, so the feed and the playback couldn't tell them apart. The server works them out in `confusedTurnsPlayed` in `apps/server/src/game/tactical.ts`. It takes each member whose turn ended in the command, who was confused and able to act as that turn began, and whom the referee view's round doesn't list as freed by the saving throw. The member whom the command names never counts. The conditions come from the player view before the command and from the events that add or remove one. The players already see each saving throw and who is confused, so the field tells them nothing new.

The server compares the modes before and after each command under the table's lock. If they differ, it adds `mode_change` with `from` and `to` to both copies of the entry. The browser can't infer a move to the grid from `battlefield_set` alone. A referee can replace a field that's already on screen.

`names.towns` maps the public hex addresses of towns the party stood in before and after the command to their names. `names.town` records the current town from the player view, or the adventure's home town while the party travels or explores. Earlier entries still identify the town after the party moves or restores a save.

When `PlayerView.victory_pending` changes from false to true during play, the server records `victory_pending` on both copies of the feed entry. It records the town name, whether the party is in town, has fallen or has an expedition open, and whether any town on the map counts under the game's `winning_town` rule. The story and the referee log use that record to show the return requirement in place of the closing words. If several quests end in that command, the player view doesn't identify which one ends the adventure. The journal records their texts and the story gives the requirement once. **Quests** reads the current player view, so players who join later or restore a save see what remains even without that entry.

When the marching order changes, the server records the IDs of the dead from `PlayerView.party` and `PlayerView.companions` in the feed entry's `dead_members` field. The story omits those names from the order that bxapi returns, which includes the dead. A later death or a _raise dead_ spell leaves earlier entries unchanged.

A feed entry whose players' events start a battle or report a member's hit points also records each party member's current and maximum hit points from the player view before the command, in `hit_points_before`. The players' events state a member's hit points only after each change, so the battle board starts from these and sets each member's hit points from each `hit_points_reported` event in order to play back a free round that the monsters took in the same command. The monsters' account starts from them too, and counts what a member lost between two reports, so damage past 0 doesn't count as hit points lost. The maximum matters because a level drain in that round lowers it. Both copies of the entry carry the same values, so a browser that opens the table after the command plays the round from them too.

A player's `take_treasure`, `inspect_treasure`, or `remove_treasure_trap` must name a `feature:` handle or `pile` for dropped goods, and a player's `use_feature` must name a `feature:` handle. The server answers any other `feature_id` from a player with `exploration.feature.unknown` and doesn't call `bxapi`. In the same way, it answers a `use_id` that isn't a `use:` handle with `exploration.feature.use_unknown`. The check exists because raw authored feature IDs still reach players in trap and search events and in `PlayerView.emptied_caches` ([osrlib-python#322](https://github.com/mmacy/osrlib-python/issues/322)), and a raw ID must not work as a way to test whether a hidden cache exists. A referee's tools send the same handles, which the referee state maps from each raw feature reference in `RefereeState.feature_handles`. `osrlib` refuses a hidden or guessed cache with `exploration.feature.unknown` and an emptied one with `exploration.feature.emptied`.

A player names a monster or NPC adventurer by the ID that the player view lists in `view.encounter.groups[].members`, in `targets` or `target_id`, and a group by its ID in a declaration's `target_group_id`. The server doesn't check a target itself. `bxapi` refuses an ID that the player view doesn't list with the same rejection whether the creature exists or not (`magic.cast.unknown_target`, `items.use.unknown_target`, or `battle.declaration.unknown_group`), and a rejection names only what the command named. So the server forwards commands and declarations as they are, and sends a player `bxapi`'s rejections and preview refusals unchanged. A referee's command gets the same refusal. Players read names such as `Goblin 2`, which `creatureNames` in `@bxvtt/shared/text` builds from the player view and numbers by ID, so a number doesn't change when a group splits.

On a referee's browser, the **Referee lens** (`Shift+L`) switches rendering to the player projection locally so a referee who also plays a character can avoid spoilers.

## Games with no referee

`POST /api/tables` with `kind: "no_referee"` and an `adventure_id` creates a game that nobody referees. The adventure is one of the server's own, a `bxapi` built-in or a sample, or one that [belongs to the person](#adventures-that-belong-to-a-person) who creates the game. The game takes the first adventure's name. It keeps that name as the party [goes on to other adventures](#going-on-to-another-adventure). The person who creates it is a player. The host key applies as it does to a refereed table, and the game counts toward its creator's limit on tables while they are a member.

Nobody in such a game ever receives referee data. `bxapi` answers the server as it answers a referee, so the server alone keeps that data back, in two layers.

The first layer is the role. Every member's role is `player`, so each check for a referee refuses the member, and each projection is the player's:

- **The column:** `tables.refereed` is 0 for the game. A database trigger refuses any change to it.
- **The members:** two more triggers refuse to insert or update a member with the role `referee` in the game.
- **`roleOf`:** answers `player` for every member of the game, whatever the member's row says.
- **The responses:** creating a table, starting a game, and restoring a save each answer with the copy for the caller's role.

The second layer catches a mistake in the first. `assertNoRefereeData` in `apps/server/src/referee-data.ts` checks the fields of every WebSocket message that the hub sends to the game, and of every response from a route under `/api/tables/{table_id}` or `/api/adventures`. When it finds referee data, the server logs an error. It sends no message in place of the one it kept back, and it answers the request with `500 internal_error`. The check reads field names and values such as an event's `visibility`. It doesn't read text, so it can't find a room's secret inside a sentence. It doesn't cover the other routes, such as `/api/characters` and `/api/join`, because none of them sends a game's state or an adventure document. The test described below asks each of them for an answer during a game.

An adventure's author chooses the IDs of its items, spells, dungeons, and levels, and an ID can be the name of a referee field, such as a spell with the ID `ledger`. The check tells the two apart by their place in the message. `KEYED_BY_AUTHORED_ID` in the same file lists the maps whose keys are such IDs, such as `item_names`, and the check doesn't read those keys as fields. It still reads the fields inside each value. An effect's `kind` can also be a spell's ID, so the check doesn't read `kind` in an effect. A test compares the list with every map in `bxapi`'s player schemas and in the WebSocket messages, and fails when either gains a map.

The server also closes three other ways to learn what comes:

- **Seeds:** a start and a roll of [ready-made characters](#ready-made-parties) refuse `seed` unless `BXVTT_ALLOW_GAME_SEEDS` is `true`, because someone who chooses the seed can play the same game twice.
- **`engine_detail`:** a refusal leaves out `bxapi`'s own message, which can name rooms in the adventure.
- **The feed:** the server stores no referee's copy of an entry.

Some settings have one value in the game, whatever its creator's default settings say: `party_control` is `anyone`, `auto_resolve` and `autosave` are on, `caller_user_id` is `null`, and the ruleset has `companion_control` as `player` and `referee` as `absent`. The creator's other default settings apply. At a table with a referee, the ruleset's `referee` is `present`.

The game starts with the party 2 abreast. `GameService.start` sends `set_party_columns` before it records the session, so nobody receives the game without the width and the feed has no entry for it. `bxapi` refuses a width above the number of members, as for a party of one. When it refuses or the request fails, the server logs that and the game starts with no width set. When a command makes a party of one grow and `party_columns` is `null`, `GameService.command` sends the width of 2 after it. The value is also `null` when someone chose **As the space allows**, so that choice changes too. The server then applies both commands as one change, so everyone receives the new member and the width together, and the feed has only the entry for the new member.

A game that began on bxvtt 0.25.0 or earlier has `referee` as `present` in its session's ruleset for as long as it lasts, also after a restore. So the server and the browser never read the ruleset to learn whether a game has a referee. They read the table's `refereed` column, which clients get as `kind`. `bxapi` treats the two kinds of game differently for a deserting retainer. In a newer game the deserter still takes orders from the employer's seat until they leave the party. In an older one they do so only while an encounter is open, and then anyone in the game may give their orders.

### Who may do what

Every member is a player, so what a member may do depends on the characters they play and on who started the game. The *starter* is the user in `tables.created_by`. `apps/server/src/game/authority.ts` has one function for each question:

| Question | Function | In a game with no referee |
| --- | --- | --- |
| Who gives a member's orders? | `checkMayOrder` | The user in the seat that `orderSeat` names. Any member of the game when the seat is empty, or when `orderSeat` returns `null`, as it does for a companion when a newer game has no player character left. While the seat's user is [away](#people-who-are-away), any member who is present. |
| Who acts for the party? | `checkMayActForParty` | Anyone who may give the orders of at least one living party member, including someone who stands in for a player who is away. |
| Who takes control of a companion, dismisses a retainer, or leaves a member behind? | `checkMayDecideFor` | The member's player, or any member of the game when the member has no player. Nobody does it in place of a player who is away. |
| Who gives a character to someone? | `checkMayHandOver` | The character's player gives it to another member of the game. When it has no player, any member takes it for themselves. |
| Who manages the game? | `checkMayManage` | Any member with a character on the roster starts the game. Before the start, any member changes the rules and the order of the roster. Any member replaces the invite code at any time. Only the starter removes a person or deletes the game. |

`checkMaySend` decides about each command in the catalog with `rulingOnCommand` from `@bxvtt/shared/protocol`, and the browser enables its controls with the rules in the same file:

- **A command that orders members** comes from someone who may give the orders of every member it orders. `sell_treasure` orders the members who carry the goods. `take_treasure`, `evade`, and `use_feature` order the member they name.
- **A command that names nobody** comes from anyone who acts for the party.
- **`roll_recruit` and `enrol_recruit`** come from anyone who is here, including a person with no living character.
- **`search` and `parley`** order the member they name. A person who acts for the party can ask that member's player for one. See [Asking a friend for an order](#asking-a-friend-for-an-order).
- **`purchase_healing`** comes from anyone who acts for the party, or from the person who gives the patient's orders.
- **`end_tactical_turn` with no member** ends every turn that is due, and comes from anyone who acts for the party.
- **A command whose `kind` is `referee`** comes from nobody. `bxapi` would accept one, because the server's key may send any command, so the server refuses it with `referee_command`. `apps/server/test/no-referee-privacy.test.ts` calls every route and checks that none of them sends `bxapi` a referee command.

`apps/server/test/command-senders.test.ts` has a row for every play command and checks who may send it in both kinds of game with no referee and at a refereed table. It fails when `bxapi` adds a play command or changes whose order one is.

Other requests follow these rules:

- **Rules:** a member may change `ruleset`, `ability_score_rerolls`, and `sub_par_restart` until the game starts. The other settings and the name never change, and nobody changes the rules after the start.
- **Characters before the start:** the roster entry's `owner_user_id` is the user who plays the character. `PUT /api/tables/{table_id}/roster/{entry_id}/player` changes it. An entry whose owner has left the game has no player.
- **Characters during the game:** `PUT /api/tables/{table_id}/game/seats/{member_id}` changes the seat. A retainer or a companion takes orders from the seat of the character it follows, so it goes with that character. A person who adds a new character in town plays it. A stored character can't join a game in progress.
- **Ready-made characters:** any member may fill the party before the start, and plays the characters they roll. A member may replace the ready-made characters that they play or that have no player. See [Ready-made parties](#ready-made-parties).
- **Deleting a character:** the person who made a stored character can't delete it while another person plays it in the game.
- **Sheets:** any member may read the stored character behind each roster entry with `GET /api/characters/{character_id}`.
- **Saves:** any member saves. The user who made a save renames or deletes it, and any member may once that user has left. Any member may also rename or delete an autosave, because `created_by` is `null`.
- **Restoring a save.** Any member here can ask to restore a save of the current visit. During play the others present decide. See [Restoring by agreement](#restoring-by-agreement).
- **Referee routes:** every other route for a referee refuses the members with `referee_required`, including the one that downloads a save's document.

The server checks who may ask in `campaigns/offers.ts`. With no referee, the people here are those connected and not away. A player who gives a living party member's orders through their seat can ask. Waiting characters and temporary orders for an absent friend's character don't count. The check excludes the dead but counts a character turned to stone, even for a request to carry on. If nobody here qualifies, anyone here can ask. Between adventures the server reads the party's seats. For a missing game it uses the last recorded party and seats.

| Choice | With no referee | With a referee |
| --- | --- | --- |
| Go on, begin or resume | One eligible member asks and everyone else here agrees. | The referee decides. |
| Carry on | Members choose from the characters who waited in town and agree on the same selection. | The referee chooses. |
| Undo a visit | Members agree when the game is missing or unreadable or the visit is stuck. | The referee can undo an open visit. |
| Choose a map | The first destination determines the map. Carrying on normally preserves the original map. | Going on normally preserves the original map. |
| Add, place or publish an adventure | The server adds and publishes the agreed adventure with its supplied placement. | The referee can add or publish an adventure. The HTTP interface also accepts placement before the first visit. |
| Choose a seed | The server refuses a seed unless the host sets `BXVTT_ALLOW_GAME_SEEDS`. | A referee can supply a seed. |
| Change the rules after play begins | Nobody can change them. | Between visits the referee can change the rules except `xp_award_timing` and `deprivation_penalties`. |
| Move a campaign, attach a session or replay a save | No table member has these controls. | The [host uses bxapi](hosting/campaigns.md). |

bxvtt uses its referee key for the calls that bxapi reserves for referees, including choosing the map and adding adventures. In a game with no referee these calls follow the group's choice. A player can't supply a placement or publish an adventure independently. Everyone trusts the author of a chosen adventure because its conditions can test the party's position and possessions.

No sentence that a member reads mentions a referee, a caller, a seat, a lobby, or a table. Code that knows the table picks the sentence with `ctx.tables.words`. `wordedFor` in `apps/server/src/game-words.ts` replaces the rest, such as `bxapi`'s "busy" answer, when the server sends a refusal about a game to someone in it, and it adds `no_referee: true` for clients. `apps/server/test/no-referee-sentences.test.ts` asks every table route for something it refuses and checks each answer. The shared test client checks every other refusal that a server test gets.

When a member leaves or is removed, their characters stay in the party with no player. If the member was the starter, the member who joined earliest becomes the starter. When the last member leaves, the server deletes the game and its saves. When a user deletes their profile, the characters they made leave the rosters, and a character that another user gave them returns to that user. The ready-made characters they rolled stay in the game.

A start, a change to the roster, and a change to the rules each take the table's lock, because any member may send one while another member starts the game. A member can leave while their request waits for the lock, so the server checks the membership again before it does this work.

`apps/server/test/no-referee-authority.test.ts` sends each action as the starter, another player, a member with no character, and a user outside the game.

### People who are away

A game with no referee continues when someone leaves the screen. While a person is *away*, any member of the game who is present may give the orders of that person's characters. `AwayService` in `apps/server/src/away.ts` decides who is away. A person is away for one of three reasons:

| Reason | Begins | Ends |
| --- | --- | --- |
| They stepped away | When they send `PUT /api/tables/{table_id}/away` with `away: true` | When they send `away: false` or select **Take over** on a turn for one of their characters |
| Their browser is gone | 30 seconds after the server last heard from any of their browsers | When a browser of theirs connects or answers, or they send an order |
| They stop giving input while another player waits for them | After 1 minute without input on their turn on a grid with individual initiative, or 2 minutes for other waits | When one of their pages reports an input that came after the page heard of the absence, or they step away |

An absence that began because the player gave no input has a random name, which the presence lists as `absence`. The absence ends when one of the player's pages reports an input that came after the page heard of that name. The page's heartbeat sends the name back in `ends_absence`. Nothing the server works out from times ends it, because a heartbeat or an order can arrive seconds after the player sent it, and the friend who has the orders would lose them. An order sent before the absence still counts in the game, and the player stays away until their next input. A page that opens, reloads, or reconnects doesn't bring the player back either.

#### How the server decides that a player is idle

The *limit* is the time a player may give no input: 1 minute or 2, as the table says. It counts from the player's last input or from the moment the game began to wait for them, whichever is later. A friend's order can't be undone, so the server never decides from an old report. It asks each page before it decides, and gives the pages 30 seconds at most.

**What the server knows.** Each page reports its player's last input: an ID that the page made for the input, and how long ago the input was. A page reports in these four cases:

- In its opening request, the `auth` message that starts each connection. The server reads this report before it decides anything about the player.
- Every 20 seconds, and when the browser hides the page. The report says so if there was no input since the last one on this connection.
- At once with the first input after an opening request, one of those reports, or an answer.
- In its answer to the server's question.

The server dates an input when it reads the report: that moment, less the age in the report. A slow connection therefore dates an input later, by the time the report took. The server counts each ID once. A page sends the same input again when it reconnects or reloads, and the server ignores the repeat.

**What it asks.** The server begins a *check* when it finds that the limit has passed, which is within a second. It sends an `idle_check` with an ID to every connected page of the player, and to any page that connects during the check. A page answers at once with a heartbeat that has the ID in `check`. The next opening request of a page that lost its connection answers too, because it names the last check that the page received. A report that doesn't name the check never settles a page, because it can be older. Each wait of the game has its own check, so one wait doesn't make another longer. The server drops the check when the game stops waiting for the player.

**When the check ends.** The check ends at the moment the last page settles, and at its deadline if some page hasn't settled by then. A timer ends it, so the server doesn't wait for its next look at the game.

- A connected page settles when it answers. A page that doesn't answer settles when it has been silent for as long as the limit, and for at least 10 seconds after the check began (`ANSWER_MS`). The browser froze such a page in the background.
- A page that lost its connection may have had input that it couldn't report. It settles 30 seconds after the server last heard from it (`GONE_MS`), or when the page that replaces it reports. The replacement has the same ID and connected after the loss. If two pages used one ID at the same time, the server can't tell which one came back, so neither replaces the other.
- The deadline is 30 seconds after the server began the check (`CHECK_MAX_MS`), whatever the pages do. No connection, reload, or answer moves it.

**Which inputs count.** An input counts if the server reads it, in a heartbeat or in an opening request, before the check ends. What decides is when the server reads it, not when the player gave it or when the page sent it. An order counts as an input at the moment that the server reads the order.

| What the server reads | What happens |
| --- | --- |
| Before the check ends, a new input inside the limit | The player stays present. The server drops the check, and the limit counts from this input. |
| Before the check ends, a new input that is already older than the limit | If the limit for this input passed after the check began, the server asks again, because the answers can be from before that. The deadline is then 30 seconds after the limit for this input passed. Otherwise the check goes on. |
| Before the check ends, an input that it has counted, or no input | The check goes on, with the same deadline. |
| At the moment the check ends or later, any input from before the page heard of the absence | The player is away and stays away. |
| Any input after the page heard of the absence | The player is back. The report names the absence in `ends_absence`. |

So a player with no input is away 31 seconds after the limit at the latest: one second to begin the check, and 30 for the check. A player whose input reaches the server before the deadline isn't away, unless every page had settled before that. That leaves one gap: an input that a page has after its answer goes to the server at once, but the last page can settle while the report is on its way. The player is then away until their next input.

If all of a player's pages lose their connections, their browser is gone after 30 seconds, and the second row of the table under [People who are away](#people-who-are-away) applies. The server pings each socket every 10 seconds to detect a lost connection even if the socket stays open. A page ignores an input time in the future, which it finds after someone corrects the computer's clock.

#### What the game waits for

For a battle round, the server counts only the time the round waits for that player. If a character changes hands, the count for that character starts again for the new player. If a character delays, the count starts again when their turn comes back.

The server checks for these waits while another player is present.

- **By range**, the round waits for a player if one of their characters still needs a valid action and another player who is present has finished declaring.
- **On a grid**, the round waits for the players whose characters can act in the earliest phase with an action left. If one character can still cast a spell, the round doesn't wait for a fighter who can only attack in melee. When no one has an action left, or the turn has no phases, the round waits for everyone whose turn it is. The server checks this only when it has turn previews from `bxapi` for the current state.
- **When a player can't act for the party**, the server checks whether all the players who can act for it have gone 2 minutes without input. If so, it marks the one who has been idle longest as away. The 2 minutes count from the moment this wait begins, and start again when the list of players who give orders to living party members changes or the game goes back to a save. The server skips this check during an open round on a grid, so the wait begins again after the round.
- **An open question** can also start a 2-minute wait. See [Asking a friend for an order](#asking-a-friend-for-an-order) and [Restoring by agreement](#restoring-by-agreement).

When several people do nothing, the server marks the one who has been idle longest first and leaves one person present. A person who is the only member of a game is never away.

If the round waits five minutes for your character, anyone present can give that character's orders for the rest of the round. Moving the pointer or pressing a key doesn't restart the wait. That permission lasts even if you delay the turn or give the character to another player.

On a grid, each action restarts your character's wait until the wait reaches five minutes. If a friend gives your character's orders, you can select **Take over** on that character's turn. The server then restarts the wait for all your characters.

By range, the server counts the wait only while at least one player present has finished declaring. When the server declares `hold` for absent players, it skips characters whose players are present.

Someone who stands in may give any order the player could give, including one that gives away items from the character's pack. They can't give the character to someone, take it, remove a member from the party, leave a member behind, take control of a companion, or dismiss a retainer. A person who stepped away gives only their own characters' orders until they come back, and can't take a character that has no player.

`checkMayOrder` applies these rules under the table's lock. The server records a person's return before their request or connection waits for the lock, so the person wins over an order that someone else sent earlier and that still waits. An order that the server already accepted stays, and the player may change a declaration until the round resolves.

Every order given in someone's place has two names:

- **A command:** the feed entry has the sender in `user_id` and the player in `for_user_id`.
- **A declaration:** `declared_by` has the sender and `declared_for` has the player. Database layout version 19 adds the `for_user_id` columns that store it. The feed entry of the round lists these declarations in `stood_in`.

`POST /api/tables/{table_id}/game/declarations/hold-for-away` declares `hold` for each member whom the round waits for and whose player is away, or who has no player. It never declares for a member whose player is present.

The server keeps absences in memory. After a restart, nobody has stepped away, each person has 30 seconds to connect, and each round's five minutes start again. `AwayService.here` returns the members of the game who are present, for a decision that everyone present has to agree on.

`apps/server/test/no-referee-away.test.ts` tests each reason with a clock that the test moves, and plays battles to their end after each kind of absence.

### What people see of each other

In a game with no referee, the server tells you what the other players are doing. `ActivityService` in `apps/server/src/activities.ts` stores at most one notice per person in memory.

- **A walk:** the level, and a room that the party has entered, a known staircase or other transition, the dungeon exit, or a square on the party's map.
- **A place in town:** the page for the outfitter, the temple, selling treasure, or retainers, and the entry of `town_offered_services` that names it.
- **Orders on a grid:** the party members whose orders you give in place of another player or because they have no player.

A notice contains only IDs and positions that the player view already shows. The server gives the same refusal for a walk to an unknown room as for a walk to a room that doesn't exist. Everyone receives notices about orders. Only the other players receive notices about your walks and visits in town.

A notice ends when the person's browser says so, when the connection that opened it closes (for a walk, the last connection of the browser that sends the steps, because a person can be signed in at several), when the person goes away, when the game makes it untrue (the party leaves the town or the level, or a fight starts), and 10 seconds after its last renewal.

**One person at a time gives a friend's orders.** When you select **Give orders**, your browser sends an `orders` activity with the acting member's ID. Each request includes `game_number` and `revision` from the latest `GameState`. The server ignores requests from a previous game or a revision before the current battle. It calls `rulingOnOrder` to check whether you may stand in. The first eligible request wins. The server tells everyone who has the orders.

- If your friend is away, you give orders for every party member they play. If a member has no player or the [five-minute wait](#people-who-are-away) lets you stand in for a player who is here, you take only that member's orders.
- Your browser shows you the member's choices. Other players who may stand in see your name and **Take over**. A takeover request names the current holder in `take_over_from`. If two players try to take over from you, the server accepts the first request.
- During a round, your friend sees your name and the acting character's card. Only you see the choices on that card. If your friend goes idle, their browser reports the next keystroke, click, tap, or pointer movement to the server. Moving the pointer can bring your friend back before they click. Their browser ignores input on the choices for one second after the orders return (`RETURN_MS` in `friendOrders.ts`).
- Between rounds, your friend can still see what their characters can declare. If your friend goes idle, their browser disables those choices until one second after they return.
- If your friend selects **Step away** or the round waits five minutes for a character, moving the pointer or pressing a key leaves you in charge. Your friend can select **Take over** on that character's turn. Their browser sends an `orders` activity with the character's ID and your user ID in `take_over_from`. The server marks your friend as present and returns all their characters' orders. It restarts each character's five-minute wait.
- You give orders until the battle ends, your friend returns, you go away or leave the game, or someone takes over. If you lose your connection, you have up to 10 seconds from the last renewal to reconnect. Another player can take over sooner. When your browser detects the loss, it shows **Reconnecting** and disables orders on the grid until it receives a new snapshot.
- When you stand in for a friend, the server counts [your idle time](#people-who-are-away) while the round waits for that character. If another player takes over, the server starts a new count for that player.
- If you're the only player who can stand in for an absent friend, your browser requests the orders automatically on your friend's turn. If you're idle, it sends the request as soon as you return, and it ignores input on the choices for one second after your return. You see the choices when the server confirms the request. If your friend is present and the round waits five minutes for their character, select **Give orders**. If you play alone, you see the choices without a request.
- Between rounds, anyone who can stand in for your friend can change a member's declaration, even when you have the orders.
- When you choose a guard against a gaze in the turn panel, your browser sends `PUT /api/tables/{t}/game/tactical/guards/{member_id}`. Your browser includes the `revision` and `round` you see on screen. The server refuses a choice from another battle or round. The guard takes effect next round. The server declares it each round even if you close the browser. If `bxapi` accepts your declaration only without the guard, the server removes the guard before it sends the state to anyone. To stop using the guard, choose **No guard** or clear the declaration. The server forgets the choice when the battle ends or you restore a save.
- The browser uses the notice to decide who sees the choices (`apps/web/src/features/combat/tactical/friendOrders.ts`). The server still accepts orders from anyone who passes `checkMayOrder`. Once an order changes the game, the server refuses a second order for the old revision with `revision_conflict`.

**A walk is a series of ordinary commands.** The browser sends the same `walk`, with a new `walk_id` for each walk, in each `move_party` and `open_door` of the walk. The first step starts the notice and each later step renews it. Any member can stop the walk. The request to stop it names the walk's ID, and so does the walker's own browser when it ends the walk, so a late request never ends a later walk or one in a restored game. The server then remembers that the walk is over, and refuses every later step that has its ID with `walk_stopped`. It checks the ID under the table's lock before it sends the step to `bxapi`, so a browser that ignores the stop can't continue that walk. The same check ends a walk after someone else acts for the party, and after `bxapi` refuses a step. The browser finds the way over the squares and edges of the player view (`apps/web/src/features/explore/route.ts`), sends one step at a time, and reads each result before the next step (`useWalk.ts`). It never decides whether a step is legal. At a table with a referee the server ignores `walk` and `stop_walk`: each step is an ordinary move that needs permission to move the party, nobody else gets a notice, and nobody else can stop the walk. The browser ends such a walk itself when the game's revision moves on without it. A step without a `walk` is an ordinary move, which anyone who may act for the party can make at any time. A person who stepped away can't walk the party until they come back.

**A refused decision goes to everyone.** When `bxapi` refuses a `party` command that names no member to act, `SharedRefusals` in `apps/server/src/game/shared-refusals.ts` adds an `action_refused` notice to the feed. Like a `game` entry, the notice contains codes, params, and names, and each browser turns them into a sentence. The server stores only the params that the sentence uses. The sender also gets the refusal as the answer to the request. These refusals stay with the sender:

- A refused order for one member, and a refused battle round, which is a refusal of someone's declaration.
- A refusal that repeats an ID from the command that isn't in the player view, because the sender can write anything there.
- A refusal that has no sentence for the others, such as a step into a wall or a choice that the sender didn't complete. `storyTemplate` in `packages/shared/src/text/rejections.ts` has the sentences that the others read. Each is in the third person, never says *you*, and gives no advice. When a refusal has several reasons, the notice has the ones with such a sentence.
- Every refusal while only one person is in the game.
- The same refusal of the same command by the same person while nothing in the game has changed, and more than 10 refusals of one person in a minute.

**When two acts cross** in a game with no referee, the second command names a revision from before the first. The server holds the table's lock while each one runs. When the second still means what the person chose, the server sends it to `bxapi`, which does it or refuses it with a reason. `apps/server/src/game/crossed.ts` decides, from the commands that ran in between. The second command gets `409 revision_conflict` when:

- The mode changes or falls outside `town`, `exploring`, `traveling` and `encounter`.
- Outdoors, the calendar day, number of days in flight or list of pursuing groups changes. `flightOf` in `apps/server/src/game/flight.ts` checks all three, even if the party stays on the same hex.
- The first person made the same choice for the party, such as a rest, or for the same member. Lighting a second light, or casting the same spell with a second member, also counts as the same choice.
- The party moved, and the command is the party's, drops items, or names a place.
- A chase began or ended, or the monsters' mood changed.
- The first person did something else to the same door, thing, or pile. Wedging a door that a friend just closed would hold it shut.
- A member whom the command names was hurt, healed, or raised. This doesn't hold back a purchase of equipment, an exchange of coins, or a new marching order.
- The command sends a member away for good, and the first person's command named that member.
- The command pays retainers, and time passed.
- The ability scores were rolled again, and the command adds a character with them.
- The server doesn't have every command in between.

In such a game, a `revision_conflict` has `acted_first`: the person whose command came first and the `seq` of its feed entry. The server leaves `acted_first` out when it can't name the right person: when nobody else has sent a command since, when nobody else has acted since a restore, when `bxapi` reports the conflict itself, and when 50 or more commands came between.

A table with a referee has none of this. `apps/server/test/no-referee-friends.test.ts` tests each rule.

### Asking a friend for an order

In a game with no referee, talking and searching are the order of the member who does it. A person who acts for the party can ask that member's player for either one, and play continues while the player decides. `OrderQuestions` in `apps/server/src/game/order-questions.ts` implements the questions. The server sends a question only to the person who asked and to the member's player.

When the player agrees, the server sends the command as the player's, through the same checks as any order. If `bxapi` refuses the command, the player and the person who asked learn why, and nobody else does. If the command never reaches `bxapi`, the question stays open and the player can answer again.

A person can ask only about a member whose player is present. While the player is [away](#people-who-are-away), anyone who is present gives the order themselves. Each person has at most one open question, and a new one replaces it. The game waits for the player's answer, so a player who does nothing for 2 minutes after the question opens becomes away.

A question ends in these cases:

- The member's player answers it, or gives the same order without answering.
- The person who asked withdraws it, asks something else, becomes away, or leaves the game.
- The member's player becomes away or leaves the game, or someone else now plays the member.
- The party moves, or an encounter starts, changes, or ends. An encounter changes when the monsters' stance or numbers change, or when a pursuit starts or ends. Outdoors, a change of public hex, progress across the hex or any value in `flightOf` also ends the question.
- The member dies, the game ends, or a save is restored.
- The server restarts, because it stores questions in memory.

Trading places in a battle and taking goods from a friend's helpless character have no question.

### Paying together

In a game with no referee, the server checks the sender's right to give the order and asks bxapi to price `purchase_equipment`, `purchase_healing`, `seek_retainers` and `use_feature`. The cart can [read the price](reference/http-and-websocket.md#payments) without placing the order. The server always prices the order again when it arrives. Only bxapi chooses which members pay and how much. The buyer or patient pays first, then bxapi uses marching order. It can charge a friend's character before another character the buyer plays.

When a friend who is present would pay, the server holds the order and asks that friend about all their characters' shares together. Each payer sees their own shares. The server asks one friend at a time. A refusal or withdrawal stops the whole order. If a payer goes away, including after two minutes without input, the order can go ahead without their answer.

The server checks the revision, the seats and the price again under the table lock before it spends anything. A change of payer, price or game revision ends the question. Once everyone present agrees, the server sends the original order as the buyer's. The buyer receives the result over the table connection. The server keeps open questions in memory, so a restart cancels them.

### Restoring by agreement

A save belongs to one visit once the party goes on. Only a save of the open visit can restore that party. The server matches campaign ID and run number, so a second restore still works after the session ID changes. Closing or undoing the visit removes its autosaves. In a game with no referee, a member can start a separate game from an earlier save without changing the original table.

Any member present in a game with no referee may ask to restore an eligible save. If nobody else is present, the server restores it at once. Otherwise the server opens a question to the others who are present, and play continues while they answer. `RestoreQuestions` in `apps/server/src/game/restores.ts` implements the questions, and each game has at most one open.

The server restores the save when everyone it asked who is still present has agreed, and the asker or someone who agreed is present. A person who becomes away or leaves the game drops off the list, and one who comes back while the question is open is on it again. The game waits for each person who hasn't answered, so a person who does nothing for 2 minutes after the question opens becomes away. If a battle round or the party was already waiting for an idle person, that wait can make them away sooner, and others can then give their orders, but the person keeps their say in the question for the full 2 minutes.

A question ends without a restore in these cases:

- One person refuses.
- The asker withdraws it, leaves the game, or is removed.
- The game finishes, because nobody's agreement is needed after that.
- Five minutes pass.
- The restore fails, or somebody deletes the save. The question's `failed` end states why.
- The server restarts, because it keeps questions in memory.

`restoreNeedsAgreement` in `apps/server/src/game/authority.ts` holds the one exception: in a `finished` game, any member restores a save at once.

Going on, starting or resuming a visit, carrying on and undoing a visit use `CampaignQuestion`. A restore and a campaign question can't both be open. Campaign questions need agreement even after a win or a fall. The server checks who is here at the time of the decision, including new arrivals. A refusal, withdrawal, five minutes without agreement or loss of the asker's eligibility ends the question. If the file or what the party gives up changes, the server clears the answers and asks for confirmation again.

The server restores in this order, under the table's lock:

1. `bxapi` restores the save into a new session, and the server reads everything it needs from that session.
2. The server saves the current moment as an autosave, so the people can undo the restore. The limit on autosaves never removes the save being restored, or one that an open question is about, so a game can have more autosaves than the limit until the server makes the next one. The autosave's label is "Autosave: Before a restore".
3. The seats recorded in the save decide who plays each character, and the roster follows them.
4. The game moves to the new session. Every browser in the game gets a `game_restored` notice. In a game with one member, the browser that asked for the restore gets none.

When step 1 or 2 fails, the server deletes the new session and the game stays as it was. The server skips step 2 for a finished game, and for a game that `bxapi` no longer has or can't read.

A game can become unreadable when `bxapi`'s rules engine is updated. The server then marks the session in `table_sessions.unreadable`, and `BxapiJanitor` never deletes a marked session, at any table, because the host may still recover it. Before `BxapiJanitor` deletes any session that a game no longer plays, it asks `bxapi` to load the session. It marks the session when `bxapi` can't read it, and tries again at the next cleanup when `bxapi` doesn't answer. When a restore replaces an unreadable session, the server's log states its ID. The server deletes the session only when somebody deletes the table, and it removes the mark when `bxapi` can read the session again.

The server refuses an order that a person made for another game, with `revision_conflict`. `expected_revision` can't identify the game, because every session starts at revision 0. `tables.game_number` can: `TableStore.setGame` adds one to it each time a game starts, ends, or gives way to a restored save, so no two games of a table have the same number, and neither do two stays in its lobby. `GameState.game_number` and `TableDetail.game_number` contain it.

An order from one game is kept out of another in two places:

- **Before the browser sends it.** `giveOrder` in `apps/web/src/app/orders.ts` compares the game that the person acted in with the game that the browser shows, before every attempt. This stops an order that waits in the browser, such as a queued command or a retry. It can't stop a request that is already on its way, or one that leaves before the browser hears of the restore. [App hooks](contributing/web-client.md#app-hooks-command-pacing-and-feature-testing-appswebsrcapp) describes this check, and how open windows and held presses end.
- **When the server receives it.** The request names the game's number. `GameService.lockedOrder` compares it with the table's number under the table's lock, so nothing can replace the game between the check and the order. `GameService.checkNumber` does the same in the lobby, for a restore and for the start of a game. An answer to a question names the question instead, and the question ends with its game.

Every request that changes, starts, ends, or replaces a game needs the number, and the server answers `400 bad_request` without it. Turning `auto_resolve` on needs the number too, from the switch or from a settings file, because it can resolve the round that is on. `PATCH /api/tables/{t}` then applies the whole change under the lock, or none of it. Every other change of a table's settings is about the table, whichever game it plays.

The number is worth something only when the page ties each choice to the game that it was made in. The page of 0.28.0 doesn't: it sends the number of the newest game that it has heard of. So every order also carries `PROTOCOL_VERSION`, from `packages/shared/src/protocol/common.ts`. `checkProtocol` in `apps/server/src/protocol-version.ts` refuses any other version with `400 bad_request` before the server looks at the number, and every page so far answers that code with "Reload the page." The same file lists every route that writes in `WRITES` and every kind of frame that a client sends in `FRAMES`. Each is an `order` or has the reason that it isn't one, and a test in `apps/server/test/order-game.test.ts` fails for one that isn't listed. An `activity` frame about orders and a `stop_walk` frame have the version in `protocol`. The comment on the constant says when to raise it.

With an earlier database layout, two games of a table could have the same number, because only a restore raised it. Layout version 26 adds one to every table's number, so no request from before the upgrade has the number of a game after it.

The browser also ignores a late response from a game with a lower number than the table's.

The marks on doors that wouldn't open go back to the ones that the save was made with (see [Marks on doors](#marks-on-doors)).

The roster follows the seats by these rules:

- **A character in the restored party:** the person in the seat is the player on the roster. If the character left the roster after the save, it gets a new entry. If the seat is empty, the roster entry goes to the person who made the character, or to whoever has that person's [place in the game](#coming-back-through-a-friend) now.
- **A ready-made character that joined after the save:** it leaves the roster.
- **A stored character that joined after the save:** it stays on the roster, outside the party. Its player is the person who made it, or whoever has that person's place now. The player can bring it into the party again.

`apps/server/test/no-referee-restore.test.ts` tests each way a question ends, a failed autosave, and the roster after a restore.

### Marks on doors

The player view records the obstacles the party discovers on each door in `view.explored`. Both `door_stuck` and `door_locked` can be true. A false value leaves that obstacle unknown. When an attempt reveals a new obstacle, bxapi accepts the command and advances the revision. The door stays shut. The browser checks `door_open` before the party moves through.

In a game with no referee, the server combines these observations with marks from earlier refusals in the table's game record. It sends the result to every member in `GameState.door_marks`. A restore brings back the observations in bxapi's save and any earlier marks in `saves.door_marks_json`. Opening a door clears both marks. Unlocking a door clears its lock mark.

At a table with a referee, the browser reads the observations directly from the player view. In every game, the browser also remembers what the party heard at each door for one sitting (`apps/web/src/features/explore/lore.ts`). It forgets what the party heard when a door event or the player view shows that the door opened.

### Coming back through a friend

A person who lost their browser and has no return link can come back to one game through a friend who is in it. The visitor opens the invite link and asks to come back as a member who isn't connected. Anyone else in the game approves or declines.

Nobody can check who the visitor is, and one person can ask from a second browser and approve in the first. The server doesn't try to prevent that. It limits what an approval gives, and lets the member undo it:

- **An approval moves one place in one game to the visitor's profile.** The place is the member row, the seats, the roster entries, the game's ready-made characters, the saves the member made, their open declarations, and their seats in every save. A visitor with no profile gets a new one when they ask, with a copy of the member's name and color on approval.
- **The member's profile keeps everything else:** its sign-ins, return links, other games, characters, and adventures. The visitor gets no token for it.
- **The member takes the place back with one request and nobody's approval.** Everything moves back, including characters that the visitor gave to someone else in the meantime. Opening the invite link and joining does the same.
- **The starter's powers don't move.** `tables.created_by` stays as it is, so nobody can remove people or delete the game until the starter takes the place back. When the starter leaves for good and the next in line is a member with someone else's place, the powers go to the person who can take that place back.
- **Nobody destroys what the member made until the member answers.** Nobody can rename or delete the member's saves from before the move. A ready-made character that someone replaces or takes off the roster before the start stays stored, and it returns to the roster with the place.
- **Starting again gives the member a claim in the new game too.** The new game has the visitor in the member's place, and the member can take that place back as well. If the visitor started the new game, the starter's powers there go to the member with the place.

`apps/server/src/places.ts` moves places. The `moved_places` table, which database layout version 23 adds, has a row for each person whose place moved, with the person who has it now and the characters that the person played then. `GET /api/tables` lists the moves that a person hasn't answered in `moved`. The person either takes the place back or says that the move was right:

- **Before an answer,** the person can take the place back even after the visitor left the game. When the visitor leaves, the saves of the place go to the person, so that a restore still finds the person's seats. If the last member leaves, the server gives the place back instead of deleting the game.
- **After the person says that the move was right,** the server stops listing it. The person can still take the place back while the visitor is in the game, but characters that the visitor gave away stay where they are.

A place can move more than once. The person who had it first has precedence: when someone takes a place back, the server deletes the rows of everyone who had it later.

A move takes the table's lock, so it waits for a command or a restore that is running. A move while a [question about a restore](#restoring-by-agreement) is open has these effects:

- **The member was asked:** the visitor is asked in their place. An agreement that the member gave doesn't count for the visitor, because the server can't tell that the same person gave it.
- **The member asked the question:** the question ends as `withdrawn`, so the others can't agree to a restore in the name of someone who didn't ask for it.

A move also ends the old profile's [notices](#what-people-see-of-each-other), such as a walk or an open place in town, because they belong to the browser that opened them. The server refuses an order that the old profile sent before the move and that was still waiting for the lock.

What the member wrote stays under the earlier profile's user ID, so a whisper stays readable only to the profile it was sent to. `TableDetail.earlier_profiles` lists each earlier profile whose place is with someone else, with the profile's own name and color and the member who has the place. The web client shows that name on chat, notices, pins, and notes from before the move, so nobody's words get another person's name. The member who has the place can also erase the drawings and pins that the earlier profile made.

Both rights end when the place does. After **Take it back**, what the profile in between wrote shows a former member, because the server can't tell whether it was the same person. The same happens to the earlier profile's entries when the member who has the place leaves. The list comes from `moved_places`, so deleting a profile takes its name out of it. The list leaves out a profile that nothing in the game names.

`apps/server/test/no-referee-comeback.test.ts` tests moves, taking a place back, and approving one's own request.

### Ready-made parties

One request fills the party of a game with no referee, so a person can start play without making a character by hand. `apps/server/src/ready-made.ts` sends one `POST /v1/characters/generate-party` for all the characters, with the game's adventure, its ruleset, and the IDs of the characters who are already in the party. `bxapi` does the rest:

- It rolls the dice, and gives the new characters classes that the party lacks and names that nobody in it has.
- It makes them the level that the adventure asks for.
- It buys their equipment and memorizes their spells.
- It returns them in marching order. They go on the roster in that order, after the characters who are already there.

The kits and names in `@bxvtt/shared/creation` are for characters that a person makes in the wizard.

`readyMadeSize` decides how many characters the party has: the adventure's `min_size`, or 6 when it states none, lowered to its `max_size`. It never exceeds the 20 places on the roster. The server stores the size in `tables.ready_made_size` when the game is created and sends it as `TableDetail.ready_made_party`, so the browser never works it out.

The server makes the characters under the table's lock and sends the table once. `bxapi` stores all of them or none, so a failure leaves the party as it was. To replace characters, the server makes the new ones before it deletes the old ones.

The owner of a stored character can rename them until the adventure begins, whoever plays the character. A ready-made character has no owner, so the person who plays them can. The server renames the character in `bxapi` and in `characters`. The game copies its characters when it starts, so it refuses a new name after that.

A ready-made character belongs to its game. Its row in `characters` has the game's ID in `table_id`, a column that database layout version 18 adds, with these effects:

- It isn't in the list of the person who rolled it, doesn't count toward their limit on characters, and can't join another game.
- The server deletes it, in `bxapi` too, when it is replaced, when it leaves the roster, and when the game is deleted. A character that one of the game's saves includes leaves only the roster, so that restoring the save can bring it back. The server deletes that character with the last save that includes it, or with the game.
- It stays when the person who rolled it leaves the game or deletes their profile.

### From gathering to finished

The table's `phase` depends on its current session and party.

- **`lobby`.** The table gathers a party from the roster. A referee can return here during play or from the end screen.
- **`playing`.** The table has a game in progress.
- **`finished`.** A party with no referee won, lost or left the adventure. `GameSummary.result` is `won`, `lost` or `left`. The server records the date in `finished_at`.
- **`between`.** The table has a campaign and no active session. The party can begin or resume an adventure. The roster stays closed.

A refereed table stays in `playing` at the end screen. A table without a referee can move from `finished` back to `playing` by restoring or going on. Either kind of table can reach `between` after a visit or a fall.

The game is won in the mode `victory` and lost in the mode `game_over`, and in no other way. In the mode `left` the party left the adventure, which is neither. While anybody stands, it goes on. A member stands who is neither dead nor turned to stone.

When no player character stands but a retainer or a companion does, `GameState.last_standing` lists the members who stand. `lastStanding` in `apps/server/src/game/progress.ts` reads them from the player view. Nobody deserts then, at any table: `bxapi` keeps a deserting retainer in the party and takes their orders. The view still marks them `deserting`, so the screens ask `isDeserting` in `apps/web/src/app/deserters.ts`, which reads the party too. In town and while exploring, `promote_rejections` says whom `promote_retainer` makes a player character. In a fight `bxapi` states nothing about it, so the screens name nobody who can take over.

### What a list and an invite show

Home lists games without reading any of them from `bxapi`. With each accepted command, and whenever it loads a session, the server stores the place, the clock, the party, and the result in the game's record in `tables.game_json`. During a visit, `GET /api/tables` builds the game's `card` from that record. Between adventures it uses the stored party view and sets `card.adventure_id` to `null`. The invitation has no adventure then. Home groups a lasting party with active games even after a win. It moves to **Finished games** after a loss unless `carry_on` is `ready`. `members.last_played_at` is when the person last acted in the game, or was connected to it and not away while someone acted. What a stand-in does for them doesn't count.

Anyone who has the invite code can read `game` in the answer of `POST /api/rejoin/lookup`: the adventure's fields that a player may read before play, the names of the people, the names and classes of the living party, the phase, and what the party is doing until the game ends. The server copies each field by name.

### A person with no name

A person can create a profile with no name and play alone, and the profile's `name` is then `""`. The server refuses a request that would show them to someone else with `403 name_required`: joining a table, creating a refereed one, and replacing an invite code. Their copy of their own game leaves out `invite_code` until they choose a name.

### Starting again

`POST /api/tables/{table_id}/again` makes a new game after a finished one, with the same rules and people and an empty roster. It uses the adventure that just ended, including its name and recommended party size. Someone who is away is in the new game too. Any member may send the request, and becomes the starter of the new game. The finished game stays as it is, and `tables.next_table_id` refers to the new one. Every member of both games then receives `next_game` in the finished game's `table` message, so an open end screen can offer the new game. A second request from someone in the new game answers with that game until it's finished too. Someone who left the new game, or was removed from it, gets a game with nobody else in it, and `next_table_id` stays as it is, so nobody can put people into one game after another.

The request takes the finished game's lock. While it runs, nobody can delete that game, so an adventure that its owner removed keeps its document until the new game refers to it.

### Games that nobody uses

The server deletes a game that hasn't started, has no character on its roster, and has had nobody connected for a day. It checks at startup and every hour, and `tables.last_connected_at` is when someone was last connected.

### The test of the guarantee

`apps/server/test/no-referee-privacy.test.ts` tests the guarantee. Two members play an adventure that has a marker in every field written for the referee, and the test searches every response and message they receive. The test also lists every route of the server and every kind of message, so a new one fails the test until someone adds it to the list. The list states whether any member, only the starter, or nobody may use each route. Every route open to a member has to answer one during the test, so the search covers what each one sends.

### Adventures that belong to a person

Each person has adventures of their own for games with no referee. They add one from a file or roll a dungeon, and keep it for every later game until they remove it. The routes are under `/api/adventures`, and `apps/server/src/personal-adventures.ts` implements them. A refereed table has no access to these adventures. Its uploads and rolled dungeons belong to the table.

The `personal_adventures` table, which database layout version 17 adds, has a row for each adventure: its `bxapi` ID, its owner, whether it was added or rolled, a hash of the document, `bxapi`'s `AdventureInfo`, and the dates it was added and removed. `bxapi` stores the document. The hash identifies a file that a person adds twice, and the server then answers with the adventure they already have. The `wins_on_return` column, which database layout version 26 adds, records whether an added adventure is won only once the party is back in town. The server reads it from `GET /v1/adventures/{adventure_id}/parsed`, where `bxapi` fills in the default that depends on the document's version, and it reads the older rows once after the upgrade. A person can keep 20 adventures. On a server with a host key, adding or rolling one needs the key.

The person who adds an adventure might play it, so the server sends them only what a player may read before play:

- **An adventure:** a `PlayableAdventure`, which the server builds by copying named fields from `AdventureInfo`. It has the adventure's size, its credit, its licence, and whether it is won only in town. It never contains the dungeons, a count of levels or rooms, or any text for the referee.
- **A refused file:** a reason and the number of problems. `bxapi`'s own message names rooms and creatures, so the server drops it. When `bxapi` finds problems, the browser shows the file name and includes the count only for more than one problem. The server itself refuses a name that is empty or longer than 80 characters, a description, a hook, or a town's name or description longer than 10,000 characters, and more than 20 hooks. It names the first of these causes and its limit.
- **A rolled dungeon:** the same fields as any other adventure. `bxapi` answers a roll with the document and what the dice put in each room. The server sends the document back to `bxapi` to store and drops the rest, so nobody can read the dungeon's stocking later.

`bxapi` reviews adventures for play with no referee. `AdventureChecks` in `apps/server/src/adventure-checks.ts` stores four counts in `adventure_checks`. It discards findings because they name rooms and creatures. A browser receives a verdict and at most one count.

- When you add a file or roll a dungeon, `bxapi` reviews it as it stores it. If any count is missing or invalid, the upload succeeds without a verdict. The server stores no partial review.
- A read returns the stored verdict if one exists. If the counts are missing or come from another engine version, the server requests a review in the background. It reviews one adventure at a time.
- After a failed or incomplete background review, the server waits at least 10 minutes before another read can request a retry for that adventure and combat mode. If `bxapi` reports the adventure missing, the server waits until it restarts.

The review depends on `combat_mode`, so the server stores a result for each mode. `TableStore.newGameSettings` returns the mode that the reader's next game starts in, which comes from their default settings.

A game refers to its adventure by ID and needs the document in `bxapi` until it starts, so removing an adventure only hides it while a game refers to it. The server deletes the row and the document when the last of those games is deleted. When a person deletes their profile, the server removes their adventures in the same way, so friends who are still in a game keep its adventure.

## The game clock and its start hour

`bxapi`'s player view states the hour of the day (`hour`, 0 to 23), the rounds since the game began (`clock_rounds`), and the hour at which the game began (`start_hour`). The adventure's dawn and dusk hours stay in the adventure document that only referees receive. The server copies the start hour to these places:

- **`GameState.start_hour`:** The start hour of the table's game, or `null` when the view states no hour.
- **`GameEntry.start_hour`:** The start hour when the server wrote the feed entry, beside the entry's `clock_rounds`.
- **`SaveEntry.start_hour`:** The start hour when the save was made. Database layout version 11 adds the `saves.start_hour` column.

A client passes `start_hour` and the rounds to `formatClockReading` (or to `formatGameClock` when it already has a start hour), so every clock in the feed, the journal, the saves dialog, and the top bar reads the same moment the same way. With no start hour, the clock reads the elapsed time in its own wording, such as `8 hours in` or `At the start`, from `formatElapsed`, so it can't be read as a time of day.

A game's start hour never changes, so the server can read it into a record that lacks one. It records the start hour and the game's sessions in the table's game record when it reads the game from `bxapi`. The game's sessions are the current one and those it was restored from, linked by the saves that restored them. When the server reads a feed entry or a save of one of those sessions that has no start hour, such as one stored before the server recorded start hours, it fills in the game's. A record of another game has no known start hour, and its clock keeps reading the elapsed time.

## Browser-to-server protocol

`packages/shared/src/protocol` defines every HTTP payload and WebSocket message as a zod schema, and `@bxvtt/shared/client` wraps them in `BxvttClient` and `TableConnection`.

- **HTTP (`/api`)** returns RFC 9457 `application/problem+json` errors with stable `code` strings. [Each order](reference/http-and-websocket.md#an-order-names-its-game) needs `X-Bxvtt-Protocol: 1`. The `game_number` identifies the game or stay in the lobby. A command's `expected_revision` identifies the state within that game, and an `Idempotency-Key` identifies a retry.
- **WebSocket (`/ws`)** delivers live state pushes and lightweight signals. After opening a socket, the client authenticates with an `auth` frame (`token`, `table_id`, and optional `feed_after` and `report`) and receives a complete role-filtered `snapshot`. Subsequent state frames (`presence`, `table`, `campaign`, `game`, `declarations`, `tactical`, `annotations`, `notes`, and `rejoin_requests`) replace their respective slice wholesale, `feed` frames append one new `FeedEntry` by `seq`, and signal frames (`ping`, `notice`, `heartbeat`, `error`, and `removed`) report ephemeral events, allowing automatic recovery on reconnect or `resync`.
- **A game the server can't load.** If bxapi is unreachable, the client reconnects with backoff. For a missing or unreadable session in a game with no referee or during a campaign visit, the server sends a snapshot with `game: null` and marks the game `missing` or `unreadable`. The connection stays open for a restore or undo. Outside a visit, a refereed table with a missing game gets `game_missing` and the socket closes. The client checks the table every five seconds for a restore or return to the lobby.

Over WebSocket, the client sends `protocol: 1` with an `activity` about orders and with `stop_walk`. To stop or end [a walk](#what-people-see-of-each-other), it sends the `walk_id` from `activities`.

See [HTTP API, WebSocket, and SDK](reference/http-and-websocket.md) for the complete endpoint and message tables.

## Going on to another adventure

A start creates a bxapi session as before. The first **Go on** or **Carry on** gives the table a lasting party. With no referee the first **Go on** needs a destination. Later the party can stop between adventures. A referee always chooses the next adventure in the lobby. **Carry on** takes either kind of table to `between` with the selected characters.

Each order carries the protocol version and the game number, even between adventures. The server checks the number under the table lock. All paths below follow `/api/tables/:tableId`.

| Method | Path | Who can act |
| --- | --- | --- |
| POST | `/campaign/go-on` | The referee, or a player here who plays a living member. If nobody here plays one, anyone here may ask. |
| POST | `/campaign/visits` | The referee or a player who may ask begins a visit between adventures. |
| GET | `/campaign/carry-on` | A table member can read who can carry on after a fall. |
| POST | `/campaign/carry-on/preview`, `/campaign/carry-on` | The referee previews and confirms a selection. With no referee, any member can preview it. A member who may ask sends it with its version. |
| POST | `/campaign/undo` | The referee may undo a visit. Players without a referee can ask if the game is missing or unreadable or the visit is stuck. |
| GET | `/campaign/adventures/:adventure/journal` | Members can read the journal while the party is away from that adventure. |
| PUT | `/campaign/adventures/:adventure` | The referee adds, places or publishes an adventure. |
| PUT | `/campaign/seats/:memberId` | The referee assigns a player or a player takes an empty seat between adventures. |
| DELETE | `/campaign` | The referee returns to the roster between adventures. |
| POST | `/saves/:saveId/new-game` | A member of a game with no referee starts a separate game from a save. |
| POST | `/questions/:questionId/answers` | The asker can withdraw. Each other person here can agree or refuse. |
| POST | `/acts/:actId/retry` | Only a failed act can run again. The first visit has no step after its commit, so it never leaves a failed act. |

The server builds `CampaignState` for each reader in the table detail, the snapshot and subsequent `campaign` messages. A question and a restore cannot wait for answers at the same time. A change to the file or the losses clears every agreement. The server checks who is here again when it settles the question. Only the owner gets a private listing. The other voters see the title and who added it. On the first departure the listing becomes public to the party at arrival. On later departures the server shares it as soon as bxapi confirms the addition, even if the party never arrives. Removing the original file doesn't remove the party's copy.

The server compares the game's map with each destination's map before it asks for agreement. It hashes the settings that `bxapi` returns in the referee view and the parsed adventure. If both maps match or both games lack a map, the server asks `bxapi` to keep the adventure. The copy becomes the first closed visit. The party keeps its progress and can leave on the road. Otherwise the server asks for the party alone, with the destination's map if it has one. A party on the road can't choose that destination.

The server records the campaign ID before reading a kept adventure's map from the campaign document. It stores the hash in the game record for that session. If `bxapi` refuses to keep the adventure because of the game's history or map, the server records the cause for that session and asks for fresh agreement before taking the party alone. A restore starts a new session.

The server shares the wait after a refused sample upload across tables by file hash. For a missing adventure it uses the adventure ID. It waits for the time in `Retry-After` or one minute if the header is absent. A changed file or a direct request to go there skips the wait.

Database layout 27 gives each stretch of membership a `members.membership_id`. The server records the agreement, the game and the calls in `acts`. A unique index permits one pending or failed act per table. The server saves the game and restores a copy. It sends the departure and conversion to that copy, adds the destination, opens the visit and reads the new game. A single transaction checks the old game number, session, campaign and membership before it commits the new game, seats, feed and completed act. It records the party in `campaigns`, the visit in `campaign_visits` and both listings in `campaign_adventures`. The table, sessions and saves have columns for the campaign and visit. Tables and saves also have `apart_from` for a game that descends from a closed visit.

Before the first conversion commits, a refusal or a lost answer leaves the game intact. On startup the server cancels any unfinished first visit. The same transaction that ends the act records what the janitor must remove in `leftovers`. The janitor keeps the source of a map until it knows which campaign the conversion made. After a lost conversion reply, it reads `promoted_to` on the copy. Only a copy with no promotion needs another conversion. If the original request succeeded in the meantime, `relation: "promoted"` identifies the campaign. The janitor confirms deletion of the copy before it deletes an unused campaign. It skips sessions that a table still plays.

### Later visits

Layout 28 stores the party's seats in `campaign_seats` and the last reading between adventures in `campaigns.read_json`. The server takes the party, clock, map and history from the player view. It asks `bxapi` to preview each waiting character after a fall. A selection has its own version, which covers the ordered list of characters and what they leave behind.

A visit starts with an entry in the act. It records the next visit number, the names, clock and seats before the server asks `bxapi` to open the visit. The request carries the campaign revision. Closing a visit records the journal, door marks and session IDs under the adventure. Undo restores the seats from the entry and leaves the previous journal and marks in place.

The server records each call before it sends it. A lost answer to a close, an undo or an open blocks other orders. The next load attempts recovery once. After that a member must retry the failed act with its attempt number. The server checks the current visit in `bxapi` before it accepts a replayed open. An unanswered add keeps its short name in `campaign_adventures` until a read or a repeat with the same key settles it.

Restoring a visit replaces the game and keeps the visit number. Returning to the roster during a visit saves the game and leaves the visit open. The referee can restore that save to return to the visit. Between adventures the referee can start a new party even if `bxapi` is offline. The janitor finishes deleting the campaign when the service returns.

`games_from_saves` ties a request to its new table. The new table has its own session and seats. A game from a closed visit can play but cannot go on or carry on while the original campaign exists. When that campaign goes, the server clears `apart_from` on the games and saves that came from it.

### Marks on a map

At every table, pins and drawings belong to an adventure, dungeon and level. Layout 28 copies older marks to each adventure named by the table, its game or its saves. Each copy has its own ID. Clearing a level in one adventure leaves the other copies alone. Playing the same adventure again at the same table brings back its marks.

## Game lifecycle

1. **Home (`/` and `/join/:code`):** Users start a game with no referee from an adventure's page, go on with their games, create or join tables, or request to rejoin an existing table seat after a tunnel URL or browser change. The invite link of a game with no referee shows the game before anyone joins it. `/return` opens a return link: it takes the secret out of the address before it sends any request, keeps it in memory only, and asks for the link again after a reload.
2. **Lobby:** Players roll or attach stored characters. The referee picks or uploads an adventure, adjusts the table settings, orders the roster, and starts a new `bxapi` session (or restores an existing save).
3. **Active session.** The play shell follows `game.mode`. With a wilderness map, `set_out` takes the party from `town` to `traveling`. Entering a dungeon switches to `exploring`. `partyMovesAbout` in `@bxvtt/shared/protocol` recognises these three modes. An `encounter`, `battle` or `tactical` fight can end on a hex, so the client checks that predicate before it offers travel or rest again. The end modes are `game_over`, `victory` and `left`.
4. **Saves and lobby return:** Manual saves and automatic milestone saves (`autosave`) persist in `bxapi`. An autosave holds the game after the command that reached the milestone, except the one for a battle, which holds the game before the command. The server can't know that a command will open a battle, so while the party explores or travels, and as it enters a dungeon, it makes a save before each command and deletes it when no battle opened. The save's ID is in the `bxapi_garbage` table until then, so if the server stops before it deletes the save, the cleanup at the next start does. If that first save fails, the battle has no autosave. Each save also records the table's seats, so restoring a save creates a fresh `bxapi` session from that snapshot and puts the recorded seats back by member ID.
5. **Going on.** A choice can open a question. After agreement or a referee's order, `campaign.act` records the work in progress. A pending or failed act blocks another change. The server commits the new game or the party between adventures and sends the result to everyone. [Later visits](#later-visits) describes recovery.
6. **Return to the roster.** A referee who returns during a visit gets a save marked `lobby_return`. The open visit stays available through its saves. Before a party goes on, returning ends the game without making that save. **New party** between adventures gives up the campaign and leaves saves for separate games.

## Web client layout

```text
apps/web/src/
  ui/         design system: CSS tokens, typography, icons, accessible component kit, /kit gallery
  map/        HTML canvas dungeon renderer: tile cache, themes, lighting, annotations, ruler, keyboard cursor
  hexmap/     canvas hex map, cursor, controls and optional layers
  app/        router, API client, WebSocket store sync, permission hooks, command queue, shortcuts
  features/   screen modules: home, games, adventures, campaign, lobby, party, table, wizard, sheet, town,
              explore, travel, rest, combat, feed, journal, compendium, referee
              (combat/tactical: the battle on a grid, with its canvas board in board/)
```

`features/travel/HexStage.tsx` passes the player's chart, position and available moves to `CountryMap` in `features/referee/wilderness/RefereeMap.tsx`. With the referee lens on, `CountryMap` builds the full map from the adventure and journey and adds a private layer. Both views choose directions from the player's position and moves. Changing the lens replaces the canvas. The renderer reads its props and has no table store. `app/mapBus.ts` accepts a pick of `{ kind: 'hex', at }` for placing the party.

Feature modules read state through hooks in `@/app` and build interfaces from `@/ui`; they never instantiate WebSockets, call `fetch` directly, or compute B/X rules.
