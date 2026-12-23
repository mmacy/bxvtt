import { describe, expect, it } from 'vitest';
import openapi from '../../../packages/shared/src/bxapi/openapi.json' with { type: 'json' };
import { assertNoRefereeData, REFEREE_FIELD_NAMES, RefereeDataError } from './referee-data';

interface Schema {
  properties?: Record<string, unknown>;
}
const schemas = openapi.components.schemas as unknown as Record<string, Schema>;

/** The field names of some bxapi schemas and of every schema they refer to. */
function fieldNames(roots: string[]): Set<string> {
  const names = new Set<string>();
  const seen = new Set(roots);
  for (const name of seen) {
    const schema = schemas[name] ?? {};
    for (const [, found] of JSON.stringify(schema).matchAll(/"\$ref":"#\/components\/schemas\/(\w+)"/g))
      if (found !== undefined) seen.add(found);
    for (const field of Object.keys(schema.properties ?? {})) names.add(field);
  }
  return names;
}

describe('assertNoRefereeData', () => {
  it.each([
    ['a referee state', { game: { referee: { view: {} } } }, 'game.referee'],
    ['the unread flag, whatever it says', { game: { started_unread: false } }, 'game.started_unread'],
    ['counts of referee text', { items: [{ referee_text: { rooms: 3 } }] }, 'items.0.referee_text'],
    ['a stocking', { stocking: { levels: [] } }, 'stocking'],
    ['the engine’s message', { engine_detail: 'The vault has no door.' }, 'engine_detail'],
    ['a referee event', { events: [{ visibility: 'referee' }] }, 'events.0.visibility'],
    ['a feed entry for referees', { entry: { visibility: 'referees' } }, 'entry.visibility'],
    ['a referee command', { commands: [{ kind: 'play' }, { kind: 'referee' }] }, 'commands.1.kind'],
    // The parts of bxapi's referee view, each alone, as a mistake could send it.
    ['effects', { ledger: { effects: [] } }, 'ledger'],
    ['where the monsters are', { game: { dungeon_state: { levels: {} } } }, 'game.dungeon_state'],
    ['fired triggers', { fired_triggers: [] }, 'fired_triggers'],
    [
      'the raw reference of a feature',
      { feature_handles: { 'mill:1:lever': 'feature:97' } },
      'feature_handles',
    ],
    ['an adventure’s triggers', { triggers: [{ id: 'flood' }] }, 'triggers'],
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
    const events = Object.keys(schemas).filter((name) => name.endsWith('Event'));
    const forPlayers = fieldNames(['PlayerView', 'CommandOutcome', 'BattleRoundPreview', ...events]);
    expect(forPlayers.has('party')).toBe(true);
    // The values of these two say who may read what they are on.
    expect(REFEREE_FIELD_NAMES.filter((name) => forPlayers.has(name)).sort()).toEqual(['kind', 'visibility']);
  });
});
