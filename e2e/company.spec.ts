/**
 * A party with a hired retainer and a companion whom the referee controls, on every screen of a game: town, the map, an
 * encounter, a battle by range, and a battle on a grid. The companion isn't in the player view's `party`, so each screen
 * has to read the party without them. The fixture fails a test on an error in the browser's console.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { UpdateTableRequest } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { REPO_ROOT } from './support/env';
import type { Actor } from './support/fixtures';
import { expect, expectNoRawText, test } from './support/fixtures';
import { enterDungeon, openTable, send, setupTable } from './support/table';
import { scenePanel } from './support/map';

const TOLL_HOUSE = JSON.parse(
  readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/toll-house.adventure.json'), 'utf8'),
) as { kind: string };

/** Sam plays Wren, who hires Hild. Ruth is the referee and adds Mirel, whose orders only the referee gives. */
async function tollHouse(
  crew: { person: (name: string) => Promise<Actor> },
  ruleset: NonNullable<UpdateTableRequest['settings']>['ruleset'] = {},
) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const setup = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Wren', classId: 'fighter' }],
    settings: { ruleset },
    start: false,
  });
  const id = setup.table.id;
  const listing = await ruth.client.uploadAdventure(id, TOLL_HOUSE);
  await ruth.client.startGame(id, { adventure_id: listing.id, seed: 5 });
  const wren = 'character-0001';
  await send(ruth.client, id, { command_type: 'grant_coins', character_id: wren, coins: { gp: 100 } });
  const found = await send(sam.client, id, { command_type: 'seek_retainers' });
  const hired = await send(sam.client, id, {
    command_type: 'offer_retainer',
    character_id: wren,
    applicant_id: found.view.town_applicants.find((person) => person.name === 'Hild')?.id,
    wage_cp_per_day: 400,
    treasure_share_pct: 50,
  });
  const hild = hired.view.party.find((member) => member.name === 'Hild')?.id ?? '';
  expect(hild).not.toBe('');
  const joined = await send(ruth.client, id, { command_type: 'join_party', character_ref: 'false-guard' });
  expect(joined.view.companions.map((companion) => companion.name)).toEqual(['Mirel']);
  return { ruth, sam, id, hild, path: setup.path };
}

/** The party meets two goblins who mean to fight. */
async function meet(table: Awaited<ReturnType<typeof tollHouse>>) {
  await enterDungeon(table.sam.client, table.id, 'toll');
  await send(table.sam.client, table.id, { command_type: 'move_party', direction: 'east' });
  await send(table.ruth.client, table.id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 20,
    stance: 'hostile',
    aware: true,
    party_aware: true,
  });
}

test('town, the map, and a battle by range work with a retainer and a companion in the party', async ({
  crew,
}) => {
  const table = await tollHouse(crew);
  const { ruth, sam, id, path } = table;
  for (const { page } of [ruth, sam]) await openTable(page, path);
  const marching = sam.page.getByRole('list', { name: 'Marching order' }).getByRole('listitem');
  await expect(marching.filter({ hasText: 'Hild' })).toBeVisible();

  await meet(table);
  await expect(sam.page.getByRole('region', { name: 'Encounter' })).toBeVisible();
  await expect(ruth.page.getByRole('region', { name: 'Encounter' })).toBeVisible();
  await send(sam.client, id, { command_type: 'engage_battle' });
  // Both people read whom the round waits for, and the companion's orders are the referee's.
  await expect(sam.page.getByText('the referee (Mirel)')).toBeVisible();
  await expect(ruth.page.getByText('you (Mirel)')).toBeVisible();
  await ruth.client.resolveRound(id, true);
  await expect(sam.page.getByText('Round 1 result')).toBeVisible();
  for (const { page } of [ruth, sam])
    await expectNoRawText([await page.locator('body').innerText()], 'the screen');
});

test('a battle on the grid works with a retainer and a companion in the party', async ({ crew }) => {
  const table = await tollHouse(crew, { combat_mode: 'tactical' });
  const { ruth, sam, id, path } = table;
  await meet(table);
  for (const { page } of [ruth, sam]) await openTable(page, path);
  await send(sam.client, id, { command_type: 'engage_battle' });
  const board = (page: Page) => page.getByRole('application', { name: /^Battle board/ });
  await expect(board(sam.page)).toBeVisible();
  await expect(board(ruth.page)).toBeVisible();
  expect((await sam.client.openTacticalRound(id)).accepted).toBe(true);
  // A player ends the party's turn beside the companion, whose turn stays the referee's.
  await sam.page.getByRole('button', { name: /^End the party's turn/ }).click();
  const confirm = sam.page.getByRole('alertdialog');
  await expect(confirm).toContainText('Wren');
  await expect(confirm).not.toContainText('Mirel');
  await confirm.getByRole('button', { name: /^End/ }).click();
  await expect
    .poll(async () => (await sam.client.getGame(id)).view.encounter?.tactical?.acting)
    .toEqual([(await ruth.client.getGame(id)).view.companions[0]?.id]);
  for (const { page } of [ruth, sam])
    await expectNoRawText([await page.locator('body').innerText()], 'the screen');
});

/** A person's row on the battle board. */
const rowOf = (page: Page, name: string) =>
  page
    .getByRole('list', { name: 'Actions this round' })
    .getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) });

test('the referee declares for the companion they control, and a player learns only that they did', async ({
  crew,
}) => {
  const table = await tollHouse(crew);
  const { ruth, sam, id, hild, path } = table;
  await meet(table);
  await send(sam.client, id, { command_type: 'engage_battle' });
  for (const { page } of [ruth, sam]) await openTable(page, path);

  const mirel = rowOf(sam.page, 'Mirel');
  await expect(mirel).toContainText('Waiting for the referee');
  await expect(mirel.getByRole('meter')).toHaveCount(0);
  await expect(mirel.getByRole('button', { name: 'Actions' })).toHaveCount(0);

  await rowOf(ruth.page, 'Mirel').getByRole('button', { name: 'Actions' }).click();
  const composer = ruth.page.getByRole('region', { name: 'Declare for Mirel' });
  await composer.getByRole('radio', { name: 'Hold' }).click();
  await composer.getByRole('button', { name: 'Hold this round' }).click();
  await expect(rowOf(ruth.page, 'Mirel')).toContainText('Declared: Hold');
  await expect(mirel).not.toContainText('Waiting for');
  await expect(mirel).not.toContainText('Hold');

  // Nobody needs Resolve now: the round starts when the last person has declared.
  for (const member of ['character-0001', hild]) await sam.client.declare(id, member, { action: 'hold' });
  await expect(sam.page.getByText('Round 1 result')).toBeVisible();
});

test("a deserter's row offers only to flee", async ({ crew }) => {
  const table = await tollHouse(crew);
  const { ruth, sam, id, hild, path } = table;
  await meet(table);
  await send(sam.client, id, { command_type: 'engage_battle' });
  await send(ruth.client, id, { command_type: 'set_retainer', member_id: hild, deserting: true });
  await openTable(sam.page, path);
  const row = rowOf(sam.page, 'Hild');
  await expect(row).toContainText('Deserting');
  await row.getByRole('button', { name: 'Flee', exact: true }).click();
  await expect(row).toContainText('Declared: Flee');
});

test('on the grid, the referee takes the turn of the companion they control', async ({ crew }) => {
  const table = await tollHouse(crew, { combat_mode: 'tactical' });
  const { ruth, sam, id, path } = table;
  await meet(table);
  await send(sam.client, id, { command_type: 'engage_battle' });
  expect((await sam.client.openTacticalRound(id)).accepted).toBe(true);
  for (const { page } of [ruth, sam]) await openTable(page, path);
  for (const { page } of [ruth, sam])
    // The story also has a line that starts with the name.
    await page
      .getByRole('button', { name: /^Mirel(?!, a fighter, joins)/ })
      .first()
      .click();
  await expect(sam.page.getByRole('button', { name: "End Mirel's turn" })).toHaveCount(0);
  await expect(sam.page.getByRole('meter', { name: "Mirel's hit points" })).toHaveCount(0);
  await ruth.page.getByRole('button', { name: /^End Mirel's turn/ }).click();
  // Mirel can still move, so the game asks first.
  await ruth.page.getByRole('alertdialog').getByRole('button', { name: 'End turn' }).click();
  const mirel = (await ruth.client.getGame(id)).view.companions[0]?.id;
  await expect
    .poll(async () => (await ruth.client.getGame(id)).view.encounter?.tactical?.acting.includes(mirel ?? ''))
    .toBe(false);
});

test('the table reads what the party can do when only a companion or a deserter is left', async ({
  crew,
}) => {
  const table = await tollHouse(crew);
  const { ruth, sam, id, hild, path } = table;
  await enterDungeon(sam.client, id, 'toll');
  for (const { page } of [ruth, sam]) await openTable(page, path);
  await sam.page.setViewportSize({ width: 390, height: 844 });
  const kill = (member: string) =>
    send(ruth.client, id, { command_type: 'damage_member', character_id: member, amount: 1000 });
  await kill(hild);
  await kill('character-0001');
  const notice = (page: Page) => page.getByRole('status').filter({ hasText: 'is left' });
  await expect(notice(sam.page)).toContainText('Only Mirel is left');
  await expect(notice(sam.page).getByRole('button')).toHaveCount(0);
  // On a phone, the room's card folds under the notice and opens below it.
  const room = scenePanel(sam.page);
  await room.getByRole('button', { name: 'Expand' }).click();
  await expect(room.getByRole('button', { name: 'Collapse' })).toBeVisible();
  const [above, below] = [await notice(sam.page).boundingBox(), await room.boundingBox()];
  expect(below?.y ?? 0).toBeGreaterThanOrEqual((above?.y ?? Infinity) + (above?.height ?? 0));
  await expect(notice(ruth.page)).toContainText('You control them and can act for the party.');
  for (const { page } of [ruth, sam])
    await expectNoRawText([await page.locator('body').innerText()], 'the screen');
});
