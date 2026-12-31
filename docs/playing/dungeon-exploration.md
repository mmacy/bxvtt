---
title: Explore the dungeon
description: Read the dungeon map, manage light, move the party, handle doors and traps, and collaborate with map tools.
sidebar_position: 4
---

# Explore the dungeon

Once the party enters a dungeon, the page column on the left shows the room the party stands in with the story below it, and the map takes the middle of the screen. Each grid square measures 10 feet across, and the map reveals only cells and doors the party has discovered.

![Exploring the first level of The Drowned Bell, with the room at the left listing a treasure and its Take button, dropped goods with what lies there, and a door](../images/explore.webp)

## Read the map and controls

- **Party token:** A round token marks the party's square, with an arrow pointing in the direction the party faces.
- **Map toolbar (top right):** On a phone, the toolbar moves to the bottom left, as described under [Use the map on a narrow screen](#use-the-map-on-a-narrow-screen).
  - **Level selector:** Names the level the map shows, by the name the adventure gives it, or by its number (such as **Level 2**) when it has none. When the party has entered two or more dungeons, the dungeon's name follows the level's, as in **The Pan Halls in the Old Saltworks**. A name too long for the toolbar ends in an ellipsis, and hovering it shows the whole name. Once the party knows two or more levels, the name is a button: select it to switch the map to another level the party has visited. Its menu lists the levels under each dungeon's name, with a named level's number beside the name. While the map shows another level, a banner under the toolbar says where the party is, such as "The party is on another level, the Pan Halls.", and **Show party** takes the map back there. A level that is open to the sky shows a sun or a moon beside its name (**Open sky, day** or **Open sky, night**), and a level that is lit at every hour shows a sun (**Daylight**). See [Day, night, and open sky](#day-night-and-open-sky).
  - **Map menu:** Choose how the map looks (**Torchlit**, **Blueprint**, or **Parchment**), open **Pins**, show or hide the **Small map**, or select **Fit the map** to see everything the party has explored. The look and the small map apply only to your own browser. **Pins** lists every note pin on the current level, with buttons to center on a pin, read it, or **Add pin at party**. In a game with no referee, the menu also has **Add a pin**, which puts a note on the party's square.
  - **Light status:** Shows remaining light duration (such as `6 turns`), **No light** (`The party has no light.`), or **Darkness** (`Magical darkness covers the party.`). On a level that daylight lights, it doesn't warn of no light. While the map says **No light**, the top bar calls the torches and oil that the party carries spare, such as "6 hours spare", and shows no light badge when the party carries none. Click this button at any time to light a torch or lantern or put out an active light.
- **The room (top of the page column):** Names where the party stands and lists what the party perceives there, each with its action: stairs, passages, treasure, dropped goods, doors, and features. In a room the title is the room's name. Outside every room the title is the level's name, or its number (such as **Level 2**) when it has none, with the dungeon's name after it when the party has entered two or more dungeons. The room's text sits above the list. When the column can't show both, the text folds to two lines with **Show more**, and a list with rows that don't fit ends with its own **Show more**. When the party knows about a trap in the room, a **Trapped**, **Trap sprung**, or **Trap disarmed** badge appears beside the room's name. A stairway says which way it leads, and a trapdoor, chute, or passage says what it is, but none says where it takes the party. On a phone, the same title, text, and list are in the **scene panel** over the map (see [Use the map on a narrow screen](#use-the-map-on-a-narrow-screen)).
- **The story (below the room):** What has happened, newest last. See [Read the story](chat-journal-compendium.md#read-the-story). **Collapse the room and story** beside the room's name folds the whole column to give the map more space, and the folded strip counts what you haven't read.
- **Camera controls (bottom right):** Use **Zoom in**, **Zoom out**, **Centre on the party**, and **Follow the party** (which tracks the party automatically until you pan manually). During an encounter or a battle, they sit under the map toolbar.
- **Small map (bottom right):** A view of the whole level with a compass. It's closed until you open it from the **Map** menu. Click or drag on it to move the map.

## Use the map on a narrow screen

In a window narrower than 640 pixels, such as a phone, there is no room for the page column. The room moves to a scene panel over the map, and the story moves to the **Story** tab in the panels.

- **Map bar:** The level selector, the light status, and the **Map** menu move to a bar at the bottom left of the map, clear of the camera controls. A long level name ends in an ellipsis. Hover the name to read all of it, or select it to open the level menu. For a referee, the **Referee map** badge, the wandering monster chip, and the off-level banner stack above the bar.
- **Pins:** The list of pins opens above the bar and takes keyboard focus. Escape closes the list and returns focus to the **Map** button. The list stops below an open scene panel and scrolls inside its own box.
- **Small map:** It stays open only while the map is on screen, and your browser doesn't remember that you opened it here.
- **Scene panel:** The open panel takes at most half the height of the map, and the map moves so that the party's square stays visible below the panel. When the text or the list doesn't fit, one **Show more** opens both. While they're open, the panel covers the map controls, and they can't take keyboard focus until you select **Show less**. When you start picking a square or a target, the panel folds so that you can see the map, and it returns as you left it when the pick ends.

When the panel is folded, a button counts what's here and opens a menu of the actions. An emptied treasure doesn't count. The panel opens by itself when the party reaches a place for the first time and the place has text to read or something new to act on: a treasure, dropped goods, stairs, a trapdoor or chute, a feature, or a trap the party knows about. A door or a passage alone doesn't open it.

A panel you open yourself, with **Expand**, `I`, or the command palette, stays open until you select **Collapse**. A panel that opened by itself folds when you click the map or move the party yourself inside the same place. The first tap of a walk, which shows the way, leaves the panel open. Another player's move never folds your panel, and nothing folds it on a timer. Your browser remembers at each table whether you opened the panel yourself.

A referee with the referee lens on sees the same panel, but it doesn't open by itself. Select **Expand** to read it. With the lens off, the referee's panel behaves as a player's does.

## Arrive somewhere new

The room at the top of the page column always shows the place the party is in, so its title, text, and list change as the party moves. Between rooms, the title is the level's name and there might be no text.

On the party's first arrival at a dungeon or a level, the story shows the dungeon's text and then the level's, each under its place's name. On a phone, the scene panel shows them too. To read them again later, scroll the story back or open the **Journal** tab.

An adventure can change what a place says as the game goes on. When something reads differently from the last time your browser showed the place, a **Changed** badge marks the room's name or the thing's row, and a **New** badge marks a thing that wasn't there before. The badges go away the next time you press a key or click.

Press `I` to move keyboard focus to the room's name, so a screen reader starts reading at the place. If the column is folded, `I` opens it first. A screen reader announces each new place as the story words it, and on a first visit it reads the place's text after the announcement.

## Move, turn, and track time

In a game with no referee, anyone who plays a living character moves the party. At a table with a referee, the caller does, or anyone with a character when the referee allows it. The party moves one 10-foot square at a time:

- **Move and turn:** Press the up arrow key to move the party one square the way it faces. Press the left or right arrow key to turn the party a quarter turn, and the down arrow key to turn it around. A turn never moves the party, so to go east while the party faces north, press the right arrow key and then the up arrow key. You can also click an adjacent square with the **Select and move** (`V`) tool, which turns the party toward the square and steps onto it. A step toward a closed door opens the door, and the party stays where it is. Your next press or click goes through. If the game refuses to open the door, such as a stuck or locked door, the reason shows beside the party, as it does for a wall, and the party stays where it is. A step toward a door whose trap the party has seen spring stops before the door, because the trap can go off again, and the line beside the party reads "The door to the north is trapped." Open that door from its menu. A door whose trap the party found, or the referee disarmed, opens like any other.
- **Pan the camera:** Hold `Shift` and press an arrow key, hold `Space` and drag, middle-click and drag, or switch to **Pan the map** (`H`).

### Walk to a place you know

The party can walk to any place on its map that it knows a way to. At a table with a referee, only someone who can move the party can start a walk. There are three ways to start:

- **Click the map:** Point at a square to see the way as a line of dots, and click it. On a phone, tap the square once to see the way and again to walk.
- Open **Go to** (`G`) and choose a room the party has entered, the stairs or the exit.
- Press `Shift+R` to walk to the entrance along a known route on this level. At the entrance, press it again to **Return to town** or, in an adventure with a map, **Leave dungeon** and [march home](wilderness-travel.md#enter-and-leave-a-dungeon-or-town).

A walk is a series of ordinary moves, so time passes and torches burn as they do when you move one square at a time. While the party walks, the line above the actions shows where it is going. Select **Stop** or press `Esc` to end the walk where the party stands. Any other action you take also ends it.

The party keeps walking if it grows fatigued. If the party knows no way to the exit or a closed door bars the way, `Shift+R` tells you so.

A walk opens closed doors that the party has already been through. When it knows another way, it goes around a new door, a stuck or locked door, and a trap that sprang. It ends early when:

- The party reaches a closed door that it has never been through.
- The party enters a room for the first time, or a room reads differently from before.
- Something happens, such as an encounter or a light going out.
- The game refuses a move.
- Someone else acts for the party.

**Width** in the **Party** tab's **Marching order** section sets how many members stand side by side at most, from **As the space allows** to the widest the game accepts. A game with no referee starts at **2 abreast**, or at **As the space allows** when the party has one member. When that party grows, such as when you hire a retainer, **As the space allows** changes to **2 abreast**, even if you chose it. Any other width stays. A game with a referee starts at **As the space allows**, which puts the whole party in the front rank in an open space. A narrow space can make the rows narrower still. The party can change it in town and while exploring, and it is unavailable during an encounter, with the reason.

The party moves at the speed of its slowest member. A member who carries too much to move can't move at all, so the whole party can't move. The **Party** tab then shows **Can't move** and an **Overloaded** marker on each such member, and a move is refused with a sentence that names them. Open the marker's inventory and give coins or gear to a member who can carry more, or drop some. You can't exchange coins outside town.

Dungeon actions advance the game clock in the top bar, which reads the day and the time of day. A lit torch or lantern burns down as turns pass, and the light status shows how much light is left. The game rolls for wandering monsters as turns pass, and the story reports what the party meets. Under the default rules, a party that goes six turns without a rest is fatigued and fights worse, and a **Fatigued** badge in the **Party** tab says so. Rest (`Z`) for a turn in every hour to prevent it.

## Day, night, and open sky

Each level has a kind of light, and the adventure's clock decides whether it is day. A level open to the sky is lit by day and dark at night, so the party needs its own light at night. A level with daylight is lit at every hour. The sun or moon beside the clock in the top bar shows whether it is day or night now.

In the dark, the ring around the party shows how far its light reaches. If several lights burn, the map shows the one that reaches farthest. A spell or a glowing sword can light the way. A torch in a pack gives no light.

On a level that daylight lights:

- **The map:** Every square the party has explored shows at full brightness, with no darkness around the party and no ring around its light. At dusk the map darkens over about a second to what the party's light shows, or to darkness when nothing burns, and at dawn the darkness fades out again. If you reduce motion (see [Sound and motion](table-and-town.md#sound-and-motion)), it changes at once.
- **The warnings:** The map's light status and the light badges in the top bar and the party panel don't warn that the party has no light. A light that burns still shows its time left.
- **A battle that crosses dusk or dawn:** The map, the light status, and the clock change when your playback of the round reaches that moment, not before.
- **The story:** On an open-sky level, the story says "Dawn breaks." and "Dusk falls." when the clock reaches those hours. On any other level, you learn the time from the clock.

The Toll at Crookback Bridge uses open sky and darkness. See [Included and custom adventures](../adventures/included-adventures.md#the-toll-at-crookback-bridge).

## Exploration actions

| Action | Shortcut | What it does |
| --- | --- | --- |
| **Search** | `S` | Choose secret doors, room traps, or construction tricks, then pick the character who searches. A character who already searched here for that kind, or who can't see or can't act, is unavailable, with the reason. A kind that no character can search stays in the menu, unavailable, with the reason. |
| **Listen** | `L` | Listen for sound behind a closed door adjacent to the party's square (works on any side of your square, regardless of facing). A character who already listened at that door, or who can't see or can't act, is unavailable, with the reason. When no character can listen, the button is unavailable and says who already did. |
| **Light** | `T` | Light a torch or lantern, set fire to dropped oil, or put out a character's light. A character with a tinder box keeps striking until the torch catches, in one action, and the story says how many tries it took. The action stops when something interrupts it, such as a monster, and the story says the tinder box didn't catch. |
| **Rest** | `Z` | Open the rest card with **Turn** chosen, and select **Rest** or press `Enter`. You can choose **Night** or **Full day** instead. The card shows when the rest ends and what it restores, as [in town](table-and-town.md#rest-and-prepare-spells). It also says when monsters can interrupt the rest, and when the party's food or water won't last. You can rest anyway. |
| **Go to** | `G` | Choose a place on the level for the party to [walk to](#walk-to-a-place-you-know). The button is unavailable when the party knows no way to another place. |
| **Return to town** or **Leave dungeon** | `Shift+R` | At the entrance, look under **Things here** or open the map menu on the party's square. Elsewhere on the level, [walk to the entrance](#walk-to-a-place-you-know). |
| **More** | `M` | Change facing, open character sheets to equip/drop/give items, prepare or learn spells, cast a spell, or use an item. |

The room's list has the buttons for treasure, dropped goods, and stairs. `U` takes the stairs, trapdoor, or chute that the party stands on.

Right-click any square, wall, or door on the map (or press `Shift+F10` with the map focused) to open a context menu with the actions valid at that spot.

### Use a lever, a shrine, or a ferryman

Some things in a room have a use, such as a lever to pull or a ferryman to pay. The room's list shows what the party can do with each:

- **One use:** The button has the adventure's words, such as **Ring the bell**.
- **Several uses:** **Use** opens a menu of them.
- **A price:** It follows the use, such as "Leave an offering, 5 gp and 2 torches". The whole party pays, in coins, items, or both. A use that the party can't pay for is unavailable, with the reason.
- **Who does it:** When some of the characters you give orders to can do it and others can't, choose who does it. Otherwise the first character in marching order who can act does it.

A use can appear or go away as the adventure goes on. A new one has a **New** badge until your next click or key. While the party meets monsters that aren't calm, the buttons are unavailable. Beside calm ones, you can still use what's in the room.

### Doors

Step toward a closed door to open it (see [Move, turn, and track time](#move-turn-and-track-time)). Stand next to a door and right-click it on the map, or open the **Door** menu in the room's list, for every door action:

- **Open door** or **Close door** for unlocked, unstuck doors.
- **Force door** to have a party member shoulder a stuck door. The menu lists each member's `X in 6` chance, the best first.
- **Pick lock** to have a thief attempt a locked door with thieves' tools. It stays on every closed door until the party learns the door isn't locked, because the game doesn't say whether a door has a lock. A thief who tries a door with no lock is told so. A thief who failed to pick a lock can't try it again until they gain a level, and the entry says so. A thief who can't try, such as one without thieves' tools or one who can't see or can't act, is unavailable, with the reason, and when none is left the entry is unavailable and says why.
- **Listen at door** to spend a turn listening for monsters beyond. A character who already listened at this door is unavailable, with the reason. The door's row says whether someone heard a noise. When nobody has, it names the characters who listened, as in "Sorrel heard nothing at the door." Something can still be beyond a quiet door. The line goes when the door opens.
- **Wedge shut with a spike** or **Wedge open with a spike** using iron spikes.

When the party finds a door stuck or locked, the door stays shut. Everyone sees what the party learned, even after a reload. In a game with no referee, the room lists **Stuck**, **Locked** or both beside the door.

A thief who picks a door with no lock learns that it isn't locked, and **Pick lock** leaves that door's menu. A door that a party member holds shut with *hold portal* shows a **Held** badge in its row and a band across its line on the map, and a door the party knows is wizard locked shows a **Wizard locked** badge and a keyhole in the magic colour. **Open door** and **Force door** stay in the menu of a held door, because a character far above the caster can still force it, and the game says when it refuses. **Pick lock** leaves the menu of a door the party knows is wizard locked. A trap the referee disarms shows as **Trap disarmed**, and a trap the referee arms again is forgotten until a search finds it. A door the party knows belongs to a trapped room shows a trap mark on its line, **Trapped**, **Trap sprung**, or **Trap disarmed** in its row, and a line in its tooltip. The game doesn't say which side of the door is trapped, so the mark sits on the door itself. When the room's own **Trapped** or **Trap sprung** badge already shows the same state, the door's row leaves its badge out.

A search for room traps also covers the floor just past an open side of the party's square. A trap found there shows a trap mark on that side of the map, and the room lists it as "A trap lies beyond the east side." with its badge. The party walks around a trap it has found.

### Door spells

*Knock*, *hold portal*, and *wizard lock* go at a door beside the party. In the cast dialog, and in the dialog that reads a scroll, the **Door** list offers each closed door on a side of the party's square, such as "The door to the north". With one closed door, the dialog chooses it for you. When no door beside the party is closed, the list is unavailable and **Cast** says why. A battle can't aim a spell at a door, so the battle board doesn't offer these spells.

### Treasure and traps

Each treasure the party can see appears in the room's list as a row that leads with its description, before anyone opens it. The description says what the treasure looks like, not what it holds. A treasure with no description reads **Treasure lies here.**, or **Treasure 1 lies here.**, **Treasure 2 lies here.**, and so on when several lie in sight.

A row shows a badge once the party knows about its trap: **Trapped** for a trap the party found, **Trap sprung**, or **Trap disarmed**. The game never says whether a treasure has a trap the party hasn't found. Once the party takes a treasure, its row stays on the list with an **Emptied** badge and no buttons, so you can see what the party already opened. Its map tooltip is titled **Treasure** and says "Emptied."

A treasure that the monsters the party met in its room still guard shows a **Guarded** badge. Its **Take** button stays, unavailable, with the reason, and it has no **More** menu. Once the monsters are slain, routed, or cleared by the referee, the badge goes and the buttons work.

A search for secret doors can also find a hidden treasure or a hidden way, such as a trapdoor. The map and the room's list show it as soon as the search finds it.

A treasure the party can see but can't reach from where it stands says **Step closer to reach it.** and has no buttons. Move onto its square, or into the room it belongs to, and the buttons appear.

A treasure in reach has a **Take** button and a **More for this treasure** menu (**More for** followed by the start of the description when several treasures lie here):

- **Take** divides the treasure across the party. When the party has found a trap on it, the button reads **Take anyway**, so the table decides whether to try to disarm it first. If you aren't allowed to act for the party, the button is unavailable and its tooltip says who can.
- **Give all to one member** (in the **More** menu, when more than one character is alive) assigns the treasure to one character.
- **Check for traps** lets a thief inspect a treasure that has no known trap, and **Disarm trap** lets a thief try to disarm one the party has found. Each lists only thieves. A thief who already checked this treasure or tried to disarm its trap, can't see, or can't act is unavailable, with the reason, and when none is left the action stays in the menu, unavailable, with the reason.

`Shift+G` moves keyboard focus to the first treasure or dropped goods in the room's list. Dropped goods, such as what a fight leaves on the floor, appear as their own row, "Dropped goods", with a **Pick up** button. A second line lists what lies there, coins first, such as "30 gold pieces, 2 vials of holy water, a torch, and a potion". The map's tooltip for dropped goods lists the same things, one per line.

Items read by the names the party knows. A magic item the party hasn't identified reads by what it looks like, such as "a potion", until someone identifies it. An item the party has no name for reads "something".

## Collaborate with map tools

Switch tools from the left-hand tool rail or by pressing their single-letter shortcuts. In a game with no referee that you play with friends, the rail has **Measure**, **Ping**, **Draw**, and **Erase**, and **Add a pin** is in the **Map** menu. When you play alone, there is no rail.

- **Select and move** (`V`): Click adjacent squares to step, click a farther square to walk there, click a door to open it, and drag to pan.
- **Pan the map** (`H`): Drag the map freely without clicking cells or doors.
- **Measure** (`R`): Drag from square to square to measure distance in squares and feet. Measurements appear only on your screen.
- **Ping** (`P`): Click any spot to pulse a ring in your player color for everyone at the table (`Alt`+click or long-press works from any tool). A screen reader announces a ping from someone else, and names the level or the dungeon when the ping isn't on the level your map shows.
- **Draw** (`D`): Drag freehand lines in your player color, visible to everyone on mapped levels until erased.
- **Pin a note** (`N`): Place a numbered pin with a note up to 280 characters that anyone can read on hover or from **Pins** in the **Map** menu.
- **Erase** (`E`): Click or drag across drawings to remove them. You can erase strokes you drew. A referee can erase any stroke or clear a level.

### Use map tools from the keyboard

When you focus the map canvas while using **Measure** (`R`), **Ping** (`P`), or **Pin a note** (`N`), a highlighted cell cursor appears at the party's square:

- Press the **arrow keys** to move the cursor cell by cell (the map announces the room, the position, and anything lying on the square, such as treasure, dropped goods, stairs, and doors, to screen readers).
- Press `Enter` to drop a ping, create a pin, or start and finish a ruler measurement.
- Press `Esc` to clear a measurement or hide the cursor.
