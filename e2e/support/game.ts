/**
 * Creates and starts games with no referee through the API, so a spec about the play screen can choose the seeds and
 * skip the home page.
 */
import type { BxvttClient } from '@bxvtt/shared/client';
import type { GameState, RefereeTableDetail } from '@bxvtt/shared/protocol';
import { expect, type Page } from '@playwright/test';
import { BXAPI_URL } from './env';
import type { Actor } from './fixtures';
import { ADVENTURES, enterDungeon, send, waitForGame } from './table';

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

/** Lights a torch of the first member who has one. */
export async function lightTorchOf(client: BxvttClient, tableId: string, game: GameState): Promise<void> {
  const holder = game.view.party.find((member) => JSON.stringify(member.inventory).includes('"torch"'));
  if (holder === undefined) throw new Error('Nobody has a torch.');
  await send(client, tableId, {
    command_type: 'light_source',
    character_id: holder.id,
    item_id: 'torch',
    until_lit: true,
  });
}

/** Walks north from the stair into the guardroom, where two goblins are. */
export async function meetTheGoblins(client: BxvttClient, tableId: string): Promise<GameState> {
  let game = await client.getGame(tableId);
  for (let step = 0; step < 3 && game.mode === 'exploring'; step += 1)
    game = await send(client, tableId, { command_type: 'move_party', direction: 'north' });
  expect(game.mode).toBe('encounter');
  return game;
}

/**
 * Declares for everyone who can act, and waits for the round to resolve. Whoever isn't in reach of the monsters closes
 * in, and whoever is attacks. A retainer named in `spared` holds while anyone else stands, and for
 * as long as `rests` says.
 */
export async function playRound(
  client: BxvttClient,
  tableId: string,
  spared?: string,
  rests = false,
): Promise<GameState> {
  const game = await client.getGame(tableId);
  const { encounter } = game.view;
  const group = encounter?.groups.find((candidate) => candidate.count > 0 && !candidate.fled);
  if (group === undefined) throw new Error('Nobody is left to fight.');
  const near = (group.distance_feet ?? 0) <= 5;
  const others = game.view.party.some((member) => member.id !== spared && member.current_hp > 0);
  for (const id of encounter?.declarers ?? [])
    await client.declare(
      tableId,
      id,
      id === spared && (others || rests)
        ? { action: 'hold' }
        : near
          ? { action: 'attack', target_group_id: group.id }
          : { action: 'move', move: 'close', target_group_id: group.id },
    );
  return waitForGame(client, tableId, (next) => next.revision > game.revision, 'the round to resolve');
}

/** Seeks a retainer in town, and offers terms to each applicant until one signs on. */
export async function hireRetainer(client: BxvttClient, tableId: string) {
  const { view } = await send(client, tableId, { command_type: 'seek_retainers' });
  for (const applicant of view.town_applicants) {
    const offer = await client.sendCommand(tableId, {
      command_type: 'offer_retainer',
      character_id: view.party[0]?.id ?? '',
      applicant_id: applicant.id,
      wage_cp_per_day: 100,
      treasure_share_pct: 50,
    });
    const hired = offer.game.view.party.find((member) => member.kind === 'retainer');
    if (hired !== undefined) return hired;
  }
  return undefined;
}

/** Opens a game's play screen, and waits for the party. */
export async function openGame(page: Page, tableId: string): Promise<void> {
  await page.goto(`/tables/${tableId}`);
  await expect(page.getByRole('button', { name: 'Game menu' })).toBeVisible({ timeout: 20_000 });
}

type BxapiCommand = { command_type: string } & Record<string, unknown>;

/**
 * Has the game service do what only a referee can, as the game's own dice would in time, and lets the bxvtt server find
 * out from the next action, which it refuses because the game changed first.
 */
export async function force({ client }: Actor, { tableId, game }: StartedGame, commands: BxapiCommand[]) {
  for (const command of commands) {
    const response = await fetch(`${BXAPI_URL}/v1/sessions/${encodeURIComponent(game.session_id)}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    expect(response.status, await response.text()).toBe(200);
  }
  await client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' }).catch(() => undefined);
}

/** Kills the whole party. */
export const lose = (person: Actor, started: StartedGame) =>
  force(
    person,
    started,
    started.game.view.party.map(({ id }) => ({
      command_type: 'damage_member',
      character_id: id,
      amount: 1000,
    })),
  );
