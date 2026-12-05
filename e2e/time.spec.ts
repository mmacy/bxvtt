/**
 * Time of day: the top bar's clock reads the calendar day and the time of day with a sun or a moon, the town's sky
 * follows day and night, and a level open to the sky is lit by day and dark by night. A night's rest is 48 turns, so
 * a game on The Drowned Bell, which starts at osrlib's 08:00, reads 16:00 after one and midnight after two.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { dungeonMap } from './support/map';
import { openFromTableMenu } from './support/referee';
import { enterDungeon, openTable, send, setupTable } from './support/table';

/** The Drowned Bell with its first level open to the sky, a start at 17:00, and dusk at 18:00. */
function bellUnderTheSky(): AdventureDocument {
  const document = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'adventures/the-drowned-bell.json'), 'utf8'),
  ) as {
    payload: {
      name: string;
      start_hour?: number;
      dusk_hour?: number;
      dungeons: Array<{ levels: Array<{ number: number; light?: string }> }>;
    };
  };
  const level = document.payload.dungeons[0]?.levels.find((entry) => entry.number === 1);
  if (!level) throw new Error('The Drowned Bell lost its first level.');
  level.light = 'open_sky';
  document.payload.name = 'The Drowned Bell, under the open sky';
  document.payload.start_hour = 17;
  document.payload.dusk_hour = 18;
  return document as unknown as AdventureDocument;
}

/** The top bar. */
function topBar(page: Page) {
  return page.getByRole('banner');
}

test.describe('time of day', () => {
  test('the clock reads the time of day, and the feed, the saves, and the town agree with it', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      name: 'Bells',
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    await openTable(sam.page, setup.path);
    const bar = topBar(sam.page);
    await expect(bar.getByText('Day 1, 08:00')).toBeVisible();
    await expect(bar.getByRole('img', { name: 'Day' })).toBeVisible();
    // The town's sky is drawn by day. The scene is decoration with no accessible name, so the test reads its state.
    await expect(sam.page.locator('svg[data-daytime="day"]')).toHaveCount(1);

    await send(sam.client, setup.table.id, { command_type: 'rest', kind: 'night' });
    await expect(bar.getByText('Day 1, 16:00')).toBeVisible();
    await expect(bar.getByRole('img', { name: 'Day' })).toBeVisible();

    // The feed's time on the rest line and the saves dialog's time read the same as the clock.
    await sam.page.getByRole('tab', { name: /^Feed/ }).click();
    await expect(
      sam.page.getByRole('region', { name: 'Feed entries' }).getByText('Day 1, 16:00').last(),
    ).toBeVisible();
    await sam.client.createSave(setup.table.id, 'After the first night');
    const saves = await openFromTableMenu(sam.page, 'Saves');
    await expect(saves.getByText('Day 1, 16:00')).toBeVisible();
    await sam.page.keyboard.press('Escape');

    await send(sam.client, setup.table.id, { command_type: 'rest', kind: 'night' });
    await expect(bar.getByText('Day 2, 00:00')).toBeVisible();
    await expect(bar.getByRole('img', { name: 'Night' })).toBeVisible();
    await expect(sam.page.locator('svg[data-daytime="night"]')).toHaveCount(1);

    // On a phone the clock keeps its moon, the one sign of day and night there.
    await sam.page.setViewportSize({ width: 390, height: 844 });
    await expect(bar.getByText('Day 2, 00:00')).toBeVisible();
    await expect(bar.getByRole('img', { name: 'Night' })).toBeVisible();
  });

  test('a level open to the sky is lit by day, and dusk brings back the dark', async ({ crew }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      name: 'Open sky',
      referee: ruth,
      players: [sam],
      // Flarg carries a torch but no tinder box, so nothing burns and nothing can be lit.
      party: [
        { owner: sam, name: 'Flarg', classId: 'fighter' },
        { owner: sam, name: 'Tinks', classId: 'thief' },
      ],
      start: false,
    });
    const listing = await ruth.client.uploadAdventure(setup.table.id, bellUnderTheSky());
    await ruth.client.startGame(setup.table.id, { adventure_id: listing.id, seed: 1981 });
    await enterDungeon(sam.client, setup.table.id, 'priory');
    await openTable(sam.page, setup.path);
    await expect(dungeonMap(sam.page)).toBeVisible();

    const bar = topBar(sam.page);
    await expect(bar.getByText(/^Day 1, 17:/)).toBeVisible();
    await expect(sam.page.getByRole('img', { name: 'Open sky, day' })).toBeVisible();
    // Daylight lights the way, so nothing warns of no light although no torch burns.
    await expect(sam.page.getByText('No light')).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: /^Light:/ })).toHaveCount(0);

    await send(ruth.client, setup.table.id, { command_type: 'advance_time', n: 6, unit: 'turn' });
    await sam.page.getByRole('tab', { name: /^Feed/ }).click();
    await expect(
      sam.page.getByRole('region', { name: 'Feed entries' }).getByText('Dusk falls, and the daylight fades.'),
    ).toBeVisible();
    await expect(sam.page.getByRole('img', { name: 'Open sky, night' })).toBeVisible();
    await expect(bar.getByRole('img', { name: 'Night' })).toBeVisible();
    await expect(bar.getByText('No light')).toBeVisible();

    await sam.page.setViewportSize({ width: 390, height: 844 });
    await expect(bar.getByRole('img', { name: 'Night' })).toBeVisible();
  });
});
