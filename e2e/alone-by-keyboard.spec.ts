/**
 * A person alone who plays with the keyboard: from the first page to the first room, the four arrow keys after an act, and
 * the focus of the dialogs on the way.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/fixtures';
import { gameInThePriory, openGame } from './support/game';
import { partyActions, restCard } from './support/map';

const map = (page: Page) => page.getByRole('application', { name: /^Dungeon map/ });

/** Presses keys and counts them. */
class Keys {
  count = 0;
  constructor(private readonly page: Page) {}
  async press(key: string): Promise<void> {
    this.count += 1;
    await this.page.keyboard.press(key);
  }
  /** Presses Tab until a control has focus. */
  async tabTo(control: Locator): Promise<void> {
    for (let tries = 0; tries < 60; tries += 1) {
      if (await control.evaluate((element) => element === document.activeElement)) return;
      await this.press('Tab');
    }
    throw new Error('Sixty presses of Tab never reached the control.');
  }
}

test('a new visitor reaches the first room with few keys', async ({ crew }, testInfo) => {
  const { page } = await crew.person('Visitor', { signedIn: false });
  await page.goto('/');
  const keys = new Keys(page);
  const adventure = page.getByRole('link', { name: 'The Drowned Bell' });
  await expect(adventure).toBeVisible();
  await keys.tabTo(adventure);
  await keys.press('Enter');
  const play = page.getByRole('button', { name: 'Play' });
  await expect(play).toBeVisible();
  await keys.tabTo(play);
  await keys.press('Enter');
  const roll = page.getByRole('button', { name: 'Roll a party' });
  await expect(roll).toBeVisible();
  await keys.tabTo(roll);
  await keys.press('Enter');
  const begin = page.getByRole('button', { name: 'Begin the adventure' });
  await expect(begin).toBeFocused({ timeout: 30_000 });
  await keys.press('Enter');
  await expect(page.getByRole('heading', { name: 'Hollin Ferry' }).first()).toBeVisible({ timeout: 30_000 });
  const toTown = keys.count;
  await keys.press('g');
  const dialog = page.getByRole('dialog', { name: /^Set out/ });
  await expect(dialog.getByRole('button', { name: 'Set out' })).toBeFocused();
  await keys.press('Enter');
  await expect(map(page)).toBeVisible({ timeout: 30_000 });
  const toRoom = keys.count;
  testInfo.annotations.push({ type: 'keys', description: `${toTown} to the town, ${toRoom} to the room` });
  console.log(`Keys: ${toTown} to the town, ${toRoom} to the first room`);
  expect(toTown).toBeLessThanOrEqual(17);
  expect(toRoom).toBe(toTown + 2);
});

test('the arrow keys move the party after an act from the bar', async ({ crew }) => {
  const wren = await crew.person('Wren');
  const { page, client } = wren;
  const { tableId } = await gameInThePriory({ starter: wren });
  await openGame(page, tableId);
  const at = async () => (await client.getGame(tableId)).view.location.position;
  const start = await at();
  await page.keyboard.press('z');
  await expect(restCard(page).getByRole('button', { name: 'Rest' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(restCard(page)).toHaveCount(0);
  await expect(map(page)).toBeFocused();
  // The ring shows for a key, and a click takes it away.
  const ring = () => map(page).evaluate((canvas) => getComputedStyle(canvas).outlineStyle);
  expect(await ring()).toBe('solid');
  await map(page).click({ position: { x: 4, y: 4 } });
  await expect.poll(ring).toBe('none');
  await page.keyboard.press('ArrowUp');
  await expect.poll(at).not.toEqual(start);
  // The down arrow turns the party around, and the up arrow then takes it back.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect.poll(at).toEqual(start);
  // Escape leaves the bar without an act.
  const rest = partyActions(page).getByRole('button', { name: 'Rest' });
  await rest.focus();
  await page.keyboard.press('Escape');
  await expect(map(page)).toBeFocused();
});
