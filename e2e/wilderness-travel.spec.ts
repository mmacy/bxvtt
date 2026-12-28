/**
 * Travel on the map of the country. A person alone at 1440 pixels takes the party from town to town by keyboard and by
 * mouse, through a dungeon and a camp. A player at a table with a referee does it on a phone. A third party loses its way,
 * and no screen says so before the map is corrected.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument, GameState } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { describeViolations, layoutProblems, seriousViolations } from './support/a11y';
import { battleBoard } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, test, type Actor } from './support/fixtures';
import { openGame, startGameWithNoReferee } from './support/game';
import { openMapMenu, partyActions, restCard } from './support/map';
import { openStory, openTable, send, setupTable, waitForGame, WITHOUT_A_MAP } from './support/table';

const readMarsh = () =>
  JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
  ) as AdventureDocument;

/** With these dice the party beats the monsters on the dike without a loss, and they leave 59 silver pieces. */
const WON = 11;
/** With these dice the party strays on its way back from the north, and then finds out where it is. */
const STRAYED = 4;

/**
 * Fights by range until the battle ends. The party waits for the monsters. Whoever is in the front rank of a group that has
 * come close attacks it.
 */
async function fightOn({ client }: Actor, tableId: string): Promise<GameState> {
  let game = await client.getGame(tableId);
  for (let round = 0; round < 40 && game.mode === 'battle'; round += 1) {
    const { revision } = game;
    const { declarers = [], groups = [] } = game.view.encounter ?? {};
    for (const member of declarers) {
      const near = groups.find(
        (group) =>
          group.count > 0 &&
          !group.fled &&
          (group.member_distance_feet?.[member] ?? group.distance_feet ?? 0) <= 5 &&
          group.front_rank.includes(member),
      );
      await client.declare(
        tableId,
        member,
        near === undefined ? { action: 'hold' } : { action: 'attack', target_group_id: near.id },
      );
    }
    game = await waitForGame(client, tableId, (next) => next.revision > revision, 'the round to resolve');
  }
  return game;
}

const map = (page: Page) => page.getByRole('application', { name: /^Map of / });
const line = (page: Page) => page.locator('[data-march-line]');
const button = (page: Page, name: string | RegExp) => partyActions(page).getByRole('button', { name });
/** The party's hex at the top of the page column. */
const place = (page: Page) => page.locator('[data-hex-block]');

async function travelOf({ client }: Actor, tableId: string) {
  const { view } = await client.getGame(tableId);
  if (view.travel == null) throw new Error('The game has no map.');
  return view.travel;
}

/** The summary of the last fight, over the map. */
const summary = (page: Page) =>
  page.getByRole('region').filter({ has: page.getByRole('button', { name: 'Replay last round' }) });

/** Starts the marsh alone, and opens it in town. */
async function alone(wren: Actor, seed: number) {
  const { adventure } = await wren.client.addPlayableAdventure(readMarsh());
  const started = await startGameWithNoReferee({ starter: wren, adventure: adventure.id, seed });
  await openGame(wren.page, started.tableId);
  return started;
}

test('a person alone marches along the road, goes into a dungeon, camps, and comes to another town', async ({
  crew,
}, testInfo) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await alone(wren, WON);
  const at = (hex: string) => expect.poll(async () => (await travelOf(wren, tableId)).at).toBe(hex);

  await test.step('the town shows the map, and the party sets out with no dungeon to choose', async () => {
    await button(page, 'Map').click();
    await expect(page.getByRole('dialog', { name: 'The Grey Marsh' })).toBeVisible();
    await expect(map(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(map(page)).toHaveCount(0);
    await page.keyboard.press('g');
    const dialog = page.getByRole('dialog', { name: 'Set out?' });
    await expect(dialog).not.toContainText('Hall');
    await dialog.getByRole('button', { name: 'Set out' }).click();
    await expect(map(page)).toBeVisible();
    await expect(place(page).getByRole('heading', { name: 'Alder' })).toBeVisible();
    await expect(place(page).getByRole('button', { name: 'Enter town' })).toBeVisible();
    expect(describeViolations(await seriousViolations(page, testInfo, 'travel-home-hex'))).toEqual([]);
  });

  await test.step('the card about resting has the keys while it is open', async () => {
    const before = await wren.client.getGame(tableId);
    await page.keyboard.press('z');
    await expect(restCard(page)).toBeVisible();
    for (const key of ['2', 'g', 'u', 'Shift+R']) await page.keyboard.press(key);
    await expect(restCard(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(restCard(page)).toHaveCount(0);
    await expect(line(page)).toContainText('No direction chosen.');
    expect((await wren.client.getGame(tableId)).revision).toBe(before.revision);
  });

  await test.step('the menu, a key, and the line agree with the game', async () => {
    const { moves } = await travelOf(wren, tableId);
    const rounds = (direction: string) => moves.find((move) => move.direction === direction)?.rounds;
    expect([rounds('south'), rounds('northwest')]).toEqual([960, 1440]);
    await expect(line(page)).toContainText('No direction chosen.');
    await page.keyboard.press('g');
    await page.getByRole('menuitem', { name: 'South', exact: true }).click();
    await expect(line(page)).toContainText('2 hours 40 minutes · along the Dike');
    await page.keyboard.press('7');
    await expect(button(page, 'Direction, Northwest')).toBeVisible();
    await expect(line(page)).toContainText('4 hours');
    await page.keyboard.press('2');
    await page.keyboard.press('g');
    await at('0405');
    await expect(battleBoard(page)).toBeVisible();
  });

  await test.step('the monsters on the dike fall, and the hex has what the summary leaves', async () => {
    expect(await fightOn(wren, tableId)).toMatchObject({ mode: 'traveling', view: { party_fallen: false } });
    const pickUp = page.getByRole('button', { name: 'Pick up', exact: true });
    // The page plays each round before it shows the summary, which has the one button for the goods.
    await expect(summary(page)).toBeVisible({ timeout: 90_000 });
    await expect(pickUp).toHaveCount(1);
    await expect(summary(page).getByRole('button', { name: 'Pick up', exact: true })).toBeVisible();
    const before = await wren.client.getGame(tableId);
    for (const key of ['2', 'g']) await page.keyboard.press(key);
    expect((await wren.client.getGame(tableId)).revision).toBe(before.revision);
    await summary(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(summary(page)).toHaveCount(0);
    await expect(line(page)).toContainText('No direction chosen.');
    await expect(place(page).getByRole('heading', { name: /^Swamp/ })).toBeVisible();
    const onHex = place(page).getByRole('button', { name: 'Pick up dropped goods' });
    await onHex.click();
    await expect(onHex).toHaveCount(0);
    expect((await wren.client.getGame(tableId)).view.piles['pile'] ?? null).toBeNull();
  });

  await test.step("the map's cursor chooses a direction, and the march finds a dungeon", async () => {
    await map(page).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(button(page, 'Direction, South')).toBeVisible();
    await button(page, /^March/).click();
    await at('0406');
    await expect(place(page).getByRole('button', { name: 'Enter the Sunken Vault' })).toBeVisible();
  });

  await test.step('the party enters the dungeon by key, walks out of it, and stands on its hex again', async () => {
    await page.keyboard.press('u');
    const dungeon = page.getByRole('application', { name: /^Dungeon map/ });
    await expect(dungeon).toBeVisible();
    await (await openMapMenu(page)).getByRole('menuitem', { name: 'The Grey Marsh' }).click();
    const atlas = page.getByRole('dialog', { name: 'The Grey Marsh' });
    await expect(atlas).toBeVisible();
    // The party stands at the exit, and its key waits for the map over it to close.
    await page.keyboard.press('Shift+R');
    await expect(atlas).toBeVisible();
    expect((await wren.client.getGame(tableId)).mode).toBe('exploring');
    await page.keyboard.press('Escape');
    const leave = page.getByRole('button', { name: 'Leave dungeon' });
    await expect(leave.first()).toBeVisible();
    await send(wren.client, tableId, { command_type: 'move_party', direction: 'east' });
    await expect(leave).toHaveCount(0);
    await page.keyboard.press('Shift+R');
    await expect(leave.first()).toBeVisible();
    await page.keyboard.press('Shift+R');
    await expect(map(page)).toBeVisible();
    await expect(dungeon).toHaveCount(0);
  });

  await test.step('a crossing longer than the day takes the rest of it, and a forced march costs a rest', async () => {
    await page.keyboard.press('3');
    await expect(line(page)).toContainText(
      'The party owes a full day of rest if it goes beyond the day’s march.',
    );
    await page.keyboard.press('g');
    await expect.poll(async () => (await travelOf(wren, tableId)).day.rounds_left).toBe(0);
    await page.keyboard.press('3');
    await expect(button(page, 'Direction, Southeast')).toBeVisible();
    await expect(button(page, /^March/)).toHaveAttribute('aria-disabled', 'true');
    await button(page, 'Force march').click();
    await expect(page.getByText('Rest owed')).toBeVisible();
    expect(await travelOf(wren, tableId)).toMatchObject({ at: '0406', day: { forced_rounds_left: 0 } });
  });

  await test.step('a night leaves the rest owed, and a full day pays it', async () => {
    const rest = async (kind: RegExp) => {
      await page.keyboard.press('z');
      await restCard(page).getByRole('radio', { name: kind }).click();
      await restCard(page).getByRole('button', { name: 'Rest', exact: true }).click();
      await expect(restCard(page)).toHaveCount(0);
    };
    await rest(/^Night/);
    await expect(page.getByText('Rest owed')).toBeVisible();
    await rest(/^Full day/);
    await expect(page.getByText('Rest owed')).toHaveCount(0);
  });

  await test.step('the party enters the next town, and a held key opens nothing there', async () => {
    await page.keyboard.press('2');
    await page.keyboard.press('g');
    await at('0407');
    await expect(place(page).getByRole('heading', { name: 'Rushford' })).toBeVisible();
    await page.keyboard.down('Shift');
    await page.keyboard.down('R');
    await expect(button(page, 'Set out')).toBeVisible();
    await page.keyboard.down('R');
    await page.keyboard.up('R');
    await page.keyboard.up('Shift');
    await expect(restCard(page)).toHaveCount(0);
    await expect(page.getByText('The party arrives in Rushford.')).toBeVisible();
  });
});

test('a player on a phone reads the hex, marches, and comes back to dropped goods', async ({
  crew,
}, testInfo) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam', { viewport: { width: 390, height: 844 }, hasTouch: true });
  const { path, table } = await setupTable({
    name: 'Across the marsh',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Tinks', classId: 'fighter' },
      { owner: sam, name: 'Clarence', classId: 'cleric' },
      { owner: sam, name: 'Osric', classId: 'fighter' },
    ],
    settings: { ruleset: WITHOUT_A_MAP },
    start: false,
  });
  const { id } = await ruth.client.uploadAdventure(table.id, readMarsh());
  await ruth.client.startGame(table.id, { adventure_id: id, seed: WON });
  const { page } = sam;
  for (const each of [page, ruth.page]) await openTable(each, path);
  await send(sam.client, table.id, { command_type: 'set_out' });

  const bar = page.locator('[data-hex-place] [aria-expanded]');
  await expect(bar).toHaveAccessibleName('Alder, Open country, hex 0404, 2 things here');
  await bar.click();
  await expect(page.getByRole('button', { name: 'Enter the Long Hall' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enter town' })).toBeVisible();
  // Nothing on the phone runs off the screen, and the page passes the accessibility rules with the block open.
  expect(await layoutProblems(page)).toEqual([]);
  expect(describeViolations(await seriousViolations(page, testInfo, 'travel-phone'))).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Enter town' })).toHaveCount(0);

  // The card about resting closes the block, and starts under the bar.
  await bar.click();
  await page.keyboard.press('z');
  await expect(restCard(page)).toBeVisible();
  await expect(bar).toHaveAttribute('aria-expanded', 'false');
  const under = async () => {
    const [over, card] = [
      await page.locator('[data-hex-place]').boundingBox(),
      await restCard(page).boundingBox(),
    ];
    return over !== null && card !== null && card.y >= over.y + over.height;
  };
  await expect.poll(under).toBe(true);
  for (const name of ['Close', 'Rest'])
    await restCard(page).getByRole('button', { name, exact: true }).click({ trial: true });
  await restCard(page).getByRole('button', { name: 'Close', exact: true }).click();

  const march = async (direction: string, hex: string) => {
    await button(page, /^Direction/).click();
    await page.getByRole('menuitem', { name: direction, exact: true }).click();
    await button(page, /^March/).click();
    await expect.poll(async () => (await travelOf(sam, table.id)).at).toBe(hex);
  };
  await march('South', '0405');
  expect(await fightOn(sam, table.id)).toMatchObject({ mode: 'traveling', view: { party_fallen: false } });
  // On a phone the summary covers the hex. The goods that the monsters left stay there when it closes.
  await expect(summary(page)).toBeVisible({ timeout: 90_000 });
  await expect(bar).toHaveCount(0);
  await summary(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(bar).toHaveAccessibleName('Swamp, hex 0405, 1 thing here');
  // A long text about the hours left leaves the choices under it on the screen.
  await expect(line(page)).toContainText('5 hours 20 minutes left');
  expect(await layoutProblems(page)).toEqual([]);
  // The tool rail is beside it, and the time ends inside the screen.
  const left = await line(page).getByText('5 hours 20 minutes left').boundingBox();
  expect(left === null ? null : left.x + left.width).toBeLessThanOrEqual(390);
  await march('North', '0404');
  await march('South', '0405');
  await expect(bar).toHaveAccessibleName('Swamp, hex 0405, 1 thing here');
  // The referee sees the same map.
  await expect(map(ruth.page)).toBeVisible();
});

test('nothing on screen says that the party is lost before the map is corrected', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const { tableId } = await alone(wren, STRAYED);
  await send(wren.client, tableId, { command_type: 'set_out' });
  await expect(map(page)).toBeVisible();
  const go = (direction: string) => send(wren.client, tableId, { command_type: 'travel', direction });
  // The day ends on the way southeast.
  for (const order of ['north', 'southeast', 'night']) {
    if (order === 'night') await send(wren.client, tableId, { command_type: 'rest', kind: 'night' });
    else await go(order);
    await expect(place(page)).toContainText('Hex 0403');
    await expect(page.getByText(/\blost\b|\bstray|on the map\./i)).toHaveCount(0);
  }
  await go('south');
  await expect(place(page)).toContainText('Hex 0304');
  await expect(
    (await openStory(page)).getByText(/^The party corrects its map to match the land\./),
  ).toBeVisible();
});

test('an order chosen in the command palette before a restore is never sent after it', async ({ crew }) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { path, table } = await setupTable({
    name: 'Across the marsh',
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    settings: { ruleset: WITHOUT_A_MAP },
    start: false,
  });
  const { id } = await ruth.client.uploadAdventure(table.id, readMarsh());
  await ruth.client.startGame(table.id, { adventure_id: id, seed: WON });
  const { page } = sam;
  await openTable(page, path);
  const orders: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/commands')) orders.push(request.url());
  });
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  /** Finds an order in the palette, restores the game as it is, and presses Enter. */
  const restoreUnder = async (label: string) => {
    const save = await ruth.client.createSave(table.id, label);
    const before = await sam.client.getGame(table.id);
    await page.keyboard.press('ControlOrMeta+k');
    await palette.getByRole('combobox').fill(label);
    await expect(palette.getByRole('option', { name: label })).toHaveAttribute('aria-selected', 'true');
    await ruth.client.restoreSave(table.id, save.id);
    await expect(palette).toHaveCount(0);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+k');
    await expect(palette.getByRole('combobox')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    expect(orders).toEqual([]);
    expect(await sam.client.getGame(table.id)).toMatchObject({ mode: before.mode });
  };
  await restoreUnder('Set out');
  await send(sam.client, table.id, { command_type: 'set_out' });
  await expect(map(page)).toBeVisible();
  for (const order of ['March', 'Force march']) {
    await page.keyboard.press('2');
    await expect(button(page, 'Direction, South')).toBeVisible();
    await restoreUnder(order);
  }
  await send(sam.client, table.id, { command_type: 'enter_dungeon', dungeon_id: 'hall' });
  await expect(page.getByRole('button', { name: 'Leave dungeon' }).first()).toBeVisible();
  await restoreUnder('Leave dungeon');
});
