/**
 * Exploration in The Drowned Bell: moving, doors, treasure (emptied, out of reach, and dropped), a room trap, stairs,
 * light, the map's tools, and a reload in the middle of the dungeon. The referee moves the party between spots with
 * `place_party` through the SDK, and the player drives the thing under test through the interface. Each test fixes
 * the session seed, because a door, a search, a trap, and a torch each roll dice.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Locator, Page } from '@playwright/test';
import { REPO_ROOT, SCREENS_DIR } from './support/env';
import type { Actor } from './support/fixtures';
import { combatTable, encounterPanel, stepParty, walkIntoGuardroom } from './support/combat';
import { expect, expectNoRawText, readFeedLines, test } from './support/fixtures';
import {
  openMapMenu,
  clickSquare,
  dungeonMap,
  dungeonTable,
  expectPartyAt,
  explorationParty,
  lightStatus,
  lightTorch,
  mapAnnouncement,
  mapOptions,
  menuEntries,
  notifications,
  openScene,
  partyActions,
  pickFromMenu,
  scenePanel,
  showKeyboardCursor,
  squarePoint,
  type DungeonTable,
} from './support/map';
import type { GameState } from '@bxvtt/shared/protocol';
import { searchFor } from './support/party-actions';
import { enterDungeon, openTable, placeParty, send, setupTable, openStory } from './support/table';

const PRIORY = 'priory';

/** Puts the party on a square of the priory. */
function placer({ ruth, table }: DungeonTable) {
  return (x: number, y: number, facing: 'north' | 'south' | 'east' | 'west', level = 1) =>
    placeParty(ruth.client, table.id, { dungeon: PRIORY, level, x, y, facing });
}

/**
 * Settles a guarded area for good, so its treasure is offered. The referee clears the area of its monsters with
 * `resolve_area` (osrlib 2.18.0) before the party meets them, so the party walks in or is placed inside to an empty
 * room, and the area's caches are no longer guarded.
 *
 * @param setup - The table.
 * @param area - The area's ID in the priory, and its level.
 */
async function settleGuardedArea(setup: DungeonTable, area: { id: string; level?: number }): Promise<void> {
  const { ruth, table } = setup;
  await send(ruth.client, table.id, {
    command_type: 'resolve_area',
    dungeon_id: PRIORY,
    level_number: area.level ?? 1,
    area_id: area.id,
  });
}

/**
 * The Drowned Bell with a hidden purse and a hidden trapdoor on one square of the gatehouse stair (13, 21), and an
 * open side in place of the scriptorium's west door (9, 3), so a search from 8, 3 can find the room's trap across it.
 */
function bellWithSecrets(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: {
      name: string;
      dungeons: Array<{
        levels: Array<{
          edges: Record<string, unknown>;
          areas: Array<{ id: string; features: Array<Record<string, unknown>> }>;
          transitions: Array<Record<string, unknown>>;
        }>;
      }>;
    };
  };
  document.payload.name = 'The Drowned Bell, with secrets';
  const level = document.payload.dungeons[0]?.levels[0];
  const gate = level?.areas.find((area) => area.id === 'gatehouse_stair');
  const template = level?.areas.flatMap((area) => area.features).find((f) => f.kind === 'treasure_cache');
  const trapdoor = level?.transitions.find((transition) => transition.kind === 'trapdoor');
  if (!level || !gate || !template || !trapdoor) throw new Error('The Drowned Bell changed.');
  level.edges['9,3:west'] = { kind: 'open', door: null };
  gate.features.push({
    ...template,
    id: 'hidden_purse',
    description: 'A loose stone hides a purse.',
    referee_notes: '',
    cell: [13, 21],
    item_ids: [],
    magic_item_ids: [],
    magic_items: [],
    valuables: [],
    coins: { pp: 0, gp: 12, ep: 0, sp: 0, cp: 0 },
    trap: null,
    hidden: true,
    guarded: true,
  });
  trapdoor.hidden = true;
  trapdoor.position = [13, 21];
  return document as unknown as AdventureDocument;
}

/** A long level name, which the map's toolbar has to cut off at 1440 px when the dungeon's name follows it. */
const NIGHT_CELLARS = 'The Night Cellars under the Chapter House of Saint Corvane';

/** Expects an element's box to lie inside another's, such as a control inside the map's stage. */
async function expectInside(inner: Locator, outer: Locator): Promise<void> {
  const a = await inner.boundingBox();
  const b = await outer.boundingBox();
  if (a === null || b === null) throw new Error('An element is not on screen.');
  expect(a.x).toBeGreaterThanOrEqual(b.x);
  expect(a.y).toBeGreaterThanOrEqual(b.y);
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + b.width);
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + b.height);
}

/**
 * The Drowned Bell with level names, and a copy of the priory as a second dungeon, the Gull Tower, whose levels
 * have none. The priory's third level has a name that the party never learns in the test.
 */
function bellWithLevelNames(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: {
      name: string;
      dungeons: Array<{ id: string; name: string; levels: Array<{ number: number; name?: string }> }>;
    };
  };
  document.payload.name = 'The Drowned Bell, with level names';
  const priory = document.payload.dungeons[0];
  if (!priory || priory.levels.length < 3) throw new Error('The Drowned Bell changed.');
  const tower = { ...structuredClone(priory), id: 'gull_tower', name: 'The Gull Tower' };
  const names = ['The Undercroft', NIGHT_CELLARS, 'Bell pit'];
  priory.levels.forEach((level, index) => (level.name = names[index] ?? ''));
  for (const level of tower.levels) level.name = '';
  document.payload.dungeons.push(tower);
  return document as unknown as AdventureDocument;
}

/** Ruth referees The Drowned Bell with secrets, and Sam plays the exploration party in the priory. */
async function secretsTable(crew: Parameters<typeof dungeonTable>[0], seed: number): Promise<DungeonTable> {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    name: 'Secrets',
    referee: ruth,
    players: [sam],
    party: explorationParty(sam, ruth),
    start: false,
  });
  const listing = await ruth.client.uploadAdventure(setup.table.id, bellWithSecrets());
  await ruth.client.startGame(setup.table.id, { adventure_id: listing.id, seed });
  await enterDungeon(sam.client, setup.table.id, PRIORY);
  await send(sam.client, setup.table.id, {
    command_type: 'light_source',
    character_id: 'character-0001',
    item_id: 'torch',
    until_lit: true,
  });
  await openTable(sam.page, setup.path);
  await expect(dungeonMap(sam.page)).toBeVisible();
  return { ...setup, ruth, sam };
}

/** Opens the feed tab and returns its lines. */
async function feedLines(page: Page): Promise<string[]> {
  // On a phone the table's panels sit behind a button.
  const panels = page.getByRole('button', { name: 'Open table panels' });
  if (await panels.isVisible()) await panels.click();
  await openStory(page);
  return readFeedLines(page);
}

/** A screenshot of a 120-pixel square of the map around a square, for comparing what two people see. */
async function mapPatch(page: Page, dx: number, dy: number): Promise<Buffer> {
  const point = await squarePoint(page, dx, dy);
  return page.screenshot({ clip: { x: point.x - 60, y: point.y - 60, width: 120, height: 120 } });
}

test.describe('exploration', () => {
  test('the caller moves and turns with the keyboard and moves by click, and a wall refuses a move', async ({
    crew,
  }) => {
    const { sam, ruth, table } = await dungeonTable(crew);
    await expectPartyAt(sam.page, 14, 23);

    // The party stands on the way out, so the scene panel offers the trip back to town.
    await openScene(sam.page);
    const town = scenePanel(sam.page)
      .getByRole('listitem')
      .filter({ hasText: 'The way back to town is here.' });
    await expect(town.getByRole('button', { name: 'Return to town' })).toBeVisible();

    // The map's description says what the arrow keys do (D-204), and its name leaves that out, so a screen reader
    // reads it once.
    const keys =
      /The up arrow key moves the party forward\. The left and right arrow keys turn it, and the down arrow key turns it around\./;
    await expect(dungeonMap(sam.page)).not.toHaveAccessibleName(/arrow key moves the party/);
    await expect(dungeonMap(sam.page)).toHaveAccessibleDescription(keys);

    // The up arrow moves the party forward while the map has focus, and the referee sees the move.
    await dungeonMap(sam.page).focus();
    await sam.page.keyboard.press('ArrowUp');
    await expectPartyAt(sam.page, 14, 22);
    await expectPartyAt(ruth.page, 14, 22);
    await expect(town).toHaveCount(0);

    // The right arrow turns the party without moving it, and an up arrow pressed at once steps the new way.
    await sam.page.keyboard.press('ArrowRight');
    await sam.page.keyboard.press('ArrowUp');
    await expectPartyAt(sam.page, 15, 22);
    await expect(sam.page.getByText('The party is at 15, 22, facing east.')).toBeAttached();
    // The down arrow turns the party around.
    await sam.page.keyboard.press('ArrowDown');
    await expect(sam.page.getByText('The party is at 15, 22, facing west.')).toBeAttached();
    await sam.page.keyboard.press('ArrowUp');
    await expectPartyAt(sam.page, 14, 22);

    // W, A, S, and D no longer move the party.
    await sam.page.keyboard.press('w');
    await sam.page.waitForTimeout(800);
    await expectPartyAt(sam.page, 14, 22);

    // A click on the square beside the party moves it there.
    await clickSquare(sam.page, -1, 0);
    await expectPartyAt(sam.page, 13, 22);
    await expectPartyAt(ruth.page, 13, 22);
    await expect
      .poll(async () => (await sam.client.getGame(table.id)).view.location)
      .toMatchObject({ position: [13, 22] });

    // West of the stair is solid rock. bxapi refuses the move, and the player reads why beside the party. The click
    // left the party facing west.
    await dungeonMap(sam.page).focus();
    await sam.page.keyboard.press('ArrowUp');
    await expect(sam.page.getByText(/wall/i).first()).toBeVisible();
    await expectPartyAt(sam.page, 13, 22);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-blocked-move.png` });
  });

  test('an ordinary door opens, a stuck door is forced, and a gated door wants holy water', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam, ruth, table } = setup;
    const place = placer(setup);
    const scene = scenePanel(sam.page);
    const door = scene.getByRole('button', { name: 'Door' });
    await lightTorch(sam.page);
    await openScene(sam.page);

    // The chapter house's south door, from the corridor below it.
    await place(12, 15, 'north');
    await expect(scene.getByText('A door to the north is closed.')).toBeVisible();
    await pickFromMenu(door, 'Open door');
    await expect(scene.getByText('A door to the north is open.')).toBeVisible();

    // The chapter house's north door is stuck. Flarg forces it.
    await place(12, 9, 'south');
    await expect(scene.getByText('A door to the south is closed.')).toBeVisible();
    await pickFromMenu(door, 'Open door');
    // The refusal shows beside the party, and the map's live region speaks the same words.
    await expect(sam.page.getByText('The door is stuck.').first()).toBeVisible();
    await expect(scene.getByText('The door is stuck.')).toBeVisible();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (await scene.getByText('A door to the south is open.').isVisible()) break;
      await pickFromMenu(door, 'Force door', /^Flarg/);
      await sam.page.waitForTimeout(500);
    }
    await expect(scene.getByText('A door to the south is open.')).toBeVisible();

    // The chapel's bronze doors refuse with the adventure's own words until someone carries holy water.
    await place(18, 15, 'north');
    await send(ruth.client, table.id, {
      command_type: 'remove_item',
      character_id: 'character-0004',
      item_id: 'holy_water',
      quantity: 1,
    });
    await pickFromMenu(door, 'Open door');
    await expect(sam.page.getByText(/POUR AND ENTER/).first()).toBeVisible();
    await expect(scene.getByText('A door to the north is closed.')).toBeVisible();
    await send(ruth.client, table.id, {
      command_type: 'grant_item',
      character_id: 'character-0004',
      item_id: 'holy_water',
      quantity: 1,
    });
    await pickFromMenu(door, 'Open door');
    await expect(scene.getByText('A door to the north is open.')).toBeVisible();

    const lines = await feedLines(sam.page);
    expect(lines.join('\n')).toMatch(/holy water runs away/);
    expectNoRawText(lines, "Sam's feed after the doors");
  });

  test('walking into a closed door opens it and steps through, and a stuck door keeps the party where it is', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam, table } = setup;
    const place = placer(setup);
    await lightTorch(sam.page);

    // The chapter house's south door, from the corridor below it. One press opens the door and steps through.
    await place(12, 15, 'north');
    await dungeonMap(sam.page).focus();
    await sam.page.keyboard.press('ArrowUp');
    await expectPartyAt(sam.page, 12, 14);
    const entries = (await sam.client.getFeed(table.id)).entries.filter((entry) => entry.kind === 'game');
    expect(entries.slice(-2).map((entry) => entry.command_type)).toEqual(['open_door', 'move_party']);

    // The chapter house's north door is stuck. bxapi refuses to open it, the refusal shows beside the party as a
    // blocked step's does with the door menu's way through, and the party stays put.
    await place(12, 9, 'south');
    await dungeonMap(sam.page).focus();
    await sam.page.keyboard.press('ArrowUp');
    await expect(
      sam.page.getByText('The door is stuck. To go through, choose Force door.', { exact: true }).first(),
    ).toBeVisible();
    await expectPartyAt(sam.page, 12, 9);

    // The cellarer's store is locked, and Tinks can pick its lock.
    await place(2, 18, 'south');
    await dungeonMap(sam.page).focus();
    await sam.page.keyboard.press('ArrowUp');
    await expect(
      sam.page
        .getByText('The door is locked. To go through, choose Pick lock or Force door.', { exact: true })
        .first(),
    ).toBeVisible();
    await expectPartyAt(sam.page, 2, 18);
  });

  test('a member who already listened leaves the Listen menu, and Listen says so once both did', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam } = setup;
    await lightTorch(sam.page);
    // The chapter house's south door, from the corridor below it.
    await placer(setup)(12, 15, 'north');
    const listen = partyActions(sam.page).getByRole('button', { name: 'Listen' });
    await expect(listen).not.toHaveAttribute('aria-disabled', 'true');

    // Sam plays Flarg and Tinks. Once Flarg listened, the menu offers Tinks alone.
    await pickFromMenu(listen, 'Flarg');
    await expect.poll(() => menuEntries(listen)).toEqual(['Listen at door: Tinks']);

    // Once Tinks listened too, the button is off and names who did.
    await pickFromMenu(listen, 'Listen at door: Tinks');
    await expect(listen).toHaveAttribute('aria-disabled', 'true');
    await expect(listen).toHaveAccessibleDescription('Flarg and Tinks have already listened at this door.');
  });

  test('a locked door: the thief picks the lock and the caller opens it', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam } = setup;
    const scene = scenePanel(sam.page);
    const door = scene.getByRole('button', { name: 'Door' });
    await lightTorch(sam.page);
    await openScene(sam.page);

    // The cellarer's store, south of the kitchen.
    await placer(setup)(2, 18, 'south');
    await pickFromMenu(door, 'Open door');
    await expect(sam.page.getByText(/locked/i).first()).toBeVisible();
    await expect(scene.getByText('The door is locked.')).toBeVisible();
    // Only the thief has the skill, so the menu names her.
    await pickFromMenu(door, 'Pick lock: Tinks');
    await expect(scene.getByText('The door is unlocked.')).toBeVisible();
    await pickFromMenu(door, 'Open door');
    await expect(scene.getByText('A door to the south is open.')).toBeVisible();
  });

  test('a sleeping fighter is not offered Pick lock, and a sleeping thief is named as unable to act', async ({
    crew,
  }) => {
    // Mazpar puts Flarg and Tinks to sleep with a spell prepared in town.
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
    await enterDungeon(sam.client, id, PRIORY);
    await openTable(sam.page, path);
    await expect(dungeonMap(sam.page)).toBeVisible();
    const scene = scenePanel(sam.page);
    const door = scene.getByRole('button', { name: 'Door' });
    await lightTorch(sam.page);
    await openScene(sam.page);
    await placeParty(ruth.client, id, { dungeon: PRIORY, level: 1, x: 2, y: 18, facing: 'south' });
    await pickFromMenu(door, 'Open door');
    await expect(scene.getByText('The door is locked.')).toBeVisible();
    await expect.poll(() => menuEntries(door)).toContain('Pick lock: Tinks');

    await send(ruth.client, id, {
      command_type: 'cast_spell',
      character_id: 'character-0004',
      spell_id: 'sleep',
      mode: 'hd_budget',
      targets: ['character-0001', 'character-0002'],
    });
    const game = await sam.client.getGame(id);
    const asleep = game.view.party.filter((m) => m.conditions.length > 0).map((m) => m.name);
    expect(asleep).toEqual(['Flarg', 'Tinks']);
    // From osrlib 2.15 the engine checks the class first: the sleeping fighter is not a thief, and the sleeping
    // thief can't act.
    const edge = game.view.explored
      .flatMap((level) => Object.values(level.edges))
      .find(
        (e) => Object.keys(e.pick_lock_rejections).length > 0 && e.pick_lock_rejections['character-0002'],
      );
    const codes = (member: string) => edge?.pick_lock_rejections[member]?.map((r) => r.code);
    expect(codes('character-0001')).toEqual(['exploration.lock.not_a_thief']);
    expect(codes('character-0002')).toEqual(['session.command.member_incapacitated']);

    // The menu names the thief that can't act, and doesn't name the sleeping fighter at all.
    await door.click();
    const pick = sam.page.getByRole('menuitem', { name: /^Pick lock/ });
    await expect(pick).toHaveCount(1);
    await expect(pick).toContainText("Tinks can't act right now.");
    await expect(pick).toHaveAttribute('aria-disabled', 'true');
    await expect(sam.page.getByRole('menuitem', { name: /Flarg/ })).toHaveCount(0);
    await sam.page.keyboard.press('Escape');

    // The same holds at a treasure, for Check for traps and Disarm trap.
    const chapel = await placeParty(ruth.client, id, {
      dungeon: PRIORY,
      level: 1,
      x: 17,
      y: 12,
      facing: 'east',
    });
    const altar = chapel.view.explored
      .flatMap((level) => level.features)
      .find((feature) => feature.kind === 'treasure_cache' && feature.area_id === 'chapel');
    for (const map of [altar?.inspect_rejections, altar?.remove_trap_rejections]) {
      const flarg = map?.['character-0001']?.map((r) => r.code);
      expect(flarg).toEqual(['exploration.trap.not_a_thief']);
    }
    expect(altar?.inspect_rejections['character-0002']?.map((r) => r.code)).toEqual([
      'session.command.member_incapacitated',
    ]);
  });

  test('a secret door shows only after a search finds it', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam, ruth } = setup;
    const scene = scenePanel(sam.page);
    await lightTorch(sam.page);
    await openScene(sam.page);
    await openScene(ruth.page);

    // The chapter house's east wall hides the way into the chapel.
    await placer(setup)(15, 12, 'east');
    await expect(scene.getByRole('heading', { name: 'Chapter house' })).toBeVisible();
    await expect(scene.getByText(/A door to the east/)).toHaveCount(0);
    const search = partyActions(sam.page).getByRole('button', { name: 'Search' });
    for (const member of ['Flarg', 'Tinks', 'Clarence', 'Mazpar']) {
      if (await scene.getByText(/A door to the east/).isVisible()) break;
      await pickFromMenu(search, 'Search for secret doors', member);
      await sam.page.waitForTimeout(800);
    }
    await expect(scene.getByText('A door to the east is closed.')).toBeVisible();
    // The referee's lens shows the same door, now found.
    await expect(scenePanel(ruth.page).getByText('A door to the east is closed.')).toBeVisible();

    const lines = await feedLines(sam.page);
    expect(lines.join('\n')).toMatch(/secret door/i);
  });

  test('treasure with a trap hurts the taker, and treasure without one goes into packs', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam } = setup;
    const place = placer(setup);
    const scene = scenePanel(sam.page);
    await openScene(sam.page);

    // The warden's iron chest is trapped, but the party hasn't found the trap, so the row doesn't say so.
    await settleGuardedArea(setup, { id: 'wardens_cell' });
    await place(26, 17, 'east');
    await openScene(sam.page);
    const take = scene.getByRole('button', { name: 'Take', exact: true });
    await expect(scene.getByText(/A heavy hasp holds the lid shut/)).toBeVisible();
    await expect(scene.getByText('Trapped', { exact: true })).toHaveCount(0);
    await expect(take).toHaveAccessibleDescription(/A heavy hasp holds the lid shut/);
    const treasureMenu = partyActions(sam.page).getByRole('button', { name: /^Treasure/ });
    await expect(treasureMenu).toBeVisible();
    await take.click();
    // The emptied chest stays in the scene with an "Emptied" badge, and nothing offers to take it again.
    const chest = scene.getByRole('listitem').filter({ hasText: 'A heavy hasp holds the lid shut' });
    await expect(chest.getByText('Emptied', { exact: true })).toBeVisible();
    await expect(take).toHaveCount(0);
    await expect(scene.getByRole('button', { name: 'Take anyway' })).toHaveCount(0);
    await expect(chest.getByRole('button')).toHaveCount(0);
    await expect(treasureMenu).toHaveCount(0);
    let lines = await feedLines(sam.page);
    expect(lines.join('\n')).toMatch(/trap/i);
    expect(lines.join('\n')).toMatch(/iron key/i);
    // The marching order row's button names the member, and its description gives her hit points.
    await sam.page.getByRole('tab', { name: 'Party' }).click();
    await expect(
      sam.page
        .getByRole('list', { name: 'Marching order' })
        .getByRole('button', { name: 'Flarg', exact: true }),
    ).toHaveAccessibleDescription(/, [1-9] of 10 hit points/);

    // The chapel altar has no trap.
    await place(17, 12, 'east');
    await expect(take).toBeVisible();
    await take.click();
    await expect(take).toHaveCount(0);
    lines = await feedLines(sam.page);
    expect(lines.join('\n')).toMatch(/2 vials of holy water/i);
    // The feed names a piece of jewellery by its own name, which the player view shows in the taker's inventory.
    expect(lines.join('\n')).toMatch(/takes a silver altar candlestick/);
    expect(lines.join('\n')).not.toMatch(/piece of jewellery/);
    // The potion isn't identified, so the feed uses its masked name and doesn't say what it is.
    expect(lines.join('\n')).toMatch(/takes a potion\b/);
    expect(lines.join('\n')).not.toMatch(/potion of healing/i);
    expectNoRawText(lines, "Sam's feed after the treasure");
  });

  test('a named valuable reads by its phrase when it is taken, given, and dropped', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await openScene(sam.page);

    // The chapel altar holds two silver altar candlesticks, whose phrase is the default that osrlib makes.
    await placer(setup)(17, 12, 'east');
    await scene.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(scene.getByRole('button', { name: 'Take', exact: true })).toHaveCount(0);
    const game = await sam.client.getGame(table.id);
    const ids = Object.keys(game.view.valuable_names);
    expect(ids).toHaveLength(2);
    const carrying = (state: GameState, id: string) => {
      const member = state.view.party.find((candidate) =>
        JSON.stringify(candidate.inventory).includes(`"${id}"`),
      );
      if (member === undefined) throw new Error(`no one carries ${id}`);
      return member;
    };
    const [first, second] = ids;
    if (first === undefined || second === undefined) throw new Error('no valuable ids');
    const holder = carrying(game, first);
    const other = game.view.party.find((member) => member.id !== holder.id);
    if (other === undefined) throw new Error('the party has one member');
    const given = await send(sam.client, table.id, {
      command_type: 'give_items',
      character_id: holder.id,
      recipient_id: other.id,
      item_ids: [first],
    });
    const dropper = carrying(given, second);
    await send(sam.client, table.id, {
      command_type: 'drop_items',
      character_id: dropper.id,
      item_ids: [second],
    });

    const lines = (await feedLines(sam.page)).join('\n');
    expect(lines).toMatch(new RegExp(`${holder.name} takes .*silver altar candlesticks?`));
    expect(lines).toContain(`${holder.name} gives a silver altar candlestick to ${other.name}.`);
    expect(lines).toContain(`${dropper.name} drops a silver altar candlestick.`);
    expect(lines).not.toMatch(/piece of jewellery/);
    // The dropped candlestick lies in a pile that the scene lists by the same phrase.
    await openScene(sam.page);
    await expect(scene.getByText('A silver altar candlestick.', { exact: true })).toBeVisible();
    expectNoRawText(await feedLines(sam.page), "Sam's feed after the candlesticks");
  });

  test("a possessive valuable reads by the phrase the adventure's author set", async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await openScene(sam.page);

    // The sealed coffin in the founders' tomb, on level 2, holds the abbot's gold ring, whose default phrase would be "an abbot's".
    await settleGuardedArea(setup, { id: 'founders_tomb', level: 2 });
    await placer(setup)(22, 3, 'east', 2);
    await openScene(sam.page);
    await scene.getByRole('button', { name: 'Take', exact: true }).click();
    await expect(scene.getByRole('button', { name: 'Take', exact: true })).toHaveCount(0);
    const game = await sam.client.getGame(table.id);
    expect(Object.values(game.view.valuable_names)).toEqual(["Abbot's gold ring"]);
    expect(Object.values(game.view.valuable_phrases)).toEqual(["the abbot's gold ring"]);
    const lines = (await feedLines(sam.page)).join('\n');
    expect(lines).toMatch(/ takes the abbot's gold ring and /);
    expect(lines).not.toMatch(/an abbot's|piece of jewellery/);
  });

  test('a treasure out of reach says to step closer, and stepping onto it offers Take', async ({ crew }) => {
    // With this seed, Flarg's torch lights and the step onto the ledge doesn't spring the broken stair's trap.
    const setup = await dungeonTable(crew, { seed: 7 });
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await send(sam.client, table.id, {
      command_type: 'light_source',
      character_id: 'character-0001',
      item_id: 'torch',
    });
    await openScene(sam.page);

    // The satchel lies on the ledge, one square west of the party, in the same room.
    await placer(setup)(2, 7, 'west');
    await expect(scene.getByRole('heading', { name: 'Broken stair' })).toBeVisible();
    const satchel = scene.getByRole('listitem').filter({ hasText: 'A satchel of oiled leather' });
    await expect(satchel).toBeVisible();
    await expect(satchel.getByText('Step closer to reach it.')).toBeVisible();
    await expect(satchel.getByRole('button')).toHaveCount(0);
    await expect(partyActions(sam.page).getByRole('button', { name: /^Treasure/ })).toHaveCount(0);

    await stepParty(sam.page, 'west', [1, 7]);
    // Sam's own step inside the room folds his panel, so he opens it again.
    await expect(scene.getByRole('button', { name: 'Expand' })).toBeVisible();
    await openScene(sam.page);
    await expect(satchel.getByText('Step closer to reach it.')).toHaveCount(0);
    await expect(satchel.getByRole('button', { name: 'Take', exact: true })).toBeVisible();
    await expect(partyActions(sam.page).getByRole('button', { name: /^Treasure/ })).toBeVisible();
  });

  test('a nested menu at phone width keeps a gutter from both edges of the screen', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam } = setup;
    await placer(setup)(17, 12, 'east');
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await partyActions(sam.page).getByRole('button', { name: 'More actions' }).click();
    const treasure = sam.page.getByRole('menuitem', { name: /^Treasure/ });
    await treasure.click();
    const submenu = sam.page
      .getByRole('menu')
      .filter({ has: sam.page.getByRole('menuitem', { name: 'Take' }) });
    // Radix places the submenu and the kit then moves it in from the edge, so the box settles a moment after it shows.
    await expect
      .poll(async () => {
        const box = await submenu.boundingBox();
        return box !== null && box.x >= 16 && box.x + box.width <= 390 - 16;
      })
      .toBe(true);
    // The submenu now covers the item that opened it, and it stays open.
    await expect(submenu).toBeVisible();
    await expect(submenu.getByRole('menuitem', { name: 'Take' })).toBeVisible();
  });

  test('a room trap the party springs shows as a badge beside the room’s name', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await openScene(sam.page);

    // The corridor west of the scriptorium. Walking in brings down the loose blocks in its ceiling.
    await placer(setup)(8, 3, 'east');
    await send(sam.client, table.id, { command_type: 'open_door', direction: 'east' });
    await expect(scene.getByText('Trap sprung', { exact: true })).toHaveCount(0);
    await stepParty(sam.page, 'east', [9, 3]);
    await expect(scene.getByRole('heading', { name: 'Scriptorium' })).toBeVisible();
    const badge = scene.getByText('Trap sprung', { exact: true });
    await expect(badge).toBeVisible();
    // The badge belongs to the room, not to a row of the list.
    await expect(
      scene.getByRole('list', { name: 'Things here' }).getByText('Trap sprung', { exact: true }),
    ).toHaveCount(0);
    await expect(scene.getByText(/trap in this room/i)).toHaveCount(0);
    // It stays in the header when the panel folds.
    await scene.getByRole('button', { name: 'Collapse' }).click();
    await expect(scene.getByRole('button', { name: 'Expand' })).toBeVisible();
    await expect(badge).toBeVisible();
  });

  test('dropped goods list what lies there by name, and Pick up takes them', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await openScene(sam.page);

    // Flarg and Tinks put down some of their gear in the corridor south of the chapter house.
    await placer(setup)(12, 15, 'north');
    await send(sam.client, table.id, {
      command_type: 'drop_items',
      character_id: 'character-0001',
      item_ids: ['torch', 'torch', 'tinder_box'],
      coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 },
    });
    await send(sam.client, table.id, {
      command_type: 'drop_items',
      character_id: 'character-0002',
      item_ids: ['thieves_tools'],
    });
    const pile = scene.getByRole('listitem').filter({ hasText: 'Dropped goods lie here.' });
    const contents = '5 gold pieces, 2 torches, a tinder box, and a set of thieves’ tools.';
    await expect(pile.getByText(contents, { exact: true })).toBeVisible();
    const pickUp = pile.getByRole('button', { name: 'Pick up dropped goods' });
    await expect(pickUp).toHaveText('Pick up');
    await expect(pickUp).toHaveAccessibleDescription(contents);

    await pickUp.click();
    await expect(pile).toHaveCount(0);
    await expect.poll(async () => Object.keys((await sam.client.getGame(table.id)).view.piles)).toEqual([]);
    const lines = await feedLines(sam.page);
    expect(lines.join('\n')).toMatch(/2 torches/);
    expect(lines.join('\n')).toMatch(/thieves’ tools/);
    expectNoRawText(lines, "Sam's feed after the pick-up");
  });

  test('a scene panel the player expanded stays open through a press on the map, a step, and a new room', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam } = setup;
    const scene = scenePanel(sam.page);
    await expectPartyAt(sam.page, 14, 23);

    // Sam folds the panel and expands it again, so it is his to close.
    await scene.getByRole('button', { name: 'Collapse' }).click();
    await scene.getByRole('button', { name: 'Expand' }).click();
    await expect(scene.getByRole('heading', { name: 'Gatehouse stair' })).toBeVisible();
    const collapse = scene.getByRole('button', { name: 'Collapse' });
    await expect(collapse).toBeVisible();

    // A step with the keyboard, and then a press on the map that sends the party one square west.
    await stepParty(sam.page, 'north', [14, 22]);
    await expect(collapse).toBeVisible();
    await clickSquare(sam.page, -1, 0);
    await expectPartyAt(sam.page, 13, 22);
    await expect(collapse).toBeVisible();

    // The referee puts the party in another room: the title and text change and the panel stays open.
    await placer(setup)(2, 7, 'west');
    await expect(scene.getByRole('heading', { name: 'Broken stair' })).toBeVisible();
    await expect(collapse).toBeVisible();

    // Collapse is the only thing that closes it.
    await collapse.click();
    await expect(scene.getByRole('button', { name: 'Expand' })).toBeVisible();
  });

  test('stairs take the party to the next level, and a player can look back at the first', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam, ruth } = setup;
    const scene = scenePanel(sam.page);

    // The night stair, in the north-west of the undercroft.
    await placer(setup)(3, 3, 'east');
    await expect(scene.getByText('Stairs lead down.')).toBeVisible();
    await scene.getByRole('button', { name: 'Go down the stairs' }).click();
    await expect
      .poll(async () => (await sam.client.getGame(setup.table.id)).view.location)
      .toMatchObject({ level_number: 2 });
    // The button's name is the level it shows, The Drowned Bell's second level. Its hover help says what it does.
    const levelButton = mapOptions(sam.page).getByRole('button', { name: 'The Crypts' });
    await expect(levelButton).toBeVisible();
    await levelButton.hover();
    await expect(sam.page.getByRole('tooltip')).toHaveText('Choose which level the map shows');
    await sam.page.mouse.move(0, 0);

    // Looking at the first level leaves the party where it is and offers a way back.
    await levelButton.click();
    await sam.page.getByRole('menuitemcheckbox', { name: 'The Undercroft, Level 1' }).click();
    await expect(
      sam.page.getByRole('status').filter({ hasText: 'The party is on another level, the Crypts.' }),
    ).toBeVisible();
    await sam.page.getByRole('button', { name: 'Show party' }).click();
    await expect(sam.page.getByRole('status').filter({ hasText: /The party is on/ })).toHaveCount(0);

    // The referee's map follows the party to the new level too.
    await expect(mapOptions(ruth.page).getByRole('button', { name: 'The Crypts' })).toBeVisible();
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-level-2.png` });
  });

  test('the map names each level, groups the switcher by dungeon, and marks unvisited levels for the referee', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      name: 'Named levels',
      referee: ruth,
      players: [sam],
      party: explorationParty(sam, ruth),
      start: false,
    });
    const listing = await ruth.client.uploadAdventure(setup.table.id, bellWithLevelNames());
    await ruth.client.startGame(setup.table.id, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, setup.table.id, PRIORY);
    await openTable(sam.page, setup.path);
    await openTable(ruth.page, setup.path);
    await expect(dungeonMap(sam.page)).toBeVisible();

    // A party that knows one level of one dungeon sees the level's name on the chip, as written.
    await expect(mapOptions(sam.page).getByText('The Undercroft', { exact: true })).toBeVisible();

    // Down the night stair to the second level.
    await placeParty(ruth.client, setup.table.id, { dungeon: PRIORY, level: 1, x: 3, y: 3, facing: 'east' });
    await scenePanel(sam.page).getByRole('button', { name: 'Go down the stairs' }).click();
    const levelButton = mapOptions(sam.page).getByRole('button', { name: NIGHT_CELLARS });
    await expect(levelButton).toBeVisible();

    // The menu groups the levels under the dungeon's name, with a named level's number after it.
    await levelButton.click();
    const menu = sam.page.getByRole('menu');
    await expect(menu.getByText("The priory on Corvane's Holm", { exact: true })).toBeVisible();
    await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(2);
    await expect(
      menu.getByRole('menuitemcheckbox', { name: `${NIGHT_CELLARS} (party), Level 2`, exact: true }),
    ).toBeVisible();
    // A player never learns the name of a level the party hasn't reached, and sees no Unvisited mark.
    await expect(menu.getByText('Bell pit')).toHaveCount(0);
    await expect(menu.getByRole('img', { name: 'Unvisited' })).toHaveCount(0);
    await menu.getByRole('menuitemcheckbox', { name: /^The Undercroft/ }).click();

    // The banner names the party's level as written, with only a leading "The" lowered. A long name wraps inside
    // the stage, and "Show party" stays on it.
    const banner = sam.page.getByRole('status').filter({ hasText: /^The party is/ });
    await expect(banner).toHaveText(
      'The party is on another level, the Night Cellars under the Chapter House of Saint Corvane.Show party',
    );
    await expectInside(sam.page.getByRole('button', { name: 'Show party' }), dungeonMap(sam.page));
    await sam.page.getByRole('button', { name: 'Show party' }).click();
    await expect(banner).toHaveCount(0);

    // The referee's lens lists every level of both dungeons, names the dungeon on the button, and marks the
    // levels the party hasn't reached.
    const refereeButton = mapOptions(ruth.page).getByRole('button', {
      name: `${NIGHT_CELLARS} in the priory on Corvane's Holm`,
    });
    await expect(refereeButton).toBeVisible();
    // At 1440 px the long label gives way: the toolbar's last control and the layer badge stay on the stage.
    await expectInside(
      mapOptions(ruth.page).getByRole('button', { name: /^Light: / }),
      dungeonMap(ruth.page),
    );
    await expectInside(ruth.page.getByText('Referee map', { exact: true }), dungeonMap(ruth.page));
    await refereeButton.click();
    const refereeMenu = ruth.page.getByRole('menu');
    await expect(refereeMenu.getByText('The Gull Tower', { exact: true })).toBeVisible();
    await expect(refereeMenu.getByRole('menuitemcheckbox')).toHaveCount(6);
    await expect(refereeMenu.getByRole('img', { name: 'Unvisited' })).toHaveCount(4);
    await expect(
      refereeMenu.getByRole('menuitemcheckbox', { name: 'Bell pit, Level 3, Unvisited', exact: true }),
    ).toBeVisible();
    await refereeMenu.getByRole('menuitemcheckbox', { name: /^Level 1/ }).click();
    await expect(
      mapOptions(ruth.page).getByRole('button', { name: 'Level 1 in the Gull Tower' }),
    ).toBeVisible();
    await expect(ruth.page.getByRole('status').filter({ hasText: /^The party is/ })).toHaveText(
      "The party is in another dungeon, the priory on Corvane's Holm.Show party",
    );

    // Ruth hears Sam's ping in the other dungeon, by its name. (A player hears only pings on levels the party has
    // mapped, so the referee's view of another dungeon is where this announcement is heard.)
    await sam.page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Ping' }).click();
    await showKeyboardCursor(sam.page);
    await expect(mapAnnouncement(sam.page, /Press Enter to ping here\./)).toBeAttached();
    await sam.page.keyboard.press('Enter');
    await expect(
      mapAnnouncement(ruth.page, "Sam pinged the map in another dungeon, the priory on Corvane's Holm."),
    ).toBeAttached();
  });

  test('a torch burns out after an hour of game time, and the map says so', async ({ crew }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam, ruth, table } = setup;
    await lightTorch(sam.page);
    const status = lightStatus(sam.page);
    const light = mapOptions(sam.page).getByRole('button', { name: /^Light: / });
    await expect(status).toHaveText("Flarg's torch, about 6 turns left");
    await expect(light).toHaveText('6 turns');
    await expect(light).toHaveAccessibleName("Light: Flarg's torch, about 6 turns left");
    // The party panel shows the light on the row of the member who carries it, in the map's words (D-207), and no
    // party-wide light banner.
    await sam.page.getByRole('tab', { name: 'Party' }).click();
    const order = sam.page.getByRole('list', { name: 'Marching order' });
    const flarg = order.getByRole('button', { name: /^Flarg\b/ });
    await expect(flarg).toHaveAccessibleDescription(
      /, torch, about 6 turns left\. Opens the character sheet\.$/,
    );
    await expect(order.getByRole('listitem').filter({ hasText: 'Flarg' })).toContainText(
      'Torch, about 6 turns left',
    );
    await expect(sam.page.getByRole('region', { name: 'The party', exact: true })).toHaveCount(0);

    await send(ruth.client, table.id, { command_type: 'advance_time', n: 3, unit: 'turn' });
    await expect(status).toHaveText("Flarg's torch, about 3 turns left");
    await expect(order.getByRole('listitem').filter({ hasText: 'Flarg' })).toContainText(
      'Torch, about 3 turns left',
    );
    await send(ruth.client, table.id, { command_type: 'advance_time', n: 3, unit: 'turn' });
    await expect(status).toHaveText('The party has no light.');
    await expect(light).toHaveAccessibleName('Light: The party has no light.');
    await expect(order.getByRole('listitem').filter({ hasText: 'Flarg' })).not.toContainText(/torch/i);
    const lines = await feedLines(sam.page);
    expect(lines.join('\n')).toMatch(/torch/i);
  });

  test('pings, drawings, and pins reach the other person, and the author erases a drawing', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981, reducedMotion: true });
    const { sam, ruth, table } = setup;
    const tools = (page: Page) => page.getByRole('toolbar', { name: 'Map tools' });
    await placer(setup)(12, 15, 'east');
    await expectPartyAt(sam.page, 12, 15);
    await expectPartyAt(ruth.page, 12, 15);
    await ruth.page.waitForTimeout(800);

    // A ping two squares east shows on the referee's map.
    const beforePing = await mapPatch(ruth.page, 2, 0);
    await tools(sam.page).getByRole('button', { name: 'Ping' }).click();
    await clickSquare(sam.page, 2, 0);
    await expect.poll(async () => (await mapPatch(ruth.page, 2, 0)).equals(beforePing)).toBe(false);

    // A drawing reaches the server and the referee's map.
    await tools(sam.page).getByRole('button', { name: 'Draw' }).click();
    const from = await squarePoint(sam.page, -3, -1);
    const to = await squarePoint(sam.page, -1, -1);
    const beforeDraw = await mapPatch(ruth.page, -2, -1);
    await sam.page.mouse.move(from.x, from.y);
    await sam.page.mouse.down();
    await sam.page.mouse.move(to.x, to.y, { steps: 8 });
    await sam.page.mouse.up();
    const level = { dungeon_id: PRIORY, level_number: 1 };
    const strokes = async () =>
      (await ruth.client.getAnnotations(table.id, level)).items.filter((item) => item.kind === 'stroke');
    await expect.poll(async () => (await strokes()).length).toBe(1);
    await expect.poll(async () => (await mapPatch(ruth.page, -2, -1)).equals(beforeDraw)).toBe(false);

    // A pin with a note: the referee opens it from her own map.
    await tools(sam.page).getByRole('button', { name: 'Pin a note' }).click();
    await clickSquare(sam.page, 1, 2);
    const addPin = sam.page.getByRole('dialog', { name: 'Add pin' });
    await addPin.getByRole('textbox', { name: 'Note' }).fill('Rats scratch behind this wall');
    await addPin.getByRole('button', { name: 'Add pin' }).click();
    await expect(addPin).toHaveCount(0);
    // The pin's head is drawn above and to the left of the point it marks, so click the head.
    await ruth.page.waitForTimeout(500);
    await clickSquare(ruth.page, 0.825, 1.325);
    const pin = ruth.page.getByRole('dialog', { name: /^Pin / });
    await expect(pin).toContainText('Rats scratch behind this wall');
    await ruth.page.keyboard.press('Escape');

    // A pin only referees see never reaches the player.
    await tools(ruth.page).getByRole('button', { name: 'Pin a note' }).click();
    await clickSquare(ruth.page, -2, 2);
    const refereePin = ruth.page.getByRole('dialog', { name: 'Add pin' });
    await refereePin.getByRole('textbox', { name: 'Note' }).fill('The goblins wait here at night');
    await refereePin.getByRole('checkbox', { name: 'Visible only to referees' }).check();
    await refereePin.getByRole('button', { name: 'Add pin' }).click();
    await expect(refereePin).toHaveCount(0);
    await expect
      .poll(async () =>
        (await ruth.client.getAnnotations(table.id, level)).items.filter((a) => a.kind === 'pin'),
      )
      .toHaveLength(2);
    const samsPins = (await sam.client.getAnnotations(table.id, level)).items.filter((a) => a.kind === 'pin');
    expect(samsPins).toHaveLength(1);
    expect(JSON.stringify(samsPins)).not.toContain('The goblins wait here at night');

    // The author erases the drawing.
    await tools(sam.page).getByRole('button', { name: 'Erase' }).click();
    await sam.page.mouse.move(from.x, from.y);
    await sam.page.mouse.down();
    await sam.page.mouse.move(to.x, to.y, { steps: 8 });
    await sam.page.mouse.up();
    await expect.poll(async () => (await strokes()).length).toBe(0);
  });

  test('the ruler and the map styles work from the map chrome', async ({ crew }) => {
    const { sam } = await dungeonTable(crew, { seed: 1981 });

    // The ruler explains itself while it measures.
    const measure = sam.page
      .getByRole('toolbar', { name: 'Map tools' })
      .getByRole('button', { name: 'Measure' });
    await measure.click();
    await expect(measure).toHaveAttribute('aria-pressed', 'true');
    const point = await squarePoint(sam.page, 0, -2);
    await sam.page.mouse.move(point.x, point.y);
    await sam.page.waitForTimeout(400);

    // Each map style applies and survives a reload.
    const pick = async (name: string) =>
      (await openMapMenu(sam.page)).getByRole('menuitemradio', { name }).click();
    const expectChosen = async (name: string) => {
      await expect((await openMapMenu(sam.page)).getByRole('menuitemradio', { name })).toBeChecked();
      await sam.page.keyboard.press('Escape');
    };
    await expectChosen('Torchlit');
    for (const name of ['Blueprint', 'Parchment', 'Torchlit']) {
      const before = await mapPatch(sam.page, 0, 0);
      await pick(name);
      await expectChosen(name);
      await expect.poll(async () => (await mapPatch(sam.page, 0, 0)).equals(before)).toBe(false);
    }
    await pick('Parchment');
    await sam.page.reload();
    await expectChosen('Parchment');
  });

  test('a reload in the middle of the dungeon brings back the map, the scene, and the light', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 1981 });
    const { sam } = setup;
    await lightTorch(sam.page);
    await placer(setup)(12, 12, 'north');
    await expect(scenePanel(sam.page).getByRole('heading', { name: 'Chapter house' })).toBeVisible();
    const before = await feedLines(sam.page);

    await sam.page.reload();
    await expect(dungeonMap(sam.page)).toBeVisible();
    await expectPartyAt(sam.page, 12, 12);
    await expect(scenePanel(sam.page).getByRole('heading', { name: 'Chapter house' })).toBeVisible();
    await expect(lightStatus(sam.page)).toHaveText(/^Flarg's torch/);
    await expect(sam.page.getByRole('banner').getByText('Exploring')).toBeVisible();
    const after = await feedLines(sam.page);
    for (const line of before.filter((text) => /Flarg lights a torch|is placed/.test(text))) {
      expect(after).toContain(line);
    }
  });

  test('lighting keeps trying until the torch catches, and the feed says how many strikes it took', async ({
    crew,
  }) => {
    // With this seed, Flarg's tinder box needs three strikes. One command makes them all.
    const { sam } = await dungeonTable(crew, { seed: 10 });
    await lightTorch(sam.page);
    const lines = await feedLines(sam.page);
    expect(lines.filter((line) => /Flarg lights a torch/.test(line))).toEqual([
      'Flarg lights a torch after 3 tries.',
    ]);
  });

  test('a pick at a door with no lock tells the thief, and Pick lock leaves that door’s menu', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam } = setup;
    const scene = scenePanel(sam.page);
    const door = scene.getByRole('button', { name: 'Door' });
    await lightTorch(sam.page);
    await openScene(sam.page);

    // The scriptorium's west door has no lock, and the party doesn't know it yet.
    await placer(setup)(9, 3, 'east');
    await expect(scene.getByRole('heading', { name: 'Scriptorium' })).toBeVisible();
    await expect.poll(() => menuEntries(door)).toContain('Pick lock: Tinks');
    await pickFromMenu(door, 'Pick lock: Tinks');
    const lines = await feedLines(sam.page);
    expect(lines).toContain("Tinks finds that the door to the west isn't locked.");
    // The pick didn't fail, so the door doesn't say Tinks couldn't do it, and the menu follows bxapi's answer.
    await expect(scene.getByText(/couldn't pick the lock/)).toHaveCount(0);
    await expect
      .poll(async () => (await menuEntries(door)).filter((entry) => entry.startsWith('Pick lock')))
      .toEqual([]);
    expect(await menuEntries(door)).toContain('Open door');
  });

  test('a trap the referee disarms reads as disarmed, a trap armed again is forgotten, and a player gets no line', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { sam, ruth, table } = setup;
    const scene = scenePanel(sam.page);
    await lightTorch(sam.page);
    await openScene(sam.page);

    // With this seed, Flarg's first search of the scriptorium finds its trap.
    await placer(setup)(9, 3, 'east');
    await send(sam.client, table.id, {
      command_type: 'search',
      character_id: 'character-0001',
      kind: 'room_traps',
    });
    const header = scene.getByRole('heading', { name: 'Scriptorium' }).locator('xpath=ancestor::header');
    await expect(header.getByText('Trapped', { exact: true })).toBeVisible();
    const before = await feedLines(sam.page);

    const trap = (state: 'armed' | 'disarmed') =>
      send(ruth.client, table.id, {
        command_type: 'set_trap_state',
        dungeon_id: PRIORY,
        level_number: 1,
        area_id: 'scriptorium',
        state,
      });
    await trap('disarmed');
    await expect(header.getByText('Trap disarmed', { exact: true })).toBeVisible();
    await expect(header.getByText('Trapped', { exact: true })).toHaveCount(0);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-trap-disarmed.png` });

    await trap('armed');
    await expect(header.getByText(/^Trap/)).toHaveCount(0);
    // The engine sends a player no event for either change, so the feed has nothing new.
    expect(await feedLines(sam.page)).toEqual(before);
  });

  test('a party that evades a keyed encounter stands where it came from, and its treasure isn’t offered', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 14 });
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await openScene(sam.page);

    // The drain warren's kobolds guard a hoard. Stepping into the warren opens the encounter on its first cell.
    await placer(setup)(23, 2, 'east');
    await send(sam.client, table.id, { command_type: 'move_party', direction: 'east' });
    await expectPartyAt(sam.page, 24, 2);
    await expect(sam.page.getByRole('banner').getByText('Encounter')).toBeVisible();

    await send(sam.client, table.id, { command_type: 'evade' });
    // The engine's last event moves the party back to the cell it stepped in from, and the map follows it.
    await expectPartyAt(sam.page, 23, 2);
    await expect(sam.page.getByRole('banner').getByText('Exploring')).toBeVisible();
    await expect(scene.getByRole('heading', { name: 'Drain warren' })).toHaveCount(0);
    await expect(scene.getByRole('button', { name: 'Take', exact: true })).toHaveCount(0);
    await expect(partyActions(sam.page).getByRole('button', { name: /^Treasure/ })).toHaveCount(0);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-evaded-keyed.png` });
  });

  test('a treasure the monsters guard shows Guarded, and Take works once the referee clears the room', async ({
    crew,
  }) => {
    const setup = await dungeonTable(crew, { seed: 4 });
    const { ruth, sam, table } = setup;
    const scene = scenePanel(sam.page);
    // The party meets the warden's cell's monsters, and the referee ends the encounter with them still there.
    await placer(setup)(26, 15, 'south');
    await send(ruth.client, table.id, {
      command_type: 'set_door_state',
      dungeon_id: PRIORY,
      level_number: 1,
      x: 26,
      y: 16,
      direction: 'north',
      open: true,
    });
    await send(sam.client, table.id, { command_type: 'move_party', direction: 'south' });
    await send(ruth.client, table.id, { command_type: 'end_encounter', outcome: 'departed' });
    await openScene(sam.page);
    const chest = scene.getByRole('listitem').filter({ hasText: 'A heavy hasp holds the lid shut' });
    await expect(chest.getByText('Guarded', { exact: true })).toBeVisible();
    const take = chest.getByRole('button', { name: 'Take', exact: true });
    await expect(take).toHaveAttribute('aria-disabled', 'true');
    await expect(take).toHaveAccessibleDescription(/That treasure is guarded\./);
    await expect(chest.getByRole('button', { name: /^More for/ })).toHaveCount(0);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-guarded.png` });

    await send(ruth.client, table.id, {
      command_type: 'resolve_area',
      dungeon_id: PRIORY,
      level_number: 1,
      area_id: 'wardens_cell',
    });
    await expect(chest.getByText('Guarded', { exact: true })).toHaveCount(0);
    await expect(take).not.toHaveAttribute('aria-disabled', 'true');
    await expect(chest.getByRole('button', { name: 'More for this treasure' })).toBeVisible();
  });

  test('hold portal and a wizard lock scroll each take the door beside the party and mark it', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const party = explorationParty(sam, ruth).map((member) =>
      member.name === 'Mazpar' ? { ...member, owner: sam, spells: ['hold_portal'] } : member,
    );
    const setup = await setupTable({ name: 'Doors', referee: ruth, players: [sam], party, seed: 4 });
    const tableId = setup.table.id;
    const mazpar = 'character-0004';
    await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
    await send(sam.client, tableId, {
      command_type: 'prepare_spells',
      character_id: mazpar,
      selections: [{ spell_id: 'hold_portal' }],
    });
    await enterDungeon(sam.client, tableId, PRIORY);
    await placeParty(ruth.client, tableId, { dungeon: PRIORY, level: 1, x: 2, y: 19, facing: 'north' });
    await send(sam.client, tableId, {
      command_type: 'light_source',
      character_id: 'character-0001',
      item_id: 'torch',
      until_lit: true,
    });
    // The cellar door is locked. Unlocked, a held door refuses Open door with the hold's reason.
    await send(ruth.client, tableId, {
      command_type: 'set_door_state',
      dungeon_id: PRIORY,
      level_number: 1,
      x: 2,
      y: 19,
      direction: 'north',
      unlocked: true,
    });
    await openTable(sam.page, setup.path);
    const page = sam.page;
    const scene = scenePanel(page);

    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Mazpar', exact: true })
      .click();
    const sheet = page.getByRole('dialog', { name: /Mazpar/ });
    await sheet.getByRole('tab', { name: 'Spells' }).click();
    await sheet.getByRole('button', { name: 'Cast' }).click();
    const cast = page.getByRole('dialog', { name: 'Cast Hold Portal' });
    // The only closed door beside the party is chosen.
    await expect(cast.getByRole('combobox', { name: 'Door' })).toHaveText('The door to the north');
    await expect(cast.getByRole('combobox', { name: 'Target' })).toHaveCount(0);
    await page.screenshot({ path: `${SCREENS_DIR}/explore-cast-door.png` });
    await cast.getByRole('button', { name: 'Cast' }).click();
    await expect(cast).toBeHidden();
    await sheet.getByRole('button', { name: 'Close' }).first().click();

    await openScene(page);
    const door = scene.getByRole('listitem').filter({ hasText: 'A door to the north is closed.' });
    await expect(door.getByText('Held', { exact: true })).toBeVisible();
    await pickFromMenu(door.getByRole('button', { name: 'Door' }), 'Open door');
    await expect(notifications(page).getByRole('paragraph')).toHaveText('Magic holds the door shut.');

    // A scroll of wizard lock, read at the same door, seals it, and Pick lock leaves the door's menu.
    await send(ruth.client, tableId, {
      command_type: 'grant_item',
      character_id: mazpar,
      item_id: 'spell_scroll_1',
      spell_ids: ['wizard_lock'],
    });
    const game = await sam.client.getGame(tableId);
    const items = (game.view.party[3]?.inventory as { items: Array<{ instance_id?: string }> }).items;
    const scroll = items.flatMap((item) => (item.instance_id ? [item.instance_id] : [])).at(-1);
    if (scroll === undefined) throw new Error('Mazpar has no scroll.');
    await send(ruth.client, tableId, {
      command_type: 'identify_item',
      character_id: mazpar,
      item_id: scroll,
    });
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('button', { name: 'Mazpar', exact: true })
      .click();
    await sheet.getByRole('tab', { name: 'Inventory' }).click();
    await sheet.getByRole('button', { name: /^Actions for Spell Scroll/ }).click();
    await page.getByRole('menuitem', { name: 'Use' }).click();
    const read = page.getByRole('dialog', { name: 'Read Wizard Lock' });
    await expect(read.getByRole('combobox', { name: 'Door' })).toHaveText('The door to the north');
    await read.getByRole('button', { name: 'Read scroll' }).click();
    await expect(read).toBeHidden();
    await sheet.getByRole('button', { name: 'Close' }).first().click();
    await expect(door.getByText('Wizard locked', { exact: true })).toBeVisible();
    const entries = await menuEntries(door.getByRole('button', { name: 'Door' }));
    expect(entries).toContain('Open door');
    expect(entries.some((entry) => entry.startsWith('Pick lock'))).toBe(false);
    await page.screenshot({ path: `${SCREENS_DIR}/explore-wizard-locked.png` });
  });

  test('a search finds a hidden purse and trapdoor, and the map and the scene show them at once', async ({
    crew,
  }) => {
    const setup = await secretsTable(crew, 4);
    const { sam } = setup;
    const scene = scenePanel(sam.page);
    await placer(setup)(13, 21, 'north');
    await openScene(sam.page);
    await expect(scene.getByText('A loose stone hides a purse.')).toHaveCount(0);
    await expect(scene.getByText("There's a trapdoor here.")).toHaveCount(0);
    await searchFor(sam.page, 'secret doors', 'Flarg');
    await expect(scene.getByText('A loose stone hides a purse.')).toBeVisible();
    await expect(scene.getByText("There's a trapdoor here.")).toBeVisible();
    await expect(scene.getByRole('button', { name: 'Climb through the trapdoor' })).toBeVisible();
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-hidden-finds.png` });
    // The feed names each find in the game's words (spec 218 T-6, T-7).
    expect(await feedLines(sam.page)).toContain(
      'Flarg searches for secret doors and finds hidden treasure and a hidden trapdoor.',
    );
  });

  test('a trap found beyond an open side shows on that side of the map and in the scene', async ({
    crew,
  }) => {
    const setup = await secretsTable(crew, 1);
    const { sam, table } = setup;
    const scene = scenePanel(sam.page);
    await placer(setup)(8, 3, 'east');
    // With seed 1, Mazpar is the one who finds the scriptorium's trap across the open side.
    for (const member of ['character-0002', 'character-0001', 'character-0003', 'character-0004']) {
      const game = await sam.client.getGame(table.id);
      const result = await sam.client.sendCommand(
        table.id,
        { command_type: 'search', kind: 'room_traps', character_id: member },
        game.revision,
      );
      if (result.events.some((event) => event.code === 'exploration.trap.found')) break;
      await sam.client.sendCommand(
        table.id,
        { command_type: 'light_source', character_id: 'character-0001', item_id: 'torch', until_lit: true },
        result.game.revision,
      );
    }
    await openScene(sam.page);
    const row = scene.getByRole('listitem').filter({ hasText: 'A trap lies beyond the east side.' });
    await expect(row.getByText('Trapped', { exact: true })).toBeVisible();
    const point = await squarePoint(sam.page, 0.5, 0);
    await sam.page.mouse.move(point.x, point.y);
    await expect(sam.page.getByText('A known trap lies beyond this side.')).toBeVisible();
    await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-trap-open-side.png` });
    // The side is an opening with no door, so the feed names the side (spec 218 T-12).
    const found = (await feedLines(sam.page)).filter((line) => line.includes('finds a trap'));
    expect(found).toEqual(['Mazpar searches for room traps and finds a trap beyond the east side.']);
  });
});

/** The memorized spell and gear a table for the door and waking tests gives its party. */
interface FleeSetup {
  seed: number;
  /** Mazpar memorizes this spell in town before the party sets out. */
  spell: 'hold_portal' | 'sleep';
  /** Whether Tinks carries iron spikes. */
  spikes?: boolean;
  viewport?: { width: number; height: number };
}

/**
 * Puts the party on the chapter house's south door in the priory, opens the door, and brings three skeletons up
 * from 90 feet away, the party's longest straight line of sight there. The skeletons give chase. They run as fast
 * as Flarg in chainmail, so they keep pace, and in the first round of the chase, while a spike or a spell goes in at
 * the door, they close only 60 feet and don't catch the party.
 */
async function meetSkeletonsAtOpenDoor({ ruth, sam, id }: { ruth: Actor; sam: Actor; id: string }) {
  await placeParty(ruth.client, id, { dungeon: PRIORY, level: 1, x: 12, y: 15, facing: 'north' });
  await send(sam.client, id, { command_type: 'open_door', direction: 'north' });
  await send(ruth.client, id, {
    command_type: 'spawn_monsters',
    template_id: 'skeleton',
    count_fixed: 3,
    distance_feet: 90,
  });
}

/**
 * The Drowned Bell with Sam as caller of Flarg and Tinks, Ruth refereeing Clarence and Mazpar, and Mazpar's spell
 * memorized. The party stands in the priory.
 */
async function fleeTable(crew: Parameters<typeof dungeonTable>[0], setup: FleeSetup) {
  const ruth = await crew.person('Ruth', { viewport: setup.viewport });
  const sam = await crew.person('Sam', { viewport: setup.viewport });
  const table = await setupTable({
    name: 'Back door',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter', buy: ['chainmail', 'shield', 'sword', 'torch'] },
      {
        owner: sam,
        name: 'Tinks',
        classId: 'thief',
        buy: ['leather', 'sword', 'torch', ...(setup.spikes ? ['iron_spikes'] : [])],
      },
      { owner: ruth, name: 'Clarence', classId: 'cleric' },
      { owner: ruth, name: 'Mazpar', classId: 'magic_user', buy: ['dagger', 'torch'], spells: [setup.spell] },
    ],
    seed: setup.seed,
  });
  const id = table.table.id;
  await send(sam.client, id, { command_type: 'rest', kind: 'night' });
  await send(ruth.client, id, {
    command_type: 'prepare_spells',
    character_id: 'character-0004',
    selections: [{ spell_id: setup.spell }],
  });
  await enterDungeon(sam.client, id, PRIORY);
  return { ...table, ruth, sam, id };
}

test.describe('fleeing through a door, waking a sleeper, and fighting', () => {
  test('fleeing with no open door offers the three ways to run, and Run takes two key presses', async ({
    crew,
  }) => {
    const table = await combatTable(crew, { seed: 1981 });
    const { sam } = table;
    await walkIntoGuardroom(sam.client, table.tableId);
    await openTable(sam.page, table.path);
    const panel = encounterPanel(sam.page);
    await expect(panel).toBeVisible();

    await sam.page.keyboard.press('Shift+F');
    const menu = sam.page.getByRole('dialog', { name: 'Flee' });
    await expect(menu.getByRole('option')).toHaveText([/^Run/, /^Scatter coins/, /^Drop food/]);
    await expect(menu.getByRole('group')).toHaveCount(0);
    await expect(menu.getByRole('option').first()).toBeFocused();
    await sam.page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect.poll(async () => (await sam.client.getGame(table.tableId)).mode).not.toBe('encounter');
  });

  test('with no open door, the Flee list is 300 pixels wide on a phone, as it was', async ({ crew }) => {
    const table = await combatTable(crew, { seed: 1981 });
    const { sam } = table;
    await walkIntoGuardroom(sam.client, table.tableId);
    await openTable(sam.page, table.path);
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await expect(encounterPanel(sam.page)).toBeVisible();
    await sam.page.keyboard.press('Shift+F');
    const menu = sam.page.getByRole('dialog', { name: 'Flee' });
    await expect(menu.getByRole('option')).toHaveCount(3);
    expect((await menu.boundingBox())?.width).toBeLessThanOrEqual(301);
  });

  test('no way to run means no door flight either: Flee is disabled, and bxapi refuses the door with the same reason', async ({
    crew,
  }) => {
    const table = await fleeTable(crew, { seed: 2, spell: 'sleep', spikes: true });
    const { sam, ruth, id } = table;
    await meetSkeletonsAtOpenDoor(table);
    for (const member of ['character-0001', 'character-0002', 'character-0003', 'character-0004']) {
      await send(ruth.client, id, {
        command_type: 'set_member_condition',
        character_id: member,
        condition: 'paralysed',
      });
    }
    await openTable(sam.page, table.path);
    const panel = encounterPanel(sam.page);
    await expect(panel).toBeVisible();
    const flee = panel.getByRole('list', { name: 'Encounter actions' }).getByRole('button', { name: 'Flee' });
    await expect(flee).toHaveAttribute('aria-disabled', 'true');
    await expect(flee).toHaveAccessibleDescription('No one in the party can act.');
    const game = await sam.client.getGame(id);
    const result = await sam.client.sendCommand(
      id,
      { command_type: 'evade', drop: 'none', through: 'north', spike: true },
      game.revision,
    );
    expect(result.accepted).toBe(false);
    expect(result.rejections.map((rejection) => rejection.code)).toEqual(
      game.view.encounter?.evade_rejections['none']?.map((rejection) => rejection.code),
    );
  });

  for (const width of [1440, 640, 390]) {
    test(`at ${width} px, Flee lists an open door and the keyboard alone wedges it shut behind the party`, async ({
      crew,
    }) => {
      const table = await fleeTable(crew, {
        seed: 2,
        spell: 'hold_portal',
        spikes: true,
        viewport: { width, height: 844 },
      });
      const { sam, id } = table;
      await meetSkeletonsAtOpenDoor(table);
      await openTable(sam.page, table.path);
      await expect(encounterPanel(sam.page)).toBeVisible();

      // One action opens the list, and the first row has focus.
      await sam.page.keyboard.press('Shift+F');
      const menu = sam.page.getByRole('dialog', { name: 'Flee' });
      const door = menu.getByRole('group', { name: 'Through the north door' });
      await expect(menu.getByRole('option')).toHaveText([
        /^Run/,
        /^Scatter coins/,
        /^Drop food/,
        'Close it',
        'Wedge it shut',
        'Hold Portal (Mazpar)',
      ]);
      await expect(menu.getByRole('option').first()).toBeFocused();
      const box = await menu.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      // Below 640 pixels the list with door rows takes the page's width. At 640 and above it keeps its own.
      if (width < 640) expect(box?.width).toBeGreaterThan(301);
      else expect(box?.width).toBeLessThanOrEqual(301);
      await sam.page.screenshot({ path: `${SCREENS_DIR}/explore-flee-door-${width}.png` });

      // The arrow keys cross from the ways to run into the door's rows, and the second action sends the choice.
      for (let press = 0; press < 4; press += 1) await sam.page.keyboard.press('ArrowDown');
      await expect(door.getByRole('option', { name: 'Wedge it shut' })).toBeFocused();
      await sam.page.keyboard.press('Enter');
      await expect(menu).toBeHidden();
      await expect(encounterPanel(sam.page).getByText(/^The pursuers are \d+ feet behind$/)).toBeVisible();

      // The wedge goes in at the end of the first round of the chase, and the next round finds the door wedged.
      await send(sam.client, id, { command_type: 'wait' });
      await expect.poll(async () => (await sam.client.getGame(id)).mode).toBe('exploring');
      // The player sees it twice: the scene panel says the door, now behind the party, is wedged shut, and the feed narrates the wedge.
      // On a phone the account of the chase covers the scene panel until it is closed.
      const escaped = sam.page.getByRole('region', { name: 'Escaped' });
      if (await escaped.isVisible()) await escaped.getByRole('button', { name: 'Close' }).click();
      await openScene(sam.page);
      await expect(scenePanel(sam.page).getByText('A door to the south is wedged shut.')).toBeVisible();
      const lines = await feedLines(sam.page);
      expect(lines).toContain('Tinks wedges the door to the north shut with an iron spike.');
      expect(lines).toContain('The door holds, and the party gets away.');
      expectNoRawText(lines, "Sam's feed after the wedge");
      // The engine agrees.
      const edges = (await sam.client.getGame(id)).view.explored.flatMap((level) =>
        Object.values(level.edges),
      );
      expect(edges.some((edge) => edge.door_wedged === true)).toBe(true);
    });
  }

  test('a spell that holds a door is a row for its caster, and the door shows Held after the chase', async ({
    crew,
  }) => {
    const table = await fleeTable(crew, { seed: 2, spell: 'hold_portal' });
    const { sam, id } = table;
    await meetSkeletonsAtOpenDoor(table);
    await openTable(sam.page, table.path);
    await expect(encounterPanel(sam.page)).toBeVisible();
    await sam.page.keyboard.press('Shift+F');
    const menu = sam.page.getByRole('dialog', { name: 'Flee' });
    await menu.getByRole('option', { name: 'Hold Portal (Mazpar)' }).click();
    await expect(menu).toBeHidden();
    await send(sam.client, id, { command_type: 'wait' });
    await expect.poll(async () => (await sam.client.getGame(id)).mode).toBe('exploring');
    await openScene(sam.page);
    await expect(scenePanel(sam.page).getByText('Held', { exact: true })).toBeVisible();
    expect(await feedLines(sam.page)).toContain('The door holds, and the party gets away.');
  });

  test('a caster without a door spell has no spell row, and the door section keeps its two rows', async ({
    crew,
  }) => {
    const table = await fleeTable(crew, { seed: 2, spell: 'sleep' });
    await meetSkeletonsAtOpenDoor(table);
    await openTable(table.sam.page, table.path);
    await expect(encounterPanel(table.sam.page)).toBeVisible();
    await table.sam.page.keyboard.press('Shift+F');
    const door = table.sam.page
      .getByRole('dialog', { name: 'Flee' })
      .getByRole('group', { name: 'Through the north door' });
    await expect(door.getByRole('option')).toHaveText(['Close it', 'Wedge it shut']);
    // Waiting for the catalog to answer for Mazpar's spell would show a row if there were going to be one.
    await table.sam.page.waitForTimeout(1000);
    await expect(door.getByRole('option')).toHaveCount(2);
  });

  test('a wedge with no spike in the pack is refused to the caller alone', async ({ crew }) => {
    const table = await fleeTable(crew, { seed: 2, spell: 'sleep' });
    const { sam, ruth, id } = table;
    await meetSkeletonsAtOpenDoor(table);
    await openTable(sam.page, table.path);
    await openTable(ruth.page, table.path);
    await expect(encounterPanel(ruth.page)).toBeVisible();
    await sam.page.keyboard.press('Shift+F');
    const menu = sam.page.getByRole('dialog', { name: 'Flee' });
    // The row isn't disabled ahead of time. bxapi's answer comes back after the choice.
    await expect(menu.getByRole('option', { name: 'Wedge it shut' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await menu.getByRole('option', { name: 'Wedge it shut' }).click();
    await expect(
      notifications(sam.page).getByText('No one in the party has an iron spike.').first(),
    ).toBeVisible();
    await expect(notifications(ruth.page).getByText('No one in the party has an iron spike.')).toHaveCount(0);
    expect((await sam.client.getGame(id)).mode).toBe('encounter');
  });

  test('a sleeper that a spell put under is woken from the party panel, and a referee sleep offers no wake', async ({
    crew,
  }) => {
    const table = await fleeTable(crew, { seed: 4, spell: 'sleep' });
    const { sam, ruth, id } = table;
    // Mazpar's sleep puts Flarg under. The referee sets Clarence asleep, which nothing ends but the referee.
    await send(ruth.client, id, {
      command_type: 'cast_spell',
      character_id: 'character-0004',
      spell_id: 'sleep',
      mode: 'hd_budget',
      targets: ['character-0001'],
    });
    await send(ruth.client, id, {
      command_type: 'set_member_condition',
      character_id: 'character-0003',
      condition: 'asleep',
    });
    await openTable(sam.page, table.path);
    await openTable(ruth.page, table.path);
    const rowOf = (page: Page, name: string) =>
      page.getByRole('list', { name: 'Marching order' }).getByRole('listitem').filter({ hasText: name });

    // Sam plays Flarg and Tinks, so Tinks is the one waker he has, and one button sends at once.
    await expect(rowOf(sam.page, 'Flarg').getByText('Asleep', { exact: true })).toBeVisible();
    await expect(rowOf(sam.page, 'Clarence').getByText('Asleep', { exact: true }).first()).toBeVisible();
    await expect(sam.page.getByRole('button', { name: /^Wake / })).toHaveCount(1);
    // The referee acts for everyone, so the button opens a menu of who wakes Flarg.
    await rowOf(ruth.page, 'Flarg').getByRole('button', { name: 'Wake Flarg' }).click();
    await expect(ruth.page.getByRole('menuitem')).toHaveText(['Tinks', 'Mazpar']);
    await expect(ruth.page.getByRole('menu').getByText('Who wakes Flarg')).toBeVisible();
    await ruth.page.keyboard.press('Escape');
    await expect(rowOf(ruth.page, 'Clarence').getByRole('button', { name: /^Wake/ })).toHaveCount(0);

    await rowOf(sam.page, 'Flarg').getByRole('button', { name: 'Wake Flarg' }).click();
    await expect(rowOf(sam.page, 'Flarg').getByText('Asleep', { exact: true })).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: /^Wake / })).toHaveCount(0);
    await expect(rowOf(sam.page, 'Clarence').getByText('Asleep', { exact: true }).first()).toBeVisible();
    const lines = await feedLines(sam.page);
    expect(lines).toContain('Tinks shakes Flarg awake.');
    expectNoRawText(lines, "Sam's feed after the waking");
  });

  test('the encounter panel wakes a sleeper too, and Fight is off with the reason when no one can act', async ({
    crew,
  }) => {
    const table = await fleeTable(crew, { seed: 4, spell: 'sleep' });
    const { sam, ruth, id } = table;
    await send(ruth.client, id, {
      command_type: 'cast_spell',
      character_id: 'character-0004',
      spell_id: 'sleep',
      mode: 'hd_budget',
      targets: ['character-0001'],
    });
    // With the session seed 4, two kobolds that the referee brings in are indifferent, so the encounter stays open.
    await send(ruth.client, id, {
      command_type: 'spawn_monsters',
      template_id: 'kobold',
      count_fixed: 2,
      distance_feet: 40,
    });
    await openTable(sam.page, table.path);
    await openTable(ruth.page, table.path);
    const panel = encounterPanel(sam.page);
    await expect(panel).toBeVisible();

    // Flarg is the only sleeper and Tinks the only waker Sam has, so the button sends at once. The referee picks a pair.
    await expect(panel.getByRole('button', { name: 'Wake Flarg' })).toBeVisible();
    await encounterPanel(ruth.page).getByRole('button', { name: 'Wake' }).click();
    await expect(ruth.page.getByRole('menuitem')).toHaveText([
      'Tinks wakes Flarg',
      'Clarence wakes Flarg',
      'Mazpar wakes Flarg',
    ]);
    await ruth.page.keyboard.press('Escape');
    await panel.getByRole('button', { name: 'Wake Flarg' }).click();
    await expect(panel.getByRole('button', { name: /^Wake/ })).toHaveCount(0);
    const lines = await feedLines(sam.page);
    expect(lines).toContain('Tinks shakes Flarg awake.');

    // The referee makes everyone unable to act. bxapi refuses a fight, and both Fight buttons say why.
    for (const member of ['character-0001', 'character-0002', 'character-0003', 'character-0004']) {
      await send(ruth.client, id, {
        command_type: 'set_member_condition',
        character_id: member,
        condition: 'paralysed',
      });
    }
    const fight = panel
      .getByRole('list', { name: 'Encounter actions' })
      .getByRole('button', { name: 'Fight' });
    await expect(fight).toHaveAttribute('aria-disabled', 'true');
    await expect(fight).toHaveAccessibleDescription('No one in the party can act.');
    const barFight = sam.page.getByRole('toolbar').getByRole('button', { name: /^Fight/ });
    await expect(barFight).toHaveAttribute('aria-disabled', 'true');
    await expect(barFight).toHaveAccessibleDescription('No one in the party can act.');
    await sam.page.keyboard.press('f');
    await sam.page.waitForTimeout(500);
    expect((await sam.client.getGame(id)).mode).toBe('encounter');
  });

  test('a member asleep from a spell and from the referee shows one Asleep chip', async ({ crew }) => {
    const table = await fleeTable(crew, { seed: 4, spell: 'sleep' });
    const { sam, ruth, id } = table;
    await send(ruth.client, id, {
      command_type: 'cast_spell',
      character_id: 'character-0004',
      spell_id: 'sleep',
      mode: 'hd_budget',
      targets: ['character-0001'],
    });
    await send(ruth.client, id, {
      command_type: 'set_member_condition',
      character_id: 'character-0001',
      condition: 'asleep',
    });
    // The engine lists the condition once, whatever the number of causes, and the referee's ruling as an effect too.
    const game = await sam.client.getGame(id);
    expect(game.view.party[0]?.conditions.filter((condition) => condition === 'asleep')).toHaveLength(1);
    await openTable(sam.page, table.path);
    const row = sam.page
      .getByRole('list', { name: 'Marching order' })
      .getByRole('listitem')
      .filter({ hasText: 'Flarg' });
    await expect(row.getByText('Asleep', { exact: true })).toHaveCount(1);
    // The fixture fails the test on a console error, such as React's warning about a repeated key.
  });
});
