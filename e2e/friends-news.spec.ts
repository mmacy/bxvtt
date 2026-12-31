/**
 * What a friend reads beside the actions when another friend acts: the story's sentence for what a step, a talk, a
 * treasure, a rest, and a purchase caused, wherever in town the friend stands.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import {
  force,
  gameInThePriory,
  meetTheGoblins,
  openGame,
  startGameWithNoReferee,
  takeCoins,
} from './support/game';
import { send } from './support/table';

/** The line beside the party's actions. */
const line = (page: Page) => page.locator('[data-status-line]');

test('a friend reads what a step into a meeting and a talk caused', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, game } = await gameInThePriory({ starter: ana, friends: [ben] });
  const talker = game.view.party[1];
  if (talker === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, talker.id, ben.id);
  await openGame(ana.page, tableId);
  await send(ben.client, tableId, { command_type: 'move_party', direction: 'north' });
  await expect(line(ana.page)).toContainText('Ben moved the party.');
  await meetTheGoblins(ben.client, tableId);
  await expect(line(ana.page)).toHaveText(/Ben.*The party meets 2 goblins/);
  await send(ben.client, tableId, { command_type: 'parley', character_id: talker.id });
  await expect(line(ana.page)).toHaveText(new RegExp(`Ben.*${talker.name} talks to the goblins`));
});

test('a friend at a place in town reads a rest, and what their own member paid', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await startGameWithNoReferee({ starter: ana, friends: [ben] });
  const { tableId, game } = started;
  const [buyer, payer] = game.view.party;
  if (buyer === undefined || payer === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, payer.id, ben.id);
  // Only Ben's character has coins.
  await force(ana, started, [
    ...takeCoins(game.view.party),
    { command_type: 'grant_coins', character_id: payer.id, coins: { gp: 40 } },
  ]);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  for (const { page } of [ana, ben])
    await page.getByRole('button', { name: "Buy at Ostler's store" }).click();
  await expect(line(ben.page)).toContainText("Ana is in Ostler's store.");

  await send(ana.client, tableId, { command_type: 'rest', kind: 'night' });
  await expect(line(ben.page)).toHaveText(/Ana.*The party rests until Day \d+, \d\d:\d\d\.$/);
  await ben.page.getByRole('heading', { name: "Ostler's store" }).first().click();
  await expect(line(ben.page)).toContainText("Ana is in Ostler's store.");

  const before = await ana.client.getGame(tableId);
  await ana.page.getByRole('button', { name: /^Add Torches/ }).click();
  const buy = ana.page.getByRole('button', { name: `Buy for ${buyer.name}` });
  await expect(ana.page.getByText(`${payer.name} pays 1 gp.`, { exact: true })).toBeVisible();
  await buy.click();
  const card = ben.page.getByRole('group', { name: /Ana wants to buy .*torch/i });
  await expect(card).toContainText(`${payer.name} pays 1 gp.`);
  await expect(line(ana.page)).toContainText('Waiting for Ben to answer.');
  await card.getByRole('button', { name: 'Not now' }).click();
  await expect(line(ana.page)).toContainText('Ben said not now.');
  expect((await ana.client.getGame(tableId)).view.party).toEqual(before.view.party);

  await buy.click();
  await expect(card).toBeVisible();
  await ben.page.keyboard.press('q');
  await expect(card.getByRole('button', { name: /^Pay/ })).toBeFocused();
  await ben.page.keyboard.press('Enter');
  await expect(ana.page.getByRole('region', { name: `${buyer.name}'s purchase` })).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(line(ben.page)).toHaveText(
    new RegExp(`Ana.*${buyer.name} buys .*torch.*\\. ${payer.name} pays \\d+ gp\\.$`),
  );
  await expect(line(ana.page)).not.toContainText('Ana:');
});

test('both friends agree to their shares before either pays', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const cy = await crew.person('Cy');
  const started = await startGameWithNoReferee({ starter: ana, friends: [ben, cy] });
  const { tableId, game } = started;
  const [buyer, first, second] = game.view.party;
  if (!buyer || !first || !second) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, first.id, ben.id);
  await ana.client.setSeat(tableId, second.id, cy.id);
  await force(ana, started, [
    ...takeCoins(game.view.party),
    { command_type: 'grant_coins', character_id: first.id, coins: { cp: 55 } },
    { command_type: 'grant_coins', character_id: second.id, coins: { cp: 45 } },
  ]);
  for (const { page } of [ana, ben, cy]) await openGame(page, tableId);
  await ana.page.getByRole('button', { name: /^Buy at / }).click();
  await ana.page.getByRole('button', { name: /^Add Torches/ }).click();
  const bens = `${first.name} pays 5 sp and 5 cp`;
  const cys = `${second.name} pays 4 sp and 5 cp`;
  await expect(ana.page.getByText(`${bens} and ${cys}.`, { exact: true })).toBeVisible();
  await ana.page.getByRole('button', { name: `Buy for ${buyer.name}` }).click();
  const question = (page: Page) => page.getByRole('group', { name: /Ana wants to buy .*torch/i });
  await expect(question(ben.page)).toContainText(bens);
  await expect(question(ben.page)).not.toContainText(cys);
  await expect(question(cy.page)).toHaveCount(0);
  await question(ben.page).getByRole('button', { name: /^Pay/ }).click();
  await expect(question(cy.page)).toContainText(cys);
  await expect(question(ben.page)).toHaveCount(0);
  await expect(line(ana.page)).toContainText('Waiting for Cy to answer.');
  expect((await ana.client.getGame(tableId)).view.town_healing_funds_gp).toBe(1);
  await question(cy.page).getByRole('button', { name: /^Pay/ }).click();
  await expect(ana.page.getByRole('region', { name: `${buyer.name}'s purchase` })).toBeVisible();
  expect((await ana.client.getGame(tableId)).view.town_healing_funds_gp).toBe(0);
});
