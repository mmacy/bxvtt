/**
 * A battle on a grid with individual initiative, where each combatant takes a whole turn in the order the dice set: the
 * order strip shows everyone on up to three lines and keeps its height while a round goes on, and a turn that comes back
 * after a delay, a turn after a move, and a click on a body do what the screen says.
 */
import type { Locator, Page } from '@playwright/test';
import { meetGoblinsUpTheCorridor } from './support/combat';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import { screenshot } from './support/referee';
import { ADVENTURES, enterDungeon, openTable, placeParty, send, setupTable } from './support/table';

test.describe.configure({ mode: 'parallel' });

const NAMES = ['Flarg', 'Tinks', 'Clarence', 'Mazpar'] as const;

/** A table with a referee, where Sam plays a party of four in the corridor of the priory. Each name ends in the title. */
async function corridorTable(crew: Crew, seed: number, title = '') {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    name: 'Turn night',
    referee: ruth,
    players: [sam],
    party: [
      {
        owner: sam,
        name: `Flarg${title}`,
        classId: 'fighter',
        buy: ['leather', 'sword', 'torch', 'tinder_box'],
        equip: ['leather', 'sword'],
      },
      { owner: sam, name: `Tinks${title}`, classId: 'thief' },
      { owner: sam, name: `Clarence${title}`, classId: 'cleric' },
      { owner: sam, name: `Mazpar${title}`, classId: 'magic_user' },
    ],
    adventure: ADVENTURES.bell,
    seed,
    settings: { ruleset: { combat_mode: 'tactical' as const, individual_initiative: true } },
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  const game = await sam.client.getGame(tableId);
  const memberId = (name: string) => game.seats.find((seat) => seat.name === name)?.member_id ?? '';
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: memberId(`Flarg${title}`),
    item_id: 'torch',
    until_lit: true,
  });
  return { ruth, sam, tableId, path: setup.path, memberId };
}

type TurnTable = Awaited<ReturnType<typeof corridorTable>>;

/** The referee brings in goblins up the corridor, and Sam starts the battle and its first round. */
async function startRound(table: TurnTable, goblins: number) {
  const { ruth, sam, tableId, path } = table;
  if (goblins === 2) await meetGoblinsUpTheCorridor({ ruth, tableId });
  else {
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
    await send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: goblins,
      distance_feet: 60,
    });
  }
  await openTable(sam.page, path);
  const mode = (await sam.client.getGame(tableId)).mode;
  if (mode === 'encounter')
    await sam.page
      .getByRole('region', { name: 'Encounter' })
      .getByRole('button', { name: /^Fight/ })
      .click();
  await sam.page.getByRole('button', { name: 'Start round 1' }).click();
  await expect(order(sam.page)).toBeVisible({ timeout: 20_000 });
}

const order = (page: Page) => page.getByRole('list', { name: 'Turn order, round 1' });
const place = (page: Page, name: string) =>
  order(page).getByRole('listitem', { name: new RegExp(`^${name},`) });

/** The member of Sam's whose turn it is, once nothing plays on the board. */
async function whoActs(sam: Actor): Promise<string> {
  await expect(sam.page.getByRole('button', { name: /^End .+'s turn$/ })).toBeEnabled({ timeout: 30_000 });
  const label = await sam.page.getByRole('button', { name: /^End .+'s turn$/ }).innerText();
  return /^End (.+)'s turn/.exec(label)?.[1] ?? '';
}

/** The strip's height, how many lines its places take, and how many places show whole inside it. */
const stripOf = (page: Page) =>
  order(page).evaluate((list) => {
    const box = (list.parentElement as HTMLElement).getBoundingClientRect();
    const places = Array.from(list.children, (entry) => entry.getBoundingClientRect());
    const shown = places.filter(
      (at) =>
        at.top >= box.top - 1 &&
        at.bottom <= box.bottom + 1 &&
        at.left >= box.left - 1 &&
        at.right <= box.right + 1,
    );
    return {
      height: box.height,
      lines: new Set(places.map((at) => Math.round(at.top))).size,
      places: places.length,
      shown: shown.length,
    };
  });

/**
 * Whether the first name in a strip of one line starts as far after the label as when nothing has scrolled, and whether
 * that strip has scrolled. The browser scrolls by whole pixels.
 */
const firstOf = (page: Page) =>
  order(page).evaluate((list) => {
    const strip = list.parentElement as HTMLElement;
    const label = (strip.querySelector('[data-strip-label]') as HTMLElement).getBoundingClientRect().right;
    const starts = Array.from(list.children, (entry) => entry.getBoundingClientRect())
      .filter((at) => at.right > label + 12)
      .map((at) => at.left - label);
    return { whole: Math.abs((starts[0] ?? 0) - 12) < 1, scrolled: strip.scrollLeft > 0 };
  });

for (const combatants of [8, 12, 20]) {
  test(`the order strip shows ${combatants} combatants, and stays as high for the whole round`, async ({
    crew,
  }) => {
    const table = await corridorTable(crew, 5);
    const { ruth, sam, tableId, memberId } = table;
    await startRound(table, combatants - NAMES.length);
    const { page } = sam;
    await whoActs(sam);
    const before = await stripOf(page);
    await screenshot(page, `turn-order-${combatants}-1440`);
    expect(before.places).toBe(combatants);
    expect(before.lines).toBeGreaterThan(1);
    if (before.lines <= 3) expect(before.shown).toBe(combatants);
    await expect(order(page).locator('[aria-current="step"]')).toBeInViewport({ ratio: 1 });

    // The compact layout has one line, which scrolls to the acting combatant.
    for (const [width, height] of [
      [1024, 768],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => (await stripOf(page)).lines).toBe(1);
      await expect(order(page).locator('[aria-current="step"]')).toBeInViewport({ ratio: 1 });
      // The first name in view is whole, as far from the label as when nothing has scrolled.
      await expect.poll(async () => (await firstOf(page)).whole).toBe(true);
      await screenshot(page, `turn-order-${combatants}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => (await stripOf(page)).height).toBe(before.height);

    // Two of the party fall, and the board keeps its place.
    const acting = await whoActs(sam);
    const falling = NAMES.filter((name) => name !== acting).slice(0, 2);
    for (const name of falling)
      await send(ruth.client, tableId, {
        command_type: 'damage_member',
        character_id: memberId(name),
        amount: 50,
      });
    await expect.poll(async () => (await stripOf(page)).places).toBe(combatants - falling.length);
    expect((await stripOf(page)).height).toBe(before.height);
    await screenshot(page, `turn-order-${combatants}-fallen`);
  });
}

test('the order strip scrolls beyond three lines, and keeps the acting combatant in view', async ({
  crew,
}) => {
  const table = await corridorTable(crew, 5);
  const { sam, tableId, memberId } = table;
  const { page } = sam;
  // The narrowest screen with the dock beside the board.
  await page.setViewportSize({ width: 1100, height: 800 });
  await startRound(table, 16);
  await whoActs(sam);
  const { height, lines, shown } = await stripOf(page);
  expect(lines).toBeGreaterThan(3);
  expect(shown).toBeLessThan(20);
  await screenshot(page, 'turn-order-20-1100');

  // Each member's turn ends, up to the last member in the order.
  const names = await order(page).getByRole('listitem').allInnerTexts();
  const last = names.filter((name) => (NAMES as readonly string[]).includes(name)).at(-1);
  for (let turn = 0; turn < NAMES.length; turn += 1) {
    const acting = await whoActs(sam);
    const now = order(page).locator('[aria-current="step"]');
    await expect(now).toHaveText(acting);
    await expect(now).toBeInViewport({ ratio: 1 });
    if (acting === last) break;
    await send(sam.client, tableId, { command_type: 'end_tactical_turn', character_id: memberId(acting) });
    await expect(page.getByRole('button', { name: `End ${acting}'s turn` })).toHaveCount(0);
  }
  await screenshot(page, 'turn-order-20-1100-last');
  expect((await stripOf(page)).height).toBe(height);

  // The places reflow as the window changes, and the acting combatant stays in view in both layouts.
  const now = order(page).locator('[aria-current="step"]');
  for (const width of [1440, 1100, 1024, 390, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(now).toHaveText(last ?? '');
    await expect(now).toBeInViewport({ ratio: 1 });
  }

  // The strip measures its height again once the fonts have loaded, which can come after it has scrolled.
  await page.evaluate(() => {
    const late = new Promise((resolve) => setTimeout(resolve, 1500)).then(() => {
      document.body.dataset.fontsLoaded = '';
      return document.fonts;
    });
    Object.defineProperty(document.fonts, 'ready', { configurable: true, get: () => late });
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('body[data-fonts-loaded]')).toHaveCount(0);
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(now).toBeInViewport({ ratio: 1 });
  await expect(page.locator('body[data-fonts-loaded]')).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(now).toBeInViewport({ ratio: 1 });
});

test('on a phone, the strip scrolls to each turn with a whole name after its label', async ({ crew }) => {
  const table = await corridorTable(crew, 5);
  const { sam, tableId, memberId } = table;
  const { page } = sam;
  await page.setViewportSize({ width: 390, height: 844 });
  await startRound(table, 4);
  const names = await order(page).getByRole('listitem').allTextContents();
  const last = names.filter((name) => (NAMES as readonly string[]).includes(name)).at(-1);
  let scrolled = false;
  for (let turn = 0; turn < NAMES.length; turn += 1) {
    const acting = await whoActs(sam);
    await expect(place(page, acting)).toHaveAttribute('aria-current', 'step');
    await expect.poll(async () => (await firstOf(page)).whole).toBe(true);
    await expect(place(page, acting)).toBeInViewport({ ratio: 1 });
    const next = names[names.indexOf(acting) + 1];
    if (next !== undefined) await expect(place(page, next)).toBeInViewport({ ratio: 1 });
    scrolled ||= (await firstOf(page)).scrolled;
    if (acting === last) break;
    await send(sam.client, tableId, { command_type: 'end_tactical_turn', character_id: memberId(acting) });
    await expect(page.getByRole('button', { name: `End ${acting}'s turn` })).toHaveCount(0);
  }
  expect(scrolled).toBe(true);
});

test('on a phone 320 pixels wide, long names are cut short so that the acting name and the next one fit', async ({
  crew,
}) => {
  const table = await corridorTable(crew, 5, ' Underhill of the Drowned Bell');
  const { sam, tableId, memberId } = table;
  const { page } = sam;
  await page.setViewportSize({ width: 320, height: 640 });
  await startRound(table, 4);
  const names = await order(page)
    .locator('[data-name]')
    .evaluateAll((all) => all.map((name) => name.getAttribute('data-name') ?? ''));
  /** Whether a name's place is wholly between the label and the strip's right edge, or its fade while more names follow. */
  const fits = (name: string) =>
    place(page, name).evaluate((entry) => {
      const strip = entry.closest('[data-strip-places]')?.parentElement as HTMLElement;
      const label = strip.querySelector('[data-strip-label]') as HTMLElement;
      const fade = entry.nextElementSibling === null ? 0 : 32;
      const { left, right } = entry.getBoundingClientRect();
      return (
        left >= label.getBoundingClientRect().right && right <= strip.getBoundingClientRect().right - fade + 1
      );
    });
  for (let turn = 0; turn < NAMES.length; turn += 1) {
    const acting = await whoActs(sam);
    // The place keeps the whole name for a screen reader.
    await expect(place(page, acting)).toHaveAccessibleName(`${acting}, acting`);
    const next = names[names.indexOf(acting) + 1];
    await expect.poll(() => fits(acting)).toBe(true);
    if (next !== undefined) await expect.poll(() => fits(next)).toBe(true);
    await expect.poll(async () => (await firstOf(page)).whole).toBe(true);
    await screenshot(page, `turn-order-320-${turn}`);
    if (acting === names.filter((name) => name.includes('Underhill')).at(-1)) break;
    await send(sam.client, tableId, { command_type: 'end_tactical_turn', character_id: memberId(acting) });
    await expect(page.getByRole('button', { name: `End ${acting}'s turn` })).toHaveCount(0);
  }
  // A monster's number is never cut off.
  const numbers = order(page).locator('[data-name^="Goblin"] [data-number]');
  await expect(numbers).toHaveText([/^ ?\d$/, /^ ?\d$/, /^ ?\d$/, /^ ?\d$/]);
  expect(
    await numbers.evaluateAll((all) =>
      all.every((number) => {
        const place = (number.closest('[data-place]') as HTMLElement).getBoundingClientRect();
        return number.getBoundingClientRect().right <= place.right;
      }),
    ),
  ).toBe(true);
});

test('a delayed turn comes back as acting, and a member who has moved can only end their turn', async ({
  crew,
}) => {
  const table = await corridorTable(crew, 5, ' Underhill of the Drowned Bell');
  const { sam, tableId, memberId } = table;
  await startRound(table, 2);
  const { page } = sam;
  const row = (name: string) =>
    page.getByRole('region', { name: 'Party' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
  const delay = page.getByRole('button', { name: /^Act last/ });

  const first = await whoActs(sam);
  // The label is the one place that says where the turn goes, so it stays on a phone too.
  const cutOff = (button: Locator) =>
    button.locator('[data-button-label]').evaluate((label) => {
      const words = document.createRange();
      words.selectNodeContents(label);
      return words.getBoundingClientRect().width - label.getBoundingClientRect().width;
    });
  expect(await cutOff(delay)).toBeLessThan(1);
  await page.setViewportSize({ width: 390, height: 844 });
  // The name is too long for the bar, which hides the label of the button that ends the turn.
  await expect
    .poll(() => cutOff(page.getByRole('button', { name: `End ${first}'s turn` })))
    .toBeGreaterThan(20);
  expect(await cutOff(delay)).toBeLessThan(1);
  await screenshot(page, 'act-last-phone');
  await page.setViewportSize({ width: 1440, height: 900 });
  await delay.click();
  await expect(page.getByText(new RegExp(`${first} follows .+ in the order\\.`))).toBeAttached();
  await expect(row(first)).toHaveAccessibleName(`${first}, delayed`);
  for (let turn = 0; turn < 6; turn += 1) {
    const acting = await whoActs(sam);
    if (acting === first) break;
    await send(sam.client, tableId, { command_type: 'end_tactical_turn', character_id: memberId(acting) });
    await expect(page.getByRole('button', { name: `End ${acting}'s turn` })).toHaveCount(0);
  }
  await expect(row(first)).toHaveAccessibleName(`${first}, acting`);
  await expect(place(page, first)).toHaveAccessibleName(`${first}, acting`);
  await expect(delay).toHaveAttribute('aria-disabled', 'true');
  await expect(delay).toHaveAccessibleDescription(`${first} is already last.`);

  // In the next round, the member who acts first moves one square and has movement left.
  await page.getByRole('button', { name: `End ${first}'s turn` }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText(`${first} won't get to move`);
  await confirm.getByRole('button', { name: 'End turn' }).click();
  await page.getByRole('button', { name: 'Start round 2' }).click({ timeout: 30_000 });
  const mover = await whoActs(sam);
  await expect(delay).toBeEnabled();
  const state = await sam.client.getTactical(tableId);
  const step = state?.turns[memberId(mover)]?.moves.find((move) => !move.ends_move && move.movement_left > 4);
  expect(step).toBeDefined();
  await send(sam.client, tableId, {
    command_type: 'move_combatant',
    character_id: memberId(mover),
    path: [step?.via ?? [0, 0], step?.square ?? [0, 0]],
  });
  await expect(delay).toHaveAttribute('aria-disabled', 'true');
  await expect(delay).toHaveAccessibleDescription(`${mover} has spent movement this turn.`);
});

test('beside the dock, the line above the bar says whom a member follows when the place is below the lines that show', async ({
  crew,
}) => {
  const table = await corridorTable(crew, 5);
  const { sam } = table;
  const { page } = sam;
  await page.setViewportSize({ width: 1100, height: 800 });
  await startRound(table, 16);
  const first = await whoActs(sam);
  await page.getByRole('button', { name: /^Act last/ }).click();
  const follows = page
    .locator('[data-status-line]')
    .getByText(new RegExp(`^${first} follows .+ in the order\\.$`));
  await expect(follows).toBeVisible({ timeout: 30_000 });
  await expect(place(page, first)).not.toBeInViewport({ ratio: 1 });
  await screenshot(page, 'act-last-wrapped');
  await expect(follows).toHaveCount(0, { timeout: 7_000 });
});

test('on a phone, the line above the bar says whom a member follows when the strip has no room for the place', async ({
  crew,
}) => {
  const table = await corridorTable(crew, 5);
  const { sam } = table;
  await startRound(table, 4);
  const { page } = sam;
  const first = await whoActs(sam);
  await page.setViewportSize({ width: 390, height: 844 });
  const sheet = page.getByRole('region', { name: 'Battle' });
  await page.getByRole('button', { name: /^Act last/ }).click();
  const words = new RegExp(`^${first} follows .+ in the order\\.$`);
  const follows = page.locator('[data-status-line]').getByText(words);
  await expect(follows).toBeVisible({ timeout: 30_000 });
  await expect(sheet.getByText(words)).toHaveCount(0);
  await expect(place(page, first)).not.toBeInViewport({ ratio: 1 });
  await expect(follows).toHaveCount(0, { timeout: 7_000 });
});
