/**
 * Readying a weapon or shield from the pack (osrlib 2.31.0): in an encounter from the action bar, in a battle
 * from the composer's Ready tab, and on a grid from the turn panel's menu. Where the table turns off **Readying takes
 * an action** (osrlib 2.33.0), readying is free: the composer and the turn card have **Ready an item** instead. Wren
 * is a fighter with a sword and a shield who carries a short bow. Every game uses a fixed session seed.
 */
import type { GameState } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import {
  battleBoard,
  declarationRow,
  encounterPanel,
  meetGoblinsUpTheCorridor,
  openFeed,
  walkIntoGuardroom,
} from './support/combat';
import { partyActions } from './support/map';
import { ADVENTURES, enterDungeon, openTable, send, setupTable, type MemberSpec } from './support/table';

test.describe.configure({ mode: 'parallel' });

/** Wren's kit: a sword and a shield in hand, and a torch for the dark. */
const WREN = {
  name: 'Wren',
  classId: 'fighter',
  buy: ['leather', 'sword', 'shield', 'torch', 'tinder_box'],
  equip: ['leather', 'sword', 'shield'],
} as const;

/** The IDs of the weapons a member wields, from the inventory the player view reports. */
function wielded(game: GameState, name: string): string[] {
  const member = game.view.party.find((entry) => entry.name === name);
  const inventory = member?.inventory as { wielded?: Array<{ template?: { id?: string } }> } | undefined;
  return (inventory?.wielded ?? []).map((weapon) => weapon.template?.id ?? '');
}

/**
 * A Drowned Bell table where Sam plays Wren and, when given, the others. The referee gives Wren a short bow, and
 * the party enters the priory.
 */
async function bellTable(
  crew: Crew,
  others: (sam: Actor, ann: Actor) => MemberSpec[] = () => [],
  options: { free?: boolean } = {},
) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const ann = await crew.person('Ann');
  const setup = await setupTable({
    name: 'Ready night',
    referee: ruth,
    players: [sam, ann],
    party: [{ owner: sam, ...WREN, buy: [...WREN.buy], equip: [...WREN.equip] }, ...others(sam, ann)],
    seed: 1981,
    ...(options.free === true ? { settings: { ruleset: { readying_takes_action: false } } } : {}),
  });
  const tableId = setup.table.id;
  const game = setup.game as GameState;
  const memberId = (name: string) => game.seats.find((seat) => seat.name === name)?.member_id ?? '';
  for (const item of ['short_bow', 'arrows']) {
    await send(ruth.client, tableId, {
      command_type: 'grant_item',
      character_id: memberId('Wren'),
      item_id: item,
    });
  }
  await enterDungeon(sam.client, tableId, 'priory');
  return { ruth, sam, ann, tableId, path: setup.path, memberId };
}

/** The options of the composer's weapon picker for a member, or none when the member wields one weapon. */
async function weaponChoices(page: Page, name: string): Promise<string[]> {
  const composer = page.getByRole('region', { name: `Declare for ${name}` });
  if ((await composer.count()) === 0) {
    await declarationRow(page, name)
      .getByRole('button', { name: /^(Actions|Change)$/ })
      .click();
  }
  await composer.getByRole('radio', { name: 'Attack' }).click();
  await expect(composer.getByRole('radio', { name: 'Attack' })).toBeChecked();
  // A member who wields one weapon has no picker.
  const picker = composer.getByRole('combobox', { name: 'Weapon' });
  if ((await picker.count()) === 0) return [];
  await picker.click();
  const options = await page.getByRole('option').allTextContents();
  await page.keyboard.press('Escape');
  return options;
}

test('a fighter readies a short bow before the fight, and a magic-user sees why the sword is refused', async ({
  crew,
}) => {
  const table = await bellTable(crew, (_sam, ann) => [{ owner: ann, name: 'Mags', classId: 'magic_user' }]);
  const { ruth, sam, ann, tableId, memberId } = table;
  await send(ruth.client, tableId, {
    command_type: 'grant_item',
    character_id: memberId('Mags'),
    item_id: 'sword',
  });
  await walkIntoGuardroom(sam.client, tableId);
  for (const actor of [sam, ann]) await openTable(actor.page, table.path);

  // Ann acts only for Mags, whose class can't wield the sword she carries.
  await partyActions(ann.page).getByRole('button', { name: 'Ready an item' }).click();
  const annPopover = ann.page.getByRole('dialog', { name: 'Ready an item' });
  await expect(annPopover.getByRole('combobox', { name: 'Who' })).toHaveText('Mags');
  const sword = annPopover
    .getByRole('listbox', { name: 'Items to ready' })
    .getByRole('option', { name: /^Sword/ });
  await expect(sword).toHaveAttribute('aria-disabled', 'true');
  await expect(sword).toContainText("Magic-users can't wield a sword.");
  await ann.page.keyboard.press('Escape');

  // Sam readies Wren's bow. The row says what goes back in the pack, and the feed says what happened.
  await partyActions(sam.page).getByRole('button', { name: 'Ready an item' }).click();
  const popover = sam.page.getByRole('dialog', { name: 'Ready an item' });
  await expect(popover.getByRole('combobox', { name: 'Who' })).toHaveText('Wren');
  await expect(popover.getByText(/^Readying takes one round, and then the goblins? acts?\.$/)).toBeVisible();
  const bow = popover
    .getByRole('listbox', { name: 'Items to ready' })
    .getByRole('option', { name: /^Short bow/ });
  await expect(bow).toContainText('Puts away the shield.');
  await bow.click();
  await expect(popover).toHaveCount(0);
  const feed = await openFeed(ann.page);
  await expect(feed.getByText('Wren readies a short bow and puts away the shield.')).toBeVisible();

  // The first battle round offers the bow beside the sword.
  const game = await sam.client.getGame(tableId);
  expect(wielded(game, 'Wren')).toEqual(['sword', 'short_bow']);
  if (game.mode === 'encounter') {
    await encounterPanel(sam.page)
      .getByRole('list', { name: 'Encounter actions' })
      .getByRole('button', { name: 'Fight' })
      .click();
  }
  await expect(battleBoard(sam.page)).toBeVisible();
  expect(await weaponChoices(sam.page, 'Wren')).toContain('Short bow');
});

test('a fighter declares Ready in a battle, and the next round offers the bow', async ({ crew }) => {
  const table = await bellTable(crew);
  const { sam, tableId } = table;
  await walkIntoGuardroom(sam.client, tableId);
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  await openTable(sam.page, table.path);
  await expect(battleBoard(sam.page)).toBeVisible();
  expect(await weaponChoices(sam.page, 'Wren')).not.toContain('Short bow');

  const composer = sam.page.getByRole('region', { name: 'Declare for Wren' });
  await composer.getByRole('radio', { name: 'Ready' }).click();
  const tile = composer.getByRole('button', { name: 'Ready a short bow' });
  await expect(tile).toHaveAccessibleDescription('Puts away the shield.');
  await tile.click();
  // Wren is the only declarer, so the round resolves when she declares.
  await expect(battleBoard(sam.page)).toHaveAccessibleName(/^Battle, round 2/, { timeout: 30_000 });
  expect(wielded(await sam.client.getGame(tableId), 'Wren')).toEqual(['sword', 'short_bow']);
  expect(await weaponChoices(sam.page, 'Wren')).toContain('Short bow');
});

test('on a grid, Ready an item readies the bow and ends the turn', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    name: 'Grid ready',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, ...WREN, buy: [...WREN.buy], equip: [...WREN.equip] },
      { owner: sam, name: 'Tinks', classId: 'thief' },
    ],
    adventure: ADVENTURES.bell,
    seed: 3,
    settings: { ruleset: { combat_mode: 'tactical' } },
  });
  const tableId = setup.table.id;
  const wren = (setup.game as GameState).seats[0]?.member_id ?? '';
  await send(ruth.client, tableId, { command_type: 'grant_item', character_id: wren, item_id: 'short_bow' });
  await enterDungeon(sam.client, tableId, 'priory');
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: wren,
    item_id: 'torch',
    until_lit: true,
  });
  await meetGoblinsUpTheCorridor({ ruth, tableId });
  await openTable(sam.page, setup.path);
  await encounterPanel(sam.page)
    .getByRole('button', { name: /^Fight/ })
    .click();
  await sam.page.getByRole('button', { name: 'Start round 1' }).click();

  const turn = sam.page.getByRole('region', { name: "Wren's turn" });
  await expect(turn).toBeVisible();
  await turn.getByRole('button', { name: /^Ready an item/ }).click();
  const bow = sam.page.getByRole('menuitem', { name: 'Short bow' });
  await expect(bow).toHaveAccessibleDescription('Puts away the shield.');
  await bow.click();
  // Tinks hasn't moved, so the table asks before the readying ends the movement phase.
  const confirm = sam.page.getByRole('alertdialog', { name: /^End the .* phases?\?$/ });
  await confirm.getByRole('button', { name: 'Ready' }).click();
  await expect(
    sam.page.getByRole('region', { name: 'Party' }).getByRole('button', { name: /^Wren(,|$)/ }),
  ).toHaveAccessibleName('Wren, done');
  await expect(turn.getByRole('button', { name: /^Ready an item/ })).toHaveCount(0);
  expect(wielded(await sam.client.getGame(tableId), 'Wren')).toEqual(['sword', 'short_bow']);
});

test('with readying free, a fighter readies the bow between rounds and shoots it the same round', async ({
  crew,
}) => {
  const table = await bellTable(crew, undefined, { free: true });
  const { sam, tableId, memberId } = table;
  await walkIntoGuardroom(sam.client, tableId);
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  await openTable(sam.page, table.path);
  await expect(battleBoard(sam.page)).toHaveAccessibleName(/^Battle, round 1/);

  await declarationRow(sam.page, 'Wren')
    .getByRole('button', { name: /^(Actions|Change)$/ })
    .click();
  const composer = sam.page.getByRole('region', { name: 'Declare for Wren' });
  await expect(composer.getByRole('radio', { name: 'Ready' })).toHaveCount(0);
  const trigger = composer.getByRole('button', { name: 'Ready an item' });
  await expect(trigger).toHaveAccessibleDescription('Readying takes no time.');
  await trigger.click();
  const bow = sam.page.getByRole('menuitem', { name: /^Short bow/ });
  await expect(bow).toHaveAccessibleDescription('Puts away the shield.');
  await bow.click();
  await expect
    .poll(async () => wielded(await sam.client.getGame(tableId), 'Wren'))
    .toEqual(['sword', 'short_bow']);
  // The readying passed no round, and Wren still has her action to declare.
  await expect(battleBoard(sam.page)).toHaveAccessibleName(/^Battle, round 1/);
  expect((await sam.client.getDeclarations(tableId))?.declared).not.toContain(memberId('Wren'));

  await composer.getByRole('radio', { name: 'Attack' }).click();
  await composer.getByRole('combobox', { name: 'Weapon' }).click();
  await sam.page.getByRole('option', { name: 'Short bow' }).click();
  await composer
    .getByRole('button', { name: /^Shoot: / })
    .first()
    .click();
  // Wren is the only declarer, so the round resolves when she declares.
  await expect(battleBoard(sam.page)).toHaveAccessibleName(/^Battle, round 2/, { timeout: 30_000 });
  const declarations = await sam.client.getDeclarations(tableId);
  expect(declarations?.previous?.[memberId('Wren')]).toMatchObject({
    action: 'attack',
    weapon_id: 'short_bow',
  });
});

test('on a grid with readying free, Wren readies the bow from her card and keeps her turn', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    name: 'Grid free ready',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, ...WREN, buy: [...WREN.buy], equip: [...WREN.equip] },
      { owner: sam, name: 'Tinks', classId: 'thief' },
    ],
    adventure: ADVENTURES.bell,
    seed: 3,
    settings: { ruleset: { combat_mode: 'tactical', readying_takes_action: false } },
  });
  const tableId = setup.table.id;
  const wren = (setup.game as GameState).seats[0]?.member_id ?? '';
  await send(ruth.client, tableId, { command_type: 'grant_item', character_id: wren, item_id: 'short_bow' });
  await enterDungeon(sam.client, tableId, 'priory');
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: wren,
    item_id: 'torch',
    until_lit: true,
  });
  await meetGoblinsUpTheCorridor({ ruth, tableId });
  await openTable(sam.page, setup.path);
  await encounterPanel(sam.page)
    .getByRole('button', { name: /^Fight/ })
    .click();
  await sam.page.getByRole('button', { name: 'Start round 1' }).click();

  const turn = sam.page.getByRole('region', { name: "Wren's turn" });
  await expect(turn).toBeVisible();
  const trigger = turn.getByRole('button', { name: /^Ready an item/ });
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  await sam.page.getByRole('menuitem', { name: /^Short bow/ }).click();
  // A free readying ends no phase, so nothing asks first, and Wren keeps her turn.
  await expect(sam.page.getByRole('alertdialog')).toHaveCount(0);
  await expect
    .poll(async () => wielded(await sam.client.getGame(tableId), 'Wren'))
    .toEqual(['sword', 'short_bow']);
  // Wren can still ready the shield, so the trigger stays, and focus comes back to it once the turn settles.
  await expect(trigger).toBeEnabled();
  await expect(trigger).toBeFocused();
  // By keyboard, Wren readies the shield again, which puts the bow away, and focus comes back the same way.
  await sam.page.keyboard.press('Enter');
  await expect(sam.page.getByRole('menu')).toBeVisible();
  await sam.page.keyboard.type('Shield');
  await expect(sam.page.getByRole('menuitem', { name: /^Shield/ })).toBeFocused();
  await sam.page.keyboard.press('Enter');
  await expect.poll(async () => wielded(await sam.client.getGame(tableId), 'Wren')).toEqual(['sword']);
  await expect(trigger).toBeFocused();
  await expect(turn).toBeVisible();
  await expect(
    sam.page.getByRole('region', { name: 'Party' }).getByRole('button', { name: /^Wren(,|$)/ }),
  ).not.toHaveAccessibleName('Wren, done');
});
