---
title: Security and trust model
sidebar_label: Security
description: Understand who bxvtt trusts, what the server enforces and tests, rate limits and quotas, non-goals, and host hardening steps.
sidebar_position: 3
---

# Security and trust model

Publishing a bxvtt server through a tunnel makes its HTTP and WebSocket endpoints reachable by anyone who learns the public URL. Because of that, the server treats every incoming connection as untrusted and enforces authentication, role-based projection, schema validation, and rate limits on the server side.

## Trust model

bxvtt is designed for groups of friends playing together without passwords, email verification, or external OAuth providers.

- **Bearer tokens identify users:** Choosing a display name creates a user and returns a 256-bit token for that browser (`bxt_` followed by 32 random base64url-encoded bytes). Your browser stores the token in `localStorage` and sends it in the `Authorization: Bearer` header for HTTP requests and in the initial `auth` WebSocket message, so tokens never appear in URLs, server logs, or `Referer` headers. The server stores only the SHA-256 digest of each token in SQLite. Anyone holding your raw token can act as you across your tables. Each browser where you're signed in has a different token, and signing out ends only the token of the browser you sign out of.
- **A return link is a sign-in:** Anyone who has your return link is you, at every table and with every character, until you turn your links off. Nobody approves it, and bxvtt can't tell another person from you. Send the link only to yourself, and store it as you would a password. Whoever signs in with it can do everything you can: make more links, sign your browsers out, and delete your profile.
    - **What the link contains:** A 256-bit secret after `#` in the address. Browsers don't send that part when they open a link, so the secret isn't in request URLs, server logs, or `Referer` headers. The page posts it to the server, which stores only a SHA-256 hash. The browser's history can contain the whole link.
    - **How long it works:** Until you turn your links off, which ends all of them. A link works more than once. You can have 10 at a time, and making another ends the oldest.
    - **What turning links off doesn't do:** It signs no browser out. If someone already opened your link, their browser stays signed in as you until you sign out your other browsers.
    - **What to do about a leaked link:** Select **Return link** in the profile menu, and then **Sign out other browsers**. It turns your links off and signs out every other browser in one step, as `POST /api/users/me/return-links/revoke` does. An approved rejoin request ends every sign-in of yours except the new one, but it doesn't end your return links, so turn those off too.
- **You can be signed in at 20 browsers:** Signing in at another signs out the one you haven't used for the longest time. A browser with a table open counts as in use.
- **Invite codes grant player membership:** Each invite code contains 100 bits of entropy (20 Crockford Base32 characters formatted as `XXXXX-XXXXX-XXXXX-XXXXX`). At a table with a referee, only the referees receive its invite code: the server leaves `invite_code` out of every response and WebSocket message it sends to a player. Whenever a referee removes a member or selects **Replace invite link**, the server rotates the invite code so the old link stops working.
- **What keeping the code from players protects:** A player who joined with the invite link already knows the code that was current then, and can pass it on until a referee replaces it. Keeping the code from players means a player never learns a code that a referee made after the player joined, so after **Replace invite link** only the referees hold the new link. It doesn't stop a player from sharing the link they joined with. To shut out a link that has spread, replace it. A member whom a referee makes a referee receives the current code at once, and a referee who becomes a player stops receiving it, although they still know the code they saw.
- **Rejoin requests require referee confirmation:** When a returning player lacks their previous browser token (such as after a quick tunnel URL changes), they present the invite code to view only the table's name and offline members' names and colors, then request to rejoin as a specific offline member. The browser polls with a one-time 256-bit secret. Approval by a referee does nothing until the requesting browser's next poll claims it within 30 seconds; only then does the server issue a new token and retire the tokens of all the member's other browsers (retained as `token_retired` for 90 days). The member's return links keep working. Referees cannot approve rejoin requests for their personal account.
- **In a game with no referee, a friend can let someone back in:** Any member can approve a visitor who has the invite link and asks to come back as someone who isn't connected. Nobody can check who the visitor is, and a member can approve their own request from a second browser. An approval therefore gives the visitor that person's place in that one game, and never their profile, other games, characters, or sign-ins. The person whose place it was takes it back with one request that nobody has to approve.
- **Referees hold full table authority:** A referee receives the complete adventure document, referee state, secret rolls, and referee notes, and can promote or remove members, reassign seats, run any referee command, or delete the table. Promote only people you trust.
- **`BXVTT_HOST_KEY` gates new tables and adventure files only:** When set, creating a table, starting a finished game again, starting a separate game from a save, adding or rolling an adventure for games with no referee, and checking or adding an adventure file at a table each require the matching host key, which the server compares in constant time. A referee whom another referee promoted needs the key too. A referee can roll a dungeon at a table and add it without the key, because `bxapi` writes that document. If bxvtt restarts between the roll and the add, adding a dungeon that the referee has read needs the key. Joining an existing table with an invite code requires no host key. `npm run share` generates a 144-bit random host key automatically.
- **`bxapi` stays private on loopback:** The browser never communicates with `bxapi`. Only the bxvtt server calls `bxapi`, authorizing every command against the user's table role and seat before forwarding it.

## Server guarantees and verification tests

Every guarantee below is verified against a live `bxapi` instance by integration suites in `apps/server/test/` (run `npx vitest run --project server`).

| Guarantee | Server enforcement | Test coverage |
| --- | --- | --- |
| Non-members cannot discover or read a table. | Every table-scoped route verifies membership first and returns HTTP 404 to non-members; saves, annotations, roster entries, and uploads also verify `table_id` ownership. | `security.test.ts`, `tables.test.ts` |
| Players never receive referee data. | Every HTTP response and WebSocket broadcast builds a role-specific projection omitting the referee view, referee events, adventure JSON, referee notes, referee-only pins, secret rolls, and the numbers behind a monster's roll (its attack roll, total, and target number, its saving throw, and the armour class an attack on it reveals). `findRefereeData` scans player payloads across tests. | `privacy.test.ts`, `game.test.ts`, `annotations.test.ts`, `feed.test.ts`, `roll-privacy.test.ts` |
| Players at a table with a referee never receive the invite code. | The table description in every HTTP response and WebSocket message is built for the recipient's current role, and only a referee's copy has `invite_code`. A promoted member receives the code in the next `table` message and the new snapshot, and a demoted referee's later messages leave it out. | `tables.test.ts`, `security.test.ts` |
| Nobody in a game with no referee receives referee data, and every member receives the invite code. | Every member has the role `player`, database triggers refuse the `referee` role, and the server checks each response and message for referee data before it sends it. See [Games with no referee](../architecture.md#games-with-no-referee). | `no-referee-privacy.test.ts`, `no-referee-game.test.ts` |
| A person receives nothing about an adventure of their own that a player may not read before play. | The server copies named fields into each response, answers a refused file with a reason and a count, and drops the stocking of a rolled dungeon. See [Adventures that belong to a person](../architecture.md#adventures-that-belong-to-a-person). | `personal-adventures.test.ts`, `no-referee-privacy.test.ts` |
| Demoted or removed members lose access immediately. | Role lookups run per message, and role changes or member removals close affected WebSockets immediately (`4010 resync` or `4003 removed`). | `security.test.ts` |
| Players never receive a monster ID before the player view lists it. | A player names a monster or NPC adventurer by an ID from `view.encounter.groups[].members`. The server has no target check of its own: `bxapi` refuses an ID that the player view doesn't list with the same rejection whether the creature exists or not (`magic.cast.unknown_target`, `items.use.unknown_target`, or `battle.declaration.unknown_group`), so a player can't use a refusal to learn which creatures exist. The tests send a player's command, declaration, and round with an existing unlisted creature and with an ID that doesn't exist, in exploration, an open encounter, and a battle, and check that the HTTP bodies and WebSocket messages match. They also scan everything a player receives for creature IDs that the player view or a player event hadn't shown yet. | `targets.test.ts`, `refusals.test.ts` |
| The player view exposes only what the party perceives. | The server sends `bxapi`'s player view as it is and adds nothing derived from the referee view. The view states entered areas, visible features, known transitions, the room traps the party found or sprang, and the caches it emptied, and leaves out cache contents, unfound traps, unfound secret doors, lair hoards of monsters the party hasn't beaten, and every feature's `referee_notes`. A feed entry names items only from the player views before and after the command and from an `item_identified` event. | `party-knowledge.test.ts`, `feed-names.test.ts`, `lair-hoard.test.ts`, `security.test.ts` |
| Refused commands do not leak hidden traps or caches. | A player's treasure command must name a `feature:` handle or `pile`, and a player's `use_feature` must name a `feature:` handle. The server answers any other `feature_id` with `exploration.feature.unknown`, and a `use_id` that isn't a `use:` handle with `exploration.feature.use_unknown`, and doesn't call `bxapi`, because raw authored feature IDs still reach players in some events ([osrlib-python#322](https://github.com/mmacy/osrlib-python/issues/322)). `osrlib` refuses a hidden or guessed cache with the same code, and answers `remove_treasure_trap` with it whether the cache has no trap or an unfound one. | `security.test.ts`, `lair-hoard.test.ts`, `engine-229.test.ts`, `feature-uses.test.ts` |
| Players read a spell's details only for a spell the player view names. | `GET /api/tables/{t}/game/rules/spells/{spell_id}` answers a table member from the session's catalog, and `bxapi` answers `404` for a spell that the player view doesn't name in `spell_names`, as for one that doesn't exist. A non-member gets the table's `404`. | `session-spells.test.ts` |
| Players can read, place, or ping annotations only on mapped levels. | Annotation reads/writes and map pings verify that the level appears in the player's explored map, keeping referee prep marks on unvisited levels private. | `security.test.ts` |
| Users act only within their seat, caller, or referee permissions. | The server classifies commands by their entries in `bxapi`'s command catalog (`member`, `party`, `referee`, and `battle`) and refuses a command that it can't classify; players cannot supply `source`, request `referee` events, or call `resolve_battle_round` directly. | `command-senders.test.ts`, `game.test.ts`, `security.test.ts` |
| Every table that has a referee retains at least one. | Only referees modify roles, seats, settings, caller, or others' saves, and the sole remaining referee cannot step down or leave while other members remain (`last_referee`). | `tables.test.ts`, `security.test.ts` |
| All inputs pass strict schema, size, and prototype checks. | Zod schemas enforce bounds and reject unexpected keys (except passthrough `bxapi` payloads validated by `bxapi`). JSON bodies cap at 64 KiB (8 MiB for adventures), max nesting depth is 64, `__proto__` and `constructor.prototype` keys fail parsing, and WebSocket frames cap at 16 KiB. | `auth.test.ts`, `security.test.ts` |
| Display strings reject spoofing characters. | User names, table names, and save labels reject ASCII/Unicode control characters and bidirectional text overrides. | `security.test.ts` |
| Per-address and per-user rate limits throttle abuse. | Token buckets track IPv4 addresses and IPv6 `/64` prefixes alongside per-user write, post, roster offer, and wizard budgets. | `ratelimit.test.ts`, `security.test.ts` |
| A return link reveals nothing when it fails, and its secret stays out of the log. | A wrong secret, a link that was turned off, and a deleted user's link get the same `404 return_link_invalid`. The server compares hashes in constant time and limits failed attempts per IP address. Request logs never contain a token or a secret, even when someone puts one in a path. | `return-links.test.ts` |
| Responses send strict browser security headers. | Client pages send a strict `Content-Security-Policy` (`script-src 'self'`, no `eval` or inline scripts, validated `Host`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Permissions-Policy`, and `Strict-Transport-Security` behind loopback HTTPS proxies. | `web.test.ts`, `security.test.ts` |
| WebSocket handshakes enforce origin and auth timeouts. | Handshakes must match the server origin, loopback, or `BXVTT_PUBLIC_ORIGINS`, and must send a valid `auth` message within 10 seconds. | `auth.test.ts` |
| Failed starts roll back cleanly. | If session initialization fails mid-flight, bxvtt deletes the orphaned `bxapi` session; deleting a table locks that table until `bxapi` resources and SQLite rows are cleaned up. | `security.test.ts` |
| `/api/health` minimizes unauthenticated disclosure. | Anyone can check `status`, bxvtt `version`, `host_key_required`, `bxapi.reachable` and `bxapi.outdated`. Only signed-in users can read engine versions, storage counts and detailed errors. | `rejoin.test.ts` |

All SQLite queries use bound parameters, static serving is confined to `apps/web/dist`, sample adventures load only enumerated filenames in `adventures/`, and no server route fetches user-supplied URLs.

## Rate limits and quotas

The server groups IPv6 addresses by `/64` prefix. By default it counts by the address that connects to it and ignores forwarding headers. If a proxy or tunnel on the same machine passes visitors on, set [`BXVTT_TRUSTED_PROXY`](../reference/environment-variables.md) to say which header has the visitor's address:

- **`cloudflare`:** `CF-Connecting-IP`, for `cloudflared`. `npm run share` sets this value.
- **`x-forwarded-for`:** the last entry of `X-Forwarded-For`, for a proxy such as Caddy or nginx that adds the visitor's address to the header.

The server uses the header only when the connection comes from loopback (`127.0.0.1` or `::1`). Set the value that matches your proxy, because a proxy passes on other headers as the visitor sent them. Without the setting, everyone behind a proxy shares one address and its limits, and the server logs a warning at the first forwarded request.

| Limit or quota | Default |
| --- | --- |
| New users per IP address | 10 per 10 minutes |
| Invite code lookups/joins per IP address | 20 per 10 minutes |
| Unknown bearer tokens per IP address | 30 per 10 minutes |
| Failed `host_key` attempts per IP address | 10 per 10 minutes (blocks even valid keys until tokens refill) |
| Return links that don't work, per IP address (lookups and sign-ins together) | 20 per 10 minutes (a working link still opens) |
| Sign-ins with a return link per user | 20 per 10 minutes |
| Rejoin requests per IP address | 5 per 10 minutes, max 3 pending simultaneously |
| Rejoin status/cancel calls per IP address | 120 per minute |
| Reads of the rules reference without a token, per IP address | 300 per minute |
| Authenticated state-changing requests per user | 100 per 20 seconds |
| Feed posts and new annotations per user | 30 per 30 seconds |
| Character wizard checks, trade limit reads, and hit point and gold rolls per user | 60 per minute |
| Request bodies larger than 4 KB on their way to `bxapi` | 1 at a time for the whole server (the others wait) |
| Tables per user (tables they created and still referee) | 50 |
| Stored characters per user | 200 |
| Lobby roster entries per table | 20 |
| Manual saves | 100 per table, or per current visit once the party goes on. Autosaves and saves from **Return to lobby** count separately. |
| Uploaded adventures per table | 20 |
| Adventures of their own per user | 20 |
| Browsers where one user is signed in | 20 (signing in at another signs out the one unused longest) |
| Return links per user | 10 (making another ends the oldest) |
| Annotations per table / per dungeon level | 20,000 per table, 2,000 per level |
| Concurrent WebSockets per user and table | 10 |
| Unauthenticated WebSockets per IP address | 20 |
| WebSocket client frames | 40 messages per 2 seconds, 5 pings per 2 seconds, 3 resyncs per 10 seconds |
| Queued outbound WebSocket buffer | 8 MiB per socket before disconnect |

## What bxvtt does not protect against

- **Adventures that reveal hidden facts.** Conditions in an adventure can test the party's position, flags and possessions. [Review the files you offer](campaigns.md#choose-adventures-for-the-server). Friends who choose a member's adventure also trust its author.
- **Adventure files that use up the memory of the server:** An adventure file made of invalid values can make `bxapi` use gigabytes of memory before it refuses the file, about 2.4 GB for each megabyte in tests with `osrlib` 2.38.0. This is a known problem, open in [osrlib-python#979](https://github.com/mmacy/osrlib-python/issues/979). bxvtt can't recognize such a file, and the 8 MiB size limit doesn't prevent the problem. A save can do the same, but nobody can send one to bxvtt, which restores only saves that `bxapi` wrote. Two settings limit the damage:
    - **The host key:** With `BXVTT_HOST_KEY` set, only people who have the key can send an adventure file. Without it, anyone who can open the server can.
    - **A memory limit for `bxapi`:** The [container setup](containers.md#change-the-memory-limit) limits `bxapi` to 2 GB. At the limit, `bxapi` stops and starts again, and games stop until it's back. Without containers, [set a limit yourself](running-a-server.md#limit-the-memory-bxapi-uses).
- **Compromised browser tokens:** Anyone who copies `bxvtt.identity` from a shared computer or unencrypted backup can act as that user. Signing out from the profile menu makes the server stop accepting that browser's token, so sign out before you leave a shared computer. Remove compromised members from the table (or replace all of their tokens through an approved rejoin request).
- **Leaked return links:** Anyone who gets a return link, for example from a chat, a shared computer's browser history, or a copied note, can sign in as its maker. The server can't detect it. The maker can turn the links off and sign out every other browser in one step, but so can the person who has the link, and whoever acts first keeps the profile.
- **Malicious or careless referees:** Referees see all hidden state, can alter the session, and verify returning players during rejoin approval.
- **Uncooperative play within legal permissions:** The caller moves the party and distributes treasure; any member can edit shared party notes or pass items to another character.
- **Metadata side channels:** Players can observe `game.revision` incrementing after a silent referee command or gaps in `feed.seq` when others exchange whispers or secret rolls, though never the contents.
- **Details included in `osrlib` player events:** `osrlib` keeps a monster's roll, target number, armour class, and damage dice in a player's copy of an attack, and bxvtt removes them before a player sees the event ([osrlib-python#528](https://github.com/mmacy/osrlib-python/issues/528) is open). `osrlib` 2.16.0 blanks the authored IDs in a player's copy (a trap's `trap_ref`, a search's `found`, a defeat's `template_id` and `xp`, a turning's `template_id`, `column`, and `threshold`), and bxvtt makes each player's copy itself and removes the same fields, as well as a used feature's `feature_id` (`osrlib` 2.29.0). An adventure's own template can state who a disguised creature is in its `intro`. `osrlib` 2.36.0 keeps that text from players and gives them the template's `player_intro`, so the server sends the player view's `intro` as it is. In an encounter event, bxvtt still empties the `intro`, because an event that an older `osrlib` wrote has the referee's text. A server test compares the two copies of every event of a played game against the real `bxapi`.
- **Spoiler-laden cache descriptions in custom adventures:** The player view shows a treasure cache's authored `description` once the cache is in sight, before anyone opens it and after it's emptied. A description that lists the contents or describes an unfound trap reaches every player, so authors should write each one as what the party sees from outside the container.
- **Host-machine and tunnel-provider visibility:** Local operators can read `.data/bxvtt.db`, and Cloudflare terminates TLS at its edge for quick and named tunnels.
- **Binding `BXVTT_HOST` directly to a public interface:** Proxy header trust and transport assumptions expect `BXVTT_HOST=127.0.0.1` behind a local tunnel or reverse proxy.

## Host hardening checklist

1. Build production bundles with `npm run build`.
2. Require a strong host key (`export BXVTT_HOST_KEY="$(openssl rand -base64 24)"`, or let `npm run share` generate one). Give it only to people you trust to add adventure files.
3. Keep `BXVTT_HOST=127.0.0.1` and never expose the bxvtt port directly via router port forwarding.
4. [Limit the memory of `bxapi`](running-a-server.md#limit-the-memory-bxapi-uses). The container setup does this for you.
5. Keep `bxapi` bound to `127.0.0.1` and never publish `bxapi` through a tunnel. If `bxapi` uses API keys, store `BXAPI_KEY` outside version-controlled files.
6. Set `BXVTT_PUBLIC_ORIGINS` strictly to your tunnel's HTTPS origin (`npm run share` sets this automatically).
7. On a named Cloudflare tunnel, enable **Always Use HTTPS** and consider gating access with **Cloudflare Access**.
8. Share invite links over private channels; rotate the link (**Replace invite link**) if exposed, and remove former members.
9. Back up `.data/bxvtt.db` and the database of `bxapi` together into a `0700`-restricted directory.
10. Run `npm audit` and update dependencies regularly before hosting public sessions.
11. Monitor JSON server logs for unexpected `401`, `403`, or `429` spikes (request logs record method, query-stripped path, status, user ID, and client IP, never tokens, invite codes, return link secrets, or bodies).

The [container setup](containers.md) differs in two ways. bxvtt listens on every address of the server, so the firewall rule in its install steps limits port 8660 to your local network. bxapi listens on the server's loopback address and requires a key, which the install script generates.
