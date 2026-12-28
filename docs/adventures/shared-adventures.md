---
title: Adventures for the same party
description: Write adventures a party can play together, with or without a shared wilderness map.
sidebar_position: 2.5
---

# Adventures for the same party

To let a party leave one adventure and resume it after another, give both adventures the same wilderness map or leave the map out of both. The Drowned Bell and The Barrow of the Forgotten King need no map. Each has a town. The party goes straight from one town to the other. The Toll at Crookback Bridge and The Second Ram share the Kingsway. A party can change adventures on the road.

When players [go on for the first time](../playing/going-on.md#what-goes-with-you), they can choose an adventure on a different map. They give up their progress in the first adventure. The second adventure fixes the map, or the absence of one, for the rest of the party's adventures. If the party carries on after a fall or a referee takes it on through the lobby, the first adventure normally fixes the map.

## Share a wilderness map

1. Write the country once. Copy the same `payload.setting` into both adventure documents. Include every town, even if each adventure uses a different home town. The values must match throughout. The order of object keys doesn't matter, but the order of entries in a list does. Matching map names alone won't work.
2. Give each adventure its own [`payload.placement`](authoring-and-checking.md#put-an-adventure-on-a-wilderness-map). Set `town` to the home town's ID and use the adventure's dungeon IDs under `dungeons`. Correct any unknown fields in the placement. An adventure can start on its own with a misspelling that prevents a party from going on to it.
3. [Check the march out and home](authoring-and-checking.md#check-the-march-out-and-home). Play the two adventures in sequence. Leave in a town other than the next adventure's home, then try leaving on the road. The party starts where it stood. Give players directions that work from there. Name the town if a quest requires a return home.

A party can arrive with treasure, companions and unfinished quests from another adventure. Test the opening with an experienced party as well as new characters. Leave a character in one town and check that the party can get back there.

## Who can choose an adventure?

With no referee, everyone can choose from the host's adventures that fit the party. You can also suggest [a file you added or a dungeon you rolled](../playing/play-with-no-referee.md#add-an-adventure-of-your-own). **Only on your list** means your friends can't browse it. When you suggest it, they see the title, **Added by** with your name and what the party gives up. They can decline with **Cancel**.

![The Reed Landing on Ana’s list of adventures, with Added by and Only on your list](../images/own-adventure.webp)

On the first change of adventure, everyone gets the adventure when the party arrives. Later, the game can add it to everyone's list before the party leaves. If the question warns that it may stay on the list, your friends can still choose it even if the party never arrives.

Choose files from people you trust. An adventure can test what the party has or where it stands. Its text could give away a curse on an unidentified item or the true position of a lost party.

At a table with a referee, the referee chooses from the table's adventures and decides [which names players see](../refereeing/between-adventures.md#choose-what-the-players-see) before play.

## Revise an adventure

Once the party has its copy, changing or removing the original leaves that copy alone. A party that resumes a sample plays the version it began. To test a revision, use a party that hasn't added the adventure.
