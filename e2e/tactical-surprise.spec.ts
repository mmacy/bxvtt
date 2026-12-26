/**
 * A battle on a grid that opens with the monsters' free round. Four wolves surprise the party in the priory, and the
 * game plays their round inside the command that brings them in. Every page that is open plays that round on the
 * board and then shows the monsters' account, which says first that the party was surprised. A reload, or a page
 * opened in a later round, replays nothing.
 */
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures';
import type { Actor, Crew } from './support/fixtures';
import {
  ADVENTURES,
  GRID_BY_SIDES,
  enterDungeon,
  openTable,
  placeParty,
  send,
  setupTable,
  waitForGame,
} from './support/table';

test.describe.configure({ mode: 'parallel' });

/** Where the spec saves the screenshots a person reviews. */
const SHOTS = process.env.E2E_SURPRISE_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const SURPRISED = "The party was surprised and couldn't act in the first round.";

const battleTab = (page: Page) => page.getByRole('tabpanel', { name: 'Battle' });
const account = (page: Page) => page.getByRole('region', { name: /^What the .*wolves did$/ });
const acting = (page: Page) => battleTab(page).getByRole('heading', { name: /^The .*wolves are acting/ });

/** Flarg belongs to Sam, who is the caller, and Tinks to Ann. Flarg carries the torch the party needs to see. */
async function priorTable(crew: Crew, seed: number) {
  const ruth = await crew.person('Ruth', { playbackSpeed: 'normal' });
  const sam = await crew.person('Sam', { playbackSpeed: 'normal' });
  const ann = await crew.person('Ann', { playbackSpeed: 'normal' });
  const setup = await setupTable({
    name: 'Wolf night',
    referee: ruth,
    players: [sam, ann],
    party: [
      {
        owner: sam,
        name: 'Flarg',
        classId: 'fighter',
        buy: ['leather', 'sword', 'torch', 'tinder_box'],
        equip: ['leather', 'sword'],
      },
      { owner: ann, name: 'Tinks', classId: 'thief' },
    ],
    adventure: ADVENTURES.bell,
    seed,
    settings: { ruleset: GRID_BY_SIDES },
  });
  const tableId = setup.table.id;
  await enterDungeon(sam.client, tableId, 'priory');
  const game = await sam.client.getGame(tableId);
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: game.seats[0]?.member_id ?? '',
    item_id: 'torch',
    until_lit: true,
  });
  await placeParty(ruth.client, tableId, { dungeon: 'priory', level: 1, x: 8, y: 12, facing: 'north' });
  return { ruth, sam, ann, tableId, path: setup.path };
}

/** The referee brings four wolves in at 60 feet, unaware of the party. */
async function wolves(ruth: Actor, tableId: string) {
  return send(ruth.client, tableId, {
    command_type: 'spawn_monsters',
    template_id: 'normal_wolf',
    count_fixed: 4,
    distance_feet: 60,
    party_aware: false,
  });
}

/** The free round plays on a page's board, and then the account opens with the surprise first. */
async function expectFreeRound(page: Page, name?: string) {
  await expect(acting(page)).toBeVisible({ timeout: 20_000 });
  if (name) await shot(page, `${name}-playing`);
  await expect(account(page)).toBeVisible({ timeout: 30_000 });
  // The surprise is the account's first line, and the lines that say what the monsters did follow it.
  const lines = account(page).locator('p');
  await expect(lines.first()).toHaveText(SURPRISED);
  await expect(account(page)).toContainText('Flarg lost');
  await expect(battleTab(page).getByRole('heading', { name: /^Declare round/ })).toBeVisible();
  if (name) await shot(page, `${name}-account`);
}

/** A page shows the battle at the declare step without playing anything or opening an account. */
async function expectNoReplay(page: Page) {
  await expect(page.getByRole('application', { name: /^Battle board/ })).toBeVisible({ timeout: 20_000 });
  // The account waits a moment for a playback that doesn't start, so give it longer than that.
  await page.waitForTimeout(2500);
  await expect(acting(page)).toHaveCount(0);
  await expect(account(page)).toHaveCount(0);
}

test('the first encounter opens with the free round on every page, once', async ({ crew }) => {
  // With seed 2, the wolves surprise the party in the table's first encounter and attack at once.
  const table = await priorTable(crew, 2);
  const { ruth, sam, ann, tableId, path } = table;
  for (const actor of [sam, ann, ruth]) await openTable(actor.page, path);

  const game = await wolves(ruth, tableId);
  expect(game.mode).toBe('tactical');
  await Promise.all([
    expectFreeRound(sam.page, 'player'),
    expectFreeRound(ann.page, 'second-player'),
    expectFreeRound(ruth.page, 'referee'),
  ]);

  // A reload of the tab that played the round replays nothing.
  await sam.page.reload();
  await expectNoReplay(sam.page);
  await shot(sam.page, 'player-reloaded');

  // The caller starts round 2. A page that opens or reloads during it replays nothing.
  await sam.page.getByRole('button', { name: /^Start round/ }).click();
  // Ann hasn't finished giving orders for Tinks, so the table asks once.
  await sam.page
    .getByRole('alertdialog', { name: 'Start round 2?' })
    .getByRole('button', { name: 'Start round 2' })
    .click();
  await waitForGame(sam.client, tableId, (state) => state.view.encounter?.tactical?.round_open === true);
  await ann.page.reload();
  await expectNoReplay(ann.page);
  const late = await ruth.newTab();
  await openTable(late, path);
  await expectNoReplay(late);
  await shot(ann.page, 'second-player-round-2-reloaded');
});

test('a later encounter that surprises the party plays its free round, on a phone too', async ({ crew }) => {
  // With seed 3, the first wolves don't surprise the party, and the second ones do.
  const { ruth, sam, tableId, path } = await priorTable(crew, 3);
  const phone = await crew.person('Phil', { viewport: { width: 390, height: 844 }, playbackSpeed: 'normal' });
  await phone.client.joinTable((await ruth.client.getTable(tableId)).invite_code ?? '');
  const first = await wolves(ruth, tableId);
  expect(first.mode).toBe('encounter');
  await send(ruth.client, tableId, { command_type: 'end_encounter', outcome: 'departed' });
  await openTable(sam.page, path);
  await openTable(phone.page, path);
  const second = await wolves(ruth, tableId);
  expect(second.mode).toBe('tactical');
  await expectFreeRound(sam.page);
  // On a phone, the account is in the battle sheet, once it's open.
  await phone.page.getByRole('region', { name: 'Battle' }).getByRole('button', { name: 'Expand' }).click();
  await expect(account(phone.page)).toContainText(SURPRISED, { timeout: 30_000 });
  await shot(phone.page, 'phone-account');
});
