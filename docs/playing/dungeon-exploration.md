---
title: Explore the dungeon
description: Read the dungeon map, manage light, move the party, handle doors and traps, and collaborate with map tools.
sidebar_position: 3
---

# Explore the dungeon

Once the party enters a dungeon, the central stage displays the explored map in **Exploring** mode. Each grid square measures 10 feet across, and the map reveals only cells and doors the party has discovered.

![Exploring the first level of The Drowned Bell in the blueprint map theme, with the scene panel listing a treasure and its Take button, dropped goods with what lies there, and a door](../images/explore.webp)

## Read the map and controls

- **Party token:** A red circular token marks the party's square, with an arrow pointing in the direction the party faces.
- **Map toolbar (top right):** On a map narrower than 800 pixels, such as a phone or a window with the dock open, the toolbar moves to the bottom left, as described under [Use the map on a narrow screen](#use-the-map-on-a-narrow-screen).
  - **Level selector:** Names the level the map shows, by the name the adventure gives it, or by its number (such as **Level 2**) when it has none. When the party has entered two or more dungeons, the dungeon's name follows the level's, as in **The Pan Halls in the Old Saltworks**. A name too long for the toolbar ends in an ellipsis, and hovering it shows the whole name. Once the party knows two or more levels, the name is a button: select it to switch the map to another level the party has visited. Its menu lists the levels under each dungeon's name, with a named level's number beside the name. While the map shows another level, a banner under the toolbar says where the party is, such as "The party is on another level, the Pan Halls.", and **Show party** takes the map back there. A level that is open to the sky shows a sun or a moon beside its name (**Open sky, day** or **Open sky, night**), and a level that is lit at every hour shows a sun (**Daylight**). See [Day, night, and open sky](#day-night-and-open-sky).
  - **Map themes:** Choose **Blueprint map**, **Torchlit map**, or **Parchment map**. Your choice applies only to your own browser.
  - **Pins:** Lists every note pin placed on the current level, with buttons to center on a pin, read it, or **Add pin at party**.
  - **Light status:** Shows remaining light duration (such as `6 turns`), **No light** (`The party has no light.`), or **Darkness** (`Magical darkness covers the party.`). On a level that daylight lights, it doesn't warn of no light. Click this button at any time to light a torch or lantern or put out an active light.
- **Scene panel (top left):** Names where the party stands and lists what the party perceives there, each with its action: stairs, passages, treasure, dropped goods, doors, and features. In a room the title is the room's name. Outside every room the title is the level's name, or its number (such as **Level 2**) when it has none, with the dungeon's name after it when the party has entered two or more dungeons. The room's text, and on a first arrival the dungeon's and the level's, sit above the list (see [Arrive somewhere new](#arrive-somewhere-new)). When the party knows about a trap in the room, a **Trapped**, **Trap sprung**, or **Trap disarmed** badge appears beside the room's name, and it stays there when the panel folds. A stairway says which way it leads, and a trapdoor, chute, or passage says what it is, but none says where it takes the party. [Arrive somewhere new](#arrive-somewhere-new) says when it opens and folds. When it's folded, a button counts what's here (**1 thing here**, **3 things here**) and opens a menu of the actions. On a phone-width screen, the button shows an icon and the number, so the room's name has more space. An emptied treasure doesn't count. A place with nothing to read and nothing listed shows the title alone, with nothing to fold.
- **Bottom-right camera controls and minimap:** Use **Zoom in**, **Zoom out**, **Fit map**, **Center on the party**, and **Follow the party** (which tracks the party automatically until you pan manually), plus the collapsible minimap and compass.

## Use the map on a narrow screen

The map changes its controls when the map itself is narrower than 800 pixels. That is the case on a phone, and on a larger window when the dock or the adventure module takes most of the width.

- **Map bar:** The level selector and the light status move to a bar at the bottom left of the map, clear of the camera controls. The bar's width has room for about 226 pixels of text at a phone's width, so a long level name ends in an ellipsis. Hover the name to read all of it, or select it to open the level menu. For a referee, the **Referee map** or **Player view** badge, the wandering monster chip, and the off-level banner stack above the bar.
- **More map options:** The camera controls end with **More map options**. Its menu has the map style (**Blueprint map**, **Torchlit map**, **Parchment map**) and **Pins**, which opens the list of pins above the button and moves focus into it. Escape closes the list and returns focus to the button. The list stops below an open scene panel and scrolls inside its own box.
- **Minimap:** The minimap starts as the **Show minimap** button, whatever you chose before. Select the button to open the minimap until the map widens or you collapse it again. A narrow map doesn't remember that choice, so your saved choice applies again when the map widens.
- **Scene panel:** The open panel takes at most half the height of the map, and the map moves so that the party's square stays visible below the panel. While you read a long text with **Show more**, the panel covers the map controls, and they can't take keyboard focus until you select **Show less**. When you start picking a square or a target, the panel folds so that you can see the map, and it returns as you left it when the pick ends.

## Arrive somewhere new

The scene panel opens by itself when the party reaches a place for the first time and the place has text to read or something new to act on: a treasure, dropped goods, stairs, a trapdoor or chute, a feature, or a trap the party knows about. A door or a passage alone doesn't open it. When the party returns to a place it has visited, the title and the list change, and the panel stays open or folded as you left it. Entering a dungeon from town counts as an arrival too. When a fight starts as the party steps into a new place, the panel opens after the fight to show the place's text. After any other fight, it's open or folded as it was before. When you load or reload the page, the panel opens if the place has text.

A panel you open yourself, with **Expand**, `I`, or the command palette, stays open until you select **Collapse**. Moving the party, clicking the map, and entering a new place don't fold it, and in a new place the title, the text, and the list change. A panel that opened by itself folds when you click the map or move the party yourself inside the same place. To keep one open, press `I`, or select **Collapse** and then **Expand**. Another player's move never folds your panel, and nothing folds it on a timer. If you made the panel tall with **Show more**, it returns to its usual height when you move the party yourself or the party enters a new place. Your browser remembers at each table whether you opened the panel yourself, so a reload keeps it open, and another person who uses the same browser starts without that. After **Collapse**, the next first arrival with text opens the panel by itself again. A fight's summary still folds the panel and puts it back as it was.

On the party's first arrival at a dungeon or a level, the panel shows the dungeon's text, then the level's, then the room's, each on parchment. Each text sits under its place's name, except a level's text shown alone while the party is outside every room, because the panel's title already names the level there. These arrival texts stay while the party stays where it arrived, outside every room or in the room it landed in. They leave the panel when the party enters another room, goes to another level, or leaves the dungeon. To read them again, open the **Journal** tab.

When the text is taller than the panel, the panel scrolls, and **Show more** under the text makes the panel as tall as the map. Select **Show less** to return it to its usual height. The list of what's here stays under the text at either height. Folding the panel ends the tall view, and a reload doesn't keep it.

Press `I` to open the scene panel and move keyboard focus to its title, so a screen reader starts reading at the place. A screen reader announces each new place as the feed words it, and on a first visit it reads the place's text after the announcement.

A referee with the referee lens on sees the same panel, but it doesn't open by itself. Select **Expand** to read it. With the lens off, the referee's panel behaves as a player's does.

## Move, turn, and track time

If you are the caller (or if **Anyone with a character** is enabled), move the party one 10-foot square at a time:

- **Move and turn:** Press the up arrow key to move the party one square the way it faces. Press the left or right arrow key to turn the party a quarter turn, and the down arrow key to turn it around. A turn never moves the party, so to go east while the party faces north, press the right arrow key and then the up arrow key. You can also click an adjacent square with the **Select and move** (`V`) tool, which turns the party toward the square and steps onto it. A step toward a closed door opens the door and steps through it. If the game refuses to open the door, such as a stuck or locked door, the reason shows beside the party, as it does for a wall, and the party stays where it is. At a stuck or locked door, the reason also names what the door's menu offers you now, such as "The door is locked. To go through, choose Pick lock or Force door." **Pick lock** appears in that sentence only when one of your characters can try the lock. A step toward a door whose trap the party has seen spring stops before the door, because the trap can go off again, and the party reads "The party stops at the trapped door to the north. To go through, choose Open door." Open that door from its menu. A door whose trap the party found, or the referee disarmed, opens like any other.
- **Pan the camera:** Hold `Shift` and press an arrow key, hold `Space` and drag, middle-click and drag, or switch to **Pan the map** (`H`).

**Width** in the **Party** tab's **Marching order** section sets how many members stand side by side at most, from **As the space allows** to the widest the game accepts. A narrow space can make the rows narrower still. The party can change it in town and while exploring, and it is unavailable during an encounter, with the reason.

The party moves at the speed of its slowest member. A member who carries too much to move can't move at all, so the whole party can't move. The **Party** tab then shows **Can't move** and an **Overloaded** marker on each such member, and a move is refused with a sentence that names them. Open the marker's inventory and give coins or gear to a member who can carry more, or drop some. You can't exchange coins outside town.

Dungeon actions advance the game clock in the top bar, which reads the day and the time of day. A lit torch or lantern burns down as turns pass, and the light status shows how much light is left. The game rolls for wandering monsters as turns pass, and the feed reports what the party meets. Rest (`Z`) when your referee calls for it, as the B/X rules for dungeon exploration describe.

## Day, night, and open sky

Each level has a kind of light, and the adventure's clock decides whether it is day. A level open to the sky is lit by day and dark at night, so the party needs its own light at night. A level with daylight is lit at every hour. The sun or moon beside the clock in the top bar shows whether it is day or night now.

On a level that daylight lights:

- **The map:** Every square the party has explored shows at full brightness, with no darkness around the party and no ring around its light. At dusk the map darkens over about a second to what the party's light shows, or to darkness when nothing burns, and at dawn the darkness fades out again. If you reduce motion (see [Sound and motion](table-and-town.md#sound-and-motion)), it changes at once.
- **The warnings:** The **No light** badge, the map's light status, and the party panel's light badge don't warn that the party has no light. A light that burns still shows its time left.
- **A battle that crosses dusk or dawn:** The map, the light status, and the clock change when your playback of the round reaches that moment, not before.
- **The feed:** On an open-sky level, the feed says "Dawn breaks, and the party can see by daylight." and "Dusk falls, and the daylight fades." when the clock reaches those hours. On any other level, you learn the time from the clock.

The Toll at Crookback Bridge uses open sky and darkness. See [Included and custom adventures](../adventures/included-adventures.md#the-toll-at-crookback-bridge).

## Exploration actions

| Action | Shortcut | What it does |
| --- | --- | --- |
| **Search** | `S` | Choose secret doors, room traps, or construction tricks, then pick the character who searches. The list leaves out a character who already searched here for that kind, and a character who can't see or can't act. A kind that no character can search stays in the menu, unavailable, with the reason. |
| **Listen** | `L` | Listen for sound behind a closed door adjacent to the party's square (works on any side of your square, regardless of facing). The list leaves out a character who already listened at that door, and a character who can't see or can't act. When no character can listen, the button is unavailable and says who already did. |
| **Light** | `T` | Light a torch or lantern, set fire to dropped oil, or put out a character's light. A character with a tinder box keeps striking until the torch catches, in one action, and the feed says how many tries it took. The action stops when something interrupts it, such as a monster, and the feed says the tinder box didn't catch. |
| **Rest** | `Z` | Rest for one turn, a night, or a full day inside the dungeon. |
| **Treasure** / **Dropped goods** | `G` | Appears when treasure or dropped goods are in reach. |
| **Go down the stairs** / **Climb the stairs** | `U` | Appears when the party stands on stairs, a trapdoor, or a chute between levels. |
| **Return to town** | `Shift+R` | Appears when the party stands on the dungeon entrance cell. The scene panel lists it under **Things here**, and the map's menu on the party's square offers it. |
| **Other** | `M` | Change facing, open character sheets to equip/drop/give items, reorder the party, prepare or learn spells, cast a spell, or use an item. |

Right-click any square, wall, or door on the map (or press `Shift+F10` with the map focused) to open a context menu with the actions valid at that spot.

### Doors

Step toward a closed door to open it and walk through (see [Move, turn, and track time](#move-turn-and-track-time)). Stand next to a door and click it on the map, right-click it, or open the **Door** menu in the scene panel for every door action:

- **Open door** or **Close door** for unlocked, unstuck doors.
- **Force door** to have a party member shoulder a stuck door (each member's `X in 6` chance is listed).
- **Pick lock** to have a thief attempt a locked door with thieves' tools. It stays on every closed door until the party learns the door isn't locked, because the game doesn't say whether a door has a lock. A thief who tries a door with no lock is told so. A thief who failed to pick a lock can't try it again until they gain a level, and the entry says so. The list leaves out a character who can't try, such as one without thieves' tools or one who can't see or can't act, and when none is left the entry is unavailable and says why.
- **Listen at door** to spend a turn listening for monsters beyond. A character who already listened at this door isn't listed.
- **Wedge shut with a spike** or **Wedge open with a spike** using iron spikes.

A thief who picks a door with no lock learns that it isn't locked, and **Pick lock** leaves that door's menu. A door that a party member holds shut with *hold portal* shows a **Held** badge in its row and a band across its line on the map, and a door the party knows is wizard locked shows a **Wizard locked** badge and a keyhole in the magic colour. **Open door** and **Force door** stay in the menu of a held door, because a character far above the caster can still force it, and the game says when it refuses. **Pick lock** leaves the menu of a door the party knows is wizard locked. A trap the referee disarms shows as **Trap disarmed**, and a trap the referee arms again is forgotten until a search finds it. A door the party knows belongs to a trapped room shows a trap mark on its line, **Trapped**, **Trap sprung**, or **Trap disarmed** in its row, and a line in its tooltip. The game doesn't say which side of the door is trapped, so the mark sits on the door itself. When the room's own **Trapped** or **Trap sprung** badge already shows the same state, the door's row leaves its badge out.

A search for room traps also covers the floor just past an open side of the party's square. A trap found there shows a trap mark on that side of the map, and the scene panel lists it as "A trap lies beyond the east side." with its badge. The party walks around a trap it has found.

### Door spells

*Knock*, *hold portal*, and *wizard lock* go at a door beside the party. In the cast dialog, and in the dialog that reads a scroll, the **Door** list offers each closed door on a side of the party's square, such as "The door to the north". With one closed door, the dialog chooses it for you. When no door beside the party is closed, the list is unavailable and **Cast** says why. A battle can't aim a spell at a door, so the battle board doesn't offer these spells.

### Treasure and traps

Each treasure the party can see appears in the scene panel as a row that leads with its description, before anyone opens it. The description says what the treasure looks like, not what it holds. A treasure with no description reads **Treasure lies here.**, or **Treasure 1 lies here.**, **Treasure 2 lies here.**, and so on when several lie in sight.

A row shows a badge once the party knows about its trap: **Trapped** for a trap the party found, **Trap sprung**, or **Trap disarmed**. The game never says whether a treasure has a trap the party hasn't found. Once the party takes a treasure, its row stays on the list with an **Emptied** badge and no buttons, so you can see what the party already opened. Its map tooltip is titled **Treasure** and says "Emptied."

A treasure that the monsters the party met in its room still guard shows a **Guarded** badge. Its **Take** button stays, unavailable, with the reason, and it has no **More** menu. Once the monsters are slain, routed, or cleared by the referee, the badge goes and the buttons work.

A search for secret doors can also find a hidden treasure or a hidden way, such as a trapdoor. The map and the scene panel show it as soon as the search finds it.

A treasure the party can see but can't reach from where it stands says **Step closer to reach it.** and has no buttons. Move onto its square, or into the room it belongs to, and the buttons appear.

A treasure in reach has a **Take** button and a **More for this treasure** menu (**More for** followed by the start of the description when several treasures lie here):

- **Take** divides the treasure across the party. When the party has found a trap on it, the button reads **Take anyway**, so the table decides whether to try to disarm it first. If you aren't allowed to act for the party, the button is unavailable and its tooltip says who can.
- **Give all to one member** (in the **More** menu, when more than one character is alive) assigns the treasure to one character.
- **Check for traps** lets a thief inspect a treasure that has no known trap, and **Disarm trap** lets a thief try to disarm one the party has found. Each lists only the thieves who can try. A thief who already checked this treasure or tried to disarm its trap, can't see, or can't act isn't listed, and when none is left the action stays in the menu, unavailable, with the reason.

The **Treasure** menu on the action bar (`G`) lists the same actions for each treasure in reach, and **Pick up dropped goods** collects coins and gear left on the floor, such as after a fight. In the scene panel, dropped goods appear as their own row, "Dropped goods lie here.", with a **Pick up** button. A second line lists what lies there, coins first, such as "30 gold pieces, 2 vials of holy water, a torch, and a potion." The map's tooltip for dropped goods lists the same things, one per line.

Items read by the names the party knows. A magic item the party hasn't identified reads by what it looks like, such as "a potion", until someone identifies it. An item the party has no name for reads "something".

## Collaborate with map tools

Switch tools from the left-hand tool rail or by pressing their single-letter shortcuts:

- **Select and move** (`V`): Click adjacent squares to step, click doors or features to act, and drag to pan.
- **Pan the map** (`H`): Drag the map freely without clicking cells or doors.
- **Measure** (`R`): Drag from square to square to measure distance in squares and feet. Measurements appear only on your screen.
- **Ping** (`P`): Click any spot to pulse a ring in your player color for everyone at the table (`Alt`+click or long-press works from any tool). A screen reader announces a ping from someone else, and names the level or the dungeon when the ping isn't on the level your map shows.
- **Draw** (`D`): Drag freehand lines in your player color, visible to everyone on mapped levels until erased.
- **Pin a note** (`N`): Place a numbered pin with a note up to 280 characters that anyone can read on hover or from the **Pins** menu.
- **Erase** (`E`): Click or drag across drawings to remove them. Players erase strokes they drew; referees can erase any stroke or clear a level.

### Use map tools from the keyboard

When you focus the map canvas while using **Measure** (`R`), **Ping** (`P`), or **Pin a note** (`N`), a highlighted cell cursor appears at the party's square:

- Press the **arrow keys** to move the cursor cell by cell (the map announces the room, the position, and anything lying on the square, such as treasure, dropped goods, stairs, and doors, to screen readers).
- Press `Enter` to drop a ping, create a pin, or start and finish a ruler measurement.
- Press `Esc` to clear a measurement or hide the cursor.
