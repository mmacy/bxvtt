/**
 * The end of an expedition in a game with no referee: the notice of one that is still open, a character who waits in town
 * and comes back, and a fallen party in town.
 */
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { expect, test } from './support/fixtures';
import { force, gameInThePriory, openGame } from './support/game';
import { waitForGame } from './support/table';

const PHONE = { width: 390, height: 844 };
const TO_TOWN = { command_type: 'place_party', location: { kind: 'town' } };

async function expectAccessible(page: Page, label: string): Promise<void> {
  expect(describeViolations(await seriousViolations(page, test.info(), label))).toEqual([]);
}

/** Opens the party panel, which is behind a button on a phone. */
async function openParty(page: Page) {
  await page.getByRole('button', { name: 'Open panels' }).click();
  await page.getByRole('tab', { name: 'Party' }).click();
}

test('the party ends its expedition in town once a character who waited is back', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await gameInThePriory({ starter: ana, friends: [ben] });
  const { tableId, game } = started;
  const [, second] = game.view.party;
  if (second === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, second.id, ben.id);
  // Something other than the party's own journey brings it to town, so the expedition isn't over.
  await force(ana, started, [TO_TOWN]);
  await ben.page.setViewportSize(PHONE);
  await openGame(ana.page, tableId);
  await openGame(ben.page, tableId);

  for (const { page } of [ana, ben]) await expect(page.getByText('Expedition open')).toBeVisible();
  const setOut = ana.page.getByRole('button', { name: 'Set out' });
  await expect(setOut).toHaveAccessibleDescription(/The expedition isn't over\.$/);
  await expectAccessible(ana.page, 'expedition-open');

  await openParty(ben.page);
  await ben.page.getByRole('button', { name: second.name, exact: true }).click();
  await ben.page.getByRole('button', { name: `More actions for ${second.name}` }).click();
  await ben.page.getByRole('menuitem', { name: 'Leave in town' }).click();
  const question = ben.page.getByRole('alertdialog');
  await expect(question).toContainText('they get no XP from it and their treasure earns none.');
  await question.getByRole('button', { name: 'Leave in town' }).click();

  // Everyone sees who waits, and only the person who played them can bring them back.
  const back = (page: Page) => page.getByRole('button', { name: `Bring back ${second.name}` });
  const waiting = ana.page.getByRole('list', { name: 'Waiting in town' });
  await expect(waiting).toContainText(second.name);
  await expect(back(ana.page)).toHaveCount(0);
  await expect(ana.page.getByText(/^.*Characters left in town get no XP/)).toBeVisible();
  await expect(back(ben.page)).toBeVisible();
  const overflows = await ben.page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflows).toBe(false);
  await expectAccessible(ben.page, 'waiting-in-town');
  await back(ben.page).click();
  await expect(ben.page.getByRole('button', { name: second.name, exact: true })).toBeFocused();
  await expect(waiting).toHaveCount(0);
  const now = await ana.client.getGame(tableId);
  expect(now.seats.find((seat) => seat.member_id === second.id)?.user_id).toBe(ben.id);

  await ana.page.getByRole('button', { name: 'End the expedition' }).click();
  for (const { page } of [ana, ben]) await expect(page.getByText('Expedition open')).toHaveCount(0);
  await expect(setOut).toBeEnabled();
  await expect(ana.page.locator('body')).not.toBeFocused();
});

test('a fallen party in town has its saves and an end', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const started = await gameInThePriory({ starter: ana });
  const { tableId, game } = started;
  const blows = game.view.party.map(({ id }) => ({
    command_type: 'damage_member',
    character_id: id,
    amount: 1000,
  }));
  await force(ana, started, [...blows, TO_TOWN]);
  const { page } = ana;
  await page.setViewportSize(PHONE);
  await openGame(page, tableId);
  await expect(page.getByText("The party can't win until one of the fallen stands again.")).toBeVisible();
  await expect(page.getByText('Expedition open')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore a save' })).toHaveCount(1);
  await expectAccessible(page, 'fallen-in-town');
  await page.getByRole('button', { name: 'End the game' }).click();
  const question = page.getByRole('alertdialog', { name: 'End the game?' });
  await question.getByRole('button', { name: 'End the game' }).click();
  await waitForGame(ana.client, tableId, (now) => now.mode === 'game_over', 'the end of the game');
  await expect(page.getByRole('heading', { name: 'The party has fallen' })).toBeVisible();
});
