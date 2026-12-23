/**
 * A restore out of a battle to a save made while exploring. The map comes back at once on every screen, with nothing
 * over it, so a click on a square moves the party: for a person alone, with a friend, and at a table with a referee.
 */
import type { Page } from '@playwright/test';
import { battleBoard, combatTable, walkIntoGuardroom } from './support/combat';
import { expect, test } from './support/fixtures';
import { gameInThePriory, meetTheGoblins, openGame } from './support/game';
import { clickSquare, dungeonMap, expectPartyAt, partyPosition } from './support/map';
import { openTable, send } from './support/table';

test.describe.configure({ mode: 'parallel' });

/** Opens **Saves** and asks for the save made as the party entered the dungeon. */
async function restoreTheEntrance(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(Game|Table) menu$/ }).click();
  await page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Saves' })
    .getByRole('button', { name: /^Restore Entered / })
    .click();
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

for (const grid of [false, true])
  test(`a person alone walks on after a restore from a battle${grid ? ' on a grid' : ''}`, async ({
    crew,
  }) => {
    const wren = await crew.person('Wren', { playbackSpeed: 'fastest' });
    const { tableId } = await gameInThePriory({ starter: wren, seed: 7, grid });
    await meetTheGoblins(wren.client, tableId);
    await openGame(wren.page, tableId);
    await send(wren.client, tableId, { command_type: 'engage_battle' });
    await expect(grid ? wren.page.locator('[data-tactical-stage]') : battleBoard(wren.page)).toBeVisible();
    await restoreTheEntrance(wren.page);
    await confirm(wren.page);
    await expect(battleBoard(wren.page)).toHaveCount(0);
    await walkByMouse(wren.page);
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
