---
title: Run and maintain a server
sidebar_label: Run and maintain
description: Run bxapi and bxvtt in production, back up and restore SQLite databases, configure named Cloudflare tunnels, manage storage, and troubleshoot issues.
sidebar_position: 1
---

# Run and maintain a server

A hosted bxvtt deployment runs two processes on the same machine:

- **`bxapi`** enforces the B/X rules, rolls dice, and stores characters, adventures, sessions, and saves in its local SQLite database (`127.0.0.1:8640` by default).
- **`bxvtt`** serves the pre-compressed web client (Brotli and gzip), authenticates browser tokens, stores table state in its SQLite database, and coordinates real-time WebSocket updates (`127.0.0.1:8660` by default).

Players install nothing and connect only to bxvtt, in a browser on a computer or a phone.

For automatic updates, see [Run bxvtt in containers](containers.md).

## Start and stop the servers

1. Start `bxapi` first from its checkout directory:

   ```sh
   BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 uv run bxapi
   ```

   Keep `bxapi` bound to `127.0.0.1`. If you configure API keys on `bxapi` instead of anonymous mode, issue a `referee` key and pass it to bxvtt via `BXAPI_KEY`.

2. In a second terminal, inside your `bxvtt` directory, build and start the server:

   ```sh
   npm run build
   npm start
   ```

3. Verify that bxvtt can reach `bxapi`:

   ```sh
   curl -s http://127.0.0.1:8660/api/health
   ```

   A healthy server returns HTTP 200 with `"status":"ok"` and `"reachable":true`. If `bxapi` is offline, `/api/health` returns HTTP 503.

To shut down cleanly, press `Ctrl+C` (`SIGINT`) or send `SIGTERM` to bxvtt first, and then stop `bxapi`. On shutdown, bxvtt closes active WebSockets with code `1001`, flushes its SQLite WAL journal, and exits within 10 seconds. Restarting loses nothing except active socket connections, which browsers re-establish automatically.

See [Environment variables and limits](../reference/environment-variables.md) for every server configuration variable.

## Database files, backups, and restores

Each server maintains a separate SQLite database:

| Process | Default file path | Environment variable | Stored data |
| --- | --- | --- | --- |
| `bxvtt` | `.data/bxvtt.db` (bxvtt creates the directory with mode `0700`) | `BXVTT_DATA_DIR` | Users, hashes of tokens and return links, tables, roles, seats, chat feed, notes, map annotations, and pending battle declarations. |
| `bxapi` | `bxapi.db` (in the directory where `bxapi` starts) | `BXAPI_DATABASE` | Characters, uploaded adventures, campaigns, active sessions and saved games. |

Back up and restore both databases together. bxvtt stores the IDs that connect its tables to campaigns, games, saves, characters and adventures in bxapi. A mismatched pair can cost a table its party. [Move both databases together](campaigns.md#move-the-service-to-another-server) to preserve those IDs. The examples use the default paths. If you set `BXVTT_DATA_DIR` or `BXAPI_DATABASE`, use your own paths in the backup and restore commands. After you [convert layout 5](#convert-layout-5), use `bxapi-layout-6.db`.

### Back up databases

Between games, stop bxvtt and then bxapi before you back up the pair for an upgrade. For a routine backup, you can leave both running if nobody changes anything at the table during either copy. From the bxvtt checkout, use `sqlite3` to take a snapshot of each database. These commands assume the bxapi checkout sits beside bxvtt.

```sh
backup=$(mktemp -d "$HOME/bxvtt-backup.XXXXXXXX") &&
echo "$backup" &&
sqlite3 -readonly .data/bxvtt.db ".backup '$backup/bxvtt.db'" &&
sqlite3 -readonly ../bxapi/bxapi.db ".backup '$backup/bxapi.db'"
```

Check that both commands succeed. If you don't have `sqlite3`, stop both servers and copy the two database files with any `-wal` and `-shm` files beside them. Keep backups private. Anyone with `bxvtt.db` can read chat messages, whispers and notes.

### Restore from backup

1. Stop `bxvtt`, then stop `bxapi`.
2. Move the current databases and any `-wal` and `-shm` files aside. Keep each set together.
3. Copy the two snapshots back to their original paths. If you copied the files directly, restore any SQLite logs from that same backup too.
4. Start `bxapi`, then start `bxvtt`.
5. Open [http://127.0.0.1:8660](http://127.0.0.1:8660), open your table, and check **Saves** to confirm the expected session state is intact.

## Use a permanent address with a named tunnel

`npm run share` creates a quick tunnel whose `https://*.trycloudflare.com` URL changes every run (see [Play over the internet](../getting-started/share-online.md)). If you own a domain on Cloudflare, you can configure a [named Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) so your URL stays constant and nobody has to sign in again between sessions:

1. Create a named tunnel in Cloudflare pointing a hostname such as `https://table.example.com` to `http://127.0.0.1:8660`, and enable **Always Use HTTPS** (plus Cloudflare Access if you want pre-authentication at the edge).
2. Generate a permanent host key with `openssl rand -base64 24`.
3. Start bxvtt on `127.0.0.1` with `BXVTT_HOST_KEY`, `BXVTT_PUBLIC_ORIGINS` set to your HTTPS origin, and `BXVTT_TRUSTED_PROXY=cloudflare`. The last one makes the server count its [limits on attempts](security.md) by each visitor's address. Without it, all visitors share one address, and one person's failed attempts block everyone:

   ```sh
   BXVTT_HOST_KEY="your-secret-host-key" BXVTT_PUBLIC_ORIGINS="https://table.example.com" \
     BXVTT_TRUSTED_PROXY=cloudflare npm start
   ```

4. Run your `cloudflared tunnel run <tunnel-name>` process alongside `bxapi` and `bxvtt`.

With a fixed hostname, both you and your players can sign in directly at `https://table.example.com` and retain your browser tokens across every session.

## Manage bxapi storage quotas

All tables on your server share one bxapi client and its 1 GiB quota (`BXAPI_MAX_CLIENT_BYTES=1073741824`). bxapi counts ability rolls, characters, sessions, saves, uploaded adventures and maps with their info, campaigns with their info and links, and the responses it stores for 24 hours to answer retries. [Going on to another adventure](campaigns.md#what-going-on-costs-the-host) can need room for a temporary save and session as well as the next game. Allow disk space for one extra document per client, SQLite tables and indexes, and backups.

bxvtt runs an automatic cleanup job at startup and every hour to delete `bxapi` sessions from ended games or replaced saves, plus resources from deleted tables and deleted characters. It keeps a session that `bxapi` can't read, such as after an engine update, until somebody deletes its table. When people restore a save of such a game, the server's log states the session's ID and its table. When storage passes 80% of `max_bytes`, bxvtt logs a warning every 10 minutes (authenticated callers can also inspect `bxapi.meta.storage` via `GET /api/health`).

At the limit, bxapi refuses new documents and commands. bxvtt returns HTTP 507 `bxapi_storage_full`. Generating a party or opening a campaign run can reach the limit partway through, so bxapi can refuse the whole request even when some space remains. Free space by deleting finished tables or unneeded manual saves inside bxvtt, or restart `bxapi` with a higher `BXAPI_MAX_CLIENT_BYTES` (or `BXAPI_MAX_CLIENT_BYTES=0` to disable the cap).

## Turn off the bxapi request limit

By default, `bxapi` answers 600 requests per minute from each client and refuses the rest. bxvtt is one client for every game on your server, and a party that walks without stopping can use the whole limit by itself. Set `BXAPI_RATE_LIMIT_PER_MINUTE=0` when you start `bxapi`, as the commands on this page do. If you use the [containers](containers.md), you have nothing to do, because the `bxvtt-bxapi` image sets it.

## Limit the memory bxapi uses

An adventure file made of invalid values can make `bxapi` use gigabytes of memory before it refuses the file, about 2.4 GB for each megabyte in tests with `osrlib` 2.38.0. bxvtt accepts files up to 8 MiB, so one file can use all the memory of the computer. The problem is known and open in [osrlib-python#979](https://github.com/mmacy/osrlib-python/issues/979).

- **Set `BXVTT_HOST_KEY`:** Only people who have the key can then send an adventure file, at a table or for a game with no referee. `npm run share` sets a key by itself.
- **Limit the memory of `bxapi`:** The [container setup](containers.md#change-the-memory-limit) limits it to 2 GB and restarts it when it reaches the limit. On Linux with systemd, you can start `bxapi` from its checkout with the same limit:

  ```sh
  BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 systemd-run --user --scope -p MemoryMax=2G -p MemorySwapMax=0 uv run bxapi
  ```

  When `bxapi` reaches the limit, the kernel stops it. Start it again with the same command.

## Update bxapi and bxvtt

**Back up both databases before you start the new server.** A source install makes no automatic backup. From bxvtt 0.30.0 or 0.31.0, you can use both databases as they are. Check [storage for parties that go on](campaigns.md#what-going-on-costs-the-host) before play.

From 0.29.0, bxvtt upgrades `bxvtt.db` in place from layout 26 through 27 to 28. It adds tables for campaigns and copies pins and drawings to each adventure the table, its current game or its saves identify. [Going back to 0.29.0](#go-back-to-bxvtt-0290) requires the backup.

bxvtt uses bxapi 0.29.0 and osrlib 4.3.0. If you already run that version, use your existing bxapi checkout, settings and layout 6 file. Skip the bxapi commands in step 4 and the conversion in step 5. If you use Podman, follow the [container instructions](containers.md#update-from-bxvtt-0300).

1. Stop bxvtt, then stop every bxapi process that uses the database.
2. [Back up both databases](#back-up-databases). Use the filename you pass to bxapi, often `bxapi-layout-5.db` on bxvtt 0.28.0. Allow space for the backup. Converting layout 5 also needs space for a second copy of the bxapi database.
3. If bxapi 0.24.0 wrote the file, [convert it to layout 5](#convert-the-database-of-bxapi-0240) before you install bxapi 0.29.0.
4. Update bxvtt and install the bxapi release in `.bxapi-version`. Start in the bxvtt checkout with bxapi beside it.

   ```sh
   git switch main
   git pull --ff-only
   npm install
   npm run build
   cd ../bxapi
   git fetch --tags origin
   git checkout "$(cat ../bxvtt/.bxapi-version)"
   uv sync --locked
   ```

5. If you have layout 5, [convert it to layout 6](#convert-layout-5). For bxapi 0.26.0, 0.27.0 or 0.28.0, use the same file without conversion. To go back to bxapi 0.26.0, restore the backup. That version can't read schema 7 saves.
6. Start bxapi with the file you chose, then start bxvtt. [Check the server](#start-and-stop-the-servers) and open your games.
7. Ask everyone to reload every bxvtt page they had open during the update.

### Go back to bxvtt 0.29.0

**You lose all play and table changes since the backup.** bxvtt 0.29.0 refuses a database newer than layout 26. Changing the checkout alone leaves the newer database in place.

1. Follow steps 1 through 3 of [Restore from backup](#restore-from-backup) with the pair you saved on 0.29.0. Leave both servers stopped.
2. In the bxvtt checkout, run `git checkout v0.29.0`, `npm ci` and `npm run build`.
3. Start bxapi 0.28.0 with your previous settings and the restored layout 6 file. Run `npm start` in the bxvtt checkout. Check your games and saves.

### Convert layout 5

Run these commands in the bxapi checkout. Replace `bxapi-layout-5.db` with the file your previous server used, such as `bxapi.db` on a fresh install of 0.25.1.

```sh
uv run bxapi convert-database bxapi-layout-5.db bxapi-layout-6.db
```

The command leaves the old file unchanged and prints the number of rows it copies. Games, saves, characters and adventures keep their IDs. If osrlib refuses a document, bxapi prints its ID and still copies it. Check those games before people play. If conversion fails, fix the reported error and retry before starting either server.

Set `BXAPI_DATABASE` at every start and back up the new file with `bxvtt.db`. For a local server without keys, use this command.

```sh
BXAPI_DATABASE=bxapi-layout-6.db BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 uv run bxapi
```

### Go back to bxvtt 0.28.0

You lose changes at the tables since the backup and everything played on layout 6. bxapi 0.25.1 can't import saves that bxapi 0.29.0 writes.

1. Stop bxvtt, then bxapi. Keep the layout 6 file and its SQLite logs together.
2. Restore only `bxvtt.db` from the backup you took before updating. Move its `-wal` and `-shm` files aside before copying. Leave the original layout 5 file and its logs in place.
3. In the bxapi checkout, run `git checkout v0.25.1`. Start bxapi with your previous settings and the original database, for example `BXAPI_DATABASE=bxapi-layout-5.db BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 uv run bxapi`.
4. In the bxvtt checkout, run `git checkout v0.28.0`, `npm install`, `npm run build` and `npm start`.

If you play on layout 5 again, choose a fresh output name such as `bxapi-layout-6-retry.db` when you [update](#update-bxapi-and-bxvtt). The command leaves an existing layout 6 file unchanged. Use the new name for startup and backups too.

### Convert the database of bxapi 0.24.0

Only bxapi 0.25.1 can make the intermediate file. Run these commands in the bxapi checkout with both servers stopped.

```sh
git fetch --tags origin
git checkout v0.25.1
uv run bxapi convert-database bxapi.db bxapi-layout-5.db
```

Check the conversion output before you [continue the update](#update-bxapi-and-bxvtt) at step 4. Keep `bxapi.db` and the matching backup of `bxvtt.db`.

### Go back to bxvtt 0.25.0

If you started with bxapi 0.24.0, follow the [rollback steps for that release](https://github.com/mmacy/bxvtt/blob/v0.28.0/docs/hosting/running-a-server.md#go-back-to-bxvtt-0250) with the backup you took before either conversion.

## Troubleshoot common issues

### "The rules engine isn't running"

bxvtt is running, but it cannot reach `bxapi` at `BXAPI_URL` (`http://127.0.0.1:8640` by default). Start `bxapi` (or pass the matching `BXAPI_URL` to bxvtt) and select **Check again** in the browser.

### "The game service is out of date"

bxvtt can reach bxapi. Check the startup log for the installed and required versions of bxapi and osrlib. With containers, [check whether the conversion failed](containers.md#if-the-backup-or-the-conversion-fails). With a source checkout, [update bxapi and bxvtt](#update-bxapi-and-bxvtt). After you restart both servers, check the bxvtt startup log for `"api":"0.29.0"` (bxapi) and `"engine":"4.3.0"` (osrlib).

### `EADDRINUSE: address already in use 127.0.0.1:8660`

Another process (usually a previous bxvtt instance) is already listening on port 8660. Find its process ID:

```sh
lsof -iTCP:8660 -sTCP:LISTEN
```

On Windows, run `netstat -ano | findstr :8660` instead. Stop that process, or choose another port with `BXVTT_PORT=8661 npm start`.

### A player cannot connect or stays stuck reconnecting

Check these causes in order:

1. **The player clicked a `127.0.0.1` link directly:** Loopback URLs work only on the host computer. Replace `http://127.0.0.1:8660` in the copied `/join/<code>` link with your public `https://...` URL and send that link to the player (works for both first-time and returning players).
2. **The tunnel stopped:** If Cloudflare returns a tunnel error page, restart `npm run share` and share the new URL.
3. **Invalid or rate-limited invite code:** Confirm the code, or make a new link with **Replace invite link** in the lobby, or **Replace link** on the party page of a game with no referee. Each IP address is limited to 20 invite attempts every 10 minutes.
4. **"Reconnecting" on a custom tunnel:** WebSocket handshakes verify the `Origin` header. When running your own tunnel instead of `npm run share`, set `BXVTT_PUBLIC_ORIGINS` to your public `https://...` origin and restart bxvtt.

### Host key rejected (`That host key isn't right`)

Copy the exact key printed by `npm run share` (or your `BXVTT_HOST_KEY` value) without leading or trailing spaces. After 10 failed host-key attempts from one IP address within 10 minutes, the server blocks everything that needs the key, such as creating a table, from that address for 10 minutes even if you enter the valid key.

### `npm run share` cannot find `cloudflared`

`npm install` downloads `cloudflared` automatically unless you passed `--ignore-scripts` or installed offline. If missing, `npm run share` attempts a one-time download on startup; if your network blocks that download, install `cloudflared` on your `PATH` (for example, `brew install cloudflared` on macOS).
