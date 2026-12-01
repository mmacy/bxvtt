---
title: Encounters and battle
description: Parley, evade, or fight monsters in encounters, declare simultaneous round actions in battle, and review combat playback.
sidebar_position: 4
---

# Encounters and battle

When the party meets monsters in a room or corridor, the mode switches to **Encounter**. If a fight breaks out, the mode switches to **Battle**.

## Respond to an encounter

The encounter panel displays the monster groups, their distance in feet, any surprise or pursuit status, and their initial reaction (**Attacking**, **Hostile**, **Uncertain**, **Indifferent**, or **Friendly**).

The caller chooses how the party responds:

- **Talk** (`T`): Attempt parley to shift the monsters' reaction. Selecting **Talk** in the panel lets you choose which character speaks; pressing `T` or clicking **Talk** on the action bar uses the member with the highest reaction bonus. If conversation settles the encounter peacefully, the referee concludes it from the referee panel.
- **Wait** (`W`, or **Keep running** during pursuit): Spend a round holding position while the monsters act on their disposition.
- **Flee** (`Shift+F`): Attempt to evade before combat begins. Selecting **Flee** in the panel offers **Run**, **Scatter coins**, or **Drop food** to distract pursuing monsters. A way to flee that the game would refuse is unavailable and shows the reason in place of its description, such as "No living party member carries food.", and **Flee** is unavailable only when no way to flee works. While the party flees, the heading names the monsters that give chase, such as "The goblins give chase". A group that has stopped chasing, such as one held by a spell or one that fell too far behind, shows **Left behind** with its distance until the encounter ends. The heading, the cards, and the pursuit banner keep showing the round before until your playback of the chase round ends. Choosing **Flee** on the action bar (`Shift+F`) opens the same menu, and it is unavailable only when no way to flee works.
- **Fight** (`F`, or **Turn and fight** during pursuit): Engage and start a battle round.
- **Turn undead**: Available in the encounter panel when a character who can turn undead, such as a cleric, confronts undead. You can use it if you control any character the game lets turn undead now, not only the first one in the marching order. If you control two such characters, you choose who turns. When none of them can turn now, such as a cleric who is asleep, the option is unavailable and gives the game's reason.

Individual players can also **Use an item**, **Give items**, or **Drop items** (`Drop bait` during pursuit) from the encounter panel before the caller commits the party.

## Declare actions in battle

B/X battles resolve simultaneously round by round. Each round, you choose an action for each of your characters. Your choice is saved the moment you pick it, and you can change it until the round resolves. The round resolves when everyone has declared (with automatic resolution on) or when the caller or the referee resolves it.

A range track at the top of the battle board shows the distance from the party line to each monster group, and the list below it shows every character who can act this round. Each rank of the party is a column: the front rank stands inside a band labeled **Front rank**, and each rank behind it stands one column farther back, labeled **Rank 2**, **Rank 3**, and so on. The track is tall enough for the widest rank the space allows. When there are more ranks than fit across the track, the last column is a count such as **+3**, labeled with the ranks it stands for (for example, **3 to 8**), and its tooltip names the characters in those ranks. While a round plays back, the columns follow each beat: when a character closes in alone or falls, the ranks behind re-form in the same beat. A group that breaks and runs stays on the track, marked as fleeing, and you can still aim at it until it escapes. A group that has escaped moves to the track's tray, labeled **Escaped** (or **Gone** when the tray also holds slain monsters). Once anyone has declared a move, the track shows a faded portrait in a dashed ring where each moving character will stand, in the column of the rank the character will stand in. Party members see one another's actions in real time, so the group can coordinate targets, spells, and movement.

Select **Collapse** at the top right of the board to fold it to its header, one line that says where each monster group stands (for example, "4 skeletons, 10' away · 2 goblins, in melee"), and the playback. **Expand** brings back the range track and the rows, and a board you collapsed stays collapsed from round to round. On a screen 640 pixels wide or wider, the expanded board keeps the full height of the screen for the whole battle, and its list of characters scrolls inside it, so opening an action composer never changes the size of the board.

On a phone, the battle fills the screen between the top bar and the action bar, and the view scrolls as one. During playback the strip sticks to the bottom of the screen, so the beat stays in sight wherever you scroll. Select **Map** to look at the map, and **Back to the battle** to return where you left off. The party panel, the feed, and the journal open from the top bar's dock button, as they do elsewhere on a phone.

![The battle board in round 1, with faded portraits on the range track where Flarg and Tinks will stand, and Clarence's row saying his attack won't work](../images/battle.webp)

### Declare with last round's action or the full choices

Each of your characters' rows says **Not declared yet** until you declare, and **Declared:** followed by the action once you have. Every way of declaring below saves the action the same way, with no confirmation step:

1. Starting in round 2, a character's row offers the action you declared for that character last round, with the repeat icon (for example, **Hold**). A blow at one creature is offered at that creature again while it stands, and at its group once it has fallen or fled. The game checks it beside the actions your party already declared. Select it to declare it again. A character who closed in and attacked last round and now stands in melee is offered the plain attack (for example, **Attack the goblins with a sword**). If the game would refuse last round's action now, such as an attack on a group that escaped, the button is unavailable and says why. The action bar offers the same choice for your next undeclared character as **Declare for** followed by the character's name (press `A`). The game remembers last round's actions, so they're still offered after you reload or open the table in another browser.
   - **Suggest actions:** Select **Board options** (the settings icon in the battle board's header) and turn on **Suggest actions** to have the board suggest an action for a character with no action from last round, or whose action from last round won't work now. It's off until you turn it on, and the setting applies to this browser only. With it off, a row in round 1 offers only **Actions**, and the action bar shows **Actions for** followed by the character's name (press `A`).
   - **Words for moving and attacking:** An action that starts with **Close in and** moves and attacks (for example, **Close in and attack the goblins with a sword** or **Close in and throw a dagger at the goblins**). **Close in on** only moves. When the board suggests **Close in on** because the game would refuse the close and attack, the button's tooltip gives the game's reason.
2. For any other tactic, select **Actions** on the character's row (or press `1` through `9` for your first through ninth character) to open the action composer. Choosing a tile or a button there saves the action at once, and **Close** puts the composer away:
   - **Attack:** Pick a target group and switch weapons. To strike one creature of a group, open the menu on the group's tile, such as **One goblin**, and choose the creature. The menu lists only the creatures the game accepts for that blow, under **Standing**, **Helpless** (a creature you can see is asleep, paralysed, or turned to stone), and **Fallen**. A sword reaches only the creatures in the group's front rank, whereas a sling or a thrown flask of oil can reach any of them. **Any goblin** aims at the group again. The menu appears when it offers a real choice: two or more creatures, or one that has fallen. The row then reads, for example, **Attack Goblin 2 with a sword**. If that creature falls or runs before the blow comes up, the blow lands on another creature of the group, and the playback names the one it struck. The composer offers every group, however far away, with one row for each. The game checks each row when the composer opens. A row says how the character would attack, such as "Closes in, then throws a dagger.", which can change if the monsters move first. A group the character can't reach this round shows **Too far**, or **Blocked** behind a full front rank, and a row the game refuses for another reason is unavailable with that reason. If the check can't run, every row stays available, and the game's reason shows under the row once you pick it. The **Back-stab** box ("Strike a monster that hasn't noticed Tinks.") appears only when the game allows that character a back-stab this round, such as on the free round after the party surprises the monsters or while a thief is hiding, and it starts checked.
   - **Cast:** Choose a memorized spell and aim at monster groups, specific individual monsters (such as `Goblin 2`), or party allies. A spell that affects an area, such as *bless*, can also be centred on a party member: **Centred on** lists each member the game accepts, with the caster marked **(self)**. When the spell can be cast more than one way, choose how first, and the targets follow that way of casting. A spell that only works on a door, such as *hold portal*, isn't offered in battle. A target the spell can't reach this round shows **Too far**, and *magic missile* has one **Missile** choice for each missile, under **Missiles**.
   - **Move:** Choose **Close in** on a monster group ("Move toward them without attacking."), **Fighting withdrawal** ("Back away from the monsters, facing them, without attacking."), or **Retreat** ("Turn and run without attacking."). The game checks each **Close in** before you choose it, and one it would refuse is unavailable, with the game's reason. To swap ranks with another party member, choose that member in **Trade places with**, or **No one**.
   - **Item:** Drink a potion, read a scroll, throw oil or holy water, or activate a magic item. A flask of oil and a staff's charged strike have the same menu of creatures as an attack.
   - **Hide:** A character with the hide in shadows skill, such as a thief, has a **Hide** tab every round. **Hide in shadows** sets up a back-stab instead of acting. When the game would refuse the hide, the button is unavailable and says why, for example "Tinks will be in the front rank this round and can't hide there." Another character's planned move can change that while the tab is open, such as a fighter who closes in ahead of the thief. The referee rolls in secret, so the board never says whether a hide worked. A **Hiding** badge on the character's row shows who is hiding. A saved hide or back-stab stays on the character's row even when it no longer works, and the row says why.
   - **Give**, **Turn undead**, and **Hold**.
   - When a monster with a petrifying gaze is in the fight, a **Guard against the gaze** selector at the top of the composer lets you choose **No guard**, **Avert eyes**, or **Use a mirror**. **Use a mirror** appears only for a character who carries one. The row then adds ", averting eyes" or ", using a mirror" to the action.
3. When two or more of your characters can repeat last round's action, select **Declare same as last round** (`Shift+A`) in the board's footer to declare them all at once.
4. To change an action before the round resolves, select **Change** on the character's row. The composer highlights the saved choice, and choosing another one replaces it. Select the clear button (`X`) to remove the action.

### See who still has to declare

The footer of the battle board counts the characters who have declared for the round (for example, **1 of 4 declared for round 2**), lists who is still to declare by player and character, and states what starts the round:

- With **Resolve battle rounds automatically** on (the default), the round resolves by itself as soon as everyone has declared.
- With automatic resolution off, the footer names the caller, and the caller or the referee selects **Resolve round** (`Ctrl+Enter`, or `Cmd+Enter` on macOS) once everyone has declared.
- If a character's action won't work, the footer says that the character needs a different action before the round can resolve (for example, "Tinks needs a different action before the round can resolve."), and the round waits for that action to change, with automatic resolution on or off.

Once you have declared for all your characters, the action bar names the characters the table is still waiting for.

## Resolve the round and watch playback

A referee can also select **Resolve now** to resolve the round before everyone has declared. Every character without an action holds that round, and an action that someone already chose is never replaced.

### See why an action won't work

Each time an action changes, the game checks the round, so a row shows why an action won't work before anyone resolves it. For example, a hide that another character's move would leave in the front rank, a spell with the wrong number of targets, or an attack out of reach gets a row that starts with **Won't work:** and the action, followed by the reason, and the player can choose a valid action. The action stays saved, because another character's move can make it work, and the warning disappears when that happens. While an action won't work, **Resolve round** and **Resolve now** are unavailable, and they say that the character needs a different action first.

Sometimes the game can't check the actions. The footer then says that actions can't be checked right now, and that you'll find out if one won't work when the round resolves. **Resolve round** stays available. If an action still can't be carried out when the round resolves, the board names the character and the reason, and the round waits until someone changes the action.

### Watch playback

Once the game accepts the round, it rolls initiative, movement, attacks, damage, saving throws, spells, and morale checks, and the battle board plays the round back one beat at a time. The playback strip narrates each roll, and the range track and the party panel follow the hit points and conditions of the beat on screen. Each beat stays up long enough to read: a short line lasts about a second, an attack with its roll about two and a half seconds, and a death or a spell holds a moment longer. A burning flask of oil deals its second die of damage at the end of the round after it hits, so that damage plays after the next round's attacks. Monsters that always act first or last, such as zombies, are named after the initiative result. The board shows no conditions on a group that none of your characters can see.

Playback runs separately in each browser, so pausing or slowing yours never holds up anyone else. By default, each round stops on its first beat, "Round 2 begins.", until you select **Play**. Use the controls on the strip to set your own pace:

- **Play** (`K`) plays the round from the beat on screen, and **Pause** (`K`) holds the beat on screen.
- **Step back** (`,`) and **Step forward** (`.`) move one beat at a time and pause there. Stepping back from the first beat of a round reaches the round before it.
- **Playback speed** offers **Very slow**, **Slow**, **Normal**, **Fast**, and **Very fast**, and the menu's **Start each round paused** chooses whether each round waits for **Play** or plays by itself. Your browser remembers both.
- **Skip** (`Esc`) jumps to the end of the round, where the strip sums it up.
- **Replay** on the summary plays the last round again from its first beat, without pausing. Pressing `,` at the summary steps back into the last beat of the last round.

The battle board keeps one size for the whole battle: while you declare, when a round arrives, while it plays or waits paused, and through the last round. The playback strip has one height, which fits a beat's first line, two more lines, and its dice. A beat with longer lines shows its first line, as many further lines as fit, and "And 2 more." for the rest, and never scrolls. The last round's summary does the same with its chips. The feed has every line. When the strip has nothing to say, such as before round 1, its place stays empty. While a round plays back, the footer's **Declare same as last round** waits until the playback ends, as the rows' one-click actions do. Whether it's running or paused, the character rows and the footer show the round that's playing and dim so that your eye goes to the playback. Each row shows the action its character declared for that round, and the footer reads, for example, **Round 1 is playing**. The next round's count, waiting list, and **Actions** buttons appear when the playback ends or you skip it (`Esc`). A **Hiding** badge appears only after the playback reaches the beat where the character hides. The heading of the board names the round that's playing. If the next round resolves while your playback is paused, the strip moves to the start of the new round and stays paused, and stepping back reaches the round you were watching.

If your operating system is set to reduce motion, rounds don't play back by themselves, and the strip shows each round's summary at once. **Replay** then starts paused on the first beat, so you can step through the round, and **Start each round paused** shows as on and can't be changed.

## Aftermath and end of the game

When the last round of a battle resolves, your screen stays in the battle until your own playback of that round ends: the board keeps its size, the top bar still shows the battle, and the action bar offers only **Skip playback**. Nothing on screen names the result before the round shows it. The rows drop their controls while the round plays, and the footer goes away. Nobody waits for anyone else's playback, and if anyone acts in the game meanwhile, your screen moves on at once. Skipping (`Esc`) shows the result straight away.

When the playback ends, a summary takes the board's place, at the board's width, with the range track as the fight ended. Its title says how the fight ended, for example **The goblins are beaten**, **The goblins are driven off** when every monster ran away or was turned, or **The party escaped**. It lists defeated monsters, experience earned, fallen party members, and what was left behind when the pick up row doesn't already list it. If you open the table, or reload it, just after a battle ended, the same summary shows at rest, track included, with **Replay last round**. While the summary is open, the scene card folds to its title bar, because the summary holds the same rows. Expand the scene card to show it above the summary.

In the summary:

- **Pick up** collects dropped goods, and the line under "Dropped goods lie here." lists what lies there. Each treasure the party can reach appears as a row with its full description and a **Take** button. When the party has found a trap on a treasure, the row shows a **Trapped** badge and the button reads **Take anyway**, so the table decides. The card never says whether a treasure the party hasn't checked has a trap.
- Select **Replay last round** to rewatch the decisive round, or **Close** (`Esc`) to dismiss the summary. The key press that skipped the playback never closes the summary too.

If the party completes an adventure's concluding quest, the **Victory** screen displays the closing narrative, total game time, completed quests, and final party roster. If every party member dies, **The party has fallen** (`Game over`) appears instead. On either end screen, the referee can restore a recent save to continue playing or select **Return to lobby** to start fresh.
