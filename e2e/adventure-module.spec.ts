/**
 * The adventure module: a referee reads The Drowned Bell from its lobby card, finds a word in it, and opens it again
 * in play with the shortcut, the referee panel's button, and the command palette. It reopens where she left it
 * after a reload. A player at the same table has no way to open it, and the player's browser never receives the
 * adventure's referee text.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { BELL_TEXT_MARKERS, findLeaks } from './support/privacy';
import { ADVENTURES, enterDungeon, openTable, setupTable, waitForGame } from './support/table';

/**
 * The pane's width at its default, and the splitter's bounds at 1440 px with the dock at 380 px and the page column
 * folded into its strip. With the column open, 1440 px has no room for the pane.
 */
const PANE = { default: 520, min: 360, covered: 1440 - 52 - 52 - 380 - 2 };

/** The module as a pane beside the map, which it is at 1280 px and wider. */
const pane = (page: Page) => page.getByRole('complementary', { name: 'Adventure module' });
/** The module as a modal drawer, which it is below 1280 px. */
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Adventure module' });
const splitter = (page: Page) => page.getByRole('separator', { name: 'Resize the adventure module' });

/** Presses Shift+M until the module opens: it loads on demand once the play screen shows. */
async function openWithShortcut(page: Page, module: Locator): Promise<void> {
  await expect(async () => {
    if (!(await module.isVisible())) await page.locator('body').press('Shift+M');
    await expect(module).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

/** Chooses a page from the contents, which sit in a sheet behind a button when the module is narrow. */
async function chooseFromContents(module: Locator, name: string): Promise<void> {
  const button = module.getByRole('button', { name: 'Contents' });
  if (await button.isVisible()) await button.click();
  await module.getByRole('navigation', { name: 'Contents' }).getByRole('link', { name }).click();
}

test('a referee reads the adventure module in the lobby and in play, and a player has no way to', async ({
  crew,
}) => {
  test.slow();
  const ruth = await crew.person('Ruth', { record: true, pageCollapsed: true });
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
  // At the suite's 1440 px window the module is a pane, in the lobby and in play.
  const module = pane(ruth.page);
  const title = module.locator('[data-page-title]');
  const find = module.getByRole('combobox', { name: 'Find in the adventure module' });

  await test.step('the referee opens the module from the lobby card and finds a word', async () => {
    await ruth.page.getByRole('button', { name: 'Read The Drowned Bell' }).click();
    await expect(module).toBeVisible();
    await expect(drawer(ruth.page)).toHaveCount(0);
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
    await openWithShortcut(ruth.page, module);
    await expect(title).toHaveText('The Drowned Bell');
    await chooseFromContents(module, 'Hollin Ferry');
    await expect(title).toHaveText('Hollin Ferry');
    await ruth.page.keyboard.press('Escape');
    await expect(module).toBeHidden();

    await ruth.page.reload();
    await openTable(ruth.page, path);
    await openWithShortcut(ruth.page, module);
    await expect(title).toHaveText('Hollin Ferry');
    await ruth.page.locator('body').press('Escape');
    await expect(module).toBeHidden();
  });

  await test.step('the referee panel and the command palette open the module', async () => {
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Referee' })
      .click();
    const button = ruth.page.getByRole('button', { name: 'Adventure module', exact: true });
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
    // The palette gives focus back to what had it, and then the module takes it.
    await expect(title).toBeFocused();
    await ruth.page.keyboard.press('Escape');
    await expect(module).toBeHidden();
  });

  await test.step('"Show in adventure key" closes the module and focuses the room in the Key', async () => {
    // The dock starts on another tab, so the referee panel mounts with the request waiting.
    await ruth.page
      .getByRole('tablist', { name: 'Table panels' })
      .getByRole('tab', { name: 'Party' })
      .click();
    await openWithShortcut(ruth.page, module);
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

test('in play the module is a pane beside the map from 1280 px, with a splitter, and a drawer below', async ({
  crew,
}) => {
  test.slow();
  const ruth = await crew.person('Ruth', { pageCollapsed: true });
  const sam = await crew.person('Sam');
  const { path } = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
  });
  const { page } = ruth;
  await openTable(page, path);
  await expect(page.getByRole('tablist', { name: 'Table panels' })).toBeVisible({ timeout: 20_000 });
  const module = pane(page);
  const title = module.locator('[data-page-title]');
  const find = module.getByRole('combobox', { name: 'Find in the adventure module' });
  const bar = splitter(page);
  const stage = page.getByRole('main');
  const width = async (locator: Locator) => (await locator.boundingBox())?.width ?? 0;

  await test.step('it opens beside the map, and a click outside leaves it open', async () => {
    const dockTab = page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' });
    await dockTab.focus();
    await openWithShortcut(page, module);
    await expect(drawer(page)).toHaveCount(0);
    await expect(find).toBeFocused();
    await expect(title).toHaveText('The Drowned Bell');
    expect(await width(module)).toBe(PANE.default);
    expect(await width(stage)).toBe(PANE.covered - PANE.default);
    // The map and the dock stay usable: a click on either leaves the module open.
    await stage.click({ position: { x: 40, y: 40 } });
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Journal' }).click();
    await expect(module).toBeVisible();
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).click();
    await expect(module).toBeVisible();
    // Escape in the module closes it and puts focus back where the shortcut found it.
    await find.focus();
    await page.keyboard.press('Escape');
    await expect(module).toBeHidden();
    await expect(page.getByRole('tab', { name: 'Party' })).toBeFocused();
  });

  await test.step('the splitter has the separator role and moves with the keyboard', async () => {
    await openWithShortcut(page, module);
    await expect(bar).toHaveAttribute('aria-orientation', 'vertical');
    await expect(bar).toHaveAttribute('aria-valuemin', String(PANE.min));
    await expect(bar).toHaveAttribute('aria-valuemax', String(PANE.covered));
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.default));
    await bar.focus();
    await page.keyboard.press('ArrowRight');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.default + 16));
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.default + 16 - 64));
    await page.keyboard.press('Home');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.min));
    expect(await width(module)).toBe(PANE.min);
    // The widest pane that leaves the map its minimum is 338 px less than the whole width.
    for (let press = 0; press < 4; press += 1) await page.keyboard.press('Shift+ArrowRight');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.covered - 338));
    expect(await width(stage)).toBe(338);
    // The next press covers the map, and the next one beside it uncovers it at the same width.
    await page.keyboard.press('ArrowRight');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.covered));
    await expect(bar).toHaveAttribute('aria-valuetext', 'Map covered');
    await expect(stage).toBeHidden();
    await expect(module.getByRole('button', { name: 'Show map' })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.covered - 338));
    await expect(stage).toBeVisible();
    await page.keyboard.press('End');
    await expect(bar).toHaveAttribute('aria-valuetext', 'Map covered');
    // The contents sit beside the page while the pane is this wide.
    await expect(module.getByRole('navigation', { name: 'Contents' })).toBeVisible();
    await expect(module.getByRole('button', { name: 'Contents' })).toHaveCount(0);
  });

  await test.step('Show map uncovers the map at the width the referee left, and focus goes to the splitter', async () => {
    await module.getByRole('button', { name: 'Show map' }).click();
    await expect(stage).toBeVisible();
    await expect(bar).toBeFocused();
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.covered - 338));
    await expect(module.getByRole('button', { name: 'Show map' })).toHaveCount(0);
  });

  await test.step('the width is kept across a reload, and a covered map stays covered', async () => {
    await bar.focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.min + 64));
    await page.reload();
    await openTable(page, path);
    await openWithShortcut(page, module);
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.min + 64));
    await bar.focus();
    await page.keyboard.press('End');
    await page.reload();
    await openTable(page, path);
    await page.getByRole('tab', { name: 'Party' }).focus();
    await openWithShortcut(page, module);
    await expect(bar).toHaveAttribute('aria-valuetext', 'Map covered');
    await expect(stage).toBeHidden();
    // Closing the module shows the map, and the module opens covering it again. The close button returns focus to
    // the dock tab that had it when the shortcut opened the module, as Escape does.
    await page.getByRole('button', { name: 'Close the adventure module' }).click();
    await expect(module).toBeHidden();
    await expect(stage).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Party' })).toBeFocused();
    await openWithShortcut(page, module);
    await expect(stage).toBeHidden();
    await module.getByRole('button', { name: 'Show map' }).click();
    await bar.focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await expect(bar).toHaveAttribute('aria-valuenow', String(PANE.min + 16 + 64));
    // Enter on the splitter closes the module.
    await page.keyboard.press('Enter');
    await expect(module).toBeHidden();
  });

  await test.step('the status strip button opens it, and Escape returns focus to the button', async () => {
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Referee' }).click();
    const button = page.getByRole('button', { name: 'Adventure module', exact: true });
    await button.click();
    await expect(module).toBeVisible();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(find).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(module).toBeHidden();
    await expect(button).toBeFocused();
  });

  await test.step('a window narrower than 1280 px shows the drawer, and a click outside closes it', async () => {
    await page.setViewportSize({ width: 1279, height: 900 });
    await openWithShortcut(page, drawer(page));
    await expect(pane(page)).toHaveCount(0);
    await expect(splitter(page)).toHaveCount(0);
    await expect(find.or(drawer(page).getByRole('combobox'))).toBeFocused();
    await page.mouse.click(10, 500);
    await expect(drawer(page)).toBeHidden();
  });

  await test.step('at 1280 px the pane keeps the map at 338 px', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWithShortcut(page, module);
    // The pane keeps the width the referee chose, and the map gets the rest, which is at least 338 px.
    const room = 1280 - 52 - 52 - 380 - 2;
    expect(await width(module)).toBe(PANE.min + 16 + 64);
    expect(await width(stage)).toBe(room - (PANE.min + 16 + 64));
    expect(await width(stage)).toBeGreaterThanOrEqual(338);
    await expect(bar).toHaveAttribute('aria-valuemax', String(room));
    // The map's controls, the scene panel, and the map bar still fit: nothing on the page scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await test.step('crossing 1280 px with focus in the module keeps the page, the query, and focus', async () => {
    await openWithShortcut(page, module);
    await chooseFromContents(module, 'Hollin Ferry');
    await find.fill('ferry');
    await expect(find).toBeFocused();
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(drawer(page)).toBeVisible();
    await expect(pane(page)).toHaveCount(0);
    const inDrawer = drawer(page).getByRole('combobox', { name: 'Find in the adventure module' });
    await expect(inDrawer).toHaveValue('ferry');
    await expect(inDrawer).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(module).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
    await expect(find).toHaveValue('ferry');
    await expect(find).toBeFocused();
    // With focus outside the module, crossing closes it, and it opens again where the referee left it.
    await find.fill('');
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Party' }).focus();
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(drawer(page)).toHaveCount(0);
    await expect(pane(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWithShortcut(page, module);
    await expect(title).toHaveText('Hollin Ferry');
  });

  await test.step('a player has no pane and no splitter', async () => {
    await openTable(sam.page, path);
    await expect(sam.page.getByRole('separator', { name: 'Resize the adventure module' })).toHaveCount(0);
    await expect(pane(sam.page)).toHaveCount(0);
  });
});

test('in the lobby at 1280 px the module is a pane that keeps the adventure card near the top', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth', { pageCollapsed: true });
  const { path } = await setupTable({ referee: ruth, start: false });
  const { page } = ruth;
  await page.setViewportSize({ width: 1280, height: 900 });
  await openTable(page, path);
  const module = pane(page);
  const bar = splitter(page);
  const card = page.getByRole('button', { name: 'Read The Drowned Bell' });
  const other = page.getByRole('button', { name: 'Read The Toll at Crookback Bridge' });
  const lobbyBox = async (locator: Locator) =>
    (await locator.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };

  await test.step('the card button opens the pane and shows it pressed, and pressing it again closes the pane', async () => {
    await expect(card).toHaveAttribute('aria-pressed', 'false');
    await card.click();
    await expect(module).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
    await expect(card).toHaveAttribute('aria-pressed', 'true');
    await expect(bar).toHaveAttribute('aria-valuenow', '520');
    // A click outside leaves the pane open.
    await page.getByRole('heading', { name: 'Test table' }).click();
    await expect(module).toBeVisible();
    await card.click();
    await expect(module).toBeHidden();
    await expect(card).toHaveAttribute('aria-pressed', 'false');
    // The close button returns focus to the card's button, as Escape does.
    await card.click();
    await expect(module).toBeVisible();
    await module.getByRole('button', { name: 'Close the adventure module' }).click();
    await expect(module).toBeHidden();
    await expect(card).toBeFocused();
  });

  await test.step('with the pane open the lobby is one column in the two-column order', async () => {
    await card.click();
    await expect(module).toBeVisible();
    const start = page.getByRole('button', { name: 'Start game' });
    // The party and the adventures come first, ahead of the start button, and the lobby sits beside the pane.
    expect((await lobbyBox(card)).y).toBeLessThan((await lobbyBox(start)).y);
    expect((await lobbyBox(card)).x).toBeGreaterThan(520);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  await test.step('another card switches the pane to its adventure', async () => {
    await other.click();
    await expect(other).toHaveAttribute('aria-pressed', 'true');
    await expect(card).toHaveAttribute('aria-pressed', 'false');
    await expect(module.locator('[data-page-title]')).toHaveText('The Toll at Crookback Bridge');
  });

  await test.step('the splitter covers the lobby, reads "Lobby covered", and "Show lobby" brings it back', async () => {
    await bar.focus();
    await page.keyboard.press('End');
    await expect(bar).toHaveAttribute('aria-valuetext', 'Lobby covered');
    await expect(bar).toHaveAttribute('aria-valuenow', String(1280 - 1));
    await expect(module.getByRole('button', { name: 'Show lobby' })).toBeVisible();
    await module.getByRole('button', { name: 'Show lobby' }).click();
    await expect(bar).toBeFocused();
    await expect(bar).not.toHaveAttribute('aria-valuetext', 'Lobby covered');
    await expect(module.getByRole('button', { name: 'Show lobby' })).toHaveCount(0);
    // The lobby keeps its own width: the play screen's is untouched.
    expect(await page.evaluate(() => localStorage.getItem('bxvtt.preferences'))).toContain(
      'lobbyBookCovered',
    );
  });

  await test.step('there is no "Add to journal" in the lobby, and below 1280 px the module is a drawer', async () => {
    await expect(module.getByRole('button', { name: 'Add to journal' })).toHaveCount(0);
    // Focus in the module keeps it open across the breakpoint.
    await module.getByRole('combobox', { name: 'Find in the adventure module' }).focus();
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(pane(page)).toHaveCount(0);
    await expect(drawer(page)).toBeVisible();
  });
});

test('in play the hooks add to the journal, and the referee’s own acts on the map show the map', async ({
  crew,
}) => {
  test.slow();
  const ruth = await crew.person('Ruth', { pageCollapsed: true });
  const sam = await crew.person('Sam');
  const { table, path } = await setupTable({
    referee: ruth,
    players: [sam],
    party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
  });
  const { page } = ruth;
  await openTable(page, path);
  await expect(page.getByRole('tablist', { name: 'Table panels' })).toBeVisible({ timeout: 20_000 });
  const module = pane(page);
  const bar = splitter(page);
  const stage = page.getByRole('main');

  await test.step('a hook in the overview adds to the journal and then reads "In journal"', async () => {
    await openWithShortcut(page, module);
    const hooks = module.getByRole('region', { name: 'Hooks' });
    const second = hooks.getByRole('listitem').nth(1);
    await second.getByRole('button', { name: 'Add to journal' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a journal entry' });
    await dialog.getByRole('button', { name: 'Add to journal' }).click();
    await expect(dialog).toBeHidden();
    await expect(second.getByText('In journal')).toBeVisible();
    await expect(hooks.getByRole('button', { name: 'Add to journal' })).toHaveCount(2);
    await expect(module).toBeVisible();
  });

  await test.step('arrivals are announced while the module covers the map', async () => {
    await bar.focus();
    await page.keyboard.press('End');
    await expect(stage).toBeHidden();
    await enterDungeon(ruth.client, table.id, 'priory');
    const announcer = page.locator('[data-stage-announcer] [aria-live="polite"]');
    await expect(announcer.filter({ hasText: /\S/ }).first()).toBeAttached({ timeout: 20_000 });
  });

  await test.step('choosing a map tool on the rail shows the map', async () => {
    await expect(stage).toBeHidden();
    await page.getByRole('toolbar', { name: 'Map tools' }).getByRole('button', { name: 'Measure' }).click();
    await expect(stage).toBeVisible();
    await expect(module).toBeVisible();
    await expect(bar).not.toHaveAttribute('aria-valuetext', 'Map covered');
  });

  await test.step('"Center map on party" shows the map too', async () => {
    await bar.focus();
    await page.keyboard.press('End');
    await expect(stage).toBeHidden();
    await page.getByRole('tablist', { name: 'Table panels' }).getByRole('tab', { name: 'Referee' }).click();
    await page.getByRole('button', { name: 'Center map on party' }).click();
    await expect(stage).toBeVisible();
  });
});

test('with the module closed the lobby lays out its columns by the window, as it did before the pane', async ({
  crew,
}) => {
  const ruth = await crew.person('Ruth', { pageCollapsed: true });
  const { path } = await setupTable({ referee: ruth, start: false });
  const { page } = ruth;
  await openTable(page, path);
  /** The lobby's column tracks, such as ['668px', '380px']. */
  const tracks = () =>
    page.evaluate(() => {
      const columns = document.querySelector('[class*="_columns_"]');
      if (columns === null) return [];
      return getComputedStyle(columns).gridTemplateColumns.split(' ');
    });
  // The window's width, less the 15 px scrollbar where the page scrolls, picks the same column layout as the
  // media queries did: two columns with a 380 px side column above 1100 px, a 320 px side column from 861 px, and one
  // column below.
  for (const [width, side] of [
    [1440, '380px'],
    [1280, '380px'],
    [1024, '320px'],
    [900, '320px'],
    [768, null],
    [390, null],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(
        async () => {
          const found = await tracks();
          return found.length === 2 ? found[1] : found.length === 1 ? null : 'unexpected';
        },
        { message: `the lobby's side column at ${width} px` },
      )
      .toBe(side);
  }
});
