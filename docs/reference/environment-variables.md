---
title: Environment variables and limits
sidebar_label: Environment and limits
description: Complete reference for server, web client, helper script, and E2E environment variables alongside server payload limits and storage quotas.
sidebar_position: 2
---

# Environment variables and limits

Relative filesystem paths configured through environment variables resolve against the bxvtt repository root.

## bxvtt server (`@bxvtt/server`)

| Variable | Default | Description |
| --- | --- | --- |
| `BXVTT_PORT` | `8660` | TCP port (`0`-`65535`; `0` binds an ephemeral port). |
| `BXVTT_HOST` | `127.0.0.1` | Bind address. Keep `127.0.0.1` and expose externally via a local tunnel. |
| `BXVTT_DATA_DIR` | `.data` | Directory storing `bxvtt.db` (created with mode `0700`). |
| `BXAPI_URL` | `http://127.0.0.1:8640` | Base URL of `bxapi` (`npm run dev` sets `http://127.0.0.1:8651` when unset). |
| `BXAPI_KEY` | unset | `bxapi` bearer API key with the `referee` role. Leave unset when `bxapi` runs with `BXAPI_ALLOW_ANONYMOUS=true`. |
| `BXVTT_HOST_KEY` | unset | Secret required to create a table or start a game with no referee (`POST /api/tables`), to start a finished game again, to start a separate game from a save, to add or roll an adventure of one's own, and to check or add an adventure file at a table (`npm run share` generates a 24-character base64url key when unset). |
| `BXVTT_PUBLIC_ORIGINS` | unset | Comma-separated origins (such as `https://table.example.com`) permitted in WebSocket `Origin` headers (`npm run share` appends the quick-tunnel URL). |
| `BXVTT_TRUSTED_PROXY` | unset | Which header has a visitor's IP address when a proxy on the same machine forwards requests: `cloudflare` (`CF-Connecting-IP`) or `x-forwarded-for` (the last `X-Forwarded-For` entry). Any other value stops the server at startup. When unset, the server ignores both headers, and everyone behind a proxy shares one address for the [rate limits](../hosting/security.md) (`npm run share` always sets `cloudflare`). |
| `BXVTT_WEB_DIST` | `apps/web/dist` | Directory of the built web client; static serving activates when `index.html` exists there. |
| `BXVTT_ADVENTURES_DIR` | `adventures` | Directory scanned for `*.json` sample adventures offered to every table. |
| `BXVTT_LOG_LEVEL` | `info` | Pino logger level (`trace`, `debug`, `info`, `warn`, `error`, `fatal`, or `silent`). |
| `BXVTT_RELAX_LIMITS` | `false` | When `true`, multiplies rate-limit buckets by `100` (except `failedHostKey`) for local automated test suites. Never enable on a shared server. |
| `BXVTT_ALLOW_CHARACTER_SEEDS` | `false` | When `true`, permits deterministic `seed` values on ability-roll and character endpoints for automated tests and screenshot scripts. |
| `BXVTT_ALLOW_GAME_SEEDS` | `false` | When `true`, permits a `seed` when a game with no referee starts and when the server rolls its ready-made characters, for automated tests. Never enable on a shared server, because a player who chooses the seed can play the same game twice and know what comes. |

## bxapi settings

Set these on the bxapi process and restart it. For Podman, see [Change settings and keys](../hosting/containers.md#change-settings-and-keys). All tables share one bxapi client, even when nobody referees a game.

| Variable | Default | What it controls |
| --- | --- | --- |
| `BXAPI_DATABASE` | `bxapi.db` | SQLite file. The bxapi image uses `/data/bxapi-layout-6.db`. See [Update bxapi and bxvtt](../hosting/running-a-server.md#update-bxapi-and-bxvtt) before you change files. |
| `BXAPI_RATE_LIMIT_PER_MINUTE` | `600` | Requests per minute per client. The image and `scripts/dev-bxapi.sh` set `0` to turn the limit off. |
| `BXAPI_MAX_CLIENT_BYTES` | `1073741824` | Stored bytes per client (1 GiB). Set `0` to disable the limit, as `scripts/dev-bxapi.sh` does by default. See [Manage bxapi storage quotas](../hosting/running-a-server.md#manage-bxapi-storage-quotas). |
| `BXAPI_MAX_BODY_BYTES` | `8388608` | Ordinary document requests, in bytes (8 MiB, minimum 1,024 bytes). |
| `BXAPI_MAX_REPLAY_COMMANDS` | `2000` | Maximum commands in a save's log for replay. Minimum 1. |
| `BXAPI_MAX_REPLAY_WORK` | `50000` | Maximum work to advance the game clock during replay. Minimum 1. |

### Request bodies

bxvtt calls bxapi as a referee. A referee can send four times the ordinary limit (32 MiB by default) on `POST /v1/saves/import`, `POST /v1/campaigns` and `POST /v1/campaigns/import`. A player gets the ordinary limit and can't import saves or campaigns. Requests without documents have a limit of 65,536 bytes or `BXAPI_MAX_BODY_BYTES`, whichever is smaller.

For a 40 MiB save import, set `BXAPI_MAX_BODY_BYTES` to at least `10485760` (10 MiB). Allow the full size of your largest ordinary document request, such as an adventure upload. Raising the limit also lets player keys send larger documents. The [limits on browser requests](#payload-string-and-storage-limits) stay the same.

### Replay a save

Both limits apply when a referee asks bxapi to check a save by replaying its commands. They don't limit play or restoring a save. bxapi calculates work from the opening as `floor(elapsed rounds × (saved party size + 16) / rounds per day)`. The default allows 2,500 days for four members.

If either limit is too low, bxapi returns `409 replay_too_long` with the limit, the measured value and the maximum. Try an earlier save. Games that began on bxapi 0.25.1 lack an opening, so you can restore their saves but can't replay them.

Replay only logs you trust. Each process runs one replay at a time on one processor core. Neither limit stops a running replay. On a slow host, lower the command limit first, since battles take little game time.

## Web development server and helper scripts

| Variable | Read by | Default | Description |
| --- | --- | --- | --- |
| `BXVTT_WEB_PORT` | `apps/web/vite.config.ts` | `5180` | Port for the Vite development server (`strictPort: true`). |
| `BXVTT_SERVER_URL` | `apps/web/vite.config.ts` | `http://127.0.0.1:8660` | Target bxvtt server URL for Vite's `/api` and `/ws` proxy. |
| `BXAPI_DIR` | `scripts/dev-bxapi.sh`, `scripts/gen-bxapi-types.mjs` | `$HOME/repos/bxapi` | Path to the local `bxapi` checkout. |
| `BXAPI_URL` | `scripts/gen-bxapi-types.mjs`, `adventures/tools/check.mjs`, `docs/images/capture.mjs` | unset / `:8651` / `:8651` | Live `bxapi` URL. `gen-bxapi-types.mjs` fetches `/openapi.json` from it. |
| `BXAPI_PORT` | `scripts/dev-bxapi.sh` | `8651` | Port for the local development `bxapi` server. |
| `BXAPI_DATABASE` | `scripts/dev-bxapi.sh` | `.data/bxapi-dev-<port>-layout-6.db` | SQLite file path passed to `bxapi`. |
| `BXVTT_CAPTURE_PORT` | `docs/images/capture.mjs` | `8670` | Temporary server port used while capturing documentation screenshots. |
| `CAPTURE_ONLY` | `docs/images/capture.mjs` | unset | Comma-separated screenshot basenames (such as `explore,battle`) to write selectively. |
| `CAPTURE_PARTS` | `docs/images/capture.mjs` | all of them | Comma-separated games to play for the screenshots: `alone`, `friends`, `game`, `grid`, and `company`. |

## End-to-end test suite (`e2e/`)

| Variable | Default | Description |
| --- | --- | --- |
| `E2E_SERVER_PORT` | `8690` | Port of the isolated bxvtt server spawned by Playwright global setup. |
| `E2E_WEB_PORT` | `5190` | Port of the isolated Vite server in development-mode E2E runs. |
| `E2E_PROD` | unset | Set `1` (or `CI=true`) to test against the built server and client bundles instead of Vite. |
| `E2E_WEB_DIST` | `apps/web/dist` | Built client directory used in production-mode E2E runs (`host-key.spec.ts` runs in dev mode only when `E2E_WEB_DIST` is explicitly set). |
| `E2E_SERVER_ENTRY` | `apps/server/dist/main.js` | Built server entrypoint used in production-mode E2E runs. |
| `E2E_WORKERS` | `3` | Number of concurrent Playwright workers. |
| `E2E_OUTPUT` | `./test-results` | Output directory for Playwright traces, screenshots, and failure artifacts. |
| `E2E_HOST_KEY_PORT` | `8689` | Port of the secondary server spawned by `e2e/host-key.spec.ts`. |
| `E2E_KEEP_DATA` | unset | Set `1` to keep the server's temporary data directory, and the games it stored in `bxapi`, after an E2E run finishes. |
| `E2E_SERVER_LOG_LEVEL` | `warn` | Pino log level for the E2E bxvtt server. |

## Payload, string, and storage limits

Defined in `packages/shared/src/protocol/common.ts` (`LIMITS`) and `apps/server/src/config.ts` (`DEFAULT_QUOTAS`):

| Constraint | Value |
| --- | --- |
| Display name (`userName`) | 1-40 characters |
| Table name (`tableName`) | 1-80 characters |
| Save label (`saveLabel`) | Up to 100 characters |
| Map pin text (`pinText`) | Up to 280 characters |
| Feed chat message (`feedText`) | Up to 2,000 characters, max 20 whisper recipients |
| Party or referee notes (`notesText`) | Up to 50,000 characters |
| Map freehand stroke (`strokePoints`) | Up to 1,000 points |
| JSON HTTP body (`jsonBodyBytes`) | 64 KiB (`65,536` bytes), max nesting depth 64 |
| Adventure JSON body (`adventureBodyBytes`) | 8 MiB (`8,388,608` bytes) |
| WebSocket client frame (`wsMessageBytes`) | 16 KiB (`16,384` bytes) |
| WebSocket outbound buffer (`MAX_BUFFERED_BYTES`) | 8 MiB (`8,388,608` bytes) |
| Tables per user (created and still refereed by that user) / characters per user | 50 tables / 200 characters, without [ready-made ones](http-and-websocket.md#ready-made-parties) |
| Roster entries (`rosterPlaces`) / uploaded adventures per table | 20 roster entries / 20 uploaded adventures |
| Adventures of their own per user | 20 |
| Saves | 100 manual saves per table, or per current visit after the party goes on. The game also keeps the 10 newest autosaves. Saves from **Return to lobby** don't count towards either limit. |
| Annotations | 20,000 per table / 2,000 per dungeon level |
| Rules proxy memory cache | 32 MiB (up to 2,000 entries, revalidated every 5 minutes) |
