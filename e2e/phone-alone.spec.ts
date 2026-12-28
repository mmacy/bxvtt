/** A person alone on a phone, 390 by 844: the result of an act on the line above the bar, and the town's text. */
import { expect, test } from './support/fixtures';
import {
  force,
  gameInThePriory,
  lightTorchOf,
  meetTheGoblins,
  openGame,
  startGameWithNoReferee,
} from './support/game';
import {
  dungeonMap,
  expectPartyAt,
  lightStatus,
  partyActions,
  partyPosition,
  scenePanel,
  restCard,
} from './support/map';

const PHONE = { viewport: { width: 390, height: 844 } };

test('what a search finds stays on screen until the next act', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page, client } = wren;
  const { tableId, game } = await gameInThePriory({ starter: wren });
  await lightTorchOf(client, tableId, game);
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
  await restCard(page).getByRole('button', { name: 'Rest' }).click();
  await expect(page.locator('[data-status-line]')).toHaveText(/^The party rests/);
});

test('two taps on one square walk there, and the first moves neither the map nor the room', async ({
  crew,
}) => {
  const wren = await crew.person('Wren', { ...PHONE, hasTouch: true });
  const { page, client } = wren;
  const { tableId, game } = await gameInThePriory({ starter: wren });
  await lightTorchOf(client, tableId, game);
  await openGame(page, tableId);
  const scene = scenePanel(page);
  await expect(scene.getByRole('button', { name: 'Collapse' })).toBeVisible();
  const { x, y } = await partyPosition(page);
  // The camera glides to its place clear of the panel: the party is halfway between the panel and the bottom of the map.
  await page.waitForTimeout(1500);
  const [map, panel] = [await dungeonMap(page).boundingBox(), await scene.boundingBox()];
  if (map === null || panel === null) throw new Error('The map or the room is not on screen.');
  const middle = (panel.y + panel.height + map.y + map.height) / 2;
  const point = [map.x + map.width / 2 + 48, middle - 19 - 48] as const;
  await page.touchscreen.tap(...point);
  await expect(page.locator('[data-way-dot]').first()).toBeAttached();
  await page.waitForTimeout(1000);
  await expect(scene.getByRole('button', { name: 'Collapse' })).toBeVisible();
  await expectPartyAt(page, x, y);
  await page.touchscreen.tap(...point);
  await expectPartyAt(page, x + 1, y - 1);
});

test('a tap before a restore is not the first of two taps in the restored game', async ({ crew }) => {
  const wren = await crew.person('Wren', { ...PHONE, hasTouch: true });
  const { page, client } = wren;
  const { tableId, game } = await gameInThePriory({ starter: wren });
  await lightTorchOf(client, tableId, game);
  const save = await client.createSave(tableId, 'Before');
  await openGame(page, tableId);
  const scene = scenePanel(page);
  await expect(scene.getByRole('button', { name: 'Collapse' })).toBeVisible();
  const { x, y } = await partyPosition(page);
  // The camera glides to its place clear of the panel.
  await page.waitForTimeout(1500);
  const [map, panel] = [await dungeonMap(page).boundingBox(), await scene.boundingBox()];
  if (map === null || panel === null) throw new Error('The map or the room is not on screen.');
  const middle = (panel.y + panel.height + map.y + map.height) / 2;
  const point = [map.x + map.width / 2 + 48, middle - 19 - 48] as const;
  const way = page.locator('[data-way-dot]');
  await page.touchscreen.tap(...point);
  await expect(way.first()).toBeAttached();
  await client.restoreSave(tableId, save.id);
  await expect(way).toHaveCount(0);
  await page.touchscreen.tap(...point);
  await expect(way.first()).toBeAttached();
  await expectPartyAt(page, x, y);
  await page.touchscreen.tap(...point);
  await expectPartyAt(page, x + 1, y - 1);
});

test('the map says No light on arrival, and the supply says what is spare', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page, client } = wren;
  const { tableId, game } = await gameInThePriory({ starter: wren });
  expect(game.view.supplies?.light_burning_rounds).toBe(0);
  await openGame(page, tableId);
  await expect(lightStatus(page)).toHaveText('The party has no light.');
  await expect(page.getByRole('main').getByText('No light', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('main').getByText('No light', { exact: true })).toBeVisible();
  const supply = page.getByRole('banner').getByText('Light left:').locator('..');
  await expect(supply).toHaveText(/^Light left: \d+ hours? spare$/);
  await lightTorchOf(client, tableId, game);
  await expect(supply).toHaveText(/^Light left: \d+ hours?$/);
  await expect(page.getByText('No light', { exact: true })).toHaveCount(0);
});

test('the line beside the actions says how a flight went', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page, client } = wren;
  const { tableId } = await gameInThePriory({ starter: wren });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  await page.getByRole('button', { name: 'Flee' }).click();
  await page
    .getByRole('dialog', { name: 'Flee' })
    .getByRole('option', { name: /^Run\b/ })
    .click();
  await expect.poll(async () => (await client.getGame(tableId)).mode).toBe('exploring');
  await expect(page.locator('[data-status-line]')).toHaveText('The party gets away from the goblins.');
});
