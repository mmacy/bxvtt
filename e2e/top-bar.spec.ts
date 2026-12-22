/**
 * The play screen's top bar on a phone: with four people at the table, every control stays inside the bar and clear of
 * the others, so a tap reaches it.
 */
import type { Page } from '@playwright/test';
import { SCREENS_DIR } from './support/env';
import { expect, test } from './support/fixtures';
import { openTable, send, setupTable } from './support/table';

const PHONES = [390, 360] as const;

/** The controls of the top bar, left to right, each of which starts after the one before it ends. */
async function expectClear(page: Page, names: RegExp[]) {
  let edge = 0;
  for (const name of names) {
    const control = page.getByRole(name.source.includes('lens') ? 'switch' : 'button', { name });
    const box = await control.boundingBox();
    if (box === null) throw new Error(`${name.source} isn't on screen.`);
    expect(box.x, `${name.source} starts after the control before it`).toBeGreaterThanOrEqual(edge);
    edge = box.x + box.width;
  }
  expect(edge).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
}

for (const width of PHONES) {
  test(`at ${width} px, a tap opens the table menu with four people at the table`, async ({ crew }) => {
    const ruth = await crew.person('Ruth', { viewport: { width, height: 844 } });
    const sam = await crew.person('Sam', { viewport: { width, height: 844 } });
    const theo = await crew.person('Theo');
    const mo = await crew.person('Mo');
    const setup = await setupTable({
      referee: ruth,
      players: [sam, theo, mo],
      party: [{ owner: sam, name: 'Wren', classId: 'fighter' }],
    });
    // Two digits make the clock as wide as most games ever show it.
    await send(ruth.client, setup.table.id, { command_type: 'advance_time', unit: 'day', n: 11 });
    for (const { page } of [ruth, sam]) await openTable(page, setup.path);

    await expect(ruth.page.getByRole('switch', { name: 'Referee lens' })).toBeVisible();
    await expect(ruth.page.getByRole('group', { name: '4 at the table' })).toBeVisible();
    await ruth.page.screenshot({ path: `${SCREENS_DIR}/top-bar-referee-${width}.png` });
    await expectClear(ruth.page, [/^Referee lens$/, /^Table menu$/, /table panels$/]);
    await expectClear(sam.page, [/^Table menu$/, /table panels$/]);
    for (const { page } of [ruth, sam]) {
      await page.getByRole('button', { name: 'Table menu' }).click();
      await expect(page.getByRole('menu')).toBeVisible();
    }
  });
}
