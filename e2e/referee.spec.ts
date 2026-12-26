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
import { BELL_TEXT_MARKERS, SAMPLE_REFEREE_NOTES, findLeaks } from './support/privacy';
import { expect, test, type Actor, type Crew, type PersonOptions } from './support/fixtures';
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
import { encounterPanel, meetGoblinsUpTheCorridor, openFeed } from './support/combat';
import { doorRow, dungeonTable, explorationParty, lightTorch, openScene, scenePanel } from './support/map';
import {
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
  waitForGame,
  type SetupResult,
  openStory,
} from './support/table';

interface Table extends SetupResult {
  ruth: Actor;
  sam: Actor;
  tableId: string;
}

/** Ruth referees and plays Clarence, and Sam plays Flarg and Tinks, in The Drowned Bell's first room. */
async function bellTable(crew: Crew, browser: PersonOptions = {}, seed?: number): Promise<Table> {
  const ruth = await crew.person('Ruth', browser);
  const sam = await crew.person('Sam', browser);
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Tinks', classId: 'thief' },
      { owner: ruth, name: 'Clarence', classId: 'cleric' },
    ],
    ...(seed === undefined ? {} : { seed }),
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
    // The level block is headed by the level's name and shows its notes, clamped to four lines with "Show more".
    // The level has notes, so its guidance stays out of the block.
    const level = now.getByRole('region', { name: 'The Undercroft' });
    await expect(level.getByRole('heading', { level: 3, name: 'The Undercroft' })).toBeVisible();
    await expect(level.getByText('What every room on this level shares:')).toBeVisible();
    await expect(level.getByText('Narration notes')).toHaveCount(0);
    await expect(level).not.toContainText('The Undercroft is damp, close, and lived in');
    const more = level.getByRole('button', { name: 'Show more' });
    await more.click();
    await expect(level.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    await expect(level.getByText('Two small factions share the Undercroft', { exact: false })).toBeVisible();
    // The wandering monster table has one row per entry, with its range of rolls (R-519).
    await expect(now.getByRole('row', { name: '1 to 3 Giant rats 1d6' })).toBeVisible();
    await expect(now.getByRole('row').filter({ hasText: 'Giant rats' })).toHaveCount(1);
    // The check line, the dice that head the table, and the count column read as the spec words them.
    await expect(now.getByText('Wandering monsters: 1 in 6 every 2 turns')).toBeVisible();
    await expect(now.getByRole('columnheader', { name: '1d20' })).toBeVisible();
    await expect(now.getByRole('columnheader', { name: 'Number appearing' })).toBeVisible();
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
    await expect(key.getByRole('heading', { name: /^3 Chapter house.*Party/ })).toBeVisible();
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
      .filter({ has: ruth.page.getByRole('heading', { name: 'Treasure', level: 3 }) })
      .filter({ hasText: description });
    await expect(treasure).toBeVisible();
    await expect(treasure.getByRole('group', { name: 'Players read' })).toContainText(description);
    const notes = treasure.getByRole('group', { name: 'Referee notes' });
    await expect(notes).toContainText(note);
    await expect(treasure.getByText('Still here', { exact: true })).toBeVisible();
    // The scene panel is the players' view for everyone, so even the referee's copy has no notes. With the lens on,
    // it doesn't open by itself, so Ruth opens it.
    const ruthScene = scenePanel(ruth.page);
    await openScene(ruth.page);
    await expect(ruthScene.getByText(new RegExp(description))).toBeVisible();
    await expect(ruthScene.getByText(note)).toHaveCount(0);

    // Sam stands in the same room and reads the altar's description, but not the notes.
    const scene = scenePanel(sam.page);
    await expect(scene.getByRole('heading', { name: 'Chapel of Saint Corvane' })).toBeVisible();
    await expect(scene.getByText(new RegExp(description))).toBeVisible();
    await expect(sam.page.getByText(note)).toHaveCount(0);
    expect(await sam.page.content()).not.toContain('clay bottle in the altar cloth holds');
    await screenshot(ruth.page, 'referee-notes');
  });

  test('the referee reads the text that the players read once they have taken a treasure', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 17, y: 12 });
    const before = 'two silver candlesticks still stand on it';
    const emptied = 'A crumpled altar cloth lies on the bare altar.';
    const now = await openRefereeSection(ruth.page, 'now');
    await expect(now).toContainText(before);

    const { view } = await sam.client.getGame(tableId);
    const [altar] = view.features_here;
    if (altar === undefined) throw new Error('The party stands at no treasure.');
    await send(sam.client, tableId, { command_type: 'take_treasure', feature_id: altar });
    const scene = scenePanel(sam.page);
    await openScene(sam.page);
    await expect(scene.getByText(emptied)).toBeVisible();
    await expect(now).toContainText(emptied);
    await expect(now).not.toContainText('silver candlesticks');

    // The key of the whole adventure has the same texts.
    const key = await openRefereeSection(ruth.page, 'key');
    await key.getByRole('searchbox', { name: 'Find in the adventure key' }).fill('crumpled altar cloth');
    await expect(key.getByRole('heading', { name: /Chapel of Saint Corvane/ })).toBeVisible();
    await expect(key).toContainText(emptied);
    await expect(key).not.toContainText(before);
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
    const control = now.getByRole('radiogroup', { name: 'Trap state: Room trap' });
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
    await expect(sam.page.getByRole('radiogroup', { name: 'Trap state: Room trap' })).toHaveCount(0);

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
    const door = doorRow(scene, 'north', 'closed');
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

  test('placing the party in another area fires its trigger once, and offers it only inside the area', async ({
    crew,
  }) => {
    const { ruth, tableId } = await bellTable(crew);
    const firings = async () => {
      const { entries } = await ruth.client.getFeed(tableId, { limit: 50 });
      return entries
        .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
        .filter((event) => event.event_type === 'trigger_fired' && event.trigger_id === 'choir_toll').length;
    };
    const place = await openQuickAction(ruth.page, 'Place the party');
    await search(ruth.page, place.getByRole('combobox', { name: 'Area' }), 'choir', /choir/i);
    await place.getByRole('button', { name: 'Place party' }).click();
    // The choir has no monsters, so the result is all there is to say.
    await expect(place.getByText(/^Trigger fired: /)).toBeVisible();
    await expect(place.getByRole('button', { name: 'Fire trigger' })).toHaveCount(0);
    expect(await firings()).toBe(1);

    // The party stands in the choir, so placing it there again runs nothing.
    await place.getByRole('button', { name: 'Place party' }).click();
    const arrival = place.getByRole('group', { name: 'Arrival actions' });
    await expect(arrival).toContainText('so nothing happened on arrival');
    await expect(arrival.getByRole('button', { name: 'Fire trigger' })).toBeVisible();
    expect(await firings()).toBe(1);
  });

  test('the referee places the party by picking a cell, and changes a door', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const place = await openQuickAction(ruth.page, 'Place the party');
    // Placing the party in an area says what it runs and what waits (R-527).
    await place.getByRole('radio', { name: 'Area' }).click();
    await expect(place).toContainText("The room's triggers fire and its quests start, finish, or fail");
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
    await expect(place.getByText(/^The Undercroft, (Gatehouse stair|unkeyed square)$/)).toBeVisible();
    await showIds(ruth.page, true);
    const picked = place.getByText(/^The Undercroft, .+ · cell \d+, \d+$/);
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
    await door.getByRole('spinbutton', { name: 'Level', exact: true }).fill('1');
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
    await openStory(sam.page);
    await expect(sam.page.getByRole('region', { name: 'Story' })).not.toContainText('three eels');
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
    // A button whose label always shows has no tooltip.
    const tables = await openRefereeSection(ruth.page, 'tables');
    const room = tables.getByRole('button', { name: 'Room', exact: true });
    await expect(room).toBeEnabled();
    await expect(room).toHaveAccessibleDescription('');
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
    await expect(scenePanel(sam.page)).toContainText('Gatehouse stair');
  });

  test('a seat and the caller change for the player at once', async ({ crew }) => {
    const { ruth, sam } = await bellTable(crew);
    await expect(sam.page.getByText('You are the caller')).toBeVisible();
    const actions = sam.page.getByRole('toolbar', { name: 'Party actions' });
    await expect(actions.getByRole('button', { name: 'Rest' })).toBeEnabled();

    const seats = await openFromTableMenu(ruth.page, 'Seats');
    await choose(ruth.page, seats.getByRole('combobox', { name: 'Who plays Tinks' }), /^Ruth/);
    await screenshot(ruth.page, 'referee-seats');
    // The caller is a table setting, under "Running the table".
    await ruth.page.keyboard.press('Escape');
    const settings = await openFromTableMenu(ruth.page, 'Table settings');
    await expect(settings.getByRole('tab', { name: 'Running the table' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await choose(ruth.page, settings.getByRole('combobox', { name: 'Caller' }), 'Ruth');
    await ruth.page.keyboard.press('Escape');

    // Sam's screen changes without a reload: Ruth calls, and Tinks is hers.
    await expect(sam.page.getByText('Ruth is the caller').first()).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Rest' })).toBeDisabled();
    const order = sam.page.getByRole('list', { name: 'Marching order' });
    await expect(order.getByRole('listitem').filter({ hasText: 'Tinks' })).toContainText('Ruth');
    await expect(order.getByRole('listitem').filter({ hasText: 'Flarg' })).toContainText('Yours');
  });

  test('the caller has words at every width, and no caller reads "No caller" on a phone', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await expect(sam.page.getByText('You are the caller.')).toBeInViewport({ ratio: 1 });
    await sam.page.setViewportSize({ width: 1440, height: 900 });
    await expect(sam.page.getByText('You are the caller.')).toBeInViewport({ ratio: 1 });
    await sam.page.setViewportSize({ width: 390, height: 844 });

    await ruth.client.updateTable(tableId, { settings: { caller_user_id: null } });
    await expect(sam.page.getByText('No caller', { exact: true })).toBeVisible();
    await sam.page.setViewportSize({ width: 1800, height: 900 });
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

/** A wandering table row, as an adventure writes it. */
function wanderingRow(
  roll: number,
  rollMax: number | null,
  name: string,
  count: string | number,
  monster: string,
) {
  return {
    roll,
    roll_max: rollMax,
    name,
    entry: { kind: 'monster', monster_ids: [monster], variant_dice: null },
    count_dice: typeof count === 'string' ? count : null,
    count_fixed: typeof count === 'number' ? count : null,
  };
}

/**
 * The Drowned Bell with its first level on a 2d6 table that has ranged rows, its second level unnamed and on the
 * standard table, both with no text for the referee, and its third level with wandering checks turned off.
 */
function bellWithWanderingTables(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: {
      name: string;
      dungeons: {
        levels: {
          name: string;
          guidance: string;
          referee_notes: string;
          wandering: Record<string, unknown>;
        }[];
      }[];
    };
  };
  document.payload.name = 'The Drowned Bell, on other dice';
  const [first, second, third] = document.payload.dungeons[0]?.levels ?? [];
  if (!first || !second || !third) throw new Error('The Drowned Bell has changed shape.');
  first.guidance = '';
  first.referee_notes = '';
  first.wandering.table = {
    id: 'undercroft_2d6',
    label: 'The wet undercroft',
    min_level: 1,
    max_level: 1,
    dice: '2d6',
    rows: [
      wanderingRow(2, null, 'A lone drowned monk', 1, 'zombie'),
      wanderingRow(3, 4, 'Giant rats from the drain', '1d6', 'giant_rat'),
      wanderingRow(5, 9, 'Red Thumb goblins', '2d4', 'goblin'),
      wanderingRow(10, 11, 'Fire beetles', '1d4', 'fire_beetle'),
      wanderingRow(12, null, 'Stirges', '1d3', 'stirge'),
    ],
  };
  second.name = '';
  second.guidance = '';
  second.referee_notes = '';
  second.wandering.table = null;
  third.wandering.enabled = false;
  return document as unknown as AdventureDocument;
}

/** The panel of one section of the Quests tab, such as "Flags". */
function storySection(story: Locator, name: string): Locator {
  return story
    .locator('section')
    .filter({ has: story.page().getByRole('heading', { name, level: 3, exact: true }) });
}

test.describe('wandering monster tables', () => {
  test('a table on 2d6 prints its ranges, and a level on the standard table links its rows', async ({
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
    const listing = await ruth.client.uploadAdventure(tableId, bellWithWanderingTables());
    await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, setup.path);

    // Now: the table's own dice head it, and a row prints "{roll} to {roll_max}" or its single total.
    const now = await openRefereeSection(ruth.page, 'now');
    const grid = now.getByRole('table', { name: 'Wandering monsters: The wet undercroft' });
    await expect(grid.getByRole('columnheader', { name: '2d6' })).toBeVisible();
    await expect(grid.getByRole('row', { name: '2 A lone drowned monk 1' })).toBeVisible();
    await expect(grid.getByRole('row', { name: '3 to 4 Giant rats from the drain 1d6' })).toBeVisible();
    await expect(grid.getByRole('row', { name: '5 to 9 Red Thumb goblins 2d4' })).toBeVisible();
    await expect(grid.getByRole('row', { name: '10 to 11 Fire beetles 1d4' })).toBeVisible();
    await expect(grid.getByRole('row', { name: '12 Stirges 1d3' })).toBeVisible();
    await screenshot(ruth.page, 'referee-wandering-2d6');

    // Key: the first level has no notes and still has its table. The second level rolls on the standard table.
    const key = await openRefereeSection(ruth.page, 'key');
    const levels = key.locator('section[aria-label="Level 2"]');
    await levels.getByText('Wandering monsters', { exact: true }).click();
    const link = levels.getByRole('button', { name: 'Standard table for dungeon level 2' });
    await expect(link).toBeVisible();
    const standard = levels.getByRole('table', { name: 'Wandering monsters: Level 2' });
    await expect(standard.getByRole('columnheader', { name: '1d20' })).toBeVisible();
    await expect(standard.getByRole('row')).toHaveCount(21);
    await screenshot(ruth.page, 'referee-wandering-standard');

    // The link opens that table in the rules reference.
    await link.click();
    const reference = ruth.page.getByRole('dialog', { name: 'Rules reference' });
    await expect(
      reference.getByRole('table', { name: 'Wandering monsters on dungeon level 2' }),
    ).toBeVisible();
    await screenshot(ruth.page, 'referee-wandering-rules-reference');
  });

  test('a level with its checks turned off shows one line and no table', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
      start: false,
    });
    const tableId = setup.table.id;
    const listing = await ruth.client.uploadAdventure(tableId, bellWithWanderingTables());
    await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, setup.path);
    await openRefereeSection(ruth.page, 'now');
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 3, x: 19, y: 16 });
    const now = await openRefereeSection(ruth.page, 'now');
    await expect(now.getByText('No wandering monsters on this level.')).toBeVisible();
    await expect(now.getByRole('table', { name: /^Wandering monsters/ })).toHaveCount(0);
    await expect(now.getByText(/in 6 every/)).toHaveCount(0);

    // Key: the level has notes, so its block is "Level notes", and it holds the notes and then the same line.
    const key = await openRefereeSection(ruth.page, 'key');
    const level = key.locator('section[aria-label="The Drowned Belfry, level 3"]');
    await level.getByText('Level notes', { exact: true }).click();
    await expect(level.getByText('No wandering monsters on this level.')).toBeVisible();
    await expect(level.getByRole('table', { name: /^Wandering monsters/ })).toHaveCount(0);
  });
});

/** The Drowned Bell's hooks, as its file writes them. */
function bellHooks(): string[] {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: { hooks: string[] };
  };
  return document.payload.hooks;
}

test.describe('hooks in town', () => {
  test('the referee adds a hook to the journal with a speaker, and the players read only that hook', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam', { record: true });
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    await openTable(ruth.page, setup.path);
    await openTable(sam.page, setup.path);
    const hooks = bellHooks();
    const [first, ...others] = hooks;
    if (first === undefined) throw new Error('The Drowned Bell has no hooks.');

    // Now in town: the town's text, its notes, the hooks, and the services, with no heading for the town.
    const now = await openRefereeSection(ruth.page, 'now');
    const slip = now.getByRole('group', { name: 'Players read' }).first();
    const notes = now.getByRole('region', { name: 'Referee notes' });
    const list = now.getByRole('region', { name: 'Hooks' });
    const services = now.getByRole('region', { name: 'Services' });
    await expect(slip).toBeVisible();
    await expect(notes.getByRole('heading', { level: 3, name: 'Referee notes' })).toBeVisible();
    await expect(list.getByRole('heading', { level: 3, name: 'Hooks' })).toBeVisible();
    await expect(services.getByRole('heading', { level: 3, name: 'Services' })).toBeVisible();
    await expect(services.getByRole('listitem')).toHaveCount(5);
    await expect(services.getByRole('listitem').first()).toContainText("Ostler's store");
    await expect(now.getByRole('region', { name: 'People and places' })).toContainText('Wat Tarrow');
    await expect(now.getByText('The party is in town.')).toHaveCount(0);
    const tops = await Promise.all(
      [slip, notes, list, services].map(async (part) => (await part.boundingBox())?.y ?? -1),
    );
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    await expect(list.getByRole('listitem')).toHaveCount(hooks.length);
    await screenshot(ruth.page, 'referee-now-town');

    // The referee gives the first hook to the players, from the keyboard, in other words and with the speaker's name.
    const item = list.getByRole('listitem').first();
    const add = item.getByRole('button', { name: 'Add to journal' });
    await expect(add).toHaveAccessibleDescription(first);
    await add.focus();
    await ruth.page.keyboard.press('Enter');
    const dialog = ruth.page.getByRole('dialog', { name: 'Add a journal entry' });
    const entry = dialog.getByRole('textbox', { name: 'Entry' });
    await expect(entry).toBeFocused();
    await expect(entry).toHaveValue(first);
    await entry.fill(`${first} She pays in silver.`);
    await ruth.page.keyboard.press('Tab');
    await expect(dialog.getByRole('textbox', { name: 'From' })).toBeFocused();
    await ruth.page.keyboard.type('Mother Aldis');
    await screenshot(ruth.page, 'referee-hook-dialog');
    await ruth.page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(item.getByText('In journal', { exact: true })).toBeVisible();
    await expect(item.getByRole('button')).toHaveCount(0);
    await expect(item).toBeFocused();
    await screenshot(ruth.page, 'referee-hook-in-journal');

    // The players read the entry, with its speaker.
    await sam.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Journal' })
      .click();
    const journal = sam.page.getByRole('tabpanel', { name: 'Journal' });
    await journal.getByRole('radio', { name: 'Journal' }).click();
    await expect(journal.getByText(`${first} She pays in silver.`)).toBeVisible();
    await expect(journal.getByText('From Mother Aldis')).toBeVisible();
    await screenshot(sam.page, 'player-journal-hook');

    // After a reload the reworded hook still reads "In journal", because the server lists it, and the others still
    // offer the button.
    await ruth.page.reload();
    const reloaded = await openRefereeSection(ruth.page, 'now');
    const after = reloaded.getByRole('region', { name: 'Hooks' });
    await expect(after.getByRole('listitem').first().getByText('In journal', { exact: true })).toBeVisible();
    await expect(after.getByRole('button', { name: 'Add to journal' })).toHaveCount(others.length);

    // The player received the hook that went into the journal, and none of the others, the town's notes, or the
    // referee's list of hooks in the journal.
    expect(findLeaks(sam.received, [first]).map((found) => found.marker)).toEqual([first]);
    const leaks = findLeaks(sam.received, [...others, ...BELL_TEXT_MARKERS, ...SAMPLE_REFEREE_NOTES]);
    expect(leaks.map((leak) => `${leak.marker} … ${leak.context}`)).toEqual([]);
    expect(findLeaks(sam.received, ['hooks_in_journal'])).toEqual([]);
  });
});

/** The referee notes that the chapel has in `bellWithRoomNotes`. A player never receives them. */
const CHAPEL_ROOM_NOTE = 'Brother Édouard keeps the chapel key under the third pew, wrapped in sacking.';

/** The text the players read in the chapel in `bellWithRoomNotes`: long enough to clamp on Now. */
const CHAPEL_LONG_TEXT = [
  'A narrow chapel that the looters never reached. Salt-stained pews face an altar of grey stone, and the air smells of old wax and seawater.',
  'Two tall windows let in a grey light. One still holds its glass, a saint with a lantern; the other is boarded with driftwood, and the wind hums through the gaps.',
  'The floor slopes toward the altar, and a thin line of water runs along the north wall, pooling under the last pew.',
  'Above the altar hangs a wooden bell, its clapper long gone. Someone has cut fresh tally marks into the wall beside it, five and five and three.',
].join('\n\n');

/** The Drowned Bell with referee notes and a long text for the players on its chapel, the fourth room of level 1. */
function bellWithRoomNotes(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: {
      name: string;
      dungeons: { levels: { areas: { id: string; description: string; referee_notes?: string }[] }[] }[];
    };
  };
  document.payload.name = 'The Drowned Bell, with room notes';
  const chapel = document.payload.dungeons[0]?.levels[0]?.areas.find((area) => area.id === 'chapel');
  if (!chapel) throw new Error('The Drowned Bell has changed shape.');
  chapel.description = CHAPEL_LONG_TEXT;
  chapel.referee_notes = CHAPEL_ROOM_NOTE;
  return document as unknown as AdventureDocument;
}

test.describe('room text and notes', () => {
  test('Now and the Key show the players’ text on parchment and the room’s referee notes, and Find reads the notes', async ({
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
    const listing = await ruth.client.uploadAdventure(tableId, bellWithRoomNotes());
    await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, tableId, 'priory');
    await openTable(ruth.page, setup.path);
    await openTable(sam.page, setup.path);
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 17, y: 12 });

    // Now: the room's text on parchment, clamped to eight lines, then its notes under "Referee notes".
    const now = await openRefereeSection(ruth.page, 'now');
    const slip = now.getByRole('group', { name: 'Players read' }).first();
    await expect(slip).toContainText('A narrow chapel that the looters never reached.');
    await expect(now.getByText('Players read', { exact: true })).toHaveCount(0);
    const more = slip.getByRole('button', { name: 'Show more' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await screenshot(ruth.page, 'referee-room-notes-now');
    await more.press('Enter');
    await expect(slip.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    const notes = now.getByRole('region', { name: 'Referee notes' });
    await expect(notes.getByRole('heading', { name: 'Referee notes', level: 3 })).toBeVisible();
    await expect(notes).toContainText(CHAPEL_ROOM_NOTE);

    // Key: the room's heading leads with its key label, and the find reads its notes, ignoring case and accents, and
    // opens the room on its marks.
    const key = await openRefereeSection(ruth.page, 'key');
    const field = key.getByRole('searchbox', { name: 'Find in the adventure key' });
    await expect(field).toHaveAttribute('placeholder', 'Find in the key');
    await field.fill('EDOUARD pew');
    const rooms = key.getByRole('heading', { level: 3 }).filter({ has: ruth.page.getByRole('button') });
    await expect(rooms).toHaveCount(1);
    // A no-break space joins the key label to the name.
    await expect(rooms.first()).toHaveText(/^4\u00a0Chapel of Saint Corvane/);
    await expect(rooms.first().getByRole('button')).toHaveAttribute('aria-expanded', 'true');
    const keyNotes = key.getByRole('region', { name: 'Referee notes' });
    await expect(keyNotes.getByRole('heading', { name: 'Referee notes', level: 4 })).toBeVisible();
    await expect(keyNotes.locator('mark')).toHaveText(['Édouard', 'pew']);
    // The Key shows the players' text whole.
    await expect(key.getByRole('group', { name: 'Players read' }).first()).toContainText(
      'five and five and three',
    );
    await expect(key.getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await screenshot(ruth.page, 'referee-room-notes-key');
    await field.fill('zzyzx');
    await expect(key.getByText('No matching areas.')).toBeVisible();

    // The text Ruth opened on Now is still open when she comes back, since the party hasn't moved.
    const nowAgain = await openRefereeSection(ruth.page, 'now');
    await expect(
      nowAgain
        .getByRole('group', { name: 'Players read' })
        .first()
        .getByRole('button', { name: 'Show less' }),
    ).toHaveAttribute('aria-expanded', 'true');

    // Sam stands in the chapel and reads its text, but never receives its notes.
    await expect(scenePanel(sam.page)).toContainText('A narrow chapel');
    expect(await sam.page.content()).not.toContain('keeps the chapel key under the third pew');
  });
});

test.describe('Now follows the party', () => {
  test('Now shows the arrival texts and the dungeon’s notes, and a mark says the party moved while another tab is open', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew, {}, 1981);
    const bell = JSON.parse(readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8')) as {
      payload: { dungeons: { referee_notes: string; levels: { referee_notes: string }[] }[] };
    };
    const dungeon = bell.payload.dungeons[0];
    const notes = dungeon?.referee_notes.slice(0, 40) ?? '';
    const levelNotes = dungeon?.levels[0]?.referee_notes.slice(0, 30) ?? '';
    expect(notes).not.toBe('');

    // The party has just entered the priory: Now reads what the players read, under each place's name, then the
    // dungeon's notes above the level's.
    const now = await openRefereeSection(ruth.page, 'now');
    const sheet = now.getByRole('group', { name: 'Players read' }).first();
    await expect(sheet.getByRole('heading', { level: 3 })).toHaveText([
      "The priory on Corvane's Holm",
      'The Undercroft',
    ]);
    await expect(sheet).toContainText("Corvane's Holm is a low island of reeds and fallen walls");
    const dungeonBlock = now.getByRole('region', { name: "The priory on Corvane's Holm" });
    await expect(dungeonBlock).toContainText(notes);
    await expect(dungeonBlock.getByText('Referee notes')).toHaveCount(0);
    await expect(now.getByRole('region', { name: 'The Undercroft' })).toContainText(levelNotes);
    await screenshot(ruth.page, 'referee-now-arrival');
    // Sam reads the same texts in the story, and never the notes.
    await expect(await openStory(sam.page)).toContainText(
      "Corvane's Holm is a low island of reeds and fallen walls",
    );
    expect(await sam.page.content()).not.toContain(notes);

    // Ruth turns to another tab, and the party walks into the chapter house. Now doesn't open by itself, and its
    // tab says why it is worth opening.
    await openRefereeSection(ruth.page, 'actions');
    const tabs = ruth.page.getByRole('tablist', { name: 'Referee tools' });
    await expect(tabs.getByRole('tab', { name: 'Current location', exact: true })).toBeVisible();
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 12, y: 12 });
    const marked = tabs.getByRole('tab', { name: 'Current location, party moved', exact: true });
    await expect(marked).toBeVisible();
    await expect(marked).toHaveAttribute('aria-selected', 'false');
    await screenshot(ruth.page, 'referee-now-tab-mark');

    // Opening Now with the keyboard clears the mark, and the arrival texts are gone with the arrival.
    await marked.focus();
    await ruth.page.keyboard.press('Enter');
    await expect(tabs.getByRole('tab', { name: 'Current location', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(tabs.getByRole('tab', { name: /party moved/ })).toHaveCount(0);
    const moved = ruth.page.getByRole('tabpanel', { name: 'Current location', exact: true });
    await expect(moved.getByRole('region', { name: "The priory on Corvane's Holm" })).toHaveCount(0);
    await expect(moved.getByRole('heading', { name: "The priory on Corvane's Holm" })).toHaveCount(0);
    await expect(moved.getByRole('group', { name: 'Players read' }).first()).toBeVisible();
  });
});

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
    await expect(flags.getByText('1 of 11', { exact: true })).toBeVisible();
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
    await expect(triggers.getByRole('heading', { name: 'Narration notes' })).toBeVisible();
    const guidance = triggers.getByText(/^Let the silence sit for a moment\./);
    await expect(guidance).toContainText('Then describe the water going still.');
    await expect(guidance.locator('br')).toHaveCount(1);
    await expect(triggers.getByRole('button', { name: 'Mark fired' })).toHaveCount(0);

    // A value typed by hand that the adventure never uses says so.
    await flags.getByRole('button', { name: 'Set another value' }).click();
    await flags.getByRole('textbox', { name: /Value/ }).fill('laid to rest');
    await flags.getByRole('button', { name: 'Set flag' }).click();
    await expect(flags.getByRole('button', { name: /^priory\.prior/ })).toContainText('No match');

    // The referee log names the flag by its key and the trigger by the Quests tab's title.
    const log = await openRefereeSection(ruth.page, 'log');
    await expect(log.getByText('The flag priory.prior is now "laid_to_rest".')).toBeVisible();
    // What can set and checks the flag shows under the line.
    await expect(log.getByText(/^Can be set by the trigger Prior falls\./).first()).toBeVisible();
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
    await expect(sluice).toContainText('The party selects "Turn the winch" in the sluice room');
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
      /^Stairs up in the foot of the flooded stair/,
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

/** The Drowned Bell with a hidden altar in the chapel, a hidden passage on level 2, and a trigger that counts. */
function bellWithHiddenThings(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: {
      name: string;
      triggers: unknown[];
      dungeons: Array<{
        levels: Array<{
          number: number;
          areas: Array<{ id: string; features: Array<{ id: string; hidden?: boolean }> }>;
          transitions: Array<{ kind: string; hidden?: boolean }>;
        }>;
      }>;
    };
  };
  const priory = document.payload.dungeons[0];
  const altar = priory?.levels[0]?.areas
    .find((area) => area.id === 'chapel')
    ?.features.find((feature) => feature.id === 'chapel_altar');
  const passage = priory?.levels[1]?.transitions.find((t) => t.kind === 'passage');
  if (!altar || !passage) throw new Error('The Drowned Bell lost its chapel altar or its passage.');
  altar.hidden = true;
  passage.hidden = true;
  document.payload.name = 'The Drowned Bell, with hidden things';
  document.payload.triggers.push({
    id: 'last_skeleton',
    name: 'The last skeleton falls',
    when: { pattern_type: 'flag_set', key: 'crypt.skeletons', value: null },
    conditions: [{ condition_type: 'flag_at_least', key: 'crypt.skeletons', value: 8, negate: false }],
    repeatable: false,
    consequences: [],
    narrative: { fired: 'The crypt falls silent.' },
  });
  return document as unknown as AdventureDocument;
}

/** A table on `bellWithHiddenThings`, with the party in the priory. */
async function hiddenThingsTable(crew: Crew): Promise<Table> {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Tinks', classId: 'thief' },
    ],
    start: false,
  });
  const tableId = setup.table.id;
  const listing = await ruth.client.uploadAdventure(tableId, bellWithHiddenThings());
  await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 1981 });
  await enterDungeon(sam.client, tableId, 'priory');
  await openTable(ruth.page, setup.path);
  await openTable(sam.page, setup.path);
  return { ...setup, ruth, sam, tableId };
}

/** The accordion section of the adventure key for one area, opened. */
async function openKeyArea(page: Page, area: string): Promise<Locator> {
  const key = await openRefereeSection(page, 'key');
  // A room's heading leads with its key label, such as "4 Chapel of Saint Corvane".
  const header = key.getByRole('button', { name: new RegExp(`^\\d+ ${area}`) }).first();
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  const region = page.locator(`[id="${(await header.getAttribute('aria-controls')) ?? ''}"]`);
  await expect(region).toBeVisible();
  return region;
}

test.describe('hit points, conditions, coins by value, rooms, hidden things, doors, and counts', () => {
  test('the referee deals damage and heals, and the player’s feed reads the ordinary lines', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const hitPoints = async () =>
      (await sam.client.getGame(tableId)).view.party.find((m) => m.name === 'Flarg')?.current_hp ?? 0;
    const before = await hitPoints();
    const action = await openQuickAction(ruth.page, 'Damage or heal a member');
    await choose(ruth.page, action.getByRole('combobox', { name: 'Member' }), /^Flarg/);
    await action.getByRole('spinbutton', { name: 'Damage' }).fill('1');
    await choose(ruth.page, action.getByRole('combobox', { name: 'Element' }), 'Fire');
    await action.getByRole('button', { name: 'Deal damage' }).click();
    await expect(action.getByRole('status')).toContainText('Flarg takes 1');
    await expect.poll(hitPoints).toBe(before - 1);
    // The member's option follows the view, and the amount clears.
    await expect(action.getByRole('combobox', { name: 'Member' })).toContainText(
      `Flarg, ${before - 1} of ${before} hit points`,
    );
    await expect(action.getByRole('spinbutton', { name: 'Damage' })).toHaveValue('');
    await screenshot(ruth.page, 'referee-damage');
    // The player reads the same ordinary line, with no reason for the damage.
    const feed = await openFeed(sam.page);
    await expect(feed).toContainText('Flarg takes 1 damage.');

    await action.getByRole('radio', { name: 'Heal' }).click();
    await action.getByRole('radio', { name: 'Natural' }).click();
    await action.getByRole('spinbutton', { name: 'Hit points' }).fill('1');
    await action.getByRole('button', { name: 'Heal' }).click();
    await expect(action.getByRole('status')).toContainText('Flarg regains 1');
    await expect.poll(hitPoints).toBe(before);
  });

  test('the referee refuses to heal a member who is dead, and the form says why', async ({ crew }) => {
    const { ruth, tableId } = await bellTable(crew);
    await send(ruth.client, tableId, {
      command_type: 'damage_member',
      character_id: 'character-0002',
      amount: 1000,
    });
    const action = await openQuickAction(ruth.page, 'Damage or heal a member');
    await action.getByRole('combobox', { name: 'Member' }).click();
    await expect(ruth.page.getByRole('option', { name: 'Tinks, dead' })).toBeVisible();
    await ruth.page.getByRole('option', { name: 'Tinks, dead' }).click();
    await action.getByRole('radio', { name: 'Heal' }).click();
    await action.getByRole('spinbutton', { name: 'Hit points' }).fill('3');
    await action.getByRole('button', { name: 'Heal' }).click();
    await expect(action.getByText('Action not allowed')).toBeVisible();
    await expect(action).toContainText('Tinks is dead.');
  });

  test('the referee sets a condition until cleared, and then clears it', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const conditions = async () =>
      (await sam.client.getGame(tableId)).view.party.find((m) => m.name === 'Flarg')?.conditions ?? [];
    const action = await openQuickAction(ruth.page, 'Set or clear a condition');
    await choose(ruth.page, action.getByRole('combobox', { name: 'Member' }), /^Flarg/);
    await choose(ruth.page, action.getByRole('combobox', { name: 'Condition' }), 'Paralysed');
    await action.getByRole('button', { name: 'Set condition' }).click();
    await expect(action.getByRole('status')).toBeVisible();
    await expect.poll(conditions).toContain('paralysed');
    await screenshot(ruth.page, 'referee-condition-set');

    await action.getByRole('radio', { name: 'Clear condition' }).click();
    await action.getByRole('combobox', { name: 'Condition' }).click();
    await expect(ruth.page.getByRole('option')).toHaveText(['Paralysed']);
    await ruth.page.getByRole('option', { name: 'Paralysed' }).click();
    await screenshot(ruth.page, 'referee-condition-clear');
    await action.getByRole('button', { name: 'Clear condition' }).click();
    await expect.poll(conditions).not.toContain('paralysed');
    // With nothing left to clear, the list says so.
    await expect(action.getByRole('combobox', { name: 'Condition' })).toHaveAccessibleDescription(
      'Flarg has no condition to clear.',
    );
  });

  test('the referee takes coins by value, and both feeds read the change', async ({ crew }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    // Flarg carries exactly 10 gp, so a payment of 50 cp is 1 gp with 1 ep back.
    const purse = (await sam.client.getGame(tableId)).view.party[0]?.inventory.purse as
      Record<string, number> | undefined;
    await send(ruth.client, tableId, {
      command_type: 'remove_coins',
      character_id: 'character-0001',
      coins: {
        pp: purse?.pp ?? 0,
        gp: purse?.gp ?? 0,
        ep: purse?.ep ?? 0,
        sp: purse?.sp ?? 0,
        cp: purse?.cp ?? 0,
      },
    });
    await send(ruth.client, tableId, {
      command_type: 'grant_coins',
      character_id: 'character-0001',
      coins: { pp: 0, gp: 10, ep: 0, sp: 0, cp: 0 },
    });
    const action = await openQuickAction(ruth.page, 'Give or take coins');
    await action.getByRole('radio', { name: 'Take coins' }).click();
    await choose(ruth.page, action.getByRole('combobox', { name: 'Payer' }), /^Flarg/);
    // Coins by kind show the five fields with no Coins checkbox. Value shows one field.
    await expect(action.getByRole('checkbox', { name: 'Coins' })).toHaveCount(0);
    await expect(action.getByRole('spinbutton', { name: 'Gold pieces' })).toBeVisible();
    await action.getByRole('radio', { name: 'Value' }).click();
    await expect(action.getByRole('spinbutton', { name: 'Gold pieces' })).toHaveCount(0);
    await action.getByRole('spinbutton', { name: 'Value in copper pieces' }).fill('50');
    await screenshot(ruth.page, 'referee-take-coins-value');
    await action.getByRole('button', { name: 'Take coins' }).click();
    await expect(action.getByRole('status')).toContainText(
      'Flarg pays 1 gold piece and gets 1 electrum piece in change.',
    );
    await expect
      .poll(async () => (await sam.client.getGame(tableId)).view.party[0]?.inventory.purse)
      .toMatchObject({ gp: 9, ep: 1 });
    await expect(await openFeed(sam.page)).toContainText(
      'Flarg pays 1 gold piece and gets 1 electrum piece in change.',
    );
  });

  test('the referee clears a room after a confirmation, and the line is for the referee alone', async ({
    crew,
  }) => {
    const { ruth, sam } = await bellTable(crew);
    const guardroom = await openKeyArea(ruth.page, 'Guardroom');
    await expect(guardroom.getByText('Unresolved', { exact: true })).toBeVisible();
    await screenshot(ruth.page, 'referee-clear-room');
    await guardroom.getByRole('button', { name: 'Clear room' }).click();
    const dialog = ruth.page.getByRole('alertdialog', { name: 'Clear the guardroom of monsters?' });
    await expect(dialog).toContainText('The monsters leave for good.');
    await screenshot(ruth.page, 'referee-clear-room-confirm');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(guardroom.getByText('Unresolved', { exact: true })).toBeVisible();
    await guardroom.getByRole('button', { name: 'Clear room' }).click();
    await dialog.getByRole('button', { name: 'Clear room' }).click();
    await expect(guardroom.getByText('Resolved', { exact: true })).toBeVisible();
    await expect(guardroom.getByRole('status')).toContainText(
      'The referee clears the guardroom of its monsters.',
    );
    await expect(guardroom.getByRole('status')).toContainText('Referee only.');
    await expect(guardroom.getByRole('button', { name: 'Clear room' })).toHaveCount(0);
    await screenshot(ruth.page, 'referee-clear-room-done');
    await expect(await openFeed(sam.page)).not.toContainText(/clears the guardroom/);
  });

  test('the referee reveals a hidden cache and hides it again, and the player’s scene follows', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await hiddenThingsTable(crew);
    const description = 'Two silver candlesticks stand on the altar beside two small stoppered flasks';
    await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 17, y: 12 });
    await openScene(sam.page);
    const scene = scenePanel(sam.page);
    await expect(scene.getByRole('heading', { name: 'Chapel of Saint Corvane' })).toBeVisible();
    await expect(scene.getByText(new RegExp(description))).toHaveCount(0);

    const chapel = await openKeyArea(ruth.page, 'Chapel');
    const altar = chapel.getByRole('listitem').filter({ hasText: description });
    await expect(altar.getByText('Hidden', { exact: true })).toBeVisible();
    await screenshot(ruth.page, 'referee-hidden-cache');
    await altar.getByRole('button', { name: 'Reveal' }).click();
    await expect(altar.getByText('Hidden, found', { exact: true })).toBeVisible();
    await expect(scene.getByText(new RegExp(description))).toBeVisible();
    await screenshot(ruth.page, 'referee-hidden-cache-found');
    await altar.getByRole('button', { name: 'Hide' }).click();
    await expect(altar.getByText('Hidden', { exact: true })).toBeVisible();
    await expect(scene.getByText(new RegExp(description))).toHaveCount(0);
    // The ruling reaches the referee's log and no player line.
    await expect(await openFeed(sam.page)).not.toContainText(/hidden treasure/i);
    const log = await openRefereeSection(ruth.page, 'log');
    await expect(
      log.getByText('The referee reveals the hidden treasure in the chapel of Saint Corvane.'),
    ).toBeVisible();
    await expect(
      log.getByText('The referee hides the hidden treasure in the chapel of Saint Corvane again.'),
    ).toBeVisible();
  });

  test('a door the party held reads Held in the party’s tone, and End hold ends it', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      referee: ruth,
      players: [sam],
      seed: 4,
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Mazpar', classId: 'magic_user', spells: ['hold_portal'] },
      ],
    });
    const tableId = setup.table.id;
    const mazpar = (await sam.client.getGame(tableId)).view.party.find((m) => m.name === 'Mazpar')?.id ?? '';
    await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
    await send(sam.client, tableId, {
      command_type: 'prepare_spells',
      character_id: mazpar,
      selections: [{ spell_id: 'hold_portal' }],
    });
    await enterDungeon(sam.client, tableId, 'priory');
    // The party stands below the locked door between the kitchen and the cellarer's store.
    const game = await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 2, y: 19 });
    const target = game.view.door_targets?.find((door) => door.direction === 'north');
    const mode = game.view.spell_modes?.hold_portal?.[0]?.key;
    if (!target || !mode) throw new Error('The party has no door to hold, or hold portal has no mode.');
    await send(sam.client, tableId, {
      command_type: 'cast_spell',
      character_id: mazpar,
      spell_id: 'hold_portal',
      mode,
      targets: [target.ref],
    });
    await openTable(ruth.page, setup.path);

    const store = await openKeyArea(ruth.page, "Cellarer's store");
    const door = store.getByRole('listitem').filter({ hasText: 'North wall' }).first();
    const held = door.getByText('Held', { exact: true });
    await expect(held).toBeVisible();
    await expect(door.getByText(/^Held until Day \d+, \d\d:\d\d\.$/)).toBeVisible();
    // The party knows of its own spell, so the badge reads in the magic tone and not the referee's.
    await expect(held).toHaveClass(/magic/);
    await screenshot(ruth.page, 'referee-door-held');
    await door.getByRole('button', { name: 'End hold' }).click();
    await expect(door.getByText('Held', { exact: true })).toHaveCount(0);
    await expect(door.getByRole('button', { name: 'End hold' })).toHaveCount(0);
    await expect
      .poll(async () => {
        const state = (await ruth.client.getGame(tableId)).referee?.dungeon_state.doors ?? {};
        return Object.values(state).some(
          (d) => d.held_until_round !== null && d.held_until_round !== undefined,
        );
      })
      .toBe(false);

    // A wizard lock the referee sets, with the Change a door form's field, reads in the referee's tone.
    await send(ruth.client, tableId, {
      command_type: 'set_door_state',
      dungeon_id: 'priory',
      level_number: 1,
      x: 2,
      y: 19,
      direction: 'north',
      wizard_lock_level: 5,
    });
    const locked = door.getByText('Wizard locked', { exact: true });
    await expect(locked).toBeVisible();
    await expect(locked).toHaveClass(/referee/);
    await screenshot(ruth.page, 'referee-door-wizard-locked');
    await door.getByRole('button', { name: 'Lift wizard lock' }).click();
    await expect(door.getByText('Wizard locked', { exact: true })).toHaveCount(0);
  });

  test('the referee adds to a counted flag, and a trigger reads by its name', async ({ crew }) => {
    const { ruth, sam, tableId } = await hiddenThingsTable(crew);
    const story = await openRefereeSection(ruth.page, 'story');
    const flags = storySection(story, 'Flags');
    await flags.getByRole('button', { name: /^crypt\.skeletons/ }).click();
    const amount = flags.getByRole('spinbutton', { name: 'Amount to add to crypt.skeletons' });
    await expect(amount).toHaveValue('1');
    await screenshot(ruth.page, 'referee-add-to-count');
    await amount.fill('3');
    await flags.getByRole('button', { name: 'Add', exact: true }).click();
    await expect
      .poll(async () => (await ruth.client.getGame(tableId)).referee?.flags['crypt.skeletons'])
      .toBe(3);
    await expect(flags.getByRole('button', { name: /^crypt\.skeletons/ })).toContainText('3');
    await amount.fill('5');
    await flags.getByRole('button', { name: 'Add', exact: true }).click();
    await expect
      .poll(async () => (await ruth.client.getGame(tableId)).referee?.flags['crypt.skeletons'])
      .toBe(8);

    // The count reached 8, so the trigger that waits for it fires, and every list reads it by its name.
    await waitForGame(
      ruth.client,
      tableId,
      (game) => game.referee?.fired_triggers.includes('last_skeleton') ?? false,
      'a count of 8 should fire the trigger that waits for it',
    );
    const triggers = storySection(story, 'Triggers');
    await expect(triggers.getByRole('button', { name: /^The last skeleton falls/ })).toContainText('Fired');
    const log = await openRefereeSection(ruth.page, 'log');
    await expect(log.getByText(/^Trigger fired: The last skeleton falls\./)).toBeVisible();

    // A flag the adventure never counts has no row, and nothing here reaches the player.
    const again = await openRefereeSection(ruth.page, 'story');
    await storySection(again, 'Flags')
      .getByRole('button', { name: /^priory\.prior/ })
      .click();
    await expect(
      storySection(again, 'Flags').getByRole('spinbutton', { name: /^Amount to add to priory/ }),
    ).toHaveCount(0);
    const html = await sam.page.content();
    for (const secret of ['crypt.skeletons', 'The last skeleton falls', 'last_skeleton']) {
      expect(html, `a player's page must not contain ${secret}`).not.toContain(secret);
    }
  });

  test('the referee reveals a hidden way by its cell, and hides it again', async ({ crew }) => {
    const { ruth, tableId } = await hiddenThingsTable(crew);
    // The passage stands on level 2, which the party needn't have reached.
    const crypt = await openKeyArea(ruth.page, 'Tilted crypt');
    const way = crypt.getByRole('list', { name: 'Ways out' }).getByRole('listitem').first();
    await expect(way.getByText('Hidden', { exact: true })).toBeVisible();
    await way.getByRole('button', { name: 'Reveal' }).click();
    await expect(way.getByText('Hidden, found', { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await ruth.client.getGame(tableId)).referee?.dungeon_state.found_transitions ?? [])
      .toEqual(['cell:priory:2:18,22:west']);
    await screenshot(ruth.page, 'referee-hidden-way-found');
    await way.getByRole('button', { name: 'Hide' }).click();
    await expect(way.getByText('Hidden', { exact: true })).toBeVisible();
    await expect
      .poll(async () => (await ruth.client.getGame(tableId)).referee?.dungeon_state.found_transitions ?? [])
      .toEqual([]);
  });
});

/** The valuables a member of a player view carries, by name. */
function valuablesOf(
  party: { name: string; inventory: Record<string, unknown> }[],
  member: string,
): { kind: string; name: string; value_gp: number }[] {
  const found = party.find((candidate) => candidate.name === member);
  return (found?.inventory.valuables ?? []) as { kind: string; name: string; value_gp: number }[];
}

test.describe('referee rulings with dice, valuables, morale, and traps', () => {
  test('the referee rolls damage, the player sees the damage and no roll', async ({ crew }) => {
    // bxapi's 422 for an expression it can't read is the browser's console error below.
    crew.allowIssues(/status of 422.*\/game\/commands/);
    const { ruth, sam, tableId } = await bellTable(crew, { record: true });
    const form = await openQuickAction(ruth.page, 'Damage or heal a member');
    await choose(ruth.page, form.getByRole('combobox', { name: 'Member' }), /^Flarg/);
    await form.getByRole('radio', { name: 'Roll' }).click();
    const dice = form.getByRole('textbox', { name: 'Dice' });

    // bxapi refuses an expression it can't read, and the dice field says so without sending a hit.
    await dice.fill('abc');
    await form.getByRole('button', { name: 'Deal damage' }).click();
    await expect(dice).toHaveAccessibleDescription(
      "The game can't roll these dice. Write them as 2d6, 1d6+1, or 1d6x100.",
    );
    await expect(form.getByText('Check what you entered.')).toHaveCount(0);

    await dice.fill('1d2');
    await form.getByRole('button', { name: 'Deal damage' }).click();
    const outcome = form.getByRole('status');
    await expect(outcome).toContainText(/The referee rolls 1d2 and gets [12]\./);
    await expect(outcome).toContainText(/Flarg takes [12] damage\./);
    const lines = await outcome.innerText();
    expect(lines.indexOf('The referee rolls')).toBeLessThan(lines.indexOf('takes'));
    // The mode stays Roll and the field is empty for the next ruling.
    await expect(form.getByRole('radio', { name: 'Roll' })).toBeChecked();
    await expect(dice).toHaveValue('');
    await screenshot(ruth.page, 'referee-dice-damage');

    // Sam's feed has the damage and no roll, and nothing Sam received names the roll.
    const feed = await openFeed(sam.page);
    await expect(feed).toContainText(/Flarg takes [12] damage\./);
    await expect(feed).not.toContainText('The referee rolls');
    const frames = sam.received.join('\n');
    expect(frames.length).toBeGreaterThan(0);
    expect(frames).not.toContain('dice_rolled');
    const game = await sam.client.getGame(tableId);
    expect(game.referee).toBeNull();
  });

  test('the referee rolls coins and the time that passes, and each outcome shows the roll', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const goldBefore = flargGold((await sam.client.getGame(tableId)).view.party);

    const coins = await openQuickAction(ruth.page, 'Give or take coins');
    await coins.getByRole('radio', { name: 'Roll' }).click();
    await choose(ruth.page, coins.getByRole('combobox', { name: 'Receiver' }), 'Flarg');
    const dice = coins.getByRole('textbox', { name: 'Dice' });
    await expect(coins.getByRole('combobox', { name: 'Coin' })).toContainText('Gold');
    await dice.fill('1d6x100');
    await coins.getByRole('button', { name: 'Grant coins' }).click();
    await expect(coins.getByRole('status')).toContainText(/The referee rolls 1d6x100 and gets \d+\./);
    await expect
      .poll(async () => flargGold((await sam.client.getGame(tableId)).view.party))
      .toBeGreaterThanOrEqual(goldBefore + 100);
    await screenshot(ruth.page, 'referee-dice-coins');

    const time = await openQuickAction(ruth.page, 'Advance time');
    await time.getByText('Custom amount').click();
    await time.getByRole('radio', { name: 'Roll' }).click();
    const span = time.getByRole('textbox', { name: 'Dice' });
    await span.fill('1d4');
    await choose(ruth.page, time.getByRole('combobox', { name: 'Unit' }), /^Turns/);
    await time.getByRole('button', { name: 'Advance', exact: true }).click();
    await expect(time.getByRole('status')).toContainText(/The referee rolls 1d4 and gets [1-4]\./);
  });

  test('the referee gives a gem with a rolled value, and a named piece of jewellery at a set value', async ({
    crew,
  }) => {
    const { ruth, sam, tableId } = await bellTable(crew);
    const form = await openQuickAction(ruth.page, 'Give a gem or jewellery');
    await choose(ruth.page, form.getByRole('combobox', { name: 'Member' }), 'Tinks');
    await form.getByRole('button', { name: 'Give', exact: true }).click();
    await expect(form.getByRole('status')).toBeVisible();
    await expect
      .poll(async () => valuablesOf((await sam.client.getGame(tableId)).view.party, 'Tinks'))
      .toEqual([expect.objectContaining({ kind: 'gem', name: 'Gem' })]);

    await form.getByRole('radio', { name: 'Jewellery' }).click();
    await form.getByRole('textbox', { name: 'Name' }).fill('Silver torque');
    await form.getByRole('radio', { name: 'Set' }).first().click();
    await form.getByRole('spinbutton', { name: 'Value in gold pieces' }).fill('500');
    await form.getByRole('button', { name: 'Give', exact: true }).click();
    await expect
      .poll(async () =>
        valuablesOf((await sam.client.getGame(tableId)).view.party, 'Tinks').map((v) => v.name),
      )
      .toContain('Silver torque');
    const torque = valuablesOf((await sam.client.getGame(tableId)).view.party, 'Tinks').find(
      (v) => v.name === 'Silver torque',
    );
    expect(torque).toEqual(expect.objectContaining({ kind: 'jewellery', value_gp: 500 }));
    await screenshot(ruth.page, 'referee-give-valuable');

    // Sam reads the piece on Tinks's sheet.
    await sam.page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await sam.page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Tinks', exact: true })
      .click();
    const sheet = sam.page.getByRole('dialog', { name: /Tinks/ });
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await expect(sheet.getByRole('tabpanel', { name: 'Inventory' }).getByText(/Silver torque/)).toBeVisible();
  });

  test('the referee rules a goblin group’s morale, and the player never receives it', async ({ crew }) => {
    // With the session seed 5, the goblins open 30 feet away and the encounter waits for the party.
    const table = await bellTable(crew, { record: true }, 5);
    const { ruth, sam, tableId } = table;
    await meetGoblinsUpTheCorridor(table);
    const panel = encounterPanel(ruth.page);
    await panel.getByText('Monsters and referee tools').click();
    const roster = panel.getByLabel('Referee monster roster');
    await roster.getByRole('button', { name: /^Morale: Goblins?$/ }).click();
    const popover = ruth.page.getByRole('dialog', { name: /^Morale: Goblins?$/ });
    await expect(popover.getByRole('button', { name: 'Clear ruling' })).toHaveCount(0);
    await popover.getByRole('spinbutton', { name: 'Morale' }).fill('2');
    await popover.getByRole('button', { name: 'Set morale' }).click();
    await expect(roster.getByText('Morale 2', { exact: true })).toBeVisible();
    await expect(popover).toHaveCount(0);
    await screenshot(ruth.page, 'referee-morale-ruling');
    expect((await ruth.client.getGame(tableId)).referee?.encounter?.groups[0]?.morale_ruling).toBe(2);

    // Sam's frames and page have no trace of it. Sam has received the push for the ruling's revision first.
    const { revision } = await ruth.client.getGame(tableId);
    await expect
      .poll(() => sam.received.some((frame) => frame.includes(`"revision":${revision}`)))
      .toBe(true);
    await expect(sam.page.getByRole('region', { name: 'Encounter' })).toBeVisible();
    const frames = sam.received.join('\n');
    expect(frames.length).toBeGreaterThan(0);
    expect(frames).not.toContain('group_morale_set');
    expect(frames).not.toContain('morale_ruling');
    await expect(sam.page.getByText('Morale 2', { exact: true })).toHaveCount(0);

    // Clear removes the badge.
    await roster.getByRole('button', { name: /^Morale: Goblins?$/ }).click();
    await ruth.page
      .getByRole('dialog', { name: /^Morale: Goblins?$/ })
      .getByRole('button', { name: 'Clear ruling' })
      .click();
    await expect(roster.getByText('Morale 2', { exact: true })).toHaveCount(0);
    expect((await ruth.client.getGame(tableId)).referee?.encounter?.groups[0]?.morale_ruling).toBeNull();
  });

  test('an unwitnessed trap ruling leaves the player’s scene as it was, and the referee sees the belief', async ({
    crew,
  }) => {
    const { ruth, sam, table } = await dungeonTable(crew, { seed: 4 });
    const scene = scenePanel(sam.page);
    await lightTorch(sam.page);
    await openScene(sam.page);
    await placeParty(ruth.client, table.id, { dungeon: 'priory', level: 1, x: 9, y: 3, facing: 'east' });
    await send(sam.client, table.id, {
      command_type: 'search',
      character_id: 'character-0001',
      kind: 'room_traps',
    });
    const header = scene.getByRole('heading', { name: 'Scriptorium' }).locator('xpath=ancestor::header');
    await expect(header.getByText('Trapped', { exact: true })).toBeVisible();

    const now = await openRefereeSection(ruth.page, 'now');
    const control = now.getByRole('radiogroup', { name: 'Trap state: Room trap' });
    const sees = now.getByRole('checkbox', { name: 'The party sees it: Room trap' });
    await expect(sees).toBeChecked();
    await expect(now.getByText(/The party last saw it/)).toHaveCount(0);
    await sees.click();
    await control.getByRole('radio', { name: 'Disarmed', exact: true }).click();
    await expect(control.getByRole('radio', { name: 'Disarmed', exact: true })).toBeChecked();
    await expect(now.getByText('The party last saw it armed.')).toBeVisible();
    // The box is checked again for the next ruling.
    await expect(sees).toBeChecked();
    await screenshot(ruth.page, 'referee-trap-unwitnessed');

    // The party's view still holds the trap as found, and Sam's scene shows it so.
    const scriptorium = (await sam.client.getGame(table.id)).view.explored
      .flatMap((level) => level.areas)
      .find((area) => area.id === 'scriptorium');
    expect(scriptorium?.trap_state).toBe('found');
    await expect(header.getByText('Trapped', { exact: true })).toBeVisible();
    await expect(header.getByText('Trap disarmed', { exact: true })).toHaveCount(0);

    // A ruling the party sees ends the difference.
    await control.getByRole('radio', { name: 'Armed', exact: true }).click();
    await expect(now.getByText(/The party last saw it/)).toHaveCount(0);
  });

  test('clearing a condition lists what bxapi will clear and gives its reason for the rest', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const { table, path } = await setupTable({
      name: 'Undercroft',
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
    // Flarg is asleep from the spell and from Ruth's ruling, and Tinks from the spell alone.
    await send(ruth.client, id, {
      command_type: 'set_member_condition',
      character_id: 'character-0001',
      condition: 'asleep',
    });
    await openTable(ruth.page, path);

    const form = await openQuickAction(ruth.page, 'Set or clear a condition');
    await form.getByRole('radio', { name: 'Clear condition' }).click();
    await choose(ruth.page, form.getByRole('combobox', { name: 'Member' }), /^Flarg/);
    await form.getByRole('combobox', { name: 'Condition' }).click();
    await expect(ruth.page.getByRole('option', { name: 'Asleep', exact: true })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await ruth.page.keyboard.press('Escape');

    await choose(ruth.page, form.getByRole('combobox', { name: 'Member' }), /^Tinks/);
    await form.getByRole('combobox', { name: 'Condition' }).click();
    const asleep = ruth.page.getByRole('option', { name: /^Asleep/ });
    await expect(asleep).toHaveAttribute('aria-disabled', 'true');
    await expect(asleep).toContainText('Something other than your ruling keeps Tinks asleep.');
    await screenshot(ruth.page, 'referee-clear-condition-reason');
  });
});
