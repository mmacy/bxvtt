/**
 * A restore in the middle of a fight. Out of a battle or an encounter, the map comes back at once on every screen, with
 * nothing over it, so a click on a square moves the party: for a person alone, with a friend, and at a table with a
 * referee. Into a battle, the board shows the restored round, and nothing of the rounds that the restore undid.
 */
import type { Page } from '@playwright/test';
import { battleBoard, combatTable, encounterPanel, walkIntoGuardroom } from './support/combat';
import { expect, test } from './support/fixtures';
import { gameInThePriory, meetTheGoblins, openGame, playRound } from './support/game';
import { clickSquare, dungeonMap, expectPartyAt, partyPosition } from './support/map';
import { openTable, send } from './support/table';

test.describe.configure({ mode: 'parallel' });

/** Asks for the save made as the party entered the dungeon. */
const restoreTheEntrance = (page: Page) => restoreSave(page, /^Restore Entered /);

/** Opens **Saves** and asks for a save by the name of its button. */
async function restoreSave(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name: /^(Game|Table) menu$/ }).click();
  await page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
  await page.getByRole('dialog', { name: 'Saves' }).getByRole('button', { name }).click();
}

const confirm = (page: Page) =>
  page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click();

/** Clicks the square north of the party and waits for the party to stand on it. */
async function walkByMouse(page: Page): Promise<void> {
  await expect(dungeonMap(page)).toBeVisible();
  const { x, y } = await partyPosition(page);
  await clickSquare(page, 0, -1);
  await expectPartyAt(page, x, y - 1);
}

/** Checks that a click in the middle of the stage reaches the map, for someone who doesn't move the party. */
async function expectOpenMap(page: Page): Promise<void> {
  const map = dungeonMap(page);
  await expect(map).toBeVisible();
  // A trial click fails when anything else would take it.
  await map.click({ trial: true });
}

for (const grid of [undefined, 'default'] as const)
  test(`a person alone walks on after a restore from a battle${grid ? ' on a grid' : ''}`, async ({
    crew,
  }) => {
    const wren = await crew.person('Wren', { playbackSpeed: 'fastest' });
    const { tableId } = await gameInThePriory({ starter: wren, seed: 7, ...(grid && { grid }) });
    await meetTheGoblins(wren.client, tableId);
    await openGame(wren.page, tableId);
    await send(wren.client, tableId, { command_type: 'engage_battle' });
    await expect(grid ? wren.page.locator('[data-tactical-stage]') : battleBoard(wren.page)).toBeVisible();
    await restoreTheEntrance(wren.page);
    await confirm(wren.page);
    await expect(battleBoard(wren.page)).toHaveCount(0);
    await walkByMouse(wren.page);
  });

test('a person alone walks on after a restore from an encounter', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { tableId } = await gameInThePriory({ starter: wren, seed: 7 });
  await meetTheGoblins(wren.client, tableId);
  await openGame(wren.page, tableId);
  await expect(encounterPanel(wren.page)).toBeVisible();
  await restoreTheEntrance(wren.page);
  await confirm(wren.page);
  await expect(encounterPanel(wren.page)).toHaveCount(0);
  await walkByMouse(wren.page);
});

test('a restore into a battle drops the round that plays, and the restored round goes on', async ({
  crew,
}) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'normal' });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: 7 });
  await meetTheGoblins(client, tableId);
  await send(client, tableId, { command_type: 'engage_battle' });
  await playRound(client, tableId);
  await client.createSave(tableId, 'The second round');
  await openGame(page, tableId);
  const board = battleBoard(page);
  await playRound(client, tableId);
  await expect(board.getByRole('button', { name: 'Pause' })).toBeVisible();
  await restoreSave(page, /^Restore The second round/);
  await confirm(page);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();
  await expect(board.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  await expect(board.getByText(/^0 of \d declared$/)).toBeVisible();
  await expect(board.getByText('Round 2 result')).toHaveCount(0);
  await expect(board.getByRole('button', { name: 'Replay' })).toHaveCount(0);
  await playRound(client, tableId);
  await expect(board.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('two friends walk on after a restore from a battle', async ({ crew }) => {
  const ana = await crew.person('Ana', { playbackSpeed: 'fastest' });
  const ben = await crew.person('Ben', { playbackSpeed: 'fastest' });
  const { tableId } = await gameInThePriory({ starter: ana, friends: [ben], seed: 7 });
  await meetTheGoblins(ana.client, tableId);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await send(ana.client, tableId, { command_type: 'engage_battle' });
  for (const { page } of [ana, ben]) await expect(battleBoard(page)).toBeVisible();
  await restoreTheEntrance(ana.page);
  await ben.page.getByRole('button', { name: 'Agree' }).click();
  for (const { page } of [ana, ben]) await expect(battleBoard(page)).toHaveCount(0);
  await walkByMouse(ana.page);
  // Ben plays no character here, so his click moves nobody.
  await expectOpenMap(ben.page);
});

test('a table with a referee walks on after a restore from a battle', async ({ crew }) => {
  const table = await combatTable(crew, { playbackSpeed: 'fastest' });
  const { ruth, sam, tableId, path } = table;
  await walkIntoGuardroom(sam.client, tableId);
  for (const { page } of [ruth, sam]) await openTable(page, path);
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  for (const { page } of [ruth, sam]) await expect(battleBoard(page)).toBeVisible();
  await restoreTheEntrance(ruth.page);
  await confirm(ruth.page);
  for (const { page } of [ruth, sam]) await expect(battleBoard(page)).toHaveCount(0);
  await walkByMouse(sam.page);
  await expectOpenMap(ruth.page);
});
