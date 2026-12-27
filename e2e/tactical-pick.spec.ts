/**
 * Choosing a target in a battle on a grid with the keyboard: the cursor stays where the person left it when the board
 * loses focus and takes it again, and never moves to the caster. Another member's card opens beside the choice.
 */
import type { Page } from '@playwright/test';
import { boardOf, meetGoblinsUpTheCorridor, pointWithTip } from './support/combat';
import { expect, test, type Crew } from './support/fixtures';
import { ADVENTURES, enterDungeon, openTable, send, setupTable } from './support/table';

/** What the board says about the square under the cursor, in the live region that a screen reader reads. */
const cursorSays = (page: Page) => page.getByTestId('board-announcement');

/** A battle up the corridor of the priory, where Sam's Mazpar has declared Magic Missile. Ann plays Clarence. */
async function missileTable(crew: Crew, individual: boolean) {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const ann = await crew.person('Ann');
  const { path, table, game } = await setupTable({
    name: 'Missile night',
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
      { owner: sam, name: 'Tinks', classId: 'thief' },
      { owner: sam, name: 'Mazpar', classId: 'magic_user', buy: ['dagger'], spells: ['magic_missile'] },
      { owner: ann, name: 'Clarence', classId: 'cleric' },
    ],
    adventure: ADVENTURES.bell,
    seed: 3,
    settings: { ruleset: { combat_mode: 'tactical' as const, individual_initiative: individual } },
  });
  const tableId = table.id;
  const memberId = (name: string) => game?.seats.find((seat) => seat.name === name)?.member_id ?? '';
  await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
  await send(sam.client, tableId, {
    command_type: 'prepare_spells',
    character_id: memberId('Mazpar'),
    selections: [{ spell_id: 'magic_missile' }],
  });
  await enterDungeon(sam.client, tableId, 'priory');
  await send(sam.client, tableId, {
    command_type: 'light_source',
    character_id: memberId('Flarg'),
    item_id: 'torch',
    until_lit: true,
  });
  await meetGoblinsUpTheCorridor({ ruth, tableId });
  await send(sam.client, tableId, { command_type: 'engage_battle' });
  await sam.client.declareTactical(tableId, memberId('Mazpar'), { spell_id: 'magic_missile' });
  return { sam, ann, tableId, path, memberId };
}

const row = (page: Page, name: string) =>
  page.getByRole('region', { name: 'Party' }).getByRole('button', { name: new RegExp(`^${name}(,|$)`) });

/** Starts to choose the spell's target from the turn panel. */
async function aimMissile(page: Page) {
  const board = boardOf(page);
  await page
    .getByRole('region', { name: "Mazpar's turn" })
    .getByRole('button', { name: /^Cast Magic Missile/i })
    .click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.or(board.and(page.locator(':focus')))).toBeVisible();
  if ((await confirm.count()) > 0) await confirm.getByRole('button', { name: 'Cast' }).click();
}

test("a spell's cursor stays on its monster when the board loses focus and takes it again", async ({
  crew,
}) => {
  const { sam, path } = await missileTable(crew, false);
  const { page } = sam;
  // A busy page: the board's wait for a dialog to close runs out just before the dialog leaves the page.
  await page.addInitScript(() => {
    const busy = ({ target }: Event) => {
      if (!(target instanceof Element) || target.getAttribute('role') !== 'alertdialog') return;
      if (target.getAttribute('data-state') !== 'closed') return;
      const until = performance.now() + 60;
      while (performance.now() < until);
    };
    window.addEventListener('animationend', busy, true);
  });
  await openTable(page, path);
  const board = boardOf(page);
  await expect(board).toBeVisible({ timeout: 20_000 });

  await page.getByRole('button', { name: 'Start round 1' }).click();
  await row(page, 'Mazpar').click();
  await aimMissile(page);

  await expect(board).toBeFocused();
  await expect(cursorSays(page)).toContainText(/^Goblin 1.*Space chooses it/);
  await page.keyboard.press('t');
  await expect(cursorSays(page)).toContainText(/^Goblin 2.*Space chooses it/);
  await page.keyboard.press('Tab');
  await expect(board).not.toBeFocused();
  await expect(cursorSays(page)).toBeEmpty();
  await page.keyboard.press('Shift+Tab');
  await expect(board).toBeFocused();
  await expect(cursorSays(page)).toContainText(/^Goblin 2.*Space chooses it/);
});

test("another member's card opens under its row while a spell is aimed, and nothing above it moves", async ({
  crew,
}) => {
  const { sam, ann, tableId, path, memberId } = await missileTable(crew, true);
  const { page } = sam;
  await openTable(page, path);
  await page.getByRole('button', { name: 'Start round 1' }).click({ timeout: 20_000 });
  // Everyone before Mazpar in the order passes.
  await expect
    .poll(
      async () => {
        const [acting] = (await sam.client.getGame(tableId)).view.encounter?.tactical?.acting ?? [];
        if (acting === undefined || acting === memberId('Mazpar')) return acting;
        const player = acting === memberId('Clarence') ? ann : sam;
        await send(player.client, tableId, { command_type: 'end_tactical_turn', character_id: acting });
        return acting;
      },
      { timeout: 30_000 },
    )
    .toBe(memberId('Mazpar'));
  await expect(page.getByRole('button', { name: "End Mazpar's turn" })).toBeEnabled({ timeout: 30_000 });
  await aimMissile(page);
  await expect(cursorSays(page)).toContainText(/Space chooses it/);

  const turn = page.getByRole('region', { name: "Mazpar's turn" });
  const targets = turn.getByRole('region', { name: 'Choose targets for Magic Missile' });
  const card = page.getByRole('region', { name: 'Party' }).getByRole('group', { name: 'Clarence' });
  const places = async () => [await turn.boundingBox(), await row(page, 'Clarence').boundingBox()];
  await row(page, 'Clarence').scrollIntoViewIfNeeded();
  const before = await places();
  await row(page, 'Clarence').click();
  await expect(card).toBeInViewport({ ratio: 1 });
  expect(await places()).toEqual(before);
  await expect(row(page, 'Mazpar')).toHaveAttribute('aria-pressed', 'true');
  await expect(targets).toBeVisible();
  await row(page, 'Clarence').click();
  await expect(card).toHaveCount(0);
  await expect(targets).toBeVisible();

  // The mouse goes back to the board, where Space still picks and Enter still casts.
  const goblin = await pointWithTip(page, 'Goblin 1');
  await page.mouse.click(goblin.x, goblin.y);
  await expect(boardOf(page)).toBeFocused();
  await expect(targets.getByText('Goblin 1')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(targets.getByText('Goblin 1')).toHaveCount(0);
  await page.mouse.click(goblin.x, goblin.y);
  await expect(targets.getByRole('button', { name: 'Cast' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('region', { name: 'Story' }).getByText(/Mazpar casts magic missile/i),
  ).toBeVisible();
});
