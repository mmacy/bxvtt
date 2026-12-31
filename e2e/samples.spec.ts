/**
 * What the Bell and the Toll give a game with no referee: the places and people of each town, a trade and a price in
 * the dungeon, a calm group's line, and a trap's own words. One person plays each of the two, and three friends share one.
 */
import type { Command, GameState } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { liveTexts } from './support/a11y';
import { battleBoard, fightOn } from './support/combat';
import { marchHome, marchToBridge, marchToGibbet } from './support/kingsway';
import { SCREENS_DIR } from './support/env';
import { expect, test, type Actor } from './support/fixtures';
import {
  force,
  lightTorchOf,
  openGame,
  startGameWithNoReferee,
  takeCoins,
  type StartedGame,
} from './support/game';
import { openScene, scenePanel } from './support/map';
import { ADVENTURES, enterDungeon, openStory, send } from './support/table';

const RUMOUR = /^.*Wat drinks before he talks\. "I saw them at dusk, on the old causeway\./;
const DRAIN_FOLK =
  'The Drain Folk keep their fire pots between themselves and you. All that cooks there is a thin broth of fish heads.';
const NEWS =
  /The food is gone almost before it touches the stone\..*"It lets the water out of the deep stair\."$/;
const CLERK =
  'The clerk does not look up from his column of figures. The bandit at his shoulder watches your hands.';

const people = (page: Page) => page.getByRole('region', { name: 'People and places' });
const encounter = (page: Page) => page.getByRole('region', { name: 'Encounter' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, words: string) => scenePanel(page).getByRole('listitem').filter({ hasText: words });
/** The line beside the party's actions. */
const line = (page: Page) => page.locator('[data-status-line]');
/** The buttons of the town's cards, in order. */
const cards = (page: Page) => page.getByRole('button', { name: /^(Buy|Sell|Exchange|Heal|Hire) at / });

const placeAt = (dungeon_id: string, level_number: number, x: number, y: number, facing: string) => ({
  command_type: 'place_party',
  location: { kind: 'dungeon', dungeon_id, level_number, position: [x, y], facing },
});

/** The coins of the whole party, in copper pieces. */
function copper(game: GameState): number {
  const worth = { pp: 500, gp: 100, ep: 50, sp: 10, cp: 1 };
  return game.view.party.reduce((sum, { inventory }) => {
    const { purse = {} } = inventory as { purse?: Partial<Record<keyof typeof worth, number>> };
    return sum + Object.entries(worth).reduce((own, [k, v]) => own + v * (purse[k as 'gp'] ?? 0), 0);
  }, 0);
}

/** Takes every coin from the party. */
async function emptyPurses(person: Actor, started: StartedGame): Promise<void> {
  const { view } = await person.client.getGame(started.tableId);
  await force(person, started, takeCoins(view.party));
}

/** Goes north through a door to the monsters of a room. */
async function meet({ client }: Actor, tableId: string): Promise<void> {
  await send(client, tableId, { command_type: 'open_door', direction: 'north' });
  const game = await send(client, tableId, { command_type: 'move_party', direction: 'north' });
  expect(game.mode).toBe('encounter');
}

test('alone in The Drowned Bell: the town, a drink for Wat, a trade with the Drain Folk, and two traps', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  // With this seed the first to search the scriptorium finds its trap.
  const started = await startGameWithNoReferee({ starter: wren, seed: 4 });
  const { tableId } = started;
  const [first] = started.game.view.party;
  if (first === undefined) throw new Error('The party is empty.');

  await test.step('the town has its own five places', async () => {
    await openGame(page, tableId);
    await expect(cards(page)).toHaveCount(5);
    for (const name of [
      "Buy at Ostler's store",
      'Heal at the temple of the Lantern',
      'Exchange at Widow Marl, moneychanger',
      'Sell at Widow Marl, gem buyer',
      'Hire at the Smoked Eel',
    ])
      await expect(button(page, name)).toBeVisible();
    await page.screenshot({ path: `${SCREENS_DIR}/samples-town.png` });
    await button(page, "Buy at Ostler's store").click();
    await expect(page.getByRole('heading', { name: "Ostler's store", level: 2 })).toBeFocused();
    await button(page, 'Back to the town square').click();
  });

  await test.step('Wat talks for the price of a drink, and not for less', async () => {
    await emptyPurses(wren, started);
    const drink = people(page).getByRole('button', { name: 'Buy Wat a drink, 5 sp' });
    await expect(drink).toHaveAttribute('aria-disabled', 'true');
    await expect(drink).toHaveAccessibleDescription(/The party doesn't have 5 sp\./);
    await force(wren, started, [{ command_type: 'grant_coins', character_id: first.id, coins: { gp: 1 } }]);
    await expect(drink).not.toHaveAttribute('aria-disabled', 'true');
    await drink.click();
    await expect(line(page)).toHaveText(RUMOUR);
    expect(copper(await client.getGame(tableId))).toBe(50);
  });

  await test.step('on a phone, where no story is beside it, the line has all that Wat says', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await force(wren, started, [{ command_type: 'grant_coins', character_id: first.id, coins: { sp: 5 } }]);
    await people(page).getByRole('button', { name: 'Buy Wat a drink, 5 sp' }).click();
    await expect(line(page)).toHaveText(RUMOUR);
    const text = line(page).getByRole('status');
    expect(await text.evaluate((each) => each.scrollHeight - each.clientHeight)).toBeLessThanOrEqual(1);
    const lines = await text.evaluate(
      (each) => each.clientHeight / Number.parseFloat(getComputedStyle(each).lineHeight),
    );
    expect(lines).toBeGreaterThan(2);
    await expect(text).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `${SCREENS_DIR}/samples-wat-phone.png` });
    // Beside the story the line keeps to two lines.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(line(page)).not.toHaveAttribute('data-whole');
  });

  await test.step('the Drain Folk trade for standard rations alone', async () => {
    await enterDungeon(client, tableId, 'priory');
    const { view } = await client.getGame(tableId);
    const rations = view.party.map(({ id, inventory }) => ({
      id,
      quantity: (inventory as { items: { template?: { id: string }; quantity: number }[] }).items
        .filter(({ template }) => template?.id === 'rations_standard')
        .reduce((sum, item) => sum + item.quantity, 0),
    }));
    await force(wren, started, [
      ...rations
        .filter(({ quantity }) => quantity > 0)
        .map(({ id, quantity }) => ({
          command_type: 'remove_item',
          character_id: id,
          item_id: 'rations_standard',
          quantity,
        })),
      { command_type: 'grant_item', character_id: first.id, item_id: 'rations_iron', quantity: 7 },
      placeAt('priory', 1, 25, 7, 'north'),
    ]);
    await meet(wren, tableId);
    await expect(encounter(page).getByText(DRAIN_FOLK)).toBeVisible();
    const use = row(page, 'one dried frog').getByRole('button', { name: 'Use' });
    await use.click();
    const items = page.getByRole('menuitem');
    await expect(items).toHaveText(['Ask about the Red Thumbs', /^Trade food for news, 3 standard rations/]);
    await expect(items.nth(1)).toHaveAttribute('aria-disabled', 'true');
    await expect(items.nth(1)).toHaveAccessibleDescription("The party doesn't have 3 standard rations.");
    await page.screenshot({ path: `${SCREENS_DIR}/samples-warren.png` });
    await items.nth(0).click();
    const story = await openStory(page);
    await expect(story.getByText(/every spear swings south\./)).toBeVisible();
    await force(wren, started, [
      { command_type: 'grant_item', character_id: first.id, item_id: 'rations_standard', quantity: 3 },
    ]);
    await use.click();
    await expect(items.nth(1)).not.toHaveAttribute('aria-disabled', 'true');
    await items.nth(1).click();
    await expect(story.getByText(NEWS)).toBeVisible();
    const after = await client.getGame(tableId);
    expect(JSON.stringify(after.view.party.map(({ inventory }) => inventory))).not.toContain(
      '"rations_standard"',
    );
  });

  await test.step('the party parts from them and comes back', async () => {
    await button(page, 'Part ways').click();
    await expect(encounter(page)).toHaveCount(0);
    await expect(row(page, DRAIN_FOLK)).toBeVisible();
    // The stone keeps its uses beside a group that is calm.
    await expect(row(page, 'one dried frog').getByRole('button', { name: 'Use' })).toBeEnabled();
    await button(page, 'Approach').click();
    await expect(encounter(page).getByText(DRAIN_FOLK)).toBeVisible();
    await button(page, 'Part ways').click();
    await expect(encounter(page)).toHaveCount(0);
  });

  await test.step('traps have their own words, found and sprung, and the bell tolls until the prior rests', async () => {
    await force(wren, started, [placeAt('priory', 1, 9, 3, 'west')]);
    await lightTorchOf(client, tableId, await client.getGame(tableId));
    const story = await openStory(page);
    const has = async (code: string, command: Command) => {
      const { revision } = await client.getGame(tableId);
      const result = await client.sendCommand(tableId, command, revision);
      return result.events.some((event) => event.code === code);
    };
    const { view } = await client.getGame(tableId);
    let found = false;
    for (let turn = 0; turn < 12 && !found; turn += 1) {
      const member = view.party[turn % view.party.length];
      found = await has('exploration.trap.found', {
        command_type: 'search',
        kind: 'room_traps',
        character_id: member?.id,
      });
    }
    expect(found).toBe(true);
    await expect(
      story.getByText(/The roots that hold the loose blocks have rotted almost through\./),
    ).toBeVisible();

    // The party keeps clear of a trap it knows, so the one that springs is the choir's.
    await force(wren, started, [placeAt('priory', 3, 13, 13, 'south')]);
    const toll = story.getByText(
      'Beyond the south doors the bell tolls once, close and loud, and the water under the planks shivers.',
    );
    let crossings = 0;
    let sprung = false;
    while (crossings < 12 && !sprung) {
      if (crossings > 0) await send(client, tableId, { command_type: 'move_party', direction: 'north' });
      sprung = await has('exploration.trap.sprung', { command_type: 'move_party', direction: 'south' });
      crossings += 1;
    }
    expect(sprung).toBe(true);
    await expect(
      story.getByText(
        'The planks give way with a wet crack. Whoever leads falls through into black water, chest-deep, and climbs out soaked and cold.',
      ),
    ).toHaveCount(1);
    await expect(toll).toHaveCount(crossings);

    // The bell is silent once the prior is laid to rest.
    await force(wren, started, [{ command_type: 'set_flag', key: 'priory.prior', value: 'laid_to_rest' }]);
    await send(client, tableId, { command_type: 'move_party', direction: 'north' });
    expect(await has('session.journal.entry_added', { command_type: 'move_party', direction: 'south' })).toBe(
      false,
    );
    await expect(toll).toHaveCount(crossings);
  });
});

test('alone in The Toll at Crookback Bridge: the miller, the ledger, the clerk, and the bundle', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const started = await startGameWithNoReferee({ starter: wren, adventure: ADVENTURES.toll, seed: 30 });
  const { tableId } = started;
  await openGame(page, tableId);
  await expect(cards(page)).toHaveCount(5);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SCREENS_DIR}/samples-town-phone.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await button(page, 'Exchange at the wool hall').click();
  await expect(page.getByRole('dialog', { name: /^Exchange / })).toBeVisible();
  await page.keyboard.press('Escape');
  await people(page).getByRole('button', { name: 'Hear the miller out', exact: true }).click();
  await expect(line(page)).toHaveText(/^"One gold a head, to cross a bridge I have crossed all my life\./);

  // The clerk's price is within a rolled party's coins, after its kit.
  const before = copper(await client.getGame(tableId));
  expect(before).toBeGreaterThan(1000);
  await test.step('the party escapes the ambush and finds the bridge', async () => {
    await marchToGibbet(page);
    await expect(battleBoard(page)).toBeVisible();
    const { view } = await client.getGame(tableId);
    for (const member of view.encounter?.declarers ?? []) {
      await client.declare(tableId, member, { action: 'move', move: 'retreat' });
    }
    await marchToBridge(page);
    await expect(scenePanel(page).getByRole('heading', { name: 'The Kingsway' })).toBeVisible();
  });
  await force(wren, started, [placeAt('bridge', 1, 12, 5, 'north')]);
  await meet(wren, tableId);
  await expect(encounter(page).getByText(CLERK)).toBeVisible();
  const use = row(page, 'A ledger lies open').getByRole('button', { name: 'Use' });
  const items = page.getByRole('menuitem');
  const story = await openStory(page);
  await use.click();
  await expect(items).toHaveText(['Read the open ledger', 'Pay the clerk to talk, 10 gp']);
  await items.nth(0).click();
  await expect(
    story.getByText(/"Aske, miller, refused\. Cart in river, box to the captain\."$/),
  ).toBeVisible();
  const heard = await liveTexts(page);
  await use.click();
  await items.nth(1).click();
  await expect(
    story.getByText(/"Up the ladder\. Her bodyguard will not stop while he can stand\./),
  ).toBeVisible();
  expect(copper(await client.getGame(tableId))).toBe(before - 1000);
  await button(page, 'Part ways').click();
  await expect(line(page)).toHaveText(/The party leaves [^.]+\.$/);
  // The line beside the actions reads the clerk's words, and the encounter doesn't read them again.
  expect((await heard()).filter((text) => text.includes('Up the ladder'))).toHaveLength(1);
  await expect(row(page, CLERK)).toBeVisible();

  await force(wren, started, [placeAt('bridge', 2, 1, 2, 'west')]);
  await openScene(page);
  await row(page, 'An oilcloth bundle').getByRole('button', { name: 'Take' }).click();
  await expect(
    story.getByText(
      'The wire pulls taut, a bowstring snaps behind the bundle, and iron hisses out of the crack.',
    ),
  ).toBeVisible();

  await test.step('the party beats Mag and raises the portcullis', async () => {
    for (const [x, y, order] of [
      [12, 4, { command_type: 'use_stairs' }],
      [19, 6, { command_type: 'move_party', direction: 'east' }],
    ] as const) {
      await force(wren, started, [placeAt('bridge', 1, x, y, 'north')]);
      const game = await send(client, tableId, order);
      if (game.mode === 'encounter') await send(client, tableId, { command_type: 'engage_battle' });
      expect((await fightOn(wren, tableId)).mode).toBe('exploring');
    }
  });

  await test.step('the party wins in Wethercote', async () => {
    await force(wren, started, [placeAt('bridge', 1, 1, 6, 'west')]);
    await send(client, tableId, { command_type: 'leave_dungeon' });
    await marchHome(page);
    await expect(page.getByRole('heading', { name: 'Victory' })).toBeVisible();
  });
});

test('three friends in The Drowned Bell: who may act, and what the others read', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const cy = await crew.person('Cy');
  const started = await startGameWithNoReferee({ starter: ana, friends: [ben, cy] });
  const { tableId, game } = started;
  // Ben has a character, and Cy has none.
  await ana.client.setSeat(tableId, game.view.party[0]?.id ?? '', ben.id);
  for (const { page } of [ana, ben, cy]) await openGame(page, tableId);

  await test.step('a friend in each place is named by it', async () => {
    for (const [card, said] of [
      ["Buy at Ostler's store", "Ben is in Ostler's store."],
      ['Heal at the temple of the Lantern', 'Ben is in the temple of the Lantern.'],
      ['Sell at Widow Marl, gem buyer', 'Ben is at Widow Marl, gem buyer.'],
      ['Hire at the Smoked Eel', 'Ben is in the Smoked Eel.'],
    ] as const) {
      await button(ben.page, card).click();
      await expect(line(ana.page)).toContainText(said);
      await button(ben.page, 'Back to the town square').click();
    }
  });

  const drink = (page: Page) => people(page).getByRole('button', { name: 'Buy Wat a drink, 5 sp' });
  await drink(ben.page).click();
  await ana.page
    .getByRole('button', { name: /^Pay\. Ben wants to buy Wat a drink\. Sunniva pays 5 sp\./ })
    .click();
  await expect(line(ana.page)).toHaveText(/Ben.*Wat drinks before he talks\./);
  await expect(drink(cy.page)).toHaveAttribute('aria-disabled', 'true');
  await expect(drink(cy.page)).toHaveAccessibleDescription(/You have no character in the party\.$/);

  await enterDungeon(ana.client, tableId, 'priory');
  await force(ana, started, [placeAt('priory', 1, 25, 7, 'north')]);
  await meet(ana, tableId);
  for (const { page } of [ana, ben, cy]) await expect(encounter(page).getByText(DRAIN_FOLK)).toBeVisible();
  await row(ben.page, 'one dried frog').getByRole('button', { name: 'Use' }).click();
  await ben.page.getByRole('menuitem', { name: 'Trade food for news, 3 standard rations' }).click();
  for (const { page } of [ana, ben]) await expect((await openStory(page)).getByText(NEWS)).toBeVisible();
  await expect(line(ana.page)).toHaveText(/Ben.*The food is gone almost before it touches the stone\./);
  await button(ana.page, 'Part ways').click();
  await expect(line(ben.page)).toHaveText(/Ana.*The party leaves the /);
  for (const { page } of [ana, ben]) await expect(row(page, DRAIN_FOLK)).toBeVisible();
  await button(ben.page, 'Approach').click();
  await expect(line(ana.page)).toHaveText(/Ben.*The party meets 6 kobolds/);
  await expect(encounter(ana.page).getByText(DRAIN_FOLK)).toBeVisible();
});
