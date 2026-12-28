import { expect, type Page } from '@playwright/test';
import { partyActions, restCard } from './map';

const hex = (page: Page) => page.locator('[data-hex-block]');

async function march(page: Page, direction: string, destination: string) {
  const actions = partyActions(page);
  await actions.getByRole('button', { name: /^Direction/ }).click();
  await page.getByRole('menuitem', { name: direction, exact: true }).click();
  await expect(page.locator('[data-march-line]')).toContainText('along the Kingsway');
  await actions.getByRole('button', { name: 'March', exact: true }).click();
  await expect(hex(page)).toContainText(destination);
}

/** Follow the road until the bandits and wolves attack. */
export async function marchToGibbet(page: Page) {
  await expect(page.getByRole('heading', { name: 'Health and supplies' })).toBeVisible();
  await partyActions(page).getByRole('button', { name: 'Set out' }).click();
  const confirm = page.getByRole('dialog', { name: 'Set out?' });
  await expect(confirm).not.toContainText(/dungeon/i);
  await confirm.getByRole('button', { name: 'Set out' }).click();
  await expect(hex(page)).toContainText('Wethercote');
  await march(page, 'Southeast', '0203');
  await march(page, 'Northeast', '0303');
  await march(page, 'Southeast', '0403');
}

async function camp(page: Page) {
  await partyActions(page).getByRole('button', { name: 'Rest' }).click();
  await restCard(page)
    .getByRole('radio', { name: /^Night/ })
    .click();
  await restCard(page).getByRole('button', { name: 'Rest', exact: true }).click();
  await expect(restCard(page)).toHaveCount(0);
}

/** Camp at the Gibbet. The entrance appears when the party reaches the bridge. */
export async function marchToBridge(page: Page) {
  const summary = page.getByRole('region', { name: 'The party escapes' });
  await summary.getByRole('button', { name: 'Close' }).click();
  await camp(page);
  await march(page, 'Northeast', '0503');
  await expect(hex(page).getByRole('heading', { name: 'Crookback Bridge' })).toBeVisible();
  await hex(page).getByRole('button', { name: 'Enter Crookback Bridge' }).click();
}

/** Walk the same road home. Arriving on the hex leaves the adventure open until the party enters town. */
export async function marchHome(page: Page) {
  await march(page, 'Southwest', '0403');
  await march(page, 'Northwest', '0303');
  await camp(page);
  await march(page, 'Southwest', '0203');
  await march(page, 'Northwest', 'Wethercote');
  await hex(page).getByRole('button', { name: 'Enter town' }).click();
}
