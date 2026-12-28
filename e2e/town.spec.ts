/**
 * Town: outfitting the party, a purchase that reaches the other players, the temple, selling treasure, resting,
 * and setting out. Ruth referees, Sam plays Flarg and Tinks and is the caller, and Alice plays Clarence.
 */
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from './support/env';
import { expect, readFeedLines, test } from './support/fixtures';
import { choose, screenshot } from './support/referee';
import { stagedTable } from './support/states';
import { ADVENTURES, openTable, send, setupTable, openStory } from './support/table';
import { openScene, partyActions, restCard, scenePanel } from './support/map';
import { AFTER_DELVE, purseOf, returnToTown, townTable } from './support/town';

/** Matches a coins list that holds this many gold pieces. The coin icon adds a letter to the text. */
function gold(gp: number): RegExp {
  return new RegExp(`(^|\\D)${gp}\\s*gp \\(gold\\)`);
}

/** The places of Hollin Ferry, by what the party does there. */
const PLACE = {
  outfitter: "Ostler's store",
  temple: 'The temple of the Lantern',
  treasure: 'Widow Marl, gem buyer',
} as const;
const VERB = {
  [PLACE.outfitter]: 'Buy',
  [PLACE.temple]: 'Heal',
  [PLACE.treasure]: 'Sell',
} as const;

/** An adventure whose town has named people for hire: Hild, Bree, Sela, and Garrick. */
const TOLL_HOUSE = resolve(REPO_ROOT, 'apps/server/test/fixtures/toll-house.adventure.json');

/** Table settings that turn on the hunger rule, which is off by default. */
const HUNGER_ON = { ruleset: { deprivation_penalties: true } };

/** Opens a place from its card on the town square. The page's heading is the card's name. */
async function visit(page: Page, name: keyof typeof VERB): Promise<void> {
  await page.getByRole('button', { name: `${VERB[name]} at ${name}` }).click();
  await expect(page.getByRole('heading', { name, exact: true, level: 2 })).toBeFocused();
}

/** Opens the rest card with its key. Its button has the focus. */
async function openRest(page: Page): Promise<void> {
  await page.getByRole('heading', { name: 'Town services' }).waitFor();
  await page.keyboard.press('Shift+R');
  await expect(restCard(page).getByRole('button', { name: 'Rest' })).toBeFocused();
}

/** Opens the page for hiring and paying retainers from the town square, whose place is the Smoked Eel in Hollin Ferry. */
async function visitRetainers(page: Page, name = 'The Smoked Eel', at = name): Promise<void> {
  await page.getByRole('button', { name: `Hire at ${at}` }).click();
  await expect(page.getByRole('heading', { name, level: 2 })).toBeFocused();
}

/** The button in the bar under the stage that sets out. */
function setOutButton(page: Page) {
  return partyActions(page).getByRole('button', { name: 'Set out' });
}

/** The story beside the stage. */
function story(page: Page) {
  return page.getByRole('region', { name: 'Story' });
}

/** The notice on the town square that the party can't move. */
function overloaded(page: Page) {
  return stage(page).getByRole('status').filter({ hasText: "The party can't move" });
}

/** The stage, which holds the town square or the page of a place in town. */
function stage(page: Page) {
  return page.getByRole('main');
}

/** Expects a member's coins on the Inventory tab of their sheet, opened from the marching order. */
async function expectSheetCoins(page: Page, name: string, gp: number): Promise<void> {
  await marchingRow(page, name).click();
  const sheet = page.getByRole('dialog', { name });
  await sheet.getByRole('tab', { name: 'Inventory' }).click();
  await expect(sheet.getByRole('list', { name: 'Coins' }).first()).toHaveText(gold(gp));
  await sheet.getByRole('button', { name: 'Close' }).first().click();
  await expect(sheet).toHaveCount(0);
}

/** A member's name button in the Party panel's marching order. Its description gives the hit points. */
function marchingRow(page: Page, name: string) {
  return page
    .getByRole('tabpanel', { name: 'Party' })
    .getByRole('list', { name: 'Marching order' })
    .getByRole('button', { name, exact: true });
}

test.describe('town', () => {
  test('players outfit their own members, and a purchase reaches the rest of the table', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    for (const actor of [ruth, sam, alice]) await openTable(actor.page, table.path);

    // Before anyone shops, nobody has a tinder box.
    await expect(alice.page.getByText(/Tinder box\s*:\s*missing/)).toBeVisible();

    await visit(sam.page, PLACE.outfitter);
    const shoppingFor = sam.page.getByRole('group', { name: 'Shopping for' });
    // Sam shops only for the members in his seats.
    await expect(shoppingFor.getByRole('button')).toHaveText([/^Flarg/, /^Tinks/]);
    await shoppingFor.getByRole('button', { name: /^Tinks/ }).click();
    await sam.page.getByRole('button', { name: 'Add Tinder box (flint & steel) to the cart' }).click();
    await sam.page.getByRole('button', { name: 'Add Rope (50’) to the cart' }).click();
    await sam.page.getByRole('button', { name: 'Buy for Tinks' }).click();

    // Tinks paid 4 gp of her 74. Alice and Ruth see it without a reload.
    for (const page of [alice.page, ruth.page]) {
      await expect(page.getByText(/Tinder box\s*:\s*carried/)).toBeVisible();
      await expectSheetCoins(page, 'Tinks', 70);
    }
    await expect(
      story(alice.page).getByText('Tinks buys a 50’ coil of rope and a tinder box.'),
    ).toBeVisible();

    // Alice outfits Clarence. She can't shop for Sam's members.
    await visit(alice.page, PLACE.outfitter);
    await expect(alice.page.getByRole('group', { name: 'Shopping for' }).getByRole('button')).toHaveText([
      /^Clarence/,
    ]);
    await alice.page.getByRole('button', { name: 'Add Rations (standard, 7 days) to the cart' }).click();
    await alice.page.getByRole('button', { name: 'Buy for Clarence' }).click();
    await expectSheetCoins(ruth.page, 'Clarence', 15);
  });

  test('a member gives coins to another from the sheet in town, from the keyboard and on a phone', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    const { page } = sam;
    const purses = async () => {
      const game = await sam.client.getGame(table.table.id);
      return [purseOf(game, 'Flarg') ?? 0, purseOf(game, 'Tinks') ?? 0] as const;
    };
    const [flarg, tinks] = await purses();
    await openTable(page, table.path);
    const sheet = page.getByRole('dialog', { name: /Flarg/ }).first();
    const dialog = page.getByRole('dialog', { name: "Give from Flarg's pack" });
    const openSheet = page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Flarg', exact: true });

    await openSheet.focus();
    await page.keyboard.press('Enter');
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await sheet.getByRole('button', { name: 'Give', exact: true }).focus();
    await page.keyboard.press('Enter');
    await dialog.getByRole('combobox', { name: 'Give to' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('option', { name: 'Tinks' }).press('Enter');
    await dialog.getByRole('spinbutton', { name: /^Gold/ }).fill('2');
    await dialog.getByRole('button', { name: 'Give', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    expect(await purses()).toEqual([flarg - 2, tinks + 2]);
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Open table panels' }).click();
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await openSheet.click();
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await sheet.getByRole('button', { name: 'Give', exact: true }).click();
    await choose(page, dialog.getByRole('combobox', { name: 'Give to' }), 'Tinks');
    await dialog.getByRole('button', { name: 'More gold pieces' }).click();
    await dialog.getByRole('button', { name: 'Give', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await purses()).toEqual([flarg - 3, tinks + 3]);
  });

  test("the whole cart column stays on a referee's phone, beside the rail", async ({ crew }) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const table = await townTable(ruth, await crew.person('Sam'), await crew.person('Alice'));
    const { page } = ruth;
    await openTable(page, table.path);
    await visit(page, PLACE.outfitter);
    const goods = page.getByRole('table', { name: 'Equipment for sale' });
    await goods.getByRole('button', { name: /^Add Torches/ }).press('Enter');
    const more = goods.getByRole('button', { name: 'Add one lot of torches' });
    await expect(more).toBeFocused();
    await expect(more).toBeInViewport({ ratio: 1 });
    /** How far the table reaches past the box that scrolls it. */
    const hidden = () =>
      goods.evaluate(({ parentElement: box }) => (box ? box.scrollWidth - box.clientWidth : -1));
    expect(await hidden()).toBe(0);
  });

  test('a purchase the party can’t afford is unavailable with the reason', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    await openTable(sam.page, table.path);
    await visit(sam.page, PLACE.outfitter);
    // The party has 113 gp and pays together, and plate mail costs 60 gp.
    await sam.page.getByRole('button', { name: 'Add Plate mail to the cart' }).click();
    await sam.page.getByRole('button', { name: /^Add one .*plate mail$/ }).click();
    await expect(sam.page.getByText('The party can pay 113 gp.')).toBeVisible();
    const buy = sam.page.getByRole('button', { name: 'Buy for Flarg' });
    await expect(buy).toBeDisabled();
    await expect(buy).toHaveAccessibleDescription('The party can pay 113 gp.');
    // With the keyboard on it, it looks as off as before: only the focus ring has its whole color.
    await sam.page.keyboard.press('Tab');
    await buy.focus();
    await expect(buy).toHaveCSS('outline-style', 'solid');
    await expect
      .poll(() =>
        buy.evaluate((each) => {
          const { backgroundColor, color, opacity } = getComputedStyle(each);
          const alpha = (value: string) =>
            Number(/[,/] ?([\d.]+)\)$/.exec(value)?.[1] ?? 1) * Number(opacity);
          return [alpha(backgroundColor), alpha(color)].map((each) => Math.round(each * 100));
        }),
      )
      .toEqual([45, 45]);
  });

  test('the temple heals a wounded member, and the party pays the fee', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    await returnToTown(table);
    // The party carries 113 gp. Taking 20 gp from Tinks leaves 93, less than cure serious wounds costs.
    const tinks = (await ruth.client.getGame(table.table.id)).view.party.find((m) => m.name === 'Tinks');
    await send(ruth.client, table.table.id, {
      command_type: 'remove_coins',
      character_id: tinks?.id ?? '',
      coins: { gp: 20 },
    });
    for (const actor of [sam, alice]) await openTable(actor.page, table.path);
    // Every temple purchase Sam's browser sends, in order.
    const purchases: Array<Record<string, unknown>> = [];
    sam.page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.url().endsWith('/game/commands')) return;
      const body = request.postDataJSON() as { command?: Record<string, unknown> } | null;
      if (body?.command?.command_type === 'purchase_healing') purchases.push(body.command);
    });

    await visit(sam.page, PLACE.temple);
    const patients = sam.page.getByRole('group', { name: 'Patient' });
    await expect(patients.getByRole('button', { name: /^Flarg, yours, 7 of 10 hp/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // No cleric level to choose, for anyone.
    await expect(sam.page.getByText(/Cleric level/)).toHaveCount(0);

    // The services keep one order, and the ones that can't help Flarg say why.
    const services = stage(sam.page).getByRole('button', { name: /^Buy / });
    await expect
      .poll(() => services.evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label'))))
      .toEqual([
        'Buy cure light wounds for Flarg',
        'Buy cure paralysis for Flarg',
        'Buy cure serious wounds for Flarg',
        'Buy cure disease for Flarg',
        'Buy neutralize poison for Flarg',
        'Buy remove curse for Flarg',
        'Buy raise dead for Flarg',
      ]);
    await expect(
      sam.page.getByRole('button', { name: 'Buy cure paralysis for Flarg' }),
    ).toHaveAccessibleDescription("Flarg isn't paralysed.");
    // Cure serious wounds would help, but the party can't pay for it.
    await expect(
      sam.page.getByRole('button', { name: 'Buy cure serious wounds for Flarg' }),
    ).toHaveAccessibleDescription('The party can pay 93 gp.');

    // A keyboard user hears why raise dead is unavailable, and pressing it sends nothing.
    const raise = sam.page.getByRole('button', { name: 'Buy raise dead for Flarg' });
    await expect(raise).toHaveAttribute('aria-disabled', 'true');
    await expect(raise).toHaveAccessibleDescription("Flarg isn't dead.");
    // Tab moves through the unavailable services, and the reason shows on focus.
    await sam.page.getByRole('button', { name: 'Buy neutralize poison for Flarg' }).focus();
    await sam.page.keyboard.press('Tab');
    await expect(sam.page.getByRole('tooltip')).toContainText(
      'Flarg has no curse that remove curse can lift.',
    );
    // When raise dead sits below the fold, the browser scrolls to it, and the reason stays open through that scroll.
    await sam.page.keyboard.press('Tab');
    await expect(raise).toBeFocused();
    await expect(sam.page.getByRole('tooltip')).toContainText("Flarg isn't dead.");
    await raise.press('Enter');

    // Cure light wounds costs 20 gp: Flarg's 19 gp and 1 gp from Tinks. The purchase names the cleric level the
    // view gives.
    const before = (await sam.client.getGame(table.table.id)).view;
    const flargId = before.party.find((m) => m.name === 'Flarg')?.id ?? '';
    const level = before.town_healing_caster_levels[flargId]?.cure_light_wounds;
    expect(level).toBeDefined();
    await sam.page.getByRole('button', { name: 'Buy cure light wounds for Flarg' }).click();
    await expect(stage(sam.page).getByText('Cure light wounds for Flarg')).toBeVisible();
    await expect(marchingRow(alice.page, 'Flarg')).toHaveAccessibleDescription(/, (8|9|10) of 10 hit points/);
    // The purchase has settled, so any command the Enter on raise dead sent would be listed before it.
    expect(purchases).toEqual([
      {
        command_type: 'purchase_healing',
        character_id: flargId,
        service: 'cure_light_wounds',
        caster_level: level,
      },
    ]);
    const game = await sam.client.getGame(table.table.id);
    expect(purseOf(game, 'Flarg')).toBe(0);
    expect(purseOf(game, 'Tinks')).toBe(AFTER_DELVE.purses.Tinks - 21);
  });

  test('selling treasure pays each member who carried it', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    await returnToTown(table);
    for (const actor of [sam, alice]) await openTable(actor.page, table.path);

    await visit(sam.page, PLACE.treasure);
    const buyers = stage(sam.page);
    await expect(buyers.getByRole('checkbox', { name: 'Silver altar candlestick' })).toHaveCount(2);
    const sale = buyers.getByRole('complementary', { name: 'Sale' });
    await expect(sale.getByRole('button', { name: 'Sell selected' })).toBeDisabled();

    // Sell Flarg's candlestick alone first, then everything that's left.
    await buyers.getByRole('checkbox', { name: 'Silver altar candlestick' }).first().check();
    await sale.getByRole('button', { name: 'Sell selected' }).click();
    await expectSheetCoins(alice.page, 'Flarg', 79);
    await expect(buyers.getByRole('checkbox', { name: 'Silver altar candlestick' })).toHaveCount(1);
    await sale.getByRole('button', { name: 'Sell everything' }).click();
    await expectSheetCoins(alice.page, 'Tinks', 134);
    await expect(buyers.getByRole('checkbox')).toHaveCount(0);
  });

  test('the party rests, the clock moves for everyone, and the caller sets out', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    await returnToTown(table);
    for (const actor of [ruth, sam, alice]) await openTable(actor.page, table.path);
    const clock = (page: Page) => page.getByRole('banner').getByText(/^Day \d+, \d\d:\d\d$/);
    const before = await clock(alice.page).textContent();

    await openRest(sam.page);
    await restCard(sam.page).getByRole('radio', { name: 'Days' }).click();
    await restCard(sam.page).getByRole('button', { name: 'Rest' }).click();
    await expect(clock(alice.page)).not.toHaveText(before ?? '');
    // A full day of rest heals Flarg's wounds a little.
    await expect(marchingRow(alice.page, 'Flarg')).toHaveAccessibleDescription(/, (8|9|10) of 10 hit points/);
    await expect(story(alice.page).getByText(/^The party rests until Day 2, /)).toBeVisible();

    // The card goes with the rest, and focus goes to the bar's button.
    await expect(restCard(sam.page)).toHaveCount(0);
    await expect(partyActions(sam.page).getByRole('button', { name: 'Rest' })).toBeFocused();

    // Only the caller sets out.
    await expect(setOutButton(alice.page)).toBeDisabled();
    await setOutButton(sam.page).click();
    const destination = sam.page.getByRole('dialog').or(sam.page.getByRole('menu'));
    if (await destination.count()) {
      await destination
        .getByRole('button', { name: /Set out|priory/i })
        .or(destination.getByRole('menuitem', { name: /priory/i }))
        .first()
        .click();
    }
    for (const page of [ruth.page, sam.page, alice.page]) {
      await expect(page.getByRole('banner').getByText('Exploring')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('application', { name: /^Dungeon map/ })).toBeVisible();
    }
    // The day's rest reads in a few lines: one for the food, none for members who regain nothing (R-505).
    await openStory(alice.page);
    await expect(alice.page.getByRole('region', { name: 'Story' })).toBeVisible();
    const lines = (await readFeedLines(alice.page)).join('\n');
    expect(lines).toContain('The party eats and drinks.');
    expect(lines).not.toContain('regains no hit points');
    expect(lines).not.toContain("eats the day's food");
  });

  test('a party too loaded to move lightens its purses, and the notice goes as each member can move', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    const id = table.table.id;
    const read = async (name: string) =>
      (await ruth.client.getGame(id)).view.party.find((member) => member.name === name);
    const flarg = (await read('Flarg'))?.id ?? '';
    const tinks = (await read('Tinks'))?.id ?? '';
    const clarence = (await read('Clarence'))?.id ?? '';

    // The maintainer's haul. Flarg's coins fold into far fewer coins. Tinks's platinum can't fold any further.
    await send(ruth.client, id, {
      command_type: 'grant_coins',
      character_id: flarg,
      coins: { gp: 1903, sp: 887 },
    });
    await send(ruth.client, id, { command_type: 'remove_coins', character_id: tinks, coins: { gp: 74 } });
    await send(ruth.client, id, { command_type: 'grant_coins', character_id: tinks, coins: { pp: 2014 } });
    expect((await read('Flarg'))?.movement_rate_feet).toBe(0);
    expect((await read('Tinks'))?.movement_rate_feet).toBe(0);
    for (const actor of [ruth, sam, alice]) await openTable(actor.page, table.path);

    const row = (page: Page, name: string) =>
      overloaded(page).getByRole('listitem').filter({ hasText: name });
    const partyPanel = (page: Page) => page.getByRole('tabpanel', { name: 'Party' });

    // The notice says who can't move and by how much, and every viewer sees the party's state.
    for (const actor of [ruth, sam, alice]) {
      await expect(overloaded(actor.page)).toBeVisible();
      await expect(row(actor.page, 'Flarg')).toContainText('2,809 of 1,600 coins');
      await expect(row(actor.page, 'Tinks')).toContainText(/of 1,600 coins/);
      await expect(partyPanel(actor.page).getByText("Can't move", { exact: true })).toHaveCount(1);
      await expect(partyPanel(actor.page).getByRole('button', { name: 'Flarg is overloaded' })).toBeVisible();
      await expect(partyPanel(actor.page).getByRole('button', { name: 'Tinks is overloaded' })).toBeVisible();
    }
    // Only the players in the seats, and the referee, can lighten a purse.
    await expect(
      row(sam.page, 'Flarg').getByRole('button', { name: 'Lighten purse for Flarg' }),
    ).toBeVisible();
    await expect(
      row(ruth.page, 'Tinks').getByRole('button', { name: 'Lighten purse for Tinks' }),
    ).toBeVisible();
    await expect(alice.page.getByRole('button', { name: /^Lighten / })).toHaveCount(0);
    await screenshot(sam.page, 'town-overload-notice');

    // The party can't set out until everyone can move, and the button says why.
    const setOut = setOutButton(sam.page);
    await expect(setOut).toBeDisabled();
    await expect(setOut).toHaveAccessibleDescription(/too much to move/);

    // While both rows offer Lighten purse, the hint says "also".
    await expect(
      overloaded(sam.page).getByText('You can also give coins or gear to a member who can carry more.'),
    ).toBeVisible();

    // One action lightens Flarg's whole purse, and his row goes. Focus moves to the next row's button.
    await row(sam.page, 'Flarg').getByRole('button', { name: 'Lighten purse for Flarg' }).press('Enter');
    for (const actor of [ruth, sam, alice]) {
      await expect(row(actor.page, 'Flarg')).toHaveCount(0);
      await expect(partyPanel(actor.page).getByRole('button', { name: 'Flarg is overloaded' })).toHaveCount(
        0,
      );
    }
    await expect(
      row(sam.page, 'Tinks').getByRole('button', { name: 'Lighten purse for Tinks' }),
    ).toBeFocused();
    const lightened = await read('Flarg');
    expect(lightened?.movement_rate_feet).toBeGreaterThan(0);
    expect(lightened?.encumbrance?.carried_coins).toBeLessThanOrEqual(
      lightened?.encumbrance?.max_load_coins ?? 0,
    );
    // The feed tells the table.
    await expect(
      story(alice.page).getByText(/^Flarg exchanges 1,922 gold pieces and 887 silver pieces for /),
    ).toBeVisible();

    // Exchange can't lighten Tinks's platinum. The notice says so and sends the player to the inventory, and the
    // button that took the focus keeps it.
    await row(sam.page, 'Tinks').getByRole('button', { name: 'Lighten purse for Tinks' }).press('Enter');
    await expect(
      row(sam.page, 'Tinks').getByText("Tinks's coins are already the fewest they can be."),
    ).toBeVisible();
    await expect(row(sam.page, 'Tinks').getByRole('button', { name: 'Lighten purse for Tinks' })).toHaveCount(
      0,
    );
    await expect(
      row(sam.page, 'Tinks').getByRole('button', { name: 'Open inventory for Tinks' }),
    ).toBeFocused();
    // No row offers Lighten purse now, so the hint stops saying "also".
    await expect(
      overloaded(sam.page).getByText('Give coins or gear to a member who can carry more.', { exact: true }),
    ).toBeVisible();
    await row(sam.page, 'Tinks').getByRole('button', { name: 'Open inventory for Tinks' }).click();
    const sheet = sam.page.getByRole('dialog', { name: 'Tinks' });
    await expect(sheet.getByRole('tab', { name: 'Inventory' })).toHaveAttribute('aria-selected', 'true');
    const load = sheet.getByRole('region', { name: 'Encumbrance' });
    await expect(load.getByText(/^Treasure: [\d,]+ of 1,600 coins$/)).toBeVisible();
    await expect(load.getByText('Overloaded', { exact: true })).toBeVisible();
    await expect(load.getByRole('progressbar', { name: 'Encumbrance' })).toBeVisible();
    await screenshot(sam.page, 'town-overloaded-sheet');
    await sheet.getByRole('tab', { name: 'Sheet' }).click();
    await expect(sheet.getByText('Overloaded', { exact: true })).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).click();

    // Giving coins to a member who can carry more frees Tinks. The notice goes with the last overloaded member.
    await send(sam.client, id, {
      command_type: 'give_items',
      character_id: tinks,
      recipient_id: clarence,
      item_ids: [],
      coins: { pp: 1500 },
    });
    expect((await read('Tinks'))?.movement_rate_feet).toBeGreaterThan(0);
    for (const actor of [ruth, sam, alice]) {
      await expect(overloaded(actor.page)).toHaveCount(0);
      await expect(partyPanel(actor.page).getByText("Can't move", { exact: true })).toHaveCount(0);
    }
    await expect(setOut).toBeEnabled();
  });

  // The notice's button goes when Tinks can move again, and the party panel's row for Tinks isn't showing: at
  // 390 px it sits in the closed table panels drawer, and at 1440 px the dock shows the journal. Focus goes to the stage.
  for (const width of [390, 1440]) {
    test(`at ${width} px, focus goes to the stage when the sheet closes and neither its opener nor the row shows`, async ({
      crew,
    }) => {
      const ruth = await crew.person('Ruth');
      const sam = await crew.person('Sam', { viewport: { width, height: 844 } });
      const alice = await crew.person('Alice');
      const table = await townTable(ruth, sam, alice);
      const id = table.table.id;
      const tinks =
        (await ruth.client.getGame(id)).view.party.find((member) => member.name === 'Tinks')?.id ?? '';
      await send(ruth.client, id, { command_type: 'remove_coins', character_id: tinks, coins: { gp: 74 } });
      await send(ruth.client, id, { command_type: 'grant_coins', character_id: tinks, coins: { pp: 2014 } });
      await openTable(sam.page, table.path);
      if (width >= 1100)
        await sam.page
          .getByRole('tablist', { name: 'Table panels' })
          .getByRole('tab', { name: 'Journal' })
          .click();
      const row = overloaded(sam.page).getByRole('listitem').filter({ hasText: 'Tinks' });
      await row.getByRole('button', { name: 'Lighten purse for Tinks' }).click();
      const opener = row.getByRole('button', { name: 'Open inventory for Tinks' });
      await opener.click();
      const sheet = sam.page.getByRole('dialog', { name: 'Tinks' });
      await expect(sheet).toBeVisible();
      await send(ruth.client, id, { command_type: 'remove_coins', character_id: tinks, coins: { pp: 2014 } });
      await expect(opener).toHaveCount(0);
      await sam.page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expect(sam.page.getByRole('main')).toBeFocused();
    });
  }

  test('in the dungeon, the refusal to move names the member who carries too much', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    const id = table.table.id;
    const tinks =
      (await ruth.client.getGame(id)).view.party.find((member) => member.name === 'Tinks')?.id ?? '';
    // Since osrlib 2.20.0 a party that can't walk can't leave town, so the referee loads Tinks in the dungeon.
    await send(sam.client, id, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await send(ruth.client, id, { command_type: 'remove_coins', character_id: tinks, coins: { gp: 74 } });
    await send(ruth.client, id, { command_type: 'grant_coins', character_id: tinks, coins: { pp: 2014 } });
    await openTable(sam.page, table.path);

    const party = sam.page.getByRole('tabpanel', { name: 'Party' });
    await expect(party.getByText("Can't move", { exact: true })).toBeVisible();
    await expect(party.getByRole('button', { name: 'Tinks is overloaded' })).toBeVisible();
    await expect(party.getByRole('button', { name: 'Flarg is overloaded' })).toHaveCount(0);

    // On a phone the room card covers the map above the party. The refusal is the only place that says why the
    // party doesn't move, so it must show in full, below the party, with the card open.
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await openScene(sam.page);
    const map = sam.page.getByRole('application', { name: /^Dungeon map/ });
    await map.focus();
    await sam.page.keyboard.press('ArrowUp');
    const refusal = sam.page.getByText('Tinks is carrying too much to move.').first();
    await expect(refusal).toBeVisible();
    // The note sits clear of the card, so nothing covers it.
    const note = await refusal.boundingBox();
    const card = await scenePanel(sam.page).boundingBox();
    expect(note).not.toBeNull();
    expect(card).not.toBeNull();
    expect((note?.y ?? 0) >= (card?.y ?? 0) + (card?.height ?? 0)).toBe(true);
  });

  test('the sheet shows the load against the limit under each encumbrance rule', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const party = [{ owner: sam, name: 'Flarg', classId: 'fighter' as const }];

    // Detailed encumbrance counts gear too, and the view lists the bands that set the rate.
    const detailed = await setupTable({
      name: 'Detailed load',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.bell,
      settings: { ruleset: { encumbrance: 'detailed' } },
      party,
    });
    const load = (await ruth.client.getGame(detailed.table.id)).view.party[0]?.encumbrance;
    expect(load?.mode).toBe('detailed');
    await openTable(sam.page, detailed.path);
    await sam.page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Flarg' })
      .click();
    const sheet = sam.page.getByRole('dialog', { name: /Flarg/ });
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    const section = sheet.getByRole('region', { name: 'Encumbrance' });
    await expect(section.getByText(/^Gear and treasure: [\d,]+ of 1,600 coins$/)).toBeVisible();
    await section.getByRole('button', { name: 'Movement by load' }).click();
    const rows = section.getByRole('listitem');
    await expect(rows).toHaveCount(load?.movement_bands.length ?? -1);
    // One row is current: the first band whose limit holds what Flarg carries.
    const current = (load?.movement_bands ?? []).find(
      (band) => band.up_to_coins >= (load?.carried_coins ?? 0),
    );
    await expect(section.locator('[aria-current="true"]')).toHaveCount(1);
    await expect(section.locator('[aria-current="true"]')).toContainText(
      `Up to ${current?.up_to_coins.toLocaleString('en-US')} coins`,
    );

    // With encumbrance off, nothing is weighed and the sheet shows no limit.
    const off = await setupTable({
      name: 'No load',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.bell,
      settings: { ruleset: { encumbrance: 'none' } },
      party,
    });
    await openTable(sam.page, off.path);
    await sam.page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Flarg' })
      .click();
    const bare = sam.page.getByRole('dialog', { name: /Flarg/ });
    await bare.getByRole('tab', { name: 'Inventory' }).click();
    await expect(bare.getByRole('tabpanel', { name: 'Inventory' })).toBeVisible();
    await expect(bare.getByRole('region', { name: 'Encumbrance' })).toHaveCount(0);
    await expect(bare.getByText(/ of 1,600 coins/)).toHaveCount(0);
  });

  test('the exchange dialog offers the exact amount after an inexact refusal', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    const id = table.table.id;
    const read = async (name: string) =>
      (await ruth.client.getGame(id)).view.party.find((member) => member.name === name);
    for (const actor of [sam, alice]) await openTable(actor.page, table.path);
    const flarg = await read('Flarg');
    const before = (flarg?.inventory as { purse: { pp: number; gp: number } }).purse;

    // The outfitter's cart offers the exchange for the member being shopped for, and only for a member in the
    // viewer's seats.
    await visit(alice.page, PLACE.outfitter);
    await expect(stage(alice.page).getByRole('button', { name: "Exchange Clarence's coins" })).toBeVisible();
    await expect(stage(alice.page).getByRole('button', { name: "Exchange Flarg's coins" })).toHaveCount(0);
    await visit(sam.page, PLACE.outfitter);
    await stage(sam.page).getByRole('button', { name: "Exchange Flarg's coins" }).click();
    const dialog = sam.page.getByRole('dialog', { name: "Exchange Flarg's coins" });
    // The dialog starts with the whole purse chosen. 19 gp is the purse's only coin, so choose 13 of it.
    await expect(dialog.getByRole('spinbutton', { name: /^Gold \(19\)/ })).toHaveValue('19');
    await dialog.getByRole('spinbutton', { name: /^Gold \(19\)/ }).fill('13');
    await choose(sam.page, dialog.getByRole('combobox', { name: 'Into' }), 'Platinum');
    await dialog.getByRole('button', { name: 'Exchange', exact: true }).click();
    await expect(
      dialog.getByText("13 gp doesn't make a whole number of platinum pieces. 10 gp does."),
    ).toBeVisible();
    await screenshot(sam.page, 'town-exchange-refusal');
    await dialog.getByRole('button', { name: 'Exchange 10 gp' }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(async () => ((await read('Flarg'))?.inventory as { purse: { pp: number; gp: number } }).purse)
      .toMatchObject({ pp: before.pp + 2, gp: before.gp - 10 });
    // Nobody reads an ID in the dialog or the feed (the crew's feed scan checks the rest).
    await expect(sam.page.getByText(/character-\d+/)).toHaveCount(0);
  });

  test('a caster’s button under Spells and gear opens the sheet at its Spells tab', async ({ crew }) => {
    // Mazpar is a magic-user with Sleep in her spell book. Clarence is a first-level cleric: bxapi lists spell
    // levels for him with no slots yet, so he has no spells to open. Flarg casts nothing.
    const staged = await stagedTable(crew, 'town');
    const { page } = staged.ruth;
    await openTable(page, staged.path);
    await openRest(page);
    await restCard(page).getByRole('button', { name: 'Spells and gear' }).click();
    const rest = page.getByRole('region', { name: 'Spells and gear' });
    await expect(rest.getByRole('button', { name: 'Open sheet for Flarg' })).toBeVisible();
    await expect(rest.getByText('Level 1 Magic-User, 1 in spell book, none memorized')).toBeVisible();
    await expect(rest.getByText('Level 1 Cleric', { exact: true })).toBeVisible();
    await expect(rest.getByRole('button', { name: 'Open sheet for Clarence' })).toBeVisible();
    await rest.getByRole('button', { name: 'Open spells for Mazpar' }).click();
    const sheet = page.getByRole('dialog', { name: 'Mazpar' });
    await expect(sheet.getByRole('tab', { name: 'Spells' })).toHaveAttribute('aria-selected', 'true');
    await expect(sheet.getByRole('tabpanel', { name: 'Spells' })).toContainText('Sleep');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
  });

  test('the top bar shows no water, in town too, until one member carries a waterskin', async ({ crew }) => {
    // Water matters only while the hunger rule is on.
    const staged = await stagedTable(crew, 'town', {}, HUNGER_ON);
    const { ruth, sam, tableId } = staged;
    await openTable(sam.page, staged.path);
    const bar = sam.page.getByRole('banner');
    const noWater = bar.getByText('Water: No water');
    await expect(noWater).toBeVisible();
    await screenshot(sam.page, 'no-water-badge');

    // One waterskin waters the whole party.
    await send(ruth.client, tableId, {
      command_type: 'grant_item',
      character_id: 'character-0001',
      item_id: 'waterskin',
    });
    await expect(bar.getByText(/^Water: /)).toHaveCount(0);
  });

  test('with the hunger rule off, food shows the days in the neutral tone and water shows nothing', async ({
    crew,
  }) => {
    const staged = await stagedTable(crew, 'town');
    const { ruth, sam, tableId } = staged;
    await send(ruth.client, tableId, {
      command_type: 'grant_item',
      character_id: 'character-0001',
      item_id: 'rations_standard',
    });
    const supplies = (await sam.client.getGame(tableId)).view.supplies;
    await openTable(sam.page, staged.path);
    const bar = sam.page.getByRole('banner');
    const days = supplies?.food_days ?? -1;
    const food = bar.getByText(`Food left: ${days} ${days === 1 ? 'day' : 'days'}`);
    await expect(food).toBeVisible();
    await food.hover();
    // Rations too few for a full day shared out read as too few for everyone to eat. A count of days says it all.
    if (days === 0)
      await expect(sam.page.getByRole('tooltip')).toHaveText(
        'The party carries too few rations for everyone to eat on the first day out of town.',
      );
    else await expect(sam.page.getByRole('tooltip')).toHaveCount(0);
    await expect(bar.getByText(/^Water: /)).toHaveCount(0);
    // The checklist keeps its rations row and has no waterskin row.
    await expect(stage(sam.page).getByText('Flarg carries rations.')).toBeVisible();
    await expect(stage(sam.page).getByText('Waterskin')).toHaveCount(0);
  });

  test('with the hunger rule on, the checklist and the leave dialog follow what the party carries together', async ({
    crew,
  }) => {
    const staged = await stagedTable(crew, 'town', {}, HUNGER_ON);
    const { ruth, sam, tableId } = staged;
    const grant = async (item_id: string) =>
      send(ruth.client, tableId, { command_type: 'grant_item', character_id: 'character-0001', item_id });
    // A grant puts one ration in Flarg's pack, too few for the four members to eat on the first day out.
    await grant('rations_standard');
    await openTable(sam.page, staged.path);
    const checklist = stage(sam.page);
    const hungry = 'Tinks, Clarence, and Mazpar go hungry on the first day out of town.';
    await expect(checklist.getByText(/Rations\s*:\s*too few/)).toBeVisible();
    await expect(checklist.getByText(hungry)).toBeVisible();
    await expect(checklist.getByText(/Waterskin\s*:\s*missing/)).toBeVisible();
    await expect(checklist.getByText('Everyone goes thirsty on the first day out of town.')).toBeVisible();
    const food = sam.page.getByRole('banner').getByText('Food left: Short');
    await food.hover();
    await expect(sam.page.getByRole('tooltip')).toHaveText(hungry);
    await sam.page.mouse.move(0, 0);

    await setOutButton(sam.page).click();
    const leave = sam.page.getByRole('dialog', { name: /^Set out for/ });
    await expect(leave.getByText(hungry)).toBeVisible();
    await expect(leave.getByText('Everyone goes thirsty on the first day out of town.')).toBeVisible();
    await leave.getByRole('button', { name: `Go to ${PLACE.outfitter}` }).click();
    await expect(sam.page.getByRole('heading', { name: PLACE.outfitter, level: 2 })).toBeFocused();

    // Four rations feed everyone for a day, and Flarg's waterskin waters the party.
    for (let i = 0; i < 3; i += 1) await grant('rations_standard');
    await grant('waterskin');
    await sam.page.getByRole('button', { name: 'Back to the town square' }).click();
    await expect(checklist.getByText("The party's rations last 1 day.")).toBeVisible();
    await expect(checklist.getByText(/Waterskin\s*:\s*carried/)).toBeVisible();
    await expect(checklist.getByText('Flarg carries a waterskin.')).toBeVisible();
  });

  test('a party back from the dungeon lands on the square, whatever page it left from', async ({ crew }) => {
    const staged = await stagedTable(crew, 'town');
    const { sam, tableId } = staged;
    await openTable(sam.page, staged.path);
    await visit(sam.page, PLACE.outfitter);
    await send(sam.client, tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    await expect(sam.page.getByRole('application', { name: /^Dungeon map/ })).toBeVisible();
    await send(sam.client, tableId, { command_type: 'travel_to_town' });
    await expect(stage(sam.page).getByRole('heading', { name: 'Town services' })).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Back to the town square' })).toHaveCount(0);
  });

  test('the party hires someone, owes them a share of the treasure, settles up, and dismisses them', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const table = await townTable(ruth, sam, alice);
    const id = table.table.id;
    // Under this seed, Bram Stott turns Flarg down after the first or the second search and takes the offer after the third.
    for (let search = 0; search < 2; search += 1)
      await send(sam.client, id, { command_type: 'seek_retainers' });
    for (const actor of [sam, alice]) await openTable(actor.page, table.path);

    // Alice isn't the caller, so she can't spend the party's day on a search.
    await visitRetainers(sam.page);
    await visitRetainers(alice.page);
    await expect(alice.page.getByRole('button', { name: 'Look for retainers' })).toBeDisabled();
    await sam.page.getByRole('button', { name: 'Look for retainers' }).click();
    const people = sam.page.getByRole('list', { name: 'For hire' }).getByRole('listitem');
    await expect(people.first()).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Look for retainers' })).toBeFocused();

    // A generous offer from Flarg, from the keyboard.
    const { view } = await sam.client.getGame(id);
    const applicant = view.town_applicants.find((person) => person.name === 'Bram Stott');
    if (applicant === undefined) throw new Error("Bram Stott isn't for hire.");
    const { name } = applicant;
    await people
      .filter({ hasText: name })
      .getByRole('button', { name: `Make an offer to ${name}` })
      .press('Enter');
    const offer = sam.page.getByRole('dialog', { name: 'Make an offer' });
    await expect(offer.getByRole('button', { name: /^Flarg/ })).toBeFocused();
    await offer.getByRole('radio', { name: '2 gp a day' }).check();
    await offer.getByRole('radio', { name: 'Full share' }).check();
    await offer.getByRole('button', { name: 'Make offer' }).press('Enter');
    const hired = sam.page.getByRole('dialog', { name: 'Hired' });
    await expect(hired.getByRole('heading', { name: `${name} joins the party` })).toBeFocused();
    await hired.getByRole('button', { name: 'Done' }).click();
    // Everyone sees who works for whom, and only Flarg's player can dismiss them.
    await expect(alice.page.getByText(`${applicant.class_name} 1, 2 gp a day, full share`)).toBeVisible();
    await expect(alice.page.getByRole('button', { name: `Dismiss ${name}` })).toHaveCount(0);

    // The party comes back with the chapel's candlesticks, and owes the retainer a share of what they're worth.
    await returnToTown(table);
    await expect(sam.page.getByText('Settle up before you leave town')).toBeVisible();
    const setOut = setOutButton(sam.page);
    await expect(setOut).toHaveAccessibleDescription(`The party hasn't settled up with ${name}.`);
    await sam.page.getByRole('button', { name: 'Settle up' }).click();
    const bonus = () => sam.page.getByRole('checkbox', { name: new RegExp(`^Bonus of .+ for ${name}$`) });
    await bonus().check();
    await sam.page.getByRole('button', { name: 'Sell treasure first' }).click();
    await sam.page.getByRole('button', { name: 'Sell everything' }).click();
    await expect(sam.page.getByRole('checkbox')).toHaveCount(0);
    await sam.page.getByRole('button', { name: 'Back to retainers' }).click();
    await expect(sam.page.getByRole('heading', { name: 'Settle up' })).toBeFocused();
    await expect(bonus()).toBeChecked();

    // Alice sees what the party owes and who can pay it.
    await alice.page.getByRole('button', { name: 'View retainers' }).click();
    await expect(alice.page.getByText('Sam is the caller.').filter({ visible: true })).toHaveCount(1);
    await expect(alice.page.getByRole('button', { name: /^Pay / })).toHaveCount(0);

    await sam.page.getByRole('button', { name: /^Pay \d+ gp/ }).click();
    await expect(sam.page.getByRole('heading', { name: 'Settled up' })).toBeFocused();
    await expect(alice.page.getByRole('heading', { name: 'Settle up' })).toHaveCount(0);
    await sam.page.getByRole('button', { name: 'Close the receipt' }).click();

    await sam.page.getByRole('button', { name: `Dismiss ${name}` }).click();
    const dismiss = sam.page.getByRole('alertdialog', { name: `Dismiss ${name}?` });
    await expect(dismiss.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dismiss.getByRole('button', { name: 'Dismiss' }).click();
    await expect(marchingRow(alice.page, name)).toHaveCount(0);
    await sam.page.getByRole('button', { name: 'Back to the town square' }).click();
    await expect(setOut).toBeEnabled();
  });

  test('a poor offer can offend someone, and a character who is turned down can leave it to another', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const table = await setupTable({
      name: 'Bridge End',
      referee: ruth,
      players: [sam],
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Tinks', classId: 'thief' },
      ],
      start: false,
    });
    const id = table.table.id;
    const document = JSON.parse(readFileSync(TOLL_HOUSE, 'utf8')) as AdventureDocument;
    const { id: adventure } = await ruth.client.uploadAdventure(id, document);
    await ruth.client.startGame(id, { adventure_id: adventure, seed: 1981 });
    await send(sam.client, id, { command_type: 'seek_retainers' });
    await openTable(sam.page, table.path);
    await visitRetainers(sam.page, 'Hiring hall', 'the hiring hall');

    const poorOffer = async (name: string) => {
      await sam.page.getByRole('button', { name: `Make an offer to ${name}` }).click();
      const offer = sam.page.getByRole('dialog', { name: 'Make an offer' });
      await offer.getByRole('radio', { name: 'Another share' }).check();
      await offer.getByRole('spinbutton', { name: 'Percentage of a full share' }).fill('10');
      await offer.getByRole('button', { name: 'Make offer' }).click();
    };
    const people = sam.page.getByRole('list', { name: 'For hire' }).getByRole('listitem');

    // Under this seed, Garrick takes offence and leaves, and Hild turns Flarg down.
    await poorOffer('Garrick');
    const offended = sam.page.getByRole('dialog', { name: 'Offended' });
    await expect(offended).toContainText('People in Bridge End are now less willing to work for the party.');
    await offended.getByRole('button', { name: 'Done' }).click();
    await expect(people.filter({ hasText: 'Garrick' })).toHaveCount(0);
    await expect(
      sam.page.getByText('People in Bridge End are less willing to work for the party.'),
    ).toBeVisible();

    await poorOffer('Hild');
    const refused = sam.page.getByRole('dialog', { name: 'Refused' });
    await expect(refused.getByText("They won't consider another offer from Flarg.")).toBeVisible();
    await refused.getByRole('button', { name: 'Offer as Tinks' }).click();
    const again = sam.page.getByRole('dialog', { name: 'Make an offer' });
    await expect(again.getByRole('button', { name: /^Tinks/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(again.getByRole('button', { name: /^Flarg/ })).toHaveAccessibleDescription(
      'Hild already turned Flarg down.',
    );
    await sam.page.keyboard.press('Escape');
    await expect(people.filter({ hasText: 'Hild' })).toContainText('Refused Flarg');
  });
});
