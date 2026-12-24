/**
 * What a town offers, in The Heron Market: the author's places and no others, the people under the town's text, what the
 * party has beside the cart, and a sale with a piece that a quest needs. By mouse, by keyboard, at 390 by 844, with a
 * friend, and at a table with a referee.
 */
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { force, gameAtTheMarket, heronMarket, openGame, startGameWithNoReferee } from './support/game';
import { ADVENTURES, openTable, setupTable } from './support/table';

const PHONE = { viewport: { width: 390, height: 844 } };

const people = (page: Page) => page.getByRole('region', { name: 'People and places' });
const line = (page: Page) => page.locator('[data-status-line]');

/** The buttons of the cards, which are named after what the party does and where. */
const cards = (page: Page) => page.getByRole('button', { name: / at / });

test('a town has the places that its author gave it, and no control for anything else', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId, game } = await gameAtTheMarket({ starter: wren });
  await openGame(page, tableId);
  await expect(page.getByRole('heading', { name: 'Town services' })).toBeVisible();
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByText('Rope and lamps hang from the beams.')).toBeVisible();
  await expect(
    page.locator('[data-room]').getByText('The well. Nobody drinks from it after dark.'),
  ).toBeVisible();
  expect(describeViolations(await seriousViolations(page, test.info(), 'a town with places'))).toEqual([]);
  await page.screenshot({ path: `${SCREENS_DIR}/town-places.png` });

  // The keys of the temple and the hiring hall do nothing, and the list of keys doesn't have them.
  await page.keyboard.press('t');
  await page.keyboard.press('h');
  await expect(page.getByRole('heading', { name: 'Town services' })).toBeVisible();
  await page.keyboard.press('?');
  const keys = page.getByRole('dialog');
  await expect(keys.getByText('Visit the store')).toBeVisible();
  await expect(keys.getByText('Visit the temple')).toHaveCount(0);
  await expect(keys.getByText('Hire and pay retainers')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(keys).toHaveCount(0);

  // Nobody exchanges coins, in the cart or on a sheet.
  await page.keyboard.press('o');
  await expect(page.getByRole('heading', { name: "Pell's counter", level: 2 })).toBeFocused();
  const funds = game.view.town_healing_funds_gp ?? 0;
  await expect(page.getByText(`The party has ${funds.toLocaleString('en-US')} gp.`)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Exchange/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add Plate mail to the cart' }).click();
  const buy = page.getByRole('button', { name: /^Buy for / });
  for (let lots = 60; (await buy.isEnabled()) && lots <= funds + 60; lots += 60)
    await page.getByRole('button', { name: /^Add one .*plate mail/i }).click();
  await expect(buy).toHaveAccessibleDescription(/^The party doesn't have [\d,]+ gp\.$/);
  await page.screenshot({ path: `${SCREENS_DIR}/town-cart.png` });
  await page
    .getByRole('button', { name: game.view.party[0]?.name ?? '', exact: true })
    .first()
    .click();
  const sheet = page.getByRole('dialog', { name: game.view.party[0]?.name ?? '' });
  await sheet.getByRole('tab', { name: 'Inventory' }).click();
  await expect(sheet.getByText('Treasure', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Exchange/ })).toHaveCount(0);
});

test('the people of the town have their uses as buttons, by keyboard too, and a new one is marked', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await gameAtTheMarket({ starter: wren });
  await openGame(page, tableId);
  await expect(people(page).getByRole('listitem')).toHaveCount(3);
  const ask = people(page).getByRole('button', { name: 'Ask about the customs house' });
  await ask.focus();
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveText('She points at the tide pole.');
  await expect(ask).toBeFocused();
  const master = people(page).getByRole('listitem').filter({ hasText: 'harbourmaster' });
  await expect(master.getByRole('button')).toHaveText([
    'Ask about the customs house',
    'Pay for the key, 2 gp and 5 sp',
    /^Buy the harbour, 900,000 gp/,
    'Return the seal',
  ]);
  await expect(people(page).getByText('New', { exact: true })).toHaveCount(2);
  const harbour = master.getByRole('button', { name: /^Buy the harbour/ });
  await expect(harbour).toHaveAccessibleDescription(/She laughs at the purse\./);
  await page.screenshot({ path: `${SCREENS_DIR}/town-people.png` });
  await expect(page.getByText(/REFEREE-ONLY/)).toHaveCount(0);

  // Once the harbourmaster has the seal, nothing keeps the party from selling the rest.
  await master.getByRole('button', { name: 'Return the seal' }).click();
  await expect(line(page)).toHaveText(
    / parts with the harbour seal\. She breathes on the seal and wipes it\.$/,
  );
  await page.getByRole('button', { name: 'Sell at Ada Marl, gem buyer' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(1);
  await expect(page.getByText('Still needed')).toHaveCount(0);
});

test('a sale with a piece the party needs is refused as a whole, and the rest can go', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await gameAtTheMarket({ starter: wren });
  await openGame(page, tableId);
  await page.keyboard.press('m');
  await expect(page.getByRole('heading', { name: 'Ada Marl, gem buyer', level: 2 })).toBeFocused();
  const seal = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('checkbox', { name: 'The harbour seal' }) });
  await expect(seal).toContainText('Still needed');
  await expect(page.getByText('Still needed')).toHaveCount(1);
  await page.getByRole('button', { name: 'Sell everything' }).click();
  await expect(page.getByText('The party still needs the harbour seal.')).toBeVisible();
  await page.screenshot({ path: `${SCREENS_DIR}/town-sale.png` });
  await page.getByRole('checkbox', { name: 'Grey pearl' }).click();
  await page.getByRole('button', { name: 'Sell selected' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(1);
});

test('on a phone the people are under the town, and everything fits', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const { tableId } = await gameAtTheMarket({ starter: wren });
  await openGame(page, tableId);
  await people(page).getByRole('button', { name: 'Read the notices' }).click();
  await expect(line(page)).toHaveText('Every notice is about a lost boat.');
  await expect(cards(page)).toHaveCount(2);
  await page.screenshot({ path: `${SCREENS_DIR}/town-phone.png`, fullPage: true });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Sell at Ada Marl, gem buyer' }).click();
  await expect(page.getByText('Still needed')).toBeVisible();
  await page.screenshot({ path: `${SCREENS_DIR}/town-phone-sale.png` });
});

test('a town with no places of its own exchanges coins, for each member in turn', async ({ crew }) => {
  const wren = await crew.person('Wren', PHONE);
  const { page } = wren;
  const started = await startGameWithNoReferee({ starter: wren, adventure: ADVENTURES.barrow });
  const [first, second] = started.game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party is too small.');
  await force(wren, started, [
    { command_type: 'grant_coins', character_id: first.id, coins: { cp: 200 } },
    { command_type: 'grant_coins', character_id: second.id, coins: { cp: 300 } },
  ]);
  await openGame(page, started.tableId);
  await expect(cards(page)).toHaveCount(5);
  const exchange = page.getByRole('button', { name: 'Exchange at Money changer' });
  await exchange.click();
  const dialog = page.getByRole('dialog', { name: `Exchange ${first.name}'s coins` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: new RegExp(`^${second.name}`) }).click();
  const theirs = page.getByRole('dialog', { name: `Exchange ${second.name}'s coins` });
  await page.screenshot({ path: `${SCREENS_DIR}/town-exchange.png` });
  await theirs.getByRole('button', { name: 'Exchange', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(exchange).toBeFocused();
  const after = (await wren.client.getGame(started.tableId)).view.party[1];
  expect(JSON.stringify(after?.inventory)).toMatch(/"cp":\s*0/);
});

test("a friend's piece says that the party needs it, and a friend is named by the place", async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const ben = await crew.person('Ben');
  const { tableId, game } = await gameAtTheMarket({ starter: wren, friends: [ben] });
  const holder = game.view.party.find((member) => JSON.stringify(member.inventory).includes('harbour seal'));
  await wren.client.setSeat(tableId, holder?.id ?? '', ben.id);
  await openGame(wren.page, tableId);
  await openGame(ben.page, tableId);
  await ben.page.getByRole('button', { name: "Buy at Pell's counter" }).click();
  await expect(line(wren.page)).toContainText("Ben is in Pell's counter.");
  await wren.page.getByRole('button', { name: 'Sell at Ada Marl, gem buyer' }).click();
  const seal = wren.page
    .getByRole('listitem')
    .filter({ has: wren.page.getByRole('checkbox', { name: 'The harbour seal' }) });
  await expect(seal).toContainText('Still needed');
});

test('a table with a referee has the same places and people', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { table, path } = await setupTable({
    name: 'Saltreed',
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    start: false,
  });
  await ruth.client.updateTable(table.id, {
    settings: { party_control: 'caller', caller_user_id: sam.id },
  });
  const listing = await ruth.client.uploadAdventure(table.id, heronMarket());
  await ruth.client.startGame(table.id, { adventure_id: listing.id, seed: 5 });
  await openTable(sam.page, path);
  await expect(cards(sam.page)).toHaveCount(2);
  await people(sam.page).getByRole('button', { name: 'Read the notices' }).click();
  await expect(sam.page.getByText('Every notice is about a lost boat.').first()).toBeVisible();
  await openTable(ruth.page, path);
  await expect(cards(ruth.page)).toHaveCount(2);
});
