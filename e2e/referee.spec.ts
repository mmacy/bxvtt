/**
 * Referee tools: the lens switch, the key that follows the party, the story (quests, flags, gates, and triggers),
 * the quick actions (items, coins, monsters, placing the party, doors, ending an encounter), a generator, the full
 * command console, saves, and seats and the caller. Each test has a referee (Ruth) and a player (Sam) in their own
 * browsers.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Locator, Page } from '@playwright/test';
import { seriousViolations, describeViolations } from './support/a11y';
import { REPO_ROOT } from './support/env';
import { findRawText } from './support/feed-text';
import { expect, test, type Actor, type Crew } from './support/fixtures';
import {
  DOOR_PROMPT,
  PLACE_PROMPT,
  choose,
  openFromTableMenu,
  openQuickAction,
  openRefereeSection,
  screenshot,
  search,
  showIds,
} from './support/referee';
import { dungeonTable, lightTorch, openScene, scenePanel } from './support/map';
import {
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
  waitForGame,
  type SetupResult,
} from './support/table';

interface Table extends SetupResult {
  ruth: Actor;
  sam: Actor;
  tableId: string;
}

/** Ruth referees and plays Clarence, and Sam plays Flarg and Tinks, in The Drowned Bell's first room. */
async function bellTable(crew: Crew): Promise<Table> {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Tinks', classId: 'thief' },
      { owner: ruth, name: 'Clarence', classId: 'cleric' },
    ],
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  await openTable(ruth.page, setup.path);
  await openTable(sam.page, setup.path);
  return { ...setup, ruth, sam, tableId };
}

/** Flarg's gold: the first party member's purse, from a player view's party. */
function flargGold(party: { inventory: Record<string, unknown> }[]): number {
  const purse = party[0]?.inventory.purse as { gp?: number } | undefined;
  return purse?.gp ?? 0;
}

/**
 * The lines of a panel's text that read like code: IDs, snake_case keys, and coordinates. A flag key or value in a
 * `Literal` (a `code` element) is exempt, because the referee reads and types it exactly as the adventure writes it.
 */
async function rawLines(panel: Locator): Promise<string[]> {
  const text = await panel.evaluate((element) => {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const code of copy.querySelectorAll('code')) code.textContent = 'literal';
    document.body.append(copy);
    const lines = copy.innerText;
    copy.remove();
    return lines;
  });
  return findRawText(text.split('\n')).map((found) => `${found.kind} "${found.match}" in: ${found.line}`);
}

/** The mode badge in the top bar, such as "Exploring". */
function modeBadge(page: Page, mode: string) {
  return page.getByRole('banner').getByText(mode, { exact: true });
}

test.describe('referee tools', () => {
  test('the lens switch hides the referee tools, and the key follows the party', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const now = await openRefereeSection(ruth.page, 'now');
    await expect(now).toContainText('A flight of worn steps');
    // The level's guidance keeps the line breaks its author wrote.
    await expect(now.getByText(/^The undercroft belongs to two small factions/)).toHaveCSS(
      'white-space',
      'pre-line',
    );
    // The wandering monster table has one row per entry, with its range of rolls (R-519).
    await expect(now.getByRole('row', { name: '1 to 3 Giant rats 1d6' })).toBeVisible();
    await expect(now.getByRole('row').filter({ hasText: 'Giant rats' })).toHaveCount(1);
    await screenshot(ruth.page, 'referee-now');
    const dock = ruth.page.getByRole('tabpanel', { name: 'Referee', exact: true });
    await expect(dock).toContainText('Gatehouse stair');
    await expect(ruth.page.getByText('Referee map')).toBeVisible();
    // A player has no referee tab and no referee map.
    await expect(sam.page.getByRole('tab', { name: 'Referee', exact: true })).toHaveCount(0);
    await expect(sam.page.getByText('Referee map')).toHaveCount(0);

    // The party walks to the chapter house, and the key turns to it without a click.
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 12, y: 12 });
    await expect(dock).toContainText('Chapter house');
    await expect(now).toContainText('An eight-sided hall');
    // D-401: with "Show IDs" off, the panel names everything in words.
    expect(await rawLines(now), 'Here and now should read in words').toEqual([]);
    await expect(dock).not.toContainText('cell 12, 12');
    const key = await openRefereeSection(ruth.page, 'key');
    await expect(key.getByRole('heading', { name: /^Chapter house.*Party/ })).toBeVisible();
    await screenshot(ruth.page, 'referee-key');
    const story = await openRefereeSection(ruth.page, 'story');
    await expect(story).toContainText('Report to Reeve Tamsin Hale');
    expect(await rawLines(story), 'Quests, flags, gates, and triggers should read in words').toEqual([]);
    // Flags read by their keys with "Show IDs" off, and trigger IDs stay hidden.
    await expect(story.getByRole('button', { name: 'priory.gashnak Not set' })).toBeVisible();
    await expect(story).not.toContainText('gashnak_falls');
    await screenshot(ruth.page, 'referee-story');
    const log = await openRefereeSection(ruth.page, 'log');
    expect(await rawLines(log), 'The log behind the screen should read in words').toEqual([]);
    await screenshot(ruth.page, 'referee-log');
    // The switch shows the IDs and the cell for a referee who wants them.
    await showIds(ruth.page, true);
    await expect(dock).toContainText('cell 12, 12');
    await openRefereeSection(ruth.page, 'story');
    await expect(story).toContainText('gashnak_falls');
    await screenshot(ruth.page, 'referee-story-ids');
    await showIds(ruth.page, false);
    await expect(dock).not.toContainText('cell 12, 12');

    // With the lens off, the referee sees what the players see.
    const lens = ruth.page.getByRole('switch', { name: 'Referee lens' });
    await lens.click();
    await expect(lens).not.toBeChecked();
    await expect(ruth.page.getByRole('tab', { name: 'Referee', exact: true })).toHaveCount(0);
    await expect(ruth.page.getByText('Referee map')).toHaveCount(0);
    // The lens is a display preference, so it survives a reload.
    await ruth.page.reload();
    await expect(ruth.page.getByRole('switch', { name: 'Referee lens' })).not.toBeChecked();
    await ruth.page.getByRole('switch', { name: 'Referee lens' }).click();
    await expect(ruth.page.getByRole('tab', { name: 'Referee', exact: true })).toBeVisible();
  });

  test('the referee reads a treasure’s referee notes in the area key, and a player in the room doesn’t', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const note = 'The clay bottle in the altar cloth holds the potion of healing.';
    const description = 'Two silver candlesticks stand on the altar beside two small stoppered flasks';
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 17, y: 12 });

    // The referee's key for the chapel shows what the players read and, apart from it, the referee notes.
    const now = await openRefereeSection(ruth.page, 'now');
    await expect(now).toContainText('A narrow chapel that the looters never reached');
    const treasure = now
      .getByRole('listitem')
      .filter({ hasText: 'Players read' })
      .filter({ hasText: description });
    await expect(treasure).toBeVisible();
    const notes = treasure.getByRole('region', { name: 'Referee notes' });
    await expect(notes).toContainText(note);
    await expect(treasure.getByText('Still here', { exact: true })).toBeVisible();
    // The scene panel is the players' view for everyone, so even the referee's copy has no notes.
    const ruthScene = ruth.page.getByRole('region', { name: 'Current location', exact: true });
    await expect(ruthScene.getByText(new RegExp(description))).toBeVisible();
    await expect(ruthScene.getByText(note)).toHaveCount(0);

    // Sam stands in the same room and reads the altar's description, but not the notes.
    const scene = sam.page.getByRole('region', { name: 'Current location' });
    await expect(scene.getByRole('heading', { name: 'Chapel of Saint Corvane' })).toBeVisible();
    await expect(scene.getByText(new RegExp(description))).toBeVisible();
    await expect(sam.page.getByText(note)).toHaveCount(0);
    expect(await sam.page.content()).not.toContain('clay bottle in the altar cloth holds');
    await screenshot(ruth.page, 'referee-notes');
  });

  test('the referee disarms a room trap and arms it again, and the player’s scene follows', async ({
    crew,
  }) => {
    const { ruth, sam, table } = await dungeonTable(crew, { seed: 4 });
    const scene = scenePanel(sam.page);
    await lightTorch(sam.page);
    await openScene(sam.page);

    // With this seed, Flarg's first search of the scriptorium finds its trap.
    await placeParty(ruth.client, table.id, { dungeon: 'priory', level: 1, x: 9, y: 3, facing: 'east' });
    await send(sam.client, table.id, {
      command_type: 'search',
      character_id: 'character-0001',
      kind: 'room_traps',
    });
    const header = scene.getByRole('heading', { name: 'Scriptorium' }).locator('xpath=ancestor::header');
    await expect(header.getByText('Trapped', { exact: true })).toBeVisible();

    // The referee's key shows the room trap as found, and the control reads Armed.
    const now = await openRefereeSection(ruth.page, 'now');
    const control = now.getByRole('radiogroup', { name: 'Room trap state' });
    await expect(control.getByRole('radio', { name: 'Armed', exact: true })).toBeChecked();
    await expect(now.getByText('Found', { exact: true })).toBeVisible();

    await control.getByRole('radio', { name: 'Disarmed', exact: true }).click();
    await expect(control.getByRole('radio', { name: 'Disarmed', exact: true })).toBeChecked();
    // Focus stays on the option just chosen while the command runs and after it settles.
    await expect(control.getByRole('radio', { name: 'Disarmed', exact: true })).toBeFocused();
    await expect(now.getByRole('status')).toContainText('The referee disarms the trap in the scriptorium.');
    await expect(now.getByText('Arming it again makes the party forget they found it.')).toBeVisible();
    await screenshot(ruth.page, 'referee-trap-disarmed');
    // The player's scene reads Trap disarmed, and the player has no control for it.
    await expect(header.getByText('Trap disarmed', { exact: true })).toBeVisible();
    await expect(header.getByText('Trapped', { exact: true })).toHaveCount(0);
    await expect(sam.page.getByRole('radiogroup', { name: 'Room trap state' })).toHaveCount(0);

    await control.getByRole('radio', { name: 'Armed', exact: true }).click();
    await expect(control.getByRole('radio', { name: 'Armed', exact: true })).toBeChecked();
    await expect(control.getByRole('radio', { name: 'Armed', exact: true })).toBeFocused();
    // The party forgets the trap, so the badge is gone and the referee's key reads Not found.
    await expect(header.getByText(/^Trap/)).toHaveCount(0);
    await expect(now.getByText('Not found', { exact: true }).first()).toBeVisible();
    await expect(now.getByText('Arming it again makes the party forget they found it.')).toHaveCount(0);
    await screenshot(ruth.page, 'referee-trap-armed');
  });

  test('a door to a room the referee disarmed reads Trap disarmed in the player’s scene', async ({
    crew,
  }) => {
    const { ruth, sam, table } = await dungeonTable(crew, { seed: 4 });
    const scene = scenePanel(sam.page);
    await send(sam.client, table.id, {
      command_type: 'light_source',
      character_id: 'character-0001',
      item_id: 'torch',
    });
    // The relic vault's room trap springs when its door opens, so the engine marks that door once the party knows of
    // the trap. With this seed, Flarg's search from the cell below the door finds it.
    await placeParty(ruth.client, table.id, { dungeon: 'priory', level: 2, x: 27, y: 9, facing: 'north' });
    await send(sam.client, table.id, {
      command_type: 'search',
      character_id: 'character-0001',
      kind: 'room_traps',
    });
    await openScene(sam.page);
    const door = scene.getByText('A door to the north is closed.').locator('xpath=ancestor::li');
    await expect(door.getByText('Trapped', { exact: true })).toBeVisible();

    // The referee disarms the room's trap, and the door reads the new state without a line in the player's feed.
    await send(ruth.client, table.id, {
      command_type: 'set_trap_state',
      dungeon_id: 'priory',
      level_number: 2,
      area_id: 'relic_vault',
      state: 'disarmed',
    });
    await expect(door.getByText('Trap disarmed', { exact: true })).toBeVisible();
    await expect(door.getByText('Trapped', { exact: true })).toHaveCount(0);
    await screenshot(sam.page, 'door-trap-disarmed');

    // Arming it again makes the party forget the trap, so the door has no mark.
    await send(ruth.client, table.id, {
      command_type: 'set_trap_state',
      dungeon_id: 'priory',
      level_number: 2,
      area_id: 'relic_vault',
      state: 'armed',
    });
    await expect(door.getByText(/^Trap/)).toHaveCount(0);
  });

  test('the referee gives an item and coins, and the player sees them', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const before = await sam.client.getGame(tableId);
    const goldBefore = flargGold(before.view.party);

    const items = await openQuickAction(ruth.page, 'Give or take an item');
    await choose(ruth.page, items.getByRole('combobox', { name: 'Receiver' }), 'Flarg');
    await search(ruth.page, items.getByRole('combobox', { name: 'Item' }), 'rope', /^Rope/);
    await items.getByRole('button', { name: 'Grant item' }).click();
    await expect
      .poll(async () => JSON.stringify((await sam.client.getGame(tableId)).view.party[0]?.inventory))
      .toContain('rope');

    const coins = await openQuickAction(ruth.page, 'Give or take coins');
    await choose(ruth.page, coins.getByRole('combobox', { name: 'Receiver' }), 'Flarg');
    // A grant that takes Flarg past what he can carry says so before the referee sends it, and 25 gp doesn't.
    const gold = coins.getByRole('spinbutton', { name: 'Gold pieces' });
    await gold.fill('5000');
    await gold.press('Tab');
    await expect(coins.getByText('Flarg could carry too much to move with these coins.')).toBeVisible();
    await gold.fill('25');
    await gold.press('Tab');
    await expect(coins.getByText(/could carry too much to move/)).toHaveCount(0);
    await coins.getByRole('button', { name: 'Grant coins' }).click();
    await expect
      .poll(async () => flargGold((await sam.client.getGame(tableId)).view.party))
      .toBe(goldBefore + 25);

    // Sam reads both on Flarg's sheet. The row's description says who plays her.
    await sam.page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await sam.page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Flarg', exact: true })
      .click();
    const sheet = sam.page.getByRole('dialog', { name: /Flarg/ });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await expect(sheet.getByRole('tabpanel', { name: 'Inventory' }).getByText(/rope/i).first()).toBeVisible();

    // D-017: the referee's copy of a sheet with nothing hidden has no empty "Referee only" box.
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Party' })
      .click();
    await ruth.page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Flarg', exact: true })
      .click();
    const refereeSheet = ruth.page.getByRole('dialog', { name: /Flarg/ });
    await expect(refereeSheet).toBeVisible();
    await expect(refereeSheet.getByText('Referee only')).toHaveCount(0);
    await expect(refereeSheet).not.toContainText('adds nothing hidden');
  });

  test('the referee records who carries a significant amount of treasure, and the rate follows', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const rateOf = async (name: string) =>
      (await sam.client.getGame(tableId)).view.party.find((m) => m.name === name)?.movement_rate_feet;
    const before = await rateOf('Flarg');
    expect(before).toBeGreaterThan(0);

    const action = await openQuickAction(ruth.page, 'Carrying treasure');
    await expect(
      action.getByText('Members who carry a significant amount of treasure move more slowly.'),
    ).toBeVisible();
    const flarg = action.getByRole('switch', { name: 'Flarg carries treasure' });
    await expect(flarg).not.toBeChecked();
    await expect(action.getByRole('switch')).toHaveCount(3);
    await flarg.click();
    await expect(flarg).toBeChecked();
    await expect.poll(() => rateOf('Flarg')).toBeLessThan(before ?? 0);
    // The rate beside the name follows the view, not the click.
    const after = await rateOf('Flarg');
    await expect(action.getByText(`${after}′`, { exact: true })).toBeVisible();
    await screenshot(ruth.page, 'carrying-treasure-referee');

    await flarg.click();
    await expect(flarg).not.toBeChecked();
    await expect.poll(() => rateOf('Flarg')).toBe(before);
  });

  test('the referee spawns monsters, and ends the encounter by coming to terms', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const spawn = await openQuickAction(ruth.page, 'Spawn monsters');
    await search(ruth.page, spawn.getByRole('combobox', { name: 'Monster' }), 'goblin', /^Goblin/);
    await spawn.getByRole('radio', { name: 'Exactly' }).click();
    await spawn.getByRole('spinbutton', { name: 'How many monsters' }).fill('2');
    await spawn.getByRole('button', { name: '120 feet' }).click();
    await spawn.getByRole('button', { name: 'Spawn', exact: true }).click();
    // Goblins may talk or charge, so the table meets them in an encounter or a battle.
    await expect(modeBadge(sam.page, 'Encounter').or(modeBadge(sam.page, 'Battle'))).toBeVisible();
    await expect(modeBadge(ruth.page, 'Encounter').or(modeBadge(ruth.page, 'Battle'))).toBeVisible();
    await expect
      .poll(async () => (await sam.client.getGame(tableId)).view.encounter?.groups.length ?? 0)
      .toBe(1);

    const end = await openQuickAction(ruth.page, 'End encounter');
    await end.getByRole('radio', { name: /^Came to terms/ }).click();
    await end.getByRole('button', { name: 'End encounter' }).click();
    await expect(modeBadge(sam.page, 'Exploring')).toBeVisible();
    await expect(modeBadge(ruth.page, 'Exploring')).toBeVisible();
  });

  test('the referee places the party by picking a cell, and changes a door', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const place = await openQuickAction(ruth.page, 'Place the party');
    // Placing the party in an area says what it skips (R-527).
    await place.getByRole('radio', { name: 'Area' }).click();
    await expect(place).toContainText('Placing the party skips keyed monsters and room triggers.');
    await place.getByRole('radio', { name: 'Cell' }).click();
    // A keyboard user presses the button, and the pick focuses the map with its cursor on the party's cell. Two
    // cells north is still the gatehouse stair.
    const pick = place.getByRole('button', { name: 'Pick a cell on the map' });
    await pick.focus();
    await ruth.page.keyboard.press('Enter');
    await expect(ruth.page.getByText(PLACE_PROMPT)).toBeVisible();
    const map = ruth.page.getByRole('application', { name: /^Dungeon map/ });
    await expect(map).toBeFocused();
    await expect(ruth.page.getByText(/Press Enter to choose this square/)).toBeAttached();
    await ruth.page.keyboard.press('ArrowUp');
    await ruth.page.keyboard.press('ArrowUp');
    await expect(ruth.page.getByText(/2 squares north of the party/)).toBeAttached();
    await ruth.page.keyboard.press('Enter');
    await expect(ruth.page.getByText(PLACE_PROMPT)).toHaveCount(0);
    // The pick reads in words, and "Show IDs" adds the cell.
    await expect(place.getByText(/^Level 1, (Gatehouse stair|on the way)$/)).toBeVisible();
    await showIds(ruth.page, true);
    const picked = place.getByText(/^Level 1, .+ · cell \d+, \d+$/);
    await expect(picked).toBeVisible();
    const [, x, y] = /cell (\d+), (\d+)/.exec((await picked.textContent()) ?? '') ?? [];
    expect([x, y]).toEqual(['14', '21']);
    await showIds(ruth.page, false);
    await place.getByRole('button', { name: 'Place party' }).click();
    const moved = await waitForGame(
      sam.client,
      tableId,
      (game) =>
        game.view.location?.kind === 'dungeon' &&
        game.view.location.position?.[0] === Number(x) &&
        game.view.location.position?.[1] === Number(y),
      'the party should stand on the picked cell',
    );
    expect(moved.mode).toBe('exploring');
    await expect(sam.page.getByText(`The party is at ${x}, ${y}`)).toBeAttached();

    // The stuck door between the cloister walk and the chapter house, entered by its cell and side.
    await screenshot(ruth.page, 'referee-place-party');
    const door = await openQuickAction(ruth.page, 'Change a door');
    // The door pick works from the keyboard too: Enter picks the side of the party's cell under the cursor.
    await door.getByRole('button', { name: 'Pick a door on the map' }).focus();
    await ruth.page.keyboard.press('Enter');
    await expect(ruth.page.getByText(DOOR_PROMPT)).toBeVisible();
    await expect(ruth.page.getByRole('application', { name: /^Dungeon map/ })).toBeFocused();
    await expect(ruth.page.getByText(/North side: .*Enter to choose this edge/)).toBeAttached();
    await ruth.page.keyboard.press('Enter');
    await expect(door.getByRole('spinbutton', { name: 'Column' })).toHaveValue('14');
    await expect(door.getByRole('spinbutton', { name: 'Row' })).toHaveValue('21');
    await expect(door.getByRole('combobox', { name: 'Side of the cell' })).toContainText('North');
    // Then the referee types the stuck door's cell and side instead.
    await choose(ruth.page, door.getByRole('combobox', { name: 'Dungeon' }), /priory/);
    await door.getByRole('spinbutton', { name: 'Level' }).fill('1');
    await door.getByRole('spinbutton', { name: 'Column' }).fill('12');
    await door.getByRole('spinbutton', { name: 'Row' }).fill('9');
    await choose(ruth.page, door.getByRole('combobox', { name: 'Side of the cell' }), 'South');
    await door.getByRole('radiogroup', { name: 'Open' }).getByRole('radio', { name: 'Yes' }).click();
    await door.getByRole('button', { name: 'Set door' }).click();
    await expect
      .poll(async () => JSON.stringify((await ruth.client.getRefereeState(tableId)).dungeon_state.doors))
      .toMatch(/"priory:1:(12,9:south|12,10:north)":\{"open":true/);
  });

  test('the referee rolls on a generator and sends a command from the full console', async ({ crew }) => {
    const { ruth, sam } = await bellTable(crew);
    const tables = await openRefereeSection(ruth.page, 'tables');
    await tables
      .getByRole('radio', { name: 'Treasure' })
      .or(tables.getByRole('button', { name: 'Treasure', exact: true }))
      .click();
    await tables.getByRole('button', { name: 'Roll treasure' }).click();
    await expect(tables.getByText(/^Seed \d+$/)).toBeVisible();
    await screenshot(ruth.page, 'referee-generator');

    const console = await openRefereeSection(ruth.page, 'commands');
    await console.getByRole('searchbox', { name: 'Search commands' }).fill('note');
    await console.getByRole('button', { name: /^Record a note/ }).click();
    const form = console.getByRole('form', { name: 'Record a note' });
    await form.getByRole('textbox').first().fill('The goblins owe the kobolds three eels.');
    await form.getByRole('button', { name: /Record/ }).click();
    const log = await openRefereeSection(ruth.page, 'log');
    await expect(log.getByText(/three eels/)).toBeVisible();
    // A note behind the screen never reaches the player's feed.
    await sam.page.getByRole('tab', { name: /^Feed/ }).click();
    await expect(sam.page.getByRole('region', { name: 'Feed entries' })).not.toContainText('three eels');
  });

  test('hover help says what a control does and why a command is unavailable in this mode', async ({
    crew,
  }) => {
    const { ruth } = await bellTable(crew);
    // The party is exploring, so no encounter is open. The button says why, in a tooltip and in the text beside it.
    const actions = await openRefereeSection(ruth.page, 'actions');
    await actions.getByRole('button', { name: /^End encounter/ }).click();
    const region = actions.getByRole('region', { name: /^End encounter/ });
    const end = region.getByRole('button', { name: 'End encounter' });
    await expect(end).toHaveAttribute('aria-disabled', 'true');
    const reason = /^You can end the encounter only (during|while) /;
    await end.hover();
    await expect(ruth.page.getByRole('tooltip')).toHaveText(reason);
    await expect(region.getByText(reason)).toBeVisible();
    await screenshot(ruth.page, 'referee-hover-help-reason');
    // A control the label doesn't explain gets a tooltip.
    const tables = await openRefereeSection(ruth.page, 'tables');
    const room = tables.getByRole('button', { name: 'Room', exact: true });
    // The tooltip's text is the button's description, which is what a screen reader reads after the name.
    await expect(room).toHaveAccessibleDescription("Roll a room's contents for a dungeon level");
  });

  test('the referee creates, renames, exports, and restores a save', async ({ crew }, testInfo) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const saves = await openFromTableMenu(ruth.page, 'Saves');
    // D-404: the autosave from entering the priory names it in the middle of a sentence.
    await expect(saves.getByText("Entered the priory on Corvane's Holm", { exact: true })).toBeVisible();
    await expect(saves.getByText("Entered The priory on Corvane's Holm", { exact: true })).toHaveCount(0);
    await saves.getByRole('textbox', { name: 'Save label' }).fill('At the gatehouse');
    await saves.getByRole('button', { name: 'Save game' }).click();
    const list = saves.getByRole('list', { name: 'Saved games' });
    const row = list.getByRole('listitem').filter({ hasText: 'At the gatehouse' });
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: 'More actions for At the gatehouse' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Rename' }).click();
    await list.getByRole('textbox', { name: 'Save name' }).fill('Before the guardroom');
    await list.getByRole('button', { name: 'Rename' }).click();
    const renamed = list.getByRole('listitem').filter({ hasText: 'Before the guardroom' });
    await expect(renamed).toBeVisible();
    await screenshot(ruth.page, 'referee-saves');
    // D-403: each restore button names its save.
    await expect(list.getByRole('button', { name: 'Restore', exact: true })).toHaveCount(0);
    await expect(list.getByRole('button', { name: 'Restore Before the guardroom' })).toBeVisible();
    await expect(
      list.getByRole('button', { name: "Restore Entered the priory on Corvane's Holm" }),
    ).toBeVisible();
    // D-009: the list holds list items only, so axe finds nothing serious in the dialog.
    const violations = await seriousViolations(ruth.page, testInfo, 'saves', '[role="dialog"]');
    expect(describeViolations(violations)).toEqual([]);
    await expect
      .poll(async () => (await sam.client.listSaves(tableId)).items.map((s) => s.label))
      .toContain('Before the guardroom');

    const download = ruth.page.waitForEvent('download');
    await renamed.getByRole('button', { name: 'More actions for Before the guardroom' }).click();
    await ruth.page.getByRole('menuitem', { name: 'Export save' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.json$/);

    // The party moves on, and the referee takes the table back to the save.
    await ruth.page.keyboard.press('Escape');
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 12, y: 12 });
    await expect(sam.page.getByText('The party is at 12, 12')).toBeAttached();
    const again = await openFromTableMenu(ruth.page, 'Saves');
    await again.getByRole('button', { name: 'Restore Before the guardroom' }).click();
    const confirm = ruth.page.getByRole('alertdialog', { name: 'Restore “Before the guardroom”?' });
    await confirm.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    await waitForGame(
      sam.client,
      tableId,
      (game) => game.view.location?.kind === 'dungeon' && game.view.location.position?.[1] === 23,
      'the restored game should put the party back on the gatehouse stair',
    );
    // Sam's open page follows the table to the restored game.
    await expect(sam.page.getByText('The party is at 14, 23')).toBeAttached();
    await expect(sam.page.getByRole('region', { name: 'Current location' })).toContainText('Gatehouse stair');
  });

  test('a seat and the caller change for the player at once', async ({ crew }) => {
    const { ruth, sam } = await bellTable(crew);
    await expect(sam.page.getByText('You are the caller')).toBeVisible();
    const actions = sam.page.getByRole('toolbar', { name: 'Party actions' });
    await expect(actions.getByRole('button', { name: 'Search' })).toBeEnabled();

    const seats = await openFromTableMenu(ruth.page, 'Seats and caller');
    await choose(ruth.page, seats.getByRole('combobox', { name: 'Who plays Tinks' }), /^Ruth/);
    await choose(ruth.page, seats.getByRole('combobox', { name: 'Caller' }), 'Ruth');
    await screenshot(ruth.page, 'referee-seats');

    // Sam's screen changes without a reload: Ruth calls, and Tinks is hers.
    await expect(sam.page.getByText('Ruth is the caller').first()).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Search' })).toBeDisabled();
    const order = sam.page.getByRole('list', { name: 'Marching order' });
    await expect(order.getByRole('listitem').filter({ hasText: 'Tinks' })).toContainText('Ruth');
    await expect(order.getByRole('listitem').filter({ hasText: 'Flarg' })).toContainText('Yours');
  });

  test('the caller on a phone: the dot opens its tooltip from the keyboard, and no caller reads "No caller"', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    await sam.page.setViewportSize({ width: 390, height: 844 });
    const dot = sam.page.getByRole('img', { name: 'You are the caller' });
    await dot.focus();
    await sam.page.keyboard.press('Shift+Tab');
    await sam.page.keyboard.press('Tab');
    await expect(dot).toBeFocused();
    await expect(sam.page.getByRole('tooltip')).toHaveText('You are the caller');
    // Tooltips that close while they are still opening, as when someone holds Tab, don't stay on screen.
    for (let i = 0; i < 6; i += 1) await sam.page.keyboard.press('Shift+Tab');
    await expect.poll(() => sam.page.getByRole('tooltip').count()).toBeLessThanOrEqual(1);

    await ruth.client.updateTable(tableId, { settings: { caller_user_id: null } });
    await expect(sam.page.getByText('No caller', { exact: true })).toBeVisible();
    await sam.page.setViewportSize({ width: 1440, height: 900 });
    await expect(sam.page.getByText('No caller', { exact: true })).toBeHidden();
    await expect(sam.page.getByText('No caller. The referee moves the party.')).toBeVisible();
  });
});

/**
 * The Drowned Bell with two invented additions: a trigger that waits for `priory.prior` to read `laid_to_rest`,
 * and the author's guidance for running it.
 */
function bellWithAWaitingTrigger(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: { name: string; triggers: unknown[] };
  };
  document.payload.name = 'The Drowned Bell, with a quiet bell';
  document.payload.triggers.push({
    id: 'bell_quiets',
    when: { pattern_type: 'flag_set', key: 'priory.prior', value: 'laid_to_rest' },
    conditions: [],
    repeatable: false,
    consequences: [],
    narrative: {
      fired: 'The bell stops tolling.',
      guidance: 'Let the silence sit for a moment.\nThen describe the water going still.',
    },
  });
  return document as unknown as AdventureDocument;
}

/** The panel of one section of the Story tab, such as "Flags". */
function storySection(story: Locator, name: string): Locator {
  return story
    .locator('section')
    .filter({ has: story.page().getByRole('heading', { name, level: 3, exact: true }) });
}

test.describe('the story', () => {
  test('the referee finds a flag, sets it to the adventure’s value, and the trigger waiting on it fires', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
      start: false,
    });
    const tableId = setup.table.id;
    const listing = await ruth.client.uploadAdventure(tableId, bellWithAWaitingTrigger());
    await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, setup.path);
    await openTable(sam.page, setup.path);

    const story = await openRefereeSection(ruth.page, 'story');
    await story
      .getByRole('searchbox', { name: 'Search quests, flags, gates, and triggers' })
      .fill('priory.prior');
    const flags = storySection(story, 'Flags');
    await expect(flags.getByText('1 of 4', { exact: true })).toBeVisible();
    await flags.getByRole('button', { name: /^priory\.prior/ }).click();
    await expect(flags.getByText('Fires the trigger Bell quiets.')).toBeVisible();
    await screenshot(ruth.page, 'referee-story-flag');
    await flags.getByRole('button', { name: 'Set priory.prior to "laid_to_rest"' }).click();
    const after = await waitForGame(
      ruth.client,
      tableId,
      (game) => game.referee?.fired_triggers.includes('bell_quiets') ?? false,
      'setting the flag should fire the trigger that waits on it',
    );
    expect(after.referee?.flags['priory.prior']).toBe('laid_to_rest');
    await expect(flags.getByRole('button', { name: /^priory\.prior/ })).not.toContainText('No match');

    // The trigger is in the same search, fired, with the author's guidance and its line breaks.
    const triggers = storySection(story, 'Triggers');
    const quiets = triggers.getByRole('button', { name: /^Bell quiets/ });
    await expect(quiets).toContainText('Fired');
    await quiets.click();
    await expect(triggers.getByRole('heading', { name: 'Guidance' })).toBeVisible();
    await expect(triggers.getByText(/^Let the silence sit for a moment\./)).toHaveCSS(
      'white-space',
      'pre-line',
    );
    await expect(triggers.getByRole('button', { name: 'Mark fired' })).toHaveCount(0);

    // A value typed by hand that the adventure never uses says so.
    await flags.getByRole('button', { name: 'Set another value' }).click();
    await flags.getByRole('textbox', { name: /Value/ }).fill('laid to rest');
    await flags.getByRole('button', { name: 'Set flag' }).click();
    await expect(flags.getByRole('button', { name: /^priory\.prior/ })).toContainText('No match');

    // The referee log names the flag by its key and the trigger by the Story tab's title.
    const log = await openRefereeSection(ruth.page, 'log');
    await expect(log.getByText('The referee sets priory.prior to "laid_to_rest".')).toBeVisible();
    // What sets and checks the flag shows under the line, with no toggle to open first.
    await expect(log.getByText(/^Also set by the trigger Prior falls\./).first()).toBeVisible();
    await expect(log.getByRole('button', { name: /^Show the dice: The referee sets/ })).toHaveCount(0);
    await expect(log.getByText(/^Trigger fired: Bell quiets\. The bell stops tolling\./)).toBeVisible();

    // None of it reaches the player.
    const html = await sam.page.content();
    for (const secret of ['priory.prior', 'Bell quiets', 'bell_quiets', 'Let the silence sit']) {
      expect(html, `a player's page must not contain ${secret}`).not.toContain(secret);
    }
  });

  test('the referee follows a flag from a trigger, sets the flag a gate needs, and searches on a phone', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    const tableId = setup.table.id;
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, setup.path);
    const story = await openRefereeSection(ruth.page, 'story');

    // Each trigger reads by its title, with what fires it under the title.
    const triggers = storySection(story, 'Triggers');
    const sluice = triggers.getByRole('button', { name: /^Sluice runs/ });
    await expect(sluice).toContainText('The party enters the sluice room');
    await sluice.click();
    await triggers.getByRole('button', { name: 'priory.sluice', exact: true }).click();
    const flagHeader = storySection(story, 'Flags').getByRole('button', { name: /^priory\.sluice/ });
    await expect(flagHeader).toBeFocused();
    await expect(flagHeader).toHaveAttribute('aria-expanded', 'true');
    // The link brings the header to the top, below the search field and not under it.
    await expect
      .poll(async () => {
        const field = await story.getByRole('searchbox').boundingBox();
        const header = await flagHeader.boundingBox();
        return field && header ? header.y - (field.y + field.height) : -1;
      })
      .toBeGreaterThanOrEqual(8);

    // The gates section lists every gate, including one on stairs that no area's doors show.
    const gates = storySection(story, 'Gates');
    await expect(gates.getByRole('heading', { level: 3 })).toHaveText([
      'Gates',
      /^Door to the chapel of Saint Corvane/,
      /^Door to the prior's study/,
      /^Stairs down in the flooded stair/,
    ]);
    await gates.getByRole('button', { name: /^Stairs down in the flooded stair/ }).click();
    await expect(gates.getByText('Now: not set.')).toBeVisible();
    await expect(gates.getByRole('button', { name: 'Show on map' })).toBeVisible();
    await screenshot(ruth.page, 'referee-story-gate');
    const setOpen = gates.getByRole('button', { name: 'Set priory.sluice to "open"' });
    await setOpen.focus();
    await ruth.page.keyboard.press('Enter');
    await waitForGame(
      ruth.client,
      tableId,
      (game) => game.referee?.flags['priory.sluice'] === 'open',
      'the gate’s button should set its flag',
    );
    await expect(gates.getByText(/^Now: open\.$/)).toBeVisible();
    // Focus stays on the button through the command, so the next Tab continues from the gate.
    await expect(setOpen).toBeFocused();

    // On a phone, the search stays in view while the triggers scroll, and nothing scrolls sideways.
    await ruth.page.setViewportSize({ width: 390, height: 844 });
    await ruth.page.getByRole('button', { name: 'Open table panels' }).click();
    const phone = await openRefereeSection(ruth.page, 'story');
    const searchbox = phone.getByRole('searchbox', { name: 'Search quests, flags, gates, and triggers' });
    await storySection(phone, 'Triggers')
      .getByRole('button', { name: /^Prior falls/ })
      .scrollIntoViewIfNeeded();
    await expect(searchbox).toBeInViewport();
    const searchTop = (await searchbox.boundingBox())?.y ?? 0;
    const panelTop = (await phone.boundingBox())?.y ?? 0;
    expect(searchTop - panelTop).toBeLessThan(40);
    expect(await ruth.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    await screenshot(ruth.page, 'referee-story-phone');

    // Show on map closes the drawer, so the map it moved is on screen.
    const phoneGates = storySection(phone, 'Gates');
    await phoneGates.getByRole('button', { name: /^Stairs down in the flooded stair/ }).click();
    await phoneGates.getByRole('button', { name: 'Show on map' }).click();
    await expect(ruth.page.getByRole('dialog', { name: 'Table panels' })).toBeHidden();
  });
});
