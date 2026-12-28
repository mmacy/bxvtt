/**
 * An adventure's size, credit, and licence on its card, its page, and the invite page, for the server's own adventure, for one
 * whose author wrote as much as a file can hold, and for one whose author wrote none of it.
 */
import type { Page } from '@playwright/test';
import { describeViolations, seriousViolations } from './support/a11y';
import { adventureFile } from './support/adventure';
import { expect, test } from './support/fixtures';

const BELL = 'The Drowned Bell';
const KINGSWAY_CREDIT =
  'Produced by Slophaus Games, with the assistance of AI: Claude Fable 5.2, Claude Opus 5.6, and Astra 6.3.';
const BELL_CREDIT =
  'Produced by Slophaus Games, with the assistance of AI: Claude Fable 5.2 and Claude Opus 5.6.';
const PHONE = { width: 390, height: 844 };

/** The card of an adventure on the home page. */
const card = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) });
const about = (page: Page) => page.getByRole('region', { name: 'About' });
const sizeLine = (page: Page) => page.getByText(/^A (small|medium|large) adventure$/);

/** Fails when the page scrolls sideways. */
async function expectNoOverflow(page: Page): Promise<void> {
  const { width, view } = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    view: document.documentElement.clientWidth,
  }));
  expect(width).toBeLessThanOrEqual(view);
}

for (const [where, viewport] of [
  ['a desktop', undefined],
  ['a phone', PHONE],
] as const) {
  test(`a sample adventure states its size and credit on ${where}`, async ({ crew }, testInfo) => {
    const ana = await crew.person('Ana');
    const visitor = await crew.person('Visitor', { signedIn: false, viewport });
    const { page } = visitor;

    await page.goto('/');
    for (const title of ['The Second Ram', 'The Toll at Crookback Bridge']) {
      await expect(card(page, title).getByText(KINGSWAY_CREDIT, { exact: true })).toBeVisible();
    }
    const bell = card(page, BELL);
    const credit = bell.getByText(BELL_CREDIT, { exact: true });
    await expect(credit).toBeVisible();
    await expect(bell.getByText('A medium adventure', { exact: true })).toBeVisible();
    // The card shows all of the credit, with none of it cut off.
    expect(await credit.evaluate((text) => text.scrollHeight <= text.clientHeight)).toBe(true);

    await page.getByRole('link', { name: BELL, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: BELL })).toBeVisible();
    await expect(page.getByText(BELL_CREDIT, { exact: true })).toHaveCount(1);
    await expect(page.getByText('A medium adventure', { exact: true })).toHaveCount(1);
    await expect(about(page).getByRole('term')).toHaveText(['Version']);
    await expect(about(page).getByRole('definition')).toHaveText(['1.0']);
    await expect(page.getByText(/written by/i)).toHaveCount(0);
    await expectNoOverflow(page);
    // At the end of the page the licence link is clear of the buttons, which a phone keeps at the bottom of the screen.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const licence = page.getByRole('link', { name: /Open Game License/ });
    await expect(licence).toBeInViewport({ ratio: 1 });
    // A click that lands on something else over the link fails.
    await licence.click({ trial: true });
    expect(describeViolations(await seriousViolations(page, testInfo, `credit-${where}`))).toEqual([]);

    const game = await ana.client.createTable({
      kind: 'no_referee',
      adventure_id: 'sample:the-drowned-bell',
    });
    await page.goto(`/join/${game.invite_code}`);
    await expect(page.getByText(BELL_CREDIT, { exact: true })).toHaveCount(1);
    await expect(page.getByText('A medium adventure', { exact: true })).toHaveCount(1);
    await expect(about(page).getByRole('term')).toHaveText(['Version']);
    await expect(page.getByText(/written by/i)).toHaveCount(0);
    await expectNoOverflow(page);
  });
}

test('an adventure with no credit shows its size and nothing in place of the rest', async ({ crew }) => {
  const ana = await crew.person('Ana');
  const visitor = await crew.person('Visitor', { signedIn: false });
  const name = 'The Lantern in the Reeds';
  const { adventure } = await ana.client.addPlayableAdventure(JSON.parse(adventureFile({ name })));

  await ana.page.goto('/');
  await expect(card(ana.page, name).getByText('A small adventure', { exact: true })).toBeVisible();
  await expect(card(ana.page, name).getByRole('paragraph')).toHaveCount(3);
  await ana.page.goto(`/adventures/${encodeURIComponent(adventure.id)}`);
  await expect(sizeLine(ana.page)).toHaveText('A small adventure');
  await expect(about(ana.page)).toHaveCount(0);

  const game = await ana.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
  await visitor.page.goto(`/join/${game.invite_code}`);
  await expect(sizeLine(visitor.page)).toHaveText('A small adventure');
  await expect(about(visitor.page)).toHaveCount(0);
  await expect(visitor.page.getByRole('heading', { name: 'About' })).toHaveCount(0);
});

test('a long credit and a long licence stay inside a phone', async ({ crew }) => {
  const ana = await crew.person('Ana', { viewport: PHONE });
  const visitor = await crew.person('Visitor', { signedIn: false, viewport: PHONE });
  const name = 'A Long Account of the Reeds';
  const author = `Produced by ${'the eel catchers of Sallow End and '.repeat(12)}${'x'.repeat(60)}`;
  const license_notice = `Keep this notice.\n\n${'y'.repeat(300)}\n${'Copy the rest as you like. '.repeat(400)}`;
  const { adventure } = await ana.client.addPlayableAdventure(
    JSON.parse(adventureFile({ name, author, license_notice, based_on: 'z'.repeat(500) })),
  );

  await ana.page.goto('/');
  const box = await card(ana.page, name).boundingBox();
  expect(box?.width).toBeLessThanOrEqual(PHONE.width);
  expect(box?.height).toBeLessThan(PHONE.height / 2);
  await expectNoOverflow(ana.page);
  await card(ana.page, name).scrollIntoViewIfNeeded();
  await ana.page.goto(`/adventures/${encodeURIComponent(adventure.id)}`);
  await expect(about(ana.page).getByRole('term')).toHaveText(['Based on', 'Licence']);
  await expectNoOverflow(ana.page);

  const game = await ana.client.createTable({ kind: 'no_referee', adventure_id: adventure.id });
  await visitor.page.goto(`/join/${game.invite_code}`);
  await expect(about(visitor.page).getByText(/^Keep this notice\./)).toBeVisible();
  await expectNoOverflow(visitor.page);
  // The way into the game comes before the licence, however long the licence is.
  const join = await visitor.page.getByRole('button', { name: 'Join', exact: true }).boundingBox();
  const licence = await about(visitor.page).boundingBox();
  expect(join?.y ?? Infinity).toBeLessThan(licence?.y ?? 0);
});
