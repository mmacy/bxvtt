/** A person alone on a phone, 390 by 844: the result of an act on the line above the bar, and the town's text. */
import { expect, test } from './support/fixtures';
import { force, gameInThePriory, openGame, startGameWithNoReferee } from './support/game';
import { partyActions, scenePanel } from './support/map';
import { send } from './support/table';

const PHONE = { viewport: { width: 390, height: 844 } };

test('what a search finds stays on screen until the next act', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page, client } = wren;
  const { tableId, game } = await gameInThePriory({ starter: wren });
  const holder = game.view.party.find((member) => JSON.stringify(member.inventory).includes('"torch"'));
  if (holder === undefined) throw new Error('Nobody has a torch.');
  await send(client, tableId, {
    command_type: 'light_source',
    character_id: holder.id,
    item_id: 'torch',
    until_lit: true,
  });
  await openGame(page, tableId);
  const bar = partyActions(page);
  for (const button of await bar.getByRole('button').all())
    if (await button.isVisible()) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await bar.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('menuitem').first().click();
  await page.getByRole('menuitem').last().click();
  const line = page.locator('[data-status-line]');
  await expect(line).toHaveText(/\S/);
  const said = await line.innerText();
  // Longer than the seven seconds that the longest message had.
  await page.waitForTimeout(8000);
  await expect(line).toHaveText(said);
  await expect(line).toBeInViewport({ ratio: 1 });
  await page.locator('canvas[aria-roledescription="map"]').click({ position: { x: 5, y: 5 } });
  await expect(line).not.toHaveText(said);
});

test("the town's text is below its picture", async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren });
  await openGame(page, tableId);
  const heading = page.getByRole('main').getByRole('heading', { name: 'Hollin Ferry' });
  const picture = page.getByRole('main').locator('header svg').first();
  const [text, sky] = [await heading.boundingBox(), await picture.boundingBox()];
  if (text === null || sky === null) throw new Error('The town has no picture or no name on screen.');
  expect(text.y).toBeGreaterThanOrEqual(sky.y + sky.height);
});

test('Shift+G opens the folded room, and the map has focus after the treasure is taken', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const started = await gameInThePriory({ starter: wren });
  await force(wren, started, [
    {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [17, 12],
        facing: 'east',
      },
    },
  ]);
  await openGame(page, started.tableId);
  const take = scenePanel(page).getByRole('button', { name: 'Take', exact: true });
  await expect(take).toBeVisible();
  await scenePanel(page).getByRole('button', { name: 'Collapse' }).click();
  await expect(take).toBeHidden();
  await page.keyboard.press('Shift+G');
  await expect(take).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(take).toBeHidden();
  await expect(page.locator('canvas[aria-roledescription="map"]')).toBeFocused();
});

test('the line says what a rest in town did', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren });
  await openGame(page, tableId);
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await page.getByRole('menuitem', { name: 'Rest for a night' }).click();
  await expect(page.locator('[data-status-line]')).toHaveText(/^The party rests/);
});
