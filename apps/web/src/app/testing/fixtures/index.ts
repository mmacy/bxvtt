/**
 * Snapshots captured from a real bxvtt server by `capture-fixtures.mjs`: what a referee's browser and a player's
 * browser receive in each stage of one short game of The Drowned Bell.
 *
 * - `lobby`: four characters on the roster, no game.
 * - `town`: the game has started in town.
 * - `exploring`: the party has entered the priory.
 * - `encounter`: three goblins have appeared 30 feet away.
 * - `battle`: the battle has begun, and Brenna has declared that she closes in and attacks.
 *
 * `capture-tactical-fixtures.mjs` captures a second game at a table that fights on a grid, with the party in the priory and
 * two goblins 30 feet away:
 *
 * - `tactical-declare`: the battle has begun, and the round hasn't opened.
 * - `tactical-round`: the first round is open, and every member has a turn preview.
 *
 * Sam (the player) owns Brenna and Wren and is the caller. Ruth (the referee) owns Osric and Tamsin.
 */
import type { RestView } from '@bxvtt/shared/bxapi';
import type { GameState } from '@bxvtt/shared/protocol';
import {
  completeRuleset,
  SnapshotMessage,
  type PlayerView,
  type ServerMessageOf,
} from '@bxvtt/shared/protocol';
import battlePlayer from './battle-player.json';
import battleReferee from './battle-referee.json';
import encounterPlayer from './encounter-player.json';
import encounterReferee from './encounter-referee.json';
import exploringPlayer from './exploring-player.json';
import exploringReferee from './exploring-referee.json';
import lobbyPlayer from './lobby-player.json';
import lobbyReferee from './lobby-referee.json';
import tacticalDeclarePlayer from './tactical-declare-player.json';
import tacticalDeclareReferee from './tactical-declare-referee.json';
import tacticalRoundPlayer from './tactical-round-player.json';
import tacticalRoundReferee from './tactical-round-referee.json';
import townPlayer from './town-player.json';
import townReferee from './town-referee.json';

/** A snapshot message. */
export type Snapshot = ServerMessageOf<'snapshot'>;

/** The stages the fixtures cover. */
export type FixtureStage =
  'lobby' | 'town' | 'exploring' | 'encounter' | 'battle' | 'tactical-declare' | 'tactical-round';

/** Whose browser the snapshot is from. */
export type FixtureRole = 'referee' | 'player';

const RAW: Record<FixtureStage, Record<FixtureRole, unknown>> = {
  lobby: { referee: lobbyReferee, player: lobbyPlayer },
  town: { referee: townReferee, player: townPlayer },
  exploring: { referee: exploringReferee, player: exploringPlayer },
  encounter: { referee: encounterReferee, player: encounterPlayer },
  battle: { referee: battleReferee, player: battlePlayer },
  'tactical-declare': { referee: tacticalDeclareReferee, player: tacticalDeclarePlayer },
  'tactical-round': { referee: tacticalRoundReferee, player: tacticalRoundPlayer },
};

/** What each rest would do for a party that nothing ails, as bxapi states it since 0.25, in the modes that allow one. */
function restViews(view: PlayerView): RestView[] {
  if (view.mode !== 'town' && view.mode !== 'exploring') return [];
  return (['turn', 'night', 'day'] as const).map((kind) => {
    const rounds = { turn: 60, night: 2880, day: 8640 }[kind];
    const ends = view.clock_rounds + rounds;
    return {
      kind,
      rounds,
      ends_clock_rounds: ends,
      ends_hour: Math.floor(ends / 360) % 24,
      counts_as_sleep: kind !== 'turn',
      clears_fatigue: false,
      clears_rest_owed: false,
      clears_exhaustion: false,
      heals: [],
      healing_dice: null,
      feedings: kind === 'day' ? 1 : 0,
      can_be_interrupted: view.mode === 'exploring',
    };
  });
}

/**
 * A fixture snapshot, parsed with the protocol schema, with every rule in the table's ruleset. Each call returns a fresh copy, so a test can change it.
 *
 * @param stage - The stage of the game.
 * @param role - Whose browser: `referee` or `player`.
 */
export function fixtureSnapshot(stage: FixtureStage, role: FixtureRole): Snapshot {
  const snapshot = SnapshotMessage.parse(structuredClone(RAW[stage][role]));
  // The server fills in a rule that bxapi added after the table was stored, so a fixture has every rule too.
  snapshot.table.settings.ruleset = completeRuleset(snapshot.table.settings.ruleset);
  // The game service says whose orders each member takes. Everyone in the fixtures is a player character.
  for (const member of snapshot.game?.view.party ?? []) member.ordered_by = member.id;
  // The snapshots are from before a town had places of the author's, so the town offers every kind of service.
  if (snapshot.game)
    Object.assign(snapshot.game.view, {
      town_offered_services: [],
      town_service_kinds: ['outfitter', 'treasure_buyer', 'money_changer', 'temple', 'hiring_hall'],
      town_features: [],
      town_sell_rejections: {},
      rests: restViews(snapshot.game.view),
    });
  return snapshot;
}

/** The game that a restored save puts in the place of `game`: the same state, with a new ID and number. */
export function restored(game: GameState): GameState {
  return {
    ...game,
    session_id: `${game.session_id}-restored`,
    game_number: (game.game_number ?? 0) + 1,
    revision: 0,
  };
}
