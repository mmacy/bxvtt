/**
 * The party panel and the sheets for retainers and companions: a hired normal human takes a class, a player hands a
 * companion over, a referee gives a disguised companion to a player, a retainer deserts, and a player whose character
 * dies goes on as their retainer. Ruth is the referee, Sam plays Wren, and Theo plays Oswin.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { REPO_ROOT, SCREENS_DIR } from './support/env';
import type { Crew } from './support/fixtures';
import { expect, expectNoRawText, test } from './support/fixtures';
import { openTable, send, setupTable } from './support/table';

/** What this spec changes in the Toll House adventure. */
type TollHouse = Record<string, unknown> & {
  kind: string;
  payload: { town: { retainers: { candidates: Array<Record<string, unknown>> } } };
};

const WREN = 'character-0001';
const OSWIN = 'character-0002';

/** The Toll House, with Wat, a normal human, as the only person for hire. */
function tollHouse(): TollHouse {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/toll-house.adventure.json'), 'utf8'),
  ) as TollHouse;
  document.payload.town.retainers.candidates = [
    {
      id: 'wat',
      name: 'Wat',
      class_id: 'normal_human',
      level: 0,
      item_ids: ['club'],
      wage_cp_per_day: null,
      treasure_share_pct: null,
    },
  ];
  return document;
}

/** A game in town where Wren employs Wat. */
async function hired(crew: Crew) {
  // A screen that fades in would fail the contrast check while it's half drawn.
  const still = { reducedMotion: 'reduce' } as const;
  const ruth = await crew.person('Ruth', still);
  const sam = await crew.person('Sam', still);
  const theo = await crew.person('Theo', still);
  const setup = await setupTable({
    referee: ruth,
    players: [sam, theo],
    party: [
      { owner: sam, name: 'Wren', classId: 'fighter' },
      { owner: theo, name: 'Oswin', classId: 'cleric' },
    ],
    start: false,
  });
  const id = setup.table.id;
  const listing = await ruth.client.uploadAdventure(id, tollHouse());
  await ruth.client.startGame(id, { adventure_id: listing.id, seed: 5 });
  await send(ruth.client, id, { command_type: 'grant_coins', character_id: WREN, coins: { gp: 300 } });
  const found = await send(sam.client, id, { command_type: 'seek_retainers' });
  const game = await send(sam.client, id, {
    command_type: 'offer_retainer',
    character_id: WREN,
    applicant_id: found.view.town_applicants.find((person) => person.name === 'Wat')?.id,
    wage_cp_per_day: 200,
    treasure_share_pct: 50,
  });
  const wat = game.view.party.find((member) => member.name === 'Wat')?.id ?? '';
  expect(wat, 'Wat should take the job').not.toBe('');
  return { ruth, sam, theo, id, wat, path: setup.path };
}

const order = (page: Page) => page.getByRole('list', { name: 'Marching order' });
const row = (page: Page, name: string) => order(page).getByRole('listitem').filter({ hasText: name });

async function openSheet(page: Page, name: string) {
  await order(page).getByRole('button', { name, exact: true }).click();
  const sheet = page.getByRole('dialog', { name });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function expectAccessible(page: Page, name: string) {
  await page.screenshot({ path: `${SCREENS_DIR}/party-${name}.png` });
  const violations = await seriousViolations(page, test.info(), `party-${name}`);
  expect(violations, describeViolations(violations).join('\n')).toEqual([]);
}

test('a normal human takes a class, and their player goes on as them when the employer dies', async ({
  crew,
}) => {
  const { ruth, sam, theo, id, wat, path } = await hired(crew);
  for (const { page } of [ruth, sam, theo]) await openTable(page, path);
  await expect(row(sam.page, 'Wat')).toContainText("Wren's retainer");
  await send(ruth.client, id, {
    command_type: 'award_xp',
    character_id: wat,
    amount: 100,
    apply_modifiers: false,
  });

  await test.step('the player chooses magic-user and a first spell with the keyboard', async () => {
    const { page } = sam;
    const marker = page.getByRole('button', { name: 'Choose a class for Wat' });
    await expect(marker).toBeVisible();
    await expect(theo.page.getByRole('button', { name: 'Choose a class for Wat' })).toHaveCount(0);
    await marker.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Choose a class for Wat' });
    await expect(dialog.getByRole('radio').first()).toBeFocused();
    const magicUser = dialog.getByRole('radio', { name: /^Magic-user/i });
    while (!(await magicUser.isChecked())) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('combobox', { name: 'First spell' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('option', { name: 'Sleep' })).toBeVisible();
    await page.keyboard.type('Sleep');
    await page.keyboard.press('Enter');
    await expectAccessible(page, 'choose-class');
    await dialog.getByRole('button', { name: 'Choose magic-user' }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(order(page).getByRole('button', { name: 'Wat', exact: true })).toBeFocused();
    await expect(row(page, 'Wat')).toContainText("Wren's magic-user, level 1");
    for (const actor of [sam, theo])
      await expect(actor.page.getByRole('region', { name: 'Level gained' })).toContainText(
        'Wat becomes a magic-user',
      );
  });

  await test.step('retiring the employer says that the retainer leaves too', async () => {
    const { page } = sam;
    const sheet = await openSheet(page, 'Wren');
    await sheet.getByRole('button', { name: 'Retire' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Retire Wren?' });
    await expect(dialog).toContainText('they return as you first created them. Wat leaves too.');
    await dialog.getByRole('combobox', { name: "Give Wren's belongings to" }).click();
    await expect(page.getByRole('option')).toHaveText(['Oswin', 'No one']);
    await page.keyboard.press('Escape');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  });

  await test.step("the dead employer's sheet offers the retainer", async () => {
    await send(ruth.client, id, { command_type: 'damage_member', character_id: WREN, amount: 200 });
    const { page } = sam;
    const sheet = await openSheet(page, 'Wren');
    await sheet.getByRole('button', { name: 'Play as Wat' }).click();
    const dialog = page.getByRole('dialog', { name: 'Play as Wat?' });
    await expect(dialog).toContainText('They get a full share of experience and treasure.');
    await expectAccessible(page, 'promote');
    await dialog.getByRole('button', { name: 'Play as Wat' }).click();
    await expect(dialog).toHaveCount(0);
    // Sam goes on as Wat, so Wat's sheet takes the place of Wren's.
    const next = page.getByRole('dialog', { name: 'Wat' });
    await expect(next.getByText('Yours')).toBeVisible();
    await expect(next.locator('[data-sheet-name]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(row(page, 'Wat')).toContainText('Level 1 Magic-User');
    await expect(row(page, 'Wat')).toContainText('Yours');
    // Theo reads it at the top of the stage, and Sam, who did it, doesn't.
    await expect(theo.page.getByRole('region', { name: 'Party changes' })).toContainText(
      'Wat is now a player character.',
    );
    await expect(page.getByRole('region', { name: 'Party changes' })).toHaveCount(0);
    // A promoted retainer has no roster entry to come back from.
    await (await openSheet(page, 'Wat')).getByRole('button', { name: 'Retire' }).click();
    const retire = page.getByRole('alertdialog', { name: 'Retire Wat?' });
    await expect(retire).toContainText("Wat leaves the party. Wat can't join again later.");
    await retire.getByRole('button', { name: 'Cancel' }).click();
  });
  for (const { page } of [ruth, sam, theo])
    await expectNoRawText([await page.locator('body').innerText()], 'the screen');
});

test('a disguised companion goes from the referee to a player, to another player, and back', async ({
  crew,
}) => {
  const { ruth, sam, theo, id, wat, path } = await hired(crew);
  const frames: string[] = [];
  sam.page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => frames.push(String(payload))),
  );
  for (const { page } of [ruth, sam, theo]) await openTable(page, path);
  await theo.page.setViewportSize({ width: 390, height: 844 });
  await theo.page
    .getByRole('button', { name: /^Visit/ })
    .first()
    .click();
  const joined = await send(ruth.client, id, { command_type: 'join_party', character_ref: 'false-guard' });
  const mirel = joined.view.companions[0]?.id ?? '';
  await expect(sam.page.getByRole('region', { name: 'Party changes' })).toContainText(
    'Mirel, a fighter, joins the party as a companion.',
  );

  await test.step('the card is part of a town page on a phone, and covers nothing', async () => {
    const box = async (target: Locator) => {
      const rect = await target.boundingBox();
      if (rect === null) throw new Error('The element is not on screen.');
      return rect;
    };
    const card = theo.page.getByRole('region', { name: 'Party changes' });
    const back = await box(theo.page.getByRole('button', { name: 'Back to the town square' }));
    const heading = await box(theo.page.getByRole('main').getByRole('heading', { level: 2 }).nth(1));
    const at = await box(card);
    expect(at.y).toBeGreaterThanOrEqual(back.y + back.height);
    expect(at.y + at.height).toBeLessThanOrEqual(heading.y);
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
    await theo.page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('a player sees only what the party can see', async () => {
    const sheet = await openSheet(sam.page, 'Mirel');
    await expect(sheet).toContainText('The referee controls Mirel.');
    await expect(sheet).not.toContainText(/thief/i);
    await expect(sheet.getByText('Hit points')).toHaveCount(0);
    await expectAccessible(sam.page, 'companion');
    await sam.page.keyboard.press('Escape');
    // The true class stays out of everything the server sent, too: the game, and the feed's events.
    const about = frames.filter((frame) => frame.includes(mirel));
    const types = about.map((frame) => (JSON.parse(frame) as { type: string }).type);
    expect(types).toContain('game');
    expect(types).toContain('feed');
    // The classes that Wat, a normal human, could take name every class, so only the companion's own entry counts there.
    const withoutChoices = about.map((frame) =>
      JSON.stringify(JSON.parse(frame), (key, value: unknown) =>
        key === 'class_choice_rejections' ? (value as Record<string, unknown>)[mirel] : value,
      ),
    );
    expect(withoutChoices.filter((frame) => frame.includes('"thief"'))).toEqual([]);
  });

  await test.step('the referee confirms before the players see the true class', async () => {
    const { page } = ruth;
    const sheet = await openSheet(page, 'Mirel');
    await expect(sheet).toContainText('The players see Mirel as a fighter.');
    await sheet.getByRole('button', { name: 'Hand over' }).click();
    await page.getByRole('menuitemradio', { name: 'Wren, Sam' }).click();
    const dialog = page.getByRole('alertdialog', { name: "Show Mirel's true class?" });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect((await sam.client.getGame(id)).view.companions).toHaveLength(1);
    await sheet.getByRole('button', { name: 'Hand over' }).click();
    await page.getByRole('menuitemradio', { name: 'Wren, Sam' }).click();
    await dialog.getByRole('button', { name: 'Show class' }).click();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(row(sam.page, 'Mirel')).toContainText('Yours');
    await expect(row(sam.page, 'Mirel')).toContainText('Companion, thief, level 3');
  });

  await test.step('the player hands the companion to another player with the keyboard', async () => {
    const { page } = sam;
    const sheet = await openSheet(page, 'Mirel');
    await sheet.getByRole('button', { name: 'Hand over' }).press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.type('Osw');
    await expect(page.getByRole('menuitemradio', { name: 'Oswin, Theo' })).toBeFocused();
    // The highlight stays on Oswin when the order changes behind the menu.
    await send(ruth.client, id, { command_type: 'reorder_party', order: [OSWIN, WREN, wat, mirel] });
    await expect(page.getByRole('menuitemradio').first()).toHaveAccessibleName('Oswin, Theo');
    await expect(page.getByRole('menuitemradio', { name: 'Oswin, Theo' })).toBeFocused();
    await expectAccessible(page, 'hand-over');
    await page.keyboard.press('Enter');
    await expect(sheet.getByRole('button', { name: 'Hand over' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(row(theo.page, 'Mirel')).toContainText('Yours');
    expect(
      (await theo.client.getGame(id)).view.party.find((member) => member.id === mirel)?.controller_id,
    ).toBe(OSWIN);
  });

  await test.step('the referee takes the orders back', async () => {
    const { page } = ruth;
    const sheet = await openSheet(page, 'Mirel');
    await sheet.getByRole('button', { name: 'Hand over' }).click();
    await page.getByRole('menuitemradio', { name: 'The referee' }).click();
    await expect(sheet).toContainText('The referee controls Mirel.');
    await expect(row(theo.page, 'Mirel')).toContainText('Referee');
  });
});

test('the seats say who a player gives orders to, and a retainer who deserts in a fight is marked', async ({
  crew,
}) => {
  const { ruth, sam, id, wat, path } = await hired(crew);
  await openTable(sam.page, path);
  await openTable(ruth.page, path);
  await ruth.page.getByRole('button', { name: 'Table menu' }).click();
  await ruth.page.getByRole('menuitem', { name: /^Seats/ }).click();
  const seats = ruth.page.getByRole('dialog', { name: 'Seats' });
  await expect(seats.getByText('Also gives orders to Wat')).toBeVisible();
  // Each menu leaves the character's name and the line under it their room.
  await ruth.page.setViewportSize({ width: 1440, height: 900 });
  for (const name of ['Wren', 'Oswin']) {
    const text = await seats.getByText(name, { exact: true }).evaluate((element) => {
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().right;
    });
    const menu = await seats.getByRole('combobox', { name: `Who plays ${name}` }).boundingBox();
    expect(menu?.x ?? 0, `the menu beside ${name}`).toBeGreaterThan(text);
  }
  await expectAccessible(ruth.page, 'seats');

  await send(sam.client, id, { command_type: 'enter_dungeon', dungeon_id: 'toll' });
  await send(ruth.client, id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 60,
    stance: 'hostile',
    aware: true,
    party_aware: true,
  });
  await send(ruth.client, id, { command_type: 'set_retainer', member_id: wat, deserting: true });
  await expect(row(sam.page, 'Wat')).toContainText('Deserting');
  await expect(row(sam.page, 'Wat')).not.toContainText('Yours');
  await expectAccessible(sam.page, 'deserting');
});

test('a dismissed retainer leaves from their own sheet, and focus goes to the marching order', async ({
  crew,
}) => {
  const { sam, path } = await hired(crew);
  const { page } = sam;
  await openTable(page, path);
  const sheet = await openSheet(page, 'Wat');
  await sheet.getByRole('button', { name: 'Dismiss' }).press('Enter');
  const dialog = page.getByRole('alertdialog', { name: 'Dismiss Wat?' });
  await expectAccessible(page, 'dismiss');
  await dialog.getByRole('button', { name: 'Cancel' }).press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Dismiss' })).toBeFocused();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: 'Dismiss' }).press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row(page, 'Wat')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Marching order' })).toBeFocused();
});
