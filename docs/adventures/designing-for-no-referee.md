---
title: Design an adventure for play with no referee
sidebar_label: Design for no referee
description: Write rooms, people, choices, and endings that work when bxvtt runs an adventure and nobody referees.
sidebar_position: 3
---

# Design an adventure for play with no referee

Without a referee, the players rely on your descriptions to decide where to go and what to try. No one can improvise an answer or rule on a plan, so give players a way to act on the clues you write.

See [Author and validate adventures](authoring-and-checking.md) for how to build and check the file.

## Give every offer a command

For each choice you offer, ask yourself three questions.

1. Which control can the players use?
2. What happens when they use it?
3. How will they know the cost before they choose?

If the players can't use something, describe it as scenery. If you invite them to read a ledger, give them a way to read it and decide what they'll learn.

| Player action | Possible response |
| --- | --- |
| Enter a room | Add a journal entry or show a change in the room |
| Take something | Anger its owner, set off a trap, or advance a quest |
| Use a feature | Raise a gate when they pull a lever or reveal information when they read a ledger |
| Pay a price | Offer news, passage, or a service |
| Talk to a group | Write a different outcome for each possible mood |
| Fight | Change the room once the monsters are dead or gone |
| Return to town | Give them payment, news, or thanks |

## Give the party a route home

When you [add a wilderness map](authoring-and-checking.md#put-an-adventure-on-a-wilderness-map), players see its name and the home town's description before play. Give them a landmark and a direction in that description or a hook. For example, “Follow Mill Road east from Oakhaven. The crypt steps lie beside the mill.”

Chart the stretch of road the villagers know. You can leave the entrance off the starting chart even when the players know the road. Give each place a description players can recognise on the way back. Only a referee sees `referee_notes`.

Walk the route in both directions with the party you recommend. Check that they can find the entrance, reach the supplies they need and recognise the turn for home. If water cuts off a dungeon, the [adventure review](authoring-and-checking.md#find-what-needs-a-referee) can report the obstacle without marking the quest unfinishable.

## Let the players choose the big moments

Players often enter a room to look around. Describe what they notice on arrival. If a decision costs them something or settles an outcome, tie it to a feature they can choose to use.

Suppose the party's goal is to raise a portcullis. If it rises when the party enters the winch room, the quest ends before anyone touches the winch. Make the winch a feature and give it a command such as **Turn the winch**. Complete the quest when a player turns it.

## Give people something to say

**Talk** rolls for the group's mood. It can make a calm group less friendly, and the roll alone tells the players nothing about what the group knows.

Give players another way to learn a secret. For example, let them pay a clerk for information. Add that option to the ledger on the clerk's desk and show it only while the clerk's group is calm. Name the action so players know what they're paying for. bxvtt shows the price.

```json
{
  "id": "pay_clerk",
  "label": "Pay the clerk to talk",
  "price": { "value_cp": 1000 },
  "shown_when": [
    {
      "condition_type": "keyed_group",
      "dungeon_id": "bridge",
      "level_number": 1,
      "area_id": "counting_room",
      "state": "calm"
    }
  ],
  "narrative": {
    "success": "\"Up the ladder. Her bodyguard will not stop while he can stand. If she offers you terms, she is lying.\""
  }
}
```

The clerk's answer warns the party what to expect in the next room.

## Keep the text true

By default, players see the same room description on every visit. If you describe bandits standing guard, players will read that same line even after they kill the bandits.

Write a description for each state the room can end up in. Use `description_when` to specify when each one applies. In this example, the players see only the arch and barrels once the bandits are dead or driven off.

```json
"description_when": [
  {
    "condition": {
      "condition_type": "keyed_group",
      "dungeon_id": "bridge",
      "level_number": 1,
      "area_id": "toll_gate",
      "state": "gone"
    },
    "text": "A squat stone arch closes the west end of the bridge. Three upturned barrels stand under it."
  }
]
```

Check the party's first visit, too. If the monsters are asleep, make sure the party knows they're there. Set `party_aware` to `true` on the encounter. Otherwise, the sleepers can surprise the party and attack first.

For a treasure cache, use `description_emptied` to describe what the party sees after taking the treasure.

## Make danger visible

Show the players what a serious danger can do before they reach it. A drowned traveler's pack below a slippery ledge warns them what a fall could mean. Only describe a room as deadly if it can kill a character.

Keep monsters that can kill on one failed saving throw off the wandering monster table. Put them in rooms the party can choose to avoid.

## End the adventure well

- Give each place you want the party to visit a quest or an objective. Players use the quest list to decide where to go next.
- Trace the shortest route to victory. If it skips the best room, change the main quest.
- If the party [wins on return](authoring-and-checking.md#win-the-adventure), tell the players to go home and name the home town in the quest's closing words. With the default rules, a visit to another town ends the expedition, but the party still has to go home.
- If the party wins on completion, give any reward before the game ends. If the party must collect a reward in town, make that visit an objective of the last quest.
- In the closing text, tell the players how their success changes life for the people who asked for help.

## Test it with new players

[`check.mjs`](authoring-and-checking.md#validate-and-play-test-with-checkmjs) finds unreachable rooms and quests the party can't finish. To find out whether players understand their choices and enjoy making them, invite people who haven't read the adventure to play. Watch without helping.

Write down each time the players do any of the following.

- Try an action the text suggests but the game doesn't offer.
- Read a description that's no longer true.
- Lose something they didn't know they were risking.
- Ask whether the adventure is over.

Fix the problems you saw, then test the adventure with someone new.
