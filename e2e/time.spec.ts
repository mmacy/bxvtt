/**
 * Time of day: the top bar's clock reads the calendar day and the time of day with a sun or a moon, the town's sky
 * follows day and night, and a level open to the sky is lit by day and dark by night. A night's rest is 48 turns, so
 * a game on The Drowned Bell, which starts at osrlib's 08:00, reads 16:00 after one and midnight after two.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { REPO_ROOT } from './support/env';
import { expect, test } from './support/fixtures';
import { dungeonMap } from './support/map';
import { openFromTableMenu } from './support/referee';
import { readState } from './support/server';
import { enterDungeon, openTable, send, setupTable, openStory } from './support/table';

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

/**
 * Removes the start hour from one game's stored saves and feed entries in the suite server's database, as a server
 * from before this release stored them.
 */
function storeAsBefore(sessionId: string): void {
  const db = new DatabaseSync(join(readState().dataDir, 'bxvtt.db'));
  try {
    db.prepare('UPDATE saves SET start_hour = NULL WHERE session_id = ?').run(sessionId);
    db.prepare(
      `UPDATE feed SET data_json = json_remove(data_json, '$.start_hour'),
       referee_json = CASE WHEN referee_json IS NULL THEN NULL ELSE json_remove(referee_json, '$.start_hour') END
       WHERE kind = 'game' AND json_extract(data_json, '$.session_id') = ?`,
    ).run(sessionId);
  } finally {
    db.close();
  }
}

/** What the test reads of a member's inventory, which the player view types loosely. */
interface Pack {
  items?: Array<{ template: { id: string }; quantity: number }>;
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
    await openStory(sam.page);
    await expect(
      sam.page.getByRole('region', { name: 'Story' }).getByText('Day 1, 16:00').last(),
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
    // The map draws daylight: no darkness and no light ring. The canvas states it, because its pixels have no names.
    await expect(dungeonMap(sam.page)).toHaveAttribute('data-daylight', 'on');
    // The darkness around the party is a layer over the canvas, so the test can see whether it is drawn.
    const darkness = sam.page.locator('[data-overlay="darkness"]');
    await expect(darkness).toHaveCount(0);
    // Daylight lights the way, so nothing warns of no light although no torch burns.
    await expect(sam.page.getByText('No light')).toHaveCount(0);
    await expect(sam.page.getByRole('button', { name: /^Light:/ })).toHaveCount(0);

    await send(ruth.client, setup.table.id, { command_type: 'advance_time', n: 6, unit: 'turn' });
    await openStory(sam.page);
    await expect(sam.page.getByRole('region', { name: 'Story' }).getByText('Dusk falls.')).toBeVisible();
    await expect(sam.page.getByRole('img', { name: 'Open sky, night' })).toBeVisible();
    await expect(dungeonMap(sam.page)).not.toHaveAttribute('data-daylight');
    // Dusk draws the darkness, and it settles fully opaque once it has faded in.
    await expect(darkness).toHaveCount(1);
    await expect(darkness).toHaveCSS('opacity', '1');
    await expect(bar.getByRole('img', { name: 'Night' })).toBeVisible();
    // The map warns of no light once, and the top bar has the torch that nobody can light.
    const noLight = sam.page.getByText('No light', { exact: true });
    await expect(noLight).toHaveCount(1);
    await expect(noLight).toBeVisible();
    const supply = bar.getByText('Light left:').locator('..');
    await expect(supply).toHaveText(/^Light left: \d+ hours? spare$/);

    // With the torches gone, the map's warning is the only sign, at both widths.
    const { view } = await sam.client.getGame(setup.table.id);
    for (const { id, inventory } of view.party)
      for (const { template, quantity } of (inventory as Pack | null)?.items ?? [])
        if (template.id === 'torch')
          await send(sam.client, setup.table.id, {
            command_type: 'drop_items',
            character_id: id,
            item_ids: Array.from({ length: quantity }, () => 'torch'),
          });
    await expect(supply).toHaveCount(0);
    await expect(noLight).toHaveCount(1);
    await expect(noLight).toBeVisible();

    await sam.page.setViewportSize({ width: 390, height: 844 });
    await expect(bar.getByRole('img', { name: 'Night' })).toBeVisible();
    await expect(noLight).toHaveCount(1);
    await expect(noLight).toBeVisible();
  });

  test('a save of another game from before this release reads the elapsed time, and the same game reads the time of day', async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth');
    const sam = await crew.person('Sam');
    const setup = await setupTable({
      name: 'Old saves',
      referee: ruth,
      players: [sam],
      party: [{ owner: sam, name: 'Flarg', classId: 'fighter' }],
    });
    const tableId = setup.table.id;
    const first = setup.game;
    if (first === null) throw new Error('The game did not start.');
    await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
    const save = await sam.client.createSave(tableId, 'Before the upgrade');

    // The table plays another game, and the first game's save and feed entries are stored as before this release.
    await ruth.client.endGame(tableId);
    await ruth.client.startGame(tableId, { adventure_id: first.adventure_id ?? '', seed: 1982 });
    await send(sam.client, tableId, { command_type: 'rest', kind: 'night' });
    storeAsBefore(first.session_id);

    await openTable(sam.page, setup.path);
    const bar = topBar(sam.page);
    await expect(bar.getByText('Day 1, 16:00')).toBeVisible();
    // The save belongs to another game, so the server knows no start hour for it: it reads the 8 hours it ran.
    let saves = await openFromTableMenu(sam.page, 'Saves');
    await expect(saves.getByText('8 hours in')).toBeVisible();
    await sam.page.keyboard.press('Escape');

    // Restoring it continues its game, whose start hour the server knows again, so the save and the clock agree.
    await ruth.client.restoreSave(tableId, save.id);
    await expect(bar.getByText('Day 1, 16:00')).toBeVisible();
    saves = await openFromTableMenu(sam.page, 'Saves');
    await expect(saves.getByText('Day 1, 16:00')).toBeVisible();
    await expect(saves.getByText('8 hours in')).toHaveCount(0);
    await sam.page.keyboard.press('Escape');

    // A view that states no hour, as a game stored by an older engine reads, shows the elapsed time and no sun or
    // moon. bxapi states an hour for every game it runs now, so the test takes the hour out of what the page hears.
    await sam.page.routeWebSocket(/\/ws$/, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (typeof message !== 'string') return socket.send(message);
        const parsed = JSON.parse(message) as {
          game?: { start_hour?: unknown; view?: Record<string, unknown> };
        };
        if (parsed.game?.view !== undefined) {
          parsed.game.start_hour = null;
          parsed.game.view.hour = null;
          parsed.game.view.daytime = null;
        }
        socket.send(JSON.stringify(parsed));
      });
    });
    await sam.page.reload();
    await expect(bar.getByText('8 hours in')).toBeVisible();
    await expect(bar.getByRole('img', { name: 'Day' })).toHaveCount(0);
    await expect(bar.getByRole('img', { name: 'Night' })).toHaveCount(0);
  });
});
