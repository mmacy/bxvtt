---
title: Encounters and battle
description: Parley, evade, or fight monsters in encounters, fight a battle on a grid or by range, declare actions, and review combat playback.
sidebar_position: 5
---

# Encounters and battle

When the party meets monsters in a room or corridor, the mode switches to **Encounter**. If a fight breaks out, the mode switches to **Battle**.

A table fights a battle in a dungeon one of two ways, and the badge reads **Battle** in both. To tell which one your table plays, look at the stage and the first tab in the dock:

- **On a grid:** The stage shows a map of the room drawn in squares, with an order strip across the top, and the first tab in the dock is **Battle**. Read [Fight a battle on a grid](#fight-a-battle-on-a-grid).
- **By range:** The stage shows a range track with distances in feet, and the first tab in the dock is **Party**. Read [Declare actions in a battle by range](#declare-actions-in-a-battle-by-range) and the sections after it.

The referee chooses **Battles** under **Rules of play**. The default is **On a grid**. In a game with no referee, anyone can select **Change rules** on the party page before the adventure begins. [Respond to an encounter](#respond-to-an-encounter) and [Aftermath and end of the game](#aftermath-and-end-of-the-game) apply to both kinds of battle.

## Respond to an encounter

![The party meets two goblins in the Guardroom: the encounter at the foot of the page column, with the badge Indifferent and the Talk, Wait, Flee, Fight, and Part ways buttons](../images/encounter.webp)

The encounter is at the foot of the page column, under the story, and a folded column opens for it. When you fold the column, and in a window narrower than 640 pixels, it's a panel over the map instead. It shows the adventure's line about the meeting, if there is one, each group of monsters with its distance in feet, any surprise, and one badge for the monsters' mood: **Attacking**, **Hostile**, **Uncertain**, **Indifferent**, or **Friendly**. On a short screen, the adventure's line and the groups' descriptions can be cut short. Select **Show more** beside the mood to read them.

Choose how the party responds. At a table with a referee, the caller chooses. In a game with no referee, anyone in the game can.

- **Talk** (`T`): Choose a speaker from the list. Each row shows the character's reaction modifier, and the highest is first. When you play with friends and no referee, your characters come first, and each friend's characters are under the friend's name. Selecting a friend's character asks the friend, who answers **Talk** or **Not now**. While a friend is away, you choose for their characters yourself. If the talk settles the encounter at a table with a referee, the referee ends it from the referee panel.
- **Wait** (`W`): Let a round pass. The monsters act on their mood. During a chase, the button is **Keep running**, and the party runs on until the chase ends or something changes. See [Run from a chase](#run-from-a-chase).
- **Flee** (`Shift+F`): Run before a battle begins. Choose **Run**, **Scatter coins**, or **Drop food**. If the monsters follow, the party runs until the chase ends or something changes.
- **Fight** (`F`): Start a battle. In a dungeon, a fight on a grid opens at the declare step unless the monsters act first. During a chase, the button is **Turn and fight**.
- **Turn undead**: Present a holy symbol to the undead. The button appears when the party faces undead and has a character who can turn them, such as a cleric. You can use it if you control any character whom the game lets turn undead now. If you control more than one, choose who turns.
- **Part ways**: Leave calm monsters where they are. The button appears when their mood is **Indifferent** or **Friendly** and nobody is chasing the party. The encounter ends, and a group that belongs in the room stays there. See [Go back to a calm group](#go-back-to-a-calm-group).

A button that the game would refuse is unavailable, and it gives the game's reason. When all three ways to flee have the same refusal, **Flee** gives that reason once. Otherwise, open **Flee** to see why each unavailable choice fails, such as "No rations to drop."

Beside calm monsters, you can still [use the things in the room](dungeon-exploration.md#use-a-lever-a-shrine-or-a-ferryman). When the encounter is a panel over the map, a button in its heading, such as **2 things here**, opens a menu of them.

### Go back to a calm group

After the party parts from a group in its room, the room's list shows the group with its number and mood. Select **Approach** to meet it again. When the room has several calm groups, the party meets all of them. The game saves automatically as the encounter opens. Monsters that wandered in leave when the party parts from them, so the room doesn't list them.

The party can walk through the room without starting an encounter. A walk stops there only when the adventure has changed the group, such as its line or its mood, and the room marks the group **Changed**.

### Flee through a door

When an open door is on the party's square, **Flee** also lists each open door, under a heading such as **Through the north door**. Choose what to do with the door:

- **Close it**: The party shuts the door behind it, and the story says "The party closes the door to the north behind it." The monsters can open a closed door.
- **Wedge it shut**: A wedged door stops every pursuer.
- A memorized *hold portal* or *wizard lock*: The row has the spell's name, with the caster in parentheses. A held or locked door stops every pursuer.

The rows for a door are never unavailable in advance. When the game refuses one, such as a wedge when no one has an iron spike, it gives the reason after you choose.

### Run from a chase

One choice under **Flee** runs the whole chase. The encounter plays its rounds one at a time, and you can pause, step, or skip them as you can [in a battle](#watch-playback). Until they've played, the page doesn't show how the chase ended. The story shows rounds that say the same thing as one line with a count.

The chase stops early when something changes that you might want to answer, such as when a party member falls or a group joins the chase. The encounter's choices come back, and you can drop bait, select **Turn and fight**, or select **Keep running** to run the rest.

While monsters chase the party, the heading names them, such as "The goblins give chase", and a line says how far behind they are. A group that has stopped chasing, such as one held by a spell or one that fell too far behind, shows **Left behind** with its distance until the encounter ends. The heading and the groups stay as they were until your playback of the chase ends, and the distance follows the round on screen.

### Use items in an encounter

Before the party commits, each player can **Use an item**, **Ready an item**, **Give items**, or **Drop items** from the action bar under the map. During a chase, **Drop items** is **Drop bait**.

**Ready an item** lists items from your character's pack, such as a short bow or a torch. Each row shows what your character puts away, such as "Puts away the shield." If you can't choose an item, the row shows why, such as "Magic-users can't wield a sword."

The line under the list shows how long readying takes.

- **Readying takes a round, enough time for monsters to act.** Their reaction to the party affects what they do. The party keeps running during a chase.
- **Readying takes no time.** The monsters don't act. You see this when **Readying takes an action** is off.

**Wake** appears on the action bar while a character who a *sleep* spell put to sleep can be woken. Waking takes the round. With several sleepers or wakers, **Wake** opens a menu of each pair, such as "Tinks wakes Flarg". A sleep that only the referee can end shows no button.

### After an encounter with no battle

When an encounter ends with no battle, such as after a parley, an escape, or the monsters leaving, it closes. Only the rounds of a chase play back. A battle that the referee ends before any round resolves closes the same way. The story says how the encounter ended, such as "The party and the goblins come to terms.", "The party gets away from the goblins.", or "The party drives off the undead.", and a screen reader hears the same sentence once. If focus was in the encounter, it moves to the room's name, or to the stage in town. The room lists anything the party can take.

## Fight on a hex

A fight in the wilderness can start at long range even if your table plays **On a grid**. If the monsters start close enough, you go straight to the battlefield.

### Read the range track

The party forms up at 0. Each portrait marks a character's position. A dashed ring shows where the character plans to move. A character who falls back past the party line appears to the left of 0.

Choose **Actions** to [declare an action](#declare-actions-in-a-battle-by-range). **Distance** gives the gap between your character and the group you aim at. **Advance to** shows where you plan to stand, measured from the party line. For example, if you start on the line and the skeletons stand 300 feet away, you might see **Distance 300 feet** and **Advance to 60 feet**. **Too far** means the attack would still fall short. Choose **Change** to pick another action.

### Find the foes on the field

When the sides close, the last round plays out on the track. Choose **Skip** to go to the battlefield. The round count continues. A group that joins nearby can bring the fight onto the grid before anyone finishes a round.

A group without a visible figure appears at the top left. **Approaching** gives its distance from where the party formed up. Keep playing rounds even if you see no foes on the grid. A name and a count alone tell you how many foes belong to the group. You don't know where they stand.

When every visible figure of a group lies beyond the edge of your view, select the group's name to see it. The distance on the button measures from the nearest party member. Press `C` to return to your character or `0` to see the whole field.

### Leave by an edge

Every edge of the open field offers a way out. A referee can supply a field with fewer exits. On your turn, focus an exit button to see the square you can reach. Choose **Leave by the west exit**, for example, or move the cursor to that square and press `Shift+F10`. The menu lists **Move here** and each way out from that square. Choose an exit and confirm with **Leave battle**.

Leaving takes your character out of the fight. If the party flees, the monsters can give chase. A failed escape can cost the party a day, and the party can run in a different direction from the exit you chose. See [Travel in the wilderness](wilderness-travel.md) for encounters outdoors and a day of flight.

When the encounter ends, one summary lists the losses from the whole fight. Choose **Pick up** to take what the monsters left on the hex.

## Fight a battle on a grid

The battlefield map shows the ground around the party in 5-foot squares. Each party member and each visible monster stands on a square and faces one way.

On the grid, you make most decisions during your turn.

- **You declare less before initiative.** A character declares only a spell or scroll, a slow weapon, a fighting withdrawal or a retreat, or a guard against a gaze. Everything else happens on the character's turn.
- **You move and act in turns.** You choose a path across the grid when your character moves. With individual initiative, a monster can act between two party members.
- **You see the fight on the map.** Everyone's moves and actions play out on the board as they happen.

The compendium has the rules in full. Open it with `B` and choose **Battles on a grid** in **Rules**.

### Read the screen

![A battle on a grid in round 1: the order strip lists the characters and goblins in turn order with Flarg highlighted, the board shows three goblins up a corridor and the squares Flarg can move to, and the Battle tab shows Flarg's turn with its Give an item and Ready an item menus above the Party list, where Flarg is marked Acting](../images/grid-battle.webp)

- **Board:** The map fills the stage. It shows the ground the party has seen, the party, and every monster that isn't invisible. Ground the party hasn't seen is dark. A creature with no picture stands as a counter with its initials, such as **G** for a goblin. Walls, closed doors, and solid rock block movement and sight. An exit is an edge of the map that a combatant crosses to leave the battle. The tip over a figure of the party gives the person's name, class, and hit points, and says whose retainer someone is or that they're a companion. Drag to pan, scroll the wheel or pinch to zoom, and use the **Board view** buttons at the bottom right to zoom, show the whole battlefield, centre on the selected character, or follow the fight.
- **Order strip:** Between rounds, the strip above the board shows only the next round, such as **Before round 2**. During a round, it shows the round number and highlights the combatant, side, or phase in play. With individual initiative, it lists the combatants you can see in turn order. Scroll up or down if the names fill more than three lines. On narrow screens, scroll sideways through one line. The strip shortens long names with an ellipsis. You can still see each monster's number. A faded edge marks more names beyond it. The strip scrolls to the current turn. The board stays in place as combatants fall. With side initiative, the strip shows **Party** and **Enemy**. If the party acts in phases, **Party** lists **Movement**, **Missile fire**, **Spells**, and **Melee**. Past phases appear in grey. A **Free round** badge appears when the party surprises the enemy.
- **Battle tab:** Press `Alt+1` to open **Battle**, which replaces **Party** in the dock. Between rounds, you declare under a heading such as **Declare round 1**. During a round, the heading shows the round number or names the groups taking their turns, as in **The goblins are acting**. The **Party** list below the turn panel shows the living in marching order, then the dead. Each row shows at most one status, such as **Done**, **Delayed**, **Dead**, **Takes no orders** or **Spell disrupted**. You see **Acting** and **Waiting** only with individual initiative, or with side initiative when members take turns one at a time.
- **Action bar:** The buttons for the round include **Start round**, **End turn**, **End the party's turn**, **Act last**, and **Skip**. When you can't act, the bar shows who the table is waiting for.
- **Tool rail:** The map tools are hidden, because the board replaces the dungeon map.

A member who waits off the battlefield has no figure on the board. Their row shows **Waiting to enter** in a dungeon or **Awaiting entry** on a hex. When a member leaves by an exit, their row turns grey and shows **Left the battle** in a dungeon or **Left battle** on a hex.

During a round, select a name in the **Party** list to read that member's card. You can still read the card if the member dies or leaves the battle. The row and the card show hit points. Only a referee with the lens on can see the hit points of a companion they control. The card, the tip over the figure and the character sheet show other conditions. Select the book at the end of the row to open the sheet.

If you play Wren and a friend plays Jo Reed, select Jo's name on Wren's turn. Jo's card opens below the row. Your buttons and keys still control Wren, and you can finish aiming a spell. Select Jo's name again to close the card. You can also click Jo's figure unless you're choosing a target. On a phone, you can tap the figure to see Jo's tip without unfolding the battle sheet.

Jo's card closes when you open another card, the turn ends or Jo leaves the battle. If Jo dies during Wren's turn, the card stays open and the row shows **Dead**.

With side initiative, you can switch to another acting member if you give their orders or can take them over. Select their name in the **Party** list. A card below a row closes when that member can take your orders or when none of your members can act. While you wait, the turn panel shows the card you choose.

### Declare the round

Between rounds, the **Battle** tab shows **Declare round 2**, or the number of the round to come, and one row for everyone in the party, your characters first and whoever isn't on the field last. Each row has the person's hit points and a button that opens their character sheet. Your characters' rows show only the choices the game offers that character. A choice saves the moment you make it, and you can change it until the round starts.

![The Battle tab at the declare step for round 1: Flarg's row has the guard against a gaze open with Avert eyes chosen, Tinks's row has it closed, Clarence's row shows only the name, and Mazpar's row reads Not decided](../images/grid-declare.webp)

- **Cast:** Choose **No spell**, a memorized spell such as **Sleep**, or a scroll such as **Read scroll of light**. A character who declares a spell or scroll can't move that round, and the cast is the only thing the character does.
- **Slow weapon:** Choose **Not this round** or one of the character's slow weapons, such as a two-handed sword. When a character declared a slow weapon last round, or has only that weapon to use, the field already shows it. Change it or clear it like any other choice. Choosing a spell or a scroll clears it, because a character can't declare both.
- **Movement in melee:** Choose **Stay**, **Fighting withdrawal**, or **Retreat**. A character next to an enemy sees this field, because that character can't move at all without a fighting withdrawal or a retreat.
- **Guard against a gaze:** Open this field to choose **No guard**, **Avert eyes**, or **Use a mirror**. It matters only against a monster with a gaze.

Choose **Declare nothing** or select the character and press `N`. The row shows **Declared nothing**. Your character still takes a turn. In melee, they can't leave without a fighting withdrawal or retreat. Select **Change** to reopen the choices. To return to **Not decided**, clear the action with a button such as **Clear Wren's action**.

If your character has no choices, the row reads **Nothing to declare**. At a table with a referee, you see **Guard against a gaze** alone, with no **Declare nothing** button, if that's your only choice. The round can start without a guard.

Beside another player's avatar, you see **Not decided**, **Declared nothing** or the player's choice, such as **Declared: Sleep** or **Declared: Two-handed sword, fighting withdrawal**. If the character has no choices, you see **Nothing to declare**. If the only choice is a guard against a gaze, you see just the character's name until the player chooses a guard. The row then shows the choice, such as **Declared: Avert eyes**.

If the row shows **Won't work:**, read the reason beside it. **Start round** stays unavailable, with the reason "A declared action won't work.", until someone changes or clears that action. Only the player who gives the character's orders and the referee can do this. In a game without a referee, you can also change orders for a friend who's away.

As caller or referee, choose **Start round** in the action bar or press `Ctrl+Enter` (`Cmd+Enter` on macOS). If **Who moves the party** is **Anyone with a character**, any player with a seated character can start the round. At a table with a referee, the round never starts on its own. If you can't start it, the action bar shows who you're waiting for.

If you choose **Start round** before another player finishes giving orders, the game asks you to confirm. You see which other players still have choices and what each character gives up if you start the round. A character leaves the list as soon as someone gives them orders. The question stays open even if only your characters remain. It closes when the list empties or the round starts.

Starting early can cost a character the chance to cast a spell, read a scroll, attack with a slow weapon, make a fighting withdrawal or retreat. The list skips confused characters, characters who **Declared nothing** and those whose only choice is a guard against a gaze.

As a player, you don't see the choices of a companion the referee controls. If you play with friends and no referee, the warning includes characters without a player. If you play alone without a referee, the round starts without a warning.

In a game with no referee, a round in which nobody has anything to declare starts by itself. A guard against a gaze doesn't hold it up: the character keeps the guard from the round before, and you change it with **Guard against a gaze** under **More** in the turn panel.

When the round starts, the game rolls initiative and the first turn begins. A hit or a failed saving throw can disrupt a spell before the caster acts. The caster loses the memorized spell and the story reports the loss. With individual initiative, the **Party** list shows **Acting** on the caster's turn. Look for **Spell disrupted** on the caster's card.

When more than 6 people are on the field, everyone you don't give orders to has one line, and so does a person of yours who has nothing to choose or only the guard against a gaze. When a line has an arrow at its end, select it to open the fields.

A retainer who deserts has a **Deserting** badge. Next to an enemy, their row has one button, **Retreat**, because they can't move away without it. Anywhere else they have nothing to declare. A companion whom the referee controls shows **Declared** once the referee has declared for them, and nothing before that.

A confused character, such as one caught by the *confusion* spell, has one line with a **Confused** badge. You don't have to declare anything for them, and **Start round** never asks about them. To declare for your own character anyway, select the arrow on their line, and select it again to close the card. The hint "What you declare for Wren might not happen." is there because the confusion can take over the character's turn.

### Take a turn

When a character you control can act, that character is highlighted in the order strip and in the **Party** list, and a screen reader announces "Your turn" and the name. The **Battle** tab shows the turn panel for the selected character. After any command, the selection moves to your next character who has something to do, and it does the same when someone else's command finishes the selected character's turn. Press `A` to jump to that character yourself.

The turn panel shows, from top to bottom:

1. **The character's card:** The name, the class and level, a hit point bar, its conditions, and badges for what the character declared.
2. **A move hint:** "Select a highlighted square to move." When a move ends next to an enemy, the hint adds "A move ends next to an enemy." A character who can't move shows the game's reason instead. Once the party's turn has passed the movement phase, the panel shows no hint, because the order strip shows the phase.
3. **Exits:** One button for each exit you can try to reach.
4. **Attacks:** One button for each target the game accepts.
5. **Magic and items:** One button for each spell, scroll, wand, potion, flask, or other item use the game accepts, and **Turn undead** and **Wake** where they apply.
6. **Other actions:** You can **Hide in shadows**, use a door, **Strike a body**, **Give an item** or **Ready an item** when the turn allows it. **Ready an item** lists the items in your pack and shows what you put away for each. If you can't ready an item, its row shows why. If the same reason rules out every item, as when you cast a spell, the button stays unavailable. Readying an item from this list ends your turn.

The turn panel lists the move hint and exits above **Ends the turn**. The heading stays above the prompt while you choose a target for a spell, an item or a blow. If you can only move or try an exit, the panel omits the heading, even if it lists items you can't ready.

At a table where **Readying takes an action** is off, **Ready an item** sits on the character's card instead of under **Other actions**. Readying from the card takes no time, so the character keeps their move and their action, and the character stays selected. It's there until the character acts or ends the turn.

Everything you can do on the board you can also do from this panel.

Clicking another member's figure works like selecting their name in the **Party** list unless you're choosing a target. With the cursor on another member, `Enter` wakes them if you can. Otherwise, if you can give them only one item, `Enter` gives them that item. The cursor shows the same tip as the pointer. The board announces what `Enter` does before you press it. Press `Shift+F10` to see all the choices at that square.

Taking an action ends the character's turn, but moving doesn't, so a character can move and then act. Select **End Wren's turn** (`E`) to end a turn without acting. The game asks before you give up a move or an attack. If Wren has only part of a move left, the game skips the question and leaves Wren out of the one for **End the party's turn**. If you restore a game you saved after a move, you might still get the question.

The default is **Individual initiative**. With side initiative, **Turns on the grid** sets how the party shares its turn.

- **Individual initiative:** Every combatant takes a whole turn in the order the dice set.
- **Side initiative, in phases:** The side that wins initiative acts first. The party moves, then makes missile attacks, then casts spells, then fights in melee. Within a phase, any character who hasn't finished can act, in any order. An action in a later phase ends the earlier phases for the whole party. If another character would lose a chance to act, the game asks before you go ahead. For example, **End the movement phase?** names the other characters who can still move. If Gus has used part of a move, you might see "Gus will lose their remaining movement." Giving an item and waking a sleeper both count as actions in the spells phase. The question updates as the battle changes. It closes if the action becomes impossible or nobody stands to lose anything.
- **Side initiative, one member at a time:** Each character takes a whole turn before the next one starts, in the order the players choose. After one character's first command, the others can't act until that turn ends.

When more than one character can act, the action bar adds **End the party's turn** (`Shift+E`). It asks first when a character still has something to do.

### Move

The board highlights the squares the selected character can reach. A pattern marks squares where the move ends, such as a square in a web. Point at a square with the mouse or keyboard cursor to see the path and a tip. Click or press `Enter` to move there, even if a body lies on the square. If you can also strike the body, choose the blow from the square's menu. Right-click the square, press and hold on a touch screen, or press `Shift+F10` to open the menu.

A diagonal step costs more than a straight one. A character can't cut the corner of a wall. You can move through a living ally's square but can't stop on it. You can split a character's move into several moves in one turn.

The game refuses a path through a wall that the board shows, and the character doesn't move or spend any movement. A path into dark ground can meet a wall or solid rock that the party hasn't seen. The character then stops on the square before it and spends the movement up to there and the cost of the step that was refused.

A move ends when the character steps next to an enemy the character can see who is able to fight. After that, the character can move only by the fighting withdrawal or retreat declared for the round. That move can't bring the character nearer to the enemies the character was next to, and it has to end away from all of them.

The tip's lines say why a square doesn't work, such as "Out of Wren's reach this turn.", and warn of a hazard on the way, such as "The way crosses a web." The game decides every one of these, and the board only shows its answer.

### Attack

A melee attack reaches the eight squares around the attacker, but not through a wall or around a corner. A missile attack needs a target farther than 5 feet away, within the weapon's range, and in the attacker's line of sight. A thrown flask and a spell need the same line of sight. The board shows every monster that isn't invisible, so it can show a monster that the selected character can't see from where they stand, such as one around a corner. The turn panel offers no attack on that monster.

In the turn panel, choose the attack for your target, such as **Attack Goblin 2**. If you can use several weapons, choose one from the menu. Missile weapons show the range band, as in **Sling, short range**. If you carry more than one kind of ammunition for a weapon, the menu has an entry for each kind. If you hold a bow or a sling with nothing to shoot, the panel says so, such as "Poppy has nothing to shoot from the sling." When two different weapons have the same name, the buttons and menus number them in character sheet order, such as **First dagger** and **Second dagger**. The menus also number stacks of ammunition with the same name in the order they appear on your character sheet.

Click a monster on the board to attack with the first weapon the game lists. To see your choices, right-click the square, press and hold on a touch screen or press `Shift+F10`. The menu lists **Move here** first when you can move there. Under **Ends the turn**, you might see **Attack with the sword**, **Shoot with the sling** or **Throw the dagger**. The tip for a missile attack includes the range band, as in "Shoot with the sling, short range".

If a body lies on a square with no standing figure, click the square or press `Enter` there. Your character moves there if they can. If they can't move there but can strike the body, they strike it.

To choose a body and a weapon, open the square's menu and select an attack by name, such as **Throw the dagger at Goblin 1's body**. If a monster stands over the body, the menu lists attacks on the monster before attacks on the body. Click the monster or press `Enter` on its square to attack it. If someone in your party stands over the body, the menu lists the attacks on the body too. If your spell or item can target only the body on that square, the tip names the body. Click the square to target it. **Strike a body** in the turn panel lists every body you can strike and each weapon you can use on it.

When your thief can back-stab, the **Back-stab** button or its menu shows the reason beside each weapon. If all the weapons share a reason, you see it on the button before you open the menu.

- **By surprise** means the party has a free round because it surprised the monsters.
- **If hidden** means the back-stab depends on your thief's attempt to hide. The game rolls in secret. Your thief might make an ordinary melee attack.
- **From behind** means your thief stands behind a monster that someone else has attacked in melee since the start of its last turn. This option requires **Back-stab in melee**.

Point at a monster that's asleep, paralysed, or turned to stone to see **Helpless** under its name. When you move the keyboard cursor to its square, your screen reader announces the monster's name followed by "helpless".

### Cast spells and use items

Select your declared spell (**Cast Sleep**) or scroll (**Read scroll of light**), or choose another item. If you need to select a creature or a square, the board takes focus after any confirmation. The cursor can start on a monster beyond the spell's reach. If you leave the board and come back, the cursor returns to its last square. For an area, it returns to the square you last aimed at.

- **One target:** When you see **Choose a target for Sleep**, select a marked creature. If the spell can reach other creatures, the tip lists them, as in "Can reach Goblin 1 and Goblin 2." The dice can decide how many the spell affects.
- **Dead party members:** They don't appear on the board. The menu for a spell or scroll such as *raise dead* or *neutralize poison* lists the dead party members you can target. Select a name. To use *raise dead* against a monster, choose **Destroy undead** if the menu opens, then select the monster on the board.
- **Several targets:** A spell such as *magic missile* that fires more than one missile reads **Choose 2 targets for Magic Missile**, with the number the game requires, or **Choose targets for Magic Missile** when the game gives no number. Select creatures to add or remove them, then select **Cast** (`Enter`).
- **An area:** The heading names your spell or item, as in **Aim fire ball** or **Aim wand of fire balls**. Move the pointer or keyboard cursor to aim. For a line, choose a starting square and a second square to set the direction. For a cone, choose a square in the direction you want, even past the edge of the battlefield. The board shades the area and outlines the creatures it catches. The turn panel lists them by name, as in "Catches Goblin 1 and Goblin 2." If the area misses everyone, you see "Catches no one." The tip on the board shows the sentence if you scroll any part of it out of view or fold the battle sheet on a phone. If your table allows friendly fire, the area can catch party members. When it does, the turn panel lists them first and highlights the sentence. The game doesn't ask you to confirm friendly fire. Select **Cast** for a spell or **Use** for an item, or press `Enter`. Your screen reader announces what `Enter` does, as in "Enter uses the wand of fire balls here."

![Mazpar aiming a wand of fire balls: the board shades the squares the fire ball covers and outlines the three goblins it catches, and the panel says Catches Goblin 1, Goblin 2, and Goblin 3 above the Use and Cancel buttons](../images/grid-area.webp)

Select **Cancel** or press `Esc` to back out of a pick. Using **Turn undead** when the party sees no undead, or using a magic item the party hasn't identified, asks first.

### Use doors and exits

A character beside a door can open or close it, with **Open the north door** or **Close the north door**, naming the door's side. A locked door opens only for the character who carries its key, and a stuck door stays shut, because nobody forces a door in a battle. A door action ends the turn.

Choose an exit in the turn panel, such as **Leave by the west exit**. You can also right-click the exit on the board and choose the same action. With the keyboard, move the cursor to the square beside the exit and press `Shift+F10` to choose a way out. When the game asks **Leave the battle?**, choose **Leave** in a dungeon or **Leave battle** on a hex.

Crossing the exit ends your turn. Your character takes no further part in the battle. If an invisible monster stops you short of the exit, your turn continues. The party flees when the last character who can still move leaves the battle. The monsters may pursue.

When several exits lie on the same side, the buttons show their positions. For example, **Leave by the west exit** can end in **(north)**, **(middle)** or **(south)**. The game counts every exit on that side, even those you can't reach this turn. Each exit keeps the same name from turn to turn. Point at a button or use `Tab` to focus it. The board highlights the exit square.

### Take a deserter's or a companion's turn

A retainer who deserts only flees, so on their turn the panel offers no attacks, spells, or items. Move them toward an exit, and select the exit when they reach it. When they can't move, the panel says so, and you can only end their turn.

On the turn of a companion whom the referee controls, the **Battle** tab shows their name and class, and the action bar says that everyone waits for the referee. The companion has no hit point bar for you, on the board or in the **Party** list.

### When a character is confused

At the start of a round, a confused character makes a saving throw. On a success, you take their turn as usual. On a failure, the game takes their turn, and the status in the **Party** list is **Takes no orders** until that turn is over. A small barred ring marks their figure on the board, and pointing at the figure says the same. They might attack a friend. Nobody waits for you to take that turn.

With individual initiative, a character can also become confused in the middle of a round, before their turn. They make the saving throw when their turn comes, and their status is **Waiting** until then.

The board plays the character's turn with the monsters' turns. **Confused** appears over the character, and the heading of the **Battle** tab reads **Wren acts in confusion** or **Wren is confused and does nothing**. The story has the same line above whatever the character did, and a screen reader reads it as the turn plays.

The card shows **Confused** while the condition lasts, also in a round when the saving throw succeeded.

### Act last

With individual initiative, choose **Act last** or press `D` to move your character's turn to the end of the order. You can do this once per round, before you spend movement or take an action. A blocked step counts if it costs movement. **Act last** is unavailable if nobody comes after your character in the order strip. If you referee, turn on the referee lens to include monsters the party can't see.

If your character's new place falls out of view in the order strip, a notice above the action bar tells you whom your character follows, as in "Edda follows Garrick in the order." The notice lasts up to 5 seconds. Your next command clears it.

Your screen reader names the combatant your character follows in the new order. The **Party** list shows **Delayed** until your character's turn comes around again, then **Acting**.

If you restore a game you saved after a move in the same round, **Act last** may still appear available. If you choose it, the game refuses and tells you why.

### Move the view

A battle opens with the whole battlefield in view. With **Follow the fight** on, the board zooms in to 48 pixels per square at the start of the first turn. A battlefield that already fits at that size or larger stays in full view. If you join during a turn, **Follow the fight** opens the view on the character or monster whose turn it is.

In the close view, **Follow the fight** pans far enough to show who acts, where a move ends, or who comes under attack. You see more ground around a character you command when their turn starts. The view jumps if you use reduced motion or select **Skip**. The board pauses automatic pans while you choose a target for a spell or an item.

If you view the whole battlefield, the board fits it above the **Battle** sheet each time you expand or collapse the sheet. In the close view, **Follow the fight** pans to show the acting figure above the sheet. If you resize the sheet while you aim a spell or an item, the view pans to the target square instead.

The two **Board view** switches work independently.

- **Follow the fight** (`F`) is on by default. Turn it off and the board pans only when you move it or the keyboard cursor. Your browser remembers your choice across battles.
- **Show the whole battlefield** (`0`) stops the board from following the action while you look over the battlefield. Press `0` again to return to the figure whose turn it is. Between rounds, you return to the selected character.

Zoom to set the size of the squares for the rest of the battle. Press `C` to centre the view on the selected character. Both controls return you to the close view. Neither changes **Follow the fight**. You can also drag the board with either switch on or off.

On squares at least 24 pixels wide, the corner shows a monster's number or a party member's initials, such as **JR** for Jo Reed. If two members share initials, you see the first two letters of each name. If those match too, the board adds numbers in marching order. If Wren marches ahead of Wrath, you see **Wr1** for Wren and **Wr2** for Wrath.

### Watch the round

The board shows each move and action in order. If the controls stay active during a move, you can give another order before the move ends.

With individual initiative, the order strip shows whose turn it is. When the board reaches your next character, their figure turns yellow and the **Battle** tab shows **Acting**. You can give orders then. A screen reader announces the turn. Select **Skip** (`Esc`) to go straight to the result. You can inspect the board while you wait. The game ignores clicks and keystrokes that would give an order early. With reduced motion, playback takes no time.

The game plays the turns of monsters and NPC adventurers one at a time. It also plays a character's turn when confusion takes over. During these turns, the **Battle** tab shows a heading such as **The goblins are acting**. The action bar offers only **Skip**.

After the monsters act or you choose **Skip**, open the **Battle** tab. Under **Enemy actions**, you see who attacked and how many hit points each character lost. You might read "Goblin 1 attacked and missed." or "Wren lost 4 hit points." A monster can lose its nerve and stay on the field. You might read "Goblin 2's morale broke." If it escapes, you might read "The goblin got away."

Your screen reader announces the account once. The account stays on the tab until you select **Close**, the monsters act again or the next round starts.

### Wait for other players

While you wait, the action bar shows who can act, as in "Waiting for Sam (Wren)." If the referee plays Wren because the seat is empty, you see "Waiting for the referee (Wren)." The referee sees the players' names when only their characters can act. The board, the story and the **Party** list show each move and action. When the game plays a turn, the **Party** list updates after the board shows it.

In a game with no referee, if Sam takes your turn while you're idle, you see "Sam gives Wren's orders." [Move the pointer, press a key, click or tap](play-with-no-referee.md#step-away) to get your orders back.

You can read any member's card even if all your characters die or you have no character in the battle. Select a name in the **Party** list.

### What you can't see

The party sees every monster on the battlefield that isn't invisible, in the party's light or beyond it, and the board shows them all. An invisible monster appears on the board when its invisibility ends. Ground the party hasn't seen is dark, and a square there shows "Out of sight" in its tip, or "Out of sight behind a wall" when a wall the party has seen stands between it and the ground the party has seen. The board draws a wall only where the party has seen one. You never see a monster's hit points. The referee sees more with the referee lens on, and none of it reaches your browser.

### Play on a phone

At any width under 1100 pixels, a battle on a grid fills the screen between the top bar and the action bar, and the tool rail goes away. There is no **Map** button, because the board is the map. The order strip at the top scrolls sideways to show the current turn and the next one. It shortens long names but leaves each monster's number in view. A screen reader reads each name in full.

The **Battle** sheet shows the same choices as the **Battle** tab. You can use the board above the sheet. The **Board view** buttons appear there in one or two columns. The buttons disappear if neither layout fits.

- **Peek:** The sheet folds down to about 120 pixels when your character's turn starts. You see the selected character's name, status and one line. If the game refuses your action, you see the reason in red. While you aim, you see a prompt such as **Choose a target for Charm Person**. When you can attack, you see "Attacking ends the turn." Otherwise, you see a move hint or who you're waiting for. While the monsters act, you see a heading such as **The goblins are acting**. Expand the sheet to read their account.
- **Expanded:** Select **Expand** on its handle to fill up to 70 percent of the screen, and **Collapse** to return to peek. Between rounds, it opens expanded for a player who has something to declare, and it stays at peek for a player whose characters have only a guard against a gaze to choose.

![A battle on a grid at 390 pixels wide: the order strip shows Round 1 and the turn order with Flarg highlighted, the board fills the screen with the squares Flarg can move to, and the Battle sheet at its short height shows Flarg with Eyes averted and the move hint](../images/grid-phone.webp)

The **Journal** and **Referee** tabs, and the **Story** tab on a phone, open from **Open panels** in the top bar.

Touch has no hover, so the board takes two taps. Tap a square or a monster once to see the path and the tip, which appears in a card above the sheet. Tap the same square again to move or attack. Press and hold for every choice there, drag to pan, and pinch to zoom. In a narrow action bar, the buttons show icons only, with their names as tooltips, and **More actions** holds the rest. **End the party's turn** is the last button to lose its words.

### End of the battle

When the battle ends, the last monsters' turns finish or you skip them, and then the summary appears over the board, as it does by range (see [Aftermath and end of the game](#aftermath-and-end-of-the-game)). A summary of a battle on a grid has no range track and no **Replay last round**. When you close the summary, the dungeon map returns, the map tools come back, and the **Battle** tab turns back into **Party**.

## Declare actions in a battle by range

Choose an action for each of your characters who can act this round. The game saves each choice as you make it. You can change it until the round resolves. With automatic resolution on, the round resolves once everyone has declared and the game accepts all the actions. Otherwise, the caller or the referee resolves the round.

By range, each side acts as a whole. On the party's turn, the characters move, shoot, cast spells, then fight in melee.

- With **side initiative**, each side rolls once.
- With **individual initiative**, each party member who declares rolls for the party. Each monster group rolls for its side. The best roll wins initiative for the whole side. The side with more rolls tends to go first. For example, four party members roll four dice against one die for a group of twelve goblins.

Some monster groups don't roll for initiative. Pit vipers come first in the order. Zombies come after both sides take their turns but before slow attacks. With individual initiative, a character who declares an attack with a slow weapon still rolls, but that roll can't win initiative against a monster group that rolls.

A range track at the top of the battle board shows the distance from the party line to each monster group, and the list below it shows every character who can act this round. In a dungeon, each rank of the party is a column. The front rank stands inside a band labeled **Front rank**, and each rank behind it stands one column farther back, labeled **Rank 2**, **Rank 3**, and so on. The track is tall enough for the widest rank the space allows. When there are more ranks than fit across the track, the last column is a count such as **+3**, labeled with the ranks it stands for (for example, **3 to 8**), and its tooltip names the characters in those ranks. While a round plays back, the columns follow each beat: when a character closes in alone or falls, the ranks behind re-form in the same beat. A group that breaks and runs stays on the track, marked as fleeing, and you can still aim at it until it escapes. A group that has escaped moves to the track's tray, labeled **Escaped** (or **Gone** when the tray also holds slain monsters). Once anyone has declared a move, the track shows a faded portrait in a dashed ring where each moving character will stand, in the column of the rank the character will stand in. A retainer who deserts and is more than 30 feet behind the rest of the party stands in a tray at the left end of the track, labeled **Deserting**, with their distance from the party line. On a phone, or once anyone is in the tray, a deserter goes there as soon as they're behind everyone else. When the tray also holds the fallen, its label is **Fallen**. Party members see one another's actions in real time, so the group can coordinate targets, spells, and movement.

Select **Collapse** at the top right of the board to fold it to its header, one line that says where each monster group stands (for example, "4 skeletons, 10' away · 2 goblins, in melee"), and the playback. **Expand** brings back the range track and the rows, and a board you collapsed stays collapsed from round to round. On a screen 640 pixels wide or wider, the expanded board covers the map for the whole battle, so opening an action composer never changes its size. When everyone doesn't fit, the board scrolls as one, with its header and footer in view. Each round that starts playing scrolls the board back to the top, so you see the whole range track and the playback.

On a phone, the battle fills the screen between the top bar and the action bar, and the view scrolls as one. During playback the strip sticks to the bottom of the screen, so the beat stays in sight wherever you scroll. Select **Map** to look at the map, and **Back to the battle** to return where you left off. The party panel, the story, and the journal open from the top bar's dock button, as they do elsewhere on a phone.

![The battle board in round 1, with faded portraits on the range track where Flarg and Tinks will stand, and Clarence's row saying his attack won't work](../images/battle.webp)

### Declare with last round's action or the full choices

Each of your characters' rows offers an action or says **Not declared** until you declare, and **Declared:** followed by the action once you have. Every way of declaring below saves the action the same way, with no confirmation step:

1. Starting in round 2, a character's row offers the action you declared for that character last round, with the repeat icon (for example, **Hold**). A blow at one creature is offered at that creature again while it stands, and at its group once it has fallen or fled. The game checks it beside the actions your party already declared. Select it to declare it again. A character who closed in and attacked last round and now stands in melee is offered the plain attack (for example, **Attack the goblins with a sword**). A character who only closed in last round isn't offered **Close in on** again once they can attack from where they stand. Their row offers only **Actions**, or the attack itself with **Suggest actions** on, and **Declare all** skips a character whose row offers only **Actions**. If the game would refuse last round's action now, such as an attack on a group that escaped, the button is unavailable and says why. The action bar offers the same choice for your next undeclared character as **Declare for** followed by the character's name (press `A`). In a narrow action bar, that button shows only the action, such as **Hold**, or only its icon when the action is too long to fit beside **Declare all**. The game remembers last round's actions, so they're still offered after you reload or open the table in another browser.
   - **Suggest actions:** Select **Board options** (the settings icon in the battle board's header) and turn on **Suggest actions** to have the board suggest an action for a character with no action from last round, or whose action from last round won't work now. It's off until you turn it on, and the setting applies to this browser only. With it off, a row with nothing to repeat, such as every row in round 1, offers only **Actions**, and the action bar shows **Actions for** followed by the character's name (press `A`). In a narrow action bar, such as on a phone, that button reads **Actions**.
   - **Words for moving and attacking:** An action that starts with **Close in and** moves and attacks (for example, **Close in and attack the goblins with a sword** or **Close in and throw a dagger at the goblins**). **Close in on** only moves. When the board suggests **Close in on** because the game would refuse the close and attack, the button's tooltip gives the game's reason.
2. For any other tactic, select **Actions** on the character's row (or press `1` through `9` for your first through ninth character) to open the action composer. It opens on **Hold** when the character has no declared or offered action and the game refuses every attack they could make, such as for a character with only a sword behind the front rank. Choosing a tile or a button there saves the action at once, and **Close** puts the composer away:
   - **Attack:** Pick a target group. A character with two or more weapons in hand has a **Weapon** list, which starts on a weapon that the game accepts for an attack. While you haven't chosen one, a group that the listed weapon can't attack uses another weapon in hand when the game accepts it, and the group's tile names that weapon. Choose a weapon in the list to use it on every group. To strike one creature of a group, open the menu on the group's tile, such as **One goblin**, and choose the creature. The menu lists only the creatures the game accepts for that blow, under **Standing**, **Helpless** (a creature you can see is asleep, paralysed, or turned to stone), and **Fallen**. A sword reaches only the creatures in the group's front rank, whereas a sling or a thrown flask of oil can reach any of them. **Any goblin** aims at the group again. The menu appears when it offers a real choice: two or more creatures, or one that has fallen. The row then reads, for example, **Attack Goblin 2 with a sword**. If that creature falls or runs before the blow comes up, the blow lands on another creature of the group, and the playback names the one it struck. The composer offers every group, however far away, with one row for each. The game checks each row when the composer opens. A row says how the character would attack, such as "Closes in, then throws a dagger.", which can change if the monsters move first. A group the character can't reach this round shows **Too far**, or **Blocked** behind a full front rank, and a row the game refuses for another reason is unavailable with that reason. If the check can't run, every row stays available, and the game's reason shows under the row once you pick it. When a member wields a bow, a crossbow, or a sling, the **Attack** tab shows the ammunition the shot fires and how many are left, such as "Arrows, 20". A member who carries more than one kind, such as arrows and silver tipped arrows, chooses with an **Ammunition** list. With one kind, the same text shows without a list. An empty quiver reads "Sling stones, 0", and the game's refusal shows on the target's row. The declared row names ammunition that isn't the plain kind, such as "Shoot at the goblins with a short bow and silver tipped arrows". A shot that the row offers again keeps the chosen ammunition while the member still carries it, and fires plain ammunition once that stack is gone. When your thief can back-stab, **Back-stab** starts checked. If you change a saved attack, the box shows your previous choice. In the party's free round, the box says "Strike by surprise." If the back-stab depends on hiding, the box says "Back-stab if Tinks is hidden." The action then reads "Back-stab the goblins if hidden".
   - **Cast:** Choose a memorized spell and aim at monster groups, specific individual monsters (such as `Goblin 2`), or party allies. A spell that affects an area, such as *bless*, can also be centred on a party member: **Centred on** lists each member the game accepts, with the caster marked **(self)**. When the spell can be cast more than one way, choose how first, and the targets follow that way of casting. A spell that only works on a door, such as *hold portal*, isn't offered in battle. A target the spell can't reach this round shows **Too far**, and *magic missile* has one **Missile** choice for each missile, under **Missiles**.
   - **Move:** Choose **Close in** on a monster group, **Fighting withdrawal**, or **Retreat**. The game checks each **Close in** before you choose it, and one it would refuse is unavailable, with the game's reason. To swap ranks with another party member, choose that member in **Trade places with**, or **No one**.
   - **Item:** Drink a potion, read a scroll, throw oil or holy water, or activate a magic item. A flask of oil and a staff's charged strike have the same menu of creatures as an attack. A scroll whose spell has a reversed form has a **Read the reverse** checkbox followed by the reversed spell's name in parentheses.
   - **Ready:** The **Ready** tab appears while the character has an item in the pack to take in hand, such as a short bow. Each tile names an item and says what goes back in the pack, such as "Puts away the shield." A tile the game refuses is unavailable with the reason. Readying takes the round. The next round, the **Weapon** list on the **Attack** tab offers the item, and the row doesn't offer the readying again. At a table where **Readying takes an action** is off, the composer has no **Ready** tab. **Ready an item** sits beside **Close** at the top of the composer instead. The item goes into hand at once, and the character then declares any action, such as a shot with the bow just readied.
   - **Wake:** The **Wake** tab appears while another living party member is asleep. Each sleeper has a tile titled with the member's name, and a tile the game refuses is unavailable with the reason, such as "Shaking won't wake Flarg."
   - **Hide:** A character with the hide in shadows skill, such as a thief, has a **Hide** tab every round. **Hide in shadows** sets up a back-stab instead of acting. When the game would refuse the hide, the button is unavailable and says why, for example "Tinks will be in the front rank this round." Another character's planned move can change that while the tab is open, such as a fighter who closes in ahead of the thief. The referee rolls in secret, so the board never says whether a hide worked. A **Hiding** badge on the character's row shows who is hiding. A saved hide or back-stab stays on the character's row even when it no longer works, and the row says why.
   - **Give**, **Turn undead**, and **Hold**.
   - When a monster with a petrifying gaze is in the fight, a **Guard against the gaze** selector at the top of the composer lets you choose **No guard**, **Avert eyes**, or **Use a mirror**. **Use a mirror** appears only for a character who carries one. The row then adds ", averting eyes" or ", using a mirror" to the action.
3. When two or more of your rows offer an action, select **Declare all** and the number of offers (`Shift+A`), such as **Declare all 5**, in the board's footer to declare them all at once. The button's tooltip lists each person and their action.
4. To change an action before the round resolves, select **Change** on the character's row. The composer highlights the saved choice, and choosing another one replaces it. Select the clear button (`X`) to remove the action.

You also declare for a confused character in a battle by range. Their row has a **Confused** badge beside the name. The composer starts with "What you declare for Wren might not happen.", because the confusion can take over the character's round.

### Declare for retainers, and wait for a companion

You declare for your character's retainers as you do for the character. A row's token has a gold coin when the person is a retainer.

![The battle board in round 1 with six people in the front rank: the rows of Flarg and the retainer Bram Stott say Close in on the goblins, the rows of Clarence, Mazpar, and the retainer Nell Tarrow wait for their players, and the row of the companion Osric Penn reads Waiting for the referee](../images/battle-retainers.webp)

When more than 6 people are in the fight, the rows of the people you declare for come first, in marching order. Everyone else has one short row with their name and whether they have declared. The rows keep these places for the whole battle.

- **A retainer who deserts:** The row shows a **Deserting** badge. A deserter won't attack, cast, or follow any other order, so the row offers only **Flee**, or **Hold** when they can't get away. A deserter who hasn't declared when the referee resolves the round flees. They leave the party when the fight ends, and take what they carry.
- **A companion whom the referee controls:** The referee declares for them, and the row reads **Waiting for the referee** until then. Once the referee has declared, the row says so, and the range track shows where the companion will stand. You find out what else they do when the round plays. You see no hit points for the companion.

### See who still has to declare

The footer of the battle board counts the characters who have declared (for example, **1 of 4 declared**), lists who is still to declare by player and character, and states what starts the round:

- With **Resolve battle rounds automatically** on (the default), the round resolves by itself as soon as everyone has declared.
- With automatic resolution off, the footer names the caller, and the caller or the referee selects **Resolve round** (`Ctrl+Enter`, or `Cmd+Enter` on macOS) once everyone has declared.
- If a character's action won't work, the footer says that the character needs a different action before the round can resolve (for example, "Tinks needs a different action before the round can resolve."), and the round waits for that action to change, with automatic resolution on or off.

Once you have declared for all your characters, the board's footer says who the table is waiting for. While the board is collapsed, the action bar says it.

### Declare in a game with no referee

![The battle board in round 1 of a game with three friends: 3 of 4 characters have declared, and the footer says that the round waits for Ben to declare for Hedda](../images/battle-friends.webp)

Every round resolves by itself once everyone has declared, so there is no **Resolve now**. You declare on the battle board. The action bar has the same buttons only while the board is collapsed, or while you look at the map on a phone. The footer depends on who plays:

- **When you play alone:** The footer has the count of declared characters. From round 2 on, **Declare all** repeats everyone's last action at once.
- **When you play with friends:** The footer also says who the round waits for, such as "Waiting for Ana to declare for Osric."
- **When a friend is away, or a round has waited five minutes for them:** Anyone in the game can declare for that friend's characters. The row then credits whoever declared. For a friend who is away, **Have them hold** in the footer declares **Hold** for each of their characters who hasn't declared. A deserter's row has **Flee** instead. A friend who comes back can change the action until the round resolves.

## Resolve the round and watch playback

When the monsters act before the party's first round, such as after they surprise the party, the board plays what they did as soon as it opens. If you reload the page, you see the battle as it stands.

A referee can also select **Resolve now** to resolve the round before everyone has declared. Every character without an action holds that round, except a deserter, who flees. An action that someone already chose is never replaced.

If the game server fails while a round resolves by itself, the battle board says so and every action stays. The caller and the referee can select **Resolve now** to try again. In a game with no referee, anyone can select **Resolve round**.

### See why an action won't work

The game checks the round each time an action changes. If an action won't work, the character's row shows why. For example, your thief can't hide if another character's move puts the thief in the front rank. The action stays on the row. If another character changes their move and the action works again, the warning disappears. Until then, **Resolve round** and **Resolve now** stay unavailable.

Sometimes the game can't check the actions. The footer then says that actions can't be checked right now, and that you'll find out if one won't work when the round resolves. **Resolve round** stays available. If an action still can't be carried out when the round resolves, the board names the character and the reason, and the round waits until someone changes the action.

### Watch playback

Once the game accepts the round, it rolls initiative, movement, attacks, damage, saving throws, spells, and morale checks, and the battle board plays the round back one beat at a time. The playback strip narrates each roll, and the range track and the party panel follow the hit points and conditions of the beat on screen. Each beat stays up long enough to read: a short line lasts about a second, an attack with its roll about two and a half seconds, and a death or a spell holds a moment longer. A burning flask of oil deals its second die of damage at the end of the round after it hits, so that damage plays after the next round's attacks. The story names each monster group that doesn't roll for initiative this round. The board shows no conditions on a group that none of your characters can see.

Playback runs separately in each browser, so pausing or slowing yours never holds up anyone else. Each round plays as soon as it arrives. The story shows each line of the round when the board reaches it, so it never tells you a result early. Use the controls on the strip to set your own pace:

- **Play** (`K`) plays the round from the beat on screen, and **Pause** (`K`) holds the beat on screen.
- **Step back** (`,`) and **Step forward** (`.`) move one beat at a time and pause there. Stepping back from the first beat of a round reaches the round before it.
- **Playback speed** offers **Very slow**, **Slow**, **Normal**, **Fast**, and **Very fast**, and the menu's **Start each round paused** chooses whether each round waits for **Play** on its first beat, "Round 2 begins.", or plays by itself, which is the default. Your browser remembers both.
- **Skip** (`Esc`) jumps to the end of the round, where the strip sums it up.
- **Replay** on the summary plays the last round again from its first beat, without pausing. Pressing `,` at the summary steps back into the last beat of the last round.

The battle board keeps one size for the whole battle: while you declare, when a round arrives, while it plays or waits paused, and through the last round. While a round plays or waits paused, the playback strip has one height, which fits two lines and its die. The story has each roll's bonuses. A beat with longer lines shows its first line, as many further lines as fit, and "And 2 more." for the rest, and never scrolls. The last round's summary does the same with its chips. The story has every line. When the strip has nothing to say, such as before round 1, it isn't there. On a phone, the strip between rounds is as tall as its result. While a round plays back, the footer's **Declare all** waits until the playback ends, as the rows' one-click actions do. Whether it's running or paused, the character rows and the footer show the round that's playing and dim so that your eye goes to the playback. Each row shows the action its character declared for that round, and the footer reads, for example, **Round 1 is playing**. The next round's count, waiting list, and **Actions** buttons appear when the playback ends or you skip it (`Esc`). A **Hiding** badge appears only after the playback reaches the beat where the character hides. The heading of the board names the round that's playing. If the next round resolves while your playback is paused, the strip moves to the start of the new round and stays paused, and stepping back reaches the round you were watching.

Four moments play as beats of their own:

- **A sleeper shaken awake:** The waker's token and the sleeper's token light up, and the asleep marker clears at that beat.
- **A disguised monster that dies:** The group's token lights up, and the story says what the monster was. The token's name changes only where the game's view of the group changes the label.
- **A vampire destroyed by sunlight:** The group's token shows "Slain" in the color of a death and fades out instead of rising. The death that follows adds no beat of its own.
- **Sprites cursing together:** The sprites' token and the cursed member's token light up together, and the saving throw follows as its own beat.

If you reduce motion (see [Sound and motion](table-and-town.md#sound-and-motion)), rounds don't play back by themselves, and the strip shows each round's summary at once. **Replay** then starts paused on the first beat, so you can step through the round, and **Start each round paused** shows as on and can't be changed.

## Aftermath and end of the game

When the last round of a battle resolves, your screen stays in the battle until your own playback of that round ends: the board keeps its size, the top bar still shows the battle, and the action bar offers only **Skip playback**. Nothing on screen names the result before the round shows it. The rows drop their controls while the round plays, and the footer goes away. Nobody waits for anyone else's playback, and if anyone acts in the game meanwhile, your screen moves on at once. Skipping (`Esc`) shows the result straight away.

When the playback ends, a summary takes the board's place, with the range track as the fight ended, except after a chase, when it has no track. A battle that turned into a chase gets its summary when the chase ends. An encounter that ends with no battle, or before any round of the battle resolves, has no summary. Its title says how the fight ended, for example **The goblins are beaten**, **The goblins are driven off** when every monster ran away or was turned, **The party escapes**, or **The party and the goblins part ways** when the referee ended the battle. It lists defeated monsters, experience earned, fallen party members, who deserted, joined, or left the party in the fight, and what was left behind when the pick up row doesn't already list it. When the adventure adds a journal entry during the fight, such as a note that a slain monster got back up and fled, the entry shows on parchment at the top of the summary. An entry that the adventure added when the party first met the creatures stays in the story and the Journal, and the summary leaves it out. A screen reader hears that entry when the party meets the creatures. A character who gained a level in the fight gets a gold row below the journal entries, with the hit points the level added and the character's new title when the class has one. A summary stays until you close it or the party moves. A screen reader hears the levels after the summary's title. If you open the table, or reload it, just after a battle ended, the same summary shows at rest, track included, with **Replay last round**. In a game with no referee, you pick up dropped goods and treasure from the summary while it's open, and from the room's list after you close it. On a phone, the scene panel folds to its title bar while the summary is open, because the summary has the same rows. Expand the panel to show it above the summary.

In the summary:

- **Pick up** collects dropped goods, and the line under "Dropped goods" lists what lies there. Each treasure the party can reach appears as a row with its full description and a **Take** button. When the party has found a trap on a treasure, the row shows a **Trapped** badge and the button reads **Take anyway**, so the table decides. The card never says whether a treasure the party hasn't checked has a trap.
- Select **Replay last round** to rewatch the decisive round (**Replay the chase** after a chase), or **Close** (`Esc`) to dismiss the summary. The key press that skipped the playback never closes the summary too.

### When only one person is left

At a table with a referee, the game goes on while anyone in the party stands, even when no player can give that person orders. A member who dies or turns to stone no longer stands. A notice names the last person standing and says what the party can do.

- **A retainer in a dungeon:** The party can still travel. When it stands where it can leave for town, the caller and the referee have a **Return to town** button. In an adventure with a map, the button reads **Walk to exit**, or **Leave dungeon** when the party stands at the entrance.
- **A retainer in town:** When the town has a temple and the party can pay it to raise someone, the notice names who, and **Go to** followed by the temple's name opens its page. Otherwise the referee decides what happens next.
- **A companion whom the referee controls:** The referee acts for the party.

A retainer who was deserting stays while no player character stands, and the referee gives their orders.

On a narrow screen, the room's card folds up under the notice. The notice closes by itself as soon as someone else is back on their feet.

### When no player character stands in a game with no referee

The game goes on while a retainer or a companion is standing. During a fight, a notice on the board says who that is, and you go on giving their orders. A retainer who was deserting stays and takes orders too. After the fight, select **Play as** followed by a name to make that retainer or companion a player character, or **Restore a save** to go back.

### End of the game

In The Drowned Bell, you win when you complete the concluding quest. In [The Toll at Crookback Bridge](../adventures/included-adventures.md#the-toll-at-crookback-bridge), beat Mag Corrie, raise the east portcullis and enter Wethercote.

Some adventures require you to end the expedition after you complete the quest. If you finish the quest underground and play continues, return to town. If the town page says **Expedition open**, [end the expedition](table-and-town.md#come-home).

**Victory** shows the adventure's closing words. If you complete the quest before you win, you also read those words in the story when you complete it.

If the party falls in town, you can still try a rescue. See [End an expedition](play-with-no-referee.md#end-an-expedition) or [A fallen party in town](../refereeing/running-the-game.md#a-fallen-party-in-town). When nobody stands and the game ends, you see **The party has fallen**. An older game can show **Game over** instead.

The end screen shows game time, completed and failed quests, and separate lists for **Dead** and **Turned to stone**. At a table with a referee, it also shows the party. The referee can restore a save or select **Return to lobby**. After a loss, the referee can select **Place in town** with the lens on to try a rescue.

In a game with no referee, the screen leaves the roster to the party panel, and everyone gets the same choices:

- **After a victory:** **Choose another adventure** takes you to the adventures on the home page, and **Read the journal** opens the journal of the game you won.
- **After a loss:** **Start again** opens the party page for the same adventure, with the same people in the game. When a friend has already started it again, **Join** takes you to their game. To play on from an earlier moment instead, select **Restore** beside a save.

![The party has fallen: the names of the dead, the Start again and Home buttons, and two saves with a Restore button each](../images/end-of-game.webp)
