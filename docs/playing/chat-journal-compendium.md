---
title: Story, journal, and rules reference
description: Read the story, chat, whisper, and roll dice, track quests and shared notes in the journal, and look up B/X rules in the compendium.
sidebar_position: 6
---

# Story, journal, and rules reference

The story tells what happens at the table, the journal keeps what the party has learned, and the rules reference answers a question about the rules. None of them takes you away from the game.

## Read the story

The story is the column under the room, on the left of the play screen. It lists game events, messages, dice rolls, and notices, newest last. Press `Alt+2` to fold the column into a strip or open it again. The strip counts the new entries and messages. In a window narrower than 770 pixels, the column starts folded. On a phone, the story is a tab in the panels.

The story follows its newest line, whoever acts. When you scroll back to read, it holds still and a **Newest** button appears under it. Select the button, or scroll down to the end, to follow the story again.

What the game reports is in plain type, one line for each thing that happens. The adventure's own words are in the book's type. When several members do the same thing, one line names them all. A brass rule marks what your last action brought, and a **New entries** divider marks where you stopped reading.

![The story showing who took the coins from a fight, messages from three players and the referee, and a d20 roll with a label](../images/feed.webp)

A game opens with a divider that shows the adventure's name and who started the game, such as "Ruth started the game." When you play alone, no line names you. The adventure's description follows, when the adventure has one. When the party moves, the story names where it went. A line for entering a dungeon or changing level names the level and its dungeon, such as "The party descends to the Crypts in the priory on Corvane's Holm.", and a level with no name reads by its number, such as "The party descends to level 2 of the Old Saltworks." Each line names the level as the party knew it when the line was written, so an older line keeps its words.

When you [go on to another adventure](going-on.md), the story starts a new section. If you resume an adventure, look for the time the party spent away. With no referee, open **Adventures** in the **Game menu** and choose **Read the journal** beside an earlier adventure to read its entries.

The first time the party reaches a dungeon, a level, or a room, the text that the adventure gives the place follows the line, under the place's name. The room you are in now is the exception: its text is at the top of the column, and it joins the story when the party moves on. A return to a place shows the line alone.

The adventure's line about the monsters the party meets follows the line for their first meeting in the same way. While the encounter or the room at the top of the column shows the line, the story leaves it out.

Select a room's line, or focus it and press `Enter`, to see which level the room is on and, during the current game, the room's description. A line with a description shows a scroll icon at its end. The story's search finds words in these texts too, and a match inside a room's description opens its line.

### Send messages and whispers

- Type in the message box, which reads **Message the table** at a table with a referee and **Message your friends** in a game with no referee, and press `Enter` to send, or `Shift+Enter` to insert a line break. Chat supports `**bold**`, `*italic*`, `` `code` ``, and `~~strikethrough~~`.
- Select **Whisper** (the whisper icon) to choose one or more recipients, or select **Every referee** to message the referee screen privately. The button shows when there are two or more people to choose from. Active whisper recipients appear as removable tags above the text box; select **Send to everyone** to return to public chat.

### Use slash commands and the dice tray

Type `/` at the start of the message box to open command autocomplete, or send `/help` (`/?`) to display command examples:

| Command | Example | Effect |
| --- | --- | --- |
| `/roll` or `/r` | `/roll 1d20+1 listen at the door` | Rolls `d4`, `d6`, `d8`, `d10`, `d12`, `d20`, `d100`, or `d%` on `bxapi` and posts the result with your optional label. |
| `/roll secret` or `/r secret` | `/roll secret 1d6 wandering check` | Referee only. Rolls dice visible only to referees. |
| `/w` or `/whisper` | `/w Ruth checking the chest` | Whispers to a named member, or use `/w referees <message>` to whisper to all referees. |
| `/help` or `/?` | `/help` | Toggles the inline slash-command reference card. |

To build rolls with buttons instead of typing formulas, select **Dice tray**. When you play alone, there is no message box, so select **Roll dice** under **More** in the action bar:

1. Click a die (`d4`, `d6`, `d8`, `d10`, `d12`, `d20`, or `d100`). Clicking the same die again adds another die (up to 20); clicking a different die switches die size.
2. Adjust the number of dice (**Fewer dice** and **More dice**) and the **Modifier** (`-99` to `+99`), and optionally fill in the roll label. Referees can also enable **Secret roll**.
3. Select the **Roll** button showing your formula (for example, **Roll 1d20** or **Roll 2d6+1**).

### Filter and search the story

Open **All** at the top of the story and choose **Rolls** or **Messages**. If you referee with the referee lens on, choose **Hidden from players** for secret rolls and referee events.

**Rolls** lists rolls from `/roll` and the dice tray. It groups the game's rolls by round or action.

You can see the monsters' initiative dice, including any rolls that break a tie. On a grid, you see individual rolls only for monsters the party can see. With side initiative, you see the monsters' roll even if the party sees none of them. The story calls them "the monsters" in that case.

With individual initiative, open the story entry or choose **Rolls**. Each roll appears on a separate line in initiative order. Some older entries omit the monsters' dice. If an entry lacks an initiative order, the story reads "The combatants roll for initiative." Both views list the rolls as the game recorded them.

As a player, you see the outcome of a monster's attack or saving throw, such as **Hit** or **Saved**. You see how much damage the monster deals. Only the referee sees the dice for those rolls.

Choose **Yours** to see your rolls and those of the characters you play. If you play a character, you also see initiative rolls for both sides. With individual initiative, your characters' rolls appear first. The rest appear under **Others**.

If you referee, **Yours** includes rolls for characters without a player. Turn on the referee lens to see the monsters' other rolls and any rolls only the referee sees.

Select **Search the story** to search the entries your browser has loaded. To read earlier entries, scroll to the top and select **Load older entries**.

## Track quests, chronicle entries, and shared notes

Open the **Journal** tab (`Alt+3`) to switch among three sub-tabs:

- **Quests:** Lists **Active quests**, **Failed** quests, and **Completed** quests with their patron or quest-giver text and objective checklists. Hidden objectives appear automatically once discovered in play or revealed by the referee. A quest under **Failed** can't be completed any more, and its card keeps the objectives as they were and ends with the adventure's text about the failure, when it has one. A long quest offer shows its first three lines, with the last line fading out. Select **Show more** to read the rest, and **Show less** to fold it again.
- **Journal:** Displays the adventure's opening narrative and dated entries added by game events and the referee, sorted **Oldest first** or **Newest first** on parchment. An entry that someone in the story speaks shows **From** and the speaker's name above its text. Entries and the opening keep the paragraphs and line breaks the author wrote. A journal entry also appears in the story as a handout on parchment, with the same paragraphs and the speaker's name beside **Journal**. An entry you haven't read has a **New** badge beside its time.
- **Notes:** Provides a shared **Party notes** scratchpad (up to 50,000 characters) editable by everyone in the game. Edits save automatically 1.2 seconds after you stop typing. If another member saves while you are typing, a conflict banner lets you choose **Keep mine**, **Take theirs**, or **See both** so neither edit is lost silently.

### Read a new journal entry

When the adventure adds a journal entry, such as after the party defeats a monster or enters a place, everyone at the table reads it on parchment in the story. If the story isn't in view, because you folded the column or you play on a phone, the entry also shows as a note at the top of the stage, or of the page in town. An entry added while the note is open joins it, oldest first, and the note scrolls to it. The note stays until you select **Close** or you next move the party. The **Journal** tab keeps the entry. It's hidden during a battle and while the battle's summary is open, and it returns when you close the summary. In a battle by range, it also returns while the battle board is collapsed. An entry added during a fight waits until the fight ends: the fight's summary shows it, or the note shows it when the fight closes with no summary (see [Aftermath and end of the game](encounters-and-battle.md#aftermath-and-end-of-the-game)). An entry that a referee writes with **Add to journal** shows no note to that referee.

The **Journal** tab shows how many entries you haven't read in the journal, and a screen reader reads the count as "2 new". Opening the tab while it shows a count opens the **Journal** section at the first unread entry. Each unread entry has a **New** badge. The entries count as read when you leave the section or the tab. Closing the note doesn't mark an entry read. The first time your browser opens a table, every entry already there counts as read.

### Reread place descriptions

The journal's opening lists every dungeon the party has entered, after the town, with the description the adventure gives it. The dungeons appear in the adventure's order, not the order the party reached them. Under each dungeon, every level the party has reached appears by number, with its name and its description. A level without a name shows as **Level** and its number, and a level with neither a name nor a description is left out. A place the party hasn't reached never appears, and the referee's journal lists the same places as yours. The story shows the same texts: each first arrival's under its line, and each room's description when you expand the room's line.

## Look up rules in the compendium

Open the B/X rules compendium at any time with the book icon at the bottom of the tool rail, **Rules reference** in the header, the **Table menu**, or the **Game menu**, any linked item or spell name on a character sheet, or the `B` key. **Rules reference** is also on the home page, where you can read it without a profile.

![The rules compendium open to the Sleep spell entry](../images/compendium.webp)

- **Sections:** Browse **Contents**, **Classes**, **Spells**, **Monsters**, **Equipment**, **Magic items**, **Languages**, **Tables**, **Actions**, and **Rules** (including **Battles on a grid** and **Wilderness**), or select **Open Game License** in the footer to read the OGL 1.0a text. Every page of the app also links to the license at its bottom left, and the link opens it in a new tab.
- **Wilderness** under **Rules** groups terrain entries with **Day's march**, **Forced march** and **Rest owed**. To find the orders you can give outdoors, choose **Actions** and filter by **Wilderness**. **Available now** beside **Enter the town** or **Enter the dungeon** means the party can enter on this hex.
- **Search and facets:** Search from the top search bar on any page by name, body text, spell level (`3rd level`, `level 3`, `l3`), or monster Hit Dice (`4 hd`, `hd 4`). Individual tabs also provide dedicated filters for spell list and level, monster HD/alignment/category, equipment type, magic item category, and game mode.
- **Navigation keys:** Inside the open compendium, press `/` to jump to the search box, `Alt+Left` and `Alt+Right` to move back and forward through viewed pages, and `Esc` to clear an active search or close the drawer.
- **Spoiler protection:** Magic item entries reveal unidentified effects and curses. Players, and a referee with the referee lens off, see a spoiler warning banner first and must select **Show magic items** to view them.

![The Wilderness section of Rules with Day's march, Forced march, Rest owed and the terrain entries](../images/wilderness-rules.webp)

For a complete table of shortcuts across every mode and panel, see [Keyboard shortcuts](keyboard-shortcuts.md).
