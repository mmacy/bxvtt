/**
 * Calm groups, in The Toll Road: parting from one, its row in the room, going up to it again, a walk past it, and a trap
 * that carries the party away during the meeting. Alone, with a friend, at 390 by 844, and at a table with a referee.
 */
import type { Page } from '@playwright/test';
import { describeViolations, liveTexts, seriousViolations } from './support/a11y';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { gameOnTheRoad, openGame, tollRoad } from './support/game';
import { dungeonMap, expectPartyAt, openScene, scenePanel } from './support/map';
import { enterDungeon, openTable, send, setupTable } from './support/table';

const PHONE = { viewport: { width: 390, height: 844 } };
const LINE = 'Two keepers play dice on a barrel.';

const encounter = (page: Page) => page.getByRole('region', { name: 'Encounter' });
const things = (page: Page) => scenePanel(page).getByRole('list', { name: 'Things here' });
const row = (page: Page, words: string) => things(page).getByRole('listitem').filter({ hasText: words });
const story = (page: Page) => page.getByRole('region', { name: 'Story' });
/** The line beside the party's actions. */
const line = (page: Page) => page.locator('[data-status-line]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Walks to a place from the Go to menu. */
async function goTo(page: Page, name: RegExp): Promise<void> {
  await button(page, 'Go to').click();
  await page.getByRole('menuitem', { name }).click();
}

test('the party parts from a calm group, and goes up to it again, by keyboard', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });

  await expect(encounter(page).getByText(LINE)).toBeVisible();
  await expect(encounter(page).getByText('Indifferent')).toBeVisible();
  // The room's things keep their buttons beside calm creatures.
  await expect(row(page, 'A slate').getByRole('button', { name: 'Read the slate' })).toBeEnabled();
  await expect(button(page, 'Approach')).toHaveCount(0);
  expect(describeViolations(await seriousViolations(page, test.info(), 'a calm meeting'))).toEqual([]);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-meeting.png` });

  await button(page, 'Part ways').focus();
  await page.keyboard.press('Enter');
  await expect(encounter(page)).toHaveCount(0);
  await expect(line(page)).toHaveText('The party and the toll-keepers part ways.');
  await expect(page.locator('[data-scene-title]:visible')).toBeFocused();
  await expect(things(page).getByRole('listitem').first()).toHaveText(LINE);
  await expect(row(page, 'Toll-keepers')).toContainText('×2');
  await expect(story(page).getByText(LINE)).toHaveCount(0);
  await expect(row(page, 'Toll-keepers').getByText('Indifferent')).toBeVisible();
  expect(describeViolations(await seriousViolations(page, test.info(), 'a calm group in a room'))).toEqual(
    [],
  );
  await page.screenshot({ path: `${SCREENS_DIR}/calm-room.png` });

  await button(page, 'Approach').focus();
  await page.keyboard.press('Enter');
  await expect(encounter(page).getByRole('heading', { name: 'The party meets' })).toBeFocused();
  await expect(button(page, 'Approach')).toHaveCount(0);
  await expect(line(page)).toHaveText('');
});

test('a walk goes past a group the party left, and stops when the group reads differently', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await button(page, 'Part ways').click();
  await expect(row(page, 'Toll-keepers')).toBeVisible();
  for (let step = 0; step < 2; step += 1)
    await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  // The room has two groups, and one button.
  await expect(encounter(page).getByText('A groom combs a grey mule.')).toBeVisible();
  await button(page, 'Part ways').click();
  await expect(row(page, 'Friendly').first()).toBeVisible();
  await expect(button(page, 'Approach')).toHaveCount(1);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-two-groups.png` });

  await goTo(page, /way back to town/i);
  await expectPartyAt(page, 0, 0);
  await goTo(page, /stable/i);
  await expectPartyAt(page, 3, 0);
  await row(page, 'A rope').getByRole('button', { name: 'Pull the rope' }).click();
  await expect(line(page)).toHaveText('A bell rings over the road.');
  await goTo(page, /way back to town/i);
  await expect(row(page, 'The keepers stand at the window and listen.')).toContainText('Changed');
  await expect(line(page)).toHaveText('');
  await expectPartyAt(page, 1, 0);
  // The story tells each group's line at its first meeting, once the page above shows other words.
  await expect(story(page).getByText(LINE)).toHaveCount(1);
  await expect(story(page).getByText('A groom combs a grey mule.')).toHaveCount(1);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-changed.png` });
});

test('a trap that springs during the meeting ends it before the party moves', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(encounter(page)).toBeVisible();
  const heard = await liveTexts(page);
  await row(page, 'iron ring').getByRole('button', { name: 'Pull the ring' }).click();
  await expect(page.locator('[data-scene-title]:visible')).toHaveText('Cellar');
  await expect(encounter(page)).toHaveCount(0);
  await expect(row(page, 'barrel has a tap')).toBeVisible();
  await expect(row(page, 'Toll-keepers')).toHaveCount(0);
  await expect(line(page)).toHaveText(/^The floor tips\. The party and the toll-keepers part ways\./);
  await expect(story(page)).toContainText(
    /The floor tips\.[\s\S]*part ways\.[\s\S]*A trap sends the party[\s\S]*The ring turns\./,
  );
  // A screen reader hears the trap, the parting, and the use once, and then the new place.
  await expect
    .poll(async () => (await heard()).filter((text) => /floor tips|trap|part ways/.test(text)))
    .toEqual([
      'The floor tips. The party and the toll-keepers part ways. The ring turns.',
      expect.stringMatching(/^A trap sends the party to the cellar/),
    ]);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-trap.png` });
});

test('on a phone the things stay in reach, and nothing moves the map', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page, client } = wren;
  const { tableId } = await gameOnTheRoad({ starter: wren });
  // The story's entry can come before the game that closes the card. Here it always does.
  let late = 0;
  await page.routeWebSocket(/\/ws$/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const { type } = JSON.parse(message.toString()) as { type: string };
      if (type === 'game' && late > 0) setTimeout(() => socket.send(message), late);
      else socket.send(message);
    });
  });
  await page.route(/\/commands$/, async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, late));
    await route.fulfill({ response });
  });
  await openGame(page, tableId);
  await send(client, tableId, { command_type: 'move_party', direction: 'east' });
  await expect(encounter(page).getByText(LINE)).toBeVisible();
  for (const name of ['Talk', 'Wait', 'Flee', 'Fight', 'Part ways'])
    await expect(button(page, name)).toBeInViewport({ ratio: 1 });
  // The map keeps a band over the card, with the party in it.
  const map = await dungeonMap(page).boundingBox();
  const card = await encounter(page).boundingBox();
  expect((card?.y ?? 0) - (map?.y ?? 0)).toBeGreaterThan(80);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-meeting-phone.png` });

  await encounter(page).getByRole('button', { name: '2 things here' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Read the slate', 'Pull the ring']);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-things-phone.png` });
  await page.getByRole('menuitem', { name: 'Read the slate' }).click();
  // The card plays the result, so the line beside the actions doesn't say it too, and the card then takes its old place.
  await expect(encounter(page).getByText('A cart pays 5 coppers.')).toBeVisible();
  await expect(line(page)).toHaveText('');
  await expect(button(page, 'Part ways')).toBeInViewport({ ratio: 1 });

  const heard = await liveTexts(page, { added: true });
  late = 300;
  await button(page, 'Part ways').click();
  await expect(line(page)).toHaveText(/part ways\.$/);
  late = 0;
  await openScene(page);
  await expect(row(page, 'Toll-keepers')).toBeVisible();
  // A screen reader hears it once, from the line.
  expect((await heard()).filter((text) => text.includes('part ways'))).toHaveLength(1);
  await page.screenshot({ path: `${SCREENS_DIR}/calm-room-phone.png` });
  await scenePanel(page).getByRole('button', { name: 'Collapse' }).click();
  await scenePanel(page).getByRole('button', { name: '3 things here' }).click();
  await page.getByRole('menuitem', { name: 'Approach' }).click();
  await expect(encounter(page)).toBeVisible();
});

test('a friend sees the same group and mood, and reads who parted and who approached', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, game } = await gameOnTheRoad({ starter: ana, friends: [ben] });
  await ana.client.setSeat(tableId, game.view.party[0]?.id ?? '', ben.id);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await send(ana.client, tableId, { command_type: 'move_party', direction: 'east' });
  await button(ben.page, 'Part ways').click();
  for (const { page } of [ana, ben])
    await expect(row(page, 'Toll-keepers').getByText('Indifferent')).toBeVisible();
  await expect(line(ana.page)).toHaveText(/Ben.*The party and the toll-keepers part ways\./);
  await button(ana.page, 'Approach').click();
  await expect(encounter(ben.page)).toBeVisible();
  await expect(line(ben.page)).toHaveText(/Ana.*The party meets 2 toll-keepers, 10 feet away\./);
});

test('at a table with a referee the caller decides, and another player reads why not', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const kim = await crew.person('Kim');
  const setup = await setupTable({
    name: 'Road',
    referee: ruth,
    players: [sam, kim],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: kim, name: 'Tinks', classId: 'thief' },
    ],
    start: false,
  });
  const tableId = setup.table.id;
  await ruth.client.updateTable(tableId, {
    settings: { party_control: 'caller', caller_user_id: sam.id },
  });
  const listing = await ruth.client.uploadAdventure(tableId, tollRoad());
  await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 7 });
  await enterDungeon(sam.client, tableId, 'toll');
  await send(sam.client, tableId, { command_type: 'move_party', direction: 'east' });
  for (const { page } of [sam, kim, ruth]) await openTable(page, setup.path);
  await expect(button(kim.page, 'Part ways')).toHaveAttribute('aria-disabled', 'true');
  await button(sam.page, 'Part ways').click();
  for (const { page } of [sam, kim, ruth]) await expect(row(page, 'Toll-keepers')).toBeVisible();
  await expect(button(kim.page, 'Approach')).toHaveAttribute('aria-disabled', 'true');
  await expect(button(kim.page, 'Approach')).toHaveAccessibleDescription(/Sam is the caller\./);
  await button(ruth.page, 'Approach').click();
  await expect(encounter(kim.page).getByText(LINE)).toBeVisible();
});
