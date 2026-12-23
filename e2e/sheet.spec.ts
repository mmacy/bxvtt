/**
 * The character sheet on osrlib 2.12.0: the cast dialog reads each usage's targets from `spell_modes`, a spell
 * scroll offers only its own spells, the pack shows one row per item, and spell text with a table renders it.
 */
import type { Page } from '@playwright/test';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import { screenshot } from './support/referee';
import { explorationParty } from './support/map';
import {
  ADVENTURES,
  createCharacter,
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
  waitForGame,
} from './support/table';
import {
  ROLL_SEEDS,
  chooseAlignment,
  chooseClass,
  createFromReview,
  next,
  rollFor,
  rollHitPointsAndGold,
  wizard,
} from './support/wizard';

/** Ruth referees, and Sam plays Mazpar, a magic-user who knows Light, with two scrolls and three lots of torches. */
async function setup(crew: Crew) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { table, path } = await setupTable({
    name: 'Sheet',
    referee: ruth,
    players: [sam],
    adventure: ADVENTURES.barrow,
    party: [{ owner: sam, name: 'Mazpar', classId: 'magic_user', spells: ['light_mu'] }],
  });
  const tableId = table.id;
  const mazpar = 'character-0001';
  await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
  await send(sam.client, tableId, {
    command_type: 'prepare_spells',
    character_id: mazpar,
    selections: [{ spell_id: 'light_mu' }],
  });
  for (const item_id of ['spell_scroll_1', 'cursed_scroll', 'torch', 'torch']) {
    await send(ruth.client, tableId, { command_type: 'grant_item', character_id: mazpar, item_id });
  }
  const game = await sam.client.getGame(tableId);
  const member = game.view.party.find((m) => m.id === mazpar);
  const items = ((member?.inventory as { items?: Array<{ instance_id?: string }> } | undefined)?.items ?? [])
    .map((item) => item.instance_id)
    .filter((id): id is string => id !== undefined);
  for (const item_id of items) {
    await send(ruth.client, tableId, { command_type: 'identify_item', character_id: mazpar, item_id });
  }
  const state = await enterDungeon(sam.client, tableId, 'barrow');
  const scrollEntry = (
    state.view.party[0]?.inventory as { items: Array<{ template_id?: string; spells?: string[] }> }
  ).items.find((item) => item.template_id === 'spell_scroll_1');
  const scrollSpell = scrollEntry?.spells?.[0];
  if (scrollSpell === undefined) throw new Error('The spell scroll has no spell.');
  const torches = (
    state.view.party[0]?.inventory as { items: Array<{ template?: { id?: string }; quantity: number }> }
  ).items
    .filter((item) => item.template?.id === 'torch')
    .reduce((sum, item) => sum + item.quantity, 0);
  return { ruth, sam, tableId, path, scrollSpellName: state.view.spell_names[scrollSpell] ?? '', torches };
}

async function openSheet(page: Page, name = 'Mazpar') {
  await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
  await page.getByRole('list', { name: 'Marching order' }).getByRole('button', { name, exact: true }).click();
  const sheet = page.getByRole('dialog', { name: new RegExp(name) });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe('the character sheet', () => {
  for (const width of [1440, 390]) {
    test(`focus returns to the marching order row that opened the sheet, at ${width} px`, async ({
      crew,
    }) => {
      const ruth = await crew.person('Ruth');
      const sam = await crew.person('Sam');
      const { path } = await setupTable({
        name: 'Focus',
        referee: ruth,
        players: [sam],
        party: explorationParty(sam, ruth),
        seed: 4,
      });
      await ruth.page.setViewportSize({ width, height: 844 });
      await openTable(ruth.page, path);
      // Below 1100 px the dock is a drawer that a button opens.
      if (width < 1100) await ruth.page.getByRole('button', { name: 'Open table panels' }).click();
      await ruth.page
        .getByRole('tablist', { name: 'Table panels' })
        .getByRole('tab', { name: 'Party' })
        .click();
      const row = ruth.page
        .getByRole('list', { name: 'Marching order' })
        .getByRole('button', { name: 'Clarence', exact: true });
      await row.click();
      const sheet = ruth.page.getByRole('dialog', { name: /Clarence/ });
      await sheet.getByRole('tab', { name: 'Inventory' }).click();
      const panel = sheet.getByRole('tabpanel', { name: 'Inventory' });
      await panel.getByRole('button', { name: 'Give', exact: true }).click();
      const give = ruth.page.getByRole('dialog', { name: /^Give from Clarence/ });
      await give.getByRole('button', { name: 'Cancel' }).click();
      await expect(give).toBeHidden();
      const about = panel.getByRole('button', { name: /^About / }).first();
      await about.click();
      await expect(about).toHaveAttribute('aria-expanded', 'true');
      await ruth.page.keyboard.press('Escape');
      await expect(about).toHaveAttribute('aria-expanded', 'false');
      await expect(ruth.page.getByRole('dialog', { name: 'Chainmail' })).toBeHidden();
      await ruth.page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
      await expect(row).toBeFocused();
    });
  }

  test('focus goes to the member’s row when the link that opened the sheet has gone', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Gone link',
      referee: ruth,
      players: [sam],
      party: explorationParty(sam, ruth),
      seed: 4,
    });
    await openTable(ruth.page, path);
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Party' })
      .click();
    const marker = ruth.page.getByRole('button', { name: 'No spells memorized for Mazpar' });
    await marker.click();
    const sheet = ruth.page.getByRole('dialog', { name: /Mazpar/ });
    await expect(sheet).toBeVisible();

    // Preparing the spell removes the link from the party panel while the sheet stays open.
    await send(sam.client, table.id, { command_type: 'rest', kind: 'night' });
    await send(ruth.client, table.id, {
      command_type: 'prepare_spells',
      character_id: 'character-0004',
      selections: [{ spell_id: 'sleep' }],
    });
    await expect(marker).toHaveCount(0);
    await ruth.page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(
      ruth.page
        .getByRole('list', { name: 'Marching order' })
        .getByRole('button', { name: 'Mazpar', exact: true }),
    ).toBeFocused();
  });

  test('the cast dialog offers where the party stands only for a usage that accepts a cell', async ({
    crew,
  }) => {
    const { sam, path, tableId } = await setup(crew);
    await openTable(sam.page, path);
    const sheet = await openSheet(sam.page);
    await expect(sheet.getByText('Yours', { exact: true })).toBeVisible();
    await sheet.getByRole('tab', { name: 'Spells' }).click();
    await sheet.getByRole('button', { name: 'Cast' }).click();
    const dialog = sam.page.getByRole('dialog', { name: 'Cast Light' });
    await expect(dialog).toBeVisible();

    await dialog.getByRole('radio', { name: 'Blind a creature' }).click();
    await dialog.getByRole('combobox', { name: 'Target' }).click();
    await expect(sam.page.getByRole('option', { name: 'Mazpar (self)' })).toBeVisible();
    await expect(sam.page.getByRole('option', { name: 'Where the party stands' })).toHaveCount(0);
    await sam.page.keyboard.press('Escape');

    await dialog.getByRole('radio', { name: 'Conjure light' }).click();
    await dialog.getByRole('combobox', { name: 'Target' }).click();
    await sam.page.getByRole('option', { name: 'Where the party stands' }).click();
    await dialog.getByRole('button', { name: 'Cast' }).click();
    await expect(dialog).toBeHidden();
    const game = await sam.client.getGame(tableId);
    expect(game.view.party[0]?.memorized_spells).toEqual([]);
  });

  test('a scroll offers only its own spell, a cursed scroll none, and torches show as one row', async ({
    crew,
  }) => {
    const { sam, path, scrollSpellName, torches } = await setup(crew);
    await openTable(sam.page, path);
    const sheet = await openSheet(sam.page);
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    const panel = sheet.getByRole('tabpanel', { name: 'Inventory' });

    await expect(panel.getByText(`${torches} torches`, { exact: true })).toHaveCount(1);
    await expect(panel.getByRole('button', { name: 'Light a torch' })).toHaveCount(1);

    await panel.getByRole('button', { name: /^Actions for Spell Scroll/ }).click();
    await sam.page.getByRole('menuitem', { name: 'Use' }).click();
    const read = sam.page.getByRole('dialog', { name: `Read ${scrollSpellName}` });
    await expect(read).toBeVisible();
    await expect(read.getByRole('radiogroup', { name: 'Spell' })).toHaveCount(0);
    await expect(read.getByRole('combobox', { name: 'Target' })).toHaveCount(0);
    await expect(read.getByRole('button', { name: 'Read scroll' })).toBeVisible();
    await read.getByRole('button', { name: 'Cancel' }).click();

    await panel.getByRole('button', { name: 'Actions for Cursed Scroll' }).click();
    await sam.page.getByRole('menuitem', { name: 'Use' }).click();
    const use = sam.page.getByRole('dialog', { name: 'Use cursed scroll' });
    await expect(use).toBeVisible();
    await expect(use.getByRole('radiogroup')).toHaveCount(0);
    await expect(use.getByRole('button', { name: 'Use item' })).toBeVisible();
  });

  test("the rules reference shows a spell's table, with a header row", async ({ crew }) => {
    const { sam, path } = await setup(crew);
    await openTable(sam.page, path);
    await sam.page.setViewportSize({ width: 390, height: 844 });
    // The play screen loads in parts, and B is its shortcut, so wait until the phone layout of the play screen
    // shows: the table panels' button exists only there.
    await expect(sam.page.getByRole('button', { name: 'Open table panels' })).toBeVisible();
    await sam.page.keyboard.press('b');
    const book = sam.page.getByRole('dialog', { name: 'Rules reference' });
    await expect(book).toBeVisible();
    await book.getByRole('combobox', { name: 'Search the rules' }).fill('confusion');
    await book
      .getByRole('option', { name: /^Confusion/ })
      .first()
      .click();
    const region = book.getByRole('region', { name: 'Table: 2d6, Behaviour' });
    await expect(region).toBeVisible();
    await expect(region.getByRole('columnheader', { name: 'Behaviour' })).toBeVisible();
    await expect(region.getByRole('rowheader', { name: '6-8' })).toBeVisible();
    await expect(book).not.toContainText('| --- |');
    const overflow = await sam.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });

  test('a player with no character offers one in the dungeon, and the referee adds it to the running game', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const bea = await crew.person('Bea');
    const { table, path } = await setupTable({
      name: 'Late arrival',
      referee: ruth,
      players: [sam, bea],
      adventure: ADVENTURES.bell,
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    const tableId = table.id;
    const wren = await createCharacter(bea.client, { name: 'Wren', classId: 'elf' }, tableId);
    // Outside town, a player offers a character and the referee adds it.
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, path);
    await openTable(bea.page, path);
    const partyTab = (page: Page) =>
      page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await partyTab(bea.page);
    await partyTab(ruth.page);

    // Bea has no character in the game, so the party panel says so and offers one.
    const waiting = bea.page.getByRole('heading', { name: 'Waiting to join' });
    await expect(waiting).toBeVisible();
    await expect(
      bea.page.getByText('You have no living character in this game. Offer one and the referee can add it.'),
    ).toBeVisible();
    // Sam has a living character, so he doesn't see the section, but he can offer another character too.
    await openTable(sam.page, path);
    await partyTab(sam.page);
    await expect(sam.page.getByRole('heading', { name: 'Marching order' })).toBeVisible();
    await expect(sam.page.getByRole('heading', { name: 'Waiting to join' })).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: 'Offer a character' })).toBeVisible();

    await bea.page.getByRole('button', { name: 'Offer a character' }).click();
    const dialog = bea.page.getByRole('dialog', { name: 'Offer a character' });
    await expect(dialog.getByRole('button', { name: 'Offer' })).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByRole('radio', { name: /Wren/ }).click();
    await dialog.getByRole('button', { name: 'Offer' }).click();
    await expect(dialog).toBeHidden();
    await expect(bea.page.getByRole('button', { name: 'Offer a character' })).toBeFocused();
    await expect(bea.page.getByRole('button', { name: 'Withdraw Wren' })).toBeVisible();

    // Ruth sees the same row with the add and decline buttons. Sam sees it with no button.
    await expect(ruth.page.getByRole('button', { name: 'Add to party for Wren' })).toBeVisible();
    await expect(ruth.page.getByRole('button', { name: 'Decline Wren' })).toBeVisible();
    await expect(sam.page.getByText('Wren', { exact: true })).toBeVisible();
    await expect(sam.page.getByRole('button', { name: /Wren/ })).toHaveCount(0);

    // A declined offer leaves the list, and the character stays Bea's. She offers it again.
    await ruth.page.getByRole('button', { name: 'Decline Wren' }).click();
    await expect(ruth.page.getByRole('button', { name: 'Add to party for Wren' })).toHaveCount(0);
    expect((await bea.client.listCharacters()).items.map((c) => c.id)).toContain(wren.id);
    await bea.page.getByRole('button', { name: 'Offer a character' }).click();
    await dialog.getByRole('radio', { name: /Wren/ }).click();
    await dialog.getByRole('button', { name: 'Offer' }).click();
    await expect(ruth.page.getByRole('button', { name: 'Add to party for Wren' })).toBeVisible();

    await screenshot(bea.page, 'waiting-to-join-player');
    await screenshot(ruth.page, 'waiting-to-join-referee');
    await ruth.page.getByRole('button', { name: 'Add to party for Wren' }).click();

    // Wren stands at the back of the marching order in Bea's seat, and the waiting list empties for everyone.
    const game = await waitForGame(
      bea.client,
      tableId,
      (state) => state.view.party.some((m) => m.name === 'Wren'),
      'Wren in the party',
    );
    const member = game.view.party.at(-1);
    expect(member?.name).toBe('Wren');
    expect(game.seats.find((seat) => seat.member_id === member?.id)?.user_id).toBe(bea.id);
    expect(game.referee).toBeNull();
    const order = bea.page.getByRole('list', { name: 'Marching order' });
    await expect(order.getByRole('button', { name: 'Wren', exact: true })).toBeVisible();
    await expect(order.getByText('Yours', { exact: true })).toHaveCount(1);
    await expect(bea.page.getByRole('heading', { name: 'Waiting to join' })).toHaveCount(0);
    await expect(ruth.page.getByRole('heading', { name: 'Waiting to join' })).toHaveCount(0);
  });

  test('a character whose member the referee removed is listed apart, and the referee adds it back', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const alice = await crew.person('Alice');
    const { table, path } = await setupTable({
      name: 'Left behind',
      referee: ruth,
      players: [sam, alice],
      adventure: ADVENTURES.bell,
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: alice, name: 'Clarence', classId: 'cleric' },
      ],
    });
    const tableId = table.id;
    const clarence = (await ruth.client.getGame(tableId)).view.party.find((m) => m.name === 'Clarence')?.id;
    expect(clarence).toBeDefined();
    await send(ruth.client, tableId, { command_type: 'remove_member', character_id: clarence ?? '' });

    const partyTab = (page: Page) =>
      page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    for (const person of [ruth, sam, alice]) {
      await openTable(person.page, path);
      await partyTab(person.page);
    }
    const left = (page: Page) => page.getByRole('list', { name: 'Left the party' });

    // The entry is not waiting. Every viewer sees it under "Left the party", and only its owner and the referee
    // get a button.
    for (const person of [ruth, sam, alice]) {
      await expect(person.page.getByRole('heading', { name: 'Left the party' })).toBeVisible();
      await expect(left(person.page).getByText('Clarence')).toBeVisible();
      // Nobody waits.
      await expect(person.page.getByRole('list', { name: 'Waiting to join' })).toHaveCount(0);
    }
    // In town, everyone adds a character at once, and Alice can add Clarence back herself.
    await expect(alice.page.getByRole('button', { name: 'Add a character' })).toBeVisible();
    await expect(left(sam.page).getByRole('button')).toHaveCount(0);
    await expect(left(alice.page).getByRole('button', { name: 'Withdraw Clarence' })).toBeVisible();
    await expect(left(alice.page).getByRole('button', { name: 'Add back for Clarence' })).toBeVisible();
    await expect(left(ruth.page).getByRole('button', { name: 'Add back for Clarence' })).toBeVisible();
    await expect(left(ruth.page).getByRole('button', { name: 'Remove Clarence' })).toBeVisible();
    await screenshot(ruth.page, 'left-the-party-referee');

    // The referee adds the character back with the keyboard. It joins at the back in Alice's seat, the entry
    // leaves the list, and focus goes to the new member's name in the marching order.
    await left(ruth.page).getByRole('button', { name: 'Add back for Clarence' }).press('Enter');
    const game = await waitForGame(
      alice.client,
      tableId,
      (state) => state.view.party.some((m) => m.name === 'Clarence'),
      'Clarence back in the party',
    );
    const member = game.view.party.at(-1);
    expect(member?.name).toBe('Clarence');
    expect(game.seats.find((seat) => seat.member_id === member?.id)?.user_id).toBe(alice.id);
    await expect(ruth.page.getByRole('heading', { name: 'Left the party' })).toHaveCount(0);
    await expect(
      ruth.page
        .getByRole('list', { name: 'Marching order' })
        .getByRole('button', { name: 'Clarence', exact: true }),
    ).toBeFocused();
  });

  test('a player retires a character in town and adds another', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'New blood',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.bell,
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Brenna', classId: 'fighter' },
      ],
    });
    const tableId = table.id;
    await createCharacter(sam.client, { name: 'Tinks', classId: 'elf' }, tableId);
    await openTable(sam.page, path);
    await sam.page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    const order = sam.page.getByRole('list', { name: 'Marching order' });

    // Sam retires Flarg from his sheet, and Brenna takes Flarg's belongings.
    await order.getByRole('button', { name: 'Flarg', exact: true }).click();
    await sam.page.getByRole('button', { name: 'Retire' }).click();
    const retire = sam.page.getByRole('alertdialog', { name: 'Retire Flarg?' });
    await expect(retire.getByText('Flarg takes everything they carry.')).toBeVisible();
    await retire.getByRole('combobox', { name: "Give Flarg's belongings to" }).click();
    await sam.page.getByRole('option', { name: 'Brenna' }).click();
    await expect(retire.getByText('Brenna takes everything Flarg carries.')).toBeVisible();
    await retire.getByRole('button', { name: 'Retire Flarg' }).click();
    await expect(retire).toBeHidden();
    await expect(sam.page.getByRole('heading', { name: 'Marching order' })).toBeFocused();
    await expect(order.getByRole('button', { name: 'Flarg', exact: true })).toHaveCount(0);
    await expect(
      sam.page
        .getByRole('list', { name: 'Left the party' })
        .getByRole('button', { name: 'Add back for Flarg' }),
    ).toBeVisible();

    // Sam adds Tinks at once, in his seat, with no word from the referee.
    await sam.page.getByRole('button', { name: 'Add a character' }).click();
    const dialog = sam.page.getByRole('dialog', { name: 'Add a character' });
    await dialog.getByRole('radio', { name: /Tinks/ }).click();
    await dialog.getByRole('button', { name: 'Add to party' }).click();
    await expect(dialog).toBeHidden();
    await expect(order.getByRole('button', { name: 'Tinks', exact: true })).toBeFocused();
    const game = await waitForGame(
      sam.client,
      tableId,
      (state) => state.view.party.some((m) => m.name === 'Tinks'),
      'Tinks in the party',
    );
    expect(game.view.party.map((m) => m.name)).toEqual(['Brenna', 'Tinks']);
    expect(game.seats.find((seat) => seat.name === 'Tinks')?.user_id).toBe(sam.id);
  });

  test('a player with a stored character creates a new one from the add dialog in town, and it joins', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Fresh roll',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.bell,
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    const tableId = table.id;
    await createCharacter(sam.client, { name: 'Tinks', classId: 'elf' }, tableId);
    await sam.seedAbilityRolls([ROLL_SEEDS.fighter]);
    await openTable(sam.page, path);
    await sam.page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    const order = sam.page.getByRole('list', { name: 'Marching order' });

    // The dialog lists Tinks and still offers a new character.
    await sam.page.getByRole('button', { name: 'Add a character' }).click();
    const dialog = sam.page.getByRole('dialog', { name: 'Add a character' });
    await expect(dialog.getByRole('radio', { name: /Tinks/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Create a character' }).click();
    const created = wizard(sam.page);
    await expect(created).toBeVisible();
    await rollFor(created, 'fighter');
    await next(created);
    await chooseClass(created, 'fighter');
    await created.getByRole('button', { name: 'Skip', exact: true }).click();
    await chooseAlignment(created);
    await next(created);
    await rollHitPointsAndGold(created);
    await next(created);
    await createFromReview(sam.page, created, 'Pell');

    // Pell joins at once, in Sam's seat, as a chosen character would.
    await expect(order.getByRole('button', { name: 'Pell', exact: true })).toBeFocused();
    const game = await waitForGame(
      sam.client,
      tableId,
      (state) => state.view.party.some((m) => m.name === 'Pell'),
      'Pell in the party',
    );
    expect(game.view.party.map((m) => m.name)).toEqual(['Flarg', 'Pell']);
    expect(game.seats.find((seat) => seat.name === 'Pell')?.user_id).toBe(sam.id);
  });

  test('a referee adds one of their own characters to the running game', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Referee plays',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.bell,
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    const tableId = table.id;
    await createCharacter(ruth.client, { name: 'Mazpar', classId: 'magic_user' }, tableId);
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, path);
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Party' })
      .click();
    await ruth.page.getByRole('button', { name: 'Add a character' }).click();
    const dialog = ruth.page.getByRole('dialog', { name: 'Add a character' });
    await dialog.getByRole('radio', { name: /Mazpar/ }).click();
    await dialog.getByRole('button', { name: 'Add to party' }).click();
    await expect(dialog).toBeHidden();
    const order = ruth.page.getByRole('list', { name: 'Marching order' });
    await expect(order.getByRole('button', { name: 'Mazpar', exact: true })).toBeFocused();
    const game = await waitForGame(
      ruth.client,
      tableId,
      (state) => state.view.party.some((m) => m.name === 'Mazpar'),
      'Mazpar in the party',
    );
    expect(game.seats.find((seat) => seat.name === 'Mazpar')?.user_id).toBe(ruth.id);
  });

  /**
   * A dungeon table where Mazpar's sleep spell puts Flarg and Tinks to sleep. Ruth referees and plays Clarence and
   * Mazpar, so she acts for the members who can take from the sleepers.
   */
  async function sleepers(crew: Crew) {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Sleepers',
      referee: ruth,
      players: [sam],
      party: explorationParty(sam, ruth),
      seed: 4,
    });
    const id = table.id;
    await send(sam.client, id, { command_type: 'rest', kind: 'night' });
    await send(ruth.client, id, {
      command_type: 'prepare_spells',
      character_id: 'character-0004',
      selections: [{ spell_id: 'sleep' }],
    });
    await enterDungeon(sam.client, id, 'priory');
    await send(ruth.client, id, {
      command_type: 'cast_spell',
      character_id: 'character-0004',
      spell_id: 'sleep',
      mode: 'hd_budget',
      targets: ['character-0001', 'character-0002'],
    });
    await openTable(ruth.page, path);
    return { ruth, sam, id, path };
  }

  async function openMemberSheet(page: Page, name: string) {
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name, exact: true })
      .click();
    const sheet = page.getByRole('dialog', { name: new RegExp(name) });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    return sheet;
  }

  test('a sleeping member is taken from, and a member who can act is given to', async ({ crew }) => {
    const { ruth, id } = await sleepers(crew);
    const asleep = await ruth.client.getGame(id);
    expect(asleep.view.party.filter((m) => m.conditions.length > 0).map((m) => m.name)).toEqual([
      'Flarg',
      'Tinks',
    ]);

    // Clarence can act, so his pack offers Give and never Take.
    let sheet = await openMemberSheet(ruth.page, 'Clarence');
    await expect(sheet.getByRole('button', { name: 'Give' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Take', exact: true })).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close' }).first().click();

    // Flarg sleeps, so his pack offers Take in place of Give, and Drop stays.
    sheet = await openMemberSheet(ruth.page, 'Flarg');
    await expect(sheet.getByRole('button', { name: 'Give' })).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: 'Drop' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Take', exact: true }).click();
    const dialog = ruth.page.getByRole('dialog', { name: 'Take from Flarg' });
    await expect(dialog.getByRole('button', { name: 'Take', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    // Tinks sleeps too, so only Clarence and Mazpar can take, and Clarence is first in the marching order.
    const taker = dialog.getByRole('combobox', { name: 'Taken by' });
    await expect(taker).toHaveText('Clarence');
    await taker.click();
    await expect(ruth.page.getByRole('option')).toHaveText(['Clarence', 'Mazpar']);
    await ruth.page.keyboard.press('Escape');
    await expect(dialog.getByText('Equipped')).toBeVisible();
    await screenshot(ruth.page, 'take-dialog');
    // The item's visible name labels the checkbox, so a click on the name toggles it.
    const sword = dialog.getByRole('checkbox', { name: /^Sword/ });
    await dialog.getByText('Sword', { exact: true }).click();
    await expect(sword).toBeChecked();
    await dialog.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(dialog).toBeHidden();

    const after = await ruth.client.getGame(id);
    const holds = (name: string, item: string) =>
      JSON.stringify(after.view.party.find((m) => m.name === name)?.inventory).includes(`"id":"${item}"`);
    expect(holds('Flarg', 'sword')).toBe(false);
    expect(holds('Clarence', 'sword')).toBe(true);
  });

  test('the party’s marching width is set from its panel and disabled during an encounter', async ({
    crew,
  }) => {
    const { ruth, id } = await sleepers(crew);
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Party' })
      .click();
    const width = ruth.page.getByRole('combobox', { name: 'Width' });
    await expect(width).toHaveText('As the space allows');
    await width.click();
    await expect(ruth.page.getByRole('option')).toHaveText([
      'As the space allows',
      '1 abreast',
      '2 abreast',
      '3 abreast',
      '4 abreast',
    ]);
    await ruth.page.getByRole('option', { name: '2 abreast' }).click();
    await expect(width).toHaveText('2 abreast');
    expect((await ruth.client.getGame(id)).view.party_columns).toBe(2);
    await expect(width).toBeFocused();
    await screenshot(ruth.page, 'marching-width');

    // A keyboard user chooses with the arrows and Enter, and focus stays on the select while the command runs and
    // after it settles.
    await width.focus();
    await ruth.page.keyboard.press('Enter');
    await ruth.page.getByRole('option', { name: '3 abreast' }).focus();
    await ruth.page.keyboard.press('Enter');
    await expect(width).toHaveText('3 abreast');
    await expect(width).toBeFocused();
    await expect(width).not.toHaveAttribute('aria-busy', 'true');
    await ruth.page.keyboard.press('Enter');
    await expect(ruth.page.getByRole('option', { name: '3 abreast' })).toBeVisible();
    await ruth.page.keyboard.press('Escape');
    await expect(width).toBeFocused();

    // The referee puts goblins in the party's way, and bxapi refuses every width during the encounter.
    await placeParty(ruth.client, id, {
      dungeon: 'priory',
      level: 1,
      x: 23,
      y: 2,
      facing: 'east',
    });
    await send(ruth.client, id, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 3,
      distance_feet: 30,
    });
    await expect(width).toHaveAttribute('aria-disabled', 'true');
    await expect(width).toHaveAccessibleDescription("You can't set the marching width during an encounter.");
  });
});

/** The ID of the first magic item a member carries that matches, from the player view. */
async function magicItemIds(sam: Actor, tableId: string, memberId: string): Promise<string[]> {
  const game = await sam.client.getGame(tableId);
  const member = game.view.party.find((m) => m.id === memberId);
  const items = (member?.inventory as { items?: Array<{ instance_id?: string }> } | undefined)?.items ?? [];
  return items.map((item) => item.instance_id).filter((id): id is string => id !== undefined);
}

test.describe('what bxapi 0.11.0 states about items', () => {
  test('a curse that holds its bearer disables Unequip, Give, and Drop with its reason, and remove curse frees it', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Cursed',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.barrow,
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Clarence', classId: 'cleric' },
      ],
    });
    const id = table.id;
    const flarg = 'character-0001';
    const clarence = 'character-0002';
    await send(ruth.client, id, {
      command_type: 'grant_item',
      character_id: flarg,
      item_id: 'cursed_shield_minus_2',
    });
    const [shield] = await magicItemIds(sam, id, flarg);
    if (shield === undefined) throw new Error('Flarg has no shield.');
    await send(sam.client, id, { command_type: 'equip_item', character_id: flarg, item_id: shield });
    await openTable(sam.page, path);
    const sheet = await openSheet(sam.page, 'Flarg');
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    const panel = sheet.getByRole('tabpanel', { name: 'Inventory' });
    const unequip = panel
      .getByRole('listitem')
      .filter({ hasText: /shield/i })
      .getByRole('button', { name: 'Unequip' });

    // The party hasn't identified the shield. Its detail says so in a badge, with no instruction, and nothing holds Flarg.
    await panel.getByRole('button', { name: /^About Shield with a faint aura/i }).click();
    const detail = sam.page.getByRole('dialog', { name: /Shield with a faint aura/i });
    await expect(detail.getByText('Unidentified', { exact: true })).toBeVisible();
    await expect(detail).not.toContainText('consult a sage');
    await sam.page.keyboard.press('Escape');
    await expect(unequip).not.toHaveAttribute('aria-disabled', 'true');

    // Once it is identified, the curse holds Flarg: the badge names it, and Unequip says why it can't work.
    await send(ruth.client, id, { command_type: 'identify_item', character_id: flarg, item_id: shield });
    await expect(panel.getByText('Cursed', { exact: true })).toBeVisible();
    await expect(unequip).toHaveAttribute('aria-disabled', 'true');
    await expect(unequip).toHaveAccessibleDescription("Flarg can't remove it until the curse is lifted.");

    // Give offers nothing until something is chosen, and the shield's own box is off with the same reason.
    await panel.getByRole('button', { name: 'Give', exact: true }).click();
    const give = sam.page.getByRole('dialog', { name: /^Give from Flarg/ });
    await expect(give.getByRole('button', { name: 'Give', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(give.getByRole('button', { name: 'Give', exact: true })).toHaveAccessibleDescription(
      'Nothing is chosen yet.',
    );
    await expect(give.getByRole('checkbox', { name: /shield/i })).toBeDisabled();
    await expect(give.getByRole('checkbox', { name: /shield/i })).toHaveAccessibleDescription(
      "Flarg can't give it away until the curse is lifted.",
    );
    await give.getByRole('button', { name: 'Cancel' }).click();

    // Clarence reaches the level that casts remove curse, and casts it on Flarg.
    for (let level = 0; level < 6; level += 1) {
      await send(ruth.client, id, { command_type: 'award_xp', character_id: clarence, amount: 30000 });
    }
    await send(sam.client, id, { command_type: 'rest', kind: 'night' });
    await send(sam.client, id, {
      command_type: 'prepare_spells',
      character_id: clarence,
      selections: [{ spell_id: 'remove_curse_c' }],
    });
    await send(sam.client, id, {
      command_type: 'cast_spell',
      character_id: clarence,
      spell_id: 'remove_curse_c',
      mode: 'cast',
      targets: [flarg],
    });
    await expect(unequip).not.toHaveAttribute('aria-disabled', 'true');
    await expect(panel.getByText('Cursed', { exact: true })).toBeVisible();
    await unequip.click();
    await expect(unequip).toHaveCount(0);
  });

  test('a scroll of a spell with a reverse reads in either form, and one without offers no choice', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Reverse',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.barrow,
      party: [{ owner: sam, name: 'Mazpar', classId: 'magic_user', spells: ['light_mu'] }],
    });
    const id = table.id;
    const mazpar = 'character-0001';
    // The referee hands Mazpar scrolls, with the session's dice picking the spells, until she has one whose spell
    // has a reverse and one whose spell hasn't.
    let reversible = null as string | null;
    let plain = null as string | null;
    for (let attempt = 0; attempt < 12 && (reversible === null || plain === null); attempt += 1) {
      await send(ruth.client, id, {
        command_type: 'grant_item',
        character_id: mazpar,
        item_id: 'spell_scroll_1',
      });
      const known = new Set<string | null>([reversible, plain]);
      const owned: string[] = await magicItemIds(sam, id, mazpar);
      const fresh: string | undefined = owned.find((item) => !known.has(item));
      if (fresh === undefined) continue;
      await send(ruth.client, id, { command_type: 'identify_item', character_id: mazpar, item_id: fresh });
      const game = await sam.client.getGame(id);
      const member = game.view.party.find((m) => m.id === mazpar);
      const scroll = (
        member?.inventory as { items: Array<{ instance_id?: string; spells?: string[] }> }
      ).items.find((item) => item.instance_id === fresh);
      const spell = scroll?.spells?.[0];
      const reverses = spell !== undefined && game.view.reversed_spell_names[spell] !== undefined;
      if (reverses && reversible === null) reversible = fresh;
      else if (!reverses && plain === null) plain = fresh;
      else
        await send(ruth.client, id, {
          command_type: 'remove_item',
          character_id: mazpar,
          item_id: fresh,
          quantity: 1,
        });
    }
    expect(reversible).not.toBeNull();
    expect(plain).not.toBeNull();
    await enterDungeon(sam.client, id, 'barrow');
    // Reading takes light, so Mazpar gets a tinder box and lights a torch first.
    await send(ruth.client, id, { command_type: 'grant_item', character_id: mazpar, item_id: 'tinder_box' });
    await send(sam.client, id, {
      command_type: 'light_source',
      character_id: mazpar,
      item_id: 'torch',
      until_lit: true,
    });
    await openTable(sam.page, path);
    const sheet = await openSheet(sam.page);
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    const panel = sheet.getByRole('tabpanel', { name: 'Inventory' });
    const actions = panel.getByRole('button', { name: /^Actions for Spell Scroll/ });
    await expect(actions).toHaveCount(2);

    // The first row of the pack is the scroll without a reverse. It has no box.
    let sawReverse = false;
    let sawPlain = false;
    for (let row = 0; row < 2; row += 1) {
      await actions.nth(row).click();
      await sam.page.getByRole('menuitem', { name: 'Use' }).click();
      const read = sam.page.getByRole('dialog', { name: /^Read / });
      const box = read.getByRole('checkbox', { name: /^Read the reverse \(/ });
      if ((await box.count()) === 0) {
        sawPlain = true;
        await read.getByRole('button', { name: 'Cancel' }).click();
        continue;
      }
      sawReverse = true;
      await box.check();
      // The reverse of a light spell is aimed like the spell, so a target may be asked for.
      const target = read.getByRole('combobox', { name: 'Target' });
      if ((await target.count()) > 0) {
        await target.click();
        await sam.page.getByRole('option').first().click();
      }
      const request = sam.page.waitForRequest(
        (candidate) => candidate.method() === 'POST' && candidate.url().endsWith('/game/commands'),
      );
      await read.getByRole('button', { name: 'Read scroll' }).click();
      expect((await request).postData()).toContain('"reversed":true');
      await expect(read).toBeHidden();
    }
    expect(sawReverse && sawPlain).toBe(true);
  });

  test('an ammunition stack says which weapons shoot it', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { path } = await setupTable({
      name: 'Quiver',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.barrow,
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter', buy: ['arrows', 'torch'], equip: [] }],
    });
    await openTable(sam.page, path);
    const sheet = await openSheet(sam.page, 'Flarg');
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await sheet.getByRole('button', { name: /^About .*arrows/i }).click();
    await expect(sam.page.getByText('Shot from a short bow or a long bow.')).toBeVisible();
  });

  test('Drop stays off until something is chosen, and says so', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Nothing chosen',
      referee: ruth,
      players: [sam],
      adventure: ADVENTURES.barrow,
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    await enterDungeon(sam.client, table.id, 'barrow');
    await openTable(sam.page, path);
    const sheet = await openSheet(sam.page, 'Flarg');
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await sheet
      .getByRole('tabpanel', { name: 'Inventory' })
      .getByRole('button', { name: 'Drop', exact: true })
      .click();
    const drop = sam.page.getByRole('dialog', { name: /^Drop from Flarg/ });
    const submit = drop.getByRole('button', { name: 'Drop', exact: true });
    await expect(submit).toHaveAttribute('aria-disabled', 'true');
    await expect(submit).toHaveAccessibleDescription('Nothing is chosen yet.');
    await drop.getByRole('button', { name: 'More torches' }).click();
    await expect(submit).not.toHaveAttribute('aria-disabled', 'true');
  });
});
