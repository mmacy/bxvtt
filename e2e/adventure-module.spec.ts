/**
 * The adventure module: a referee reads The Drowned Bell from its lobby card, finds a word in it, and opens it again
 * in play with the shortcut, the referee panel's button, and the command palette. It reopens where she left it
 * after a reload. A player at the same table has no way to open it, and the player's browser never receives the
 * adventure's referee text.
 */
import { expect, test } from './support/fixtures';
import { BELL_TEXT_MARKERS, findLeaks } from './support/privacy';
import { ADVENTURES, openTable, setupTable, waitForGame } from './support/table';

test('a referee reads the adventure module in the lobby and in play, and a player has no way to', async ({
  crew,
}) => {
  test.slow();
  const ruth = await crew.person('Ruth', { record: true });
  const sam = await crew.person('Sam', { record: true });
  const { table, path } = await setupTable({
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: ruth, name: 'Clarence', classId: 'cleric' },
    ],
    start: false,
  });
  await openTable(ruth.page, path);
  await openTable(sam.page, path);
  const module = ruth.page.getByRole('dialog', { name: 'Adventure module' });
  const title = module.locator('[data-page-title]');
  const find = module.getByRole('combobox', { name: 'Find in the adventure module' });
  /** Presses Shift+M until the module opens: it loads on demand once the play screen shows. */
  const openWithShortcut = () =>
    expect(async () => {
      if (!(await module.isVisible())) await ruth.page.locator('body').press('Shift+M');
      await expect(module).toBeVisible({ timeout: 1_000 });
    }).toPass();

  await test.step('the referee opens the module from the lobby card and finds a word', async () => {
    await ruth.page.getByRole('button', { name: 'Read The Drowned Bell' }).click();
    await expect(module).toBeVisible();
    await expect(title).toHaveText('The Drowned Bell');
    await expect(find).toBeFocused();

    await find.fill('Gashnak');
    const results = module.getByRole('listbox', { name: 'Results' });
    await expect(results.getByRole('option').first()).toContainText('Gashnak One-Ear');
    await find.press('Enter');
    await expect(module.getByRole('heading', { name: 'Gashnak One-Ear' })).toBeFocused();
    await expect(module.getByText(/^Match \d+ of \d+ on this page$/)).toBeAttached();

    await find.fill('xyzzy');
    await expect(module.getByText('No results for “xyzzy”').first()).toBeVisible();
    // Escape clears the find, and the next one closes the module.
    await find.press('Escape');
    await expect(find).toHaveValue('');
    await expect(module).toBeVisible();
    await ruth.page.keyboard.press('Escape');
    await expect(module).toBeHidden();
    await expect(ruth.page.getByRole('button', { name: 'Read The Drowned Bell' })).toBeFocused();
  });

  await test.step('a player in the lobby has no button for the module', async () => {
    await expect(sam.page.getByRole('button', { name: 'Read The Drowned Bell' })).toHaveCount(0);
  });

  await ruth.client.startGame(table.id, { adventure_id: ADVENTURES.bell, seed: 1981 });
  await waitForGame(ruth.client, table.id, (game) => game.mode === 'town');
  await expect(ruth.page.getByRole('tablist', { name: 'Table panels' })).toBeVisible({ timeout: 20_000 });
  await expect(sam.page.getByRole('tablist', { name: 'Table panels' })).toBeVisible({ timeout: 20_000 });

  await test.step('the referee opens the module with the shortcut and reopens it at the same page', async () => {
    await openWithShortcut();
    await expect(title).toHaveText('The Drowned Bell');
    await module
      .getByRole('navigation', { name: 'Contents' })
      .getByRole('link', { name: 'Hollin Ferry' })
      .click();
    await expect(title).toHaveText('Hollin Ferry');
    await ruth.page.keyboard.press('Escape');
    await expect(module).toBeHidden();

    await ruth.page.reload();
    await openTable(ruth.page, path);
    await openWithShortcut();
    await expect(title).toHaveText('Hollin Ferry');
    await ruth.page.locator('body').press('Escape');
    await expect(module).toBeHidden();
  });

  await test.step('the referee panel and the command palette open the module', async () => {
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Referee' })
      .click();
    const button = ruth.page.getByRole('button', { name: 'Adventure module' });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(module).toBeVisible();
    await ruth.page.keyboard.press('Escape');
    await expect(module).toBeHidden();

    await ruth.page.keyboard.press('ControlOrMeta+k');
    const palette = ruth.page.getByRole('dialog').filter({ has: ruth.page.getByRole('combobox') });
    await palette.getByRole('combobox').fill('The Crypts');
    await palette
      .getByRole('option', { name: /The Crypts/ })
      .first()
      .click();
    await expect(module).toBeVisible();
    await expect(title).toHaveText('The Crypts');
    await ruth.page.keyboard.press('Escape');
    await expect(module).toBeHidden();
  });

  await test.step('"Show in adventure key" closes the module and focuses the room in the Key', async () => {
    // The dock starts on another tab, so the referee panel mounts with the request waiting.
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Party' })
      .click();
    await openWithShortcut();
    await module.getByRole('combobox', { name: 'Find in the adventure module' }).fill('guardroom');
    await module.getByRole('listbox', { name: 'Results' }).getByRole('option').first().click();
    await module.getByRole('button', { name: 'Show Guardroom in the adventure key' }).click();
    await expect(module).toBeHidden();
    const room = ruth.page.getByRole('button', { name: /Guardroom/, expanded: true });
    await expect(room).toBeFocused();
    await expect(ruth.page.getByRole('heading', { name: 'Adventure key', level: 2 })).toBeVisible();
  });

  await test.step('a player in play has no button, shortcut, or palette entry for the module', async () => {
    await sam.page.locator('body').press('Shift+M');
    await expect(sam.page.getByRole('dialog', { name: 'Adventure module' })).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: 'Adventure module' })).toHaveCount(0);
    await sam.page.keyboard.press('ControlOrMeta+k');
    const palette = sam.page.getByRole('dialog').filter({ has: sam.page.getByRole('combobox') });
    await palette.getByRole('combobox').fill('adventure module');
    await expect(palette.getByRole('option', { name: /adventure module/i })).toHaveCount(0);
    await sam.page.keyboard.press('Escape');
  });

  await test.step("the player's browser never receives the adventure's referee text", async () => {
    // The control: the referee's browser received the text the module shows.
    expect(findLeaks(ruth.received, BELL_TEXT_MARKERS).length).toBeGreaterThan(0);
    expect(findLeaks(sam.received, BELL_TEXT_MARKERS)).toEqual([]);
  });
});
