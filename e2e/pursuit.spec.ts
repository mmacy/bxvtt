/**
 * A pursuit in one input. The two goblins of the priory's guardroom run as fast as the party of these games, so the
 * pursuit lasts for as many rounds as the game allows, and one flight runs them all.
 */
import type { Locator, Page, WebSocketRoute } from '@playwright/test';
import { battleBoard, encounterChoices, encounterPanel } from './support/combat';
import { expect, test, type Actor } from './support/fixtures';
import { force, gameInThePriory, meetTheGoblins, openGame } from './support/game';
import { waitForGame } from './support/table';

test.describe.configure({ mode: 'parallel' });

/** The seed with which the goblins are hostile and keep pace. */
const CHASED = 22;

const story = (page: Page) => page.getByRole('region', { name: 'Story' });
const room = (page: Page) => page.locator('[data-room]').getByRole('heading', { level: 2 });
const skip = (page: Page) => encounterPanel(page).getByRole('button', { name: 'Skip', exact: true });
const modeOf = async ({ client }: Actor, tableId: string) => (await client.getGame(tableId)).mode;

/** Flees with nothing dropped, and says how many inputs it took. */
async function flee(page: Page): Promise<number> {
  let inputs = 0;
  const press = async (target: Locator) => {
    await target.click();
    inputs += 1;
  };
  await press(encounterChoices(page).getByRole('button', { name: 'Flee' }));
  await press(page.getByRole('option', { name: 'Run', exact: true }));
  // Whatever is still the person's to press before the chase is over counts too.
  const keep = encounterChoices(page).getByRole('button', { name: 'Keep running' });
  while (await encounterPanel(page).isVisible()) {
    if (await keep.isVisible()) await press(keep).catch(() => undefined);
    await page.waitForTimeout(50);
  }
  return inputs;
}

test('a chase at equal speed takes one flight, from Flee to its end', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'fast' });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: CHASED });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  expect(await flee(page), 'Flee, and the way to flee').toBe(2);
  expect(await modeOf(wren, tableId)).toBe('exploring');
  // The line beside the actions has the result, and the story has the whole chase in a few lines.
  await expect(page.locator('[data-status-line]')).toHaveText('The party escapes the chase.');
  await expect(story(page).getByText(/^The goblins give chase/)).toHaveCount(1);
  await expect(story(page).getByText(/^The chase goes on/)).toHaveCount(2);
  await expect(story(page).getByText(/^The chase goes on, .* 28 times$/)).toHaveCount(1);
  await expect(story(page).getByText(/^The party escapes the chase/)).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('after.png') });
});

test('the chase plays its rounds, and nothing beside it tells the end first', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'normal' });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: CHASED });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  const place = await room(page).textContent();
  await encounterChoices(page).getByRole('button', { name: 'Flee' }).click();
  await page.getByRole('option', { name: 'Run', exact: true }).click();
  const panel = encounterPanel(page);
  await expect(panel.getByRole('heading', { name: 'The goblins give chase' })).toBeVisible();
  await waitForGame(client, tableId, (game) => game.mode === 'exploring', 'the chase to end');
  await expect(panel.getByText(/^Chase round \d+\.$/)).toBeVisible();
  await page.keyboard.press('k');
  await expect(panel.getByRole('button', { name: /^Play\b/ })).toBeVisible();
  await expect(encounterChoices(page)).toHaveCount(0);
  await expect(panel.getByText(/^The pursuers are 20 feet behind$/)).toBeVisible();
  await expect(room(page)).toHaveText(place ?? '');
  await expect(story(page)).not.toContainText('escapes the chase');
  await expect(story(page)).not.toContainText('exhausted');
  await expect(page.locator('body')).not.toContainText(/exhausted|escapes the chase/i);
  await page.screenshot({ path: test.info().outputPath('playing.png') });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(room(page)).not.toHaveText(place ?? '');
  await expect(room(page)).toBeFocused();
  await expect(story(page)).toContainText('The party escapes the chase.');
});

test('on a phone the card plays the chase, and Skip ends it', async ({ crew }) => {
  const wren = await crew.person('Wren', {
    playbackSpeed: 'normal',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: CHASED });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  await encounterChoices(page).getByRole('button', { name: 'Flee' }).tap();
  await page.getByRole('option', { name: 'Run', exact: true }).tap();
  await expect(encounterPanel(page).getByText(/^Chase round \d+\.$/)).toBeVisible();
  await expect(encounterChoices(page)).toHaveCount(0);
  await expect(skip(page)).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('playing.png') });
  await skip(page).tap();
  await expect(encounterPanel(page)).toHaveCount(0);
  await expect(page.locator('[data-status-line]')).toHaveText('The party escapes the chase.');
});

test('with reduced motion the chase is over at once, and is read out once', async ({ crew }) => {
  const wren = await crew.person('Wren', { reducedMotion: 'reduce' });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: CHASED });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  expect(await flee(page)).toBe(2);
  await expect(page.locator('[data-status-line]')).toHaveText('The party escapes the chase.');
});

test('a friend sees the same chase once, also after a lost connection', async ({ crew }) => {
  const ana = await crew.person('Ana', { playbackSpeed: 'fast' });
  const ben = await crew.person('Ben', { playbackSpeed: 'normal' });
  const { client } = ana;
  const { tableId, game } = await gameInThePriory({ starter: ana, friends: [ben], seed: CHASED });
  await client.setSeat(tableId, game.view.party[0]?.id ?? '', ben.id);
  await meetTheGoblins(client, tableId);
  // Each connection of Ben's page passes through here, so the test can cut the one that is open.
  const lines: WebSocketRoute[] = [];
  await ben.page.routeWebSocket(/\/ws$/, (socket) => {
    socket.connectToServer();
    lines.push(socket);
  });
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  const before = lines.length;
  await encounterChoices(ana.page).getByRole('button', { name: 'Flee' }).click();
  await ana.page.getByRole('option', { name: 'Run', exact: true }).click();
  const watched = encounterPanel(ben.page);
  await expect(watched.getByText(/^Chase round \d+\.$/)).toBeVisible();
  await expect(encounterChoices(ben.page)).toHaveCount(0);
  await lines.at(-1)?.close({ code: 1012, reason: 'cut' });
  await expect.poll(() => lines.length, 'a new connection').toBeGreaterThan(before);
  await expect(watched.getByText(/^Chase round \d+\.$/)).toBeVisible();
  await expect(encounterPanel(ana.page)).toHaveCount(0, { timeout: 30_000 });
  await expect(watched).toHaveCount(0, { timeout: 60_000 });
  await expect(story(ben.page).getByText(/^The chase goes on, .* 28 times$/)).toHaveCount(1);
  await expect(ben.page.locator('[data-status-line]')).toContainText('The party escapes the chase.');
  await ben.page.waitForTimeout(1000);
  await expect(watched).toHaveCount(0);
});

test('a restore while the chase plays ends it', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'slowest' });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: CHASED });
  await client.createSave(tableId);
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  await encounterChoices(page).getByRole('button', { name: 'Flee' }).click();
  await page.getByRole('option', { name: 'Run', exact: true }).click();
  await expect(skip(page)).toBeVisible();
  await waitForGame(client, tableId, (game) => game.mode === 'exploring', 'the chase to end');
  const save = (await client.listSaves(tableId)).items.at(-1);
  await client.restoreSave(tableId, save?.id ?? '');
  await expect(encounterPanel(page)).toHaveCount(0);
  await expect(story(page)).toBeVisible();
});

test('pursuers who are faster catch the party, and the battle comes after the chase', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'normal' });
  const { client, page } = wren;
  const started = await gameInThePriory({ starter: wren, seed: 2 });
  const { tableId } = started;
  await force(wren, started, [
    { command_type: 'spawn_monsters', template_id: 'normal_wolf', count_fixed: 3, distance_feet: 90 },
  ]);
  expect(await modeOf(wren, tableId)).toBe('encounter');
  await openGame(page, tableId);
  await encounterChoices(page).getByRole('button', { name: 'Flee' }).click();
  await page.getByRole('option', { name: 'Run', exact: true }).click();
  await waitForGame(client, tableId, (game) => game.mode === 'battle', 'the wolves to catch the party');
  await expect(encounterPanel(page).getByText(/^Chase round \d+\.$/)).toBeVisible();
  await expect(battleBoard(page)).toHaveCount(0);
  // Nothing beside the round contradicts it.
  await expect(encounterPanel(page).getByText('Left behind')).toHaveCount(0);
  await expect(encounterPanel(page).getByRole('heading', { name: 'The party meets' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('caught-playing.png') });
  await expect(battleBoard(page)).toBeVisible({ timeout: 30_000 });
  await expect(story(page).getByText(/catch the party/)).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('caught.png') });
});
