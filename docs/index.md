---
title: bxvtt documentation
sidebar_label: Overview
description: Virtual tabletop for the 1981 B/X rules, powered by bxapi.
sidebar_position: 1
slug: /
---

# bxvtt

bxvtt lets you play the 1981 B/X (Basic and Expert) fantasy adventure rules in a web browser. Pick an adventure, gather a party, and play alone or with friends, with no referee. When one of you wants to be the referee, bxvtt is also a virtual tabletop for the group, with a lobby and the referee's tools.

![A game played alone in The Drowned Bell: the room and the story at the left, the torchlit map in the middle with the party's actions under it, and the party of four at the right](images/play-alone.webp)

bxvtt works with [bxapi](https://github.com/mmacy/bxapi), a rules server built on [osrlib](https://github.com/mmacy/osrlib-python). bxapi enforces the B/X rules, rolls every die, tracks time and light, plays the monsters, and stores characters, adventures, and saves. bxvtt has the screens and the people: who plays which character, live updates in every browser, the map, the story and chat, and the referee's tools.

## Choose where to start

- **Playing alone or with friends:** If you have the address of a bxvtt server, open it and read [Play alone or with friends](playing/play-with-no-referee.md). If you don't, run a server on your own computer with the [Quickstart](getting-started/quickstart.md), and use [Play over the internet](getting-started/share-online.md) so that friends can reach it.
- **After a win or a fall**, [go on with this party](playing/going-on.md), [choose the next adventure as referee](refereeing/between-adventures.md) or restore a save.
- **Invited to a game or a table:** You don't install anything. Open the link in a browser on a computer or a phone. Read [Join a friend's game](playing/play-with-no-referee.md#join-a-friends-game), or [Join a table and make a character](playing/getting-started.md) when somebody referees.
- **Refereeing a table:** Choose the table's rules, seats, and the caller in [Set up a table and lobby](refereeing/lobby-and-setup.md), then use the referee lens, adventure key, generators, and saves in [Run the game behind the screen](refereeing/running-the-game.md).
- **Playing or writing adventures:** Choose from the bundled modules or upload custom JSON dungeons in [Included and custom adventures](adventures/included-adventures.md), or script and play-test new dungeons in [Author and validate adventures](adventures/authoring-and-checking.md).
- **Maintaining a host machine:** Configure environment variables, back up databases, set up a permanent domain, and review security guarantees in [Run and maintain a server](hosting/running-a-server.md) and [Security and trust model](hosting/security.md).
- **Contributing or integrating:** Read [Architecture](architecture.md), set up the workspace in [Local development and testing](contributing/development.md), and browse the endpoints in [HTTP API, WebSocket, and SDK](reference/http-and-websocket.md).

## What bxvtt includes

- **Games with no referee:** The game answers for the monsters and the dungeon, and nobody in it receives the adventure's secrets. Friends join by a link, before play, during play or between adventures.
- **Tables with a referee:** A referee sees the whole dungeon, speaks for the monsters, and has tools to change the game. The server sends the referee's data to nobody else.
- **Characters:** Roll a whole party at once, or make a character of any of the seven B/X classes (cleric, dwarf, elf, fighter, halfling, magic-user, and thief) step by step.
- **The whole adventure:** Buy gear in town, explore the dungeon, meet monsters, and fight. By default, combatants take turns in initiative order on a grid of 5-foot squares. You can also fight by range and declare actions for the whole round.
- **The dungeon map:** It fills in as the party explores, in three looks (torchlit, blueprint, and parchment). Friends can point, draw, and leave notes on it, and you can play from the keyboard.
- **[Travel in the wilderness](playing/wilderness-travel.md)**. Follow the Kingsway from Wethercote in [The Toll at Crookback Bridge](adventures/included-adventures.md#the-toll-at-crookback-bridge). March, camp and fight on the road.
- **The rules reference:** Classes, spells, monsters, equipment, magic items, languages, actions, and tables.
- **[Four adventures](adventures/included-adventures.md#ready-to-play-adventures)** come in two pairs. Play either pair with the same party. You can add others from a file or roll a dungeon.
