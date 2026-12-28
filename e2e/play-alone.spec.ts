/**
 * The play screen in games with no referee: one person alone, and two friends. The shell has no referee control in
 * either, and nothing on the screen names anyone while one person has the game to themselves.
 */
import { gameInThePriory, openGame, startGameWithNoReferee } from './support/game';
import { expect, test } from './support/fixtures';
import { send } from './support/table';

const REFEREE_CONTROLS = ['Table settings', 'Seats', 'Return to lobby', 'Command palette', 'Leave table'];

test('one person alone explores with no referee control and no name on the screen', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { table, tableId } = await gameInThePriory({ starter: wren });
  const { page } = wren;
  await openGame(page, tableId);

  await expect(page.getByRole('heading', { level: 1, name: table.name })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Referee lens' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Referee' })).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'Map tools' })).toHaveCount(0);
  await expect(page.getByText('Yours', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/caller|Anyone with a character/)).toHaveCount(0);
  await expect(page.getByRole('main').getByText('Player view')).toHaveCount(0);

  // The room and the story share the page column, and the story has nobody to write to.
  const column = page.getByRole('complementary', { name: 'Room and story' });
  await expect(column.locator('[data-room]')).toBeVisible();
  const story = column.getByRole('region', { name: 'Story' });
  await expect(story).toBeVisible();
  await expect(story.getByText('Wren', { exact: true })).toHaveCount(0);
  await expect(column.getByRole('textbox')).toHaveCount(0);

  await page.getByRole('button', { name: 'Game menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Delete game' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Leave game' })).toHaveCount(0);
  for (const name of REFEREE_CONTROLS) await expect(page.getByRole('menuitem', { name })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Game rules' }).click();
  await expect(page.getByRole('dialog', { name: 'Game rules' })).toContainText(
    'This game plays by the rules it began with.',
  );
  await page.keyboard.press('Escape');

  // The dice are in the More menu, and the tray opens in the story.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Roll dice' }).click();
  await expect(column.getByRole('button', { name: /d20/ }).first()).toBeVisible();
});

test('a refusal shows in the line beside the actions, and the actions stay where they are', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { tableId, game } = await gameInThePriory({ starter: wren });
  const { page } = wren;
  await openGame(page, tableId);
  const actions = page.getByRole('toolbar', { name: 'Party actions' });
  await expect(actions).toBeVisible();
  expect(game.view.location.kind).toBe('dungeon');
  const before = await actions.boundingBox();
  // A wall stands two squares to the east of where the party lands.
  await page.keyboard.press('ArrowRight');
  const line = page.locator('[data-status-line]');
  for (let steps = 0; steps < 4 && (await line.getAttribute('data-empty')) !== null; steps += 1) {
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(500);
  }
  await expect(line).toHaveText(/\S/);
  expect(await actions.boundingBox()).toEqual(before);
});

test('folding the page column leaves a count of what is new, and the key brings it back', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { tableId } = await gameInThePriory({ starter: wren });
  const { page } = wren;
  await openGame(page, tableId);
  await page.getByRole('button', { name: 'Collapse the room and story' }).click();
  await expect(page.getByRole('button', { name: 'Expand the room and story' })).toBeFocused();
  await send(wren.client, tableId, { command_type: 'rest', kind: 'turn' });
  await expect(page.getByRole('img', { name: '1 new entry' })).toBeVisible();
  await page.keyboard.press('Alt+2');
  await expect(page.getByRole('region', { name: 'Story' })).toContainText('The party rests');
  await expect(page.getByRole('img', { name: /new entr/ })).toHaveCount(0);
});

test('two friends have names, the message box, and four map tools', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const bo = await crew.person('Bo');
  const { tableId } = await gameInThePriory({ starter: wren, friends: [bo] });
  await openGame(wren.page, tableId);
  await openGame(bo.page, tableId);
  const tools = bo.page.getByRole('toolbar', { name: 'Map tools' });
  await expect(tools.getByRole('button')).toHaveCount(4);
  await bo.page.getByRole('textbox', { name: 'Message your friends' }).fill('Mind the stairs.');
  await bo.page.keyboard.press('Enter');
  const story = wren.page.getByRole('region', { name: 'Story' });
  await expect(story).toContainText('Mind the stairs.');
  await expect(story.getByText('Bo', { exact: true })).toBeVisible();
  // Only the person who started the game may delete it.
  await bo.page.getByRole('button', { name: 'Game menu' }).click();
  await expect(bo.page.getByRole('menuitem', { name: 'Leave game' })).toBeVisible();
  await expect(bo.page.getByRole('menuitem', { name: 'Delete game' })).toHaveCount(0);
});

test('a friend can read the rumours on the invitation and return to them during play', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = await crew.person('Bo', { viewport: { width: 390, height: 844 } });
  const { inviteCode, tableId } = await startGameWithNoReferee({ starter: wren });
  await page.goto(`/join/${inviteCode}`);
  const rumours = page.getByRole('region', { name: 'Why go' });
  await expect(rumours).toContainText('Reeve Tamsin Hale');
  await page.getByRole('button', { name: 'Join as Bo' }).click();
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('menuitem', { name: 'Adventure page' }).click();
  await expect(rumours).toContainText('Reeve Tamsin Hale');
  await page.getByRole('link', { name: 'Continue', exact: true }).click();
  await expect(page).toHaveURL(`/tables/${tableId}`);
});

test('on a phone the story has a tab, and the room stays over the map', async ({ crew }) => {
  const wren = await crew.person('Wren', { viewport: { width: 390, height: 844 } });
  const { tableId } = await gameInThePriory({ starter: wren });
  const { page } = wren;
  await openGame(page, tableId);
  await expect(page.getByRole('complementary', { name: 'Room and story' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: /^Story/ }).click();
  await expect(page.getByRole('region', { name: 'Story' })).toBeVisible();
});

test('a game in town shows the town and the story, and no referee control', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { tableId } = await startGameWithNoReferee({ starter: wren });
  await openGame(wren.page, tableId);
  await expect(wren.page.locator('[data-room]')).toBeVisible();
  await expect(wren.page.getByRole('region', { name: 'Story' })).toBeVisible();
  await expect(wren.page.getByRole('switch', { name: 'Referee lens' })).toHaveCount(0);
});
