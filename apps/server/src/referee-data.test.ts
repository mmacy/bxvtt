import { describe, expect, it } from 'vitest';
import openapi from '../../../packages/shared/src/bxapi/openapi.json' with { type: 'json' };
import { z } from 'zod';
import { CampaignServerMessage as ServerMessage } from '@bxvtt/shared/protocol';
import { assertNoRefereeData, AUTHORED_ID_MAPS, REFEREE_FIELD_NAMES, RefereeDataError } from './referee-data';

interface Schema {
  properties?: Record<string, unknown>;
}
const schemas = openapi.components.schemas as unknown as Record<string, Schema>;

/** Some bxapi schemas and every schema they refer to, by name. */
function reachable(roots: string[]): Set<string> {
  const seen = new Set(roots);
  for (const name of seen) {
    const text = JSON.stringify(schemas[name] ?? {});
    for (const [, found] of text.matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g))
      if (found !== undefined) seen.add(found);
  }
  return seen;
}

/** Whether a field holds a map with keys of any kind, or an object that the schema doesn't describe, or a list of them. */
const holdsMap = ({ additionalProperties: values, anyOf = [], items }: MapSchema): boolean =>
  values === true || typeof values === 'object' || [...anyOf, ...(items ? [items] : [])].some(holdsMap);

/** The names of the fields of a JSON schema, at any depth, that hold a map or an object with no description. */
function mapFields(schema: unknown, found = new Set<string>()): Set<string> {
  if (typeof schema !== 'object' || schema === null) return found;
  for (const child of Object.values(schema)) mapFields(child, found);
  const { properties } = schema as { properties?: Record<string, MapSchema> };
  for (const [field, value] of Object.entries(properties ?? {})) if (holdsMap(value)) found.add(field);
  return found;
}
interface MapSchema {
  additionalProperties?: unknown;
  anyOf?: MapSchema[];
  items?: MapSchema;
  properties?: unknown;
  $ref?: string;
}

const playerEvents = Object.keys(schemas).filter((name) => name.endsWith('Event'));
const PLAYER_SCHEMAS = ['PlayerView', 'CommandOutcome', 'BattleRoundPreview', ...playerEvents];

/**
 * The maps in what a player receives whose keys no author chooses: the IDs that the session gives a member, a group, a
 * creature, an applicant, or a piece of treasure, a place on the map, and names that the engine or the server defines,
 * such as a class, a language, or an ability.
 */
const OTHER_MAPS =
  'abilities advance_feet applicants class_choice_rejections condition_counts declarations declared_by ' +
  'declared_for deprivation dimensions dropped edges energy evade_rejections extra_languages_by_int front_rank ' +
  'group_distance_feet group_front_ranks group_member_ids groups guards hit_points_before inspect_rejections ' +
  'language_names listen_rejections member_distance_feet member_rejections members monsters movement_left moves ' +
  'params party_columns_rejections pick_lock_rejections piles previous promote_rejections ready_items ' +
  'remove_trap_rejections rolls saves scores search_rejections state take_items_rejections thief_skills ' +
  'town_dismiss_rejections town_enrol_recruit_rejections town_healing_caster_levels town_healing_mode_names ' +
  'town_healing_mode_rejections town_healing_prices town_healing_rejections town_leave_behind_rejections ' +
  'town_offer_rejections town_rejoin_rejections town_sell_rejections towns turn_undead_rejections turns ' +
  'valuable_authored_ids valuable_names valuable_values_gp wake_member_rejections xp_gained';

/** The parts of a member that bxapi sends as objects with no description of their fields. */
const UNDESCRIBED = ['inventory', 'memorized_spells', 'shield', 'wielded', 'worn_armour'];

describe('assertNoRefereeData', () => {
  it.each([
    ['a referee state', { game: { referee: { view: {} } } }, 'game.referee'],
    ['quests that could win the adventure', { view: { winning_quests: ['bell'] } }, 'view.winning_quests'],
    ['the unread flag, whatever it says', { game: { started_unread: false } }, 'game.started_unread'],
    ['counts of referee text', { items: [{ referee_text: { rooms: 3 } }] }, 'items.0.referee_text'],
    ['a stocking', { stocking: { levels: [] } }, 'stocking'],
    ['the engine’s message', { engine_detail: 'The vault has no door.' }, 'engine_detail'],
    ['a referee event', { events: [{ visibility: 'referee' }] }, 'events.0.visibility'],
    ['a feed entry for referees', { entry: { visibility: 'referees' } }, 'entry.visibility'],
    ['a referee command', { commands: [{ kind: 'play' }, { kind: 'referee' }] }, 'commands.1.kind'],
    // The parts of bxapi's referee view, each alone, as a mistake could send it.
    ['a campaign digest', { campaign: { opening_digest: 'secret' } }, 'campaign.opening_digest'],
    ['an unpublished adventure', { campaign: { published: false } }, 'campaign.published'],
    ['effects', { ledger: { effects: [] } }, 'ledger'],
    ['where the monsters are', { game: { dungeon_state: { levels: {} } } }, 'game.dungeon_state'],
    ['fired triggers', { fired_triggers: [] }, 'fired_triggers'],
    [
      'the raw reference of a feature',
      { feature_handles: { 'mill:1:lever': 'feature:97' } },
      'feature_handles',
    ],
    ['the counts of a review', { summary: { never_happens: 0 } }, 'summary.never_happens'],
    ['an adventure’s triggers', { triggers: [{ id: 'flood' }] }, 'triggers'],
    ['where the party truly is', { game: { view: { journey: { at: '0603' } } } }, 'game.view.journey'],
    ['the whole map', { setting: { name: 'The Kingsway', region: { rows: [] } } }, 'setting.region'],
    ['where the dungeons are', { adventure: { placement: { town: 'alder' } } }, 'adventure.placement'],
    ['an adventure document', { dungeons: [{ referee_notes: '' }] }, 'dungeons.0.referee_notes'],
  ])('finds %s', (_what, value, path) => {
    expect(() => assertNoRefereeData(value)).toThrow(new RefereeDataError(path));
  });

  it('passes what a player receives, and reads fields, not text', () => {
    assertNoRefereeData({
      game: { referee: null, commands: [{ kind: 'play' }], ruleset: { companion_control: 'referee' } },
      feed: {
        entries: [{ kind: 'chat', visibility: 'users', text: 'Is the referee here? "referee_notes"' }],
      },
      notes: { party: { kind: 'party' }, referee: null },
      // An author may give a dungeon any ID.
      travel_turns: { referee: 3, stocking: 1 },
    });
    // An author may give an item any ID too, and its names are strings.
    assertNoRefereeData({
      item_names: { stocking: 'wool stocking', ledger: 'ledger', triggers: 'triggers' },
    });
    assertNoRefereeData(null);
    assertNoRefereeData('referee');
  });

  it('tests no field that bxapi’s player view or an event has', () => {
    const names = [...reachable(PLAYER_SCHEMAS)];
    const forPlayers = new Set(names.flatMap((name) => Object.keys(schemas[name]?.properties ?? {})));
    expect(forPlayers.has('party')).toBe(true);
    // The values of these two say who may read what they are on.
    expect(REFEREE_FIELD_NAMES.filter((name) => forPlayers.has(name)).sort()).toEqual(['kind', 'visibility']);
  });

  it('reads a key of a map as an ID, and still reads what the map holds', () => {
    for (const map of AUTHORED_ID_MAPS) {
      for (const [field, value] of [
        ['engine_detail', 'Brass key'],
        ['referee_notes', 'Folded notes'],
        ['referee', { feet: 60 }],
        ['ledger', { feet: 60 }],
        ['triggers', [{ key: 'open' }]],
      ] as const) {
        assertNoRefereeData({ view: { [map]: { [field]: value } } });
        // The same field beside the map, inside one of its values, or in a list with the map's name is the referee's.
        expect(() => assertNoRefereeData({ view: { [map]: {}, [field]: value } })).toThrow(RefereeDataError);
        expect(() => assertNoRefereeData({ [map]: { mill: { [field]: value } } })).toThrow(RefereeDataError);
        expect(() => assertNoRefereeData({ [map]: [{ [field]: value }] })).toThrow(RefereeDataError);
      }
    }
  });

  it('skips no object with fields, in any part of bxapi or the protocol', () => {
    // A field with the name of a map that holds an object instead would keep a referee field out of the check.
    const withFields: string[] = [];
    const look = (schema: unknown): void => {
      if (typeof schema !== 'object' || schema === null) return;
      Object.values(schema).forEach(look);
      const { properties } = schema as { properties?: Record<string, MapSchema> };
      for (const [field, value] of Object.entries(properties ?? {}))
        if (AUTHORED_ID_MAPS.includes(field))
          for (const each of [value, ...(value.anyOf ?? [])])
            if (each.$ref !== undefined || each.properties !== undefined) withFields.push(field);
    };
    look(schemas);
    look(z.toJSONSchema(ServerMessage, { unrepresentable: 'any' }));
    expect(withFields).toEqual([]);
  });

  it('reads the kind of an effect as the ID of a spell', () => {
    assertNoRefereeData({ view: { effects: [{ character_id: 'character-0001', kind: 'referee' }] } });
    expect(() => assertNoRefereeData({ view: { effects: [], notes: { kind: 'referee' } } })).toThrow(
      RefereeDataError,
    );
  });

  it('knows every map that a player receives', () => {
    const found = mapFields(
      [...reachable([...PLAYER_SCHEMAS, 'SpellTemplate', 'Inventory'])].map((name) => schemas[name]),
    );
    mapFields(z.toJSONSchema(ServerMessage, { unrepresentable: 'any' }), found);
    // A map that bxapi or the protocol added is in neither list. When an author can choose its keys, it belongs in
    // `KEYED_BY_AUTHORED_ID`.
    expect([...found].sort()).toEqual([...AUTHORED_ID_MAPS, ...OTHER_MAPS.split(' '), ...UNDESCRIBED].sort());
  });
});
