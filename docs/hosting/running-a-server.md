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

This page covers running both from source checkouts. To run them as containers that update themselves from each release, see [Run bxvtt in containers](containers.md).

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
| `bxvtt` | `.data/bxvtt.db` (created with mode `0700`) | `BXVTT_DATA_DIR` | Users, hashes of tokens and return links, tables, roles, seats, chat feed, notes, map annotations, and pending battle declarations. |
| `bxapi` | `bxapi.db` (in the directory where `bxapi` starts) | `BXAPI_DATABASE` | Characters, uploaded adventures, active sessions, and saved games. |

Because rows in `bxvtt.db` reference session, save, character, and adventure IDs in `bxapi.db`, always back up and restore both databases as a matched pair. If you set `BXAPI_DATABASE`, use that file in place of `bxapi.db` on this page. After you [convert the database of `bxapi` 0.24.0](#convert-the-database-of-bxapi-0240), that's `bxapi-layout-5.db`.

### Back up databases

Take backups while no one is actively submitting commands at the table (for example, at a break or at the end of a session) so both databases reflect the exact same game revision. `sqlite3`'s `.backup` command writes a self-contained snapshot of each database without stopping `npm run share` or dropping your Cloudflare quick tunnel (assuming `bxapi` is cloned alongside `bxvtt`):

```sh
mkdir -p ~/bxvtt-backup && chmod 700 ~/bxvtt-backup
sqlite3 .data/bxvtt.db ".backup $HOME/bxvtt-backup/bxvtt.db"
sqlite3 ../bxapi/bxapi.db ".backup $HOME/bxvtt-backup/bxapi.db"
```

If `sqlite3` is not installed, wait until the session is over, stop `bxvtt` first and then `bxapi` (clean shutdown checkpoints and removes the `-wal` and `-shm` files automatically), and copy `.data/bxvtt.db` and `../bxapi/bxapi.db`. Store backups in a private directory because `bxvtt.db` contains all chat messages, whispers, and notes in plain text.

### Restore from backup

1. Stop `bxvtt`, then stop `bxapi`.
2. Remove any destination `-wal` or `-shm` files (`bxvtt.db-wal`, `bxvtt.db-shm`, `bxapi.db-wal`, and `bxapi.db-shm`) if an unclean crash left them behind, so SQLite cannot replay stale frames over your backup.
3. Copy your backed-up `bxvtt.db` to `.data/bxvtt.db` and `bxapi.db` to `../bxapi/bxapi.db`.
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

By default, `bxapi` limits each API client to 1 GiB of stored documents (`BXAPI_MAX_CLIENT_BYTES=1073741824`). Because bxvtt connects to `bxapi` as a single client, all tables on your server share that quota across active sessions, manual saves, the 10 autosaves per table, characters, uploaded adventures, and 24-hour idempotency records.

bxvtt runs an automatic cleanup job at startup and every hour to delete `bxapi` sessions from ended games or replaced saves, plus resources from deleted tables and deleted characters. It keeps a session that `bxapi` can't read, such as after an engine update, until somebody deletes its table. When people restore a save of such a game, the server's log states the session's ID and its table. When storage passes 80% of `max_bytes`, bxvtt logs a warning every 10 minutes (authenticated callers can also inspect `bxapi.meta.storage` via `GET /api/health`).

If storage reaches 100%, `bxapi` rejects writes and bxvtt returns HTTP 507 `bxapi_storage_full`. Free space by deleting finished tables or unneeded manual saves inside bxvtt, or restart `bxapi` with a higher `BXAPI_MAX_CLIENT_BYTES` (or `BXAPI_MAX_CLIENT_BYTES=0` to disable the cap).

## Turn off the bxapi request limit

By default, `bxapi` answers 600 requests per minute from each client and refuses the rest. bxvtt is one client for every game on your server, and a party that walks without stopping can use the whole limit by itself. Set `BXAPI_RATE_LIMIT_PER_MINUTE=0` when you start `bxapi`, as the commands on this page do. If you use the [containers](containers.md), you have nothing to do, because the `bxvtt-bxapi` image sets it.

## Limit the memory bxapi uses

An adventure file made of invalid values can make `bxapi` use gigabytes of memory before it refuses the file, about 2.4 GB for each megabyte of the file. bxvtt accepts files up to 8 MB, so one file can use all the memory of the computer. The problem is known and open in [osrlib-python#979](https://github.com/mmacy/osrlib-python/issues/979), and no version of `bxapi` fixes it.

- **Set `BXVTT_HOST_KEY`:** Only people who have the key can then send an adventure file, at a table or for a game with no referee. `npm run share` sets a key by itself.
- **Limit the memory of `bxapi`:** The [container setup](containers.md#change-the-memory-limit) limits it to 2 GB and restarts it when it reaches the limit. On Linux with systemd, you can start `bxapi` from its checkout with the same limit:

  ```sh
  BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 systemd-run --user --scope -p MemoryMax=2G -p MemorySwapMax=0 uv run bxapi
  ```

  When `bxapi` reaches the limit, the kernel stops it. Start it again with the same command.

## Update bxapi and bxvtt

If your `bxapi` is 0.24.0, the update converts its database into a new file. Before you start, make sure that there is free space for about twice the size of `bxapi.db`, once for the backup and once for the new file, and for a copy of `bxvtt.db`.

1. [Back up both databases](#back-up-databases).
2. Stop `bxvtt`, then stop `bxapi`.
3. From your `bxvtt` directory, update `bxapi`:

   ```sh
   cd ../bxapi
   git pull
   ```

   The next `uv run bxapi` synchronizes any updated Python dependencies.

4. Update and rebuild `bxvtt`:

   ```sh
   cd ../bxvtt
   git pull
   npm install
   npm run build
   ```

5. If your `bxapi` was 0.24.0, [convert its database](#convert-the-database-of-bxapi-0240), which also changes the command that starts `bxapi`.
6. Start `bxapi`, then start `bxvtt`, and open your games.

This version of bxvtt needs `bxapi` 0.25.0 or later, built on `osrlib` 2.38.0 or later, so update `bxapi` before you start the new bxvtt. bxvtt checks both versions when it starts, every 10 minutes, and on every health request. With an older `bxapi` or engine, bxvtt logs an error, and it serves no game and rolls no ability scores until you update `bxapi`. See ["The game service is out of date"](#the-game-service-is-out-of-date).

When it starts, bxvtt upgrades the layout of an older `bxvtt.db` by itself, and refuses to open a database with a newer layout than it knows. Keep the backup from before the update until you don't want to [go back](#go-back-to-bxvtt-0250).

### Convert the database of bxapi 0.24.0

`bxapi` 0.25 can't open a database that 0.24.0 wrote. Its command `convert-database`, which `bxapi` 0.25.1 added, writes the contents to a new file, with every game, save, character, and adventure under the same ID. The [containers](containers.md#the-update-to-bxapi-025) run it by themselves.

Do this while both servers are stopped:

1. In the `bxapi` directory, convert the database:

   ```sh
   uv run bxapi convert-database bxapi.db bxapi-layout-5.db
   ```

   The command doesn't change `bxapi.db`. It prints how much it converted, and a line for each game, save, character, or adventure that the new rules engine can't use. Only an adventure that it can't parse is missing from the new file.

2. From now on, start `bxapi` with `BXAPI_DATABASE=bxapi-layout-5.db`, in addition to the settings that you use. Without it, `bxapi` finds `bxapi.db` and refuses to start:

   ```sh
   BXAPI_DATABASE=bxapi-layout-5.db BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 uv run bxapi
   ```

3. Change your own backup steps to copy `bxapi-layout-5.db`.

When your games open and you don't want to go back, you can delete `bxapi.db`.

### Go back to bxvtt 0.25.0

`bxapi.db` still holds every game as it was before the conversion. You lose what people did since then, in the games and at the tables.

1. Stop `bxvtt`, then stop `bxapi`.
2. Restore `bxvtt.db` from the backup you made before the update, as [Restore from backup](#restore-from-backup) describes. bxvtt 0.25.0 can't open the file of a later version.
3. In the `bxapi` directory, run `git checkout v0.24.0`, and start `bxapi` without `BXAPI_DATABASE`, so it uses `bxapi.db`.
4. In the `bxvtt` directory, install and build the earlier version, and start it:

   ```sh
   git checkout v0.25.0
   npm install
   npm run build
   npm start
   ```

To update again later, run `git checkout main` in both directories, and then follow [Update bxapi and bxvtt](#update-bxapi-and-bxvtt). When `bxapi-layout-5.db` exists, `convert-database` leaves it as it is, so give the new file another name to convert what people played on 0.24.0.

## Troubleshoot common issues

### "The rules engine isn't running"

bxvtt is running, but it cannot reach `bxapi` at `BXAPI_URL` (`http://127.0.0.1:8640` by default). Start `bxapi` (or pass the matching `BXAPI_URL` to bxvtt) and select **Check again** in the browser.

### "The game service is out of date"

bxvtt reaches `bxapi`, but `bxapi` is older than 0.25.0 or runs an `osrlib` older than 2.38.0. The startup log has an error entry that states which one is too old:

- **An old engine:** `"api":"0.24.0","engine":"2.36.0","msg":"bxapi runs osrlib 2.36.0, and bxvtt needs 2.38.0 or later. ..."`. When both are too old, the entry has this message.
- **An old `bxapi` on a new enough engine:** `"api":"0.24.0","engine":"2.38.0","msg":"bxapi is version 0.24.0, and bxvtt needs 0.25.0 or later. ..."`.

bxvtt refuses every game request and every ability roll until you update `bxapi`:

- **Signed-in users** see a banner on the home page titled **The game service is out of date**, which states the version `bxapi` runs and the version bxvtt needs.
- **Visitors without a profile** see the same title with "Games can't run until the server host updates it."
- **Players at a table** see **The game service is out of date** when they open or play a game.

In the [containers](containers.md#if-the-backup-or-the-conversion-fails), this can mean that the conversion of the database failed. With a source checkout, update `bxapi` and restart it:

1. Stop `bxapi`.
2. In the `bxapi` directory, run `git pull` to get `main`.
3. If your `bxapi` was 0.24.0, [convert its database](#convert-the-database-of-bxapi-0240).
4. Start `bxapi` again.
5. Run `curl -s http://127.0.0.1:8660/api/health`. The health check reads the new versions, and games run again without a bxvtt restart. bxvtt also checks the versions every 10 minutes and whenever someone opens the home page.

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
