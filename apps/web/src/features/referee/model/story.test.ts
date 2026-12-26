import { adventureGates, emptyContext, extendContextWithReferee } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { asAdventure, type Adventure } from './adventure';
import { adventureFlagKeys } from '../schema/fields';
import {
  countedFlagKeys,
  flagAge,
  flagCatalog,
  matchesNoAuthoredValue,
  matchesQuery,
  queryWords,
  flagUseText,
  searchText,
  type FlagEntry,
} from './story';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;
const gates = adventureGates(adventure);

/** An invented adventure: two flags that only triggers watch, as in the playtest that found issue 96. */
const watched = {
  ...adventure,
  triggers: [
    {
      id: 'well_opens',
      when: { pattern_type: 'flag_set', key: 'keep.well', value: 'open' },
      conditions: [],
      repeatable: false,
      consequences: [],
      narrative: null,
    },
    {
      id: 'gate_watch',
      when: { pattern_type: 'flag_set', key: 'keep.gate', value: null },
      conditions: [{ condition_type: 'flag_equals', key: 'keep.well', value: 'open' }],
      repeatable: true,
      consequences: [],
      narrative: null,
    },
  ],
  quests: [],
} as unknown as Adventure;

function entry(entries: FlagEntry[], key: string): FlagEntry {
  const found = entries.find((e) => e.key === key);
  if (!found) throw new Error(`no flag ${key}`);
  return found;
}

describe('flagCatalog', () => {
  it('lists every flag of The Drowned Bell by key, each with its values and what uses them', () => {
    const flags = flagCatalog(adventure, gates, []);
    expect(flags.map((f) => f.key)).toEqual([
      'priory.altar',
      'priory.coffin',
      'priory.gashnak',
      'priory.hand',
      'priory.niche',
      'priory.pilgrim',
      'priory.prior',
      'priory.sluice',
      'priory.tongue',
      'priory.vestment_chest',
      'quest.bell',
    ]);
    const sluice = entry(flags, 'priory.sluice');
    expect(sluice.values.map((v) => [v.value, v.uses.map(flagUseText)])).toEqual([
      [
        'open',
        [
          'Set by the trigger Sluice runs.',
          'Checked by the gate Stairs down in the flooded stair.',
          'Checked by the gate Stairs up in the foot of the flooded stair.',
        ],
      ],
    ]);
    expect(sluice.values[0]?.uses.map((u) => u.target)).toEqual([
      { kind: 'trigger', id: 'sluice_runs' },
      { kind: 'gate', id: 'priory:2:transition:2' },
      { kind: 'gate', id: 'priory:3:transition:0' },
    ]);
    expect(entry(flags, 'priory.gashnak').values[0]?.uses.map(flagUseText)).toEqual([
      'Set by the trigger Gashnak falls.',
      'Checked by the objective Report to Reeve Tamsin Hale in Break the Red Thumbs.',
    ]);
    expect(entry(flags, 'quest.bell').values[0]?.uses.map(flagUseText)).toEqual([
      'Set as a reward for Silence the drowned bell.',
    ]);
    // The value keeps its underscores, so the referee sets exactly what the adventure checks.
    expect(entry(flags, 'priory.prior').values.map((v) => v.value)).toEqual(['laid_to_rest']);
  });

  it('tells flags apart that only triggers watch, and keeps uses of any value apart', () => {
    const flags = flagCatalog(watched, [], ['made.up']);
    expect(flags.map((f) => f.key)).toEqual(['keep.gate', 'keep.well', 'made.up']);
    expect(entry(flags, 'keep.well').values.map((v) => [v.value, v.uses.map(flagUseText)])).toEqual([
      ['open', ['Fires the trigger Well opens.', 'Checked by the trigger Gate watch.']],
    ]);
    expect(entry(flags, 'keep.gate').values).toEqual([]);
    expect(entry(flags, 'keep.gate').anyUses.map(flagUseText)).toEqual(['Can fire the trigger Gate watch.']);
    expect(entry(flags, 'made.up')).toEqual({ key: 'made.up', counted: false, values: [], anyUses: [] });
  });
});

describe('matchesNoAuthoredValue', () => {
  const flags = flagCatalog(adventure, gates, []);
  const prior = entry(flags, 'priory.prior');

  it('flags a value the adventure never uses, by type and text', () => {
    expect(matchesNoAuthoredValue(prior, 'laid to rest')).toBe(true);
    expect(matchesNoAuthoredValue(prior, 'laid_to_rest')).toBe(false);
    expect(matchesNoAuthoredValue(prior, undefined)).toBe(false);
  });

  it('never flags a key watched only for any value, or one the adventure doesn’t use', () => {
    const watchedFlags = flagCatalog(watched, [], ['made.up']);
    expect(matchesNoAuthoredValue(entry(watchedFlags, 'keep.gate'), 'anything')).toBe(false);
    expect(matchesNoAuthoredValue(entry(watchedFlags, 'made.up'), 'anything')).toBe(false);
  });

  it('treats the number 3 and the text "3" as different values', () => {
    const counted = flagCatalog(
      {
        ...watched,
        triggers: [
          {
            id: 'count',
            when: { pattern_type: 'flag_set', key: 'keep.count', value: 3 },
            conditions: [],
            repeatable: false,
            consequences: [],
            narrative: null,
          },
        ],
      } as unknown as Adventure,
      [],
      [],
    );
    expect(matchesNoAuthoredValue(entry(counted, 'keep.count'), '3')).toBe(true);
    expect(matchesNoAuthoredValue(entry(counted, 'keep.count'), 3)).toBe(false);
  });
});

describe('matchesQuery', () => {
  it('matches when every word appears, in any case', () => {
    expect(matchesQuery(searchText('Sluice runs priory.sluice'), queryWords('PRIORY.sluice'))).toBe(true);
    expect(matchesQuery(searchText('Sluice runs'), queryWords('sluice gate'))).toBe(false);
    expect(matchesQuery(searchText('anything'), queryWords('  '))).toBe(true);
  });

  it('finds an accented name from the letters without the marks, and the other way round', () => {
    expect(matchesQuery(searchText('The Hand of Saint Corvâne'), queryWords('corvane'))).toBe(true);
    expect(matchesQuery(searchText('The Hand of Saint Corvane'), queryWords('Corvâne'))).toBe(true);
  });
});

describe('two triggers whose titles read alike', () => {
  const twins = {
    ...adventure,
    triggers: ['dup_x', 'dup.x'].map((id) => ({
      id,
      when: { pattern_type: 'flag_set', key: 'rev.d', value: 'one' },
      conditions: [],
      repeatable: false,
      consequences: [],
      narrative: null,
    })),
  } as unknown as Adventure;

  it('keeps one use for each, each reading with its ID', () => {
    const flags = flagCatalog(twins, [], []);
    const uses = entry(flags, 'rev.d').values[0]?.uses ?? [];
    expect(uses.map(flagUseText)).toEqual([
      'Fires the trigger Dup x (dup_x).',
      'Fires the trigger Dup x (dup.x).',
    ]);
    expect(uses.map((u) => u.target.id)).toEqual(['dup_x', 'dup.x']);
  });
});

describe('the text context for the referee log', () => {
  it('titles triggers as the Quests tab does', () => {
    const ctx = extendContextWithReferee(emptyContext(), { adventure });
    expect(ctx.triggers?.gashnak_falls).toBe('Gashnak falls');
  });
});

describe('counted flags', () => {
  const counted = {
    ...watched,
    triggers: [
      ...watched.triggers,
      {
        id: 'skeleton_falls',
        when: { pattern_type: 'monster_defeated', template_id: 'skeleton', outcome: 'any' },
        conditions: [],
        repeatable: true,
        consequences: [{ command_type: 'increment_flag', key: 'crypt.skeletons', by: 1 }],
        narrative: null,
      },
      {
        id: 'all_eight',
        when: { pattern_type: 'flag_set', key: 'crypt.skeletons', value: null },
        conditions: [{ condition_type: 'flag_at_least', key: 'crypt.skeletons', value: 8, negate: false }],
        repeatable: false,
        consequences: [],
        narrative: null,
      },
    ],
  } as unknown as Adventure;

  it('finds each key a flag_at_least condition or an increment_flag consequence names', () => {
    expect([...countedFlagKeys(counted)]).toEqual(['crypt.skeletons']);
    expect(countedFlagKeys(adventure).size).toBe(0);
  });

  it('marks the flag entry as counted, and no other', () => {
    const flags = flagCatalog(counted, gates, adventureFlagKeys(counted));
    expect(entry(flags, 'crypt.skeletons').counted).toBe(true);
    expect(entry(flags, 'keep.well').counted).toBe(false);
  });

  it('lists a flag that only a count names', () => {
    expect(adventureFlagKeys(counted)).toContain('crypt.skeletons');
  });
});

describe('flagAge', () => {
  it('counts whole turns since the write, and says nothing for a flag the game has no round for', () => {
    expect(flagAge(600, 659)).toBe('Set this turn');
    expect(flagAge(600, 660)).toBe('Set 1 turn ago');
    expect(flagAge(600, 840)).toBe('Set 4 turns ago');
    expect(flagAge(undefined, 840)).toBeNull();
  });
});

describe('a flag that fails a quest', () => {
  it('names the quest, as its trigger and as its condition', () => {
    const quest = {
      id: 'q',
      name: 'Save the well',
      activation: null,
      failure: {
        pattern: { pattern_type: 'flag_set', key: 'keep.well', value: 'dry' },
        conditions: [{ condition_type: 'flag_equals', key: 'keep.gate', value: 'open' }],
      },
      objectives: [],
      rewards: [],
    };
    const story = { ...watched, triggers: [], quests: [quest] } as unknown as Adventure;
    const flags = flagCatalog(story, adventureGates(story), []);
    const uses = (key: string) => entry(flags, key).values.flatMap((value) => value.uses.map(flagUseText));
    expect(uses('keep.well')).toEqual(['Fails Save the well.']);
    expect(uses('keep.gate')).toEqual(['Checked to fail Save the well.']);
  });
});
