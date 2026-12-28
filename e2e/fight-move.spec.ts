/**
 * A fight on a hex that begins by range and moves to the grid. The range board plays the last round by range, the
 * monsters stay where it left them, and then the grid opens with the rest of the story.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AdventureDocument } from '@bxvtt/shared/protocol';
import type { Page } from '@playwright/test';
import { battleBoard, boardOf } from './support/combat';
import { REPO_ROOT } from './support/env';
import { expect, readFeedLines, test } from './support/fixtures';
import { openTable, send, setupTable } from './support/table';

const FIELD_LINE = 'The fight continues on open ground.';

interface Watched {
  /** How far off the range board has the monsters, each time that changes. */
  distances: number[];
  /** Whether the story told of the battlefield while the range board was there. */
  early: boolean;
}

/** Writes down what the range board shows from now on, at each change of the page. */
const watch = (page: Page) =>
  page.evaluate((line) => {
    const watched: Watched = { distances: [], early: false };
    Object.assign(window, { watched });
    const look = () => {
      const board = document.querySelector('[data-battle-board]');
      if (board === null) return;
      const feet = /(\d+) feet from the nearest party member/.exec(board.innerHTML)?.[1];
      if (feet !== undefined && watched.distances.at(-1) !== Number(feet))
        watched.distances.push(Number(feet));
      if (document.body.textContent?.includes(line)) watched.early = true;
    };
    look();
    new MutationObserver(look).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  }, FIELD_LINE);

const watched = (page: Page) => page.evaluate(() => (window as unknown as { watched: Watched }).watched);

for (const skips of [false, true])
  test(`the monsters stay where the last round by range left them until the grid opens${skips ? ', after Skip' : ''}`, async ({
    crew,
  }) => {
    const ruth = await crew.person('Ruth', { viewport: { width: 390, height: 844 } });
    const sam = await crew.person('Sam', { playbackSpeed: skips ? 'slowest' : 'fastest' });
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
    await send(sam.client, table.id, { command_type: 'set_out' });
    let game = await send(ruth.client, table.id, {
      command_type: 'spawn_monsters',
      template_id: 'skeleton',
      count_fixed: 2,
      distance_feet: 300,
      stance: 'attacks',
    });
    expect(game.mode).toBe('battle');
    // Nobody declares, so everyone holds, and the skeletons come to the party.
    const round = async () => (await ruth.client.resolveRound(table.id, true)).game;
    const near = () => game.view.encounter?.groups[0]?.distance_feet ?? 0;
    while (near() > 180) game = await round();
    expect(game.mode).toBe('battle');
    const start = near();

    const pages = skips ? [sam.page] : [sam.page, ruth.page];
    for (const page of pages) {
      await openTable(page, path);
      await expect(battleBoard(page)).toBeVisible();
      await watch(page);
    }
    game = await round();
    expect(game.mode).toBe('tactical');
    if (skips) await sam.page.getByRole('button', { name: 'Skip', exact: true }).first().click();
    for (const page of pages) {
      await expect(boardOf(page)).toBeVisible({ timeout: 30_000 });
      const { distances, early } = await watched(page);
      expect(distances[0]).toBe(start);
      // They come nearer, and never jump back.
      expect(distances.length).toBeGreaterThan(1);
      expect(distances).toEqual([...new Set(distances)].sort((a, b) => b - a));
      expect(early).toBe(false);
    }
    expect((await readFeedLines(sam.page)).join('\n')).toContain(FIELD_LINE);
  });
