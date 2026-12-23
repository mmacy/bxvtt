/**
 * A battle on a grid, from the lobby to the aftermath. A referee and two players fight two goblins in the priory's
 * undercroft, and every step goes through the interface: the lobby setting, the declare step, the turn panel, the
 * board's keyboard cursor, the confirmations, the monsters' account, and the aftermath.
 */
import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import type { Actor, Crew } from './support/fixtures';
import { ADVENTURES, enterDungeon, openTable, send, setupTable } from './support/table';
import { meetGoblinsUpTheCorridor } from './support/combat';

test.describe.configure({ mode: 'parallel' });

/** The session seed that opens the fight with the goblins in reach after the party's first move. */
const SEED = 3;

/** Flarg and Tinks belong to Sam, who is the caller. Clarence belongs to Ann. */
async function gridTable(
  crew: Crew,
  options: { lobby: boolean; viewport?: { width: number; height: number } },
) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam', options.viewport === undefined ? {} : { viewport: options.viewport });
  const ann = await crew.person('Ann');
  const setup = await setupTable({
    name: 'Grid night',
    referee: ruth,
    players: [sam, ann],
    party: [
      // Flarg lights the torch the party needs to see the goblins from 30 feet.
      {
        owner: sam,
        name: 'Flarg',
        classId: 'fighter',
        buy: ['leather', 'sword', 'torch', 'tinder_box'],
        equip: ['leather', 'sword'],
      },
      { owner: sam, name: 'Tinks', classId: 'thief' },
      { owner: ann, name: 'Clarence', classId: 'cleric' },
    ],
    adventure: ADVENTURES.bell,
    seed: SEED,
    start: !options.lobby,
    ...(options.lobby ? {} : { settings: { ruleset: { combat_mode: 'tactical' as const } } }),
  });
  if (options.lobby) await ruth.seedGameStart(SEED);
  return { ruth, sam, ann, setup, tableId: setup.table.id };
}

type GridTable = Awaited<ReturnType<typeof gridTable>>;

/** The referee picks "On a grid" for "Battles in dungeons" in the lobby and starts the game. */
async function startOnAGrid(table: GridTable) {
  const { ruth, setup, tableId } = table;
  await openTable(ruth.page, setup.path);
  await ruth.page.getByRole('button', { name: 'Change settings' }).click();
  const settings = ruth.page.getByRole('dialog', { name: 'Table settings' });
  await settings.getByRole('tab', { name: 'Rules of play' }).click();
  await settings.getByRole('combobox', { name: 'Battles in dungeons' }).click();
  await ruth.page.getByRole('option', { name: 'On a grid' }).click();
  await expect(settings.getByRole('combobox', { name: 'Battles in dungeons' })).toHaveText('On a grid');
  await ruth.page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await ruth.page
    .getByRole('radiogroup', { name: 'Adventure' })
    .getByRole('radio', { name: /^The Drowned Bell/ })
    .check();
  await ruth.page.getByRole('button', { name: 'Start game' }).click();
  await expect(ruth.page.getByRole('banner').getByText('In town')).toBeVisible({ timeout: 20_000 });
  // The lobby's choice is the table's setting.
  expect((await ruth.client.getTable(tableId)).settings.ruleset.combat_mode).toBe('tactical');
}

/** The party walks into the priory and meets two goblins 30 feet up the corridor. */
async function meetTheGoblins(table: GridTable) {
  const { sam, ruth, tableId } = table;
  await enterDungeon(sam.client, tableId, 'priory');
  const game = await sam.client.getGame(tableId);
  const flarg = game.seats[0]?.member_id;
  expect(flarg).toBeDefined();
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: flarg ?? '',
    item_id: 'torch',
    until_lit: true,
  });
  const met = await meetGoblinsUpTheCorridor({ ruth, tableId });
  expect(met.mode).toBe('encounter');
}

const boardOf = (page: Page) => page.getByRole('application', { name: /^Battle board/ });
const battleTab = (page: Page) => page.getByRole('tabpanel', { name: 'Battle' });
const partyList = (page: Page) => page.getByRole('region', { name: 'Party' });
const turnPanel = (page: Page, name: string) => page.getByRole('region', { name: `${name}'s turn` });
const memberRow = (page: Page, name: string) =>
  partyList(page).getByRole('button', { name: new RegExp(`^${name}(,|$)`) });

/** What the board says about the square under the cursor, in the live region that a screen reader reads. */
const cursorSays = (page: Page) => page.getByText(/^(Floor|Wall|Door|Goblin \d+|Flarg|Tinks|Clarence)[,']/);

/**
 * Moves the board's cursor with an arrow key until its square matches `text`, and leaves it there. The cursor starts
 * on the selected member's own square.
 */
async function cursorUntil(page: Page, key: string, text: RegExp) {
  await boardOf(page).focus();
  for (let step = 0; step < 12; step += 1) {
    const before = await cursorSays(page).allInnerTexts();
    if (before.some((line) => text.test(line))) return;
    await page.keyboard.press(key);
    await expect
      .poll(async () => (await cursorSays(page).allInnerTexts()).join('|'))
      .not.toBe(before.join('|'));
  }
  await expect(cursorSays(page).filter({ hasText: text })).toHaveCount(1);
}

/** The referee's and the players' pages all show the table. */
async function openAll(table: GridTable) {
  for (const actor of [table.sam, table.ann, table.ruth]) await openTable(actor.page, table.setup.path);
}

/** The monsters' account, which opens when the monsters have acted. */
const account = (page: Page) => page.getByRole('region', { name: 'What the goblins did' });

test('a battle on a grid goes from the lobby to the aftermath', async ({ crew }) => {
  const table = await gridTable(crew, { lobby: true });
  const { ruth, sam, ann, tableId } = table;

  // The referee chooses a grid in the lobby, and the game starts.
  await startOnAGrid(table);
  await meetTheGoblins(table);
  await openAll(table);

  // The party sees the goblins and fights. A table on a grid opens the battle at the declare step.
  await sam.page
    .getByRole('region', { name: 'Encounter' })
    .getByRole('button', { name: /^Fight/ })
    .click();
  await expect(boardOf(sam.page)).toBeVisible();
  await expect(sam.page.getByRole('tab', { name: 'Battle', selected: true })).toBeVisible();
  await expect(battleTab(sam.page).getByRole('heading', { name: 'Declare round 1' })).toBeVisible();
  // The Battle tab's heading names the round, so the order strip leaves "Before round 1" out.
  await expect(sam.page.getByText('Before round 1')).toHaveCount(0);
  // The referee and the other player see the same battle.
  await expect(battleTab(ann.page).getByRole('heading', { name: 'Declare round 1' })).toBeVisible();
  await expect(battleTab(ruth.page).getByRole('heading', { name: /^Declare round 1/ })).toBeVisible();

  // Another person's member whose only choice is the guard against a gaze shows the name alone, and the fighter's
  // own row offers the guard.
  const declare = sam.page.getByRole('list', { name: 'Declare round 1' });
  await expect(declare.getByRole('listitem', { name: 'Clarence' })).toBeVisible();
  await expect(declare.getByRole('listitem', { name: 'Clarence' })).not.toContainText('Nothing to declare');
  await declare
    .getByRole('listitem', { name: 'Flarg' })
    .getByRole('button', { name: 'Guard against a gaze' })
    .click();
  await sam.page.getByRole('combobox', { name: 'Guard against a gaze, Flarg' }).click();
  await sam.page.getByRole('option', { name: 'Avert eyes' }).click();
  // The other players read the stored guard.
  await expect(
    ann.page
      .getByRole('list', { name: 'Declare round 1' })
      .getByRole('listitem', { name: 'Flarg' })
      .getByText('Declared: Avert eyes'),
  ).toBeVisible();

  // The caller starts the round. The order strip shows the party's four phases and then the monsters.
  await sam.page.getByRole('button', { name: 'Start round 1' }).click();
  await expect(battleTab(sam.page).getByRole('heading', { name: 'Round 1', exact: true })).toBeVisible();
  const order = sam.page.getByRole('list', { name: 'Turn order, round 1' });
  await expect(order.getByRole('listitem', { name: 'Party, acting' })).toBeVisible();
  await expect(
    order.getByRole('list', { name: "Phases of the party's turn" }).getByRole('listitem'),
  ).toHaveText(['Movement', 'Missile fire', 'Spells', 'Melee']);
  await expect(order.getByRole('listitem', { name: 'Enemy' })).toBeVisible();

  // Ann owns Clarence, so Flarg's card gives her nothing to do.
  await memberRow(ann.page, 'Flarg').click();
  await expect(turnPanel(ann.page, 'Flarg')).toBeVisible();
  await expect(turnPanel(ann.page, 'Flarg').getByRole('button')).toHaveCount(0);
  await expect(ann.page.getByRole('button', { name: "End Flarg's turn" })).toHaveCount(0);

  // Sam moves Flarg on the board with the keyboard cursor: four squares north puts him beside a goblin.
  await expect(turnPanel(sam.page, 'Flarg')).toBeVisible();
  await cursorUntil(sam.page, 'ArrowUp', /Enter moves Flarg here\. The move ends next to an enemy\./);
  await sam.page.keyboard.press('Enter');
  // The turn passes to Tinks, who moves the same way.
  await expect(turnPanel(sam.page, 'Tinks')).toBeVisible();
  await memberRow(sam.page, 'Tinks').click();
  await cursorUntil(sam.page, 'ArrowUp', /Enter moves Tinks here\. The move ends next to an enemy\./);
  await sam.page.keyboard.press('Enter');

  // Tinks is in melee. Her attack is a button on the turn panel. The first attack ends the movement phase for the
  // party, and Clarence hasn't moved, so the table asks once.
  await expect(turnPanel(sam.page, 'Tinks')).toContainText('Tinks is in melee with');
  await turnPanel(sam.page, 'Tinks')
    .getByRole('button', { name: /^Attack Goblin \d, Sword/ })
    .click();
  const confirm = sam.page.getByRole('alertdialog', { name: 'End the movement phase?' });
  await expect(confirm).toContainText("Clarence won't get to move.");
  await confirm.getByRole('button', { name: 'Attack' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(memberRow(sam.page, 'Tinks')).toHaveAccessibleName('Tinks, done');
  await expect(rowOf(sam.page, 'Tinks').getByText('Done', { exact: true })).toBeVisible();

  // Flarg attacks at the cursor on the board. The phase is over, so nothing asks again.
  await memberRow(sam.page, 'Flarg').click();
  await expect(turnPanel(sam.page, 'Flarg').getByRole('button', { name: /^Attack Goblin \d/ })).toBeVisible();
  await cursorUntil(sam.page, 'ArrowUp', /Enter attacks with the sword\./);
  await sam.page.keyboard.press('Enter');
  await expect(sam.page.getByRole('alertdialog')).toHaveCount(0);
  await expect(memberRow(sam.page, 'Flarg')).toHaveAccessibleName('Flarg, done');
  await expect(rowOf(sam.page, 'Flarg').getByText('Done', { exact: true })).toBeVisible();

  // Sam doesn't own Clarence, and the referee does everything for her: Ruth ends Clarence's turn.
  await memberRow(sam.page, 'Clarence').click();
  await expect(turnPanel(sam.page, 'Clarence')).toBeVisible();
  await expect(turnPanel(sam.page, 'Clarence').getByRole('button')).toHaveCount(0);
  await expect(sam.page.getByRole('button', { name: "End Clarence's turn" })).toHaveCount(0);
  await memberRow(ruth.page, 'Clarence').click();
  await ruth.page.getByRole('button', { name: "End Clarence's turn" }).click();

  // The party's turn is over and the monsters act. Their account names what they did.
  await expect(account(sam.page)).toBeVisible({ timeout: 30_000 });
  await expect(account(sam.page).getByRole('heading', { name: 'What the goblins did' })).toBeVisible();
  await expect(account(ann.page)).toBeVisible();
  await account(sam.page).getByRole('button', { name: 'Close' }).click();
  await expect(account(sam.page)).toHaveCount(0);

  // The battle goes on round by round until it ends. Each round the caller starts the round, and each member
  // attacks if there is a goblin in reach.
  for (let round = 2; round <= 12; round += 1) {
    const game = await sam.client.getGame(tableId);
    if (game.mode !== 'tactical') break;
    await fightRound(table, round);
  }
  await expect
    .poll(async () => (await sam.client.getGame(tableId)).mode, { timeout: 60_000 })
    .toBe('exploring');

  // The aftermath shows for everyone, and the table returns to exploring.
  for (const actor of [sam, ann, ruth]) {
    const summary = actor.page.getByRole('region', { name: 'The goblins are beaten' });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    await expect(summary.getByRole('term').filter({ hasText: 'Defeated' })).toBeVisible();
    await expect(actor.page.getByRole('tab', { name: 'Battle' })).toHaveCount(0);
    // The order of play ends with the battle, though the board stays under the summary.
    await expect(actor.page.getByRole('list', { name: /^Turn order/ })).toHaveCount(0);
    await expect(actor.page.getByRole('tab', { name: 'Party', selected: true })).toBeVisible();
  }
});

/** Whether the table has left the battle on the grid. */
const battleOver = async (table: GridTable) =>
  (await table.sam.client.getGame(table.tableId)).mode !== 'tactical';

/** Plays one round after the first: the caller starts it, every member who can attack does, and the referee ends the party's turn. */
async function fightRound(table: GridTable, round: number) {
  const { sam, ann, ruth } = table;
  const heading = battleTab(sam.page).getByRole('heading', { name: `Declare round ${round}` });
  // The battle may end in the monsters' turn, so wait for either the next declare step or the end.
  await expect
    .poll(async () => (await heading.count()) > 0 || (await battleOver(table)), {
      timeout: 60_000,
    })
    .toBe(true);
  if ((await heading.count()) === 0) return;
  const start = sam.page.getByRole('button', { name: `Start round ${round}` });
  await expect(start).toBeEnabled();
  await start.click();
  await expect(
    battleTab(sam.page).getByRole('heading', { name: `Round ${round}`, exact: true }),
  ).toBeVisible();
  for (const [actor, names] of [
    [sam, ['Flarg', 'Tinks']],
    [ann, ['Clarence']],
  ] as const) {
    for (const name of names) {
      if (await battleOver(table)) return;
      await attackIfInReach(table, actor, name);
    }
  }
  if (await battleOver(table)) return;
  await refereeEndsThePartysTurn(table);
  // A refusal would show in the turn panel, and so would a command that went out twice.
  for (const actor of [sam, ann, ruth]) await expect(battleTab(actor.page).getByRole('alert')).toHaveCount(0);
}

/** One member's row of the party list, with its status badge. */
const rowOf = (page: Page, name: string) =>
  partyList(page)
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: new RegExp(`^${name}(,|$)`) }) });

/** The member attacks a goblin if the turn panel offers an attack, and the row reads Done once the attack lands. */
async function attackIfInReach(table: GridTable, actor: Actor, name: string) {
  // The last goblin can fall to any attack, and then the battle is over and the party list is gone.
  try {
    await memberRow(actor.page, name).click({ timeout: 5_000 });
  } catch (error) {
    if (await battleOver(table)) return;
    throw error;
  }
  // The turn's choices have loaded once the action bar offers to end the turn.
  await expect(actor.page.getByRole('button', { name: `End ${name}'s turn` })).toBeEnabled();
  const attack = turnPanel(actor.page, name).getByRole('button', { name: /^Attack Goblin \d/ });
  if ((await attack.count()) === 0) return;
  // A member with several weapons opens a menu of them, and one with a single weapon attacks at once.
  const opensMenu = !((await attack.first().getAttribute('aria-label')) ?? '').includes(',');
  await attack.first().click();
  if (opensMenu) await actor.page.getByRole('menuitem', { name: 'Sword' }).click();
  const confirm = actor.page.getByRole('alertdialog');
  const done = rowOf(actor.page, name).getByText('Done', { exact: true });
  // The first attack of the round asks to end the movement phase, unless everyone has moved.
  await expect
    .poll(async () => (await confirm.count()) > 0 || (await done.count()) > 0 || (await battleOver(table)))
    .toBe(true);
  if ((await confirm.count()) > 0) await confirm.getByRole('button', { name: 'Attack' }).click();
  await expect
    .poll(async () => (await done.count()) > 0 || (await battleOver(table)), { timeout: 30_000 })
    .toBe(true);
}

/**
 * The referee ends the party's turn for the members who haven't acted, and confirms. With one member left, the party's
 * turn and that member's turn are one button, so the referee ends that member's turn.
 */
async function refereeEndsThePartysTurn(table: GridTable) {
  const { ruth } = table;
  const party = ruth.page.getByRole('button', { name: "End the party's turn" });
  const single = ruth.page.getByRole('button', { name: /^End \w+'s turn$/ });
  await expect
    .poll(async () => (await party.count()) + (await single.count()) > 0 || (await battleOver(table)))
    .toBe(true);
  if (await battleOver(table)) return;
  const end = (await party.count()) > 0 ? party : single;
  await expect(end).toBeEnabled();
  await end.click();
  const confirm = ruth.page.getByRole('alertdialog');
  await expect
    .poll(async () => (await confirm.count()) > 0 || (await end.count()) === 0 || (await battleOver(table)))
    .toBe(true);
  if ((await confirm.count()) > 0) await confirm.getByRole('button').last().click();
}

test('a member acts from the battle sheet on a phone', async ({ crew }) => {
  const table = await gridTable(crew, { lobby: false, viewport: { width: 390, height: 844 } });
  const { sam } = table;
  await meetTheGoblins(table);
  await openTable(sam.page, table.setup.path);
  await sam.page
    .getByRole('region', { name: 'Encounter' })
    .getByRole('button', { name: /^Fight/ })
    .click();
  await expect(boardOf(sam.page)).toBeVisible();

  // The sheet peeks over the board, and the Battle tab is the sheet. The order strip names the round, so the sheet has
  // no heading. Expanding it shows the declare step.
  const sheet = sam.page.getByRole('region', { name: 'Battle' });
  await expect(sam.page.getByText('Before round 1')).toBeVisible();
  await expect(sheet.getByRole('heading')).toHaveCount(0);
  await expect(sheet.getByRole('list', { name: 'Declare round 1' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Expand' }).click();
  await expect(sheet.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');

  // Flarg declares from the sheet.
  await sheet
    .getByRole('list', { name: 'Declare round 1' })
    .getByRole('button', { name: 'Guard against a gaze' })
    .first()
    .click();
  await sam.page.getByRole('combobox', { name: 'Guard against a gaze, Flarg' }).click();
  await sam.page.getByRole('option', { name: 'Avert eyes' }).click();
  await sam.page.getByRole('button', { name: 'Start round 1' }).click();
  await expect(sam.page.getByRole('list', { name: 'Turn order, round 1' })).toBeVisible();

  // The sheet drops to its short height when the round starts. It names who acts, and the board is in view.
  await expect(sheet.getByText('Flarg')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Expand' })).toBeVisible();
  await cursorUntil(sam.page, 'ArrowUp', /Enter moves Flarg here\. The move ends next to an enemy\./);
  await sam.page.keyboard.press('Enter');
  await expect(sheet.getByText('Tinks')).toBeVisible();
  // Tinks is next. Her row is in the expanded sheet, and selecting it puts the board's cursor on her.
  await sheet.getByRole('button', { name: 'Expand' }).click();
  await memberRow(sam.page, 'Tinks').click();
  await cursorUntil(sam.page, 'ArrowUp', /Enter moves Tinks here\. The move ends next to an enemy\./);
  await sam.page.keyboard.press('Enter');

  // Tinks is beside a goblin. The sheet stays open, and she attacks from it.
  await expect(sheet.getByRole('button', { name: 'Collapse' })).toBeVisible();
  await expect(turnPanel(sam.page, 'Tinks')).toBeVisible();
  await turnPanel(sam.page, 'Tinks')
    .getByRole('button', { name: /^Attack Goblin \d, Sword/ })
    .click();
  const confirm = sam.page.getByRole('alertdialog', { name: 'End the movement phase?' });
  await confirm.getByRole('button', { name: 'Attack' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(memberRow(sam.page, 'Tinks')).toHaveAccessibleName('Tinks, done');
  await expect(rowOf(sam.page, 'Tinks').getByText('Done', { exact: true })).toBeVisible();
});
