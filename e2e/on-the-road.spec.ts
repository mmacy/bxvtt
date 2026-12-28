/**
 * An adventure with a map of the wilderness, which bxvtt has no travel screens for. The page of a player and the page of
 * a referee stay whole as the party sets out, travels, meets monsters, fights, and leaves the adventure. The crew's
 * fixture fails a test whose page logs an error.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import { boardOf } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, readFeedLines, expectNoRawText, test } from './support/fixtures';
import { openTable, send, setupTable } from './support/table';

test('the page stays whole while the party travels, fights in the wilderness, and leaves the adventure', async ({
  crew,
}, testInfo) => {
  const ruth = await crew.person('Ruth');
  const sam = await crew.person('Sam');
  const { path, table } = await setupTable({
    name: 'Across the marsh',
    referee: ruth,
    players: [sam],
    party: [
      { owner: sam, name: 'Flarg', classId: 'fighter' },
      { owner: sam, name: 'Clarence', classId: 'cleric' },
    ],
    settings: { ruleset: { combat_mode: 'tactical', individual_initiative: true } },
    start: false,
  });
  const marsh = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/marsh.adventure.json'), 'utf8'),
  ) as AdventureDocument;
  const { id } = await ruth.client.uploadAdventure(table.id, marsh);
  await ruth.client.startGame(table.id, { adventure_id: id, seed: 11 });
  const pages = [sam.page, ruth.page];
  for (const page of pages) await openTable(page, path);
  const shot = async (name: string) => {
    for (const [index, page] of pages.entries())
      await page.screenshot({
        path: testInfo.outputPath(`${name}-${index === 0 ? 'player' : 'referee'}.png`),
      });
  };

  await send(sam.client, table.id, { command_type: 'set_out' });
  await send(sam.client, table.id, { command_type: 'travel', direction: 'north' });
  for (const page of pages) await expect(page.getByRole('main').getByText('Wilderness')).toBeVisible();
  await shot('road');

  await send(ruth.client, table.id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 3,
    distance_feet: 200,
  });
  for (const page of pages) await expect(page.getByRole('region', { name: 'Encounter' })).toBeVisible();
  await shot('encounter');
  await send(sam.client, table.id, { command_type: 'engage_battle' });
  await expect(sam.page.getByRole('region', { name: /^Battle, round/ })).toBeVisible();
  await shot('battle');
  await send(ruth.client, table.id, {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 60,
  });
  for (const page of pages) await expect(boardOf(page)).toBeVisible();
  await shot('grid');

  await send(ruth.client, table.id, { command_type: 'end_encounter', outcome: 'departed' });
  await send(ruth.client, table.id, {
    command_type: 'place_party',
    location: { kind: 'town', town_id: 'alder' },
    ends_expedition: true,
  });
  await expect(sam.page.getByRole('heading', { name: 'Alder' })).toBeVisible();
  await shot('town');
  await send(sam.client, table.id, { command_type: 'leave_adventure' });
  for (const page of pages)
    await expect(page.getByRole('heading', { name: 'The party has left the adventure' })).toBeVisible();
  await shot('left');
  expectNoRawText(await readFeedLines(sam.page), "Sam's story");
});
