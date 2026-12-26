---
title: Set up a table and lobby
sidebar_label: Lobby and setup
description: Create a table, manage invites and returning players, choose, upload, or roll an adventure, change the table settings, and assign seats.
sidebar_position: 1
---

# Set up a table and lobby

As the referee, you create the table, invite players, select the adventure and the table settings, organize the party's marching order and seats, and launch or restore the game. A game that you play alone or with friends needs no table and no referee (see [Play alone or with friends](../playing/play-with-no-referee.md)).

## Create a table

1. Open bxvtt in your browser. If you are sharing the server through `npm run share`, open [http://127.0.0.1:8660](http://127.0.0.1:8660) rather than the temporary tunnel URL so your referee sign-in persists across sessions.
2. Select **Referee a table**, or **New table** if you already referee one, and enter a **Table name**. If you haven't chosen a name yet, enter **Your name** too, which your players see. If your server requires a **Host key**, enter it in the field below the table's name.
3. Select **Create table**.

You enter the lobby as the table's referee. The server requires at least one referee per table at all times.

## Invite players and manage members

- **Share the invite link:** In **Invite players**, select **Copy** and send the link to your group (see [Play over the internet](../getting-started/share-online.md) when hosting remotely). Inviting is a referee tool, so players see no **Invite players** panel. If a link leaks, select **Replace invite link** and confirm to invalidate the previous code immediately. Current members keep their places.
- **Change roles or remove members:** In **People at the table**, open **Actions for** any member to choose **Make referee**, **Make player** (disabled when only one referee remains), or **Remove from table**. Removing a member disconnects them immediately and rotates the invite code so the old link cannot be reused. Manage removals in the lobby between games, because the play screen has no member removal menu.
- **Approve returning players:** When a player opens your invite link from a new quick-tunnel URL or a different browser and chooses **I've played here before**, a banner appears at the top of your lobby or play screen: **Someone asked to rejoin as** followed by that member's name. Confirm with the player over voice or chat, then select **Approve** (or **Decline**). A referee can never approve a rejoin request for their personal account; if you might switch browsers, promote a co-referee beforehand.

## Leave or delete a table

Open the **Table menu** in the lobby header or in the play screen's top bar to leave or delete the table. The menu has the same items in both places, apart from the ones that need a running game (see [The table screen and town](../playing/table-and-town.md)). Every member sees **Leave table**, and only referees see **Delete table**.

- **Delete table:** Deletes the table for everyone, with its saved games, chat, notes, and uploaded adventures. You can't recover them, but every member keeps their characters. Members who have the table open return to their table list, which tells them that a referee deleted the table.
- **Leave table:** Takes you off the table and your characters out of the party. If you're the only referee and other members remain, you can't leave until you make another member a referee in **People at the table** (in the lobby, so return to the lobby first during play). If you're the last member, leaving also deletes the table, and the dialog says so before you confirm.

If the game service loses a table's game, for example after its data was reset, the table list shows **Can't load** for the table, and opening it shows that its game can't be loaded instead of the table menu. A referee gets **Return to lobby**, which ends the lost game and keeps the table's saves, and **Try again**, for when the server host restores the game service's data. From the lobby you can start a new game, continue from a save, or delete the table from its table menu. Players get **Try again** and **Leave table**.

Each person can be the referee of up to 50 tables that they created. When you reach the limit, delete a table you no longer use to make room. A table that you hand to another referee and leave stops counting toward your limit.

## Choose an adventure

Under **Adventure** (visible only to referees until play starts), choose which module to run:

- **The Drowned Bell** (`Sample`, selected by default): For 3-6 characters of level 1 across three dungeon levels.
- **The Toll at Crookback Bridge** (`Sample`): For 4-6 characters of levels 1-2, playable in about an hour.
- **The Barrow of the Forgotten King** (`Built-in`): Barrow adventure that comes with `bxapi`.

Selecting an adventure card expands its **Hooks** so you can read the setup to your players while they roll characters. To run your own module, select **Upload an adventure** and pick an `osrlib` JSON file up to 8 MB; `bxapi` validates the file before you select **Add adventure**. A file that was cut short gets a banner titled **This file is damaged**, so get a new copy of it. Players read each treasure's description as soon as the party sees it, so check that your own adventure's treasure descriptions name no contents and no traps. When you check a file the game service can't play, a banner titled **This file isn't a valid adventure** opens. It lists each problem with its place in the file, such as "The Cellar, level 1 “The Oil Store”, room “Oil store”, referee notes: Input should be a valid string". A key you wrote in the file, such as an edge's position, appears in quotes, as in "edges “1,0:west”, kind". A list of more than 8 problems shows the first 8 until you select the button under it, such as **Show all 12**. The game service lists at most 20 problems. When a file has more, the open list ends with a line that counts the rest, such as "5 more problems aren't listed." Fix the file, or ask its author for a corrected copy, then check it again. Some problems appear only after you fix others, because the game service checks some things only once the rest of the file is valid. Open **Full message** to read the game service's message as it was sent. When the game service finds a problem it can't place in the list, such as a monster it doesn't know, the banner shows no list and opens **Full message** instead.

A file made for a newer version of the game service than this server runs opens a banner titled **This file needs a newer game service**. You can't fix that file yourself. Ask the server host to update the game service, then check the file again.

When a file is valid, the banner names the adventure and shows its recommended party, then counts the text the author wrote for you, such as "Referee text: 7 sections, 12 NPCs, 3 factions, notes on 21 of 23 rooms." A count such as "notes on 0 of 72 rooms" can mean that the tool that made the file left out the room keys. An adventure with no text for the referee shows no count.

When the game service refuses an adventure you start a game from, a banner titled **The game service can't load this file** says who fixes it: the adventure's author for an uploaded adventure, and the server host for an adventure that came with the server. Open **Full message** in the banner to read the game service's own message, which names the field at fault. See [Included and custom adventures](../adventures/included-adventures.md).

### Read the adventure module before play

An adventure card with text for the referee shows a book button. Select it, or focus it and press `Enter`, to open the adventure module. Its accessible name is "Read" and the adventure's name, such as "Read The Drowned Bell". The adventure module is the referee's copy of the adventure's text: the overview with its hooks, the author's sections, the NPCs and factions, the town, and each dungeon and level with its rooms. It opens at the overview every time you open it in the lobby. A rolled dungeon has no adventure module, so its card keeps the button that reads its stocking.

In a window 1280 pixels wide or wider, the module opens as a pane beside the lobby, and the adventure card's book button shows as pressed while the pane shows that adventure. Select it again to close the pane, or select another card's book button to switch the pane to that adventure. The lobby lays out by the width it has left beside the pane, so it turns into one column when the pane is wide, and the party and adventures stay at the top. Press `Esc` in the pane or select **Close the adventure module** (the X in its corner) to close it, and drag **Resize the adventure module**, or use its keyboard keys, to change its width. **Show lobby** in the header shows the lobby again when the pane covers it. In a narrower window, the module opens as a drawer over the lobby, and selecting outside it closes it. To read and find in the module and to place it, see [Read the adventure module](running-the-game.md#read-the-adventure-module) and [Place the adventure module beside the map](running-the-game.md#place-the-adventure-module-beside-the-map).

### Check a file for unknown fields

An uploaded file can have fields that the game doesn't know, such as a misspelled field name or a field from a newer editor. The game ignores them, so the adventure plays without whatever they were meant to do. When the file you check has any, the banner shows a badge that counts them, such as **2 unknown fields**, and an **Unknown fields** section. Expand the section to read where each one sits in the file. A long list ends with "and" followed by the number left. The banner still lets you select **Add adventure**, so you decide whether to fix the file first. To check a file from the command line, see [Author and validate adventures](../adventures/authoring-and-checking.md#validate-and-play-test-with-checkmjs).

## Roll a dungeon

Roll a dungeon when you want to run a dungeon that nobody has prepared. The game rolls the dungeon's setting and map and stocks each room with dice, following the SRD's tables. The result joins the table's adventures, and you can start a game on it like any other. **Roll a dungeon** sits beside **Upload an adventure** under **Adventure**, and only referees see it.

1. Select **Roll a dungeon**.
2. Enter a **Town**. It's required, and it's the town the party sets out from.
3. Enter a **Name**, or leave it empty. An empty name becomes the rolled setting's name, such as "Temple". When the table already has an adventure with that name, the name adds your town ("Temple near Hollin") and then a number.
4. To choose more, select **Show more**. **Size** offers **Small**, **Medium**, and **Large**, and the line under it says how many levels and rooms the choice has, such as "1 level, 13 rooms". **Dungeon level** is the level the party enters first. **Setting** is **Random** or one of the SRD's six settings.
5. Select **Roll and read** to see the dungeon before you add it, or **Add unread** to add it without reading it. Pressing Enter in **Town**, **Name**, or **Dungeon level** selects **Roll and read**, and the roll uses the level you just typed.

### Read the stocking and add it

**Roll and read** shows the dungeon's stocking: what the dice put in each room. The dialog names the setting when the dungeon's name doesn't already say it, offers a switch between levels when the dungeon has two or more, and says in one line how many rooms the level has and what they hold, such as "13 rooms: 1 lair, 4 with monsters, 2 traps, 3 special, 3 empty." Under that line, one more line says how often the level checks for wandering monsters and links the standard table it rolls on, such as "Wandering monsters: 1 in 6 every 2 turns, from the standard table for dungeon level 1." Select the link to open that table in the rules reference. A level with checks turned off says "No wandering monsters on this level." A table lists each room with what it holds (**Empty**, **Monster**, **Special**, **Trap**, or **Lair**) and a note: the monsters in a monster room or a lair, with their number or the dice that set it, or a trap room's example trap. A **Treasure** badge marks a room with treasure, and a **Hidden** badge marks a room whose only way in is a secret door. A special room has no note, because you describe it during play, and the dialog says so. Below 640 pixels wide, the table becomes a list.

A map of the shown level sits beside the table. It draws the level as the referee's map does in play, with walls, doors, secret doors, and stairs, and it shows no party and no fog. Each room's name appears inside the room when it fits at a readable size, and a room too small for its name shows the name once you zoom in. Pointing at a room shows its name in a tooltip. Zoom with the wheel, a pinch, or **Zoom in** and **Zoom out** in the map's corner, and drag to pan. The map is a keyboard stop named "Map of level 1", with the level's number: the arrow keys pan it, plus and minus zoom it, and zero fits the level to the frame again. The map fits the level when the dialog opens, after **Roll again**, and when you switch levels.

Each room in the table is a button. Choose one to centre the map on the room and outline it, and point at a room on the map to mark its row in the table. On a narrow screen, the map sits above the table and stays in view while the rooms scroll under it. On a phone, **Map** and **Rooms** are two tabs. The step opens on **Rooms**, choosing a room switches to **Map**, outlines the room, and moves focus to the map so the arrow keys pan around it, and changing level keeps the tab you are on, and going back to **Rooms** returns to the same place in the list. If the dungeon's document has no map the dialog can draw, the step shows the table alone.

Four buttons end the step:

- **Add to table:** Adds this dungeon and selects it. Nothing is stored until you select this.
- **Roll again:** Replaces the roll with a new one from the same form.
- **Change:** Returns to the form with your entries, so you can change the town, name, size, level, or setting.
- **Cancel:** Closes the dialog and discards the roll.

### Add a dungeon unread

**Add unread** rolls the dungeon and adds it at once, so nobody at the table has read it before play. The adventure's card shows **Random** and **Unread** badges. Starting a game on the dungeon ends its unread state.

When a game starts on an unread dungeon, your referee lens starts off the first time your browser opens that game, so the map shows only what the party finds. A message says so and offers **Switch it on**. The lens stays as you set it in that game, and your lens at your other tables doesn't change. A game that you restore from a save of that game starts the lens off again. See [Toggle the referee lens](running-the-game.md#toggle-the-referee-lens-shiftl).

### Read the stocking later

A rolled adventure's card has a book button named **Read the stocking of** followed by the adventure's name. For a dungeon added unread, the button asks you to confirm first, because reading ends its unread state for every referee at the table, and you can't undo it. Select **Read the stocking** to continue. The stocking then opens, and the referees' story says who read it. The story also says who rolled a dungeon, such as "Ruth rolls a dungeon, The Sealed Halls." For a dungeon that's already read, the button opens the stocking at once. The card's trash button deletes the adventure and its stocking.

## Change the table settings

Each table stores one set of settings. You set them before players create characters, because they decide how each player rolls a character, and again before you start a game, because they also decide how the game plays. Every member can read them, and only a referee can change them.

In the lobby, the **Table settings** panel summarizes the settings in the game's terms, in three groups: **Running the table**, **Creating characters**, and **Rules of play**. Select **Change settings** to open the **Table settings** dialog at **Creating characters**. Select **Table settings** in the **Table menu**, in the lobby or during play, and the dialog opens at **Running the table**. The dialog has the table name above three tabs, one for each group. Each change saves to the table as you make it, so the dialog has no save button. The table name saves when you press `Enter`, move focus out of the field, or close the dialog. If the name isn't valid, such as an empty name, the field says why and the table keeps its old name. **Creating characters** and **Rules of play** each start with a line that says when their changes apply. Players see each change in their summary without reloading, and a player who opens **Table settings** during play reads the same summary.

During play, a player's summary shows the rules of play that the game started with, under the line "The rules this game started with." The other two groups show the table's settings now. Under **Running the table**, the **Caller** row names the caller, reads **You** when you're the caller, and reads **No caller** when nobody is.

On a phone narrower than 480 pixels, the dialog's three tabs share one row, and their labels wrap onto two lines.

### Running the table

Changes on this tab apply at once.

- **Who moves the party:** **The caller** (default, matching B/X procedure) or **Anyone with a character** (convenient for small or informal groups).
- **Caller:** Pick a member, or leave it at **No caller**. In the lobby, the hint under it says what happens without one: when a game starts with no caller, the owner of the first character in marching order becomes the caller. During a game with no caller, only a referee moves the party. In town the caller keeps the role. When the party sets out and the caller is a player with no living character in the party, the role goes to the player of the first living character in marching order, skipping the characters of every referee, and the story says who the caller is now. When no player has a living character in the party, the party has no caller. A referee who is the caller keeps the role. The caller can act for the party while **Anyone with a character** moves it too, so you can change the caller in either mode.
- **Resolve rounds automatically:** On by default. It applies only to battles without a map, and shows disabled while **Battles in dungeons** is **On a grid**, as it is at a new table. During play, the rules that the game started with decide this, not the rules for the next game. In a battle without a map, the server resolves each round as soon as every eligible character has declared and the game checks that every action will work. If an action won't work, the round waits for that player to choose a different action. Turn it off to have the caller or a referee resolve each round. Turning it on during a battle resolves a round that everyone has already declared.
- **Save automatically:** On by default. The game saves at major transitions and keeps the 10 newest autosaves. The **Table settings** button beside the autosave line in the **Saves** dialog opens this tab.

### Creating characters

Changes on this tab apply to characters rolled after the change.

**Preset** has two choices:

- **Standard B/X:** The rules of the SRD, with **Hit die reroll** turned on.
- **4d6 and maximum hit points:** **Standard B/X** with **4d6 drop lowest** and **Maximum hit points** turned on.

Choosing one sets **Hit die reroll**, **4d6 drop lowest**, and **Maximum hit points** to match it, and you can then change any of them on its own. It doesn't change **Sub-par characters** or **Ability score rerolls**. When the three switches match neither choice, **Preset** shows **Custom**. A new table starts with **Standard B/X**, unless you've set a default (see [Save, load, and reuse settings](#save-load-and-reuse-settings)).

#### Optional rules from the SRD

The SRD has two optional rules for creating a character, and both are switches under **Optional rules**. The two quotes from the SRD below are Open Game Content under the [Open Game License](../license.mdx).

- **Hit die reroll (on by default):** The SRD says: "If your roll for hit points comes up 1 or 2 (before applying any CON modifier), the referee may allow you to re-roll. This is in order to increase the survivability of 1st level PCs." With the rule on, a first-level character rolls the hit die again whenever it comes up 1 or 2. The hit points step of the wizard shows the dice that were set aside.
- **Sub-par characters (off by default):** The SRD says: "If you roll a character with very poor ability scores - for example an 8 or less in every score or an extremely low rating in more than one ability - the referee may allow you to discard the character and start again." With the rule on, a player whose roll `bxapi` finds sub-par sees a **Sub-par** badge and a **Start again** button, which rolls new scores without using one of the player's rerolls. `bxapi` decides what counts as sub-par, so you don't judge the scores.

#### House rules

**House rules** change character creation in ways the SRD doesn't describe.

- **4d6 drop lowest (off by default):** Each ability score is the total of the highest three of four d6, instead of 3d6. The wizard shows all four dice and marks the one that doesn't count.
- **Ability score rerolls (0 by default):** How many times each player can roll new ability scores for one character. A player's first roll is free, and each later roll uses one reroll. Enter a whole number from 0 to 99, or check **Unlimited**. At 0, the wizard offers no **Roll again** button, and the player keeps the first roll. Creating a character starts the count again for the next character, and a player can't make a character from an older roll once they roll again. A change to the number takes effect when you leave the field or press Enter.
- **Maximum hit points (off by default):** A first-level character starts with the highest number on the hit die instead of rolling it. The wizard's hit points step shows **Maximum hit points** and a **Take the maximum** button, and the review step shows the total.

#### When a change takes effect

A player's roll keeps the rules in effect when the player made it: how the scores were rolled, the hit die rules, and whether sub-par characters may start again. A change you make doesn't alter a character that a player has started, and players who roll after your change get the new rules. The exception is **Ability score rerolls**, which the server checks against the number you've set at the moment the player rolls again.

### Rules of play

These rules decide how the game plays. Changes on this tab apply to the next new game. A game in progress and a restored save keep the rules they started with.

The **Preset** row shows a **Standard B/X** badge when every rule of play matches the **Standard B/X** preset, and **Custom** otherwise. When it shows **Custom**, select **Use standard B/X** to set every rule of play back to standard B/X. It asks you to confirm first, because it discards your changes, and it doesn't change the rules on the **Creating characters** tab. **Start game** names the rules of play as **Standard B/X** or **Custom rules**.

The tab lists the SRD's optional rules under **Optional rules**, the rules for party members who aren't player characters under **Retainers and companions**, and rules that aren't in the SRD under **House rules**.

| Rule | Group | Default | Effect |
| --- | --- | --- | --- |
| **Encumbrance** | Optional | **Basic** | **Basic**: worn armour and heavy treasure slow a character down. **None**: carried weight never slows a character down. **Detailed**: the total weight of a character's armour, gear, and treasure sets their movement rate. |
| **Variable weapon damage** | Optional | On | Weapons roll their listed damage dice. Turn it off and every weapon rolls 1d6. |
| **Individual initiative** | Optional | On | On a grid, every combatant rolls and acts in that order. Without a map, the best roll decides which side acts first. Turn it off for one roll for each side. |
| **THAC0 arithmetic** | Optional | Off | The roll to hit is THAC0 minus the target's armour class, instead of the number in the attack matrix. |
| **Weapon reload** | Optional | Off | Crossbows and other slow-loading weapons must spend a round reloading between shots. |
| **Monsters bypassing immunity** | Optional | Off | Monsters with at least 5 hit dice or immunity to mundane weapons can harm other immune monsters. |
| **Magic item saves** | Optional | On | When a breath weapon or another destructive effect kills a character, each of their magic items makes a saving throw to survive. |
| **Who controls companions** | Retainers and companions | **The referee** | Who controls a companion who joins the party. **The referee**: players see only what the party can see of the companion. **A player**: the first living player character in marching order gives the orders, and their player sees the companion's whole sheet. |
| **Retainer experience** | Retainers and companions | 50% | The percentage of each experience award a retainer keeps. A change takes effect when you leave the field or press Enter. |
| **Loyalty in danger** | Retainers and companions | On | A retainer checks loyalty when their employer is killed or turned to stone, and when at least half the party is out of the fight. One who fails deserts. |
| **Loyalty after an adventure** | Retainers and companions | On | Each retainer checks loyalty when the party settles up. One who fails quits. |
| **Battles in dungeons** | House | **On a grid** | How a battle in a dungeon is fought. **Without a map**: distances are kept in feet, and the party fights in ranks. **On a grid**: each combatant has a square on a map of the battlefield and moves along a path. |
| **Turns on the grid** | House | **In phases** | How the party's members share the party's turn under side initiative. **In phases**: the party moves, then shoots, then casts spells, then fights in melee, and within each phase members act in any order. **One member at a time**: each member takes a whole turn before the next one starts, in the order the players choose. |
| **Back-stab in melee** | House | On | A thief can back-stab a monster that someone else is fighting in melee, from behind it. |
| **Experience awards** | House | **On return to town** | **On return to town**: characters receive experience when the party returns to town alive, as B/X states. **Right away**: characters receive experience as soon as they earn it, which suits an adventure with no trip back to town. |
| **Hunger and thirst** | House | Off | A character without food or water takes penalties to attacks, movement, and rest, and eventually loses hit points. |
| **Friendly fire** | House | On | An area spell cast at monsters in melee also hits the party members fighting them. On a grid, an area catches party members only while this is on. |
| **Passage width** | House | On | The width of a passage limits how many combatants can fight side by side. |
| **Readying takes an action** | House | On | Readying a carried weapon or shield takes the character's action for the round. When it's off, readying takes no time. In a battle without a map, a character readies from the action composer and then declares any action. On a grid, a character readies during their turn, before acting, and keeps their move and their action. |
| **Failed trap removal** | House | On | A thief who fails to remove a treasure trap springs it. |
| **Strict back-stab** | House | On | Back-stabbing from hiding requires both hide in shadows and move silently to succeed, rather than just one. |
| **Doors stay unstuck** | House | Off | A stuck door that is forced open, or opened by a spell or a monster, doesn't stick again. |

#### Change how battles are fought

A new table fights on a grid with individual initiative. Individual initiative is an optional rule in the SRD, and the grid is an adaptation that the SRD doesn't have. To play by the SRD's standard rules of combat:

1. Set **Battles in dungeons** to **Without a map**.
2. Turn off **Individual initiative**.

Each rule works without the other. With **Individual initiative** on and no map, each side still acts as a whole. Each character and each group of monsters makes one roll, and the side with the best roll acts first, so a large party usually acts before a single group of monsters. See [Declare actions in a battle without a map](../playing/encounters-and-battle.md#declare-actions-in-a-battle-without-a-map).

To start each new table this way, select **Save as my default** (see [Save, load, and reuse settings](#save-load-and-reuse-settings)). A default that you saved before these became the rules of a new table keeps the rules that it had.

#### When the battle rules apply

**Battles in dungeons** decides which kind of battle the table fights in a dungeon. The other two rules apply only to a battle on a grid:

- **Turns on the grid** has no effect while **Battles in dungeons** is **Without a map**, and none while **Individual initiative** is on, because each combatant then takes a whole turn in the order the dice set.
- **Back-stab in melee** has no effect while **Battles in dungeons** is **Without a map**.

A rule that doesn't apply stays in the dialog, disabled, with its value kept and one line under it that says why, such as "Applies only to battles on a grid." or "Doesn't apply with individual initiative, where each combatant takes a whole turn." A line that applies to two rules in a row shows once, under the first. Players read the same lines in their summary. **Resolve rounds automatically** (see [Running the table](#running-the-table)) is the same: while **Battles in dungeons** is **On a grid**, it shows disabled with "Applies only to battles without a map." and keeps its value, because a round on a grid starts when the caller or you select **Start round**.

### Save, load, and reuse settings

The footer of the **Table settings** dialog has three buttons:

- **Save to file:** Downloads the table's settings as a JSON file named after the table, such as `Thursday at the Drowned Bell settings.json`. The file has every setting except the table name and the caller. During play, it has the rules of play for the next game, as the dialog shows them.
- **Load from file:** Opens a settings file and asks you to confirm before it replaces this table's settings. The table keeps its name and its caller. If the file has settings that this version of bxvtt doesn't know, or values it doesn't allow, the confirmation says how many, and its **Settings the table won't use** and **Values the table won't use** sections list each one. The table keeps its current value for each of those. During play, the loaded rules of play wait for the next game, and the other settings apply as they would if you changed them by hand. A file that isn't a bxvtt table settings file, or that a newer version of bxvtt saved, changes nothing, and a banner at the top of the dialog says why.
- **Save as my default:** Makes this table's settings your default. Each table you create from then on starts with them, without a caller. The default stays until you replace or clear it, and it never changes this table or another table you already created. If you already have a different default, bxvtt asks you to confirm first. While the table's settings equal your default, a **Your default** badge takes the button's place, and the lobby's **Table settings** panel shows the same badge.

Setting or clearing a default never changes a table that exists. While you have a default, the **New table** form on the home page says "The table starts with your default settings." Select **Clear default** there, and confirm, to have new tables start with the standard settings again.

## Check characters from other tables

A player can bring a character that was built at another table, or before the table stored its rules. You decide whether to accept it, and bxvtt never refuses one. On each card in **Party**, you see at most one badge:

- **Different rules:** The character was rolled at this table under rules that differ from the table's now. Hover or focus the badge to read each rule that differs, such as "Ability score rerolls: Unlimited".
- **Other table:** The character's ability scores were rolled at another table. The badge turns to a warning when that table's rules differ from yours, and its tooltip lists the differences.
- **Rules unknown:** The server recorded no rules for the character, because it was created before the table settings existed.

A card with no badge was rolled at this table under the table's current rules. To keep a character out, remove it from the party with its remove button. Players don't see these badges.

## Assign seats

When you start a game, bxvtt assigns each character's seat to the member who created that character, and you control any character whose seat is empty. During play, select **Seats** in the **Table menu** to reassign any character's seat, including **Empty seat (referee controls)**. The caller is a table setting, under **Running the table**.

## Start a new game or continue from a save

1. Arrange the **Party** list into your group's starting marching order by dragging rows or clicking the forward and back buttons.
2. Read the notes under **Start game** in the side column. Blocking notes (such as no characters in the party or no adventure chosen) keep the button unavailable, and warnings (such as an online player without a character) let you start anyway. 
3. Choose how to enter play:
   - **Start a brand-new run (`Start game`):** Begins the selected adventure with every roster character in their initial level-1 state as created.
   - **Resume an ongoing campaign (`Continue from a save`):** Shown whenever the table has saves from earlier sessions. Restores a saved session with all earned XP, treasure, spells, deaths, and dungeon progress intact (choose this rather than **Start game** when continuing a multi-session campaign).
