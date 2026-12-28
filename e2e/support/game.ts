/**
 * Creates and starts games with no referee through the API, so a spec about the play screen can choose the seeds and
 * skip the home page.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BxvttClient } from '@bxvtt/shared/client';
import type { AdventureDocument, GameState, RefereeTableDetail } from '@bxvtt/shared/protocol';
import { expect, type Page } from '@playwright/test';
import { BXAPI_URL, REPO_ROOT } from './env';
import type { Actor } from './fixtures';
import { ADVENTURES, GRID_BY_SIDES, WITHOUT_A_MAP, enterDungeon, send, waitForGame } from './table';

/** Who plays, and what the game starts with. */
export interface GameSetup {
  /** The person who makes the game. */
  starter: Actor;
  /** Friends who join with the invite link before the game starts. */
  friends?: Actor[];
  /**
   * An adventure's ID, such as a public sample from {@link ADVENTURES}, or a document for the starter to add. Defaults to
   * The Drowned Bell.
   */
  adventure?: string | AdventureDocument;
  /** The seed for the party that the server rolls. */
  partySeed?: number;
  /** The seed for the game's dice. */
  seed?: number;
  /**
   * How battles are fought: `default` for the rules of a new game, on a grid with individual initiative, or `sides` for a
   * grid with side initiative. Without it, battles are without a map and by side initiative.
   */
  grid?: 'default' | 'sides';
  /**
   * Whether the party stands as wide as the space allows, for a test that needs everyone in the front rank, or a seed
   * chosen with them there. A game starts at 2 abreast.
   */
  wide?: boolean;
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
  grid,
  wide = false,
}: GameSetup): Promise<StartedGame> {
  const adventure_id =
    typeof adventure === 'string'
      ? adventure
      : (await starter.client.addPlayableAdventure(adventure)).adventure.id;
  const table = await starter.client.createTable({ kind: 'no_referee', adventure_id });
  for (const friend of friends) await friend.client.joinTable(table.invite_code);
  if (grid !== 'default')
    await starter.client.updateTable(table.id, {
      settings: { ruleset: grid === 'sides' ? GRID_BY_SIDES : WITHOUT_A_MAP },
    });
  await starter.client.rollParty(table.id, { seed: partySeed });
  let game = await starter.client.startGame(table.id, { adventure_id, seed });
  if (wide) game = await widenParty(starter.client, table.id);
  return { table, tableId: table.id, inviteCode: table.invite_code, game };
}

/** Lets the party stand as wide as the space allows. */
export const widenParty = (client: BxvttClient, tableId: string) =>
  send(client, tableId, { command_type: 'set_party_columns', columns: null });

/** Starts a game with no referee and takes the party into the priory of The Drowned Bell. */
export async function gameInThePriory(setup: Omit<GameSetup, 'adventure'>): Promise<StartedGame> {
  const started = await startGameWithNoReferee(setup);
  const game = await enterDungeon(setup.starter.client, started.tableId, 'priory');
  return { ...started, game };
}

/** An adventure of the server's tests, by its name in `apps/server/test/fixtures`. */
function fixture(name: string): AdventureDocument {
  const file = `apps/server/test/fixtures/${name}.adventure.json`;
  return JSON.parse(readFileSync(resolve(REPO_ROOT, file), 'utf8')) as AdventureDocument;
}

/** The Reed Landing, whose things have several uses, prices, and a use that is hidden (see `apps/server/test/fixtures`). */
export const reedLanding = () => fixture('reed-landing');

/** The Heron Market, whose town has a shop, a gem buyer, and people with uses (see `apps/server/test/fixtures`). */
export const heronMarket = () => fixture('heron-market');

/** The Toll Road, whose rooms have calm groups, and a trap that carries the party away (see `apps/server/test/fixtures`). */
export const tollRoad = () => fixture('toll-road');

/**
 * The Toll at Crookback Bridge with no map, for a test that isn't about travel: the party enters the bridge straight from
 * town (see `apps/server/test/fixtures`).
 */
export const tollWithoutMap = () => fixture('toll-without-map');

/** The Long Watch, where the sea ends a game that rests too long (see `apps/server/test/fixtures`). */
export const longWatch = () => fixture('long-watch');

/** Starts a game with no referee of The Toll Road, with the party at the start of the road. */
export async function gameOnTheRoad(setup: Omit<GameSetup, 'adventure'>): Promise<StartedGame> {
  const { client } = setup.starter;
  const { adventure } = await client.addPlayableAdventure(tollRoad());
  const started = await startGameWithNoReferee({ ...setup, adventure: adventure.id });
  const game = await enterDungeon(client, started.tableId, 'toll');
  return { ...started, game };
}

/**
 * Starts a game with no referee of The Heron Market, and brings the party back to town with a pearl, and with the seal that
 * the harbourmaster wants.
 */
export async function gameAtTheMarket(setup: Omit<GameSetup, 'adventure'>): Promise<StartedGame> {
  const { client } = setup.starter;
  const { adventure } = await client.addPlayableAdventure(heronMarket());
  const started = await startGameWithNoReferee({ ...setup, adventure: adventure.id });
  const inside = await enterDungeon(client, started.tableId, 'customs');
  await send(client, started.tableId, {
    command_type: 'take_treasure',
    feature_id: inside.view.features_here[0] ?? '',
  });
  const game = await send(client, started.tableId, { command_type: 'travel_to_town' });
  return { ...started, game };
}

/**
 * Starts a game with no referee of The Heron Market with the rules a new game has, where the harbourmaster's seal carries
 * whoever takes it to town. The party is home with the pearl, and its expedition is still open.
 */
export async function carriedToTheMarket(setup: Omit<GameSetup, 'adventure' | 'grid'>): Promise<StartedGame> {
  const { client } = setup.starter;
  const document = heronMarket() as AdventureDocument & { payload: { triggers: unknown[] } };
  document.payload.triggers.push({
    id: 'carried_home',
    when: { pattern_type: 'item_acquired', item_id: 'harbour-seal' },
    consequences: [{ command_type: 'place_party', location: { kind: 'town' } }],
  });
  const { adventure } = await client.addPlayableAdventure(document);
  const started = await startGameWithNoReferee({ ...setup, grid: 'default', adventure: adventure.id });
  const inside = await enterDungeon(client, started.tableId, 'customs');
  const game = await send(client, started.tableId, {
    command_type: 'take_treasure',
    feature_id: inside.view.features_here[0] ?? '',
  });
  expect([game.mode, game.view.expedition_open]).toEqual(['town', true]);
  return { ...started, game };
}

/**
 * Starts a game with no referee of The Reed Landing, gives the first member 40 gold pieces and 4 torches, and takes the
 * party to the jetty, where the things are.
 */
export async function gameOnTheJetty(setup: Omit<GameSetup, 'adventure'>): Promise<StartedGame> {
  const { client } = setup.starter;
  const { adventure } = await client.addPlayableAdventure(reedLanding());
  const started = await startGameWithNoReferee({ ...setup, adventure: adventure.id });
  const character_id = started.game.view.party[0]?.id;
  await force(setup.starter, started, [
    { command_type: 'grant_coins', character_id, coins: { gp: 40 } },
    { command_type: 'grant_item', character_id, item_id: 'torch', quantity: 4 },
  ]);
  await enterDungeon(client, started.tableId, 'landing');
  const game = await send(client, started.tableId, { command_type: 'move_party', direction: 'east' });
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
    const body = await response.text();
    expect(response.status, body).toBe(200);
    // A command that the game refuses also answers 200.
    expect((JSON.parse(body) as { accepted: boolean }).accepted, body).toBe(true);
  }
  await client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' }).catch(() => undefined);
}

/** The commands that take every coin from these members. The game refuses one for an empty purse, so it isn't here. */
export const takeCoins = (members: GameState['view']['party']): BxapiCommand[] =>
  members.flatMap(({ id, inventory }) => {
    const coins = (inventory as { purse: Record<string, number> }).purse;
    return Object.values(coins).some((amount) => amount > 0)
      ? [{ command_type: 'remove_coins', character_id: id, coins }]
      : [];
  });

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
