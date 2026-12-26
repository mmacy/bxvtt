/**
 * Battles in games with no referee: one person alone wins and loses, two friends declare, one declares for a friend
 * who is away, a battle on a grid, and what the game says once no player character is standing. The board covers the
 * map at every width, and the story never tells a round before the board has played it.
 */
import type { GameState } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { battleBoard, declarationRow, declareSuggested, declaring } from './support/combat';
import { expect, test } from './support/fixtures';
import {
  force,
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
/** With this seed, the goblins surprise the party, and act before its first round. */
const SURPRISED_SEED = 3;
/** With this seed, the retainer deserts in round 1, and their employer is the only other member who stands. */
const DESERTER_SEED = 213;
/** With this seed, a party that attacks every round falls to the two goblins. */
const LOSS_SEED = 5;
/**
 * With this seed, a retainer signs on, stays loyal after everyone else has fallen, holds for a round, and beats the
 * goblins alone.
 */
const LOYAL_SEED = 8;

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
  await expect(footer).toContainText('0 of 3 declared');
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
    // The browser may hear of the round after this client does, and Escape skips only a round that plays.
    await expect(board.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.keyboard.press('Escape');
  }

  // The party won. The summary says whom it beat, and stays until the party moves.
  expect(game.mode).toBe('exploring');
  expect(game.view.party.some((member) => member.current_hp > 0)).toBe(true);
  const summary = page.getByRole('region', { name: 'The goblins are beaten' });
  await expect(summary).toBeVisible();
  await expect(summary).toContainText(/Defeated.*goblin/);
  await expect(story(page).getByText('The party wins the battle.')).toBeVisible();
  await client.createSave(tableId, 'After the fight').catch(() => undefined);
  await expect(summary).toBeVisible();
  await send(client, tableId, { command_type: 'move_party', direction: 'south' });
  await expect(summary).toHaveCount(0);
});

test('the round that surprised the party plays on the board, and once only', async ({ crew }) => {
  const wren = await crew.person('Wren', { playbackSpeed: 'normal', startPaused: true });
  const { client, page } = wren;
  const { tableId } = await gameInThePriory({ starter: wren, seed: SURPRISED_SEED });
  const north = { command_type: 'move_party', direction: 'north' } as const;
  await send(client, tableId, north);
  await send(client, tableId, north);
  await openGame(page, tableId);
  expect((await send(client, tableId, north)).mode).toBe('battle');

  // The goblins have acted already, and nothing on the screen says how until the board gets there.
  const board = battleBoard(page);
  const blows = story(page).getByText(/^Goblin \d (hits|misses) /);
  await expect(board.getByRole('button', { name: 'Step forward' })).toBeVisible();
  await expect(blows).toHaveCount(0);
  await expect(board.getByText(/\d of \d declared/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(blows.first()).toBeVisible();
  await expect(board.getByText(/0 of \d declared/)).toBeVisible();
  const told = await blows.count();

  // A reload shows the battle as it stands.
  await page.reload();
  await expect(board.getByText(/0 of \d declared/)).toBeVisible({ timeout: 20_000 });
  await expect(board.getByRole('button', { name: 'Step forward' })).toHaveCount(0);
  await expect(blows).toHaveCount(told);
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
  await battleBoard(wren.page).getByRole('button', { name: 'Have them hold' }).click();
  await waitForGame(wren.client, tableId, (game) => game.revision > before, 'the round to resolve');
  await expect(battleBoard(ana.page).getByRole('heading', { name: 'Round 2' })).toBeVisible({
    timeout: 30_000,
  });
});

test("an answer that a friend's declaration overtook leaves the new round on the board", async ({ crew }) => {
  const dee = await crew.person('Dee');
  const hal = await crew.person('Hal');
  const { tableId, game } = await gameInThePriory({ starter: dee, friends: [hal], seed: WIN_SEED });
  const [own, lent, ...others] = game.view.party;
  if (own === undefined || lent === undefined) throw new Error('The party has fewer than two members.');
  await dee.client.setSeat(tableId, lent.id, hal.id);
  await meetTheGoblins(dee.client, tableId);
  await send(dee.client, tableId, { command_type: 'engage_battle' });
  for (const { id } of others) await dee.client.declare(tableId, id, { action: 'hold' });
  await openGame(dee.page, tableId);

  // The answer to Dee's declaration waits on its way while Hal's ends the round.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let answered = () => {};
  const arrived = new Promise<void>((resolve) => (answered = resolve));
  await dee.page.route('**/game/declarations/character-*', async (route) => {
    const response = await route.fetch();
    answered();
    await held;
    await route.fulfill({ response });
  });
  const declared = declareSuggested(dee.page, own.name);
  await arrived;
  const { revision } = await dee.client.getGame(tableId);
  await hal.client.declare(tableId, lent.id, { action: 'hold' });
  await waitForGame(dee.client, tableId, (next) => next.revision > revision, 'round 1 to resolve');
  const board = battleBoard(dee.page);
  await dee.page.keyboard.press('Escape');
  await expect(board.getByRole('heading', { name: 'Round 2' })).toBeVisible();
  await expect(board).toContainText(/(?<!\d)0 of \d declared/);
  release();
  expect(await declared).toBe(true);
  // The page has taken the answer once the next frame is drawn.
  await dee.page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  await expect(board).toContainText(/(?<!\d)0 of \d declared/);
});

test('a friend who is away leaves a deserter, and the round still resolves', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const ana = await crew.person('Ana');
  const { client, page } = wren;
  const { tableId } = await startGameWithNoReferee({
    starter: wren,
    friends: [ana],
    seed: DESERTER_SEED,
    wide: true,
  });
  const retainer = await hireRetainer(client, tableId);
  if (retainer === undefined) throw new Error('Nobody took the offer.');
  await enterDungeon(client, tableId, 'priory');
  await meetTheGoblins(client, tableId);
  await send(client, tableId, { command_type: 'engage_battle' });
  let game = await playRound(client, tableId, retainer.id);
  const member = game.view.party.find((candidate) => candidate.id === retainer.id);
  expect(member?.retainer?.deserting).toBe(true);
  const employer = game.view.party[0];
  if (employer === undefined) throw new Error('The party is empty.');
  await client.setSeat(tableId, employer.id, ana.id);
  await openGame(page, tableId);

  // The deserter waits for Ana while Ana is here, and anyone can have them flee once Ana is away.
  const row = declarationRow(page, retainer.name);
  const flee = row.getByRole('button', { name: /^Flee/ });
  await expect(row).toBeVisible();
  await expect(flee).toHaveCount(0);
  await ana.client.setAway(tableId, true);
  const { revision } = game;
  await declaring(page, () => flee.click());
  // Ana is away, so Wren declares for the employer too.
  await battleBoard(page).getByRole('button', { name: 'Have them hold' }).click();
  game = await waitForGame(client, tableId, (next) => next.revision > revision, 'the round to resolve');
  expect(game.mode).toBe('battle');
});

test('a round on a grid with nothing to declare starts by itself', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const started = await gameInThePriory({ starter: wren, seed: WIN_SEED, grid: 'sides' });
  const { tableId } = started;
  // Every rolled party has a caster, whose spell would be something to declare.
  const casters = started.game.view.party.filter((member) => member.spell_book.length > 0);
  await force(
    wren,
    started,
    casters.map(({ id }) => ({ command_type: 'damage_member', character_id: id, amount: 100 })),
  );
  await meetTheGoblins(client, tableId);
  await openGame(page, tableId);
  await page.getByRole('region', { name: 'Encounter' }).getByRole('button', { name: 'Fight' }).click();
  await expect(page.getByRole('application', { name: /^Battle board/ })).toBeVisible();

  // Nobody standing has a spell, a slow weapon, or a withdrawal to declare, so round 1 starts with no button for it.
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

test('one of two browsers starts a round on a grid that starts by itself, and neither reports the other', async ({
  crew,
}) => {
  const wren = await crew.person('Wren');
  const ana = await crew.person('Ana');
  const { client } = wren;
  const started = await gameInThePriory({ starter: wren, friends: [ana], seed: WIN_SEED, grid: 'default' });
  const { tableId } = started;
  const { party } = started.game.view;
  // Ana plays someone who still stands after the casters fall.
  const standing = party.filter((member) => member.spell_book.length === 0);
  await client.setSeat(tableId, standing[0]?.id ?? '', ana.id);
  await force(
    wren,
    started,
    party
      .filter((member) => member.spell_book.length > 0)
      .map(({ id }) => ({ command_type: 'damage_member', character_id: id, amount: 100 })),
  );
  await meetTheGoblins(client, tableId);
  const starts: string[] = [];
  const pages = { Wren: wren.page, Ana: ana.page };
  for (const [name, page] of Object.entries(pages)) {
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/tactical/round')) starts.push(name);
    });
    await openGame(page, tableId);
  }
  await wren.page.getByRole('region', { name: 'Encounter' }).getByRole('button', { name: 'Fight' }).click();

  for (const page of Object.values(pages)) {
    const tab = page.getByRole('tabpanel', { name: 'Battle' });
    await expect(tab.getByRole('heading', { name: 'Round 1', exact: true })).toBeVisible({ timeout: 30_000 });
  }
  // A browser shows a crossed act once it has waited a moment for the game that passed it.
  await wren.page.waitForTimeout(3000);
  for (const page of Object.values(pages))
    await expect(page.getByText('The game changed before you acted.')).toHaveCount(0);
  expect(starts).toHaveLength(1);
});

test('the last player character falls, and the game goes on with a loyal retainer', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { client, page } = wren;
  const { tableId } = await startGameWithNoReferee({ starter: wren, seed: LOYAL_SEED, wide: true });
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
  // The notice has the one control on screen that takes over.
  const takeOver = page.getByRole('button', { name: `Play as ${name}` });
  await expect(takeOver).toHaveCount(1, { timeout: 60_000 });
  // On a phone the party is behind a button, so the stage takes the keyboard afterward.
  await page.setViewportSize({ width: 390, height: 844 });
  await takeOver.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button')).toHaveText(['Cancel', `Play as ${name}`]);
  await dialog.getByRole('button', { name: `Play as ${name}` }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('No player character is standing')).toHaveCount(0);
  // The game goes on where it was, with no sheet over it and the keyboard on the page.
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(':focus')).toBeVisible();
  expect((await client.getGame(tableId)).view.party.find((member) => member.id === id)?.kind).toBe(
    'player_character',
  );
});
