/**
 * Choosing a target in a battle on a grid with the keyboard: the cursor stays where the person left it when the board
 * loses focus and takes it again, so `Enter` never casts on the caster by surprise. The board also shows the body of a
 * party member who falls.
 */
import type { Page } from '@playwright/test';
import { meetGoblinsUpTheCorridor } from './support/combat';
import { expect, test } from './support/fixtures';
import { screenshot } from './support/referee';
import { ADVENTURES, enterDungeon, openTable, send, setupTable } from './support/table';

/** What the board says about the square under the cursor, in the live region that a screen reader reads. */
const cursorSays = (page: Page) => page.getByTestId('board-announcement');

test("a spell's cursor stays on its monster when the board loses focus and takes it again", async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { path, table, game } = await setupTable({
    name: 'Missile night',
    referee: ruth,
    players: [sam],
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
    ],
    adventure: ADVENTURES.bell,
    seed: 3,
    settings: { ruleset: { combat_mode: 'tactical' as const } },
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

  await openTable(sam.page, path);
  const { page } = sam;
  const board = page.getByRole('application', { name: /^Battle board/ });
  await expect(board).toBeVisible({ timeout: 20_000 });

  await sam.client.declareTactical(tableId, memberId('Mazpar'), { spell_id: 'magic_missile' });
  await page.getByRole('button', { name: 'Start round 1' }).click();
  await page
    .getByRole('region', { name: 'Party' })
    .getByRole('button', { name: /^Mazpar(,|$)/ })
    .click();
  await page
    .getByRole('region', { name: "Mazpar's turn" })
    .getByRole('button', { name: /^Cast Magic Missile/i })
    .click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.or(board.and(page.locator(':focus')))).toBeVisible();
  if ((await confirm.count()) > 0) await confirm.getByRole('button', { name: 'Cast' }).click();

  await expect(board).toBeFocused();
  await expect(cursorSays(page)).toContainText(/^Goblin 1.*Enter casts Magic Missile/i);
  await page.keyboard.press('t');
  await expect(cursorSays(page)).toContainText(/^Goblin 2.*Enter casts Magic Missile/i);
  await page.keyboard.press('Tab');
  await expect(board).not.toBeFocused();
  await expect(cursorSays(page)).toBeEmpty();
  await page.keyboard.press('Shift+Tab');
  await expect(board).toBeFocused();
  await expect(cursorSays(page)).toContainText(/^Goblin 2.*Enter casts Magic Missile/i);

  // Flarg falls, and the board shows the body on the square where Flarg stood.
  const squareOf = async (id: string) => {
    const { view } = await sam.client.getGame(tableId);
    return view.encounter?.tactical?.combatants.find((one) => one.id === id)?.square ?? [0, 0];
  };
  const [x, y] = await squareOf(memberId('Flarg'));
  const [fromX, fromY] = await squareOf('monster-0002');
  await send(ruth.client, tableId, {
    command_type: 'damage_member',
    character_id: memberId('Flarg'),
    amount: 50,
  });
  for (let step = 0; step < Math.abs(x - fromX); step += 1)
    await page.keyboard.press(x > fromX ? 'ArrowRight' : 'ArrowLeft');
  for (let step = 0; step < Math.abs(y - fromY); step += 1)
    await page.keyboard.press(y > fromY ? 'ArrowDown' : 'ArrowUp');
  await expect(cursorSays(page)).toContainText('Body of Flarg');
  await screenshot(page, 'tactical-pick-body');
});
