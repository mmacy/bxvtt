/**
 * Builders for the parts of bxapi's player view that tests make up: a whole view, a feature, a pile, and the
 * party's cell in a fixture snapshot. Each builder fills every field the view requires, so a test sets only the
 * fields it is about.
 *
 * ```ts
 * const snapshot = fixtureSnapshot('exploring', 'player');
 * addFeatureAtParty(snapshot, { id: 'feature:chest', description: 'An iron-bound chest.' });
 * addPileAtParty(snapshot, { contents: [{ item_id: 'torch', quantity: 1 }] });
 * setRoomTrap(snapshot, 'found');
 * ```
 */
import type {
  EnteredAreaView,
  ExploredLevelView,
  MapFeatureView,
  PileView,
  TravelView,
} from '@bxvtt/shared/bxapi';
import type { GameState, PlayerView } from '@bxvtt/shared/protocol';
import type { HereFeature } from '../here';
import type { Snapshot } from './fixtures';

/** A player view with every required field empty, in the exploring mode, with `fields` on top. */
export function playerView(fields: Partial<PlayerView> = {}): PlayerView {
  return {
    adventure_name: 'Test adventure',
    adventure_description: '',
    town_name: 'Town',
    town_description: '',
    town_services: [],
    town_healing_prices: {},
    town_healing_rejections: {},
    town_healing_caster_levels: {},
    town_healing_mode_rejections: {},
    town_healing_mode_names: {},
    party: [],
    marching_order: [],
    companions: [],
    town_applicants: [],
    town_seek_retainers_rejections: [],
    town_retainer_search_fee_gp: 0,
    town_offer_rejections: {},
    town_hiring_ill_will: false,
    town_settle_rejections: [],
    town_settle_funds_cp: 0,
    town_enter_dungeon_rejections: [],
    town_dismiss_rejections: {},
    promote_rejections: {},
    class_choice_rejections: {},
    location: { kind: 'town' },
    clock_rounds: 0,
    mode: 'exploring',
    explored: [],
    dungeons: [],
    can_travel_to_town: false,
    features_here: [],
    away: [],
    expedition_open: false,
    party_fallen: false,
    piles: {},
    effects: [],
    spell_names: {},
    reversed_spell_names: {},
    spell_ranges: {},
    reversed_spell_ranges: {},
    spell_range_texts: {},
    reversed_spell_range_texts: {},
    spell_modes: {},
    reversed_spell_modes: {},
    spell_levels: {},
    item_names: {},
    item_names_plural: {},
    valuable_names: {},
    valuable_phrases: {},
    fatigued: false,
    exhausted: false,
    deprivation: {},
    journal: [],
    quests: [],
    encounter: null,
    search_rejections: {},
    take_items_rejections: {},
    door_targets: [],
    party_columns: null,
    party_columns_rejections: {},
    rank_width: null,
    hour: 8,
    daytime: true,
    wake_member_rejections: {},
    rests: [],
    town_offered_services: [],
    town_service_kinds: ['outfitter', 'treasure_buyer', 'money_changer', 'temple', 'hiring_hall'],
    town_features: [],
    town_sell_rejections: {},
    town_leave_behind_rejections: {},
    town_roll_recruit_rejections: [],
    town_enrol_recruit_rejections: {},
    town_rejoin_rejections: {},
    expedition_members: [],
    award_survivors: [],
    victory_pending: false,
    fallen_members: [],
    ...fields,
  };
}

/** An explored level with no cells, edges, or features, with `fields` on top. */
export function exploredLevel(
  fields: Partial<ExploredLevelView> & Pick<ExploredLevelView, 'dungeon_id' | 'level_number'>,
): ExploredLevelView {
  return {
    name: '',
    description: '',
    cells: [],
    edges: {},
    areas: [],
    features: [],
    transitions: [],
    entrance: null,
    light: 'dark',
    ...fields,
  };
}

/** An entered area with no trap the party knows, with `fields` on top. */
export function enteredArea(fields: Partial<EnteredAreaView> & Pick<EnteredAreaView, 'id'>): EnteredAreaView {
  return {
    name: '',
    description: '',
    cells: [],
    handle: '',
    trap_state: null,
    groups: [],
    groups_description: '',
    ...fields,
  };
}

/** An effect on a member that no adventure's hazard laid, with `fields` on top. */
export function memberEffect(
  fields: Partial<PlayerView['effects'][number]> &
    Pick<PlayerView['effects'][number], 'character_id' | 'kind'>,
): PlayerView['effects'][number] {
  return {
    remaining_rounds: null,
    light_source: null,
    in_hand: false,
    modifier_handle: '',
    label: '',
    modifiers: [],
    ...fields,
  };
}

/** A treasure cache of the player view that the party hasn't emptied and knows no trap on, with `fields` on top. */
export function mapFeature(fields: Partial<MapFeatureView> & Pick<MapFeatureView, 'id'>): MapFeatureView {
  return {
    kind: 'treasure_cache',
    description: '',
    cell: null,
    area_id: null,
    trap_state: null,
    emptied: false,
    guarded: false,
    inspect_rejections: {},
    remove_trap_rejections: {},
    use_label: '',
    use_rejections: [],
    uses: [],
    ...fields,
  };
}

/** A dropped pile with nothing in it, with `fields` on top. */
export function pileView(fields: Partial<PileView> = {}): PileView {
  return {
    items: [],
    coins_gp_value: 0,
    coins: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    contents: [],
    ...fields,
  };
}

/** A hex map that shows no hexes, with the party at `at` on foot, with `fields` on top. */
export function travelView(at: string, fields: Partial<TravelView> = {}): TravelView {
  return {
    chart: { setting_id: 'marsh', name: 'The marsh', width: 8, height: 8, hexes: [], sites: [], piles: [] },
    at,
    crossed_percent: 0,
    landmarks: [],
    town_id: null,
    entrances: [],
    set_out_rejections: [],
    enter_town_rejections: [],
    leave_dungeon_rejections: [],
    rest_rejections: [],
    day: {
      marched_rounds: 0,
      rounds_left: 0,
      forced_rounds_left: 0,
      can_force: false,
      days_since_rest: 0,
      rest_owed: false,
    },
    moves: [],
    ...fields,
  };
}

/** Puts the party of a snapshot on the hex `at` of a map, in the `traveling` mode, and returns the snapshot. */
export function onHex(snapshot: Snapshot, at: string, fields: Partial<TravelView> = {}): Snapshot {
  if (snapshot.game === null) throw new Error('The snapshot has no game.');
  const { game } = snapshot;
  game.mode = 'traveling';
  game.view = {
    ...game.view,
    mode: 'traveling',
    location: { kind: 'wilderness' },
    explored: [],
    features_here: [],
    piles: {},
    travel: travelView(at, fields),
  };
  return snapshot;
}

/** A cache where the party stands, in reach, not emptied, and with no known trap, with `fields` on top. */
export function hereFeature(fields: Partial<HereFeature> & Pick<HereFeature, 'id'>): HereFeature {
  return {
    kind: 'treasure_cache',
    description: '',
    cell: null,
    areaId: null,
    trapState: null,
    inReach: true,
    emptied: false,
    guarded: false,
    uses: [],
    ...fields,
  };
}

/** Where the party stands in a fixture snapshot, with the objects a test changes in place. */
export interface PartyCell {
  game: GameState;
  view: PlayerView;
  level: ExploredLevelView;
  position: [number, number];
  /** The entered area that covers the party's cell, or `null` in a passage. */
  area: EnteredAreaView | null;
  /** The cell reference that keys the party's pile in `view.piles`. */
  pileRef: string;
}

/** Finds the party's cell in a snapshot. Throws when the party isn't on a level the view lists. */
export function partyCell(snapshot: Snapshot): PartyCell {
  const game = snapshot.game;
  if (game === null) throw new Error('The snapshot has no game.');
  const view = game.view;
  const location = view.location;
  const position = location.position;
  if (location.kind !== 'dungeon' || position == null) throw new Error('The party is in town.');
  const level = view.explored.find(
    (entry) => entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
  );
  if (level === undefined) throw new Error('The view lists no level for the party.');
  const area =
    level.areas.find((entry) => entry.cells.some(([x, y]) => x === position[0] && y === position[1])) ?? null;
  const pileRef = `cell:${level.dungeon_id}:${level.level_number}:${position[0]},${position[1]}`;
  return { game, view, level, position: [position[0], position[1]], area, pileRef };
}

/**
 * Adds a feature on the party's cell. By default it's in reach, so its ID goes into `features_here` as bxapi
 * lists a cache the party can reach. Pass `inReach: false` for one the treasure commands won't accept from here.
 *
 * @returns The feature, which the test can change further.
 */
export function addFeatureAtParty(
  snapshot: Snapshot,
  fields: Partial<MapFeatureView> & Pick<MapFeatureView, 'id'>,
  { inReach = true }: { inReach?: boolean } = {},
): MapFeatureView {
  const { view, level, position } = partyCell(snapshot);
  const feature = mapFeature({ cell: position, ...fields });
  level.features = [...level.features, feature];
  if (inReach) view.features_here = [...view.features_here, feature.id];
  return feature;
}

/**
 * Drops a pile on the party's cell, and names its contents in `item_names` and `item_names_plural` from `names`.
 *
 * @param names - Item names by ID, as `[singular, plural]`.
 * @returns The pile.
 */
export function addPileAtParty(
  snapshot: Snapshot,
  fields: Partial<PileView> = {},
  names: Readonly<Record<string, readonly [string, string]>> = {},
): PileView {
  const { view, pileRef } = partyCell(snapshot);
  const pile = pileView(fields);
  view.piles = { ...view.piles, [pileRef]: pile };
  for (const [id, [one, many]] of Object.entries(names)) {
    view.item_names = { ...view.item_names, [id]: one };
    view.item_names_plural = { ...view.item_names_plural, [id]: many };
  }
  return pile;
}

/** Sets the trap state the party knows for the area it stands in. Throws in a passage. */
export function setRoomTrap(snapshot: Snapshot, state: EnteredAreaView['trap_state']): void {
  const { area } = partyCell(snapshot);
  if (area === null) throw new Error('The party is in a passage.');
  area.trap_state = state;
}
