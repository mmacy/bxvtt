---
title: The table screen and town
sidebar_label: Table screen and town
description: Navigate the play screen, understand caller and character control, outfit your party in town, and manage your character sheet.
sidebar_position: 3
---

# The table screen and town

When a game begins or someone restores a save, the play screen opens for everyone in the game. A game with no referee has the same screen without the referee's parts, and [Play alone or with friends](play-with-no-referee.md#the-play-screen) says what differs.

When someone restores a save, the browser closes questions, menus and forms about the old game. It cancels any press you're holding and drops orders it hasn't sent. You keep your message drafts, unsaved private notes and any character you're creating. Choose again whether to bring that character into the game.

## Tour the play screen

- **Top bar:** Displays the name of the table, or of the adventure in a game with no referee, mode badge (**In town**, **Exploring**, **Encounter**, **Battle**, **Game over**, or **Victory**), game clock (the day and the time of day, such as `Day 1, 08:00`, with a sun named **Day** or a moon named **Night** beside it, plus the round counter in battle), the party's light and food left (such as `17 hours` and `7 days`, where the days are how long the party's rations last, and hover or keyboard focus on the light shows what burns now and what's spare, such as "Burning · 1 hour. Spare · 5 hours."), with **Hunger and thirst** on, a red **No water** badge while no one in the party carries a waterskin, online avatars, and the **Table menu** (the **Game menu** in a game with no referee). The party eats and drinks from what it carries together: a member with no rations eats from a companion's pack, and one waterskin waters everyone. After the day's meal line, the story names each member who shared, such as "Flarg shares food with Tinks and Clarence." With the game's **Hunger and thirst** rule on, the food badge is amber at one day. It reads **Short** in amber when the party carries too few rations for everyone to eat the next day, and its tooltip names who goes hungry. It is red only when no one carries rations. With **Hunger and thirst** off, as it is by default, nobody goes hungry or thirsty, so the food badge shows the days in the neutral tone and the water badge doesn't appear. Hover or focus the clock to read how many turns have passed ("Turn 1,204 of the adventure."). Use **Collapse panels** / **Show panels** at the right end to collapse or expand the dock (on windows narrower than 1100 pixels, the dock becomes a drawer opened with **Open panels**).
- **Tool rail (left):** Contains the dungeon map tools (shown while in a dungeon, and hidden during a battle on a grid) and, at the bottom, **Rules reference** (`B`). A game with no referee has only the tools you share with friends, and no rail when you play alone. Under the rail, **Docs** opens this documentation in a new tab, **OGL** opens the Open Game License, and the lines below them show the bxvtt version, and the bxapi and osrlib versions after you sign in, each as a name over its version, such as `bxvtt` over `0.29.0`. Every other screen shows the same items on one line in its bottom left corner.
- **Page column (left):** Shows the room or the town the party is in, with the story below it. During an encounter, the monsters and the party's choices are under the story. See [Read the story](chat-journal-compendium.md#read-the-story). **Collapse the room and story** folds it into a strip. In a window narrower than 640 pixels, the column is left out.
- **Stage (center):** Displays the active scene for the current game mode: town services, the dungeon map, the battle board (a range track at a table that fights by range, or a map of squares at a table that fights on a grid), or the end-of-adventure summary.
- **Action bar (bottom):** Displays contextual actions for the current mode. The line above the actions shows a hint such as what a click on the map does, and a walk with its **Stop** button. At a table with a referee, it also says who the caller is. In a game with no referee, it shows what the last action did until you act again. The action bar is hidden after the game ends. On narrower screens, buttons condense to icons and excess items move into **More actions**.
- **Dock (right):** Contains the **Party** (`Alt+1`) and **Journal** (`Alt+3`) tabs, plus **Referee** (`Alt+4`) for referees with the referee lens enabled. During a battle on a grid, the **Battle** tab takes the place of **Party**. On a phone, the dock also has a **Story** tab.

At a table with a referee, open the **Table menu** in the top bar for **Save game** (`Ctrl+S`, or `Cmd+S` on macOS), **Saves**, **Table settings** (referees also see **Copy invite link**), **Rules reference** (`B`), **Keyboard shortcuts** (`?`), **Command palette** (`Ctrl+K` or `Cmd+K`), **Sound and motion**, **Home**, and **Leave table**. Referees also see **Seats** (to assign who controls each character), **Return to lobby**, and **Delete table**. The lobby's **Table menu** has the same items in the same order, except **Save game**, **Seats**, and **Return to lobby**, which apply only while a game runs. See [Leave or delete a table](../refereeing/lobby-and-setup.md#leave-or-delete-a-table) for what leaving and deleting do.

### Sound and motion

Select **Sound and motion** in the **Table menu** or the **Game menu**, or in **Profile** on the home page, the join page, or the lobby, to choose how this browser plays the table. Each change saves as you make it, and it applies only in the browser where you make it.

- **Play sounds:** Plays a short sound for a dice roll, a whisper to you, and a level gain. It's off until you turn it on.
- **Motion:** **Match system** follows your operating system's reduced motion setting. **Reduce** shows changes on the map and the battle board without animation. **Full** animates them even when your operating system asks for reduced motion.

## Who controls what

bxvtt separates individual character actions from party-wide movement, following 1981 B/X table play:

- **Your seats:** You always control the characters you play, which are the ones seated with you. You buy and equip their gear, manage their inventory, prepare and cast their spells, and declare their actions in battle. You also control the retainers your characters employ and the companions handed to your characters. See [Retainers and companions](#retainers-and-companions).
- **The party, with a referee:** By default, one player serves as the caller who speaks for the party. Only the caller (or a referee) moves the party on the map, opens doors, searches rooms, rests, takes treasure, sets marching order, and picks the party's reaction to encounters. The action bar states **You are the caller** or names the current caller. If a player who is the caller has no living character in the party when it sets out, the role passes to the player of the first living character in marching order. If your referee sets **Who moves the party** to **Anyone with a character**, every player with a seated character can perform party actions.
- **The party, with no referee:** There is no caller. Anyone who plays a living character can perform party actions. Where the sections below say that the caller or a referee does something, any of you can.

Any button you cannot use right now appears dimmed; point at it to read why.

### The party panel

Open the **Party** tab (`Alt+1`) to see the marching order. Each living member's number shows their place. The dead come last and have no number.

If you may act for the party, select **Change order**. You can move only living members. Drag a row, use the forward and back buttons, or press the up or down arrow on the grip. On the grip, `Home` moves the member to the front and `End` moves them to the back. If the party has more than 8 members, you can also choose a place from the list beside the grip. Select **Done** when you finish.

The **Width** list above the marching order sets how many members stand side by side at most. It offers only the widths the game accepts now, and it is unavailable during an encounter or a battle, with the reason.

Each row shows who plays that member. You also see hit points and armour class for player characters, retainers, and companions under a player's control. In a dungeon, the row of a member who carries a light shows how long the light lasts. In town, a **No spells memorized** marker appears beside a caster who can prepare spells but has none ready. Select the marker to open that caster's **Spells** tab.

Your characters have a **Yours** badge, or a **You** badge in a game with no referee that you share with friends. With the **Hunger and thirst** rule on, a badge under **Party conditions** says who has gone without food or water and for how long, such as "Yorick and Pim: 2 days without food". A badge that counts people instead lists their names when you point at it or tap it. When one of your characters gains a level, its row shows a **New level** badge beside its level and class until you open the character's sheet, and the sheet's header shows the badge until you close the sheet. For a level that a fight brings, the badge waits until the fight's last round finishes playing. A referee sees the badge on a character in an empty seat. On a phone, where the top bar has no room, the party's light and food left are the panel's first row, under **Supplies**. Tap a badge to read what makes up its number. A member who carries too much to move shows an **Overloaded** marker, and the panel shows a **Can't move** badge under **Party conditions** while any member is overloaded. Select the marker to open that member's **Inventory** tab. A member who a *sleep* spell put to sleep shows **Wake** followed by the member's name while another member can wake them, and selecting it has that member shake the sleeper awake. When more than one member can, it opens a menu of who wakes the sleeper. A sleep that only the referee can end shows no button. A member who is asleep from a spell and from a referee's ruling shows one **Asleep** chip.

### A character gains a level

When a character gains a level outside a fight, such as when the referee awards experience, a gold card at the top of the stage, or of the page in town, shows it to everyone at the table, such as "Wren reaches level 2", with the hit points the level added and the character's new title when the class has one. A level gained while the card is open adds a row. The card stays until you select **Close** or an encounter starts. A level that a fight's experience brings shows in the fight's summary instead (see [Aftermath and end of the game](encounters-and-battle.md#aftermath-and-end-of-the-game)). When sound is on, a short rising chime plays as the card opens, as a level joins the open card, or as a summary with a level reaches the end of its playback. A level gained on the return to town shows in the card about the return instead (see [Come home](#come-home)).

### Retainers and companions

Two kinds of people can travel with the player characters. A *retainer* is someone a player character hires in town. A *companion* is someone the adventure or the referee adds to the party. Both have rows in the **Party** tab, in marching order. A retainer's row names their employer, such as "Wren's fighter, level 1", and a companion's row says **Companion**. The row's **Yours** badge or player name shows whose orders they follow. A retainer's token has a coin on its edge.

Select a name to open the sheet:

- **A retainer's sheet** adds their wage, their share of treasure, what they're owed, and the share of experience they earn. In town, select **Dismiss** to let a retainer you control go.
- **A companion the referee controls** shows only what the party can see: the class they appear to be, the gear in their hands and on their body, and their conditions. You don't see their hit points.

A retainer who fails a loyalty check in a fight shows a **Deserting** badge, and leaves the party when the fight ends.

#### Choose a class for a normal human

A normal human who gains experience can take a class. Their row shows **Choose a class** to the player who controls them and to a referee.

1. Select **Choose a class** in the row or on the sheet.
2. Choose one of the classes, which are the ones the person can take. For a magic-user, also choose a **First spell**.
3. Select the button that names the class, such as **Choose fighter**.

You don't have to choose at once. The button stays until you use it, but it's hidden during a fight.

#### Hand over a companion

When a companion follows your orders, you can give them to another character. Open the companion's sheet, select **Hand over**, and choose the character. From then on, that character's player controls the companion.

#### Play as a retainer

When your character dies, you can take over one of their living retainers as your new character. Outside a fight, select **Play as** followed by the retainer's name in the retainer's row, or open either sheet and use the button there. The retainer keeps their level, their gear, and their place in the marching order. The party stops paying them a wage, and they earn full shares of experience and treasure. At a table with a referee, their sheet opens when you take over. In a game with no referee, when no player character is standing, the button is only on the notice that says so.

#### Changes in the party

A card at the top of the stage, or of the page in town, tells everyone when a companion joins, when a retainer deserts or quits, and when a retainer becomes a player character. The card has one line for each person, with the latest change. If it happens in a fight, the card waits for the fight to end. The card stays until you close it or a fight begins.

### Bring in or retire a character

This section is for tables with a referee. In a game with no referee, you [add a new character](play-with-no-referee.md#add-a-character-in-town) or [leave one in town](play-with-no-referee.md#leave-a-character-in-town).

Every member of the table has a button under the marching order to bring in one of their own characters. Its dialog lists your characters that aren't on the table's roster, and **Create a character** in the dialog makes a new one.

- **In town,** the button reads **Add a character**. Choose a character and select **Add to party**, and the character joins at the back of the marching order, in your seat. The button is unavailable while the party is full (see [When the party is full](#when-the-party-is-full)).
- **In any other mode,** the button reads **Offer a character**. Choose a character and select **Offer**. The character waits under **Waiting to join** at the top of the **Party** tab, where everyone can see it, until the referee adds it. Select **Withdraw** to take it back.
- **After the game ends,** the button is unavailable.

If the game refuses a character, a banner in the dialog says why, and the dialog stays open so you can choose another. A player whose characters are all dead, or who has none in the game, sees **Waiting to join** with a sentence that says so. A player who can go on as a retainer of their dead character sees **Play as** at the top of the tab instead.

To take a character out of the party, open its sheet and select **Retire** for a living character or **Remove from party** for a dead one. You can retire a character only in town, and you can remove a dead one in town or while exploring. In the dialog, choose who takes the character's belongings. With **No one**, everything the character carries leaves the party with them. A character's retainers leave with them, and the dialog names each one. To keep a retainer after your character dies, select **Play as** followed by their name before you remove the character. When the temple could raise a dead character, the dialog says so. If the game refuses, for example because the character carries an item the adventure needs, a banner says why and you can choose someone to take the belongings and try again. You can retire or remove only the characters in your seats, and you can also remove a dead retainer or companion who followed your orders.

A stored character you retire or remove stays on the table's roster under **Left the party**, which shows to everyone. In town, its owner can select **Add back** to return it to the party, or **Withdraw** to take it off the roster. **Add back** returns the character as you first created them. A retainer who became a player character isn't on the roster, so they can't rejoin.

To sit out a trip without losing your character's progress, ask the referee to select **Leave in town** on your sheet. Your character appears under **Waiting in town** in the **Party** tab. Only the referee can select **Bring back**. If the party has fallen, anyone it leaves in town is gone for good.

#### When the party is full

The game limits how many members a party can have, and retainers and companions count. While the party is full, **Add a character**, **Add back**, and **Make an offer** are unavailable, and each gives "The party is full." as the reason. A dead member counts until someone removes them. **Offer a character** still works, because the character waits for the referee.

A referee sees each character under **Waiting to join** with **Add to party** and **Decline**. **Add to party** puts the character at the back of the marching order, in its owner's seat. It is unavailable during an encounter, during a battle, and after the game ends. If the game refuses the character, a banner above the list says why and the character stays in the list so you can try again. A declined or withdrawn character goes back to its owner's list of characters.

## Prepare in town

Between trips into the dungeon, each player buys and equips gear for their characters and prepares any spells, then the caller, or anyone in a game with no referee, selects **Set out** (`G`) to leave town.

### Come home

When you return from the dungeon, the expedition usually ends and the town square opens. Some adventures end in [victory](encounters-and-battle.md#end-of-the-game) when you get home.

If you see **Expedition open**, the referee or whoever acts for the party must select **End the expedition** before the party can set out again. If you earn experience on return, bring back anyone who should share in it before you end the expedition. Spending coin while the expedition is open can reduce the award.

If you see **Fallen**, the party can still try a rescue. See [A fallen party in town](../refereeing/running-the-game.md#a-fallen-party-in-town) or [End an expedition](play-with-no-referee.md#end-an-expedition) for a game with no referee.

The card at the top of the square, such as **Back in Hollin Ferry**, has up to two parts:

- **Experience:** How much came from treasure and from monsters, and what each member gained. A member who gained a level has a badge, such as **Level 2**. Select it to read what the level brought.
- **Dead on arrival:** Who was dead when the party reached town.

The card stays until you select **Close** or the party sets out. When the experience comes after the party has arrived, the card's title is **Expedition experience**. A return that brought no experience, with everyone alive, has no card. **Ready for the dungeon?**, lower on the square, says who is hurt or has a condition.

### Places in town

The town square's **Town services** card lists the places where the party can do business. When the adventure lists the town's places, each one has a card with its name and description, and the town has nothing else to offer: a town with no temple has no healing. When the adventure lists none, the town has all five, under plain names. The button on a card says what the party does there:

| Button | Place | Shortcut |
| --- | --- | --- |
| **Buy** | **Outfitter** | `O` |
| **Sell** | **Treasure buyer** | `M` |
| **Exchange** | **Money changer** | `X` |
| **Heal** | **Temple** | `T` |
| **Hire** | **Hiring hall** | `H` |

**Exchange** opens a dialog, and each other button opens a page. Select **Town square** at the top of the page, or press `Esc`, to return to the square. The bar under the town has **Rest** and **Set out** in every town, and **Map** in an adventure with [a map of the country](wilderness-travel.md). **Rest** opens [the rest card](#rest-and-prepare-spells).

### People and places in town

Some towns have people to talk to and things to use. They're listed under **People and places**, below the town's description. Each thing the party can do has a button with its price, such as "Buy Wat a drink, 5 sp" in Hollin Ferry, the town of The Drowned Bell. When the party can't do it, the button is unavailable, and hover or keyboard focus shows the reason. A person or a use that appears during play is marked **New**.

![The town square of Hollin Ferry. Under Town services, Ostler's store has a Buy button, the temple of the Lantern Heal, Widow Marl Exchange as the moneychanger and Sell as the gem buyer, and The Smoked Eel Hire. The town's description, with Buy Wat a drink, 5 sp, is at the left, and Rest and Set out are in the bar below](../images/town-square.webp)

### Day and night in town

The town square's picture follows the time of day. By day the sky is blue with a sun and the windows are dark, and by night the sky has stars and a moon. The picture fades from one to the other over about a second, or changes at once if you reduce motion. The clock in the top bar says the same time. Resting moves the clock, and the picture changes when the time of day does.

### Buy gear at the outfitter

1. Select **Buy** on the outfitter's card (`O`).
2. Under **Shopping for**, select the character buying equipment. The page opens on the first living character in marching order that you can shop for. Each button displays that character's available gold, and the cart shows the coins that the character carries and what the whole party has.
3. Search or filter items across **All**, **Weapons**, **Armour**, **Gear**, and **Ammunition** (prices are in gold pieces and weights are measured in coins, where 10 coins equal 1 pound). Select an item's name to inspect its stats, or select **Add** to place it in that character's cart.
4. Optionally select **Copy to your other characters** to copy the current cart to your other living characters.
5. Select **Buy for** that character (such as **Buy for Wren**, or **Buy all carts** when multiple characters have items queued). The character pays first, and then the rest of the party in marching order. The story says who paid. **Buy for** is unavailable when the cart costs more than the whole party has. After buying weapons, armour, or a shield, use **Wear** or **Wield** followed by the item's name under **Equip now** on the confirmation card to equip it immediately.

![The page of Ostler's store with a Town square button at the top, the characters to shop for with 4 items in Tinks's cart, and the list of items with an Add button each, with Rest and Set out in the bar below](../images/town.webp)

The **Ready for the dungeon?** card lists who is hurt or has a condition. It skips anyone you can already see under **Dead on arrival**. If the **Fallen** notice offers the temple, use that button to open it. Otherwise, look for **Go to** followed by the temple's name on the card. The card also checks whether the party has prepared spells (**Spells to prepare**), a light source, a tinder box, rations, and rope. **Go to** followed by the store's name, beside a line, opens the store with that item listed. With the **Hunger and thirst** rule on, the rations line counts only when the party's rations last a day, and otherwise names who goes hungry on the first day out of town. A **Waterskin** line follows it, which one waterskin anywhere in the party covers. These reminders are advisory and never block departure.

### Heal and recover at the temple

1. Select **Heal** on the temple's card (`T`).
2. Choose a character under **Patient**. The page opens on the first character in marching order that the temple can treat.
3. Select **Buy** beside a temple service: **Cure light wounds**, **Cure paralysis**, **Cure serious wounds**, **Cure disease**, **Neutralize poison**, **Remove curse**, or **Raise dead**.

The services keep their order. A **Buy** button is unavailable when the temple can't help the patient, with the reason on hover and keyboard focus, such as "Tinks already has all their hit points." or "Flarg has been dead too long for any temple cleric to raise." The temple sends a cleric of the level each service needs, so raise dead reaches as far back as any temple cleric can.

The whole party shares temple fees. `bxapi` charges the patient's purse first, then the other members' purses in marching order, dead members included. Each purse pays what its coins are worth in whole gold pieces, so silver, electrum, platinum, and copper count, and any value under one gold piece stays in the purse. `bxapi` refuses the purchase when the purses together hold fewer whole gold pieces than the price. A fallen character with an empty purse can still be raised when the other purses cover the fee. A **Buy** button is also unavailable when the party can't pay the price, and its reason says how much the party has. If the party has gems or jewellery, **Sell treasure** beside the service opens the treasure buyer's page when the town has one.

### Sell gems and jewellery

Select **Sell** on the treasure buyer's card (`M`) to appraise and sell gems and jewellery in the party's packs for full gold value. Choose individual items and select **Sell selected**, or select **Sell everything**; proceeds go into the purse of the character who had each piece.

A piece that the party needs for something in the adventure has a **Still needed** badge. The game accepts or refuses a sale as a whole, so a sale that includes the piece sells nothing, and the page says why.

When a sale could leave a member carrying too much to move, a line under **Selected** or **Everything** names the member. [Exchange coins](#exchange-coins) afterwards to lighten the purse. The warning never blocks the sale. It appears only for a member who can move now, and with a bag of holding it can be a false alarm.

### Exchange coins

Coins weigh the same whatever their metal, so changing many small coins into a few large ones lightens a purse. Exchanging works only in a town with a money changer.

- **Lighten purse:** When a member carries too much to move, the town square and the treasure buyer's page show **The party can't move**, with a row for each overloaded member and a **Lighten purse** button for each member you play. The button changes every coin in that member's purse into the fewest coins of the same value. When **Lighten purse** can't free a member, the row says that the coins are now (or already) the fewest they can be and offers **Open inventory**, because giving coins or gear to a member who can carry more is the next step. A member who is overloaded by gear alone has no coins to exchange, so the row offers **Open inventory** from the start. After you choose a button with the keyboard and its row goes away, focus moves to the next row's button, or to the next heading on the page when no row is left.
- **Exchange:** Select **Exchange** on the money changer's card and choose the member, or select it beside the coins in the outfitter's cart, for the character you shop for, or beside **Treasure** on the character sheet. Then choose which coins to change and what to change them into. The dialog starts with the whole purse chosen and **Fewest coins** selected. When the coins don't exchange into a whole number of the coin you choose, the dialog says so and offers the amount that does, such as **Exchange 10 gp**.

A referee can exchange coins for any member. A player can exchange coins only for the members they play.

### Rest and prepare spells

When a caster in the party has nothing memorized and could prepare spells, the town square shows a **Spells to prepare** banner. It names who needs a night's rest before preparing spells and who can prepare spells now. **Rest 8 hours** rests the party for a night and then prepares the spells of the casters you play. The button shows the length of the rest, as the rest card does. A caster with more spells than slots has a choice to make, so a dialog asks you which spells to prepare. If you play none of the casters, the button only rests the party. A caster who can prepare spells now has an **Open** button (such as **Open Mazpar's spells**). While the banner shows, the **Spells to prepare** line of the readiness checklist shows only its status.

![The rest card over the town square, with 8 hours chosen: the rest ends on Day 1 at 16:00, and spell casters can prepare spells. Under that are the Rest and Spells and gear buttons](../images/rest.webp)

Select **Rest** in the bar under the town, or press `Shift+R`, to open the rest card. A night's rest is already chosen, and its label shows how long it takes, such as **Night · 8 hours**. Select **Rest** or press `Enter` to start it. For a longer rest, select **Full day** and enter how many days, up to 28. `Enter` in that field starts the rest too. To close the card without a rest, press `Esc` or `Shift+R` again.

The card shows what the rest does before you start it:

- **Ends:** The day and the time when the rest is over.
- **Heals:** Who recovers hit points. For one day, it also shows the dice that each of them rolls.
- **Lifts:** Fatigue or exhaustion that the rest ends.
- **Meals:** How many times the party eats during the rest.
- **Marching days since rest:** In an adventure with a map of the country, how many days the party has marched since it last rested for a full day.

Below that, the card says when the rest lets spell casters prepare spells. In town, each character eats a ration a day from their own pack during a rest, and nobody goes short of food or water when the rations run out.

A rest of several days is one entry in the story, with the rations eaten and the hit points each character recovered. Its last line says when the rest ended, such as "The party rests until Day 8, 08:00." When something stops the rest early, the line says what it was and after how many days.

**Spells and gear** on the rest card opens a card with a row for each character. The row shows their level and class, and for a character with spells to prepare how many spells are in the spell book and how many are memorized, such as "Level 1 magic-user, 1 in spell book, none memorized". Select **Open spells** in that row (or use the **Party** panel) to prepare spells on the character sheet. For anyone else, the button is **Open sheet**.

### Hire retainers

A retainer is someone a player character pays to join the party. The player of the character who hires them, their employer, gives their orders. Hiring, paying, and dismissing all happen on one page. You can hire in a town with a hiring hall, and pay or dismiss retainers in any town.

![The page of The Smoked Eel in Hollin Ferry: the Settle up card lists a share of treasure of 24 gp each for Bram Stott and Nell Tarrow, each with an empty Bonus of 24 gp checkbox, above the Sell treasure first and Pay 48 gp buttons, the For hire card lists Yorick and Brisa, each with a Make an offer button](../images/retainers.webp)

1. Select **Hire** on the hiring hall's card (`H`).
2. Select **Look for retainers**. The search takes a day, and the line beside the button gives the fee when the town charges one. Searching is a party action, so only the caller or a referee can do it, unless your referee lets anyone with a character act for the party. Everyone at the table sees who turns up under **For hire**. Another search can bring in new people, but some of those you haven't hired might leave.
3. Select **Make an offer** beside someone. You can hire for the characters you play, and a referee can hire for any character.
4. Under **Employer**, choose the character who hires them. Each button shows how many retainers the character has and the most their Charisma allows. When a character can't make the offer, their button is unavailable and gives the reason on hover and keyboard focus.
5. Choose a **Wage** and a **Share of treasure**. Each starts at what the person asks for. Choose **Another wage** or **Another share** to enter a different amount. Offering more can help, and offering less can offend them.
6. Select **Make offer**. The game rolls their answer, and the dialog shows it:
   - **Hired:** They join at the back of the marching order. Select **Open sheet** to see what they can do.
   - **Refused:** They won't consider another offer from that character. When another of your characters can still ask, select **Offer as** followed by the character's name to try again with the same terms.
   - **Offended:** They leave, and people in this town become less willing to work for the party. A banner on the page says so for as long as that lasts.

A **Refused** badge under **For hire** names the characters whom that person has turned down. When the names don't fit, the badge gives the first one and how many more, and selecting it shows them all.

The **Employers** card lists each player character with the retainers who work for them and the terms of each one. A **Bad reputation** or **Very bad reputation** badge marks a character whom people are less willing to work for. Select the badge to read why. When an employer dies, the card can offer **Play as** followed by the retainer's name, which asks you to confirm.

### Settle up with retainers

A retainer earns their share of the treasure when the expedition ends, and the party can't leave again until it settles up. Until then, the town square shows **Settle up before you leave town** with who is owed what, and **Set out** is unavailable. You settle up even when the party owes nothing, because each retainer decides then whether to stay, unless the table turns that rule off.

1. Select **Settle up** in the banner. The **Settle up** card lists each retainer with what they are owed and what it is for, such as **share of treasure** or **back pay**.
2. If the party has gems or jewellery to sell, select **Sell treasure first** to open the treasure buyer's page. **Retainers** at the top of that page brings you back, with any bonuses you ticked still there.
3. To give someone a bonus, tick the box beside their name, such as **Bonus of 30 gp**. The game sets the amount. A bonus can make a retainer more loyal. Only a retainer who came back from an adventure since you last settled up has a box. A box is unavailable when its bonus costs more than the party has left.
4. Check **Party's coin**, **Owed**, **Bonuses**, and **Left over**, and then select **Pay** followed by the total, such as **Pay 58 gp**.

The coins come from the whole party's purses. The **Settled up** card then shows what each retainer received and from whose purse. A retainer who quits has a **Quit** badge there and leaves the party. An amount the party couldn't pay shows as **Owed**, or as **Unpaid** for a retainer who quit.

When the party has less coin than it owes, **Short by** takes the place of **Left over**, bonuses are unavailable, and the button reads **Pay what you can**. The party still owes the rest. Unpaid retainers who came back from the adventure become less loyal. If a retainer leaves while still owed, their employer's reputation gets worse.

If the party can pay what it owes but not the bonuses, such as after someone spends coins while you choose, **Pay** is unavailable until you clear a bonus.

Only the caller or a referee can settle up, unless anyone with a character can act for the party. Other players see the same card with the amounts.

### Dismiss a retainer

Select **Dismiss** beside a retainer on the **Employers** card. The dialog says what the party pays them first, or what happens if it can't pay. A dismissed retainer leaves for good with their own gear, and the party keeps any coins, treasure, and magic items they carry. You can dismiss the retainers of the characters you play, and a referee can dismiss any retainer.

### Set out

1. Select **Set out** in the bar under the town (`G`).
2. When the adventure has more than one dungeon and no map of the country, choose where to go.
3. Read what the dialog lists, such as who is hurt, or "Nobody carries rations." To shop first, select **Go to** followed by the store's name, such as **Go to Ostler's store**, in a town that has one.
4. Leave **Prepare spells first** on to prepare the spells of the casters you play before the party leaves. The dialog says what each one prepares, and whether the party rests overnight. The party stays in town if the game refuses a step.
5. Select **Set out** in the dialog.

In a game with no referee, the dialog also names each friend who has a place in town open, such as "Ben is in Ostler's store." A friend who was in a shop when the party left sees who led the party out, and that they don't buy the items in their cart.

**Set out** is unavailable while the party has retainers to settle up with, or while someone in it carries too much to move. Hover or focus the button to read which.

In an adventure with a map of the country, the party goes onto the map. See [Travel in the wilderness](wilderness-travel.md).

## Use the character sheet

Select any character in the **Party** tab to open their character sheet in a side drawer. Clicking any weapon, armour, item, or spell name inside the sheet opens its entry in the rules compendium.

![Character sheet drawer for a level 1 thief showing hit points, ability scores, modifiers, and saving throws](../images/sheet.webp)

- **Sheet:** Displays hit points, armour class, THAC0 (To Hit Armour Class 0), attack bonus, movement speeds, XP toward the next level, active conditions and light, ability scores with modifiers, saving throws, thief or class skills, and spoken languages. A curse or another lasting effect of the adventure has its own name there, with what it changes under it, such as "−2 to hit". The attack bonus, saving throws, and armour class on the sheet don't include it.
- **Inventory:** Groups **Equipped** items (each with **Unequip**), **Light** controls (**Light a torch**, **Light the lantern**, **Put out light**, and **Set fire to dropped oil**), **Gear**, **Gems and jewellery**, and **Treasure** (with **Exchange** in town). When the game's encumbrance rule weighs what a character carries, an **Encumbrance** section at the top shows how many coins the character carries against the most they can carry. Under detailed encumbrance, **Movement by load** lists the weight bands and marks the current one. A character who can't move shows an **Overloaded** badge, and the movement figure on the **Sheet** tab reads **Overloaded**. Under basic encumbrance, a **Carrying treasure** badge shows when the referee has judged that the character carries a significant amount of treasure. Select the three-dot **Actions for** menu on any **Gear** row to **Equip**, **Use** (for magic items), **Give to…**, or **Drop…** directly from the sheet. A character who is dead, paralysed, or asleep can't hand anything over, so their **Gear** section offers **Take** in place of **Give**: choose what to take, including the armour and weapons they wear and wield, and who takes it from the members you play who can act. During an encounter, taking uses the round. **Take** is unavailable during a battle. The **Actions for** menu of a member who can't hand anything over offers no **Give to…**. **Gear** shows one row for each item with the total, such as **18 torches**, even when the character bought it in several lots. Select **Use** on an identified spell scroll to read it: a scroll with one spell opens as **Read** followed by the spell's name, and a scroll with several spells lists each one under **Spell**, with a count such as **×2** for a spell that is on it twice. Choose how to cast the spell and its targets as you would for a memorized spell, and select **Read scroll**. When the scroll's spell has a reversed form, a **Read the reverse** checkbox followed by the reversed spell's name in parentheses, such as **Read the reverse (Darkness)**, reads the reversed form instead. A scroll with no spells, such as a cursed scroll or a scroll of protection, opens like any other magic item, with **Use item**.
- **Spells (casters only):** The **Spells** tab appears for a character who has spell slots, a spell book, or memorized spells. See [Prepare, learn, and cast spells](#prepare-learn-and-cast-spells).

### Cursed, unidentified, and ammunition items

An item's detail says what the item is. Four cases read differently from the rest:

- **Cursed:** A **Cursed** badge marks a cursed item. While the curse holds its bearer, **Unequip**, **Give to…**, and **Drop…** are unavailable on that item, and each reason names the member and the action, such as "Flarg can't remove it until the curse is lifted." The **Give** and **Drop** dialogs show the same kind of line on the item's row, for example "Flarg can't drop it until the curse is lifted." The **Take** dialog on a member who can't hand over items says "No one can take it until the curse is lifted." under a stuck item's name. A *remove curse*, whether a caster casts it or you buy the temple's **Remove curse**, frees the item. The **Cursed** badge stays, and the buttons work again.
- **Unidentified:** A magic item that nobody has identified shows an **Unidentified** badge in its detail.
- **Ammunition:** A stack of arrows, bolts, or stones says which weapons shoot it, such as "Shot from a short bow or a long bow."
- **Handing over:** The **Give** dialog lists only living members. You can still **Take** items from the dead. Until you choose an item or coins, the **Give** and **Drop** buttons in their dialogs are unavailable and show "Nothing is chosen."

### Prepare, learn, and cast spells

The **Spells** tab lists **Memorized spells** first. A **Slots** row shows each spell level's slots and how many are filled, such as **1st level 1 of 2**. Each memorized spell has a card with its level, range, and duration (a reversed copy shows the reverse's range, which can differ from the spell's, and **About** lists both ranges when they differ), a **×2** badge when more than one copy is memorized, an **About** button for its full description, and a **Cast** button. A character with slots but nothing memorized shows **No spells memorized**, and a caster without slots yet, such as a 1st-level cleric, shows **No spell slots**. When a caster has nothing memorized, the reason that **Cast** gives says to rest for a night first only if the caster needs sleep before preparing, and otherwise says to prepare spells from this tab.

To prepare spells:

![The prepare dialog for Mazpar, a level 1 magic-user, with Sleep chosen under 1st-level spells and 1 of 1 slots chosen, beside the Spells tab showing one empty 1st-level slot](../images/spells-prepare.webp)

1. Select **Prepare spells**. The dialog groups the spells the character can prepare by level, such as **1st-level spells**, and shows how many of that level's slots you have chosen, such as **1 of 2**.
2. Use the count beside each spell to choose how many copies to memorize. A spell with a reversed form has a second row with a **Reversed** badge, for a caster whose class chooses the form when memorizing, such as a magic-user. When a level's slots are full, its counts can't go higher and say "No 1st-level slots left."
3. Select **Prepare spells**. Your choices replace the spells the character has memorized now.

If the game refuses, for example because the party hasn't rested since the character last prepared, the dialog shows why.

A caster who keeps a spell book also has a **Spell book** section. Select **Learn a spell**, choose a spell in **Spell**, read its details, and select **Learn** followed by its name to write it into the book. When the character can't learn a spell now, the button is unavailable and says so.

To cast a memorized spell outside battle, select **Cast** on its card. When the spell can be cast more than one way, choose how in **How to cast**. Each way has a label from the game's spell catalog, such as **Blind a creature** or **Put creatures of 4 Hit Dice or lower to sleep**. A spell form with only one way shows the spell's name. Then choose the target. A spell that affects one creature or place has **Target**, such as a party member, or **Where the party stands** for a way of casting that can go at a place, such as **Conjure light** in a dungeon. A spell that affects only the caster has no target to choose. A spell that can affect several creatures has a **Targets** checkbox for each, and *magic missile* has one **Missile** choice for each missile the caster shoots, so you can send several missiles at one target. When the referee resolves a way of casting, the dialog says "The referee decides what this does." A caster whose class chooses a spell's form when casting, such as a cleric, sees a **Cast** followed by the reversed spell's name and **instead** checkbox, and the dialog's title follows that choice. Select **Cast**.

A spell's description in the **About** details and the cast dialog shows the text before any table in it. When the spell has a table, such as *confusion* or *teleport*, select **Full text** to read the whole entry, tables included, in the rules compendium.

An adventure can add spells of its own. They appear on the tab, in the dialogs, and in the **About** details like any other spell, but their names don't link to the rules compendium, which lists only the standard spells.
