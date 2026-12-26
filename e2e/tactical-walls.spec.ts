/**
 * The battle board on a battlefield built from the dungeon map: it draws a wall only where the party's view lists one,
 * and draws the rest of the ground the party hasn't seen as darkness. Four wolves come down the priory's corridor,
 * which is two squares wide, and the party sees only a strip of it one square wide toward them.
 */
import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import type { Crew } from './support/fixtures';
import { walkIntoGuardroom } from './support/combat';
import {
  ADVENTURES,
  GRID_BY_SIDES,
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
} from './support/table';

test.describe.configure({ mode: 'parallel' });

/** The session seed of the replay in mmacy/bxvtt#220. */
const SEED = 3;

/** A Drowned Bell table on a grid, with the party in the priory and Flarg's torch lit. */
async function gridTable(crew: Crew) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const ann = await crew.person('Ann');
  const setup = await setupTable({
    name: 'Grid night',
    referee: ruth,
    players: [sam, ann],
    party: [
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
    settings: { ruleset: GRID_BY_SIDES },
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  const game = await sam.client.getGame(tableId);
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: game.seats[0]?.member_id ?? '',
    item_id: 'torch',
    until_lit: true,
  });
  return { ruth, sam, path: setup.path, tableId };
}

const boardOf = (page: Page) => page.getByRole('application', { name: /^Battle board/ });

/** What the board says about the square under its cursor, as a screen reader hears it. */
const cursorSays = (page: Page) => page.getByTestId('board-announcement');

/** Sam fights, and the board opens for him and for the referee. */
async function fight(table: Awaited<ReturnType<typeof gridTable>>) {
  const { ruth, sam, path } = table;
  await openTable(sam.page, path);
  await openTable(ruth.page, path);
  await sam.page
    .getByRole('region', { name: 'Encounter' })
    .getByRole('button', { name: /^Fight/ })
    .click();
  await expect(boardOf(sam.page)).toBeVisible();
  await expect(boardOf(ruth.page)).toBeVisible();
}

/** Keeps a picture of the board with the test's results, for a person to look at. */
async function keepPicture(page: Page, name: string) {
  const path = test.info().outputPath(`${name}.png`);
  await boardOf(page).screenshot({ path });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

/** Shows the board's cursor, which the first arrow key puts on Flarg, the selected member. */
async function showCursor(page: Page) {
  await boardOf(page).focus();
  await page.keyboard.press('ArrowUp');
  await expect(cursorSays(page)).toHaveText(/^Floor, Flarg's square\./);
}

/** Presses arrow keys on the board, one at a time. */
async function moveCursor(page: Page, keys: readonly string[]) {
  for (const key of keys) await page.keyboard.press(key);
}

test('the board draws the corridor the party sees, with darkness where it sees no wall', async ({ crew }) => {
  const table = await gridTable(crew);
  const { ruth, sam, tableId } = table;
  await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
  const met = await send(ruth.client, tableId, {
    command_type: 'spawn_monsters',
    template_id: 'normal_wolf',
    count_fixed: 4,
    distance_feet: 60,
  });
  expect(met.mode).toBe('encounter');
  await fight(table);

  // The view this test reads: Flarg stands at 16, 24, in the west half of the corridor. Its east half, at x 17, is
  // unseen from 11 to 17 with no wall beside the seen strip, and the corridor's west wall stands at x 16.
  const view = (await sam.client.getGame(tableId)).view.encounter?.tactical;
  expect(view?.combatants.find((entry) => entry.id === met.seats[0]?.member_id)?.square).toEqual([16, 24]);
  expect(view?.seen?.some(([x, y]) => x === 17 && y === 17)).toBe(false);
  expect(view?.walls).toEqual(expect.arrayContaining(['16,17:west']));
  expect(view?.walls).not.toEqual(expect.arrayContaining(['17,17:west']));
  expect(view?.walls).not.toEqual(expect.arrayContaining(['17,18:north']));

  await keepPicture(sam.page, 'player');
  await keepPicture(ruth.page, 'referee');

  // The party hasn't seen the east half of the corridor, and nothing stands between it and the floor beside it.
  await showCursor(sam.page);
  await moveCursor(sam.page, ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp']);
  await expect(cursorSays(sam.page)).toHaveText(/^Floor, 7 squares north of Flarg\./);
  await moveCursor(sam.page, ['ArrowRight']);
  await expect(cursorSays(sam.page)).toHaveText(/^Out of sight, 7 squares north and 1 east of Flarg\./);
  // West of the strip, the corridor's wall stands between the floor and the ground past it.
  await moveCursor(sam.page, ['ArrowLeft', 'ArrowLeft']);
  await expect(cursorSays(sam.page)).toHaveText(
    /^Out of sight behind a wall, 7 squares north and 1 west of Flarg\./,
  );

  // A referee with the lens off sees what the party sees.
  await ruth.page.getByRole('switch', { name: 'Referee lens' }).click();
  await keepPicture(ruth.page, 'referee-lens-off');
});

test('the board draws a room the party has lit with a wall on every side', async ({ crew }) => {
  const table = await gridTable(crew);
  const { sam, ruth, tableId } = table;
  await walkIntoGuardroom(sam.client, tableId);
  await fight(table);
  await keepPicture(sam.page, 'player');
  await keepPicture(ruth.page, 'referee');

  // The corner where the room meets the corridor south of it lies behind the room's south wall and the corridor's
  // west wall.
  await showCursor(sam.page);
  await moveCursor(sam.page, ['ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft']);
  await expect(cursorSays(sam.page)).toHaveText(
    /^Out of sight behind a wall, 2 squares south and 3 west of Flarg\./,
  );
});
