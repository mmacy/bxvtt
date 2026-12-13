/**
 * Features the players work, from osrlib 2.29.0, in The Sluice House (`apps/server/test/fixtures`): a lever whose
 * trigger changes the text of the room and of the lever, and a winch behind a gate that wants the miller's seal. The
 * player works both from the scene panel, and the feed heads each act with the author's label.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import { REPO_ROOT, SCREENS_DIR } from './support/env';
import { expect, readFeedLines, test } from './support/fixtures';
import { dungeonMap, openScene, scenePanel } from './support/map';
import { enterDungeon, openTable, send, setupTable } from './support/table';

function sluiceHouse(): AdventureDocument {
  return JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'apps/server/test/fixtures/sluice-house.adventure.json'), 'utf8'),
  ) as AdventureDocument;
}

test.describe('features the party works', () => {
  test('a player pulls a lever and the room reads differently, and a gate refuses with its text', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      name: 'Sluice',
      referee: ruth,
      players: [sam],
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Tinks', classId: 'thief' },
      ],
      start: false,
    });
    const tableId = setup.table.id;
    const listing = await ruth.client.uploadAdventure(tableId, sluiceHouse());
    await ruth.client.startGame(tableId, { adventure_id: listing.id, seed: 233 });
    await enterDungeon(sam.client, tableId, 'sluice');
    await send(sam.client, tableId, { command_type: 'move_party', direction: 'east' });
    await openTable(sam.page, setup.path);
    await expect(dungeonMap(sam.page)).toBeVisible();

    await openScene(sam.page);
    const scene = scenePanel(sam.page);
    await expect(scene.getByText('The great wheel stands still, and the race is dry.')).toBeVisible();
    const lever = scene.getByRole('listitem').filter({ hasText: 'An iron lever' });
    const pull = lever.getByRole('button', { name: 'Pull the lever' });
    await expect(pull).toHaveAccessibleDescription(/An iron lever stands upright beside the sluice gate\./);
    // The winch's gate wants the seal, and its button says so in the author's words.
    const wind = scene.getByRole('button', { name: 'Wind the winch' });
    await expect(wind).toHaveAttribute('aria-disabled', 'true');
    await expect(wind).toHaveAccessibleDescription(
      /The winch is locked, and the lock wants the miller's seal\./,
    );
    // A feature the party can only look at has no button.
    const millstone = scene.getByRole('listitem').filter({ hasText: 'A cracked millstone' });
    await expect(millstone.getByRole('button')).toHaveCount(0);
    await sam.page.screenshot({ path: `${SCREENS_DIR}/features-lever.png` });

    await pull.click();
    // The trigger opened the sluice, and the latest view's text says so. No event reports the change.
    await expect(scene.getByText('Water roars down the race, and the great wheel turns.')).toBeVisible();
    await expect(lever).toContainText('An iron lever lies flat beside the open sluice gate.');
    await sam.page.getByRole('tab', { name: /^Feed/ }).click();
    const feed = sam.page.getByRole('region', { name: 'Feed entries' });
    await expect(feed.getByText('Pull the lever', { exact: true })).toBeVisible();
    // The heading names the act, so no line repeats it.
    const lines = await readFeedLines(sam.page);
    expect(lines.filter((line) => /pulls the lever|acts:/i.test(line))).toEqual([]);

    // Flarg takes the seal from the strongbox next door, and the party comes back to the winch.
    await send(sam.client, tableId, { command_type: 'move_party', direction: 'east' });
    const game = await sam.client.getGame(tableId);
    const box = game.view.explored[0]?.features.find((feature) => feature.kind === 'treasure_cache');
    if (box === undefined) throw new Error('The view lists no strongbox.');
    await send(sam.client, tableId, {
      command_type: 'take_treasure',
      feature_id: box.id,
      recipient_id: 'character-0001',
    });
    await send(sam.client, tableId, { command_type: 'move_party', direction: 'west' });
    await openScene(sam.page);
    await expect(wind).not.toHaveAttribute('aria-disabled', 'true');
    await wind.click();
    await sam.page.getByRole('tab', { name: /^Feed/ }).click();
    await expect(feed.getByText('Wind the winch', { exact: true })).toBeVisible();
    await expect(feed.getByText("Flarg parts with the miller's seal.")).toBeVisible();
    await expect(feed.getByText('The seal snaps off in the lock, and the winch turns.')).toBeVisible();
  });
});
