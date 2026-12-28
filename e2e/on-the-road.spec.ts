/**
 * An adventure with a map of the wilderness, which bxvtt has no travel screens for. The pages of a player and a referee
 * stay whole as the party marches into a battle, wins it, takes what it left, and reaches another town. A second party
 * meets monsters, fights on the grid, falls, and leaves the adventure. The game goes through the API, and the crew's
 * fixture fails a test whose page logs an error.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument, GameState } from '@bxvtt/shared/protocol';
import type { Page, TestInfo } from '@playwright/test';
import { battleBoard, boardOf } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, expectNoRawText, readFeedLines, test, type Crew } from './support/fixtures';
import { openTable, send, setupTable, WITHOUT_A_MAP, type TableSetup } from './support/table';

/** With these dice the party wins the battle on the hex, nobody falls, and the monsters leave coins. */
const SEED = 7;

/** Starts the marsh for a referee and a player, and opens both pages. */
async function crossTheMarsh(crew: Crew, testInfo: TestInfo, ruleset: object, seed: number) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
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
    settings: { ruleset, auto_resolve: false } as TableSetup['settings'],
    start: false,
  });
  const marsh = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
  ) as AdventureDocument;
  const { id } = await ruth.client.uploadAdventure(table.id, marsh);
  await ruth.client.startGame(table.id, { adventure_id: id, seed });
  const pages = [sam.page, ruth.page];
  for (const page of pages) await openTable(page, path);
  const shot = async (name: string) => {
    for (const [index, page] of pages.entries())
      await page.screenshot({
        path: testInfo.outputPath(`${name}-${index === 0 ? 'player' : 'referee'}.png`),
      });
  };
  return { ruth, sam, pages, shot, tableId: table.id };
}

/** Fights by range until the battle ends: the front rank attacks the nearest group, and the rest close in on it or hold. */
async function fightOn(
  { ruth, tableId }: Pick<Awaited<ReturnType<typeof crossTheMarsh>>, 'ruth' | 'tableId'>,
  start: GameState,
): Promise<GameState> {
  let game = start;
  for (let round = 0; round < 40 && game.mode === 'battle'; round += 1) {
    const { declarers = [], groups = [] } = game.view.encounter ?? {};
    for (const member of declarers) {
      const feet = (group: (typeof groups)[number]) =>
        group.member_distance_feet?.[member] ?? group.distance_feet ?? 0;
      const [nearest] = groups
        .filter((group) => group.count > 0 && !group.fled)
        .sort((a, b) => feet(a) - feet(b));
      if (nearest === undefined) break;
      const target_group_id = nearest.id;
      await ruth.client.declare(
        tableId,
        member,
        feet(nearest) > 5
          ? { action: 'move', move: 'close', target_group_id }
          : nearest.front_rank.includes(member)
            ? { action: 'attack', target_group_id }
            : { action: 'hold' },
      );
    }
    const resolved = await ruth.client.resolveRound(tableId, true);
    expect(resolved.accepted).toBe(true);
    game = resolved.game;
  }
  return game;
}

test('a march opens a battle, and the party wins it and reaches the next town', async ({
  crew,
}, testInfo) => {
  const marsh = await crossTheMarsh(crew, testInfo, WITHOUT_A_MAP, SEED);
  const { ruth, sam, pages, shot, tableId } = marsh;
  await send(sam.client, tableId, { command_type: 'set_out' });
  for (const page of pages) await expect(page.getByRole('application', { name: /^Map of / })).toBeVisible();
  await shot('road');

  const march = () => send(sam.client, tableId, { command_type: 'travel', direction: 'south' });
  expect((await march()).mode).toBe('battle');
  for (const page of pages) await expect(battleBoard(page)).toBeVisible();
  await shot('battle');

  // The save from before the march puts the party back on the hex it left.
  const { items } = await ruth.client.listSaves(tableId);
  const save = items.find(({ label }) => label === 'Autosave: Before the battle');
  if (save === undefined) throw new Error('The march made no save.');
  const back = await ruth.client.restoreSave(tableId, save.id);
  expect(back).toMatchObject({ mode: 'traveling', view: { travel: { at: '0404' }, encounter: null } });
  for (const page of pages) await expect(battleBoard(page)).toHaveCount(0);

  const won = await fightOn(marsh, await march());
  expect(won).toMatchObject({ mode: 'traveling', view: { travel: { at: '0405' }, party_fallen: false } });
  expect(won.view.piles.pile).toBeTruthy();
  const take = sam.page.getByRole('button', { name: 'Pick up', exact: true });
  // The page plays each round before it shows the summary.
  await expect(take).toBeVisible({ timeout: 60_000 });
  await shot('won');
  await take.click();
  await expect(take).toHaveCount(0);
  // The summary stays while the party stands on the hex, and closes when it marches on.
  const summary = (page: Page) =>
    page.getByRole('region').filter({ has: page.getByRole('button', { name: 'Replay last round' }) });
  for (const page of pages) await expect(summary(page)).toBeVisible({ timeout: 60_000 });
  expect((await sam.client.getGame(tableId)).view.piles.pile ?? null).toBeNull();

  expect(await march()).toMatchObject({ mode: 'traveling', view: { travel: { at: '0406' } } });
  for (const page of pages) await expect(summary(page)).toHaveCount(0);
  await march();
  await send(sam.client, tableId, { command_type: 'enter_town' });
  for (const page of pages)
    await expect(page.getByRole('heading', { name: 'Rushford', exact: true })).toBeVisible();
  await shot('town');
  expectNoRawText(await readFeedLines(sam.page), "Sam's story");
});

test('a party meets monsters, fights on the grid, falls, and leaves the adventure', async ({
  crew,
}, testInfo) => {
  const grid = { combat_mode: 'tactical', individual_initiative: true };
  const { ruth, sam, pages, shot, tableId } = await crossTheMarsh(crew, testInfo, grid, 11);
  const meet = (count_fixed: number, distance_feet: number) =>
    send(ruth.client, tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed,
      distance_feet,
    });
  await send(sam.client, tableId, { command_type: 'set_out' });
  await send(sam.client, tableId, { command_type: 'travel', direction: 'north' });
  await meet(3, 200);
  for (const page of pages) await expect(page.getByRole('region', { name: 'Encounter' })).toBeVisible();
  await shot('encounter');
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  for (const page of pages) await expect(battleBoard(page)).toBeVisible();
  await meet(2, 60);
  for (const page of pages) await expect(boardOf(page)).toBeVisible();
  await shot('grid');

  for (const { id } of (await ruth.client.getGame(tableId)).view.party)
    await send(ruth.client, tableId, { command_type: 'damage_member', character_id: id, amount: 1000 });
  // The dead are carried home, and the game goes on.
  const home = await send(ruth.client, tableId, {
    command_type: 'place_party',
    location: { kind: 'town', town_id: 'alder' },
  });
  expect(home).toMatchObject({ mode: 'town', view: { party_fallen: true } });
  for (const page of pages) {
    await expect(page.getByRole('heading', { name: 'Alder', exact: true })).toBeVisible();
    await expect(page.getByText("The party can't win until one of the fallen stands again.")).toBeVisible();
  }
  await shot('fallen');
  await send(ruth.client, tableId, { command_type: 'leave_adventure' });
  expect((await sam.client.getGame(tableId)).mode).toBe('game_over');
  await shot('over');
  expectNoRawText(await readFeedLines(sam.page), "Sam's story");
});
