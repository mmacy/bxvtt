/**
 * A press that is held while the game on the screen moves on, or while a restored save puts another in its place. The person
 * pressed for the game that they saw, so letting go does nothing in the new one. `press-across-restore.spec.ts` has the ordinary buttons.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test, type Crew } from './support/fixtures';
import { dungeonMap, squarePoint } from './support/map';
import { GRID_BY_SIDES, enterDungeon, openTable, send, setupTable, waitForGame } from './support/table';

test.describe.configure({ mode: 'parallel' });

async function table(crew: Crew) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Tinks', classId: 'thief' },
    ],
    settings: { ruleset: GRID_BY_SIDES },
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  return { ruth, sam, tableId, path: setup.path };
}

async function meetGoblins(play: Awaited<ReturnType<typeof table>>) {
  const met = await send(play.ruth.client, play.tableId, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 30,
    stance: 'attacks',
  });
  expect(met.mode).toBe('tactical');
}

/** Puts the pointer down at a point, has the referee restore a save of this moment, and lifts it over the restored game. */
async function pressAcrossARestore(
  { ruth, tableId }: Awaited<ReturnType<typeof table>>,
  page: Page,
  point: { x: number; y: number },
) {
  const save = await ruth.client.createSave(tableId);
  const { game_number: before } = await ruth.client.getGame(tableId);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await ruth.client.restoreSave(tableId, save.id);
  const restored = await waitForGame(
    ruth.client,
    tableId,
    (game) => game.game_number !== before,
    'the restored game',
  );
  // The page has the new game once its story says so, and a moment more shows it.
  await page.waitForTimeout(1500);
  await page.mouse.up();
  await page.waitForTimeout(1000);
  const after = await ruth.client.getGame(tableId);
  expect(after).toMatchObject({
    session_id: restored.session_id,
    revision: restored.revision,
    mode: restored.mode,
  });
}

const middle = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('The control is not on the page.');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('starts no round on the grid of the restored game', async ({ crew }) => {
  const play = await table(crew);
  await meetGoblins(play);
  for (const { page } of [play.sam, play.ruth]) {
    await openTable(page, play.path);
    const start = page.getByRole('button', { name: /^Start round/ });
    await expect(start).toBeEnabled();
    await pressAcrossARestore(play, page, await middle(start));
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(start).toBeEnabled();
  }
  // A press that is whole still works.
  await play.sam.page.getByRole('button', { name: /^Start round/ }).click();
  await waitForGame(play.ruth.client, play.tableId, ({ revision }) => revision > 0, 'the round to start');
});

test('starts no round with a Space that went down before the game moved on', async ({ crew }) => {
  const play = await table(crew);
  await meetGoblins(play);
  for (const { page } of [play.sam, play.ruth]) {
    await openTable(page, play.path);
    const start = page.getByRole('button', { name: /^Start round/ });
    await expect(start).toBeEnabled();
    await start.focus();
    await page.keyboard.down('Space');
    const { revision } = await send(play.ruth.client, play.tableId, {
      command_type: 'award_xp',
      character_id: 'character-0001',
      amount: 1,
    });
    await page.waitForTimeout(1000);
    await expect(start).toBeFocused();
    await page.keyboard.up('Space');
    await page.waitForTimeout(1000);
    expect((await play.ruth.client.getGame(play.tableId)).revision).toBe(revision);
    // The referee's press would ask about Sam's characters before it starts the round.
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  }
  // Space that goes down and up in the same game works.
  await play.sam.page.bringToFront();
  await play.sam.page.getByRole('button', { name: /^Start round/ }).focus();
  await play.sam.page.keyboard.press('Space');
  await waitForGame(
    play.ruth.client,
    play.tableId,
    ({ view }) => view.encounter?.tactical?.round_open === true,
    'the round to start',
  );
});

test('walks nowhere in the restored game from a press on the map', async ({ crew }) => {
  const play = await table(crew);
  const { page } = play.sam;
  await openTable(page, play.path);
  await expect(dungeonMap(page)).toBeVisible();
  const ahead = await squarePoint(page, 0, -1);
  await pressAcrossARestore(play, page, ahead);
  await page.mouse.click(ahead.x, ahead.y);
  await waitForGame(play.ruth.client, play.tableId, ({ revision }) => revision > 0, 'the party to walk');
});
