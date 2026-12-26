/**
 * What a person reads after an act: the story at its newest line unless they scrolled back, by mouse, by keyboard, and on
 * a phone, and the line beside the actions with the monsters of that act and no others.
 */
import type { Locator, Page, WebSocketRoute } from '@playwright/test';
import { battleBoard, encounterChoices, encounterPanel } from './support/combat';
import { expect, test, type Actor } from './support/fixtures';
import {
  gameInThePriory,
  lose,
  meetTheGoblins,
  openGame,
  playRound,
  startGameWithNoReferee,
} from './support/game';
import { partyActions, restCard } from './support/map';
import { enterDungeon, openStory, send, waitForGame } from './support/table';

test.describe.configure({ mode: 'parallel' });

const newest = (page: Page) => page.getByRole('button', { name: 'Newest', exact: true });
/** How far the story is from its newest line, in pixels. */
const below = (story: Locator) =>
  story.evaluate((list) => Math.round(list.scrollHeight - list.scrollTop - list.clientHeight));
const top = (story: Locator) => story.evaluate((list) => Math.round(list.scrollTop));

async function expectNewest(page: Page, story: Locator) {
  await expect.poll(() => below(story)).toBeLessThanOrEqual(2);
  await expect(newest(page)).toHaveCount(0);
}

const nightInTown = ({ client }: Actor, tableId: string) =>
  send(client, tableId, { command_type: 'rest', kind: 'night' });

/** A game in town for two, with more story than the page shows. */
async function longStory(starter: Actor, friend: Actor) {
  const started = await startGameWithNoReferee({ starter, friends: [friend] });
  await starter.client.setSeat(started.tableId, started.game.view.party[0]?.id ?? '', friend.id);
  // The rooms have texts to open, which Tab reaches.
  await enterDungeon(starter.client, started.tableId, 'priory');
  await send(starter.client, started.tableId, { command_type: 'travel_to_town' });
  for (let night = 0; night < 14; night += 1) await nightInTown(starter, started.tableId);
  return started;
}

for (const { where, viewport } of [
  { where: 'beside the map', viewport: { width: 1440, height: 900 } },
  { where: 'on a phone', viewport: { width: 390, height: 844 } },
])
  test(`the story follows each act ${where}, and holds still for a person who scrolled back`, async ({
    crew,
  }) => {
    const wren = await crew.person('Wren', { viewport });
    const cy = await crew.person('Cy');
    const { page } = wren;
    const { tableId } = await longStory(wren, cy);
    await openGame(page, tableId);
    const story = await openStory(page);
    await expectNewest(page, story);
    await nightInTown(cy, tableId);
    await expectNewest(page, story);
    await nightInTown(wren, tableId);
    await expectNewest(page, story);

    await story.hover();
    await page.mouse.wheel(0, -400);
    await expect(newest(page)).toBeVisible();
    await expect.poll(() => below(story)).toBeGreaterThan(300);
    // The wheel can still be on its way when the button shows.
    await page.waitForTimeout(300);
    const read = await top(story);
    const height = await story.evaluate((list) => list.scrollHeight);
    for (const person of [cy, wren]) await nightInTown(person, tableId);
    await expect.poll(() => story.evaluate((list) => list.scrollHeight)).toBeGreaterThan(height);
    expect(await top(story)).toBe(read);
    // The button is under the text and says nothing of how much is new.
    const [list, button] = [await story.boundingBox(), await newest(page).boundingBox()];
    if (list === null || button === null) throw new Error('The story or its button is not on screen.');
    expect(button.y).toBeGreaterThanOrEqual(list.y + list.height);
    await page.screenshot({ path: test.info().outputPath('back.png') });

    await newest(page).click();
    await expectNewest(page, story);
    await expect(story).toBeFocused();
    await nightInTown(cy, tableId);
    await expectNewest(page, story);
  });

test('Tab passing through the story is not reading back, and the arrow keys are', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const cy = await crew.person('Cy');
  const { page } = wren;
  const { tableId } = await longStory(wren, cy);
  await openGame(page, tableId);
  const story = await openStory(page);
  await expectNewest(page, story);
  // From the message field, Shift+Tab goes up through whatever in the story takes the focus.
  await page.getByRole('textbox', { name: /message/i }).focus();
  for (let press = 0; press < 40 && (await below(story)) <= 40; press += 1)
    await page.keyboard.press('Shift+Tab');
  expect(await below(story), 'Tab took the story up').toBeGreaterThan(40);
  await page.waitForTimeout(100);
  await nightInTown(cy, tableId);
  await expectNewest(page, story);

  await story.focus();
  for (let press = 0; press < 8; press += 1) await page.keyboard.press('ArrowUp');
  await expect(newest(page)).toBeVisible();
  await page.waitForTimeout(300);
  const read = await top(story);
  await nightInTown(cy, tableId);
  await page.waitForTimeout(500);
  expect(await top(story)).toBe(read);
  await newest(page).focus();
  await page.keyboard.press('Enter');
  await expectNewest(page, story);
});

test('the story follows a retreat, the chase that opens under it, and what comes after', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'fast' });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: 22 });
  await meetTheGoblins(client, tableId);
  let game = await send(client, tableId, { command_type: 'engage_battle' });
  await openGame(page, tableId);
  await expect(battleBoard(page)).toBeVisible();
  const story = await openStory(page);
  const { revision } = game;
  for (const id of game.view.encounter?.declarers ?? [])
    await client.declare(tableId, id, { action: 'move', move: 'retreat' });
  game = await waitForGame(client, tableId, (next) => next.revision > revision, 'the round to resolve');
  expect(game.view.encounter?.pursuit_gap_feet ?? null, 'a chase').not.toBeNull();
  await expect(encounterPanel(page).getByRole('heading', { name: /give chase$/ })).toBeVisible({
    timeout: 30_000,
  });
  await expectNewest(page, story);
  await send(client, tableId, { command_type: 'flee' }).catch(() => undefined);
  await expectNewest(page, story);
});

test('a chase, a restore, and the end of the game each leave the story at its newest line', async ({
  crew,
}) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'fast' });
  const { client, page } = wren;
  const started = await gameInThePriory({ starter: wren, seed: 22 });
  const { tableId } = started;
  await client.createSave(tableId, 'At the stair');
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  const story = await openStory(page);
  await encounterChoices(page).getByRole('button', { name: 'Flee' }).click();
  await page.getByRole('option', { name: 'Run', exact: true }).click();
  await expect(encounterPanel(page)).toHaveCount(0, { timeout: 60_000 });
  await expect(story.getByText(/^The party gets away/)).toBeInViewport();
  await expectNewest(page, story);

  const { items } = await client.listSaves(tableId);
  const save = items.find(({ label }) => label === 'At the stair');
  if (save === undefined) throw new Error('The save is missing.');
  await client.restoreSave(tableId, save.id);
  await expect(story.getByText(/At the stair/).last()).toBeInViewport();
  await expectNewest(page, story);

  await lose(wren, { ...started, game: await client.getGame(tableId) });
  await expect(page.getByRole('heading', { name: 'The party has fallen', level: 2 })).toBeVisible();
  await expectNewest(page, await openStory(page));
});

test('a battle leaves the story at its newest line, and the next monsters have their own name', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  // The party beats the goblins, and giant rats come on its eighth rest.
  const { tableId } = await gameInThePriory({ starter: wren, seed: 13, wide: true });
  await meetTheGoblins(client, tableId);
  // The answer to a person's act can come well before the same news on the socket, so the test holds that news back.
  let holds = false;
  await page.routeWebSocket(/\/ws$/, (socket: WebSocketRoute) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const { type } = JSON.parse(String(message)) as { type: string };
      if (!holds || type !== 'game') socket.send(message);
    });
  });
  await openGame(page, tableId);
  await expect(encounterPanel(page)).toBeVisible();
  const story = await openStory(page);
  await send(client, tableId, { command_type: 'engage_battle' });
  await expect(battleBoard(page)).toBeVisible();
  let game = await client.getGame(tableId);
  for (let round = 0; round < 25 && game.mode === 'battle'; round += 1)
    game = await playRound(client, tableId);
  expect(game.mode).toBe('exploring');
  await expect(battleBoard(page)).toHaveCount(0, { timeout: 30_000 });
  await expectNewest(page, story);

  await page.keyboard.press('Escape');
  holds = true;
  for (let rest = 0; rest < 30 && game.mode === 'exploring'; rest += 1) {
    const { revision } = game;
    await partyActions(page).getByRole('button', { name: 'Rest' }).click();
    await restCard(page).getByRole('button', { name: 'Rest' }).click();
    await expect.poll(async () => (await client.getGame(tableId)).revision).toBeGreaterThan(revision);
    game = await client.getGame(tableId);
  }
  expect(game.mode).toBe('encounter');
  const met = game.view.encounter?.groups[0]?.label_plural ?? '';
  expect(met).not.toBe('goblins');
  const line = page.locator('[data-status-line]');
  await expect(line).toContainText(met);
  await expect(line).not.toContainText('goblin');
  await expectNewest(page, story);
});
