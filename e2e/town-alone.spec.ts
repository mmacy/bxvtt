/**
 * The town in a game with no referee: a party that comes home hurt or sick, the services, each rest, spells before setting
 * out, and what a friend who is in a shop sees when the party leaves.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { force, openGame, takeCoins } from './support/game';
import { homeFromTheBarrow, PLACES } from './support/homecoming';
import { partyActions, restCard, scenePanel } from './support/map';

const back = (page: Page) => page.getByRole('region', { name: 'Back in Marl End' });
const main = (page: Page) => page.getByRole('main');
const story = (page: Page) => page.getByRole('region', { name: 'Story' });
const setOut = (page: Page) => partyActions(page).getByRole('button', { name: 'Set out' });
const leaving = (page: Page) => page.getByRole('dialog', { name: 'Set out for the thorn barrow?' });

/** Rests from the bar under the town, for this kind of rest. */
async function rest(page: Page, kind: 'Night' | 'Full day'): Promise<void> {
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await restCard(page).getByRole('radio', { name: kind }).click();
  await restCard(page).getByRole('button', { name: 'Rest' }).click();
}

test('a person alone comes home hurt, heals, sells, buys, rests, readies a spell, and sets out', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await homeFromTheBarrow('hurt', wren);
  const member = async (name: string) =>
    (await wren.client.getGame(tableId)).view.party.find((other) => other.name === name);
  await openGame(page, tableId);

  await test.step('the card shows what the trip brought until it is closed', async () => {
    await expect(back(page)).toContainText('From treasure');
    await expect(back(page)).not.toContainText('From monsters');
    // The checklist says who is hurt, beside the way to the temple, so the card doesn't.
    await expect(back(page)).not.toContainText('hurt');
    await expect(main(page).getByText('Yorick is hurt.')).toHaveCount(1);
    await back(page).getByRole('button', { name: 'Close' }).click();
    await expect(back(page)).toHaveCount(0);
    await page.reload();
    await expect(main(page).getByRole('heading', { name: 'Town services' })).toBeVisible();
    await expect(back(page)).toHaveCount(0);
  });

  await test.step('the temple heals Yorick', async () => {
    await main(page)
      .getByRole('button', { name: `Go to ${PLACES.temple}`, exact: true })
      .click();
    await expect(main(page).getByRole('heading', { name: PLACES.temple, level: 2 })).toBeFocused();
    await expect(page.getByRole('group', { name: 'Patient' }).getByRole('button').first()).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Buy cure light wounds for Yorick' }).click();
    await expect.poll(async () => (await member('Yorick'))?.current_hp).toBe(7);
    await page.getByRole('button', { name: 'Back to the town square' }).click();
  });

  await test.step('one shop buys the gem and sells rope', async () => {
    await page.getByRole('button', { name: `Sell at ${PLACES.shop}` }).click();
    await page.getByRole('button', { name: 'Sell everything' }).click();
    await expect(main(page).getByRole('checkbox')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to the town square' }).click();
    await expect(page.getByRole('button', { name: `Sell at ${PLACES.shop}` })).toBeFocused();
    await page.getByRole('button', { name: `Buy at ${PLACES.shop}` }).click();
    await page.getByRole('group', { name: 'Shopping for' }).getByRole('button', { name: /^Edda/ }).click();
    await page.getByRole('button', { name: 'Add Rope (50’) to the cart' }).press('Enter');
    await expect(page.getByRole('button', { name: /^Add one .*rope/ })).toBeFocused();
    await page.getByRole('button', { name: 'Buy for Edda' }).click();
    await expect(story(page).getByText(/^Edda buys /)).toBeVisible();
    await page.getByRole('button', { name: 'Back to the town square' }).click();
  });

  await test.step('each rest moves the clock, and the story says when it ends', async () => {
    const clock = page.getByRole('banner').getByText(/^Day \d+, \d\d:\d\d$/);
    for (const name of ['Night', 'Full day'] as const) {
      const before = (await clock.textContent()) ?? '';
      await rest(page, name);
      await expect(clock).not.toHaveText(before);
    }
    const now = (await clock.textContent()) ?? '';
    await expect(story(page).getByText(`The party rests until ${now}.`)).toBeVisible();
    // The night's rest ended in the afternoon, so no line calls it a night.
    await expect(story(page).getByText('The party rests for a night.')).toHaveCount(0);
  });

  await test.step('setting out gives the caster the one spell in the book', async () => {
    await main(page).getByRole('button', { name: "Open Edda's spells" }).waitFor();
    await setOut(page).click();
    await expect(leaving(page).getByRole('checkbox', { name: 'Prepare spells first' })).toBeChecked();
    await expect(leaving(page)).toContainText('Edda prepares Light.');
    await expect(leaving(page)).not.toContainText('The party rests for a night');
    await leaving(page).getByRole('button', { name: 'Set out' }).click();
  });

  await expect(scenePanel(page).getByRole('heading', { name: 'Barrow mouth' })).toBeVisible();
  // The button that set out went with the town, so the stage has focus.
  await expect(main(page)).toBeFocused();
  expect((await member('Edda'))?.memorized_spells).toHaveLength(1);
});

test('a friend can cancel a request for temple fees before the patient receives healing', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await homeFromTheBarrow('hurt', ana, [ben]);
  const { tableId, game } = started;
  const payer = game.view.party[1];
  if (payer === undefined) throw new Error('The party is too small.');
  await ana.client.setSeat(tableId, payer.id, ben.id);
  await force(ana, started, [
    ...takeCoins(game.view.party),
    { command_type: 'grant_coins', character_id: payer.id, coins: { gp: 5 } },
  ]);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await ana.page.getByRole('button', { name: `Go to ${PLACES.temple}`, exact: true }).click();
  const buy = ana.page.getByRole('button', { name: 'Buy cure light wounds for Yorick' });
  await buy.click();
  const card = ben.page.getByRole('group', { name: /Ana wants to buy cure light wounds for Yorick/ });
  await expect(card).toContainText(`${payer.name} pays 5 gp.`);
  await ana.page.locator('[data-status-line]').getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toHaveCount(0);
  const hitPoints = async () => (await ana.client.getGame(tableId)).view.party[0]?.current_hp;
  expect(await hitPoints()).toBe(6);
  await buy.click();
  await card.getByRole('button', { name: /^Pay/ }).click();
  await expect.poll(hitPoints).toBe(7);
});

test('a party that is sick and can’t pay the temple rests, readies a spell, and sets out as it is', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await homeFromTheBarrow('sick', wren);
  await openGame(page, tableId);
  await expect(main(page).getByText('Yorick and 3 others are diseased. Yorick is hurt.')).toHaveCount(1);

  await main(page)
    .getByRole('button', { name: `Go to ${PLACES.temple}`, exact: true })
    .click();
  const cure = page.getByRole('button', { name: 'Buy cure disease for Yorick' });
  await expect(cure).toBeDisabled();
  await expect(cure).toHaveAccessibleDescription(/^The party can pay [\d,]+ gp\.$/);
  await main(page).getByRole('button', { name: 'Sell treasure' }).click();
  await page.getByRole('button', { name: 'Sell everything' }).click();
  await expect(main(page).getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the town square' }).click();
  await main(page)
    .getByRole('button', { name: `Go to ${PLACES.temple}`, exact: true })
    .click();
  await expect(cure).toBeDisabled();
  await expect(main(page).getByRole('button', { name: 'Sell treasure' })).toHaveCount(0);

  await page.keyboard.press('g');
  await expect(leaving(page)).toContainText('Yorick and 3 others are diseased.');
  await expect(leaving(page)).toContainText('The party rests overnight.');
  await leaving(page).getByRole('button', { name: 'Set out' }).click();
  await expect(scenePanel(page).getByRole('heading', { name: 'Barrow mouth' })).toBeVisible();
  const { view } = await wren.client.getGame(tableId);
  expect(view.party.find((member) => member.name === 'Edda')?.memorized_spells).toHaveLength(1);
});

test('a friend in a shop is named to whoever sets out, and sees who left and that the cart was not bought', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const ben = await crew.person('Ben');
  const { tableId, game } = await homeFromTheBarrow('hurt', wren, [ben]);
  const yorick = game.view.party.find((member) => member.name === 'Yorick')?.id ?? '';
  await wren.client.setSeat(tableId, yorick, ben.id);
  await openGame(wren.page, tableId);
  await openGame(ben.page, tableId);

  await ben.page.getByRole('button', { name: `Buy at ${PLACES.shop}` }).click();
  await ben.page.getByRole('button', { name: 'Add Rope (50’) to the cart' }).click();
  await setOut(wren.page).click();
  await expect(leaving(wren.page).getByText(`Ben is in ${PLACES.shop}.`)).toBeVisible();
  // The line goes as soon as Ben is back on the square, and returns with Ben.
  await ben.page.getByRole('button', { name: 'Back to the town square' }).click();
  await expect(leaving(wren.page).getByText(/^Ben is in/)).toHaveCount(0);
  await ben.page.getByRole('button', { name: `Buy at ${PLACES.shop}` }).click();
  await expect(leaving(wren.page).getByText(`Ben is in ${PLACES.shop}.`)).toBeVisible();
  await leaving(wren.page).getByRole('button', { name: 'Set out' }).click();

  await expect(scenePanel(ben.page).getByRole('heading', { name: 'Barrow mouth' })).toBeVisible();
  await expect(
    ben.page.getByText("Wren set out for the thorn barrow. You don't buy the items in your cart."),
  ).toBeVisible();
  await expect(ben.page.getByRole('main')).toBeFocused();
  await expect(wren.page.getByText(/^Wren set out for/)).toHaveCount(0);
});

for (const width of [1440, 1100, 770, 390]) {
  test(`at ${width} px the town fits, and its name shows once`, async ({ crew }) => {
    const wren = await crew.person('Wren', { viewport: { width, height: 844 } });
    const { page } = wren;
    const { tableId } = await homeFromTheBarrow('hurt', wren);
    await openGame(page, tableId);
    await expect(back(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Marl End', exact: true })).toHaveCount(1);
    await expect(page.getByText('Six houses and a shrine stand round a duck pond.')).toHaveCount(1);
    await expect(setOut(page)).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: `Buy at ${PLACES.shop}` }).click();
    // The whole row fits, so the button that adds an item is on screen.
    await expect(page.getByRole('button', { name: 'Add Battle axe to the cart' })).toBeInViewport({
      ratio: 1,
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
}

test('the store opens on the first member who lives, and shows one result at a time', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const started = await homeFromTheBarrow('hurt', wren);
  const [first, second] = started.game.view.party;
  if (first === undefined || second === undefined) throw new Error('The party has fewer than two members.');
  await force(wren, started, [{ command_type: 'damage_member', character_id: first.id, amount: 100 }]);
  await openGame(page, started.tableId);
  await page.getByRole('button', { name: `Buy at ${PLACES.shop}` }).click();
  const shoppers = page.getByRole('group', { name: 'Shopping for' });
  const chip = (name: string) => shoppers.getByRole('button', { name: new RegExp(`^${name}`) });
  await expect(chip(first.name)).toHaveAttribute('aria-disabled', 'true');
  await expect(chip(second.name)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add Rope (50’) to the cart' }).click();
  await page.getByRole('button', { name: `Buy for ${second.name}` }).click();
  await expect(main(page).getByText(new RegExp(`^${second.name} buys `))).toHaveCount(1);
});
