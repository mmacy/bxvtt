/** The rest card: what it says before the party rests, and what the story says after, alone, with a friend, and on a phone. */
import type { Page } from '@playwright/test';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { force, gameInThePriory, longWatch, openGame, startGameWithNoReferee } from './support/game';
import { partyActions, restCard, scenePanel } from './support/map';
import { enterDungeon } from './support/table';

const PHONE = { viewport: { width: 390, height: 844 } };
const clock = (page: Page) => page.getByRole('banner').getByText(/^Day \d+, \d\d:\d\d$/);
const ends = (page: Page) => restCard(page).getByText(/^Day \d+, \d\d:\d\d$/);
const story = (page: Page) => page.getByRole('region', { name: 'Story' });
const restNow = (page: Page) => restCard(page).getByRole('button', { name: 'Rest' });

test('a night in town takes two keys, and ends when the card said', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren });
  await openGame(page, tableId);
  await expect(clock(page)).toBeVisible();
  await page.keyboard.press('Shift+R');
  await expect(restNow(page)).toBeFocused();
  await expect(restCard(page).getByRole('radio', { name: 'Night · 8 hours' })).toBeChecked();
  await expect(restCard(page).getByRole('radio', { name: /^Turn/ })).toHaveCount(0);
  await expect(restCard(page)).not.toContainText('Monsters');
  const end = (await ends(page).textContent()) ?? '';
  await page.keyboard.press('Enter');
  await expect(clock(page)).toHaveText(end);
  await expect(restCard(page)).toHaveCount(0);
  await expect(story(page).getByText(`The party rests until ${end}.`)).toBeVisible();
  await expect(partyActions(page).getByRole('button', { name: 'Rest' })).toBeFocused();
  // Escape closes the card and rests nobody.
  await page.keyboard.press('Shift+R');
  await page.keyboard.press('Escape');
  await expect(restCard(page)).toHaveCount(0);
  await expect(clock(page)).toHaveText(end);
});

test('the days field takes one day until the limit comes, and then no more than the game does', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren });
  // The limit is in the command's schema, which this browser waits for.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/rules/commands/rest', async (route) => {
    await held;
    await route.continue();
  });
  await openGame(page, tableId);
  await page.keyboard.press('Shift+R');
  await restCard(page)
    .getByRole('radio', { name: /^Full day/ })
    .click();
  const days = restCard(page).getByRole('spinbutton', { name: 'Days' });
  await days.fill('29');
  await expect(ends(page)).toHaveText(/^Day 2, /);
  const loaded = page.waitForResponse('**/api/rules/commands/rest');
  answer();
  await loaded;
  await expect(days).toHaveAttribute('aria-valuemax', '28');
  await days.fill('29');
  await expect(ends(page)).toHaveText(/^Day 29, /);
  await restNow(page).click();
  await expect(restCard(page)).toHaveCount(0);
  await expect(clock(page)).toHaveText(/^Day 29, /);
});

test('28 days in town are one entry of a few lines for both friends', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const cy = await crew.person('Cy');
  const { page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren, friends: [cy] });
  await openGame(page, tableId);
  await openGame(cy.page, tableId);
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await restCard(page)
    .getByRole('radio', { name: /^Full day/ })
    .click();
  await restCard(page).getByRole('spinbutton', { name: 'Days' }).fill('28');
  await expect(ends(page)).toHaveText(/^Day 29, /);
  const end = (await ends(page).textContent()) ?? '';
  await restNow(page).click();
  for (const person of [wren, cy]) {
    await expect(clock(person.page)).toHaveText(end);
    await expect(story(person.page).getByText(`The party rests until ${end}.`)).toHaveCount(1);
    await expect(story(person.page).getByText('The party rests for a full day.')).toHaveCount(0);
    await expect(story(person.page).getByText('The party eats and drinks for 28 days.')).toHaveCount(1);
  }
  // Nothing asks a friend about a rest.
  await expect(cy.page.getByRole('button', { name: 'Agree' })).toHaveCount(0);
});

test('in a dungeon the card has one turn, and says that monsters can interrupt', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren });
  await openGame(page, tableId);
  await expect(clock(page)).toBeVisible();
  await page.keyboard.press('z');
  await expect(restNow(page)).toBeFocused();
  await expect(restCard(page).getByRole('radio', { name: /^Turn/ })).toBeChecked();
  await expect(restCard(page)).toContainText('Monsters can interrupt the rest.');
  await expect(restCard(page)).not.toContainText('rations');
  await expect(restCard(page).getByRole('button', { name: 'Spells and gear' })).toHaveCount(0);
  await restCard(page)
    .getByRole('radio', { name: /^Full day/ })
    .click();
  await restCard(page).getByRole('spinbutton', { name: 'Days' }).fill('28');
  await expect(restCard(page)).toContainText("The party doesn't have enough rations for the whole rest.");
  await restNow(page).click();
  await expect(story(page).getByText(/^(The party's|A death).* rest .*\.$/)).toHaveCount(1, {
    timeout: 20_000,
  });
  await expect(story(page).getByText('The party rests for a full day.')).toHaveCount(0);
});

test('on a phone the card fits over the stage, and the room goes under it', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren });
  await openGame(page, tableId);
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await restCard(page)
    .getByRole('radio', { name: /^Full day/ })
    .click();
  await expect(restNow(page)).toBeInViewport({ ratio: 1 });
  await expect(restCard(page).getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  const [card, room] = [await restCard(page).boundingBox(), await scenePanel(page).boundingBox()];
  if (card === null || room === null) throw new Error('The card or the room is not on screen.');
  expect(room.y).toBeGreaterThanOrEqual(card.y + card.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await restCard(page).getByRole('button', { name: 'Close' }).click();
  await expect(restCard(page)).toHaveCount(0);
});

test('a rest that ends the game leaves the end screen, with nothing of the card', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { adventure } = await client.addPlayableAdventure(longWatch());
  const started = await startGameWithNoReferee({ starter: wren, adventure: adventure.id });
  const { tableId } = started;
  await enterDungeon(client, tableId, 'cave');
  const last = started.game.view.party.at(-1)?.id;
  // The sea comes on day 27.
  await force(wren, started, [
    { command_type: 'grant_item', character_id: last, item_id: 'rations_standard', quantity: 600 },
  ]);
  await openGame(page, tableId);
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await restCard(page)
    .getByRole('radio', { name: /^Full day/ })
    .click();
  await restCard(page).getByRole('spinbutton', { name: 'Days' }).fill('28');
  await page.keyboard.press('Enter');
  await expect(page.getByText('The sea fills the cave.').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-rest-card]')).toHaveCount(0);
  await expect(partyActions(page).getByRole('button', { name: 'Rest' })).toHaveCount(0);
  await page.screenshot({ path: `${SCREENS_DIR}/rest-end.png` });
});
