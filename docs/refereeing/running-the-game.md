---
title: Run the game behind the screen
sidebar_label: Behind the screen
description: Toggle the referee lens, use the eight referee panel tabs, run a battle on a grid, adjudicate parleys and rewards, and manage saves.
sidebar_position: 2
---

# Run the game behind the screen

During play, `bxapi` handles rules math and dice while you run the world, judge open-ended situations, and pace the session.

## What bxapi enforces and what you decide

`bxapi` validates every command, rolls attacks, damage, saves, reactions, and morale, advances the clock, burns torches, checks for wandering monsters, and rejects illegal actions with an explanation sent privately to the acting player. You cannot override an individual die roll after `bxapi` rolls it.

You decide everything outside strict mechanics:

- How NPCs and monsters speak, bargain, bluff, or surrender, and whether a parley ends an encounter.
- When to grant quest rewards, bonus XP, extra coins, or items.
- How to correct a misclick or table mistake (adjusting doors, placing the party, or restoring an autosave).
- Who serves as caller and who controls an absent player's characters.

## Toggle the referee lens (`Shift+L`)

Your top bar includes a **Referee lens** switch (`Shift+L`).

- **Lens on (default):** Displays the full dungeon map (including unvisited areas, secret doors, monster markers, treasure, traps, and `R1`/`R2` referee pins), adds the **Referee** tab (`Alt+4`) to the dock, reveals exact monster hit points and referee controls on encounter and battle overlays, and adds secret rolls and referee events (plus a **Hidden from players** filter) to the story.
- **Lens off:** Renders the table strictly as a player sees it, hiding unmapped rooms, referee pins, hidden story entries, and referee tools so you can control a character without spoilers.

A game that starts on a dungeon added unread starts your lens off once. See [Add a dungeon unread](lobby-and-setup.md#add-a-dungeon-unread).

With the lens off, you still have your seats and can resolve rounds. Turn the lens on to give referee commands, including **Leave in town**, **Bring back** and **Place in town**.

### Play solo

To play an adventure alone, start it from the home page with no referee (see [Play alone or with friends](../playing/play-with-no-referee.md)). Play solo at a table instead when you want the referee's tools within reach. One person can be both the referee and the entire party. Create a table, roll a party of characters in the lobby, start the game, and press `Shift+L` to turn off the **Referee lens**. You hold every seat and act as caller while exploring unspoiled; press `Shift+L` only when you want to adjudicate a parley or grant a quest reward.

## Tour the referee panel

Turn on the **Referee lens** and select **Referee** (`Alt+4`). The strip at the top shows the party's location, the time and any encounter. From here you can [open the adventure module](#read-the-adventure-module) or turn on **Show IDs** for names the game uses internally and coordinates on the dungeon map.

![The referee panel open to Quick actions beside the full referee dungeon map](../images/referee.webp)

| Tab | Section title | What you can do |
| --- | --- | --- |
| **Now** | **Current location** | Answer what is here right now and act on it: read the current room's text for the players and its **Referee notes**, read what the players are reading on a first arrival (see [Follow the party to a new place](#follow-the-party-to-a-new-place)), inspect its doors, traps, and triggers, read the level's notes and its wandering monster check and table (see [Read a level's notes](#read-a-levels-notes) and [Read a wandering monster table](#read-a-wandering-monster-table)), or manage active encounter monster HP and end the encounter with **End encounter**. In town it shows the town's text, its notes, the adventure's hooks, the people for hire, the companions, and the services (see [Run the town](#run-the-town)). In a rolled dungeon it adds the room's stocking badges. See [Read a rolled dungeon's stocking](#read-a-rolled-dungeons-stocking). |
| **Act** | **Quick actions** | Open streamlined forms grouped under **Monsters** (moved first during encounters), **Retainers and companions** (see [Run retainers and companions](#run-retainers-and-companions)), **Party**, **Places and time**, and **Dice and records**. In a dungeon, the distance you give when you spawn monsters or an NPC party is the farthest they can appear. In a keyed room the game places them no farther away than the room reaches, and elsewhere no farther than the party's longest straight line of sight. The encounter panel shows the distance they appear at. |
| **Quests** | **Quests, flags, gates, and triggers** | Search the adventure's story, activate or complete quests, **Reveal** hidden objectives, **Mark complete** objectives, distribute quest rewards with **Give**, set flags to the values the adventure uses, read and test gates, and **Fire trigger** or **Mark fired** any trigger. See [Run the story](#run-the-story). |
| **Key** | **Adventure key** | Read every room under its key number, such as "4 Chapel of Saint Corvane", use the find field to list the rooms whose name, text, notes, monsters, or badges match, open each level's block of notes and wandering monsters, see **Party**, **Monsters**/**Cleared**, **Treasure**, **Trap**, and **Unvisited** badges (and, in a rolled dungeon, **Special**, **Lair**, and **Hidden**), center the map on any room, **Place party here**, **Clear room**, **Reveal** a hidden treasure or way, and end a hold or wizard lock on a door. See [Clear a room, reveal a hidden thing, and free a door](#clear-a-room-reveal-a-hidden-thing-and-free-a-door). |
| **Roll** | **Generators** | Roll treasure, monster hit points, room contents or an NPC party. You can also [plan a march and roll encounters](#plan-a-march-and-roll-encounters). A roll alone changes nothing in the game. |
| **Log** | **Referee log** | Inspect the referee events in the game's event log, filtered to **Referee only** or **All events**, by event category (**All categories** by default), or by search text. Each line that has a detail shows it under the line, such as the dice of a roll or the time a journal entry was written. A flag line reads `The flag priory.sluice is now "open".` and doesn't say whether the referee or a trigger set it. Under the line, it lists what can set and what checks the flag, naming at most three parts and counting the rest. |
| **Notes** | **Private notes** | Write up to 50,000 characters of referee-only notes that save automatically 1.2 seconds after you stop typing (or immediately on `Ctrl+Enter` / `Cmd+Enter`) and persist with the table across games. |
| **All** | **All commands** | Search and submit schema-driven forms for every `bxapi` referee command, sorted with currently legal commands first. |

## Run a journey

Use the [same travel controls as the players](../playing/wilderness-travel.md#march) to march. Turn on the **Referee lens** to see the whole country. Faint hexes lie off the party's chart. A hollow arch marks an entrance the party hasn't charted. If the map has encounter zones, open **Map** and turn on **Encounter zones**. Inspect a hex in a zone for the encounter chance, table name and any referee notes.

When the party loses its way, open **Now** and look under **Travel** for **Lost**. The solid marker shows the party's true position. If the party thinks it's elsewhere, a hollow marker shows where. Choose a direction from that marker. A tag such as **As 0703** shows the number the party wrote on its chart. Turn the lens off to see the players' chart.

**Travel** also shows the time the party has marched, any turn off course, the foraging rolls due and the time of the next encounter check when the game sets one.

To correct the chart without moving the party, [place the party](#teleport-the-party) on its true hex.

### Run a fight on a hex

Choose **Act** and **Add monsters**. Choose a monster, enter a count or dice and set the distance in feet. Select **Add monsters**.

If your table fights **On a grid**, you can [set the battlefield](#set-the-battlefield) while the groups are still at long range. See [Fight on a hex](../playing/encounters-and-battle.md#fight-on-a-hex) for what the players see.

### Plan a march and roll encounters

Open **Roll** before the party sets out or during the journey.

- **March planner** shows how long the party needs to leave a hex. Choose the terrain and enter the slowest member's rate in feet. Set **Marching for** to see how far the party gets in that many hours.
- **Wilderness roll** covers losing direction, foraging, the hour and result of an encounter check, encounter distance, evasion, catching up and the direction roll for flight. For evasion, enter the numbers and rates of both sides and mark who is surprised.
- **Wandering monsters** lets you roll by terrain, dungeon level or the table for the party's hex. Choose **Show table** to read the entries. After a roll, **Add monsters** fills in the monster and its number appearing. For a leader with followers, **Roll the party** lists the members and their treasure.

![The march planner shows that a party with a rate of 60 feet takes 6 hours to cross a forest hex and covers 67% in 4 hours](../images/march-planner.webp)

![The wandering monster table for this hex's zone gives 1d3 brigands, with Add monsters below the result](../images/wandering.webp)

## Read the adventure module

The adventure module is your copy of the adventure's text, laid out as a book. With the **Referee lens** on, open it in any of these ways:

- Select the book button in the referee panel's status strip, before the button that centers the map on the party. The button stays pressed while the module is open, and selecting it again closes the module.
- Press `Shift+M` to open or close it.
- Open the command palette (`Ctrl+K`) and run **Open the adventure module**. The palette also lists each of the author's sections, each NPC and faction, each dungeon, and each level under **Adventure module**, and running one opens the module at that page.

An adventure with no text for the referee, such as a rolled dungeon, has no module, so none of these appear. Players never receive the module or the adventure's text.

The module's pages follow the adventure's order:

1. **Overview:** The adventure's name, its recommended party, the text the players read, and its **Hooks**. During play, each hook has **Add to journal**, which opens the same entry form as the hooks on the referee panel's **Now** tab, and a hook that is in the journal shows an **In journal** badge. The lobby's overview has no such buttons.
2. Each of the author's sections, under its title, or under its kind, such as **Background** or **Getting there**, when it has no title.
3. **NPCs and factions:** Each entry with an **NPC** or **Faction** badge and its notes.
4. **Companions:** The characters who can join the party, each with their class, gear, and share of experience, and whatever else the author set. A badge such as **Seen as a normal human** names the class the players see. **NPC entry** opens the author's notes about them, when **NPCs and factions** has an entry with the same name.
5. The town, with its text, its **Referee notes**, its **People and places**, its **Services**, and its **People for hire**: what each one asks, what looking for retainers costs, and how many other people a search finds.
6. Each dungeon, and under it each level. A level's page shows its text, its **Referee notes**, its wandering monster table, its **Narration notes** (closed until you open them), and its **Rooms**, each under its key number. The links under **Rooms** jump to each room on the page. During play, each room also has **Show in adventure key**, which closes the module, opens the room in the referee panel's **Key** tab, and moves focus to the room.

A page with no text is left out of the module, but each dungeon keeps its page so that its levels have a place in the contents. The contents list every page, with the levels under their dungeon and each level's number of rooms after its name, and the names under **NPCs and factions** and **Companions** while that page is open. The contents sit beside the page when the module is at least 656 pixels wide, and on a narrower module they open from the **Contents** button. Each page ends with links to the previous and next page.

**Back** (`Alt+Left`) and **Forward** (`Alt+Right`) move through pages you've opened since you opened the module. Your browser saves your last page and how far you scrolled at this table. If you restore a save with the module open, it returns to that place if it belongs to the restored adventure. Otherwise it opens at the overview.

### Find in the adventure module

Type in **Find in this adventure** to list the pages, rooms, NPCs, and factions where every word you type matches, ignoring capitals and accents. A room also matches by its ID. The list shows pages and entries whose name matches first, then NPCs and factions, then the rest in the order of the contents, and shows a count of all of them above the first 50. Use the arrow keys to move through the list, and press `Enter` to open the one you chose. The module opens at that entry, with every match on the page marked and a count such as "2 of 5 on this page". Select **Previous match** or **Next match** beside the count, or press `Enter` or `Shift+Enter` in the find field, to move between the matches. Typing again shows the list again. Press `Esc` or select **Clear** to clear the find and return to the find field, and press `Esc` again to close the module. The find also covers the town's people, places, and services, and the rows of a level's own wandering monster table.

### Place the adventure module beside the map

When the window has room, the module opens as a pane beside the map, between the tool rail and the dock. With the dock at its default width, the window needs 1512 pixels, or 1280 pixels when the page column or the dock is collapsed. The map, the dock, and the action bar stay usable, and selecting outside the pane doesn't close it. The pane makes the map narrower, and a narrow map shows less: the action bar shows fewer actions and puts the rest under **More**. In a narrower window, the module opens as a drawer over the page instead, and selecting outside the drawer closes it.

Close the pane with `Esc` while focus is in it, with **Close the adventure module** in its header, or with `Shift+M`. Focus returns to what had it when you opened the module, such as the status strip's button. If you resize the window past that width while the module is open, it keeps its page, your find, and your place on the page. If focus is outside the module when the window gets narrower, the module closes, and it opens at the same page next time.

**Resize the adventure module** is the bar between the pane and the map. Drag it, or focus it and use the keyboard:

- `Right Arrow` widens the pane by 16 pixels and `Left Arrow` narrows it by 16, or by 64 with `Shift`.
- `Home` makes the pane its narrowest, 360 pixels.
- `End` makes the pane cover the map.
- `Enter` closes the pane.

The pane never leaves the map narrower than 338 pixels. A width between that limit and the width that covers the map isn't available, so the bar jumps from the widest pane that leaves the map to the pane that covers it. While the pane covers the map, the map stays running behind it, the bar reads "Map covered" to a screen reader, and the header has **Show map**, which shows the map again at the width you had before. The pane opens covering the map again after you close and reopen it. The browser stores the width and whether the pane covers the map, and the lobby has its own.

Nothing uncovers the map on its own: an encounter, the party moving, or a ping leaves it covered, and the referee panel's **Now** tab and status strip show them. A screen reader still announces the party's arrival while the pane covers the map. When you act on the map yourself, the map shows first, at the width **Show map** gives. Choosing a map tool on the rail (measure, draw, erase, and the others), **Center map on party**, and a **Show on map** button each do this.

The pane starts 520 pixels wide. With the dock at its default width and the page column collapsed in a window 1440 pixels wide, that leaves the map 434 pixels. If you made the window narrower than the width you chose, the pane takes the widest width that leaves room and doesn't change what the browser stored.

## Read what the players read and what only you read

A room's key under **Now** and **Key**, and each treasure and feature in it, shows two kinds of text in two looks:

- **Text the players read:** The room's or the feature's description, on parchment in the same typeface as the players' room. A player reads a room's description when the party enters the room, and a feature's description once the feature comes into the party's sight, so a feature's description never names what a treasure holds or a trap the party hasn't found. The parchment has no heading. A screen reader names it "Players read".
- **Referee notes:** What the adventure's author wrote for you alone, such as what the monsters in a room are doing, what a chest holds, or how a trap is hidden. The notes sit under a whistle and the label **Referee notes**, beside a rule in the referee's colour. Players never receive them.

A room's notes follow its text for the players, before its monsters, treasure, and features. A room or a feature with no text of a kind shows nothing for it, with no empty box. On **Now**, a text for the players that runs past eight lines shows its first eight, with the last one fading, and **Show more** opens the rest. **Show less** closes it again. A text you open stays open while the party stays in the room, even when you switch tabs or close the panels, and moving the party to another room closes it. Referee notes on **Now** show in full, and **Key** shows every text in full.

**Key** prints each room's key number before its name. The number is the room's place in its level's list, counting from 1, and it matches the number on the referee map. The find field in **Key** matches each word you type anywhere in a word, ignoring capitals and accents, so "edouard" finds "Édouard" and "warden's" finds "Warden’s". It lists the rooms where every word matches the room's name, its text for the players, its referee notes, its monsters, its features' text and notes, its example trap, its ID, or a badge in its row, such as **Treasure** or **Unvisited**. A room listed for its name marks each match in its name, and a room listed for a badge shows that badge. A room whose text, notes, features, monsters, or example trap match opens with each match marked, unless the find lists more than 12 rooms. A room you had open before the find stays open while the find lists it. A room you open or close during a find stays that way until you change the words. Clearing the field puts the rooms back as they were before the find. A room listed for its ID alone shows no mark.

A treasure also shows **Still here** or **Emptied** beside its label and lists its contents after the notes, and a trap shows **Not found**, **Found**, **Sprung**, or **Disarmed**, which is what the players know of it. On the referee map, the tooltip of a treasure shows its description, what it holds (**Holds:**), the first 120 characters of its referee notes (**Referee notes:**), and **Unseen by the party.** until the party has seen it.

The room at the top of the page column always shows what the players see, even with the **Referee lens** on, so it never shows referee notes.

## Follow the party to a new place

**Now** never opens by itself, because you might be in the middle of a form on another tab. When the party moves to another room, to open ground outside every room, to another level, or to town while another tab of the referee panel is open, a dot appears on the **Now** tab. A screen reader reads the tab as "Current location, party moved", or "Now, party moved" when the tabs show their labels. The dot clears when you open **Now**, and it doesn't appear while **Now** is open.

When the party first enters a dungeon or a level, the players' story shows the dungeon's text and then the level's, each under its name. **Now** shows the same texts on a sheet above the room's key. A sheet with one text still shows its name. Each place's text that runs past eight lines shows its first eight, and **Show more** opens the rest. If the party lands in a room that has its own text, the room's text follows the sheet.

When the party first enters a dungeon whose author wrote referee notes for it, the dungeon's notes show under the dungeon's name, directly above the level's block, and run to four lines before **Show more**. They have no **Referee notes** label, because the dungeon's name heads them. A dungeon with no name is headed "The dungeon".

The sheet and the dungeon's notes leave **Now** when the party moves to another room or level or leaves the dungeon, and **Now** goes back to the room's text alone. The players find an arrival's text again in the story, under the line that says the party arrived, and in their journal.

## Read a level's notes

Below the room on **Now**, a block headed by the level's name, such as "The Undercroft" or "Level 2" for a level with no name, holds the level's referee notes and its wandering monsters. The notes have no **Referee notes** label, because the level's name heads them. Authors often open a level's notes with what every room on it shares, such as the walls, the doors, and the light.

Notes that run past four lines show their first four, with the last one fading, and **Show more** opens the rest. A level with no notes shows the author's **Narration notes** in their place, if it has any, the same way. Narration notes are directions for describing the level, such as its mood, and adventures written before levels had notes keep their level text there. A level with neither shows only its wandering monsters.

**Key** shows the same text, in full, in each level's closed block. See [Read a wandering monster table](#read-a-wandering-monster-table) for how the block is headed.

## Run the town

While the party is in town, the status strip shows the town's name and **In town**, and **Now** shows, in order:

1. The town's text for the players, on parchment, clamped to eight lines with **Show more**. A text you open stays open while the party stays in town.
2. The town's **Referee notes**, clamped to eight lines with **Show more**.
3. **Hooks**: the adventure's reasons for the party to go, which players don't see until you give them one. See [Add a hook to the journal](#add-a-hook-to-the-journal).
4. **People for hire**: everyone the adventure offers for hire and everyone else a search found. A badge says **Found**, **Not found**, **In the party**, or **Gone**. Someone is gone when they left the party or took offence at an offer. Open someone the party found to read their ability scores, hit points, and gear, and whose offers they refused. Under the list are the reputations and the ill will that make hiring harder.
5. **Companions**: the adventure's characters who can join the party, each with **Add companion** or a badge that says they joined or left.
6. **People and places**: the people to talk to and the things to use in town, each with its text for the players and its **Referee notes**.
7. **Services**: each place the adventure names, with a badge for its kind, such as **Temple**, and its text for the players. Any other services the adventure lists are under the places.

A part with no text doesn't show.

### Add a hook to the journal

1. On **Now** in town, select **Add to journal** under the hook.
2. In **Add a journal entry**, edit **Entry** if you want the hook in other words, such as a speaker's.
3. Optionally, type who gives the hook in **From**, such as "Mother Aldis". The players read "From Mother Aldis" above the entry. Leave it blank for no speaker.
4. Select **Add to journal**. **Cancel** or `Escape` closes the dialog and adds nothing.

The players read the entry in their journal and in the story. The hook then shows **In journal** in place of its button, for every referee at the table, even when you changed its words. If you restore a save made before you added the hook, the hook offers **Add to journal** again. To write any other journal entry, use **Add a journal entry** in **Act**.

## Read a level's name

A level is called by its name, such as "The Crypts", or by its number, such as "Level 2", when it has no name. When the adventure has two or more dungeons, the dungeon follows the level, such as "The Crypts in the priory on Corvane's Holm" or "Level 2 in the priory on Corvane's Holm", so a long name that gets cut short still says which level it is. A level named the same as its dungeon is named once.

These places name a level:

- **Status strip:** In a keyed room, the room's name with the level under it. Where the party isn't in a keyed area, the level's name, and **Now** says "The party isn't in a keyed area."
- **Key:** Each level's heading is its name, with its number under it, such as "Level 2", or with its dungeon and number when the adventure has two or more dungeons, such as "The priory on Corvane's Holm, level 2". A level with no name reads "Level 2", or "The priory on Corvane's Holm, level 2" with two or more dungeons.
- **Act:** Each area in a list of areas shows its level, and a named level shows its number too, such as "The Crypts, level 2", so you can pick by number. After you pick a cell on the map, the form says where it is, such as "The Undercroft, Gatehouse stair". A square outside every keyed area reads "unkeyed square", which covers a corridor, a dead end, and open ground alike.
- **Ways out:** A staircase, trapdoor, or passage says where it leads, such as "The Crypts, Foot of the night stair". A way to another dungeon names that dungeon too.
- **Quests:** A gate lists its level with its dungeon, such as "The Crypts in the priory on Corvane's Holm".

## Read a wandering monster table

**Now** shows the wandering monster check for the level the party is on, and **Key** shows it for every level. Open a level's closed block under its heading in **Key**. It is headed **Level notes and wandering monsters** for a level with notes and checks on, **Wandering monsters** for a level with checks on and no notes, and **Level notes** for a level with notes and checks off. A level's narration notes count as its notes when it has no notes of its own. A level with checks off and no notes has no block.

The block starts with how often the level checks, such as "Wandering monsters: 1 in 6 every 2 turns", or "every turn" when the interval is 1. On **Now**, a line under it counts the turns since the last check, such as "1 of 2 turns since the last check.", with a **Made noise** badge when the party made noise since then. A table's own name shows above the table when it says something the level's name doesn't.

The table prints as its author wrote it:

- **The first column** is headed by the dice the table rolls on, such as **1d20**, **2d6**, or **1d100**.
- **Each row** shows the totals it covers, such as "31 to 55", or a single total such as "2".
- **Number appearing** gives how many of the encounter come, as a fixed number or as dice.

A table written for a d20 can list a range of totals as one row per total. The block joins neighbouring rows that hold the same encounter into one range. It never joins a row that already covers a range.

A level whose author wrote no table rolls on the standard table for its dungeon level. The block then shows a link, **Standard table for dungeon level {n}**, with the standard table's rows under it. Select the link to open that table in the rules reference, in **Tables** under **Encounters**. If the rows are still loading, or the game service can't read them, the link opens the rules reference's wandering monster tables and no rows show under it.

A level with checks turned off shows "No wandering monsters on this level." and no table, even when the adventure wrote one. In **Key**, that line follows the level's notes in its **Level notes** block. A level with a chance of 0 in 6 and checks on still shows its check line, the counter, and its table, because `bxapi` still brings monsters to it after noise or under bright light.

The block doesn't show which row a check rolled. The encounter that opens on **Now** is the only sign.

## Read a rolled dungeon's stocking

In a dungeon rolled with **Roll a dungeon**, the game states what the dice put in each room. With the **Referee lens** on, **Key** and **Now** show it as badges:

- **Special:** A room that the dice left for you to design. Its badge has its own color here, in **Key**, and in the stocking table of the **Roll a dungeon** dialog. **Now** adds "You describe this room." when the party is in it.
- **Lair:** The level's lair.
- **Hidden:** A room whose only way in is a secret door.

**Key** shows the badges in each room's row and the dungeon's setting above the levels, such as "Setting: Temple". The find field in **Key** matches the words **Special**, **Lair**, and **Hidden**, as it matches every badge in a row, and a trap room's example trap. A trap room's example trap also shows with its trap control, as [Change a trap's state](#change-a-traps-state) describes. **Now** shows the same badges for the room the party is in. The badges work the same for a dungeon you added unread, because the server stores the stocking for referees. Players never receive it. When you restore a save, you see the stocking for the saved adventure. An older save that doesn't identify the adventure shows no stocking badges. See [Roll a dungeon](lobby-and-setup.md#roll-a-dungeon) for how to roll and read one.

## Change a trap's state

A room trap in the room's key, and a treasure trap under its treasure, has a control with **Armed**, **Disarmed**, and **Sprung**. It shows the state the game records, and choosing another state sends the ruling at once. Use it for a ruling the rules can't model, such as a pressure plate wedged with a spike. The trap doesn't need to be near the party, and nothing rolls.

- **Disarmed** and **Sprung** change what the players see only for a trap they know of. The room they see and its doors show **Trap disarmed** or **Trap sprung**, and their story shows no line, because the game sends players no event for your ruling. A trap they never met stays unknown to them, and its badge in your key reads **Not found**.
- **Armed** makes the party forget a trap they found. The room they see and its doors show no trap, and each member gets back the search that found it. The control says so while the party knows of the trap and the control isn't on **Armed**.
- Only you see your own line in the story, such as "The referee disarms the trap in the scriptorium." The game refuses a ruling on a room or cache that has no trap, and the refusal shows under the control.

For a trap room in a rolled dungeon, a line between the trap's text and the control names the SRD's example trap for the room, such as "Example trap: Falling block". It shows with the **Referee lens** on, and players never receive it.

### Rule on a trap the party doesn't see

Under the three states, **The party sees it** is checked. Clear it before you choose a state to change the trap without the party seeing it. The party's room, doors, and map keep showing the trap as the party last saw it. The box is checked again after each ruling, so a ruling that the party doesn't see is always a choice you make.

While what the party last saw differs from the state you set, a line under the control says what they believe, such as "The party last saw it armed."

## Change a member's hit points and conditions

Two forms in the **Party** group of **Act** carry out rulings that the rules don't cover. In both, pick the member first. Each member's entry shows the hit points the game records, or **dead**. The list includes the companions you run, whose hit points the players don't see.

- **Damage or heal a member:** With **Damage** chosen, enter the hit points to deal, choose an **Element** if the damage has one, and select **Destroys belongings** if a kill should destroy what the member carried. Select **Deal damage**. With **Heal** chosen, enter the hit points to restore, choose **Magical** or **Natural** for the **Kind of healing**, and select **Heal**. The amount clears after each ruling, and the member stays chosen. To roll the amount, see [Roll an amount](#roll-an-amount).
- **Set or clear a condition:** With **Set condition** chosen, pick a condition and choose **Until cleared** or **Rounds** for how long it lasts. With **Clear condition** chosen, the list shows every condition the member has. A condition that only your ruling keeps can be cleared. A condition that something else also keeps, such as a *sleep* spell or a monster's power, stays in the list but is unavailable, and its reason says that something other than your ruling keeps it. If the member has no condition, the list is unavailable and says so.

The players read these rulings as ordinary damage, healing, and condition lines, with no reason and no mention of you. The game refuses to heal a dead member, and the refusal shows under the form.

### Roll an amount

Three forms can roll an amount instead of taking a number: **Damage or heal a member**, **Give or take coins** (while giving), and **Advance time** (under **Custom amount**). Each has an **Amount** switch with **Fixed** and **Roll**. **Roll** replaces the number field with **Dice**, which shows an example expression: `2d6` for damage and healing, `1d6x100` for coins, and `1d4` for time. Coins add a **Coin** list for the kind of coin, and time adds a **Unit** list for rounds, turns, or days.

The field sends your expression as you type it, and the game decides whether it can roll it. When the game can't roll the expression, the **Dice** field says so and shows how to write one, such as `2d6`, `1d6+1`, or `1d6x100`. When the dice can roll too high or never reach the least amount, the field gives both numbers, such as "These dice can roll 9,900, and the limit is 100." **Roll dice**, **Spawn monsters**, and **Spawn an NPC party** say the same on their own dice fields. When the roll works, the outcome under the form says "The referee rolls" followed by the dice and the total, and then the line for what the roll did, such as "Flarg takes 4 damage." The switch stays where you set it for the next ruling, and the field clears after each one. The players read the damage, healing, or coin line and never the roll.

### Give a gem or jewellery

**Give a gem or jewellery** in **Act** puts one piece in a member's pack, for a reward that isn't coins. Choose the member, choose **Gem** or **Jewellery** for the **Kind**, and optionally enter a **Name**. Leave the name empty to name the piece by its kind. **Value** is **Roll** to let the game roll the piece's value, or **Set** to enter a value in gold pieces. **Weight** is **Usual** or **Set**, which takes a weight in coins. Select **Give**. The party can sell the piece at the **Treasure buyers**, like any other gem or jewellery. A line under the member warns you when you choose a companion you run, because the players don't see what that companion's pack holds.

### Rule on a monster group's morale

A monster group's heading in the monster roster has a **Morale** button. The roster is under **Monsters and referee tools** on the encounter panel and the battle board. **Morale** opens a small form where you enter a score from 2 to 12 and select **Set morale** (or press Enter in the field), so the group checks that score in place of its own. While a ruling stands, the heading shows a **Morale** badge with the score, and the form offers **Clear ruling**. A group that has escaped has no **Morale** button. The players never see your ruling. Your story line reads "The referee sets the goblins' morale to 9." or "The referee clears the ruling on the goblins' morale."

## Run retainers and companions

A retainer is someone a player character hired in town. The employer's player gives a retainer's orders, and every player sees the retainer's sheet. A companion is one of the adventure's characters, and joins when the adventure or you say so. You run a companion unless you hand them to a player, and players see only what the party can see of them.

**Act** has a group called **Retainers and companions** with an item for each of them in marching order, then **Add a companion** and **Reputation and ill will**.

### Rule on a retainer

A retainer's item shows their employer, their pay, what the party owes them, and the experience they keep. The players never see their loyalty score, which the item's title shows.

- **Check loyalty:** Enter a **Modifier** and select **Check loyalty**. The game rolls, and a retainer who fails deserts. The roll is in your story and not in the players'.
- **Set terms:** Changes the employer, the loyalty, the pay, or the share of experience, and marks a retainer as deserting. The form sends only what you changed. While it's open, the other fields keep up with the game, such as when the party pays what it owes.
- **Take control** and **Give control:** Moves the retainer's orders from the employer's player to you, and back.
- **Make player character:** Turns the retainer into a player character, who no longer works for anyone. You confirm it first.

A retainer who deserts during an encounter can only flee, and leaves the party when the encounter ends. While no player character stands, they stay and take orders.

### Add and run a companion

Open **Add a companion** and select **Add companion** beside the character, or use the same button on the **Now** tab. Each character can join once. During an encounter the button reads **Join after encounter**, and the game adds the companion when the encounter ends. **When the encounter ends** on the **Now** tab lists everyone who will join or leave.

A companion's item shows their true class and, when the adventure disguises them, the class the players see.

- **Takes orders from:** Hands the companion to a player character, or back to **The referee**. The player who gives the orders sees the companion's whole sheet. **Hand over** on the companion's sheet does the same.
- **Open sheet:** Opens the companion's sheet, which only you can read while you run them. With the lens on, it shows their true class, scores, and gear, and the class the players see when that's a different one.
- **Make a retainer:** Has the companion work for a player character on the terms you set.
- **Make player character:** Turns the companion into a player character.
- **Remove companion:** Takes the companion out of the party for good. During an encounter it reads **Leave after encounter**.

When a companion is disguised, bxvtt asks you to confirm before you hand them to a player character, make them a retainer, or make them a player character, because the players then see the companion's true class. The same question comes before those commands on the **All** tab. When the table's rules have players control companions, it also comes before you add a disguised companion to the party. If you take the companion back, the players' party list shows the disguise again, but they already know.

### Change how hiring goes

**Reputation and ill will** has each player character's reputation as an employer, from 0 to −2, and an **Ill will** switch for the town. Both make people less willing to accept an offer. The game sets them when an offer goes badly, and you can set or clear them yourself.

## Clear a room, reveal a hidden thing, and free a door

Each of these sits where you read the thing in **Key**, or in **Now** for the room the party is in.

- **Clear room:** An unresolved room with keyed monsters has **Clear room** beside **Spawn**. It asks first, because the monsters leave for good and no command brings them back. After you confirm, the room's badge reads **Resolved**, and a line marked **Referee only.** says so. The game refuses to clear a room while an encounter from that room is open. Clearing also ends the monsters' guard over the room's treasure.
- **Reveal and Hide:** A treasure or a way out that the author hid has a **Hidden** badge, which reads **Hidden, found** once the party has found it. **Reveal** marks it found, and the players' map and scene show it at once. **Hide** marks it not found, and the party can search for it again. The players get no story line for either ruling.
- **Stuck:** A door shows **Stuck** until something frees it, and **Unstuck** after that. **Unstick** frees it, and **Make it stick** undoes that. On the map, right-click the door and use **Stuck** under **Set door state**. Whether a door that the party forces stays free depends on the house rule **Doors stay unstuck** (see [Rules of play](lobby-and-setup.md#rules-of-play)).
- **Held and Wizard locked:** A door shows **Held** while a *hold portal* keeps it shut, with the time the hold ends on the line below, and **Wizard locked** while a *wizard lock* is on it. A badge reads in the magic color when the party knows of the spell, and in the referee color when only you know. **End hold** and **Lift wizard lock** end them. To place a hold or a lock, use **Change a door** in **Act**.

## Run the story

**Quests** lists the adventure's quests, flags, gates, and triggers in four sections that you can collapse. The search field at the top stays in view while you scroll. Type a name, a flag key, or any words from the author's text, and each section shows its matches and how many of its parts match, such as **1 of 4**. A search opens each section that has a match, even one you collapsed. You can close it again until you change the search, and the search doesn't change the sections you saved as open or closed.

- **Quests:** Each quest shows when it starts, the author's **Narration notes** for you, what the players read (**Offer** and **Completion**), and its objectives, rewards, and controls. A quest that can win the adventure says whether completing it is enough or the party must also be in town with no expedition under way. Each objective shows its own **Narration notes** and the **Reveal** and **Progress** text the players read.
- **Flags:** Each flag is listed by its key, exactly as the adventure writes it, such as `priory.sluice`, with its current value or **Not set**. Expand a flag to see every value the adventure uses, what sets or checks each one, and a **Set** button for each value. **Set** sends the value exactly as the adventure writes it, so a trigger or gate that checks it matches. **Set another value** opens a form for any other value, and the form offers the adventure's values as buttons. When a flag holds a value that the adventure never uses, its row shows **No match**. When the adventure reads a flag as a count, the flag also has an amount field and **Add**, which adds that amount to the count. The game refuses to add to a flag that holds text or true or false.
- **Gates:** Each door or way out that only opens on a condition is listed by where it is, such as "Stairs down in the flooded stair". Expand a gate to see what it needs, the flag's current value when it needs a flag, **Show on map**, a button that sets that flag, your **Narration notes**, and the **Refusal** and **Success** text the players read.
- **Triggers:** Each trigger is titled by the name the author gave it, or by its ID in words when it has no name, such as **Gashnak falls** for `gashnak_falls`, with what fires it on the line below. The search finds a trigger by its name and by its ID. Expand a trigger to fire it by hand with **Fire trigger**, which skips any part the game doesn't allow and tells you why, record it as fired without running it with **Mark fired**, and read what it does, **When it fires** (your text), its **Narration notes**, and the **Journal entry** the players read.

A name inside one part, such as a flag key in a trigger's consequences or a trigger in a flag's uses, is a link. Select it to open that part and move to it. Long author text shows its first lines with **Show more**. **Show IDs** adds each trigger's, quest's, and objective's ID and each gate's cell. Two triggers whose IDs read the same in words, such as `dup_x` and `dup.x`, always show their IDs after the title, and two gates with the same title show their cells. On a phone, **Show on map** closes the panels so the map you moved is in view.

Players never receive any of this. bxvtt sends the adventure document and the referee state only to referees.

## Run a battle on a grid

At a table whose **Battles** rule is **On a grid** (see [Rules of play](lobby-and-setup.md#rules-of-play)), a battle in a dungeon plays out on a map of squares. Players read the screen in [Fight a battle on a grid](../playing/encounters-and-battle.md#fight-a-battle-on-a-grid). `bxapi` still applies every rule and runs the monsters' turns inside the party's commands, so you don't move or roll for the monsters. This section covers what you do differently.

### Read the board with the lens

With the **Referee lens** on, the board shows what the party can't:

- **Invisible monsters:** The party sees every other monster on the battlefield, in the light or not. An invisible monster appears dimmed, marked with an eye-slash icon, and in the order strip in its place.
- **Hit points:** A bar shows over every monster, and the tip adds "{hp} of {max} hit points" and, for an unseen monster, "Invisible to the party", or "The party can't see it." for a monster that is invisible by nature.
- **Squares the party hasn't seen:** They are drawn darker, not hidden.

![The referee's board with the Referee lens on: a hit point bar shows at the feet of each of three goblins, and the Battle tab heading has the Referee lens badge](../images/grid-lens.webp)

The **Battle** tab adds the **Referee lens** badge to its heading, and the **Referee** tab shows the monster roster with hit points, morale, and the referee tools. With the lens off, your screen matches a player's. None of this reaches a player's browser.

### Start the rounds

Each round begins at the declare step, and a round never starts by itself. You can start any round, as the caller can, with **Start round** and its number in the action bar (`Ctrl+Enter`, or `Cmd+Enter` on macOS). **Resolve rounds automatically** applies only to battles fought by range, so the table settings show it disabled and keep its value. The button is unavailable while a declaration that a player saved would be refused, and the row says why, so the player or you can change it.

If another player still has a choice to make, **Start round** asks you to confirm. The question names the players who haven't finished giving orders and lists what each character gives up if you start. You can wait for their orders or start the round. The game skips seats you control, characters who **Declared nothing** and characters whose only choice is a guard against a gaze.

### Act for empty seats

You control every character, with the lens on or off. Select a character in the list on the **Battle** tab to declare for it and to take its turn. A seat set to **Empty seat (referee controls)** in **Seats** has no player, and the players see "Waiting for the referee" and the character's name during its turn. Between rounds, declare for those characters if they have something to declare, then take their turns as they come. A round of several acting characters ends with **End the party's turn** (`Shift+E`). It asks first when a character still has something to do.

### Act for a companion

You give the orders of a companion unless you hand them to a player's character. Turn on the **Referee lens** (`Shift+L`) to declare for the companion and take their turn, because their choices show what the players mustn't know, such as a thief whom the party takes for a fighter. With the lens on, the companion has the same controls as anyone else. With it off, your screen shows what the players see and reminds you to turn it on.

This works in a battle by range too. There, the companion has a row with **Actions**, and the round waits for you to declare. On a grid and by range, the players see whether you have declared, but not what. By range, the range track also shows them where the companion will stand once the declared moves are made, so a companion who closes in gives that away. On a grid, they see what the companion declared once the round starts.

When the companion is confused and doesn't make the round's saving throw, the game takes their turn, and you give no order. Everyone sees the **Confused** status and what the companion does. With the lens on, their card also tells you that they act without your orders. See [When a character is confused](../playing/encounters-and-battle.md#when-a-character-is-confused).

### Set the battlefield

In a dungeon the game draws the field from the dungeon map. On a hex the party fights on open ground. With **Battles** set to **On a grid**, you can supply a different field.

- Outdoors, open **Act** and select **Set** beside **Battlefield** during an encounter or a fight by range.
- In a dungeon, open **All** and choose **Set the battlefield** during the encounter.

Fill in the form and select **Set battlefield**.

- **Battlefield:** The map to fight on. Give its **Width** and **Height** in squares, the **Northwest corner**, the **Solid squares** that nobody can enter or see through, such as pillars, the **Walls** (the edges between squares that block movement and sight), and the **Exits** (the edges a combatant crosses to leave the battle).
- **Party's square:** The square the party forms up around, facing the monsters.
- **Monsters' square:** The square the monsters gather around.

![The referee sets a field 20 squares wide and 12 high and chooses starting squares for the party and the monsters](../images/set-battlefield.webp)

You can replace the field until the first round on the grid begins, including a surprise round. The game places the combatants again. Groups still approaching stay at their current distance. A field you supply has no doors. Only the exits you list lead out. A day of flight clears the field.

## Handle common table situations

### End an encounter peacefully or call off pursuit

When players talk their way past monsters or an encounter ends without a fight to the death:

1. Open **Now** (or select **End encounter** in **Act**, or expand **Monsters and referee tools** on the encounter panel).
2. Choose how the encounter concludes:
   - **Came to terms:** Settles the room's encounter permanently so those monsters do not reappear on future visits.
   - **Truce:** Ends the encounter, but leaves the area unresolved so the monsters are still there if the party returns.
   - **Broke off:** Ends a standoff or calls off pursuit without marking the room cleared.
3. Select **End encounter**.

The encounter closes for everyone. Unless the party fought a battle in the encounter, no summary appears. After a battle that you end with **Broke off**, the summary's title names both sides, such as **The party and the goblins part ways**.

### Award quest rewards, treasure, or experience

When the game completes a quest, it gives the rewards automatically. To complete a quest yourself, open **Quests** and expand the quest. Check whether the party wins on completion or needs to get back to town.

1. Under **Rewards**, check who receives each reward. Where the row offers a choice, select the recipient.
2. Select **Give** for each reward.
3. Select **Complete quest**. This marks the quest complete without giving any rewards.

When the party can no longer do what a quest asks, expand the quest and select **Fail quest**. The dialog asks first, because nothing brings a failed quest back. The players read the adventure's text about the failure, and the quest moves to **Failed** in their Journal. A quest can also fail by the adventure's own rule, which **Fails when** states under the objectives. Placing the party in an area counts as entering it, so a quest with that rule fails at once.

For ad-hoc awards at any time, open **Act** (**Quick actions**) and use **Give or take coins**, **Give or take an item**, or **Award experience** (which can award XP to **Every living member** or one character). To reward a gem or a piece of jewellery, use **Give a gem or jewellery** (see [Give a gem or jewellery](#give-a-gem-or-jewellery)). **Give or take coins** can roll the coins (see [Roll an amount](#roll-an-amount)). When a grant of coins could leave the member carrying too much to move, a line under the form names the member. The warning never blocks the grant.

Under basic encumbrance, **Carrying treasure** in **Act** lists each living member with a switch. Turn a switch on for a member you judge to carry a significant amount of treasure, and their movement rate drops at once. The action is absent under detailed encumbrance and when encumbrance is off, because the game ignores the judgment there.

### Add a character to a game in progress

When a player offers a character, it appears under **Waiting to join** at the top of the **Party** tab. Select **Add to party** to put it at the back of the marching order, in the owner's seat, or **Decline** to take it off the list. The game refuses the character while it is under a spell or condition or carries an item from another game, and in an encounter or a battle. A banner names the reason, and the character stays in the list.

To bring in one of your own characters, select **Add a character** under the marching order, choose a character, and select **Add to party**. It joins in your seat. The button works in town and while exploring, with the referee lens on or off, and it is unavailable during an encounter or a battle, with the reason. Players add their own characters the same way in town, without you. In any other mode, a player's button offers the character instead, and it waits for you under **Waiting to join**.

To take a member out of the party, open the member's sheet and select **Retire** for a living member or **Remove from party** for a dead one. Choose who takes the member's belongings, or **No one**. The member's retainers leave with them, and the dialog names each one. You can do this for any member, in town and while exploring. A player can retire their own living characters in town, and remove their own dead characters in town or while exploring. The game never removes the last member who is still standing, so add a replacement first.

A stored character you retire or remove stays on the roster under **Left the party**, with **Add back** and **Remove**. **Add back** puts the character at the back of the marching order again, in its owner's seat. In town, the owner can add it back too.

To let a member sit out a trip, turn on the referee lens, open their sheet in town and select **Leave in town**. They wait with their belongings except for items the adventure still needs. In the **Party** tab, find their name under **Waiting in town** and select **Bring back** while the party is in town. They return with the same player. If you award experience on return, anyone still waiting when the expedition ends gets no share. Anyone a fallen party leaves in town is gone for good.

A dead member counts toward the party limit until someone removes them. A companion due to join after an encounter already takes a place. When the party is full, **Add companion** and rewards that would add another member say "The party is full."

### Control retainers and companions

You can act for anyone in the party. [Run retainers and companions](#run-retainers-and-companions) says how to change whose orders someone follows. You can also do these for a player:

- **Choose a class:** Select **Choose a class** on the sheet of a normal human who has gained experience.
- **Promote:** When a player character dies, open the sheet of one of their living retainers and select **Promote**. The retainer becomes the new character of the player who gave them orders.

**Seats** in the **Table menu** lists only player characters. Under each one, "Also gives orders to" names the retainers and companions whose control goes with the seat, so assigning the seat to another player moves them too.

### Teleport the party

Open **Act** and select **Place the party**. No game time passes. You can place the party in town, in a dungeon or on the road while no encounter or battle is in progress.

- For a hex, choose **Hex**. Enter its four digits or select **Pick on map** and choose dry land. Select **Place party**. On the wilderness map you can also right-click a hex or press `Shift+F10` and choose **Place party here**.
- For a town, choose **Town**. If the map has several towns, choose one by name.
- For a dungeon room, you can also use **Place party here** in **Key** or on the referee map.

What happens on arrival depends on where the party was:

- **Outside the area, such as in another room, on another level, or in town:** Triggers for entering the area fire, and so do triggers for entering the level or the dungeon when the party crosses into it. Quests start or fail, and their objectives are revealed or completed. The room's monsters, its trap, and treasure that the game rolls for the room wait until the party moves inside the room. To bring the monsters in sooner, select **Spawn** followed by their name in the panel in **Act** or **Key**. The room keeps its own monsters until you clear it, so select **Clear room** after the fight, or the party meets them again.
- **From an expedition to town:** Select **End the expedition** to settle the trip on arrival. Otherwise the expedition stays open and the party can't set out again. You or whoever acts for the party can select **End the expedition** later in town. If you award experience on return, spending coin before the expedition ends can reduce the award.
- **In the same area:** Nothing happens on arrival, and the panel in **Act** and **Key** offers the monsters, each trigger, and each quest step for you to run.

### Cover for an absent player

Select **Seats** in the **Table menu** and set each absent player's character to **Empty seat (referee controls)** or assign them temporarily to another player. If the absent player was the caller, select **Table settings** in the **Table menu** and pick a new **Caller** on the **Running the table** tab. During a battle round, you can also declare for any character directly. In a battle by range, the footer of the battle board lists who still has to declare, by player and character. Select **Resolve now** to resolve the round before everyone has declared: each character without an action holds that round, except a deserting retainer, who flees. An action that someone already chose is never replaced, and bxvtt asks you to confirm first. While a character's action won't work, **Resolve now** and **Resolve round** are unavailable until someone chooses a different action for that character. In a battle on a grid, see [Act for empty seats](#act-for-empty-seats).

### Go on when only a retainer or a companion is left

When everyone else is dead or turned to stone, a notice at the top of the stage names the one person left, for you and the players. You decide how the game goes on:

- **A retainer whose orders you give:** Act for the party yourself. A retainer who was deserting stays until a player character stands again, and then leaves. To keep them after that, select **Set terms** with the lens on and clear **Deserting**. In town, when the temple can't raise anyone the party can pay for, **View saves** opens the saves, so you can restore an earlier one.
- **A companion you control:** Act for the party yourself. **Referee panel** opens the companion there.

### Fix a mistake

Pick the lightest tool that corrects the error:

- **Coins or items:** Use **Give or take coins** or **Give or take an item** in **Act**. **Take coins** takes coins by kind or, with **Take by** set to **Value**, a price in copper pieces that the member pays from any coins they carry, with change.
- **Hit points or conditions:** Use **Damage or heal a member** or **Set or clear a condition** in **Act**.
- **Door state:** Toggle the door in **Now**, use **Change a door** in **Act**, or right-click the door on the referee map (**Set door state**).
- **Wrong room or square:** Use **Place the party** in **Act**.
- **Clock:** **Advance time** moves the clock forward (without rolling wandering checks or counting as rest), and **Custom amount** can roll the span (see [Roll an amount](#roll-an-amount)). Moving time backward requires restoring a save.
- **Unintended battle or wipe:** Restore the most recent autosave.

## Save, restore, and return to the lobby

Any table member can make a save. Press `Ctrl+S` (`Cmd+S` on macOS) or open **Saves** in the **Table menu**. By default, you can keep 100 manual saves per table. Once the party goes on, the limit applies to each visit. When **Save automatically** is on, the server also retains the newest 10 autosaves whenever the party enters a dungeon, arrives in a town, changes dungeon levels, meets monsters, or enters battle while it explores or travels. That last autosave restores the moment before the action that started it.

Once the party goes on, you can restore only saves under **this visit** while you play. Earlier saves open from the roster. Between adventures you can read the list in **Saves**, but you have no current game to save or restore.

1. During play, open **Saves** in the **Table menu**. Select **Restore** beside a save. Leave **Save current game first** checked to save this moment before you restore.
2. On the end screen, select **Restore** beside one of the three newest saves for this game or visit. Select **All saves** or the button with the total, such as **All 12 saves**, for older saves.
3. In the lobby with the roster, select **Continue from a save**. **Current visit** marks a save that brings back a party you set aside.

The restored game opens for everyone, even if another referee still sees the error from a game that won't load. **Set out** uses the saved adventure. It opens the road on a wilderness map or offers the saved adventure’s dungeons when there’s no map. The browser closes [choices about the previous game](../playing/table-and-town.md).

If a restore fails, read the reason under **Couldn't restore the save** above the list. If the game service gives more detail, select **Full message** to read it.

Open the **More actions for** menu on any save row to **Rename**, **Export save** (downloads a `.bxsave.json` document, referee only), or **Delete**.

### A fallen party in town

After a loss, turn on the referee lens and select **Place in town** on the end screen to try a rescue. While the town page says **Fallen**, adding a character won't let the party set out. Until one of the fallen stands again, the party can't bring back a waiting member, end the expedition or win.

The notice offers the temple when the party can pay to raise someone. You can also use a referee command to help a fallen member or select **View saves** to restore an earlier game. With the lens on, **End the game** gives up the rescue for everyone and costs the party any experience still due for the expedition.

### Returning to the lobby resets roster characters

**Return to lobby** brings back the roster with the original character sheets. Before the party goes on, save the game yourself if you want to return with the experience, treasure, spells and losses from play. After the party goes on or carries on, **Return to lobby** makes a save for you. [Restore it from the roster](between-adventures.md#set-the-party-aside) to continue that visit.

To take the party straight into another adventure, choose [**Go on** or **Leave adventure**](between-adventures.md#take-the-party-on). If the party falls, **Carry on** lets you choose who takes over from among those waiting in town.
