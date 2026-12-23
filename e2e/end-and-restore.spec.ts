/**
 * What comes next in a game with no referee: the end of the game for one person and for friends, a save that friends agree
 * to restore, and a game that the game service lost or can't read.
 */
import { isProblem } from '@bxvtt/shared/client';
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { BXAPI_URL } from './support/env';
import { expect, test, type Actor } from './support/fixtures';
import { openGame, startGameWithNoReferee, type StartedGame } from './support/game';
import { HAS_BUILD, NO_BUILD, startOwnServer, type OwnServer } from './support/own-server';
import { ADVENTURES, enterDungeon } from './support/table';
import { startSpoilingProxy, type SpoilingProxy } from './support/unreadable';

type BxapiCommand = { command_type: string } & Record<string, unknown>;

/**
 * Has the game service do what only a referee can, as the game's own dice would in time, and lets the bxvtt server find
 * out from the next action, which it refuses because the game changed first.
 */
async function force({ client }: Actor, { tableId, game }: StartedGame, commands: BxapiCommand[]) {
  for (const command of commands) {
    const response = await fetch(`${BXAPI_URL}/v1/sessions/${encodeURIComponent(game.session_id)}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    expect(response.status, await response.text()).toBe(200);
  }
  await client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' }).catch(() => undefined);
}

/** Kills the whole party. */
const lose = (person: Actor, started: StartedGame) =>
  force(
    person,
    started,
    started.game.view.party.map(({ id }) => ({
      command_type: 'damage_member',
      character_id: id,
      amount: 1000,
    })),
  );

/** A game at Crookback Bridge with a save named "On the Kingsway". */
async function atTheBridge(starter: Actor, friends: Actor[] = []): Promise<StartedGame> {
  const started = await startGameWithNoReferee({ starter, friends, adventure: ADVENTURES.toll });
  await enterDungeon(starter.client, started.tableId, 'bridge');
  await starter.client.createSave(started.tableId, 'On the Kingsway');
  return started;
}

/** Loses the game's session in the game service, and lets the bxvtt server find out. */
async function loseSession({ client }: Actor, { tableId, game }: StartedGame) {
  const deleted = await fetch(`${BXAPI_URL}/v1/sessions/${encodeURIComponent(game.session_id)}`, {
    method: 'DELETE',
  });
  expect(deleted.status).toBe(204);
  const failed = await client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' }).then(
    () => null,
    (error: unknown) => error,
  );
  expect(isProblem(failed, 'game_missing')).toBe(true);
}

/** Opens **Saves** and presses **Restore** on the save by hand. */
async function restoreFromMenu(page: Page) {
  await page.getByRole('button', { name: 'Game menu' }).click();
  await page.getByRole('menuitem', { name: 'Saves', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Saves' })
    .getByRole('button', { name: /^Restore.*On the Kingsway/ })
    .click();
}

const confirmation = (page: Page) => page.getByRole('alertdialog', { name: 'Restore “On the Kingsway”?' });
const fallen = (page: Page) => page.getByRole('heading', { name: 'The party has fallen', level: 2 });
const map = (page: Page) => page.getByRole('application', { name: /^Dungeon map/ });

async function expectAccessible(page: Page, label: string): Promise<void> {
  expect(describeViolations(await seriousViolations(page, test.info(), label))).toEqual([]);
}

test('a person alone loses the party, restores a save, and plays on', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const started = await atTheBridge(wren);
  await lose(wren, started);
  await openGame(page, started.tableId);

  await expect(fallen(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start again' })).toBeVisible();
  await expect(page.getByRole('main').getByText(/referee|friend/i)).toHaveCount(0);
  await expectAccessible(page, 'fallen');
  await page
    .getByRole('region', { name: 'Restore a save' })
    .getByRole('button', { name: 'Restore On the Kingsway' })
    .click();
  // The game is over, so there is no moment to save.
  await expect(confirmation(page)).not.toContainText('moment');
  await confirmation(page).getByRole('button', { name: 'Restore' }).click();
  await expect(fallen(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(map(page)).toBeVisible();
  const before = (await wren.client.getGame(started.tableId)).view.clock_rounds;
  await wren.client.sendCommand(started.tableId, { command_type: 'rest', kind: 'turn' });
  expect((await wren.client.getGame(started.tableId)).view.clock_rounds).toBeGreaterThan(before);
});

test('a person alone wins, reads the journal, and chooses another adventure', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const started = await atTheBridge(wren);
  await force(wren, started, [{ command_type: 'complete_quest', quest_id: 'open_the_kingsway' }]);
  await openGame(page, started.tableId);
  await expect(page.getByRole('heading', { name: 'Victory', level: 2 })).toBeVisible();
  await expectAccessible(page, 'victory');

  await page.getByRole('button', { name: 'Read the journal' }).click();
  await expect(page.getByRole('tab', { name: 'Journal', exact: true }).first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // On a phone the journal is in a drawer over the end screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Read the journal' }).click();
  await expect(page.getByRole('dialog').getByRole('tab', { name: 'Journal', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('link', { name: 'Choose another adventure' }).click();
  await expect(page).toHaveURL(/\/#adventures$/);
  await expect(page.getByRole('heading', { name: 'Adventures' })).toBeInViewport();
});

test('a person alone loses the party and starts the adventure again', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page } = wren;
  const started = await atTheBridge(wren);
  await lose(wren, started);
  await openGame(page, started.tableId);
  await page.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'The party' })).toBeVisible();
  expect(page.url()).not.toContain(started.tableId);
});

test('friends start the adventure again together', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await atTheBridge(ana, [ben]);
  await lose(ana, started);
  for (const { page } of [ana, ben]) await openGame(page, started.tableId);
  await ana.page.getByRole('button', { name: 'Start again' }).click();
  await expect(ana.page.getByRole('heading', { level: 1, name: 'The party' })).toBeVisible();

  await expect(ben.page.getByText('Ana started The Toll at Crookback Bridge again.')).toBeVisible();
  await expect(ben.page.getByRole('button', { name: 'Start again' })).toHaveCount(0);
  await ben.page.getByRole('link', { name: 'Join' }).click();
  await expect(ben.page.getByRole('heading', { level: 1, name: 'The party' })).toBeVisible();
  expect(ben.page.url()).toBe(ana.page.url());
  const next = ana.page.url().split('/').pop() ?? '';
  const { members } = await ana.client.getTable(next);
  expect(members.map((member) => member.name).sort()).toEqual(['Ana', 'Ben']);
});

test('a friend asks to restore a save: one refusal changes nothing, and an agreement takes everyone there', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await atTheBridge(ana, [ben]);
  const { tableId } = started;
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await ana.client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' });
  const later = (await ana.client.getGame(tableId)).view.clock_rounds;

  await restoreFromMenu(ana.page);
  await expect(ana.page.getByText('Waiting for Ben to agree.')).toBeVisible();
  await expect(confirmation(ana.page)).toHaveCount(0);
  const asked = ben.page.getByText(/^Ana wants to restore “On the Kingsway”, saved at /);
  await expect(asked).toBeVisible();
  await expectAccessible(ben.page, 'restore-question');
  // On a phone the card lies over the room's card, where it can be pressed.
  await ben.page.setViewportSize({ width: 390, height: 844 });
  await ben.page.getByRole('button', { name: 'Keep playing' }).click();
  await ben.page.setViewportSize({ width: 1440, height: 900 });
  await expect(ana.page.getByText('Ben wants to keep playing.').first()).toBeVisible();
  await expect(ana.page.getByText('Waiting for Ben to agree.')).toHaveCount(0);
  await expect(asked).toHaveCount(0);
  expect((await ana.client.getGame(tableId)).view.clock_rounds).toBe(later);

  await restoreFromMenu(ana.page);
  await ben.page.getByRole('button', { name: 'Agree' }).click();
  for (const { page } of [ana, ben]) {
    await expect(page.getByText('Ana restored a save.').first()).toBeVisible();
    await expect(map(page)).toBeVisible();
  }
  expect((await ben.client.getGame(tableId)).view.clock_rounds).toBeLessThan(later);
  // The moment before the restore is a save too.
  const { items } = await ben.client.listSaves(tableId);
  expect(items.map((item) => item.label)).toContain('Autosave: Before a restore');
});

test("a friend who is away isn't asked", async ({ crew }) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const { tableId, game } = await atTheBridge(ana, [ben]);
  for (const { page } of [ana, ben]) await openGame(page, tableId);
  await ben.client.setAway(tableId, true);
  await restoreFromMenu(ana.page);
  // Ana's page can still have Ben as here for a moment, and then the server restores without a question.
  await expect(confirmation(ana.page).or(ana.page.getByText('Ana restored a save.')).first()).toBeVisible();
  if (await confirmation(ana.page).isVisible()) {
    await expect(confirmation(ana.page)).toContainText('The game saves this moment first.');
    await confirmation(ana.page).getByRole('button', { name: 'Restore' }).click();
  }
  await expect
    .poll(async () => (await ana.client.getGame(tableId)).session_id, { timeout: 20_000 })
    .not.toBe(game.session_id);
  await expect(ben.page.getByRole('button', { name: 'Agree' })).toHaveCount(0);
});

test('a game that the game service lost says so, and opens again when friends agree on a save', async ({
  crew,
}) => {
  crew.allowIssues(/(404|409|410|50\d)/);
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await atTheBridge(ana, [ben]);
  for (const { page } of [ana, ben]) await openGame(page, started.tableId);
  await loseSession(ana, started);

  for (const { page } of [ana, ben]) {
    await expect(
      page.getByRole('heading', { name: "The Toll at Crookback Bridge can't be loaded", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText('The game service no longer has this game.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Home' }).last()).toBeVisible();
  }
  await expectAccessible(ana.page, 'lost');
  await ana.page.getByRole('button', { name: 'Restore a save' }).click();
  await ana.page
    .getByRole('dialog', { name: 'Saves' })
    .getByRole('button', { name: /^Restore.*On the Kingsway/ })
    .click();
  await expect(ben.page.getByRole('button', { name: 'Decline' })).toBeVisible();
  await ben.page.getByRole('button', { name: 'Agree' }).click();
  for (const { page } of [ana, ben]) await expect(map(page)).toBeVisible({ timeout: 20_000 });
});

test('a question goes when the party falls, and everyone has the saves of the end screen', async ({
  crew,
}) => {
  const ana = await crew.person('Ana');
  const ben = await crew.person('Ben');
  const started = await atTheBridge(ana, [ben]);
  for (const { page } of [ana, ben]) await openGame(page, started.tableId);
  await restoreFromMenu(ana.page);
  await expect(ben.page.getByRole('button', { name: 'Agree' })).toBeVisible();
  await lose(ana, started);

  for (const { page } of [ana, ben]) {
    await expect(fallen(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Agree' })).toHaveCount(0);
    await expect(page.getByText('Waiting for Ben to agree.')).toHaveCount(0);
  }
  // Nobody has to agree once the game is over.
  await ben.page
    .getByRole('region', { name: 'Restore a save' })
    .getByRole('button', { name: 'Restore On the Kingsway' })
    .click();
  await confirmation(ben.page).getByRole('button', { name: 'Restore' }).click();
  for (const { page } of [ana, ben]) await expect(map(page)).toBeVisible({ timeout: 20_000 });
});

test.describe("a game that the game service can't read", () => {
  test.skip(!HAS_BUILD, NO_BUILD);

  let proxy: SpoilingProxy;
  let server: OwnServer;

  test.beforeAll(async () => {
    proxy = await startSpoilingProxy();
    server = await startOwnServer('unreadable', Number(process.env.E2E_UNREADABLE_PORT ?? 8687), {
      BXAPI_URL: proxy.url,
    });
  });

  test.afterAll(async () => {
    await server?.stop();
    await proxy?.stop();
  });

  test('says so, and a person alone restores a save', async ({ crew }) => {
    crew.allowIssues(/(404|409|410|50\d)/);
    const wren = await crew.person('Wren', { origin: server.origin });
    const { page } = wren;
    const { tableId, game } = await atTheBridge(wren);
    await openGame(page, tableId);
    proxy.spoil(game.session_id);
    await wren.client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' }).catch(() => undefined);
    await expect(page.getByText("The game service can't read this game.")).toBeVisible();
    await expect(page.getByText(/friend|referee/i)).toHaveCount(0);

    await page.getByRole('button', { name: 'Restore a save' }).click();
    await page
      .getByRole('dialog', { name: 'Saves' })
      .getByRole('button', { name: /^Restore.*On the Kingsway/ })
      .click();
    await expect(confirmation(page)).toContainText("The game can't save this moment first.");
    await confirmation(page).getByRole('button', { name: 'Restore' }).click();
    await expect(map(page)).toBeVisible({ timeout: 20_000 });
  });
});
