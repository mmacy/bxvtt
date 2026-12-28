/**
 * The map of the country on a phone, where what opens from a hex has little room, and the story is a drawer over the map. The
 * party moves through the API, so the tests need nothing but the map.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { openGame, startGameWithNoReferee } from './support/game';
import { openStory, openTable, send, setupTable, WITHOUT_A_MAP } from './support/table';

const readMarsh = () =>
  JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
  ) as AdventureDocument;

test("a hex's details open whole on a phone, with their button in reach", async ({ crew }) => {
  const wren = await crew.person('Wren', { viewport: { width: 390, height: 844 } });
  const { adventure } = await wren.client.addPlayableAdventure(readMarsh());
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

for (const drawer of ['open', 'closed'] as const)
  test(`a corrected map and the new hex are read out once, with the story's drawer ${drawer}`, async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam', { viewport: { width: 390, height: 844 } });
    const { path, table } = await setupTable({
      name: 'Across the marsh',
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
      settings: { ruleset: WITHOUT_A_MAP },
      start: false,
    });
    const { id } = await ruth.client.uploadAdventure(table.id, readMarsh());
    await ruth.client.startGame(table.id, { adventure_id: id, seed: 13 });
    const { page } = sam;
    await openTable(page, path);
    await send(sam.client, table.id, { command_type: 'set_out' });
    await send(sam.client, table.id, { command_type: 'travel', direction: 'north' });
    await expect(page.getByRole('application', { name: /^Map of / })).toBeVisible();
    if (drawer === 'open') await openStory(page);

    // Everything that a live region says from now on, as a screen reader gets it: each region's new text.
    const said = await page.evaluateHandle(() => {
      const heard: string[] = [];
      new MutationObserver((changes) => {
        const regions = new Set(
          changes.flatMap(({ target }) => {
            const element = target instanceof Element ? target : target.parentElement;
            return element?.closest('[aria-live="polite"], [role="status"], [role="alert"]') ?? [];
          }),
        );
        for (const region of regions) heard.push(region.textContent ?? '');
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
      return heard;
    });
    await send(ruth.client, table.id, {
      command_type: 'place_party',
      location: { kind: 'wilderness' },
      hex: '0503',
    });
    const ofTheHex = async () =>
      (await said.jsonValue()).filter((text) => /bearings|on the map|swamp/i.test(text));
    await expect.poll(async () => (await ofTheHex()).length).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    expect(await ofTheHex()).toEqual([
      'The party finds its bearings. Hex 0503 replaces hex 0403 on the map. Swamp.',
    ]);
  });
