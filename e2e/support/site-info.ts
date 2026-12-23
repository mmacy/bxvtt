import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { REPO_ROOT } from './env';

/** The version in the root `package.json`, which the client shows on every screen. */
const VERSION = (JSON.parse(readFileSync(`${REPO_ROOT}/package.json`, 'utf8')) as { version: string })
  .version;

/**
 * Checks that a screen shows the links to the documentation and the Open Game License, and the version of the
 * build, at the bottom left of the window, or of the page when the page scrolls. Both links open in a new tab and
 * have an accessible name.
 *
 * @param page - A page that shows any screen of the app.
 */
export async function expectSiteInfo(page: Page): Promise<void> {
  const link = page.getByRole('link', { name: /^Docs/ });
  await expect(link).toBeAttached();
  // A long page shows it at the foot of the page.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://mmacy.github.io/bxvtt/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAccessibleName(/\(opens in a new tab\)/);
  const license = page.getByRole('link', { name: /^(Open Game License|OGL\s*\(Open Game License\))/ });
  await expect(license).toBeVisible();
  await expect(license).toHaveAttribute('href', '/license');
  await expect(license).toHaveAttribute('target', '_blank');
  // The page shows `bxvtt 0.17.0` on one line, and the tool rail shows each name over its version. The last of
  // the versions, which sits lowest, is the one that must stay near the bottom of the window.
  const first = page
    .getByText(`bxvtt ${VERSION}`, { exact: true })
    .or(page.getByText(VERSION, { exact: true }));
  await expect(first.first()).toBeVisible();
  const version = page
    .locator('[aria-hidden="true"]')
    .filter({ hasText: /^(bxvtt|bxapi|osrlib)/ })
    .last();
  await expect(version).toBeVisible();
  // The same place on every screen: the bottom left corner of the window, or of what stands beside the page column.
  const column = page.getByRole('complementary', { name: 'Room and story' });
  const columnBox = (await column.count()) > 0 ? await column.boundingBox() : null;
  const left = columnBox === null ? 0 : columnBox.x + columnBox.width;
  const size = page.viewportSize();
  const box = await link.boundingBox();
  const versionBox = await version.boundingBox();
  if (size === null || box === null || versionBox === null) throw new Error('The link has no box.');
  expect(box.x - left, 'link distance from the left edge').toBeLessThan(60);
  expect(
    size.height - (versionBox.y + versionBox.height),
    'version distance from the bottom edge',
  ).toBeLessThan(40);
}
