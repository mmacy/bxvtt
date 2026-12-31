---
title: Host a party across adventures
description: Plan storage, check saves after an update and move tables or a single bxapi campaign to another server.
sidebar_position: 2.5
---

# Host a party across adventures

When a table takes its party into another adventure, bxapi stores a campaign for that party. bxvtt records which table plays it and which saves bring it back. **Back up and restore both databases together.** Restoring only one can leave a table without its party.

## What going on costs the host

Allow room for **one extra save and one extra session** while a party leaves a game in progress, as well as space for the campaign and the next game. bxvtt saves the game, restores a copy and gives the order to leave on the copy. If bxapi refuses the copy for lack of space, the table still has its original game. If the party leaves but the next adventure won't open, the table can be between adventures.

The restored copy starts at revision 0 with the game's events. When that copy closes the visit, bxapi records its ID as the session that closed it. Cleanup removes the temporary save and copy. The temporary save never appears in **Saves**. Players who want a separate game from the moment they left need to make a save themselves. To preserve the whole table at departure, back up both databases before the party leaves.

All tables share [one bxapi storage limit](running-a-server.md#manage-bxapi-storage-quotas). Even after cleanup, bxapi counts the responses it stores for retrying requests for 24 hours. A departure can leave too little room for the next command. Check `storage.used_bytes` and `storage.max_bytes` in `GET /v1/meta` as the client bxvtt uses. If you have disk space, raise `BXAPI_MAX_CLIENT_BYTES` and restart bxapi. With Podman, [change the bxapi unit's settings](containers.md#change-settings-and-keys).

### If cleanup can't identify a copy

When a save or restore gets no answer, bxvtt retries for up to 23 hours from the first send. Look for `bxapi may still have a save or restored session` in the bxvtt log. The entry includes `table`, the original `session`, `path`, `firstSend` and `possible`. The original session ID **isn't the ID to delete**.

1. Back up both databases. Use the same bxapi client as bxvtt. Check `possible` in the log.
2. For `save`, list `GET /v1/saves?session_id={session}` with the original session ID. This list also includes the table's saves. For `session`, page through `GET /v1/sessions`. There's no filter for the session a copy came from.
3. Compare creation times and adventure names with the logged request. Check IDs against the table's saves and active sessions in bxvtt. Time alone can't identify a copy. If you're unsure, leave it in place. It only costs storage.
4. For a confirmed unused copy, send `DELETE /v1/saves/{save_id}` or `DELETE /v1/sessions/{session_id}` with the copy's ID. bxapi returns `204`.

## Replay a save

After a bxapi update, replay a save to check whether the same orders produce the same result. Replay leaves the save and the live game alone.

To check every save, run `scripts/replay-saves.sh` from the bxvtt directory with the server's `BXAPI_URL`, `BXAPI_KEY` (if you use one) and `BXVTT_DATA_DIR` (default `.data`).

```sh
scripts/replay-saves.sh
```

The script prints nothing for a match. For each other result, it prints the table name, save ID and outcome (`differs` or `stopped`), separated by tabs. If the save has no entry in `bxvtt.db`, the table name is `Unknown table`. The script writes errors to standard error and exits with status 1 if a request fails.

For one save, send `POST /v1/saves/{save_id}/replay` with no body to bxapi as a referee. Check `outcome` in the response.

| Outcome   | What happened                                                                             |
| --------- | ----------------------------------------------------------------------------------------- |
| `matches` | All commands ran and the resulting game state matches the save.                           |
| `differs` | All commands ran but the state differs. Check `differences` for up to 100 paths.          |
| `stopped` | The engine couldn't start from the recorded opening or refused a command. Check `detail`. |

All three return HTTP 200. A save that differs or stops can still restore. Restore loads the saved state. Replay applies the current engine to the commands from the opening. Compare `recorded_engine_version` with `engine_version` and check `commands` for the length of the log. `events_match` compares events separately. It's `null` if the save has no events or replay stopped.

When you replay a game from bxapi 0.28.0, meals in town, thrown weapons and reaction rolls can change the outcome. Restore the save to continue from the recorded state.

An older save without an opening returns `409 replay_unavailable`. A busy server or a log over the replay limits also returns 409. See [bxapi's replay limits](https://github.com/mmacy/bxapi/blob/v0.29.0/docs/spec.md#replay). Keep the results private. Adding `?include=view` includes the referee's view unless replay stops.

## Move the service to another server

To move playable bxvtt tables, move the whole service. The IDs stay the same.

1. Stop bxvtt, then bxapi. Make one backup of both databases. Follow the steps for [a source install](running-a-server.md#back-up-databases) or [containers](containers.md#before-the-update).
2. Copy the pair to the new host. If you copied the files directly, include their SQLite logs. Use the same bxapi client name and point each service at its copy.
3. Start bxapi, then bxvtt. Open a table and check the party, its adventures and **Saves** before anyone plays.

## Move one campaign between bxapi servers

This procedure gives you a campaign you can play through bxapi. **No bxvtt table can open the imported campaign.** bxvtt has no table import. Members, seats, the story, journals, door marks, pins, who plays each waiting character, adventure IDs and the table's list of saves stay in the old bxvtt database.

Use a referee key on each bxapi server. Keep both documents private. The campaign includes the adventures' full text and the party's true position. Pause play while you make the copies. A bxapi _run_ is one visit to an adventure.

1. On the old server, read `GET /v1/campaigns/{id}`. If `open_run` is present, save the current session with `POST /v1/sessions/{session_id}/saves`. Use the session the table plays, which can change after a restore. Download `GET /v1/saves/{save_id}/document`. Between adventures there's no session to save.
2. Download `GET /v1/campaigns/{id}/document`. During a visit this document describes the party before the visit began.
3. On the new server, send the whole campaign document as the body of `POST /v1/campaigns/import`. Use the returned `id` in requests. The internal `document_id` stays the same. Each adventure has `adventure_id: null` and `published: false`. Players can return to adventures they've opened. A referee must publish the others for players to open them. Stop here if the party is between adventures.
4. Send the save document to `POST /v1/saves/import`. Restore the returned save with `POST /v1/saves/{save_id}/restore`. Record the new session's `id`.
5. Send `PUT /v1/campaigns/{id}/runs/{run}/session` with `{"session_id": "<restored session ID>"}`. Use the new campaign ID and its `open_run.number`. Until you attach the session, closing the run with it fails with `other_session`.
6. Check the returned session's `campaign` for the new ID and run number. Save that session again. The imported save stays unlinked and `open_run.session_id` stays `null` even after attachment.

See [Moving a campaign between servers](https://github.com/mmacy/bxapi/blob/v0.29.0/docs/spec.md#moving-a-campaign-between-servers) in the bxapi specification.

## Choose adventures for the server

Treat files in [`BXVTT_ADVENTURES_DIR`](../adventures/included-adventures.md#offer-custom-adventures-to-everyone-on-a-server) as trusted content. Every table can choose them when they fit the party's map. An author can test party members, items, shared flags and position. The resulting text can reveal a curse or a lost party's true hex. Review files before you offer them to everyone. In a game with no referee, friends also decide together whether to play [a member's adventure](../adventures/shared-adventures.md#who-can-choose-an-adventure).
