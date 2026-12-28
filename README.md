# bxvtt

bxvtt lets you play the 1981 B/X (Basic and Expert) fantasy adventure rules in a web browser. Pick an adventure, gather a party, and play alone or with friends, with no referee. When one of you wants to be the referee, bxvtt is also a virtual tabletop for the group, with a lobby and the referee's tools.

![A game played alone in The Drowned Bell: the room and the story at the left, the torchlit map in the middle with the party's actions under it, and the party of four at the right](docs/images/play-alone.webp)

The [bxapi](https://github.com/mmacy/bxapi) rules engine enforces the B/X rules, rolls every die, plays the monsters, and stores characters, adventures, and saves. bxvtt adds the screens, the shared map, the chat, and the people.

- **Playing alone or starting a game for friends:** Follow the [Quickstart](#quickstart) to run bxvtt on your computer, and read [Play alone or with friends](docs/playing/play-with-no-referee.md). [Play over the internet](#play-over-the-internet) says how friends reach your game.
- **Invited to a game or a table:** You don't install anything. Open the link in a browser on a computer or a phone, enter your name, and join.
- **Refereeing a table:** Do the Quickstart, and then read [Set up a table and lobby](docs/refereeing/lobby-and-setup.md).

## Prerequisites

- [Node.js](https://nodejs.org/) 24 or later (includes `npm`).
- [git](https://git-scm.com/).
- [uv](https://docs.astral.sh/uv/) to run `bxapi`. If Python 3.14 is not installed, `uv` downloads an isolated copy the first time you start `bxapi`.
- A current browser for each person who plays, on a computer or a phone. In a window at least 1100 pixels wide, the story, the map, and the party are side by side.

## Quickstart

1. Choose a parent folder and clone both `bxapi` and `bxvtt` side by side:

   ```sh
   git clone https://github.com/mmacy/bxapi.git
   git clone https://github.com/mmacy/bxvtt.git
   ```

2. Enter `bxvtt`, install dependencies, and build the client and server:

   ```sh
   cd bxvtt
   npm install
   npm run build
   ```

3. Open a second terminal in that same parent folder and start `bxapi` in anonymous local mode:

   ```sh
   cd bxapi
   BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 uv run bxapi
   ```

   Wait until `bxapi` prints `Uvicorn running on http://127.0.0.1:8640`.

4. Return to the first terminal (inside `bxvtt`) and start the bxvtt server:

   ```sh
   npm start
   ```

   Wait for the log lines reporting `Server listening at http://127.0.0.1:8660` and `bxapi is reachable`. To connect to `bxapi` on another port, set `BXAPI_URL` before `npm start`.

5. Open [http://127.0.0.1:8660](http://127.0.0.1:8660) in your browser. Under **Adventures**, select **The Drowned Bell**, and select **Play**.
6. Select **Roll a party**, and then **Begin the adventure**. The party starts in town, where it buys gear before it sets out.

To referee a table instead, select **Referee a table** on the home page, enter your name and a table name, and select **Create table**.

`127.0.0.1` is reachable only from your own computer. To play with friends over the internet, follow the next section.

## Play over the internet

`npm run share` publishes your local bxvtt server through a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) with no account and no router configuration. `bxapi` stays private on `127.0.0.1`.

1. Ensure `bxapi` is running and `npm run build` has completed. Stop `npm start` if it is running, because `npm run share` starts the server itself.
2. Start the tunnel:

   ```sh
   npm run share
   ```

   After a few seconds, the command prints your public `https://*.trycloudflare.com` URL and a **Host key**.

3. Open [http://127.0.0.1:8660](http://127.0.0.1:8660) in your browser. Don't use the `trycloudflare.com` URL yourself, because it changes each time and your browser wouldn't know you there. Pick an adventure and select **Play**, or select **Referee a table**. Enter the **Host key** when the page asks for it.
4. Copy the invite link: **Copy link** on the party page, or **Copy** under **Invite players** in a table's lobby. Replace `http://127.0.0.1:8660` in the link with your `https://*.trycloudflare.com` URL (for example, `https://example-words-here.trycloudflare.com/join/ABCD1-EFGH2-JKLM3-NPQR4`), and send it. Your friends open it, enter a name, and join without the host key.

Press `Ctrl+C` to close the tunnel when you stop playing. The URL is different the next time, so send the link again with the new one. A friend who copied a **Return link** from the profile menu pastes it under **Open a link** at the new URL. A friend who didn't opens the invite link and selects **I'm already in** for a game, or **I've played here before** for a table, and someone there lets them in. See [Play over the internet](docs/getting-started/share-online.md).

## Documentation

Read the documentation at <https://mmacy.github.io/bxvtt/>, or browse the source in [`docs/`](docs/index.md):

- **Getting started:** [Quickstart](docs/getting-started/quickstart.md) and [Play over the internet](docs/getting-started/share-online.md).
- **Player guide:** [Play alone or with friends](docs/playing/play-with-no-referee.md), [Join and make a character](docs/playing/getting-started.md), [Table screen and town](docs/playing/table-and-town.md), [Explore the dungeon](docs/playing/dungeon-exploration.md), [Travel in the wilderness](docs/playing/wilderness-travel.md), [Encounters and battle](docs/playing/encounters-and-battle.md), [Story, journal, and rules reference](docs/playing/chat-journal-compendium.md), and [Keyboard shortcuts](docs/playing/keyboard-shortcuts.md).
- **Referee guide:** [Set up a table and lobby](docs/refereeing/lobby-and-setup.md) and [Run the game behind the screen](docs/refereeing/running-the-game.md).
- **Adventures:** [Included and custom adventures](docs/adventures/included-adventures.md) and [Author and validate adventures](docs/adventures/authoring-and-checking.md).
- **Hosting and operations:** [Run and maintain a server](docs/hosting/running-a-server.md), [Run bxvtt in containers](docs/hosting/containers.md), and [Security and trust model](docs/hosting/security.md).
- **Architecture and API:** [Architecture](docs/architecture.md), [HTTP API, WebSocket, and SDK](docs/reference/http-and-websocket.md), and [Environment variables and limits](docs/reference/environment-variables.md).
- **Contributing:** [Local development and testing](docs/contributing/development.md), [Web client, UI kit, and map](docs/contributing/web-client.md), [Credits and licenses](docs/credits.md), and [Changelog](docs/changelog.md).

## Configuration

Set environment variables before starting the server, such as `BXVTT_PORT=9000 npm start`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `BXVTT_PORT` | `8660` | Port the bxvtt server listens on. |
| `BXVTT_HOST` | `127.0.0.1` | Bind address for the bxvtt server. Keep `127.0.0.1` and publish externally with `npm run share` or a local tunnel. |
| `BXVTT_DATA_DIR` | `.data` | Directory where bxvtt stores `bxvtt.db`. |
| `BXAPI_URL` | `http://127.0.0.1:8640` | Base URL of `bxapi` (`npm run dev` defaults to `http://127.0.0.1:8651`). |
| `BXAPI_KEY` | unset | `bxapi` bearer key with the `referee` role. Leave unset when `bxapi` runs in anonymous mode. |
| `BXVTT_HOST_KEY` | unset | Secret that a person enters once in each browser to start a game, create a table, or add an adventure (`npm run share` generates one automatically). |
| `BXVTT_PUBLIC_ORIGINS` | unset | Comma-separated public origins permitted to open WebSocket connections (`npm run share` sets this automatically). |
| `BXVTT_TRUSTED_PROXY` | unset | Set to `cloudflare` or `x-forwarded-for` when your own tunnel or proxy forwards visitors, so that limits on attempts count each visitor's address (`npm run share` sets this automatically). |

See [Environment variables and limits](docs/reference/environment-variables.md) for every server, client, and test variable.

## Development

Run both commands from the `bxvtt` root directory in two terminals (`scripts/dev-bxapi.sh` reads `~/repos/bxapi` by default, or `BXAPI_DIR`):

```sh
BXAPI_DIR=../bxapi npm run dev:bxapi    # terminal 1 (in bxvtt): bxapi on http://127.0.0.1:8651
npm run dev                             # terminal 2 (in bxvtt): server on :8660, Vite client on http://localhost:5180
```

Open [http://localhost:5180](http://localhost:5180) (or `/kit` for the UI component gallery).

| Command | Description |
| --- | --- |
| `npm run check` | Runs TypeScript type-checking, ESLint, Prettier, and unit/integration tests. Run this before opening a pull request. |
| `npm test` | Runs Vitest across `shared`, `server`, and `web` (requires `bxapi` on port 8651 or `BXAPI_URL`). |
| `npm run test:e2e` | Runs Playwright end-to-end tests in Chromium (run `npx playwright install chromium` once first). |
| `npm run test:e2e:prod` | Builds the production bundles and runs Playwright against the production server. |
| `npm run build` | Builds `@bxvtt/web` and `@bxvtt/server`. |
| `npm run gen:bxapi` | Regenerates OpenAPI TypeScript definitions in `packages/shared/src/bxapi`. |
| `node docs/images/capture.mjs` | Regenerates the documentation's screenshots in `docs/images/` (run `npm run build` first; uses `bxapi` on port 8651 or `BXAPI_URL`). |

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/server` | Fastify HTTP/WebSocket server and SQLite table store (`@bxvtt/server`). |
| `apps/web` | React, Vite, design system kit, and canvas dungeon map (`@bxvtt/web`). |
| `packages/shared` | Shared `bxapi` types, zod protocol schemas, typed client SDK, and game-event prose (`@bxvtt/shared`). |
| `adventures` | Bundled sample adventures and dungeon authoring/verification scripts. |
| `e2e` | Multi-browser Playwright end-to-end test suite. |
| `docs` | User, referee, host, architecture, and contributor documentation. |
| `scripts` | Development helper scripts. |

Read [AGENTS.md](AGENTS.md) and [docs/architecture.md](docs/architecture.md) before modifying code.

## License

The bxvtt source code is licensed under the [MIT License](LICENSE). Bundled fonts, icons, and third-party libraries remain under their respective licenses, listed in [docs/credits.md](docs/credits.md).

The rules content is Open Game Content under the Open Game License 1.0a. It comes from the Old-School Essentials System Reference Document through `osrlib`, and `bxapi` serves it. The repository also contains copies of it, such as the monster entries in the sample adventures, so those parts are under the Open Game License and not the MIT License. [LICENSE-OGL.md](LICENSE-OGL.md) identifies the Open Game Content in this repository and reproduces the license in full. In the app, select **Open Game License** at the bottom of any page to read it.

bxvtt is an independent project and is not affiliated with or endorsed by Necrotic Gnome. "Old-School Essentials" is a trademark of Necrotic Gnome, used only to identify the source of Open Game Content. bxvtt makes no claim of compatibility.
