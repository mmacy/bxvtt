/**
 * The character sheet on osrlib 2.12.0: the cast dialog reads each usage's targets from `spell_modes`, a spell
 * scroll offers only its own spells, the pack shows one row per item, and spell text with a table renders it.
 */
import type { Page } from '@playwright/test';
import { expect, test, type Crew } from './support/fixtures';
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

async function openSheet(page: Page) {
  await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
  await page
    .getByRole('list', { name: 'Marching order' })
    .getByRole('button', { name: 'Mazpar', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: /Mazpar/ });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe('the character sheet', () => {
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

  test('a player with no character offers one, and the referee adds it to the running game', async ({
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
    // Sam has a living character, so he sees neither the section nor the button.
    await openTable(sam.page, path);
    await partyTab(sam.page);
    await expect(sam.page.getByRole('heading', { name: 'Marching order' })).toBeVisible();
    await expect(sam.page.getByRole('button', { name: 'Offer a character' })).toHaveCount(0);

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
      // Nobody waits. Alice has no living character, so she still sees the section's heading and its button.
      await expect(person.page.getByRole('list', { name: 'Waiting to join' })).toHaveCount(0);
    }
    await expect(alice.page.getByRole('button', { name: 'Offer a character' })).toBeVisible();
    await expect(left(sam.page).getByRole('button')).toHaveCount(0);
    await expect(left(alice.page).getByRole('button', { name: 'Withdraw Clarence' })).toBeVisible();
    await expect(left(ruth.page).getByRole('button', { name: 'Add back for Clarence' })).toBeVisible();
    await expect(left(ruth.page).getByRole('button', { name: 'Remove Clarence' })).toBeVisible();
    await screenshot(ruth.page, 'left-the-party-referee');

    // The referee adds the character back with the keyboard. It joins at the back in Alice's seat, the entry
    // leaves the list, and focus goes to the next heading because nothing is left to focus here.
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
    await expect(ruth.page.getByRole('heading', { name: 'Marching order' })).toBeFocused();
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
    await expect(dialog.getByText('Worn and wielded')).toBeVisible();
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
