/**
 * Battles in games with no referee: one person alone wins and loses, two friends declare, one declares for a friend
 * who is away, a battle on a grid, and what the game says once no player character is standing. The board covers the
 * map at every width, and the story never tells a round before the board has played it.
 */
import type { GameState } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { battleBoard, declarationRow, declareHold, declareSuggested, declaring } from './support/combat';
import { expect, test } from './support/fixtures';
import {
  gameInThePriory,
  hireRetainer,
  meetTheGoblins,
  openGame,
  playRound,
  startGameWithNoReferee,
} from './support/game';
import { enterDungeon, send, waitForGame } from './support/table';

/** With this seed, a party that attacks every round beats the two goblins. */
const WIN_SEED = 7;
/** With this seed, a party that attacks every round falls to the two goblins. */
const LOSS_SEED = 5;
/**
 * With this seed, a retainer signs on, stays loyal after everyone else has fallen, holds for a round, and beats the
 * goblins alone.
 */
const LOYAL_SEED = 54;

const namesOf = (game: GameState) => game.view.party.map((member) => member.name);

const story = (page: Page) => page.getByRole('region', { name: 'Story' });

test('one person alone fights without a grid, and the story keeps pace with the board', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'normal' });
  const { page, client } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: WIN_SEED });
  let game = await meetTheGoblins(client, tableId);
  const names = namesOf(game);
  await openGame(page, tableId);
  await page.getByRole('region', { name: 'Encounter' }).getByRole('button', { name: 'Fight' }).click();

  const board = battleBoard(page);
  await expect(board.getByRole('heading', { name: 'Round 1' })).toBeVisible();
  // The button that started the battle is gone, and the board has the focus in its place.
  await expect(board).toBeFocused();
  const footer = board.locator('> footer');
  await expect(footer).toContainText('0 of 3 declared for round 1');
  await expect(footer).not.toContainText(/Waiting for|Declare for/);

  // At each width the board covers the map, and no button in a row is cut short.
  for (const width of [1440, 1100, 770, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const bar = page.getByRole('group', { name: 'Map', exact: true });
    await expect(bar).toBeHidden();
    for (const name of names) {
      const button = declarationRow(page, name).getByRole('button').last();
      await expect(button).toBeVisible();
      const cut = await button.evaluate((element) => {
        const label = element.querySelector('[data-button-label]') ?? element;
        return label.scrollWidth > label.clientWidth + 1;
      });
      expect(cut, `${name}'s button at ${width} px`).toBe(false);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // The round starts with the last declaration. The story has no line of it that the board hasn't played.
  const before = game.revision;
  for (const name of names) await declareSuggested(page, name);
  game = await waitForGame(client, tableId, (next) => next.revision > before + 1, 'round 1 to resolve');
  await expect(footer).toContainText('Round 1 is playing');
  await expect(story(page).getByText('Round 1', { exact: true })).toBeVisible();
  const early = await story(page)
    .getByText(/ (hits|misses) /)
    .count();
  await page.keyboard.press('Escape');
  await expect(board.getByRole('button', { name: 'Replay' })).toBeVisible();
  await expect
    .poll(() =>
      story(page)
        .getByText(/ (hits|misses) /)
        .count(),
    )
    .toBeGreaterThan(early);

  // From round 2, one button repeats everyone's action.
  for (let round = 2; round <= 20 && game.mode === 'battle'; round += 1) {
    await expect(board.getByRole('heading', { name: `Round ${round}` })).toBeVisible();
    const revision = game.revision;
    const all = footer.getByRole('button', { name: 'Declare all' });
    if (await all.isVisible()) await declaring(page, () => all.click());
    else for (const name of names) await declareSuggested(page, name);
    game = await waitForGame(client, tableId, (next) => next.revision > revision, 'the round to resolve');
    await page.keyboard.press('Escape');
  }

  // The summary stays until the party moves.
  const summary = page.getByRole('region', { name: 'The goblins are beaten' });
  await expect(summary).toBeVisible();
  await client.createSave(tableId, 'After the fight').catch(() => undefined);
  await expect(summary).toBeVisible();
  await send(client, tableId, { command_type: 'move_party', direction: 'south' });
  await expect(summary).toHaveCount(0);
});

test('one person alone loses a battle, and the game ends', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: LOSS_SEED });
  await meetTheGoblins(client, tableId);
  let game = await send(client, tableId, { command_type: 'engage_battle' });
  await openGame(page, tableId);
  await expect(battleBoard(page)).toBeVisible();
  for (let round = 1; round <= 20 && game.mode === 'battle'; round += 1)
    game = await playRound(client, tableId);
  expect(game.mode).toBe('game_over');
  await expect(page.getByRole('heading', { name: 'The party has fallen' })).toBeVisible({ timeout: 60_000 });
});

test('two friends declare, and one declares for the other who is away', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const ana = await crew.person('Ana');
  const { tableId, game: started } = await gameInThePriory({ starter: wren, friends: [ana], seed: WIN_SEED });
  const lent = started.view.party[1];
  if (lent === undefined) throw new Error('The party has one member.');
  await wren.client.setSeat(tableId, lent.id, ana.id);
  await meetTheGoblins(wren.client, tableId);
  await send(wren.client, tableId, { command_type: 'engage_battle' });
  for (const { page } of [wren, ana]) await openGame(page, tableId);

  // Ana's character waits for Ana, on both screens.
  const footer = battleBoard(wren.page).locator('> footer');
  const own = started.view.party.filter((member) => member.id !== lent.id);
  for (const member of own) await declareSuggested(wren.page, member.name);
  await expect(footer).toContainText(`Waiting for Ana to declare for ${lent.name}.`);
  await expect(declarationRow(wren.page, lent.name).getByRole('button')).toHaveCount(0);

  // Ana steps away, so Wren declares for them, and the round plays by itself.
  await ana.client.setAway(tableId, true);
  await expect(footer).toContainText('Ana is away');
  const before = (await wren.client.getGame(tableId)).revision;
  await declarationRow(wren.page, lent.name)
    .getByRole('button', { name: `Declare for ${lent.name}` })
    .click();
  await declareHold(wren.page, lent.name);
  await waitForGame(wren.client, tableId, (game) => game.revision > before, 'the round to resolve');
  await expect(battleBoard(ana.page).getByRole('heading', { name: 'Round 2' })).toBeVisible({
    timeout: 30_000,
  });
});

test('a round on a grid with nothing to declare starts by itself', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: WIN_SEED, grid: true });
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  await page.getByRole('region', { name: 'Encounter' }).getByRole('button', { name: 'Fight' }).click();
  await expect(page.getByRole('application', { name: /^Battle board/ })).toBeVisible();

  // Nobody has a spell, a slow weapon, or a withdrawal to declare, so round 1 starts with no button for it.
  const tab = page.getByRole('tabpanel', { name: 'Battle' });
  await expect(tab.getByRole('heading', { name: 'Round 1', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /^Start round/ })).toHaveCount(0);
  expect((await client.getTactical(tableId))?.round_open).toBe(true);

  // The party waits in place, the goblins act, and round 2 starts by itself too, unless a goblin now stands next to
  // someone, who then has a withdrawal to declare.
  await page.getByRole('button', { name: "End the party's turn" }).click();
  const confirm = page.getByRole('alertdialog', { name: "End the party's turn?" });
  await expect(confirm).toContainText("won't get to act this round.");
  await confirm.getByRole('button', { name: "End the party's turn" }).click();
  await expect(tab.getByRole('heading', { name: /^(Round|Declare round) 2$/ })).toBeVisible({
    timeout: 60_000,
  });
});

test('the last player character falls, and the game goes on with a loyal retainer', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren, seed: LOYAL_SEED });
  const retainer = await hireRetainer(client, tableId);
  if (retainer === undefined) throw new Error('Nobody took the offer.');
  const { id, name } = retainer;
  await enterDungeon(client, tableId, 'priory');
  await meetTheGoblins(client, tableId);
  let game = await send(client, tableId, { command_type: 'engage_battle' });
  await openGame(page, tableId);
  let said = false;
  let rested = false;
  for (let round = 1; round <= 25 && game.mode === 'battle'; round += 1) {
    game = await playRound(client, tableId, id, game.last_standing != null && !rested);
    if (said) rested = true;
    if (game.mode === 'battle' && game.last_standing != null && !said) {
      said = true;
      const banner = page.getByRole('status').filter({ hasText: 'No player character is standing' });
      await expect(banner).toContainText(`${name} still takes orders.`, { timeout: 60_000 });
    }
  }
  expect(said).toBe(true);
  expect(game.mode).toBe('exploring');
  await page.getByRole('button', { name: `Play on as ${name}` }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: `Play as ${name}` }).click();
  await expect(page.getByText('No player character is standing')).toHaveCount(0);
  expect((await client.getGame(tableId)).view.party.find((member) => member.id === id)?.kind).toBe(
    'player_character',
  );
});
