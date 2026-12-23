/**
 * The town in a game with no referee: a party that comes home hurt or sick, the services, each rest, spells before setting
 * out, and what a friend who is in a shop sees when the party leaves.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { adventureFile } from './support/adventure';
import { force, openGame, startGameWithNoReferee } from './support/game';
import { homeFromTheBarrow, PLACES } from './support/homecoming';
import { partyActions, scenePanel } from './support/map';

const back = (page: Page) => page.getByRole('region', { name: 'Back in Marl End' });
const main = (page: Page) => page.getByRole('main');
const story = (page: Page) => page.getByRole('region', { name: 'Story' });
const setOut = (page: Page) => partyActions(page).getByRole('button', { name: 'Set out' });
const leaving = (page: Page) => page.getByRole('dialog', { name: 'Set out for the thorn barrow?' });

/** Rests from the bar under the town. */
async function rest(page: Page, name: string): Promise<void> {
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await page.getByRole('menuitem', { name }).click();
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
    await expect(main(page).getByText('Clarence is hurt.')).toHaveCount(1);
    await back(page).getByRole('button', { name: 'Close' }).click();
    await expect(back(page)).toHaveCount(0);
    await page.reload();
    await expect(main(page).getByRole('heading', { name: 'Town services' })).toBeVisible();
    await expect(back(page)).toHaveCount(0);
  });

  await test.step('the temple heals Clarence', async () => {
    await main(page).getByRole('button', { name: PLACES.temple, exact: true }).click();
    await expect(main(page).getByRole('heading', { name: PLACES.temple, level: 2 })).toBeFocused();
    await expect(page.getByRole('group', { name: 'Patient' }).getByRole('button').first()).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Buy cure light wounds for Clarence' }).click();
    await expect.poll(async () => (await member('Clarence'))?.current_hp).toBe(7);
    await page.getByRole('button', { name: 'Back to the town square' }).click();
  });

  await test.step('one shop buys the gem and sells rope', async () => {
    await page.getByRole('button', { name: `Sell at ${PLACES.shop}` }).click();
    await page.getByRole('button', { name: 'Sell everything' }).click();
    await expect(main(page).getByRole('checkbox')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to the town square' }).click();
    await expect(page.getByRole('button', { name: `Sell at ${PLACES.shop}` })).toBeFocused();
    await page.getByRole('button', { name: `Buy at ${PLACES.shop}` }).click();
    await page
      .getByRole('group', { name: 'Shopping for' })
      .getByRole('button', { name: /^Lucan Merrow/ })
      .click();
    await page.getByRole('button', { name: 'Add Rope (50’) to the cart' }).press('Enter');
    await expect(page.getByRole('button', { name: /^Add one .*rope/ })).toBeFocused();
    await page.getByRole('button', { name: 'Buy for Lucan Merrow' }).click();
    await expect(story(page).getByText(/^Lucan Merrow buys /)).toBeVisible();
    await page.getByRole('button', { name: 'Back to the town square' }).click();
  });

  await test.step('each rest moves the clock, and the story says when it ends', async () => {
    const clock = page.getByRole('banner').getByText(/^Day \d+, \d\d:\d\d$/);
    for (const name of ['Rest for one turn', 'Rest for a night', 'Rest for a full day']) {
      const before = (await clock.textContent()) ?? '';
      await rest(page, name);
      await expect(clock).not.toHaveText(before);
    }
    const now = (await clock.textContent()) ?? '';
    await expect(story(page).getByText(`The party rests until ${now}.`)).toBeVisible();
    // The night's rest ended in the afternoon, so no line calls it a night.
    await expect(story(page).getByText('The party rests for a night.')).toHaveCount(0);
  });

  await test.step('Rest and prepare gives the caster the one spell in the book', async () => {
    await main(page).getByRole('button', { name: "Open Lucan Merrow's spells" }).waitFor();
    await setOut(page).click();
    await expect(leaving(page).getByRole('checkbox', { name: 'Prepare spells first' })).toBeChecked();
    await expect(leaving(page)).toContainText('Lucan Merrow prepares Light.');
    await expect(leaving(page)).not.toContainText('The party rests for a night');
    await leaving(page).getByRole('button', { name: 'Set out' }).click();
  });

  await expect(scenePanel(page).getByRole('heading', { name: 'Barrow mouth' })).toBeVisible();
  // The button that set out went with the town, so the stage has focus.
  await expect(main(page)).toBeFocused();
  expect((await member('Lucan Merrow'))?.memorized_spells).toHaveLength(1);
});

test('a party that is sick and can’t pay the temple rests, readies a spell, and sets out as it is', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await homeFromTheBarrow('sick', wren);
  await openGame(page, tableId);
  await expect(main(page).getByText('Clarence and 3 others are diseased. Clarence is hurt.')).toHaveCount(1);

  await main(page).getByRole('button', { name: PLACES.temple, exact: true }).click();
  const cure = page.getByRole('button', { name: 'Buy cure disease for Clarence' });
  await expect(cure).toBeDisabled();
  await expect(cure).toHaveAccessibleDescription(/^The party has [\d,]+ gp\.$/);
  await main(page).getByRole('button', { name: 'Sell treasure' }).click();
  await page.getByRole('button', { name: 'Sell everything' }).click();
  await expect(main(page).getByRole('checkbox')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the town square' }).click();
  await main(page).getByRole('button', { name: PLACES.temple, exact: true }).click();
  await expect(cure).toBeDisabled();
  await expect(main(page).getByRole('button', { name: 'Sell treasure' })).toHaveCount(0);

  await page.keyboard.press('g');
  await expect(leaving(page)).toContainText('Clarence and 3 others are diseased.');
  await expect(leaving(page)).toContainText('The party rests for a night before it sets out.');
  await leaving(page).getByRole('button', { name: 'Set out' }).click();
  await expect(scenePanel(page).getByRole('heading', { name: 'Barrow mouth' })).toBeVisible();
  const { view } = await wren.client.getGame(tableId);
  expect(view.party.find((member) => member.name === 'Lucan Merrow')?.memorized_spells).toHaveLength(1);
});

test('a friend in a shop is named to whoever sets out, and sees who left and that the cart was not bought', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const ben = await crew.person('Ben');
  const { tableId, game } = await homeFromTheBarrow('hurt', wren, [ben]);
  const clarence = game.view.party.find((member) => member.name === 'Clarence')?.id ?? '';
  await wren.client.setSeat(tableId, clarence, ben.id);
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
    ben.page.getByText('Wren set out for the thorn barrow. Nothing in your cart was bought.'),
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

test('a service with no name has the kind of place as its title and the words in the text face', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const smith =
    'The smith keeps blades, shields, and lamp oil behind a half door. She sells to anyone who pays in silver.';
  const well = 'Children fish for coins in the old well.';
  const { adventure } = await wren.client.addPlayableAdventure(
    JSON.parse(
      adventureFile({
        party: { min_level: 1, max_level: 1, min_size: 3, max_size: 4 },
        town: {
          name: 'Sallow End',
          description: 'Nine houses on stilts, and one of them is an inn.',
          services: [smith, well, 'The Heron: beds and supper'],
        },
      }),
    ),
  );
  const { tableId } = await startGameWithNoReferee({ starter: wren, adventure: adventure.id });
  await openGame(page, tableId);
  // A line about nothing the party can use is part of the town's description, and makes no card.
  await expect(page.locator('[data-room]').getByText(well)).toBeVisible();
  await expect(main(page).getByText(well)).toHaveCount(0);
  await expect(main(page).getByRole('heading', { name: well })).toHaveCount(0);
  await expect(main(page).getByRole('heading', { name: 'The Heron' })).toBeVisible();
  await expect(main(page).getByRole('heading', { name: /smith/ })).toHaveCount(0);
  await expect(main(page).getByText(smith)).toHaveCount(1);
  await page.getByRole('button', { name: 'Visit the outfitter' }).click();
  await expect(main(page).getByRole('heading', { name: 'Outfitter', level: 2 })).toBeFocused();
  await expect(main(page).getByText(smith)).toBeVisible();
});
