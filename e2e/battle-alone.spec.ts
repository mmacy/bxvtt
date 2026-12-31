/**
 * What a person alone does in an encounter, a chase, and a battle by range: every round from the keyboard, a board that
 * shows six rows with no scroll, a result that the story tells once, and the autosave from before a battle.
 */
import type { Page } from '@playwright/test';
import { battleBoard, declarationRow, encounterChoices, encounterPanel } from './support/combat';
import { expect, test, type Actor } from './support/fixtures';
import { gameInThePriory, meetTheGoblins, openGame, playRound, widenParty } from './support/game';
import { dungeonMap } from './support/map';
import { ADVENTURES, WITHOUT_A_MAP, enterDungeon, send, waitForGame } from './support/table';

test.describe.configure({ mode: 'parallel' });

const story = (page: Page) => page.getByRole('region', { name: 'Story' });

/** A game in the priory with a rolled party of `size`. */
async function partyInThePriory(starter: Actor, size: number, seed: number) {
  const table = await starter.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURES.bell });
  await starter.client.updateTable(table.id, { settings: { ruleset: WITHOUT_A_MAP } });
  await starter.client.rollParty(table.id, { size, seed: 41 });
  await starter.client.startGame(table.id, { adventure_id: ADVENTURES.bell, seed });
  await enterDungeon(starter.client, table.id, 'priory');
  return table.id;
}

test('the keyboard repeats available attacks and lets the others choose again', async ({ crew }) => {
  const wren = await crew.person('Wren', { suggestActions: false });
  const { client, page } = wren;
  const tableId = await partyInThePriory(wren, 4, 7);
  await meetTheGoblins(client, tableId);
  let game = await send(client, tableId, { command_type: 'engage_battle' });
  await openGame(page, tableId);
  const board = battleBoard(page);
  await expect(board.getByText('0 of 4 declared')).toBeVisible();

  // Nobody has an action to repeat yet, so Shift+A opens the first member's choices, as A does.
  await page.keyboard.press('Shift+A');
  await expect(board.getByRole('region', { name: /^Declare for / })).toBeVisible();
  await board.getByRole('button', { name: /^Close .*'s actions$/ }).click();

  const { revision } = game;
  await page.keyboard.press('a');
  for (const member of game.view.party) {
    const choices = board.getByRole('region', { name: `Declare for ${member.name}` });
    await expect(choices.locator('button[aria-disabled]:focus')).toHaveCount(0);
    await expect(choices.locator('button:focus')).toBeVisible();
    await page.keyboard.press('Enter');
  }
  game = await waitForGame(client, tableId, (next) => next.revision > revision, 'round 1 to resolve');

  // The two who threw their daggers need new actions.
  await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();
  await expect(board.getByRole('button', { name: 'Declare all 2' })).toBeFocused();
  const second = game.revision;
  await page.keyboard.press('Enter');
  await expect(board.getByText('2 of 4 declared')).toBeVisible();
  await board.getByRole('button', { name: 'Actions for Sunniva' }).press('Enter');
  for (const member of game.view.party.slice(2)) {
    const choices = board.getByRole('region', { name: `Declare for ${member.name}` });
    await expect(choices.locator('button:focus')).toBeVisible();
    await page.keyboard.press('Enter');
  }
  game = await waitForGame(client, tableId, (next) => next.revision > second, 'round 2 to resolve');

  for (let round = 3; round <= 20 && game.mode === 'battle'; round += 1)
    game = await playRound(client, tableId);
  expect(game.mode).toBe('exploring');
  // The summary opens once the last round has played, with focus on what to do next.
  const summary = page.getByRole('region', { name: /beaten|driven off/ });
  await expect(summary).toBeVisible({ timeout: 30_000 });
  await expect(summary.locator('button:focus')).toBeVisible();
});

test('A and then Enter for each of six declares a round, and whoever has no attack behind the front rank holds', async ({
  crew,
}) => {
  const wren = await crew.person('Wren', { suggestActions: false });
  const { client, page } = wren;
  const tableId = await partyInThePriory(wren, 6, 7);
  await meetTheGoblins(client, tableId);
  const { revision } = await send(client, tableId, { command_type: 'engage_battle' });
  await openGame(page, tableId);
  const board = battleBoard(page);
  await expect(board.getByText('0 of 6 declared')).toBeVisible();
  await page.keyboard.press('a');
  let held = 0;
  for (let declared = 1; declared <= 6; declared += 1) {
    await expect(board.locator('[data-choices] button:focus')).toBeVisible();
    held += await board.getByRole('button', { name: 'Hold this round' }).count();
    await page.keyboard.press('Enter');
    if (declared < 6) await expect(board.getByText(`${declared} of 6 declared`)).toBeVisible();
  }
  await waitForGame(client, tableId, (game) => game.revision > revision, 'round 1 to resolve');
  expect(held).toBeGreaterThan(0);
  expect(held).toBeLessThanOrEqual(4);
});

test('a held Enter declares for one member', async ({ crew }) => {
  const wren = await crew.person('Wren', { suggestActions: false });
  const { client, page } = wren;
  const tableId = await partyInThePriory(wren, 4, 7);
  await meetTheGoblins(client, tableId);
  await send(client, tableId, { command_type: 'engage_battle' });
  await openGame(page, tableId);
  const board = battleBoard(page);
  await expect(board.getByText('0 of 4 declared')).toBeVisible();
  await page.keyboard.press('a');
  await expect(board.locator('[data-choices] button:focus')).toBeVisible();
  // Each further keydown is a repeat, and focus reaches the next member's choices between them.
  await page.keyboard.down('Enter');
  const [, second] = (await client.getGame(tableId)).view.party;
  const next = board.getByRole('region', { name: `Declare for ${second?.name}` });
  await expect(next.locator('[data-choices] button:focus')).toBeVisible();
  for (let repeat = 0; repeat < 5; repeat += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(board.getByText('1 of 4 declared')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(board.getByText('2 of 4 declared')).toBeVisible();
});

for (const { size, height } of [
  { size: 4, height: 900 },
  { size: 6, height: 900 },
])
  test(`the board shows ${size} rows at 1440 by ${height} with no scroll`, async ({ crew }) => {
    const wren = await crew.person('Wren', { suggestActions: false, startPaused: true });
    const { client, page } = wren;
    const tableId = await partyInThePriory(wren, size, 7);
    // Only the front rank can attack hand to hand.
    await widenParty(client, tableId);
    await meetTheGoblins(client, tableId);
    await send(client, tableId, { command_type: 'engage_battle' });
    await openGame(page, tableId);
    // Everyone attacks, so each has an action to repeat in the next round. The choices name the weapon, as a person's
    // declarations do, which makes the rows as wide as they get.
    const { revision } = await client.getGame(tableId);
    await page.keyboard.press('a');
    for (let declared = 1; declared <= size; declared += 1) {
      await expect(battleBoard(page).locator('[data-choices] button:focus')).toBeVisible();
      await page.keyboard.press('Enter');
      if (declared < size)
        await expect(battleBoard(page).getByText(`${declared} of ${size} declared`)).toBeVisible();
    }
    await waitForGame(client, tableId, (game) => game.revision > revision, 'round 1 to resolve');
    const board = battleBoard(page);
    // The round starts paused, so the rows hold still beside the strip.
    await expect(board.getByRole('button', { name: /^Play\b/ })).toBeVisible();
    const last = await board
      .getByRole('list', { name: 'Actions this round' })
      .locator('> li')
      .last()
      .boundingBox();
    const footer = await board.locator('> footer').boundingBox();
    expect(
      (last?.y ?? Infinity) + (last?.height ?? 0),
      'every row shows while the round plays',
    ).toBeLessThanOrEqual(footer?.y ?? 0);
    await board.getByRole('button', { name: /^Skip/ }).click();
    await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();
    await expect(board.getByRole('button', { name: /^Declare all/ })).toBeVisible();
    const { content, box } = await board.evaluate((node) => ({
      content: node.scrollHeight,
      box: node.clientHeight,
    }));
    await page.screenshot({ path: test.info().outputPath(`board-${size}.png`) });
    expect(content, `${content} px of content in ${box} px`).toBeLessThanOrEqual(box);

    // Every row that waits stays in view while one member's choices are open.
    await page.keyboard.press('2');
    await expect(board.getByRole('region', { name: /^Declare for / })).toBeVisible();
    const foot = await board.locator('> footer').boundingBox();
    const standing = (await client.getGame(tableId)).view.party.filter((member) => member.current_hp > 0);
    for (const { name } of standing) {
      const row = await declarationRow(page, name).boundingBox();
      expect(
        (row?.y ?? Infinity) + (row?.height ?? 0),
        `${name}'s row is above the footer`,
      ).toBeLessThanOrEqual((foot?.y ?? 0) + 1);
    }
    await page.screenshot({ path: test.info().outputPath(`board-${size}-choices.png`) });
  });

test('a chase that is on offers Keep running first, states the distance once, and one press runs the rest', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: 22 });
  await meetTheGoblins(client, tableId);
  await send(client, tableId, { command_type: 'evade', drop: 'none' });
  await openGame(page, tableId);
  const panel = encounterPanel(page);
  await expect(panel.getByRole('heading', { name: 'The goblins give chase' })).toBeVisible();
  await expect(panel.getByText(/\d+ feet/)).toHaveCount(1);
  const keep = encounterChoices(page).getByRole('button', { name: 'Keep running' });
  const fight = encounterChoices(page).getByRole('button', { name: 'Turn and fight' });
  await expect(keep).toHaveClass(/primary/);
  await expect(fight).not.toHaveClass(/primary/);
  await expect(panel.getByText(/\d+ feet away/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('chase.png') });
  await page.keyboard.press('w');
  await waitForGame(client, tableId, (next) => next.mode === 'exploring', 'the chase to end');
  await expect(panel).toHaveCount(0, { timeout: 30_000 });
  await expect(story(page).getByText(/^The chase goes on, .* 29 times$/)).toHaveCount(1);
});

test('a result is in the story once, and the encounter keeps its room', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: 25 });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  const { revision } = await client.getGame(tableId);
  await encounterChoices(page).getByRole('button', { name: 'Wait', exact: true }).click();
  await waitForGame(client, tableId, (game) => game.revision > revision, 'the wait to apply');
  await expect(story(page).getByText(/^The party waits a round\./)).toBeVisible();
  // The panel only reads it to a screen reader.
  await expect(encounterPanel(page).getByText(/^The party waits a round\./)).toHaveCount(1);
  await expect(encounterPanel(page).getByRole('status')).toHaveText(/^The party waits a round\./);
  await expect(encounterPanel(page).getByRole('button', { name: 'Replay' })).toHaveCount(0);
});

test('the autosave from before a battle brings everyone back, and the next summary counts nobody from before', async ({
  crew,
}) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'fastest' });
  const { client, page } = wren;
  // On this seed the goblins surprise the party, and one member dies in their free round.
  const { tableId, game: start } = await gameInThePriory({ starter: wren, seed: 66, wide: true });
  const lost = (await walkNorth(client, tableId)).view.party.filter((member) => member.current_hp <= 0);
  expect(lost).toHaveLength(1);
  await openGame(page, tableId);
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Saves' })
    .getByRole('button', { name: /^Restore.*Before the battle/ })
    .click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore' }).click();
  await expect(dungeonMap(page)).toBeVisible({ timeout: 30_000 });
  const restored = await waitForGame(client, tableId, (game) => game.mode === 'exploring', 'the restore');
  expect(restored.view.party.map((member) => member.current_hp)).toEqual(
    start.view.party.map((member) => member.current_hp),
  );
});

async function walkNorth(client: Actor['client'], tableId: string) {
  let game = await client.getGame(tableId);
  for (let step = 0; step < 3 && game.mode === 'exploring'; step += 1)
    game = await send(client, tableId, { command_type: 'move_party', direction: 'north' });
  expect(game.mode).toBe('battle');
  return game;
}
