/**
 * Creates and starts games with no referee through the API, so a spec about the play screen can choose the seeds and
 * skip the home page.
 */
import type { GameState, RefereeTableDetail } from '@bxvtt/shared/protocol';
import { expect, type Page } from '@playwright/test';
import type { Actor } from './fixtures';
import { ADVENTURES, enterDungeon } from './table';

/** Who plays, and what the game starts with. */
export interface GameSetup {
  /** The person who makes the game. */
  starter: Actor;
  /** Friends who join with the invite link before the game starts. */
  friends?: Actor[];
  /** A public sample adventure, from {@link ADVENTURES}. Defaults to The Drowned Bell. */
  adventure?: string;
  /** The seed for the party that the server rolls. */
  partySeed?: number;
  /** The seed for the game's dice. */
  seed?: number;
  /** Whether battles in dungeons are on a grid. */
  grid?: boolean;
}

/** A started game with no referee. */
export interface StartedGame {
  table: RefereeTableDetail;
  tableId: string;
  inviteCode: string;
  game: GameState;
}

/** Makes a game with no referee, brings the friends in, rolls the party, and starts it in town. */
export async function startGameWithNoReferee({
  starter,
  friends = [],
  adventure = ADVENTURES.bell,
  partySeed = 41,
  seed = 7,
  grid = false,
}: GameSetup): Promise<StartedGame> {
  const table = await starter.client.createTable({ kind: 'no_referee', adventure_id: adventure });
  for (const friend of friends) await friend.client.joinTable(table.invite_code);
  if (grid)
    await starter.client.updateTable(table.id, { settings: { ruleset: { combat_mode: 'tactical' } } });
  await starter.client.rollParty(table.id, { seed: partySeed });
  const game = await starter.client.startGame(table.id, { adventure_id: adventure, seed });
  return { table, tableId: table.id, inviteCode: table.invite_code, game };
}

/** Starts a game with no referee and takes the party into the priory of The Drowned Bell. */
export async function gameInThePriory(setup: Omit<GameSetup, 'adventure'>): Promise<StartedGame> {
  const started = await startGameWithNoReferee(setup);
  const game = await enterDungeon(setup.starter.client, started.tableId, 'priory');
  return { ...started, game };
}

/** Opens a game's play screen, and waits for the party. */
export async function openGame(page: Page, tableId: string): Promise<void> {
  await page.goto(`/tables/${tableId}`);
  await expect(page.getByRole('button', { name: 'Game menu' })).toBeVisible({ timeout: 20_000 });
}
