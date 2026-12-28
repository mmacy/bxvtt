/** Helpers for the town's tests: command outcomes, a small equipment catalog, and edits to a snapshot. */
import type { CommandResult, GameState } from '@bxvtt/shared/protocol';
import type { Snapshot } from '@/app/testing/fixtures';
import type { FakeApi } from '@/app/testing/renderWithTable';
import type { ServiceKind } from './services';

/** A command outcome that bxapi accepted, with the new game state one revision on. */
export function accepted(
  game: GameState,
  events: CommandResult['events'] = [],
  view?: Partial<GameState['view']>,
): CommandResult {
  const next = { ...game, revision: game.revision + 1, view: { ...game.view, ...view } };
  return {
    accepted: true,
    rejections: [],
    events,
    messages: [],
    mode: next.mode,
    ended: false,
    revision: next.revision,
    game: next,
  };
}

/** A command outcome that bxapi refused. */
export function refused(game: GameState, code: string, params: Record<string, unknown> = {}): CommandResult {
  return {
    accepted: false,
    rejections: [{ code, params } as CommandResult['rejections'][number]],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
  };
}

const DETAILS: Record<string, unknown> = {
  sword: {
    item_type: 'weapon',
    id: 'sword',
    name: 'Sword',
    cost_gp: 10,
    weight_coins: 60,
    damage: '1d8',
    qualities: ['melee'],
    missile_ranges: null,
    material: 'standard',
    overrides_applied: [],
  },
  leather: {
    item_type: 'armour',
    id: 'leather',
    name: 'Leather',
    cost_gp: 20,
    weight_coins: 200,
    ac: 7,
    ac_ascending: 12,
    ac_bonus: null,
    category: 'light',
    overrides_applied: [],
  },
  torch: {
    item_type: 'gear',
    id: 'torch',
    name: 'Torches (6)',
    cost_gp: 1,
    lot_size: 6,
    capacity_coins: null,
    combat: null,
    params: { brightness: 'flame', burn_turns: 6, light_radius_feet: 30 },
    overrides_applied: [],
  },
  rope: {
    item_type: 'gear',
    id: 'rope',
    name: 'Rope (50’)',
    cost_gp: 1,
    lot_size: 1,
    capacity_coins: null,
    combat: null,
    params: {},
    overrides_applied: [],
  },
};

/** Makes `api.fullCatalog` return the small equipment catalog, and `api.listAdventures` return the adventures. */
export function stubCatalog(api: FakeApi, adventures?: unknown): void {
  const items = Object.values(DETAILS);
  api.fullCatalog.mockImplementation(async (catalog: string) => {
    if (catalog !== 'equipment') throw new Error(`The test did not stub the ${catalog} catalog.`);
    return { catalog, total: items.length, items } as never;
  });
  if (adventures !== undefined) api.listAdventures.mockResolvedValue(adventures as never);
}

/** Puts valuables in a party member's pack in the snapshot. */
export function giveValuables(
  snapshot: Snapshot,
  memberName: string,
  valuables: Array<{ id: string; kind: 'gem' | 'jewellery'; name: string; value: number; weight?: number }>,
): void {
  const member = snapshot.game?.view.party.find((candidate) => candidate.name === memberName);
  if (!member) throw new Error(`No member named ${memberName}.`);
  (member.inventory as Record<string, unknown>).valuables = valuables.map((valuable) => ({
    instance_type: 'valuable',
    instance_id: valuable.id,
    kind: valuable.kind,
    name: valuable.name,
    value_gp: valuable.value,
    weight_coins: valuable.weight ?? 1,
  }));
}

/** The party after a member's pack gains one stack, as a purchase would leave it. */
export function partyWithPackItem(
  game: GameState,
  memberId: string,
  item: { id: string; name: string; itemType: string; quantity?: number },
): GameState['view']['party'] {
  const party = structuredClone(game.view.party);
  const member = party.find((candidate) => candidate.id === memberId);
  if (!member) throw new Error(`No member ${memberId}.`);
  const inventory = member.inventory as { items: unknown[] };
  inventory.items.push({
    instance_type: 'item',
    template: { item_type: item.itemType, id: item.id, name: item.name },
    quantity: item.quantity ?? 1,
  });
  return party;
}

/**
 * Turns a party member into a caster with nothing memorized, with the spell fields bxapi's view states for one:
 * `spell_slots` at the member's level, and the book spells (`sleep`, then `spell-1` and on) as the spells it can
 * prepare. A 1st-level cleric has five empty slots and nothing to prepare, a 2nd-level cleric has one slot and the
 * cleric list to prepare from, and a custom class gets the slots and spells passed to it. A cleric chooses a
 * spell's form when casting, and any other class when memorizing. The caster has to sleep before preparing,
 * as in a new game, unless `slept` is true.
 */
export function makeCaster(
  snapshot: Snapshot,
  memberName: string,
  classId: string,
  options: { book?: number; level?: number; slots?: number[]; className?: string; slept?: boolean } = {},
): void {
  const member = snapshot.game?.view.party.find((candidate) => candidate.name === memberName);
  if (!member) throw new Error(`No member named ${memberName}.`);
  const level = options.level ?? 1;
  const book = Array.from({ length: options.book ?? 0 }, (_, i) => (i === 0 ? 'sleep' : `spell-${i}`));
  const divine = classId === 'cleric';
  const slots =
    options.slots ?? (divine ? [level >= 2 ? 1 : 0, 0, 0, 0, 0] : [Math.min(level, 2), 0, 0, 0, 0, 0]);
  member.class_id = classId;
  if (options.className !== undefined) member.class_name = options.className;
  member.level = level;
  member.memorized_spells = [];
  member.spell_book = divine ? [] : book;
  member.spell_slots = slots;
  member.preparable_spells = !slots.some((n) => n > 0)
    ? []
    : divine
      ? ['cure_light_wounds', 'protection_from_evil']
      : book;
  member.learnable_spells = [];
  member.reverses_at = divine ? 'cast' : 'memorize';
  member.needs_sleep_to_prepare = options.slept !== true;
  member.can_prepare_now = options.slept === true;
}

/** A feed entry for an accepted command whose events are the given ones. */
export function gameEntry(
  seq: number,
  commandType: string,
  events: unknown[],
): Snapshot['feed']['entries'][number] {
  return {
    seq,
    created_at: '2026-11-22T05:30:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: commandType,
    revision: seq,
    session_id: 'ses_test',
    events: events as never,
    messages: [],
  };
}

/** What a test sets on a member's `encumbrance` and movement rate. */
export interface LoadFixture {
  mode?: 'none' | 'basic' | 'detailed';
  carried: number;
  max?: number | null;
  bands?: Array<{ up_to_coins: number; movement_rate_feet: number }>;
  carryingTreasure?: boolean;
  /** The member's `movement_rate_feet`. A rate of 0 makes the member overloaded. */
  rate?: number;
}

/** Gives a party member the load the view states, as osrlib 2.15.0 does. */
export function giveLoad(snapshot: Snapshot, memberName: string, load: LoadFixture): void {
  const member = snapshot.game?.view.party.find((candidate) => candidate.name === memberName);
  if (!member) throw new Error(`No member named ${memberName}.`);
  member.encumbrance = {
    mode: load.mode ?? 'basic',
    carried_coins: load.carried,
    max_load_coins: load.max === undefined ? 1600 : load.max,
    movement_bands: load.bands ?? [],
    carrying_treasure: load.carryingTreasure ?? false,
  };
  if (load.rate !== undefined) member.movement_rate_feet = load.rate;
}

/** Sets a member's purse. */
export function givePurse(
  snapshot: Snapshot,
  memberName: string,
  purse: { pp?: number; gp?: number; ep?: number; sp?: number; cp?: number },
): void {
  const member = snapshot.game?.view.party.find((candidate) => candidate.name === memberName);
  if (!member) throw new Error(`No member named ${memberName}.`);
  (member.inventory as Record<string, unknown>).purse = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...purse };
}

/** The commands that need a kind of service in town, as bxapi's catalog has them. */
const NEEDS_SERVICE: Readonly<Record<string, ServiceKind>> = {
  purchase_equipment: 'outfitter',
  sell_treasure: 'treasure_buyer',
  exchange_coins: 'money_changer',
  purchase_healing: 'temple',
  seek_retainers: 'hiring_hall',
  offer_retainer: 'hiring_hall',
};

/** Gives the town the author's places, and leaves out the commands of the kinds that it lacks, as the server does. */
export function offer(snapshot: Snapshot, places: GameState['view']['town_offered_services']): void {
  const game = snapshot.game;
  if (!game) throw new Error('No game.');
  const kinds = [...new Set(places.map((place) => place.kind))];
  game.view.town_offered_services = places;
  game.view.town_service_kinds = kinds;
  game.commands = game.commands.filter(({ command_type }) => {
    const kind = NEEDS_SERVICE[command_type];
    return kind === undefined || kinds.includes(kind);
  });
}

/** Adds `exchange_coins` to the legal commands, which the recorded town fixtures predate. */
export function allowExchange(snapshot: Snapshot): void {
  const game = snapshot.game;
  if (!game) throw new Error('No game.');
  if (game.commands.some((command) => command.command_type === 'exchange_coins')) return;
  game.commands.push({
    command_type: 'exchange_coins',
    kind: 'play',
    class: 'member',
    member_field: 'character_id',
  } as (typeof game.commands)[number]);
}

/** What a test sets on a retainer. The rest comes from the fixture's first member. */
export interface RetainerFixture {
  id?: string;
  name?: string;
  classId?: string;
  className?: string;
  level?: number;
  wage?: number;
  share?: number;
  owed?: number;
  adventureShare?: number;
  loyaltyBonus?: number;
  unsettled?: boolean;
  deserting?: boolean;
  conditions?: string[];
}

/**
 * Adds a retainer to the party and lets the party hire, pay, and dismiss people, which the recorded town fixtures
 * predate. Every member of the fixture's party becomes a player character with no retainers yet and room for four.
 *
 * @returns The retainer, for a test that changes them further.
 */
export function addRetainer(
  snapshot: Snapshot,
  employerName: string,
  fixture: RetainerFixture = {},
): GameState['view']['party'][number] {
  const game = allowRetainers(snapshot);
  const { view } = game;
  const employer = view.party.find((candidate) => candidate.name === employerName);
  if (!employer) throw new Error(`No member named ${employerName}.`);
  const retainer: GameState['view']['party'][number] = {
    ...structuredClone(employer),
    id: fixture.id ?? `character-000${view.party.length + 1}`,
    name: fixture.name ?? 'Ysolde Fenn',
    class_id: fixture.classId ?? 'fighter',
    class_name: fixture.className ?? 'Fighter',
    level: fixture.level ?? 1,
    kind: 'retainer',
    controller_id: fixture.deserting === true ? null : employer.id,
    ordered_by: fixture.deserting === true ? null : employer.id,
    conditions: fixture.conditions ?? [],
    retainer: {
      employer_id: employer.id,
      wage_cp_per_day: fixture.wage ?? 100,
      treasure_share_pct: fixture.share ?? 50,
      xp_share_pct: 50,
      owed_cp: fixture.owed ?? 0,
      deserting: fixture.deserting ?? false,
      unsettled: fixture.unsettled ?? false,
      adventure_share_cp: fixture.adventureShare ?? 0,
      loyalty_bonus_cp: fixture.loyaltyBonus ?? null,
    },
  };
  (retainer.inventory as Record<string, unknown>).valuables = [];
  view.party.push(retainer);
  view.marching_order = [...(view.marching_order ?? []), retainer.id];
  view.town_dismiss_rejections = { ...view.town_dismiss_rejections, [retainer.id]: [] };
  return retainer;
}

const RETAINER_COMMANDS = [
  { command_type: 'seek_retainers', kind: 'play', class: 'party', member_field: null },
  { command_type: 'offer_retainer', kind: 'play', class: 'member', member_field: 'character_id' },
  { command_type: 'settle_retainers', kind: 'play', class: 'party', member_field: null },
  { command_type: 'dismiss_retainer', kind: 'play', class: 'member', member_field: 'member_id' },
] as const;

/** Adds the commands about retainers and the view's fields for them, with nobody for hire and nothing owed. */
export function allowRetainers(snapshot: Snapshot): GameState {
  const game = snapshot.game;
  if (!game) throw new Error('No game.');
  if (game.commands.some((command) => command.command_type === 'seek_retainers')) return game;
  game.commands.push(...(RETAINER_COMMANDS as unknown as typeof game.commands));
  const { view } = game;
  for (const member of view.party)
    Object.assign(member, {
      kind: 'player_character',
      controller_id: member.id,
      ordered_by: member.id,
      retainer: null,
      retainer_limit: 4,
      reputation: 0,
    });
  Object.assign(view, {
    companions: [],
    marching_order: view.party.map((member) => member.id),
    town_applicants: [],
    town_offer_rejections: {},
    town_seek_retainers_rejections: [],
    town_retainer_search_fee_gp: 5,
    town_hiring_ill_will: false,
    town_settle_rejections: [{ code: 'town.retainers.nothing_to_settle', params: {} }],
    town_settle_funds_cp: 100_000,
    town_dismiss_rejections: {},
    town_enter_dungeon_rejections: [],
  });
  return game;
}

/** The commands of an expedition's end, whom each is for, and the class that the server gives them at both tables. */
const EXPEDITION_COMMANDS = {
  end_expedition: ['play', 'party'],
  rejoin: ['play', 'party'],
  leave_adventure: ['play', 'party'],
  leave_behind: ['play', 'member'],
} as const;

/**
 * Lists the commands that end an expedition, leave someone in town, bring them back, and end the game of a fallen party, as
 * the server does. With a referee the last three are the referee's.
 */
export function offerExpeditionCommands(snapshot: Snapshot): GameState {
  const { game } = snapshot;
  if (game === null) throw new Error('No game.');
  const noReferee = snapshot.table.kind === 'no_referee';
  const listed = Object.entries(EXPEDITION_COMMANDS).map(([command_type, [kind, order]]) => ({
    command_type,
    kind,
    class: noReferee || command_type === 'end_expedition' ? order : 'referee',
    member_field: order === 'member' ? 'character_id' : null,
  }));
  game.commands = [...game.commands, ...listed] as GameState['commands'];
  return game;
}

/** The snapshot's table as a game with no referee, where everyone here is a player. */
export function withNoReferee(snapshot: Snapshot): Snapshot {
  snapshot.table = {
    ...snapshot.table,
    kind: 'no_referee',
    members: snapshot.table.members.map((member) => ({ ...member, role: 'player' as const })),
    settings: { ...snapshot.table.settings, party_control: 'anyone', caller_user_id: null },
  };
  return snapshot;
}
