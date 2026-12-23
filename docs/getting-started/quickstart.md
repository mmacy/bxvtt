---
title: Quickstart
description: Install bxapi and bxvtt, start both servers on your computer, and begin an adventure.
sidebar_position: 1
---

# Quickstart

Run bxvtt on your own computer and begin an adventure in a few minutes. You start two local processes: `bxapi` (the B/X rules engine) and `bxvtt` (the web server and the game's screens). Only the person who runs the server installs them. If someone sent you a link to a game or a table, open the link instead.

## Prerequisites

- [Node.js](https://nodejs.org/) 24 or later (includes `npm`).
- [git](https://git-scm.com/).
- [uv](https://docs.astral.sh/uv/) to run `bxapi`. If Python 3.14 is not on your system, `uv` downloads an isolated copy automatically on the first run.
- A current browser, such as Chrome, Edge, Firefox, or Safari.

## 1. Clone both repositories

Create or choose a parent directory for your repositories, then clone `bxapi` and `bxvtt` side by side:

```sh
git clone https://github.com/mmacy/bxapi.git
git clone https://github.com/mmacy/bxvtt.git
```

## 2. Install and build bxvtt

Enter the `bxvtt` directory, install its dependencies, and build the client and server bundles:

```sh
cd bxvtt
npm install
npm run build
```

`npm install` also fetches the `cloudflared` binary used later if you share your server over the internet.

## 3. Start bxapi

Open a second terminal in the parent directory where you cloned both repositories, enter `bxapi`, and start `bxapi` in anonymous local mode:

```sh
cd bxapi
BXAPI_ALLOW_ANONYMOUS=true BXAPI_RATE_LIMIT_PER_MINUTE=0 uv run bxapi
```

Anonymous mode accepts referee commands without an API key, but only from loopback requests (`localhost`, `127.0.0.1`, or `[::1]`). The first launch takes longer while `uv` downloads Python and installs packages. Keep this terminal open once `bxapi` prints its startup line:

```text
INFO:     Uvicorn running on http://127.0.0.1:8640 (Press CTRL+C to quit)
```

## 4. Start bxvtt

Return to your first terminal (in the `bxvtt` directory) and start the bxvtt server:

```sh
npm start
```

By default, bxvtt listens on `http://127.0.0.1:8660` and connects to `bxapi` at `http://127.0.0.1:8640`. Wait for these two JSON log entries:

```text
{"level":30,...,"msg":"Server listening at http://127.0.0.1:8660"}
{"level":30,...,"bxapi":"http://127.0.0.1:8640","api":"0.24.0","engine":"2.36.0","msg":"bxapi is reachable"}
```

If the log reports `bxapi is unreachable` instead, verify that `bxapi` is running on port 8640 (or set `BXAPI_URL` before running `npm start`, such as `BXAPI_URL=http://127.0.0.1:8651 npm start`). You can also verify server health from another shell:

```sh
curl -s http://127.0.0.1:8660/api/health
```

A healthy server returns JSON beginning with `{"status":"ok"`.

## 5. Begin an adventure

1. Open [http://127.0.0.1:8660](http://127.0.0.1:8660) in your browser.
2. Under **Adventures**, select **The Drowned Bell**, and then select **Play**.
3. Select **Roll a party**. The game makes the characters, each with a class, gear, and a name.
4. Select **Begin the adventure**.

The party starts in town. Buy what it needs, and select **Set out** to go to the dungeon. The game keeps the rules and plays the monsters. Your browser remembers you, so you need no password, and your game is on the home page when you come back.

## Next steps

- **Learn to play:** Read [Play alone or with friends](../playing/play-with-no-referee.md), and [Explore the dungeon](../playing/dungeon-exploration.md) when the party sets out.
- **Invite friends over the internet:** A server on `127.0.0.1` is reachable only from your own computer. Follow [Play over the internet](share-online.md) to give it a public address with `npm run share`.
- **Referee a table:** On the home page, select **Referee a table**, enter your name and a table name such as `Thursday at the Drowned Bell`, and select **Create table**. You enter the table's lobby as its referee. See [Set up a table and lobby](../refereeing/lobby-and-setup.md).
