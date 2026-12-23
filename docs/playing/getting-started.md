---
title: Join a table and make a character
sidebar_label: Join and make a character
description: Join your referee's table in a browser, reclaim your seat across sessions, and create a B/X character.
sidebar_position: 1
---

# Join a table and make a character

You play bxvtt in any current desktop browser with a window at least 820 pixels wide. You do not install software or create a password-protected account.

## Play with no referee

The home page lists adventures that you can play alone or with friends, with nobody as the referee. You can read about them without a profile.

1. Under **Adventures**, select an adventure to read what it's about and why your party would go.
2. Select **Play**. If the server asks for the host key, get it from the person who runs the server. Your browser remembers it.
3. Fill the party. Select **Roll a party** and the game makes the characters, or select **Make a character** to choose the class, the gear, and the name yourself. **Use your characters** adds ones you made before.
4. To play with friends, select **Copy link** and send them the link. They can join now or after the adventure begins.
5. To play by other rules than standard B/X, select **Change rules**. You can't change them after the adventure begins.
6. Select **Begin the adventure**. You need at least one character of your own in the party.

Your games are at the top of the home page when you come back, and **Continue** opens one. To delete a game that you started, or to leave one that a friend started, open the menu on its card.

You can add adventures of your own:

- **From a file:** Select **Add an adventure** and choose a `.json` adventure file of up to 8 MB. If the game can't use the file, the page says why.
- **From the dice:** Select **Roll a dungeon**, name the town where the party starts, and select **Roll**. **Show more** has the size, the dungeon level, and the setting. The page doesn't say what the dice put in the dungeon.

You can keep 20 adventures of your own. To remove one, open its page and select **Remove adventure** in its menu. Games that you already started from it go on.

### Join a friend's game

1. Open the invite link that your friend sent you. The page shows the adventure, who plays, and where the party is.
2. Enter your name and select **Join the game**. If your browser already has your name, select **Join as** followed by your name.

If you're already in the game and you lost your browser, a friend can let you back in:

1. Open the game's invite link in the new browser and select **I'm already in**.
2. Select **Come back as** followed by your name, and keep the page open.
3. Tell a friend who is playing that it's you. When they select **Let** followed by your name and **in**, the game opens with your characters.

This brings back one game. Your other games and characters stay in your old browser, and a return link from there brings them over. If someone else took your place this way, your old browser says so on the home page and at the game. Select **Take it back** to get your place back at once, or **That was me** if the move was yours.

## Play from another browser

A return link opens all your games, tables, and characters in another browser, and nobody has to approve it.

1. Select your name at the top right and select **Return link**.
2. Select **Copy link**, and open the link in the other browser.
3. Select **Continue as** followed by your name.

Anyone who has the link can play as you, so send it to nobody. If the server's address changed since you copied the link, paste it under **Open a link** on the home page at the new address.

You can end your links in two ways:

- **Replace link:** Every link you copied before stops working. Your other browsers stay signed in.
- **Sign out other browsers:** Every link you copied before stops working, and every browser except this one is signed out. Use it if someone else might have your link.

## Join a table

How you join depends on what your referee sent you:

- **Direct invite link:** Open the link (ending in `/join/...`), enter your display name under **You're invited to a table** (or **I'm new here**), and select **Join table**.
- **Separate server URL and invite link or code (first-time players only):** Open the server URL. Under **Open a link**, paste the invite link or the 20-character code and select **Open**. Then enter your display name and select **Join table**.

Your browser saves a secret user token for that server's web address (origin). Keep using the same browser on the same device so bxvtt recognizes you automatically.

## Rejoin when the URL or browser changes

If your host uses `npm run share`, the public `trycloudflare.com` URL changes between sessions. Because your browser ties your sign-in token to the previous web address, the new URL will not recognize you automatically. The same happens if you switch computers, switch browsers, or clear site data.

If you copied a return link, paste it under **Open a link** on the new address, and you're done. If you didn't, a referee can let you back in to a table.

Do not start a game or create a table on the server's home page, or pick a name under **I'm new here**. Each of these creates a separate duplicate profile. Reclaim your existing member identity instead:

1. Open the full `/join/...` invite link on the new server URL directly.
2. Under **I've played at this table before**, select your previous name.
3. Keep the **Waiting to rejoin as** page (followed by your name) open and let your referee know by voice or chat. Your request remains active for up to 5 minutes while the page stays open, and **Stop waiting** cancels it immediately.
4. Once a referee selects **Approve**, your browser receives a new sign-in token and opens the table with all of your characters, seats, and permissions intact.

Reclaiming your identity retires your previous browser's token. If you later open the older browser tab, bxvtt displays **You've signed in from another browser** so you know why that tab was disconnected.

## Sign out or delete your profile

Select your name at the top right of the home page, the join page, or the lobby to open **Profile**. Below the name and color, **Sound and motion** opens the sound and motion settings (see [Sound and motion](table-and-town.md#sound-and-motion)). **Return link** opens your return link (see [Play from another browser](#play-from-another-browser)). Two buttons remove you:

- **Sign out:** This browser forgets you and the host key, and the server stops accepting its token. Your games, tables, and characters stay as they are, and your other browsers stay signed in. To play here again, you need a return link, so the dialog has a **Copy link** button. Without a link, a referee or a friend can let you back in to a table or a game (see [Rejoin when the URL or browser changes](#rejoin-when-the-url-or-browser-changes)).
- **Delete profile:** bxvtt deletes your profile and every character you made, and takes you out of every table as **Leave table** would. A table where you're the only member is deleted with its saved games. At other tables, your seats become empty and the referee controls those characters, and your chat messages stay under the name **A former member**. You can't undo a deletion. If you're the only referee of a table where other people play, first make another member a referee, or delete the table from its table menu.

## Create a character

In the lobby, locate **Your other characters** inside the **Party** panel and select **Create a character**. A seven-step wizard opens. The wizard rolls your ability scores for this table, under the table's rules, so open it from the lobby of the table where you want to play the character. Once you roll ability scores, your choices save in your browser for each table, and the server keeps the hit points and gold you roll, so reloading the page shows the same rolls.

To stop partway, select **Close** or press `Escape`. A click outside the wizard doesn't close it. While you have an unfinished character at the table, the lobby button reads **Resume character** and reopens the wizard with your choices in place. To discard an unfinished character, open the wizard and select **Start over**, which step 2 describes.

Your referee chooses the rules for creating a character, and you can read them before you roll. In the lobby, read the **Table settings** panel (or, on the play screen, open **Table settings** in the **Table menu**). **Creating characters** lists the rules that change how you roll one: **Ability scores**, **Ability score rerolls**, **First-level hit points**, and **Sub-par characters**. **Running the table** lists who moves the party, and **Rules of play** lists how the game plays and which optional rules and house rules are on. Select a rule's name to read what it does. Only a referee can change the settings. A roll keeps the rules that were in effect when you made it, so a referee who changes the rules later doesn't change a character you have started.

![Step 1 of the character wizard after rolling 3d6 ability scores, showing the three dice rolled for each score](../images/wizard-roll.webp)

1. **Roll abilities.** Select **Roll ability scores**. `bxapi` rolls 3d6 in order for Strength, Intelligence, Wisdom, Dexterity, Constitution, and Charisma, and the dice you see for each score are the ones `bxapi` rolled. With **4d6 drop lowest** on, `bxapi` rolls four dice for each score, and the step shows all four and marks the one that doesn't count. Click the dice or select **Skip** to finish the animation early. **Classes this roll qualifies for** lists the classes your scores unlock.

   Your first roll is free, and each roll after it is a reroll. **Roll again** rolls a fresh set of six scores, and your new scores replace the old ones, so you can make a character only from your newest roll. The button shows only when the table allows rerolls. A badge beside it, such as **2 left**, counts the rerolls you have, and the button is unavailable when none are left. With **Unlimited** rerolls, the button has no badge. If the table allows **Sub-par characters** and `bxapi` finds that your scores are sub-par, the step shows a **Sub-par** badge and a **Start again** button instead. **Start again** rolls new scores and doesn't use a reroll.
   To skip the choices, select **Roll everything** before your first roll. The wizard does what you would do by hand, through the same steps, and stops on **Review** so you can name the character. It rolls ability scores with `bxapi`, and rolls again only while no class qualifies and your table still allows a reroll. A class qualifies when your scores meet its minimums and `bxapi` gives its prime requisite no experience penalty. The wizard then picks one qualifying class at random (or, when none qualifies, any class your scores allow), and picks an alignment at random. It makes no ability trade and chooses no extra languages. A Magic-User or an Elf gets a random first spell. It rolls your hit points (or takes the maximum, when your table sets that) and your starting gold, then fills your cart with the class kit that your gold covers, as the kit button on **Outfit** does. Every earlier step shows its choice, and you can select any of them to change it.
2. **Choose a class.** Select one of the seven B/X classes: **Cleric**, **Dwarf**, **Elf**, **Fighter**, **Halfling**, **Magic-User**, or **Thief**. Each card lists prime requisites (the key ability scores that adjust earned experience points), hit die, allowed weapons and armour, and special abilities, and any unavailable class states the scores it requires. After you roll hit points in step 5, this step shows your class as fixed: the other classes are unavailable for these ability scores. To play another class, select **Start over**, which clears your ability scores and every choice so you can roll new ones. **Start over** shows only while you can roll new scores, so a player with no rerolls left can't clear a roll that they can't replace.
3. **Adjust scores.** Optionally lower some scores to raise your class's prime requisite, as the SRD's rules for creating a character allow. The first sentence of the step states the exchange rate, and `bxapi` decides which scores your class can lower and raise and how far. Select **Skip this step** if you make no trades.

   Each **Lower** and **Raise** button that can't change its score is unavailable, and hovering it or moving keyboard focus to it shows why, such as "Dexterity can't be lowered." A **Raise** button stays unavailable until you have a point to spend, with the reason "Lower a score first to gain a point." When no score can buy another point, the reason states that limit. Selecting **Raise** on a score you lowered gives the points back, and selecting **Lower** on a score you raised takes the raise back. A badge beside **Reset scores** shows where the trade stands: **1 point to spend**, **1 point short**, or **Trade complete**. **Not allowed** means `bxapi` refused the trade, and **Reset scores** clears it. **Continue** is unavailable while points are unspent or short, and its reason says what to do. If none of your scores can trade, the step says why, every button is unavailable, and the button reads **Continue**. If the step can't read the limits, a banner reads **Couldn't check which scores you can trade**, and **Try again** reads them again.
4. **Alignment and languages.** Choose **Lawful**, **Neutral**, or **Chaotic** alignment, which grants your alignment tongue. Characters with Intelligence 13 or higher pick extra **Languages**, and Magic-Users and Elves choose the starting spell in their spell book.
5. **Hit points and gold.** Select **Roll hit points**. `bxapi` rolls your class's hit die and adds your Constitution modifier. **Hit die reroll** shows **On** or **Off** for your roll. When it's on, the step shows any 1s and 2s that were set aside before the die that counts. With **Maximum hit points** on, the step shows that rule instead, and the button reads **Take the maximum** because `bxapi` doesn't roll the die. Rolling hit points fixes your class for these ability scores, but you can still change your ability trade, alignment, languages, and equipment. Then select **Roll starting gold** to roll 3d6 times 10 gold pieces. Each roll happens once: going back a step or reloading the page shows the same dice.

   ![The hit points and gold step after both rolls, showing the hit die, the gold dice, and the totals](../images/wizard-rolls.webp)

6. **Outfit.** Spend your rolled starting gold across **All**, **Weapons**, **Armour**, **Gear**, and **Ammunition**, or select the class kit button above the list (such as **Fill with the soldier kit** for a fighter or **Fill with the cutpurse kit** for a thief). Adding your first weapon, body armour, or shield checks its **Wield the ...** or **Wear the ...** box in the **Cart** automatically so your character starts equipped. Unspent gold stays in your purse for shopping in town.

   ![The outfit step showing the equipment shop, cart, and remaining starting gold](../images/wizard-outfit.webp)

7. **Review.** Check your character sheet, including your hit points and starting gold (use **Change** on any section to jump back). With **Maximum hit points** on, the sheet says your table gives the maximum on the hit die instead of describing a roll. Enter a **Name** at the top of the sheet, or select **Suggest a name**, and select **Create character**. If the name is empty or can't be used, the field says why and takes focus. `bxapi` creates the character with the hit points and gold you rolled, and the wizard closes. If the character can't be created, the wizard stays open on this step, with your choices in place, and a banner says why.

If you rolled ability scores before tables stored their rules, the wizard tells you that your earlier ability scores no longer count and offers **Roll ability scores** again.

Each character you create joins the **Party** list when the wizard closes. If adding it to the party fails, a message says so and the character waits under **Your other characters** with an **Add to party** button. Your character keeps a record of the rules it was built under. If you add it to another table, that table's referee sees whether the rules match and whether you rolled it elsewhere, and decides whether to keep it. When the referee starts the game, each character on the roster becomes a **seat** (the link assigning control of that character during play to you).

## Wait in the lobby

Before play starts, everyone gathers in the lobby. The screenshot shows the referee's view. A player sees **Party**, **Table settings**, and **People at the table**, and has no start or invite panels and no **Change settings** button.

![The table lobby as the referee sees it, with four party members in marching order, the Table settings panel under them, which lists Running the table, Creating characters, and Rules of play, including Battles in dungeons, Turns on the grid, Back-stab in melee, and Retainers and companions, and the start game, people, and invite panels beside them](../images/lobby.webp)

- **Party** displays the characters in marching order, where the top rows form the front rank. Your characters carry a **Yours** badge, and every other card names the player who plays it. The same badge marks your characters during play. Select any character's name to inspect their sheet (and **Delete character** if you own them and want to remove them permanently). You can pull your own character off the roster with the remove button on the character's row (named, for example, **Remove Wren from party**), while the referee controls the final marching order.
- **Your other characters** lists any characters you created earlier (or removed from the roster) that are not currently in **Party**. Select **Add to party** if a character is waiting here. Its button opens the character wizard and reads **Create a character**, or **Resume character** while you have an unfinished character at this table.
- **People at the table** shows everyone who joined, with a green indicator for members currently online.
- **Table menu** in the page header opens **Saves**, **Table settings**, the rules reference, the keyboard shortcuts, the command palette, **Sound and motion**, and **Leave table**. Leaving takes your characters out of the party, and you need the table's invite link to come back. You keep your characters for another table.
- **Table settings** summarizes how the referee runs the table, how characters are created, and how the game plays. Only a referee can change them. During play, the rules of play in this summary are the ones the game started with.

While the referee selects the adventure and the rules, your side column shows **Waiting for the referee to start** (plus a note if the table has saves from earlier sessions that the referee can restore). As soon as the referee starts or restores a game, everyone's browser transitions to the play screen automatically. Next, read [The table screen and town](table-and-town.md).
