/**
 * The map of the country on a phone, where what opens from a hex has little room. The party sets out through the API, so
 * the test needs nothing but the map.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openGame, startGameWithNoReferee } from './support/game';
import { send } from './support/table';

test("a hex's details open whole on a phone, with their button in reach", async ({ crew }) => {
  const wren = await crew.person('Wren', { viewport: { width: 390, height: 844 } });
  const marsh = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
  ) as AdventureDocument;
  const { adventure } = await wren.client.addPlayableAdventure(marsh);
  const { tableId } = await startGameWithNoReferee({ starter: wren, adventure: adventure.id, seed: 7 });
  await send(wren.client, tableId, { command_type: 'set_out' });
  await openGame(wren.page, tableId);
  const { page } = wren;
  const map = page.getByRole('application', { name: /^Map of / });
  await map.focus();
  await expect(page.getByRole('img', { name: 'The party' })).toBeAttached();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Inspect' }).click();
  const details = page.getByRole('dialog', { name: 'Hex 0404 · Open country' });
  const close = details.getByRole('button', { name: 'Close' });
  await expect(details.getByText('The Long Hall')).toBeVisible();
  for (const part of [details, details.getByText('The Long Hall'), close]) {
    await expect
      .poll(async () => {
        const box = await part.boundingBox();
        return (
          box !== null && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844
        );
      })
      .toBe(true);
  }
  await close.click();
  await expect(details).toHaveCount(0);
  await expect(map).toBeFocused();
});
