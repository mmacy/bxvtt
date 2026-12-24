/** The rest card: what it says before the party rests, and what the story says after, alone, with a friend, and on a phone. */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { gameInThePriory, openGame, startGameWithNoReferee } from './support/game';
import { partyActions, restCard, scenePanel } from './support/map';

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
  await expect(restCard(page).getByRole('radio', { name: 'A night' })).toBeChecked();
  await expect(restCard(page).getByRole('radio', { name: 'One turn' })).toHaveCount(0);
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

test('28 days in town are one entry of a few lines for both friends', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const cy = await crew.person('Cy');
  const { page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren, friends: [cy] });
  await openGame(page, tableId);
  await openGame(cy.page, tableId);
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await restCard(page).getByRole('radio', { name: 'Days' }).click();
  await restCard(page).getByRole('spinbutton', { name: 'Days' }).fill('28');
  await expect(ends(page)).toHaveText(/^Day 29, /);
  const end = (await ends(page).textContent()) ?? '';
  await restNow(page).click();
  for (const person of [wren, cy]) {
    await expect(clock(person.page)).toHaveText(end);
    await expect(story(person.page).getByText(`The party rests until ${end}.`)).toHaveCount(1);
    await expect(story(person.page).getByText('The party rests for a full day.')).toHaveCount(0);
    await expect(story(person.page).getByText("The party eats and drinks 28 days' rations.")).toHaveCount(1);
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
  await expect(restCard(page).getByRole('radio', { name: 'One turn' })).toBeChecked();
  await expect(restCard(page)).toContainText('Monsters can interrupt the rest.');
  await expect(restCard(page)).not.toContainText('rations');
  await expect(restCard(page).getByRole('button', { name: 'Spells and gear' })).toHaveCount(0);
  await restCard(page).getByRole('radio', { name: 'Days' }).click();
  await restCard(page).getByRole('spinbutton', { name: 'Days' }).fill('28');
  await expect(restCard(page)).toContainText("The party's rations won't last that long.");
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
  await restCard(page).getByRole('radio', { name: 'Days' }).click();
  await expect(restNow(page)).toBeInViewport({ ratio: 1 });
  await expect(restCard(page).getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  const [card, room] = [await restCard(page).boundingBox(), await scenePanel(page).boundingBox()];
  if (card === null || room === null) throw new Error('The card or the room is not on screen.');
  expect(room.y).toBeGreaterThanOrEqual(card.y + card.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await restCard(page).getByRole('button', { name: 'Close' }).click();
  await expect(restCard(page)).toHaveCount(0);
});
